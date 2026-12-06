import { Router, Request, Response } from 'express';
import { authenticateToken, AuthRequest, optionalAuth, requireRole } from '../middleware/auth.js';
import { isAdminRole } from '../middleware/rbac.js';
import { getDeliveryProviderConfigStatus } from '../services/deliveryProvider/registry.js';
import {
  bookThirdPartyDeliveryForOrder,
  cancelThirdPartyDeliveryBooking,
  checkThirdPartyServiceabilityAndQuote,
  fetchThirdPartyQuoteForOrder,
  handleThirdPartyDeliveryWebhook,
  refreshThirdPartyDeliveryStatus,
  ThirdPartyDeliveryError,
} from '../services/deliveryProvider/thirdPartyDelivery.service.js';
import { sanitizeOrderForCaller } from '../services/pickupOtp.service.js';

const router = Router();

function handleError(res: Response, error: any) {
  if (error instanceof ThirdPartyDeliveryError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { data: error.details } : {}),
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || 'Unexpected third-party delivery service error.',
  });
}

function extractSignatureHeader(req: Request): string {
  const candidates = [
    req.headers['x-delivery-signature'],
    req.headers['x-webhook-signature'],
    req.headers['x-hub-signature-256'],
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (Array.isArray(val) && typeof val[0] === 'string' && val[0].trim()) return val[0].trim();
  }
  return '';
}

// Public / Portal: Report non-sensitive delivery provider availability status (never exposes secrets or keys)
router.get('/config-status', (_req: Request, res: Response) => {
  const status = getDeliveryProviderConfigStatus();
  return res.json({
    success: true,
    data: {
      configured: status.configured,
      mode: status.mode,
      environment: status.environment,
      providerKey: status.providerKey,
      providerLabel: status.providerLabel,
      isMockAdapter: status.isMockAdapter,
      message: status.message,
      // Omit exact server env variable details on unauthenticated status responses if unconfigured
      setupRequired: !status.configured,
    },
  });
});

// Checkout / Storefront: Check provider serviceability and fetch delivery quote cleanly
router.post('/quote', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const result = await checkThirdPartyServiceabilityAndQuote({
      businessId: req.body?.businessId,
      addressId: req.body?.addressId,
      address: req.body?.address,
      userId: req.user?._id ? String(req.user._id) : null,
      subtotal: req.body?.subtotal,
      itemsCount: req.body?.itemsCount,
    });
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return handleError(res, error);
  }
});

// Merchant / Admin: Fetch or refresh a third-party quote for an eligible confirmed delivery order
router.post(
  '/orders/:id/quote',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const outcome = await fetchThirdPartyQuoteForOrder({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
      });
      return res.json({
        success: true,
        message: 'Third-party delivery quote retrieved.',
        data: {
          quote: outcome.quote,
          order: sanitizeOrderForCaller(
            outcome.updatedOrder,
            isAdminRole(req.user!.role) ? 'admin' : 'merchant'
          ),
        },
      });
    } catch (error: any) {
      return handleError(res, error);
    }
  }
);

// Merchant / Admin: Book third-party delivery partner for a confirmed delivery order
router.post(
  '/orders/:id/book',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const outcome = await bookThirdPartyDeliveryForOrder({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        note: req.body?.note,
      });
      return res.json({
        success: true,
        idempotentReplay: outcome.idempotentReplay,
        message: outcome.idempotentReplay
          ? 'Delivery partner booking is already active for this order.'
          : 'Third-party delivery booking confirmed.',
        data: sanitizeOrderForCaller(
          outcome.order,
          isAdminRole(req.user!.role) ? 'admin' : 'merchant'
        ),
      });
    } catch (error: any) {
      return handleError(res, error);
    }
  }
);

// Merchant / Admin: Cancel an active pre-pickup third-party delivery booking
router.post(
  '/orders/:id/cancel',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const outcome = await cancelThirdPartyDeliveryBooking({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        reason: req.body?.reason,
      });
      return res.json({
        success: true,
        idempotentReplay: outcome.idempotentReplay,
        message: outcome.idempotentReplay
          ? 'Third-party delivery booking was already cancelled.'
          : 'Third-party delivery booking cancelled.',
        data: sanitizeOrderForCaller(
          outcome.order,
          isAdminRole(req.user!.role) ? 'admin' : 'merchant'
        ),
      });
    } catch (error: any) {
      return handleError(res, error);
    }
  }
);

// Merchant / Admin: Refresh / poll live delivery status from the provider adapter
router.post(
  '/orders/:id/refresh-status',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const outcome = await refreshThirdPartyDeliveryStatus({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
      });
      return res.json({
        success: true,
        duplicate: outcome.duplicate,
        ignoredOutOfOrder: outcome.ignoredOutOfOrder,
        message: outcome.ignoredOutOfOrder
          ? 'Received stale status; existing order progression preserved.'
          : 'Delivery partner status refreshed.',
        data: sanitizeOrderForCaller(
          outcome.order,
          isAdminRole(req.user!.role) ? 'admin' : 'merchant'
        ),
      });
    } catch (error: any) {
      return handleError(res, error);
    }
  }
);

// Provider Webhook: Verified via constant-time HMAC signature + idempotent event processing
router.post('/webhook', async (req: Request, res: Response) => {
  try {
    const rawBody =
      typeof (req as any).rawBody === 'string'
        ? (req as any).rawBody
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});
    const signatureHeader = extractSignatureHeader(req);
    const outcome = await handleThirdPartyDeliveryWebhook({
      rawBody,
      signatureHeader,
      headers: req.headers,
      payload: typeof req.body === 'object' ? req.body : undefined,
    });

    return res.json({
      success: true,
      duplicate: outcome.duplicate,
      ignoredOutOfOrder: outcome.ignoredOutOfOrder,
    });
  } catch (error: any) {
    if (error instanceof ThirdPartyDeliveryError) {
      console.warn('[Delivery Provider Webhook Rejected]', {
        statusCode: error.statusCode,
        code: error.code,
      });
    } else {
      console.error('[Delivery Provider Webhook Error]', {
        message: typeof error?.message === 'string' ? error.message.slice(0, 120) : 'Unexpected error',
      });
    }
    return handleError(res, error);
  }
});

export default router;
