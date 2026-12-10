import { loadEnvironmentFiles } from './server/config/env.js';
loadEnvironmentFiles();

import express from 'express';
import fs from 'node:fs';
import path from 'path';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { disconnectMongo } from './server/db/mongo.js';

import {
  getAppEnvironment,
  getForceHttpsMode,
  getForwardedProtocol,
  getTrustProxySetting,
  isHstsEnabled,
  isProductionEnv,
  isRequestHttps,
  parseConfiguredPort,
  validateRuntimeEnvironment,
} from './server/config/env.js';
import { createCorsMiddleware } from './server/middleware/cors.js';
import {
  noSqlInjectionGuard,
  redactSensitiveForLog,
} from './server/middleware/requestSecurity.js';

import authRoutes from './server/routes/auth.routes.js';
import businessRoutes from './server/routes/business.routes.js';
import productRoutes from './server/routes/product.routes.js';
import inventoryRoutes from './server/routes/inventory.routes.js';
import serviceRoutes from './server/routes/service.routes.js';
import offerRoutes from './server/routes/offer.routes.js';
import deliveryZoneRoutes from './server/routes/deliveryZone.routes.js';
import deliveryProviderRoutes from './server/routes/deliveryProvider.routes.js';
import cartRoutes from './server/routes/cart.routes.js';
import pricingRoutes from './server/routes/pricing.routes.js';
import orderRoutes from './server/routes/order.routes.js';
import paymentRoutes from './server/routes/payment.routes.js';
import reviewRoutes from './server/routes/review.routes.js';
import favoriteRoutes from './server/routes/favorite.routes.js';
import wishlistRoutes from './server/routes/wishlist.routes.js';
import recentlyViewedRoutes from './server/routes/recentlyViewed.routes.js';
import analyticsRoutes from './server/routes/analytics.routes.js';
import earningsRoutes from './server/routes/earnings.routes.js';
import adminRoutes from './server/routes/admin.routes.js';
import notificationRoutes from './server/routes/notification.routes.js';
import orderMessagingRoutes from './server/routes/orderMessaging.routes.js';
import supportTicketRoutes from './server/routes/supportTicket.routes.js';
import messageRoutes from './server/routes/message.routes.js';
import categoryRoutes from './server/routes/category.routes.js';
import uploadRoutes from './server/routes/upload.routes.js';
import disputeRoutes from './server/routes/dispute.routes.js';
import returnRoutes from './server/routes/return.routes.js';
import loyaltyRoutes from './server/routes/loyalty.routes.js';
import monitoringRoutes, {
  handlePrometheusMetrics,
  metricsAuthMiddleware,
} from './server/routes/monitoring.routes.js';
import { logger } from './server/services/logger.service.js';
import {
  captureServerIncident,
  getReadinessReport,
  incrementApiErrorMetric,
  incrementUncaughtExceptionMetric,
  requestMonitoringMiddleware,
} from './server/services/monitoring.service.js';
import { connectMongo } from './server/db/mongo.js';
import { getJwtSecret } from './server/middleware/auth.js';
import { getPublicPlatformSettings } from './server/services/superAdminPlatformSettings.service.js';
import {
  auditRequestContextStorage,
  generateCorrelationId,
} from './server/utils/auditContext.js';

function resolveSafeRedirectHost(req: express.Request): string | null {
  const rawHost = String(req.headers.host || '').split(',')[0].trim();
  if (/^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
    return rawHost;
  }
  const fallback = process.env.APP_BASE_URL?.trim() || process.env.CLIENT_URL?.trim();
  if (fallback) {
    try {
      return new URL(fallback).host;
    } catch {
      return null;
    }
  }
  return null;
}

function isLoopbackHostname(host: string): boolean {
  const cleanHost = host.split(':')[0].toLowerCase();
  return cleanHost === 'localhost' || cleanHost === '127.0.0.1' || cleanHost === '[::1]';
}

