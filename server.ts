import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import path from 'path';
import { createServer as createViteServer } from 'vite';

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
import { connectMongo } from './server/db/mongo.js';
import { getJwtSecret } from './server/middleware/auth.js';
import { getPublicPlatformSettings } from './server/services/superAdminPlatformSettings.service.js';
import {
  auditRequestContextStorage,
  generateCorrelationId,
} from './server/utils/auditContext.js';

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

app.use(cors());
// Preserve raw wire payload before JSON parsing for cryptographic payment webhook signature verification
app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
app.use('/api/orders/webhook/payment', express.raw({ type: '*/*', limit: '2mb' }));
app.use('/api/notifications/webhooks', express.raw({ type: '*/*', limit: '1mb' }));
app.use(
  express.json({
    limit: '10mb',
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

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

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Public non-sensitive platform configuration for consistent portal display
app.get('/api/platform/public-settings', async (_req, res) => {
  try {
    const publicSettings = await getPublicPlatformSettings();
    res.json({ success: true, data: publicSettings });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error?.message || 'Failed to load public platform settings.' });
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

// Global Error Handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error('Unhandled server error:', err);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal server error occurred.',
  });
});

async function startServer() {
  try {
    // Validate required JWT secret configuration at startup
    getJwtSecret();

    // Connect to real MongoDB via Mongoose
    await connectMongo();

    if (process.env.NODE_ENV === 'production') {
      const distPath = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distPath));
      app.get('*', (req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    } else {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 LocalHub Full-Stack Server running on http://0.0.0.0:${PORT}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();
