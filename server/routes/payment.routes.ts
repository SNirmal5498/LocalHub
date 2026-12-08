import express, { Router, Request, Response, NextFunction } from 'express';
import { authenticateToken, AuthRequest } from '../middleware/auth.js';
import {
  createOrResumeOnlinePaymentSession,
  getOrderPaymentStatusDetails,
  handleOnlinePaymentWebhook,
  PaymentError,
  reconcileOrderPaymentStatus,
  recordOnlinePaymentAttemptOutcome,
  simulateMockOnlinePayment,
  verifyOnlinePaymentResponse,
} from '../services/payment.service.js';
import { getPaymentProviderConfigStatus } from '../services/paymentProvider/registry.js';
import { sanitizeOrderForCaller } from '../services/pickupOtp.service.js';
import { executeUnifiedCheckout } from '../services/checkout.service.js';
import { buildCheckoutInputFromRequest } from './order.routes.js';
import { OrderError } from '../services/order.service.js';
import { EarningsError } from '../services/earnings.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import { validateRequest } from '../middleware/validateRequest.js';
import {
  idParamSchema,
  paymentAttemptOutcomeBodySchema,
  paymentMockCompleteBodySchema,
  paymentSessionBodySchema,
  paymentVerifyBodySchema,
} from '../validation/schemas.js';

const router = Router();
const paymentOpsLimiter = createRateLimiter(RATE_LIMIT_POLICIES.paymentOps);
const checkoutRateLimiter = createRateLimiter(RATE_LIMIT_POLICIES.customerCheckout);

function conditionalRawWebhookMiddleware(req: Request, res: Response, next: NextFunction) {
  if (Buffer.isBuffer(req.body) || (req as any).rawBody !== undefined || (req as any)._body) {
    return next();
  }
  return express.raw({ type: '*/*', limit: '2mb' })(req, res, next);
}

function extractSingleHeader(raw: string | string[] | undefined): string {
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0].trim();
  return '';
}

function extractRawWebhookBody(req: Request, strictRawOnly: boolean): string {
  if (Buffer.isBuffer(req.body)) {
    return req.body.toString('utf8');
  }
  if (typeof (req as any).rawBody === 'string') {
    return (req as any).rawBody;
  }
  if (typeof req.body === 'string') {
    return req.body;
  }
  if (!strictRawOnly && req.body && typeof req.body === 'object') {
    return JSON.stringify(req.body);
  }
  return '';
}

function serializeSafeWebhookOrderSummary(order: any) {
  if (!order) return null;
  return {
    _id: String(order._id),
    orderNumber: order.orderNumber || null,
    paymentMethod: order.paymentMethod || null,
    paymentStatus: order.paymentStatus || null,
    paymentGateway: order.paymentGateway
      ? {
          providerKey: order.paymentGateway.providerKey || '',
          status: order.paymentGateway.status || '',
        }
      : null,
  };
}

function handlePaymentRouteError(res: Response, error: any) {
  if (error instanceof PaymentError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { data: error.details } : {}),
    });
  }
  if (error instanceof EarningsError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || 'Unexpected payment processing error.',
  });
}

function extractWebhookSignatureHeader(req: Request): string {
  const candidates = [
    req.headers['x-razorpay-signature'],
    req.headers['x-payment-signature'],
    req.headers['x-webhook-signature'],
    req.headers['stripe-signature'],
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (Array.isArray(val) && typeof val[0] === 'string' && val[0].trim()) return val[0].trim();
  }
  return '';
}

function extractIdempotencyHeader(req: Request): string | undefined {
  const raw = req.headers['idempotency-key'] ?? req.headers['x-idempotency-key'];
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (Array.isArray(raw) && typeof raw[0] === 'string' && raw[0].trim()) return raw[0].trim();
  return undefined;
}

// Public non-sensitive payment gateway availability status (never exposes secrets or keys)
router.get('/config-status', (_req: Request, res: Response) => {
  const status = getPaymentProviderConfigStatus();
  return res.json({
    success: true,
    data: {
      configured: status.configured,
      mode: status.mode,
      environment: status.environment,
      providerKey: status.providerKey,
      providerLabel: status.providerLabel,
      isMockAdapter: status.isMockAdapter,
      setupRequired: !status.configured,
      message: status.message,
    },
  });
});

