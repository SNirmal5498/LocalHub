import crypto from 'node:crypto';
import express, { NextFunction, Request, Response } from 'express';
import { AuthRequest, authenticateToken } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { redactSensitiveString } from '../middleware/requestSecurity.js';
import { logger } from '../services/logger.service.js';
import {
  captureServerIncident,
  incrementFrontendErrorMetric,
  renderPrometheusMetrics,
} from '../services/monitoring.service.js';

const router = express.Router();

const clientErrorRateLimiter = createRateLimiter({
  id: 'client_error_report',
  windowMs: 60 * 1000,
  max: 20,
  keyStrategy: 'ip',
  code: 'CLIENT_ERROR_RATE_LIMITED',
  message: 'Too many error telemetry reports received from this client.',
});

const ALLOWED_SOURCES = new Set(['error_boundary', 'window_error', 'unhandled_rejection']);

/**
 * Accepts sanitized runtime exceptions captured by the React frontend ErrorBoundary
 * and global browser error listeners.
 */
router.post('/client-error', clientErrorRateLimiter, (req: Request, res: Response) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const rawSource = typeof body.source === 'string' ? body.source.trim() : 'window_error';
  const source = ALLOWED_SOURCES.has(rawSource) ? rawSource : 'window_error';

  const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
  if (!rawMessage) {
    return res.status(400).json({
      success: false,
      message: 'Error report message is required.',
    });
  }

  const safeMessage = redactSensitiveString(rawMessage).slice(0, 400);
  const safeRoute =
    typeof body.route === 'string'
      ? redactSensitiveString(body.route.split('?')[0]).slice(0, 200)
      : '/';
  const safeName =
    typeof body.name === 'string' ? body.name.replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 80) : 'Error';
  const safeStack =
    typeof body.stack === 'string'
      ? redactSensitiveString(body.stack).split('\n').slice(0, 6).join('\n').slice(0, 800)
      : '';

  const correlationId = (req as Request & { correlationId?: string }).correlationId || '';

  incrementFrontendErrorMetric();
  logger.error('Frontend runtime error reported', {
    correlationId,
    source,
    name: safeName,
    route: safeRoute,
    message: safeMessage,
    ...(safeStack ? { stackPreview: safeStack } : {}),
  });

  captureServerIncident({
    severity: 'ERROR',
    category: `frontend_${source}`,
    message: `${safeName}: ${safeMessage}`,
    errorName: safeName,
    correlationId,
    route: safeRoute,
    platform: 'javascript',
  });

  return res.status(202).json({
    success: true,
    correlationId,
  });
});

export function metricsAuthMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  const configuredToken = process.env.METRICS_AUTH_TOKEN?.trim() || '';
  const authHeader = req.headers['authorization'];
  const bearer = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (configuredToken && bearer) {
    const expectedBuf = Buffer.from(configuredToken, 'utf8');
    const providedBuf = Buffer.from(bearer, 'utf8');
    if (
      expectedBuf.length === providedBuf.length &&
      crypto.timingSafeEqual(expectedBuf, providedBuf)
    ) {
      return next();
    }
  }

  return authenticateToken(req, res, () => {
    if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'superadmin')) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Admin authorization or valid METRICS_AUTH_TOKEN required.',
      });
    }
    return next();
  });
}

export function handlePrometheusMetrics(_req: Request, res: Response) {
  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).send(renderPrometheusMetrics());
}

export default router;