export function createServerApp() {
  const app = express();
  const prod = isProductionEnv();
  const trustProxy = getTrustProxySetting();
  const trustProxyEnabled = Boolean(trustProxy);
  const forceHttpsMode = getForceHttpsMode();
  const hstsEnabled = isHstsEnabled();

  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);

  // Proxy-aware HTTPS enforcement + baseline security headers for API and SPA responses
  app.use((req, res, next) => {
    const isHttps = isRequestHttps(req, trustProxyEnabled);
    const forwardedProto = getForwardedProtocol(req, trustProxyEnabled);
    const safeHost = resolveSafeRedirectHost(req);

    const isHealthEndpoint = req.path === '/api/health';
    const shouldForceRedirect =
      prod &&
      !isHttps &&
      !isHealthEndpoint &&
      safeHost !== null &&
      (forceHttpsMode === 'true' ||
        (forceHttpsMode === 'auto' &&
          trustProxyEnabled &&
          forwardedProto === 'http' &&
          !isLoopbackHostname(safeHost)));

    if (shouldForceRedirect) {
      const status = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
      return res.redirect(status, `https://${safeHost}${req.originalUrl}`);
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (prod && isHttps) {
      if (hstsEnabled) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
      res.setHeader('Content-Security-Policy', 'upgrade-insecure-requests');
    }
    next();
  });

  // Environment-aware CORS policy (strict explicit allowlist, exposed download/correlation headers, preflight caching)
  app.use(createCorsMiddleware());

  // Preserve raw wire payload before JSON parsing for cryptographic payment webhook signature verification
  app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
  app.use('/api/orders/webhook/payment', express.raw({ type: '*/*', limit: '2mb' }));
  app.use('/api/notifications/webhooks', express.raw({ type: '*/*', limit: '1mb' }));
  // Allow base64-encoded 10 MB supporting document payloads (~14 MB JSON) only on document/upload routes
  app.use(
    ['/api/upload', '/api/businesses', '/api/support-tickets', '/api/returns', '/api/disputes'],
    express.json({ limit: '16mb' })
  );
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use('/api', noSqlInjectionGuard);

  // Attach trusted request correlation ID for audit logging across all backend handlers
  app.use((req: any, res, next) => {
    const incoming =
      (typeof req.headers['x-correlation-id'] === 'string' && req.headers['x-correlation-id'].trim()) ||
      (typeof req.headers['x-request-id'] === 'string' && req.headers['x-request-id'].trim()) ||
      '';
    const correlationId = /^[a-zA-Z0-9._:-]{6,100}$/.test(incoming)
      ? incoming
      : generateCorrelationId();
    req.correlationId = correlationId;
    res.setHeader('X-Correlation-Id', correlationId);
    auditRequestContextStorage.run({ correlationId }, () => next());
  });
  app.use(requestMonitoringMiddleware);

  // Safe non-sensitive Health, Liveness, Readiness & Protected Prometheus Metrics endpoints
  app.get('/api/health', (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    const statusCode = dbReady ? 200 : 503;
    return res.status(statusCode).json({
      status: dbReady ? 'ok' : 'degraded',
      database: dbReady ? 'connected' : 'disconnected',
      environment: getAppEnvironment(),
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health/live', (_req, res) => {
    return res.status(200).json({
      status: 'alive',
      environment: getAppEnvironment(),
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/health/ready', async (_req, res) => {
    const readiness = await getReadinessReport();
    return res.status(readiness.status === 'ready' ? 200 : 503).json(readiness);
  });

  app.get('/api/metrics', metricsAuthMiddleware, handlePrometheusMetrics);

  // Public non-sensitive platform configuration for consistent portal display
  app.get('/api/platform/public-settings', async (_req, res) => {
    try {
      const publicSettings = await getPublicPlatformSettings();
      res.json({ success: true, data: publicSettings });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: prod ? 'Failed to load public platform settings.' : error?.message || 'Failed to load public platform settings.',
      });
    }
  });

  // API Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/businesses', businessRoutes);
  app.use('/api/products', productRoutes);
  app.use('/api/inventory', inventoryRoutes);
  app.use('/api/services', serviceRoutes);
  app.use('/api/offers', offerRoutes);
  app.use('/api/delivery-zones', deliveryZoneRoutes);
  app.use('/api/delivery-providers', deliveryProviderRoutes);
  app.use('/api/cart', cartRoutes);
  app.use('/api/pricing', pricingRoutes);
  app.use('/api/orders', orderRoutes);
  app.use('/api/payments', paymentRoutes);
  app.use('/api/reviews', reviewRoutes);
  app.use('/api/favorites', favoriteRoutes);
  app.use('/api/wishlist', wishlistRoutes);
  app.use('/api/recently-viewed', recentlyViewedRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/earnings', earningsRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/order-messages', orderMessagingRoutes);
  app.use('/api/support-tickets', supportTicketRoutes);
  app.use('/api/messages', messageRoutes);
  app.use('/api/categories', categoryRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/disputes', disputeRoutes);
  app.use('/api/returns', returnRoutes);
  app.use('/api/loyalty', loyaltyRoutes);
  app.use('/api/monitoring', monitoringRoutes);

  return app;
}

export function attachFinalErrorHandler(app: express.Express) {
  const prod = isProductionEnv();
  app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const isTooLarge = err?.type === 'entity.too.large' || Number(err?.status) === 413;
    const isInvalidJson =
      err instanceof SyntaxError && Number((err as any)?.status) === 400 && 'body' in err;
    const isCastError = err?.name === 'CastError';
    const isMongooseValidation = err?.name === 'ValidationError' && err?.errors && typeof err.errors === 'object';

    const status = isTooLarge
      ? 413
      : isInvalidJson || isCastError || isMongooseValidation
        ? 400
        : Number(err?.status || err?.statusCode || 500);
    const correlationId = (req as any).correlationId || '';

    const safeMeta = redactSensitiveForLog({
      correlationId,
      method: req.method,
      path: req.path || req.originalUrl?.split('?')[0] || '/',
      status,
      name: err?.name || 'Error',
      code: err?.code,
      message: err?.message || 'Unexpected error',
      ...(status >= 500 && typeof err?.stack === 'string'
        ? { stackPreview: err.stack.split('\n').slice(0, 5).join('\n') }
        : {}),
    }) as Record<string, unknown>;

    incrementApiErrorMetric();
    logger.error('[Server Error]', safeMeta);
    if (status >= 500) {
      captureServerIncident({
        severity: 'ERROR',
        category: 'unhandled_api_error',
        message: String(safeMeta.message || 'Internal server error'),
        errorName: String(safeMeta.name || 'Error'),
        correlationId,
        route: String(safeMeta.path || '/'),
      });
    }

    if (isInvalidJson) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body. Please check your input syntax.',
        ...(correlationId ? { correlationId } : {}),
      });
    }

    if (isCastError) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_IDENTIFIER',
        message: 'Invalid identifier format.',
        ...(correlationId ? { correlationId } : {}),
      });
    }

    if (isMongooseValidation) {
      const issues = Object.entries(err.errors).slice(0, 8).map(([field, detail]: [string, any]) => ({
        field,
        message: String(detail?.message || 'Invalid field value.'),
      }));
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: issues[0]?.message || 'Validation failed.',
        errors: issues,
        ...(correlationId ? { correlationId } : {}),
      });
    }

    res.status(status).json({
      success: false,
      ...(isTooLarge
        ? { code: 'PAYLOAD_TOO_LARGE' }
        : err?.code && status < 500
          ? { code: err.code }
          : {}),
      message: isTooLarge
        ? 'Uploaded file or payload exceeds the maximum allowed size.'
        : prod && status >= 500
          ? 'An unexpected internal error occurred. Please contact support with your correlation ID.'
          : err?.message || 'Internal server error occurred.',
      ...(correlationId ? { correlationId } : {}),
    });
  });
}