// Unified authenticated checkout initiation alias (creates pending order + payment session)
// Alias unified checkout route under /api/payments/checkout cleanly
router.post('/checkout', authenticateToken, checkoutRateLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const parsed = buildCheckoutInputFromRequest(req);
    if (!parsed.ok) {
      return res.status(parsed.errorStatus).json(parsed.errorBody);
    }
    const result = await executeUnifiedCheckout(parsed.input);
    return res.status(result.idempotentReplay ? 200 : 201).json({
      success: true,
      idempotentReplay: result.idempotentReplay,
      message: result.idempotentReplay
        ? 'Existing checkout session restored cleanly.'
        : result.paymentSession
          ? 'Order created. Complete payment verification to confirm payment.'
          : 'Order placed successfully!',
      data: {
        order: result.order,
        paymentSession: result.paymentSession,
        ...(result.paymentSessionError ? { paymentSessionError: result.paymentSessionError } : {}),
      },
      ...(result.updatedCart ? { updatedCart: result.updatedCart } : {}),
    });
  } catch (error: any) {
    if (error instanceof OrderError) {
      return res.status(error.statusCode).json({
        success: false,
        ...(error.code ? { code: error.code } : {}),
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return handlePaymentRouteError(res, error);
  }
});

// Owning Customer: Create or safely resume an online payment session for a pending online order
router.post(
  '/orders/:id/session',
  authenticateToken,
  paymentOpsLimiter,
  validateRequest({ params: idParamSchema, body: paymentSessionBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const idempotencyKey = extractIdempotencyHeader(req) ?? req.body?.idempotencyKey;
    const session = await createOrResumeOnlinePaymentSession({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      idempotencyKey,
      retry: req.body?.retry === true,
    });
    return res.json({
      success: true,
      idempotentReplay: session.idempotentReplay,
      message: session.idempotentReplay
        ? 'Active online payment session retrieved.'
        : 'Online payment session initialized.',
      data: session,
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Owning Customer: Cryptographically verify gateway payment response on server
router.post(
  '/orders/:id/verify',
  authenticateToken,
  paymentOpsLimiter,
  validateRequest({ params: idParamSchema, body: paymentVerifyBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const result = await verifyOnlinePaymentResponse({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      providerOrderId: req.body?.providerOrderId ?? req.body?.razorpay_order_id,
      providerPaymentId: req.body?.providerPaymentId ?? req.body?.razorpay_payment_id,
      signature: req.body?.signature ?? req.body?.razorpay_signature,
    });

    return res.json({
      success: true,
      idempotentReplay: result.idempotentReplay,
      verified: result.verified,
      processing: result.processing,
      authorized: Boolean((result as any).authorized),
      message: (result as any).authorized
        ? 'Payment is authorized by your bank and awaiting capture confirmation.'
        : result.processing
          ? 'Payment authorization is still processing; final capture confirmation pending.'
          : 'Online payment verified securely.',
      data: sanitizeOrderForCaller(result.order, 'customer'),
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Owning Customer: Record non-successful modal outcome (failed/cancelled/expired); never marks paid
router.post(
  '/orders/:id/attempt-outcome',
  authenticateToken,
  paymentOpsLimiter,
  validateRequest({ params: idParamSchema, body: paymentAttemptOutcomeBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const outcome = await recordOnlinePaymentAttemptOutcome({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      providerOrderId: req.body?.providerOrderId,
      providerPaymentId: req.body?.providerPaymentId,
      status: req.body?.status,
      reason: req.body?.reason,
    });

    return res.json({
      success: true,
      ignoredAlreadyPaid: outcome.ignoredAlreadyPaid,
      message: outcome.ignoredAlreadyPaid
        ? 'Order payment is already confirmed and was preserved.'
        : `Payment attempt marked ${req.body?.status}.`,
      data: sanitizeOrderForCaller(outcome.order, 'customer'),
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Sandbox Mock Checkout Simulator (strictly blocked unless PAYMENT_GATEWAY_MODE="mock")
router.post(
  '/orders/:id/mock-complete',
  authenticateToken,
  paymentOpsLimiter,
  validateRequest({ params: idParamSchema, body: paymentMockCompleteBodySchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const rawOutcome = String(req.body?.outcome || 'successful').trim().toLowerCase();
    if (!['successful', 'failed', 'cancelled', 'expired'].includes(rawOutcome)) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_MOCK_OUTCOME',
        message: 'Simulated outcome must be "successful", "failed", "cancelled", or "expired".',
      });
    }

    const result = await simulateMockOnlinePayment({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      providerOrderId: req.body?.providerOrderId,
      outcome: rawOutcome as 'successful' | 'failed' | 'cancelled' | 'expired',
      method: typeof req.body?.method === 'string' ? req.body.method.trim().slice(0, 30) : 'upi',
      reason: typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : undefined,
    });

    return res.json({
      success: true,
      idempotentReplay: result.idempotentReplay,
      verified: result.verified,
      processing: result.processing,
      message: result.verified
        ? 'Sandbox payment verified cleanly.'
        : `Sandbox payment recorded as ${rawOutcome}.`,
      data: sanitizeOrderForCaller(result.order, 'customer'),
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Authorized Caller (Owning Customer, Owning Merchant, or Admin): Inspect payment & refund state cleanly
router.get('/orders/:id/status', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const details = await getOrderPaymentStatusDetails({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
    });
    return res.json({
      success: true,
      data: details,
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Authorized Caller (Owning Customer, Owning Merchant, or Admin): Reconcile pending/authorized/interrupted payment directly against active provider
router.post(
  '/orders/:id/reconcile',
  authenticateToken,
  paymentOpsLimiter,
  validateRequest({ params: idParamSchema }),
  async (req: AuthRequest, res: Response) => {
  try {
    const result = await reconcileOrderPaymentStatus({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      providerPaymentId:
        typeof req.body?.providerPaymentId === 'string'
          ? req.body.providerPaymentId.trim()
          : undefined,
    });
    return res.json({
      success: true,
      reconciled: result.reconciled,
      alreadySettled: result.alreadySettled,
      outcome: result.outcome,
      message: result.message,
      data: sanitizeOrderForCaller(result.order, result.viewer),
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Dedicated Razorpay Webhook Receiver (authenticated purely via X-Razorpay-Signature on exact raw body)
router.post('/webhook/razorpay', conditionalRawWebhookMiddleware, async (req: Request, res: Response) => {
  try {
    const signatureHeader = extractSingleHeader(req.headers['x-razorpay-signature']);
    const headerEventId = extractSingleHeader(req.headers['x-razorpay-event-id']);
    const rawBody = extractRawWebhookBody(req, true);
    const parsedEvent =
      typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)
        ? req.body
        : undefined;

    const result = await handleOnlinePaymentWebhook({
      rawBody,
      signatureHeader,
      headerEventId,
      sourceEndpoint: '/api/payments/webhook/razorpay',
      enforceRawBody: true,
      requireRazorpaySignatureVerification: true,
      event: parsedEvent,
    });

    return res.status(200).json({
      success: true,
      status: 'ok',
      eventId: result.eventId,
      eventType: result.eventType,
      processingStatus: result.processingStatus,
      duplicate: result.duplicate,
      ...(result.inProgress ? { inProgress: true } : {}),
      ignoredOutOfOrder: result.ignoredOutOfOrder,
      ignoredUnsupportedEvent: Boolean(result.ignoredUnsupportedEvent),
      paymentStatus: result.order?.paymentStatus || null,
      gatewayStatus: result.order?.paymentGateway?.status || null,
      orderId: result.order?._id ? String(result.order._id) : null,
      orderNumber: result.order?.orderNumber || null,
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Dedicated Settlement / Route Transfer Webhook Receiver (reuses exact rawBody HMAC check)
router.post('/webhook/settlement', conditionalRawWebhookMiddleware, async (req: Request, res: Response) => {
  try {
    const signatureHeader = extractWebhookSignatureHeader(req);
    const headerEventId = extractSingleHeader(req.headers['x-razorpay-event-id']);
    const rawBody = extractRawWebhookBody(req, false);
    const parsedEvent =
      typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)
        ? req.body
        : undefined;

    const result: any = await handleOnlinePaymentWebhook({
      rawBody,
      signatureHeader,
      headerEventId,
      sourceEndpoint: '/api/payments/webhook/settlement',
      event: parsedEvent,
    });

    return res.status(200).json({
      success: true,
      eventId: result.eventId,
      eventType: result.eventType,
      processingStatus: result.processingStatus,
      duplicate: result.duplicate,
      settlementId: result.settlementId || null,
      settlementStatus: result.settlementStatus || null,
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

// Shared Payment Gateway Webhook Receiver (uses exact wire rawBody + timing-safe HMAC signature check)
router.post('/webhook', conditionalRawWebhookMiddleware, async (req: Request, res: Response) => {
  try {
    const signatureHeader = extractWebhookSignatureHeader(req);
    const headerEventId = extractSingleHeader(req.headers['x-razorpay-event-id']);
    const rawBody = extractRawWebhookBody(req, false);
    const parsedEvent =
      typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)
        ? req.body
        : undefined;

    const result = await handleOnlinePaymentWebhook({
      rawBody,
      signatureHeader,
      headerEventId,
      sourceEndpoint: '/api/payments/webhook',
      event: parsedEvent,
    });

    return res.status(200).json({
      success: true,
      eventId: result.eventId,
      eventType: result.eventType,
      processingStatus: result.processingStatus,
      duplicate: result.duplicate,
      ...(result.inProgress ? { inProgress: true } : {}),
      ignoredOutOfOrder: result.ignoredOutOfOrder,
      ignoredUnsupportedEvent: Boolean(result.ignoredUnsupportedEvent),
      data: serializeSafeWebhookOrderSummary(result.order),
    });
  } catch (error: any) {
    return handlePaymentRouteError(res, error);
  }
});

export default router;