async function startServer() {
  try {
    const validation = validateRuntimeEnvironment();
    for (const warning of validation.warnings) {
      logger.warn(`[Config Warning] ${warning}`);
    }
    getJwtSecret();

    await connectMongo();

    const app = createServerApp();
    const port = parseConfiguredPort();

    if (isProductionEnv()) {
      const distPath = path.resolve(process.cwd(), 'dist');
      const distIndexPath = path.join(distPath, 'index.html');
      const hasFrontendBundle = fs.existsSync(distIndexPath);

      if (!hasFrontendBundle) {
        logger.warn(
          '[Startup Warning] Production frontend bundle dist/index.html not found. Serving API-only mode; run "npm run build" for monolithic SPA hosting.'
        );
      } else {
        app.use(
          express.static(distPath, {
            maxAge: '1d',
            setHeaders: (res, filePath) => {
              if (filePath.endsWith('index.html')) {
                res.setHeader('Cache-Control', 'no-store, max-age=0');
              } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
                res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
              }
            },
          })
        );
      }

      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/')) {
          return res.status(404).json({ success: false, message: 'API endpoint not found.' });
        }
        if (!hasFrontendBundle) {
          return res.status(404).json({
            success: false,
            message: 'Frontend bundle is not hosted on this origin.',
          });
        }
        return res.sendFile(distIndexPath, (sendErr) => {
          if (sendErr) next(sendErr);
        });
      });
    } else {
      app.use('/api', (_req, res) => {
        res.status(404).json({ success: false, message: 'API endpoint not found.' });
      });
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }

    attachFinalErrorHandler(app);

    const httpServer = app.listen(port, '0.0.0.0', () => {
      logger.info(`LocalHub Server running in ${validation.mode} mode`, {
        port,
        bindHost: '0.0.0.0',
        configuredModules: validation.configuredModules,
      });
    });

    let shuttingDown = false;
    const shutdownGracefully = async (signal: string) => {
      if (shuttingDown) return;
      shuttingDown = true;
      logger.info(`[Shutdown] Received ${signal}. Closing HTTP server and MongoDB pool...`);
      const forceTimer = setTimeout(() => {
        logger.error('[Shutdown] Forced exit after timeout waiting for active requests.');
        process.exit(1);
      }, 10_000);
      forceTimer.unref();

      await new Promise<void>(resolve => {
        httpServer.close(() => resolve());
      });
      await disconnectMongo().catch(err => {
        logger.error('[Shutdown] Error closing MongoDB connection', { error: err?.message });
      });
      clearTimeout(forceTimer);
      logger.info('[Shutdown] Cleanly stopped HTTP server and closed MongoDB pool.');
      process.exit(0);
    };

    process.once('SIGINT', () => void shutdownGracefully('SIGINT'));
    process.once('SIGTERM', () => void shutdownGracefully('SIGTERM'));
    process.on('unhandledRejection', (reason: unknown) => {
      incrementUncaughtExceptionMetric();
      const message = reason instanceof Error ? reason.message : String(reason || 'Unhandled rejection');
      logger.error('[Unhandled Rejection]', { error: reason instanceof Error ? reason : message });
      captureServerIncident({
        severity: 'ERROR',
        category: 'unhandled_rejection',
        message,
        errorName: reason instanceof Error ? reason.name : 'UnhandledRejection',
      });
    });
    process.once('uncaughtException', (err: Error) => {
      incrementUncaughtExceptionMetric();
      logger.error('[Uncaught Exception] Fatal backend exception', {
        error: err,
        stackPreview: typeof err?.stack === 'string' ? err.stack.split('\n').slice(0, 6).join('\n') : undefined,
      });
      captureServerIncident({
        severity: 'ERROR',
        category: 'uncaught_exception',
        message: err?.message || 'Uncaught exception',
        errorName: err?.name || 'Error',
      });
      void shutdownGracefully('uncaughtException');
    });
  } catch (error: any) {
    logger.error('[Startup Failed]', { error: error?.message || 'Server failed to initialize.' });
    process.exit(1);
  }
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  startServer();
}
