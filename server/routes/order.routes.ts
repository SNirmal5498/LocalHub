import { Router, Response, Request } from 'express';
import { AuditLog, Order, Business, Notification } from '../db/db.js';
import { authenticateToken, AuthRequest, requireRole } from '../middleware/auth.js';
import { isAdminRole, isDeliveryPersonRole, isMerchantRole as checkMerchantRole } from '../middleware/rbac.js';
import { createOrderWithConfirmationResult, OrderError } from '../services/order.service.js';
import { getEffectivePlatformSettings } from '../services/superAdminPlatformSettings.service.js';
import { CartError, reorderFromCustomerOrder } from '../services/cart.service.js';
import { restockOrderInventoryOnce } from '../services/inventory.service.js';
import { restoreCouponForOrderIfPermitted } from '../services/offer.service.js';
import { reverseOrderLoyaltyAndReferralOnRefundOrCancel } from '../services/referral.service.js';
import { escapeRegex } from '../utils/offerHelpers.js';
import {
  confirmOfflinePayment,
  handleOnlinePaymentWebhook,
  PaymentError,
  reportOfflinePaymentIssue,
  syncOfflineCollectionCancelledIfPending,
  updatePaymentOutcome,
} from '../services/payment.service.js';
import {
  CancellationRefundError,
  getOrderRefundsForViewer,
  processVerifiedRefundRequest,
  reviewCancellationRequest,
  reviewRefundRequest,
  submitCustomerCancellationRequest,
  submitCustomerRefundRequest,
  submitMerchantRefundNote,
} from '../services/cancellationRefund.service.js';
import {
  completePickupHandover,
  PickupError,
} from '../services/pickup.service.js';
import {
  assignDeliveryPersonToOrder,
  completeDeliveryHandover,
  DeliveryError,
  sanitizeDeliveryAssignmentForCustomer,
  serializeOrderForDeliveryPerson,
} from '../services/delivery.service.js';
import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';
import {
  clearPickupOtpRateLimitsForTesting,
  createInitialPickupOtpRecord,
  dispatchReadyForPickupOtpDelivery,
  PickupOtpError,
  resendCustomerPickupOtp,
  sanitizeOrderForCaller,
  serializePickupOtpForViewer,
  verifyPickupOtpAndCompleteHandover,
} from '../services/pickupOtp.service.js';
import { serializeThirdPartyDeliveryForCaller } from '../services/deliveryProvider/helpers.js';
import { serializePaymentGatewayForCaller } from '../services/paymentProvider/helpers.js';
import { executeUnifiedCheckout } from '../services/checkout.service.js';
import {
  computeTrackingEtag,
  resolveOrderLastStatusUpdateAt,
  serializeOrderTrackingPayload,
  TrackingViewerRole,
} from '../services/orderTracking.service.js';
import {
  cancelDeliveryOrderWithProviderSync,
  DeliveryFailureError,
  reportDeliveryFailureOrDelay,
  retryFailedDelivery,
  serializeDeliveryFailureForCaller,
} from '../services/deliveryFailure.service.js';
import {
  DocumentServiceError,
  generateAndRecordPdfForDocument,
  listDocumentsForOrderAuthorized,
} from '../services/document.service.js';
import {
  createSafeOrderNotification,
  notifyOrderCancelledNotifications,
  notifyOrderStatusChangeNotifications,
} from '../services/orderNotifications.service.js';

export { clearPickupOtpRateLimitsForTesting };

const router = Router();

const PROTECTED_PAYMENT_BODY_FIELDS = [
  'paymentStatus',
  'paymentReference',
  'paymentConfirmedBy',
  'paymentConfirmedAt',
  'paymentGateway',
  'paymentHistory',
] as const;

const PROTECTED_ORDER_CREATION_FIELDS = [
  ...PROTECTED_PAYMENT_BODY_FIELDS,
  'orderStatus',
  'customer',
  'customerId',
  'userId',
  'pickupSnapshot',
  'pickupLocation',
  'pickupAddress',
  'pickupInstructions',
  'pickupHandover',
  'pickupOtp',
  'readyForPickupAt',
  'pickedUpAt',
  'deliveryDispatchSnapshot',
  'deliveryAssignment',
  'deliveryPersonId',
  'deliveryHandover',
  'dispatchedAt',
  'outForDeliveryAt',
  'deliveredAt',
  'thirdPartyDelivery',
  'deliveryFailure',
  'statusHistory',
  'lastStatusUpdateAt',
  'adminNotes',
  'investigation',
] as const;

const customerCheckoutLimiter = createRateLimiter(RATE_LIMIT_POLICIES.customerCheckout);
const merchantOrderOpsLimiter = createRateLimiter(RATE_LIMIT_POLICIES.merchantOrderOps);

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const REORDER_RATE_WINDOW_MS = 60 * 1000;
const REORDER_MAX_PER_USER = 20;
const reorderRateBuckets = new Map<string, number[]>();

export function clearOrderReorderRateLimitsForTesting() {
  reorderRateBuckets.clear();
}

function checkReorderRateLimit(userId: string): boolean {
  const now = Date.now();
  const recent = (reorderRateBuckets.get(userId) || []).filter(
    ts => now - ts < REORDER_RATE_WINDOW_MS
  );
  if (recent.length >= REORDER_MAX_PER_USER) {
    reorderRateBuckets.set(userId, recent);
    return false;
  }
  recent.push(now);
  reorderRateBuckets.set(userId, recent);
  return true;
}

function extractSingleHeaderValue(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  return undefined;
}

export function buildCheckoutInputFromRequest(req: AuthRequest) {
  for (const field of PROTECTED_ORDER_CREATION_FIELDS) {
    if (req.body?.[field] !== undefined) {
      const isPayField = (PROTECTED_PAYMENT_BODY_FIELDS as readonly string[]).includes(field);
      return {
        ok: false as const,
        errorStatus: 400 as const,
        errorBody: {
          success: false,
          message: isPayField
            ? `Protected payment field "${field}" cannot be supplied during order creation.`
            : `Protected field "${field}" cannot be supplied during order creation.`,
        },
      };
    }
  }

  const headerKey =
    extractSingleHeaderValue(req.headers['idempotency-key']) ??
    extractSingleHeaderValue(req.headers['x-idempotency-key']);
  const bodyKey = req.body?.idempotencyKey;
  if (
    typeof headerKey === 'string' &&
    headerKey.trim() &&
    typeof bodyKey === 'string' &&
    bodyKey.trim() &&
    headerKey.trim() !== bodyKey.trim()
  ) {
    return {
      ok: false as const,
      errorStatus: 400 as const,
      errorBody: {
        success: false,
        code: 'IDEMPOTENCY_KEY_MISMATCH',
        message: 'Conflicting Idempotency-Key header and request body idempotencyKey.',
      },
    };
  }

  const {
    businessId,
    items,
    deliveryType,
    deliveryAddressId,
    deliveryAddress,
    phone,
    notes,
    paymentMethod,
    couponCode,
    deliveryFulfillmentMode,
  } = req.body || {};

  return {
    ok: true as const,
    input: {
      userId: req.user!._id,
      userName: req.user!.name,
      businessId,
      items,
      deliveryType,
      deliveryFulfillmentMode,
      deliveryAddressId,
      deliveryAddress,
      phone,
      notes,
      paymentMethod,
      couponCode,
      fromCart: Boolean(req.body?.fromCart),
      clearPurchasedFromCart: Boolean(req.body?.clearPurchasedFromCart),
      idempotencyKey: headerKey ?? bodyKey,
      rawBody: req.body,
    },
  };
}

// Unified authenticated online/offline checkout (creates validated pending order + initial payment session for online orders)
router.post('/checkout', authenticateToken, customerCheckoutLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const effectiveSettings = await getEffectivePlatformSettings();
    if (effectiveSettings.maintenanceMode && !isAdminRole(req.user!.role)) {
      return res.status(503).json({
        success: false,
        code: 'MAINTENANCE_MODE',
        message: 'Platform checkout is temporarily paused for scheduled maintenance. Please check back shortly.',
      });
    }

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
    console.error('Unified checkout error:', error);
    return res.status(500).json({ success: false, message: error?.message || 'Checkout failed.' });
  }
});

// Place order (Customer)
router.post('/', authenticateToken, customerCheckoutLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const effectiveSettings = await getEffectivePlatformSettings();
    if (effectiveSettings.maintenanceMode && !isAdminRole(req.user!.role)) {
      return res.status(503).json({
        success: false,
        code: 'MAINTENANCE_MODE',
        message: 'Platform checkout is temporarily paused for scheduled maintenance. Please check back shortly.',
      });
    }

    const parsed = buildCheckoutInputFromRequest(req);
    if (!parsed.ok) {
      return res.status(parsed.errorStatus).json(parsed.errorBody);
    }

    const outcome = await createOrderWithConfirmationResult(parsed.input);

    return res.status(outcome.idempotentReplay ? 200 : 201).json({
      success: true,
      idempotentReplay: outcome.idempotentReplay,
      message: outcome.idempotentReplay
        ? 'Order already placed for this checkout request.'
        : 'Order placed successfully!',
      data: outcome.order,
      ...(outcome.updatedCart ? { updatedCart: outcome.updatedCart } : {}),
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
    console.error('Order creation error:', error);
    return res.status(500).json({ success: false, message: error.message || 'Server error placing order.' });
  }
});

// Online payment gateway webhook endpoint (disabled with 503 when no gateway is configured)
router.post('/webhook/payment', async (req: Request, res: Response) => {
  try {
    const signatureHeader =
      extractSingleHeaderValue(req.headers['x-payment-signature']) ||
      extractSingleHeaderValue(req.headers['stripe-signature']) ||
      extractSingleHeaderValue(req.headers['x-razorpay-signature']) ||
      '';
    const headerEventId = extractSingleHeaderValue(req.headers['x-razorpay-event-id']);
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : typeof (req as any).rawBody === 'string'
        ? (req as any).rawBody
        : typeof req.body === 'string'
          ? req.body
          : JSON.stringify(req.body || {});
    const parsedEvent =
      typeof req.body === 'object' && req.body !== null && !Buffer.isBuffer(req.body)
        ? req.body
        : undefined;
    const result = await handleOnlinePaymentWebhook({
      rawBody,
      signatureHeader,
      headerEventId,
      sourceEndpoint: '/api/orders/webhook/payment',
      event: parsedEvent,
    });
    return res.json({
      success: true,
      data: {
        ...result,
        order: result.order ? sanitizeOrderForCaller(result.order, 'customer') : null,
      },
    });
  } catch (error: any) {
    if (error instanceof PaymentError) {
      return res.status(error.statusCode).json({ success: false, code: error.code, message: error.message });
    }
    return res.status(500).json({ success: false, message: error.message || 'Webhook processing error.' });
  }
});

function sanitizeCustomerOrderPayload(order: any) {
  return sanitizeOrderForCaller(order, 'customer');
}

const VALID_CANCELLATION_REQUEST_FILTERS = new Set(['Requested', 'Approved', 'Rejected']);
const VALID_REFUND_REQUEST_FILTERS = new Set([
  'Requested',
  'Under Review',
  'Approved',
  'Rejected',
  'Processing',
  'Pending',
  'Processed',
  'Successful',
  'Failed',
  'Cancelled',
]);

function serializeCancellationRequestSummary(reqObj: any) {
  if (!reqObj || typeof reqObj !== 'object' || !reqObj.status) return null;
  return {
    status: reqObj.status,
    reason: reqObj.reason || '',
    explanation: reqObj.explanation || '',
    requestedAt: reqObj.requestedAt || null,
    reviewedAt: reqObj.reviewedAt || null,
    reviewedByRole: reqObj.reviewedByRole || null,
    rejectionReason: reqObj.rejectionReason || '',
  };
}

function serializeRefundRequestSummary(reqObj: any) {
  if (!reqObj || typeof reqObj !== 'object' || !reqObj.status) return null;
  return {
    refundId: reqObj.refundId || null,
    refundReference: reqObj.refundReference || '',
    orderReference: reqObj.orderReference || '',
    paymentReference: reqObj.paymentReference || null,
    status: reqObj.status,
    reason: reqObj.reason || '',
    explanation: reqObj.explanation || '',
    merchantNote: reqObj.merchantNote || '',
    requestedAmount: Number(reqObj.requestedAmount || 0),
    approvedAmount:
      typeof reqObj.approvedAmount === 'number' ? Number(reqObj.approvedAmount) : null,
    refundedAmount: Number(reqObj.refundedAmount || 0),
    refundType: reqObj.refundType || 'full',
    requestedAt: reqObj.requestedAt || null,
    reviewedAt: reqObj.reviewedAt || null,
    processedAt: reqObj.processedAt || null,
    failedAt: reqObj.failedAt || null,
    rejectionReason: reqObj.rejectionReason || '',
    failureReason: reqObj.failureReason || '',
    providerRefundReference: reqObj.providerRefundReference || '',
  };
}

function serializeCustomerOrderSummary(order: any) {
  const obj = typeof order.toObject === 'function' ? order.toObject() : order;
  const items = Array.isArray(obj.items) ? obj.items : [];
  const itemCount = items.reduce((sum: number, item: any) => sum + (Number(item?.quantity) || 1), 0);
  const firstImage =
    items.find((item: any) => typeof item?.image === 'string' && item.image.trim())?.image || '';

  return {
    _id: String(obj._id),
    orderNumber: obj.orderNumber,
    business: String(obj.business || ''),
    businessName: obj.businessName || '',
    productCount: items.length,
    itemCount,
    previewImage: firstImage,
    items: items.map((item: any) => ({
      product: String(item.product || ''),
      variantId: item.variantId || null,
      variantName: item.variantName || '',
      variantOptions: item.variantOptions || null,
      variantSku: item.variantSku || '',
      sku: item.sku || '',
      name: item.name,
      price: Number(item.price || 0),
      originalPrice: item.originalPrice ?? null,
      lineSubtotal:
        typeof item.lineSubtotal === 'number'
          ? item.lineSubtotal
          : Number(item.price || 0) * Number(item.quantity || 1),
      quantity: Number(item.quantity || 1),
      image: item.image || '',
    })),
    subtotal: Number(obj.subtotal || 0),
    discount: Number(obj.discount || 0),
    deliveryFee: Number(obj.deliveryFee || 0),
    taxAmount: Number(obj.taxAmount || 0),
    deliveryZoneName: obj.deliveryZoneName || '',
    deliverySnapshot: obj.deliverySnapshot
      ? {
        fulfillmentMethod: obj.deliverySnapshot.fulfillmentMethod,
        zoneName: obj.deliverySnapshot.zoneName || '',
        estimatedTimeMin: obj.deliverySnapshot.estimatedTimeMin ?? null,
        estimatedTimeMax: obj.deliverySnapshot.estimatedTimeMax ?? null,
        estimatedDeliveryTime: obj.deliverySnapshot.estimatedDeliveryTime || '',
        estimateAvailable: Boolean(obj.deliverySnapshot.estimateAvailable),
        estimateStatus: obj.deliverySnapshot.estimateStatus || undefined,
        estimateDisplay: obj.deliverySnapshot.estimateDisplay || '',
        estimateDisclaimer: obj.deliverySnapshot.estimateDisclaimer || '',
        isStoreOpenNow: obj.deliverySnapshot.isStoreOpenNow,
        nextOperatingWindow: obj.deliverySnapshot.nextOperatingWindow ?? null,
      }
      : null,
    deliveryDispatchSnapshot: obj.deliveryDispatchSnapshot || null,
    deliveryAssignment: sanitizeDeliveryAssignmentForCustomer(obj.deliveryAssignment),
    dispatchedAt: obj.dispatchedAt || null,
    outForDeliveryAt: obj.outForDeliveryAt || null,
    deliveredAt: obj.deliveredAt || null,
    deliveryHandover: obj.deliveryHandover || null,
    pickupSnapshot: obj.pickupSnapshot || null,
    readyForPickupAt: obj.readyForPickupAt || null,
    pickedUpAt: obj.pickedUpAt || null,
    pickupHandover: obj.pickupHandover || null,
    pickupOtp: serializePickupOtpForViewer(obj.pickupOtp, 'customer'),
    totalAmount: Number(obj.totalAmount || 0),
    capturedAmount: Number(obj.capturedAmount || obj.totalAmount || 0),
    refundedAmount: Number(obj.refundedAmount || 0),
    deliveryType: obj.deliveryType,
    deliveryFulfillmentMode:
      obj.deliveryFulfillmentMode === 'third_party' ? 'third_party' : 'merchant',
    thirdPartyDelivery: serializeThirdPartyDeliveryForCaller(obj.thirdPartyDelivery, 'customer'),
    paymentMethod: obj.paymentMethod,
    paymentStatus: obj.paymentStatus,
    paymentReference: obj.paymentReference || null,
    paymentConfirmedAt: obj.paymentConfirmedAt || null,
    paymentGateway: obj.paymentGateway
      ? serializePaymentGatewayForCaller(obj.paymentGateway, 'customer')
      : null,
    offlinePayment: obj.offlinePayment
      ? {
          paymentMethod: obj.offlinePayment.paymentMethod,
          collectionStatus: obj.offlinePayment.collectionStatus,
          outstandingAmount: Number(obj.offlinePayment.outstandingAmount || 0),
          collectedAmount: Number(obj.offlinePayment.collectedAmount || 0),
          collectorName: obj.offlinePayment.collectorName || '',
          collectorRole: obj.offlinePayment.collectorRole || '',
          collectionReference: obj.offlinePayment.collectionReference || '',
          collectionNotes: obj.offlinePayment.collectionNotes || '',
          collectedAt: obj.offlinePayment.collectedAt || null,
          issueReported: Boolean(obj.offlinePayment.issueReported),
          issueCode: obj.offlinePayment.issueCode || '',
          issueReason: obj.offlinePayment.issueReason || '',
          issueReportedAt: obj.offlinePayment.issueReportedAt || null,
          history: Array.isArray(obj.offlinePayment.history)
            ? obj.offlinePayment.history.slice(-10).map((entry: any) => ({
                eventType: entry.eventType,
                previousStatus: entry.previousStatus,
                newStatus: entry.newStatus,
                paymentMethod: entry.paymentMethod,
                amount: Number(entry.amount || 0),
                currency: entry.currency || 'INR',
                actorName: entry.actorName || '',
                actorRole: entry.actorRole,
                reference: entry.reference || '',
                note: entry.note || '',
                timestamp: entry.timestamp,
              }))
            : [],
        }
      : null,
    paymentHistory: Array.isArray(obj.paymentHistory)
      ? obj.paymentHistory.slice(-10).map((entry: any) => ({
          previousStatus: entry.previousStatus || null,
          newStatus: entry.newStatus,
          method: entry.method,
          amount: Number(entry.amount || 0),
          currency: entry.currency || 'INR',
          reference: entry.reference || '',
          reason: entry.reason || '',
          timestamp: entry.timestamp,
        }))
      : [],
    orderStatus: obj.orderStatus,
    cancellationRequest: serializeCancellationRequestSummary(obj.cancellationRequest),
    refundRequest: serializeRefundRequestSummary(obj.refundRequest),
    refunds: Array.isArray(obj.refunds)
      ? obj.refunds.map(serializeRefundRequestSummary).filter(Boolean)
      : [],
    deliveryFailure: obj.deliveryFailure
      ? serializeDeliveryFailureForCaller(obj.deliveryFailure, 'customer')
      : null,
    lastStatusUpdateAt: resolveOrderLastStatusUpdateAt(obj),
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

// Get customer orders (Authenticated customer only; strictly filtered by token user ID)
router.get('/my-orders', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const spoofedCustomer =
      req.query.customerId ?? req.query.customer ?? req.query.userId;
    if (
      typeof spoofedCustomer === 'string' &&
      spoofedCustomer.trim() &&
      spoofedCustomer.trim() !== String(req.user!._id)
    ) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You can only view your own order history.',
      });
    }

    const {
      status,
      deliveryType,
      fulfillment,
      cancellationStatus,
      refundStatus,
      q,
      search,
      page: rawPage,
      limit: rawLimit,
    } = req.query;
    const hasPagination = rawPage !== undefined || rawLimit !== undefined;
    const page = parsePositiveInt(rawPage, 1, 10000);
    const limit = parsePositiveInt(rawLimit, hasPagination ? 10 : 50, 100);
    if (page === null || limit === null) {
      return res.status(400).json({
        success: false,
        message: 'Invalid page or limit pagination parameter.',
      });
    }

    const customerScope: Record<string, any> = { customer: String(req.user!._id) };
    const filter: Record<string, any> = { ...customerScope };

    if (status !== undefined && status !== '' && status !== 'all') {
      if (typeof status !== 'string') {
        return res.status(400).json({ success: false, message: 'Invalid status filter.' });
      }
      const s = status.trim();
      if (s === 'Pending' || s === 'Placed') {
        filter.orderStatus = 'Pending';
      } else if (s === 'Confirmed') {
        filter.orderStatus = 'Accepted';
      } else if (s === 'Processing') {
        filter.orderStatus = { $in: ['Accepted', 'Preparing'] };
      } else if (s === 'Ready for Pickup') {
        filter.orderStatus = 'Ready';
        filter.deliveryType = 'pickup';
      } else if (s === 'Delivered') {
        filter.orderStatus = 'Completed';
      } else if (VALID_ORDER_STATUSES.includes(s)) {
        filter.orderStatus = s;
      } else {
        return res.status(400).json({
          success: false,
          message: `Invalid order status filter "${s}".`,
        });
      }
    }

    const rawFulfillment =
      typeof deliveryType === 'string' && deliveryType.trim()
        ? deliveryType.trim()
        : typeof fulfillment === 'string' && fulfillment.trim()
          ? fulfillment.trim()
          : '';
    if (rawFulfillment && rawFulfillment !== 'all') {
      if (!VALID_DELIVERY_FILTERS.has(rawFulfillment)) {
        return res.status(400).json({
          success: false,
          message: `Invalid fulfillment filter "${rawFulfillment}".`,
        });
      }
      filter.deliveryType = rawFulfillment;
    }

    const searchRaw =
      typeof q === 'string' && q.trim()
        ? q.trim()
        : typeof search === 'string' && search.trim()
          ? search.trim()
          : '';
    if (searchRaw) {
      const cleanQ = searchRaw.slice(0, 80);
      const rx = new RegExp(escapeRegex(cleanQ), 'i');
      filter.$or = [{ orderNumber: rx }, { businessName: rx }, { 'items.name': rx }];
    }

    if (
      typeof cancellationStatus === 'string' &&
      cancellationStatus.trim() &&
      cancellationStatus !== 'all'
    ) {
      const cs = cancellationStatus.trim();
      if (!VALID_CANCELLATION_REQUEST_FILTERS.has(cs)) {
        return res.status(400).json({
          success: false,
          message: `Invalid cancellationStatus filter "${cs}".`,
        });
      }
      filter['cancellationRequest.status'] = cs;
    }

    if (typeof refundStatus === 'string' && refundStatus.trim() && refundStatus !== 'all') {
      const rs = refundStatus.trim();
      if (!VALID_REFUND_REQUEST_FILTERS.has(rs)) {
        return res.status(400).json({
          success: false,
          message: `Invalid refundStatus filter "${rs}".`,
        });
      }
      filter['refundRequest.status'] = rs;
    }

    const [total, orders, summaryCounts] = await Promise.all([
      Order.countDocuments(filter),
      Order.find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      computeOrderSummaryCounts(customerScope),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      success: true,
      data: orders.map(serializeCustomerOrderSummary),
      summaryCounts,
      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page * limit < total,
        hasPrevPage: page > 1,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

function parsePositiveInt(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return Math.min(parsed, max);
}

function serializeDashboardOrderSummary(order: any) {
  const obj = typeof order.toObject === 'function' ? order.toObject() : order;
  const items = Array.isArray(obj.items) ? obj.items : [];
  const itemCount = items.reduce((sum: number, item: any) => sum + (Number(item?.quantity) || 1), 0);
  const rawHistory = Array.isArray(obj.statusHistory) ? obj.statusHistory : [];
  const latestRaw = rawHistory.length > 0 ? rawHistory[rawHistory.length - 1] : null;
  const latestStatusEntry = latestRaw
    ? {
      previousStatus: latestRaw.previousStatus ?? null,
      newStatus: latestRaw.newStatus,
      actorRole: latestRaw.actorRole || 'system',
      source: latestRaw.source || undefined,
      reason: latestRaw.reason || '',
      timestamp: latestRaw.timestamp,
    }
    : null;
  return {
    _id: String(obj._id),
    orderNumber: obj.orderNumber,
    customerName: obj.customerName,
    phone: obj.phone || '',
    notes: obj.notes || '',
    business: obj.business,
    businessName: obj.businessName,
    itemCount,
    items: items.map((item: any) => ({
      product: item.product,
      variantId: item.variantId || null,
      variantName: item.variantName || '',
      variantSku: item.variantSku || '',
      sku: item.sku || '',
      image: item.image || '',
      name: item.name,
      price: item.price,
      quantity: item.quantity,
    })),
    subtotal: obj.subtotal,
    discount: obj.discount,
    deliveryFee: Number(obj.deliveryFee || 0),
    deliveryZoneId: obj.deliveryZoneId || null,
    deliveryZoneName: obj.deliveryZoneName || '',
    deliveryAddress: obj.deliveryType === 'delivery' ? (obj.deliveryAddress || null) : null,
    deliverySnapshot: obj.deliverySnapshot || null,
    deliveryDispatchSnapshot: obj.deliveryDispatchSnapshot || null,
    deliveryAssignment: obj.deliveryAssignment || null,
    dispatchedAt: obj.dispatchedAt || null,
    outForDeliveryAt: obj.outForDeliveryAt || null,
    deliveredAt: obj.deliveredAt || null,
    deliveryHandover: obj.deliveryHandover || null,
    pickupSnapshot: obj.pickupSnapshot || null,
    readyForPickupAt: obj.readyForPickupAt || null,
    pickedUpAt: obj.pickedUpAt || null,
    pickupHandover: obj.pickupHandover || null,
    pickupOtp: serializePickupOtpForViewer(obj.pickupOtp, 'merchant'),
    totalAmount: obj.totalAmount,
    capturedAmount: Number(obj.capturedAmount || obj.totalAmount || 0),
    refundedAmount: Number(obj.refundedAmount || 0),
    deliveryType: obj.deliveryType,
    deliveryFulfillmentMode:
      obj.deliveryFulfillmentMode === 'third_party' ? 'third_party' : 'merchant',
    thirdPartyDelivery: serializeThirdPartyDeliveryForCaller(obj.thirdPartyDelivery, 'merchant'),
    paymentMethod: obj.paymentMethod,
    paymentStatus: obj.paymentStatus,
    paymentReference: obj.paymentReference || null,
    paymentConfirmedBy: obj.paymentConfirmedBy || null,
    paymentConfirmedAt: obj.paymentConfirmedAt || null,
    paymentGateway: obj.paymentGateway
      ? serializePaymentGatewayForCaller(obj.paymentGateway, 'merchant')
      : null,
    offlinePayment: obj.offlinePayment || null,
    paymentHistory: Array.isArray(obj.paymentHistory) ? obj.paymentHistory : [],
    orderStatus: obj.orderStatus,
    cancellationRequest: serializeCancellationRequestSummary(obj.cancellationRequest),
    refundRequest: serializeRefundRequestSummary(obj.refundRequest),
    refunds: Array.isArray(obj.refunds)
      ? obj.refunds.map(serializeRefundRequestSummary).filter(Boolean)
      : [],
    deliveryFailure: obj.deliveryFailure
      ? serializeDeliveryFailureForCaller(obj.deliveryFailure, 'merchant')
      : null,
    lastStatusUpdateAt: resolveOrderLastStatusUpdateAt(obj),
    latestStatusEntry,
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

const VALID_PAYMENT_FILTERS = new Set(['pending', 'paid', 'failed', 'refunded']);
const VALID_PAYMENT_METHOD_FILTERS = new Set(['cod', 'pay_at_store', 'online']);
const VALID_DELIVERY_FILTERS = new Set(['pickup', 'delivery']);
const EMPTY_ORDER_SUMMARY_COUNTS = {
  totalOrders: 0,
  newOrders: 0,
  processingOrders: 0,
  preparingOrders: 0,
  readyForPickupOrders: 0,
  readyForDeliveryOrders: 0,
  outForDeliveryOrders: 0,
  completedOrders: 0,
  cancelledOrders: 0,
  rejectedOrders: 0,
};

function parseDateBound(raw: unknown, bound: 'start' | 'end'): Date | null | 'invalid' {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  if (typeof raw !== 'string') return 'invalid';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const d = new Date(`${trimmed}T${bound === 'start' ? '00:00:00.000Z' : '23:59:59.999Z'}`);
    return Number.isNaN(d.getTime()) ? 'invalid' : d;
  }
  const d = new Date(trimmed);
  return Number.isNaN(d.getTime()) ? 'invalid' : d;
}

async function computeOrderSummaryCounts(baseScope: Record<string, any>) {
  const rows = await Order.aggregate([
    { $match: baseScope },
    {
      $group: {
        _id: { status: '$orderStatus', deliveryType: '$deliveryType' },
        count: { $sum: 1 },
      },
    },
  ]);

  const counts = { ...EMPTY_ORDER_SUMMARY_COUNTS };
  for (const row of rows) {
    const count = Number(row?.count || 0);
    const status = String(row?._id?.status || '');
    const deliveryType = String(row?._id?.deliveryType || '');
    counts.totalOrders += count;
    if (status === 'Pending') counts.newOrders += count;
    else if (status === 'Accepted' || status === 'Preparing') {
      counts.processingOrders += count;
      if (status === 'Preparing') counts.preparingOrders += count;
    } else if (status === 'Ready') {
      if (deliveryType === 'delivery') counts.readyForDeliveryOrders += count;
      else counts.readyForPickupOrders += count;
    } else if (status === 'Out for Delivery') counts.outForDeliveryOrders += count;
    else if (status === 'Completed') counts.completedOrders += count;
    else if (status === 'Cancelled') counts.cancelledOrders += count;
    else if (status === 'Rejected') counts.rejectedOrders += count;
  }
  return counts;
}

async function queryScopedMerchantOrders(params: {
  baseScope: Record<string, any>;
  query: Request['query'];
}) {
  const { baseScope, query } = params;
  const {
    status,
    paymentStatus,
    paymentMethod,
    deliveryType,
    fulfillment,
    cancellationStatus,
    refundStatus,
    deliveryFailureStatus,
    q,
    search,
    dateFrom,
    dateTo,
    sort: rawSort,
    page: rawPage,
    limit: rawLimit,
    summary,
  } = query;

  const hasPagination = rawPage !== undefined || rawLimit !== undefined;
  const page = parsePositiveInt(rawPage, 1, 10000);
  const limit = parsePositiveInt(rawLimit, hasPagination ? 10 : 1000, 100);
  if (page === null || limit === null) {
    return { status: 400 as const, message: 'Invalid page or limit pagination parameter.' };
  }

  const filter: Record<string, any> = { ...baseScope };

  if (typeof status === 'string' && status.trim() && status !== 'all') {
    const s = status.trim();
    if (s === 'Processing') {
      filter.orderStatus = { $in: ['Accepted', 'Preparing'] };
    } else if (s === 'Ready for Pickup') {
      filter.orderStatus = 'Ready';
      filter.deliveryType = 'pickup';
    } else if (s === 'Ready for Dispatch') {
      filter.orderStatus = 'Ready';
      filter.deliveryType = 'delivery';
    } else if (VALID_ORDER_STATUSES.includes(s)) {
      filter.orderStatus = s;
    } else {
      return { status: 400 as const, message: `Invalid order status filter "${s}".` };
    }
  }

  if (typeof paymentStatus === 'string' && paymentStatus.trim() && paymentStatus !== 'all') {
    const ps = paymentStatus.trim().toLowerCase();
    if (!VALID_PAYMENT_FILTERS.has(ps)) {
      return { status: 400 as const, message: `Invalid paymentStatus filter "${paymentStatus}".` };
    }
    filter.paymentStatus = ps;
  }

  if (typeof paymentMethod === 'string' && paymentMethod.trim() && paymentMethod !== 'all') {
    const pm = paymentMethod.trim().toLowerCase();
    if (!VALID_PAYMENT_METHOD_FILTERS.has(pm)) {
      return { status: 400 as const, message: `Invalid paymentMethod filter "${paymentMethod}".` };
    }
    filter.paymentMethod = pm;
  }

  if (
    typeof cancellationStatus === 'string' &&
    cancellationStatus.trim() &&
    cancellationStatus !== 'all'
  ) {
    const cs = cancellationStatus.trim();
    if (!VALID_CANCELLATION_REQUEST_FILTERS.has(cs)) {
      return {
        status: 400 as const,
        message: `Invalid cancellationStatus filter "${cancellationStatus}".`,
      };
    }
    filter['cancellationRequest.status'] = cs;
  }

  if (typeof refundStatus === 'string' && refundStatus.trim() && refundStatus !== 'all') {
    const rs = refundStatus.trim();
    if (!VALID_REFUND_REQUEST_FILTERS.has(rs)) {
      return {
        status: 400 as const,
        message: `Invalid refundStatus filter "${refundStatus}".`,
      };
    }
    filter['refundRequest.status'] = rs;
  }

  if (
    typeof deliveryFailureStatus === 'string' &&
    deliveryFailureStatus.trim() &&
    deliveryFailureStatus !== 'all'
  ) {
    const dfs = deliveryFailureStatus.trim().toLowerCase();
    if (dfs === 'issues' || dfs === 'active') {
      filter['deliveryFailure.status'] = {
        $in: ['delayed', 'temporary_failure', 'retry_scheduled', 'final_failure'],
      };
    } else if (
      ['delayed', 'temporary_failure', 'retry_scheduled', 'final_failure', 'cancelled', 'resolved'].includes(dfs)
    ) {
      filter['deliveryFailure.status'] = dfs;
    } else {
      return {
        status: 400 as const,
        message: `Invalid deliveryFailureStatus filter "${deliveryFailureStatus}".`,
      };
    }
  }

  const rawFulfillment =
    typeof deliveryType === 'string' && deliveryType.trim()
      ? deliveryType.trim()
      : typeof fulfillment === 'string' && fulfillment.trim()
        ? fulfillment.trim()
        : '';
  if (rawFulfillment && rawFulfillment !== 'all') {
    if (!VALID_DELIVERY_FILTERS.has(rawFulfillment)) {
      return { status: 400 as const, message: `Invalid fulfillment filter "${rawFulfillment}".` };
    }
    filter.deliveryType = rawFulfillment;
  }

  const parsedFrom = parseDateBound(dateFrom, 'start');
  if (parsedFrom === 'invalid') {
    return { status: 400 as const, message: 'Invalid dateFrom filter.' };
  }
  const parsedTo = parseDateBound(dateTo, 'end');
  if (parsedTo === 'invalid') {
    return { status: 400 as const, message: 'Invalid dateTo filter.' };
  }
  if (parsedFrom && parsedTo && parsedFrom > parsedTo) {
    return { status: 400 as const, message: 'Start date cannot be later than end date.' };
  }
  if (parsedFrom || parsedTo) {
    filter.createdAt = {
      ...(parsedFrom ? { $gte: parsedFrom } : {}),
      ...(parsedTo ? { $lte: parsedTo } : {}),
    };
  }

  const searchRaw =
    typeof q === 'string' && q.trim()
      ? q.trim()
      : typeof search === 'string' && search.trim()
        ? search.trim()
        : '';
  if (searchRaw) {
    const cleanQ = searchRaw.slice(0, 80);
    const rx = new RegExp(escapeRegex(cleanQ), 'i');
    filter.$or = [
      { orderNumber: rx },
      { _id: cleanQ },
      { customerName: rx },
      { phone: rx },
      { 'items.name': rx },
      { 'items.sku': rx },
      { 'items.variantSku': rx },
    ];
  }

  let sortSpec: Record<string, 1 | -1> = { createdAt: -1 };
  if (typeof rawSort === 'string' && rawSort.trim()) {
    switch (rawSort.trim()) {
      case 'newest':
        sortSpec = { createdAt: -1 };
        break;
      case 'oldest':
        sortSpec = { createdAt: 1 };
        break;
      case 'updated':
        sortSpec = { lastStatusUpdateAt: -1, updatedAt: -1 };
        break;
      case 'amount_desc':
      case 'value_desc':
        sortSpec = { totalAmount: -1, createdAt: -1 };
        break;
      case 'amount_asc':
      case 'value_asc':
        sortSpec = { totalAmount: 1, createdAt: -1 };
        break;
      default:
        return { status: 400 as const, message: `Invalid sort option "${rawSort}".` };
    }
  }

  const [total, orders, summaryCounts] = await Promise.all([
    Order.countDocuments(filter),
    hasPagination
      ? Order.find(filter).sort(sortSpec).skip((page - 1) * limit).limit(limit).lean()
      : Order.find(filter).sort(sortSpec).limit(200).lean(),
    computeOrderSummaryCounts(baseScope),
  ]);

  const data =
    summary === 'true'
      ? orders.map(serializeDashboardOrderSummary)
      : orders.map(o => sanitizeOrderForCaller(o, 'merchant'));

  return {
    status: 200 as const,
    body: {
      success: true,
      data,
      summaryCounts,
      pagination: {
        total,
        page,
        limit: hasPagination ? limit : total || 1,
        totalPages: hasPagination ? Math.max(1, Math.ceil(total / limit)) : 1,
        hasNextPage: hasPagination ? page * limit < total : false,
        hasPrevPage: hasPagination ? page > 1 : false,
      },
    },
  };
}

// Get orders across all businesses owned by the authenticated merchant (or all for Admin)
router.get('/merchant', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const { businessId } = req.query;
    const baseScope: Record<string, any> = {};

    if (isAdminRole(req.user!.role)) {
      if (typeof businessId === 'string' && businessId.trim()) {
        baseScope.business = businessId.trim();
      }
      const result = await queryScopedMerchantOrders({ baseScope, query: req.query });
      if (result.status !== 200) {
        return res.status(result.status).json({ success: false, message: result.message });
      }
      return res.json(result.body);
    }

    const ownedBusinesses = await Business.find({
      owner: String(req.user!._id),
      isDeleted: { $ne: true },
    }).select('_id status');
    const activeOwnedBusinessIds = ownedBusinesses
      .filter(b => b.status === 'active')
      .map(b => String(b._id));
    const allOwnedBusinessIds = ownedBusinesses.map(b => String(b._id));

    if (typeof businessId === 'string' && businessId.trim()) {
      const requestedBusinessId = businessId.trim();
      if (!allOwnedBusinessIds.includes(requestedBusinessId)) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You do not own this business.',
        });
      }
      if (!activeOwnedBusinessIds.includes(requestedBusinessId)) {
        return res.status(403).json({
          success: false,
          message: 'Storefront must be approved and active to access merchant orders.',
        });
      }
      baseScope.business = requestedBusinessId;
    } else {
      if (activeOwnedBusinessIds.length === 0) {
        const hasPagination = req.query.page !== undefined || req.query.limit !== undefined;
        const limit = parsePositiveInt(req.query.limit, hasPagination ? 10 : 1000, 100) || 1;
        return res.json({
          success: true,
          data: [],
          summaryCounts: EMPTY_ORDER_SUMMARY_COUNTS,
          pagination: { total: 0, page: 1, limit: hasPagination ? limit : 1, totalPages: 1, hasNextPage: false, hasPrevPage: false },
        });
      }
      baseScope.business = { $in: activeOwnedBusinessIds };
    }

    const result = await queryScopedMerchantOrders({ baseScope, query: req.query });
    if (result.status !== 200) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.json(result.body);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Get orders for a business (Owning Merchant with active store, or Admin)
router.get('/business/:businessId', authenticateToken, requireRole('owner', 'admin'), async (req: AuthRequest, res: Response) => {
  try {
    const business = await Business.findById(req.params.businessId);
    if (!business || business.isDeleted) {
      return res.status(404).json({ success: false, message: 'Business not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    if (!isAdmin && String(business.owner) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You do not own this business.' });
    }

    if (!isAdmin && business.status !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'Storefront must be approved and active to access merchant orders.',
      });
    }

    const result = await queryScopedMerchantOrders({
      baseScope: { business: String(business._id) },
      query: req.query,
    });
    if (result.status !== 200) {
      return res.status(result.status).json({ success: false, message: result.message });
    }
    return res.json(result.body);
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

const ORDER_STATUS_TRANSITIONS: Record<string, string[]> = {
  Pending: ['Accepted', 'Rejected', 'Cancelled'],
  Accepted: ['Preparing', 'Cancelled'],
  Preparing: ['Ready', 'Cancelled'],
  Ready: ['Out for Delivery', 'Completed', 'Cancelled'],
  'Out for Delivery': ['Completed', 'Cancelled'],
  Completed: [],
  Cancelled: [],
  Rejected: [],
};

const VALID_ORDER_STATUSES = Object.keys(ORDER_STATUS_TRANSITIONS);

function getAllowedNextStatuses(currentStatus: string, deliveryType: string): string[] {
  if (currentStatus === 'Ready') {
    return deliveryType === 'delivery'
      ? ['Out for Delivery', 'Cancelled']
      : ['Completed', 'Cancelled'];
  }
  return ORDER_STATUS_TRANSITIONS[currentStatus] || [];
}

// Get assigned delivery orders strictly for the authenticated delivery_person
router.get(
  '/delivery/assigned',
  authenticateToken,
  requireRole('delivery_person'),
  async (req: AuthRequest, res: Response) => {
    try {
      const callerId = String(req.user!._id);
      const callerBusinessId = req.user!.assignedBusiness ? String(req.user!.assignedBusiness) : '';

      const spoofedDriver =
        req.query.deliveryPersonId ?? req.query.driverId ?? req.query.staffId;
      if (typeof spoofedDriver === 'string' && spoofedDriver.trim() && spoofedDriver.trim() !== callerId) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. Delivery personnel can only view orders assigned to themselves.',
        });
      }

      const spoofedBiz = req.query.businessId;
      if (
        typeof spoofedBiz === 'string' &&
        spoofedBiz.trim() &&
        callerBusinessId &&
        spoofedBiz.trim() !== callerBusinessId
      ) {
        return res.status(403).json({
          success: false,
          message: 'Forbidden. You can only access deliveries for your assigned business.',
        });
      }

      if (!callerBusinessId) {
        return res.json({
          success: true,
          data: [],
          counts: { readyForDelivery: 0, outForDelivery: 0, completed: 0, total: 0 },
        });
      }

      const baseFilter: Record<string, any> = {
        deliveryType: 'delivery',
        business: callerBusinessId,
        'deliveryAssignment.deliveryPersonId': callerId,
      };

      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const filter: Record<string, any> = { ...baseFilter };
      if (rawStatus && rawStatus !== 'all') {
        if (rawStatus === 'active') {
          filter.orderStatus = { $in: ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'] };
        } else if (VALID_ORDER_STATUSES.includes(rawStatus)) {
          filter.orderStatus = rawStatus;
        } else {
          return res.status(400).json({ success: false, message: `Invalid status filter "${rawStatus}".` });
        }
      }

      const [orders, allAssigned] = await Promise.all([
        Order.find(filter).sort({ createdAt: -1 }).lean(),
        Order.find(baseFilter).select('orderStatus').lean(),
      ]);

      const counts = {
        readyForDelivery: allAssigned.filter((o: any) => o.orderStatus === 'Ready').length,
        outForDelivery: allAssigned.filter((o: any) => o.orderStatus === 'Out for Delivery').length,
        completed: allAssigned.filter((o: any) => o.orderStatus === 'Completed').length,
        total: allAssigned.length,
      };

      return res.json({
        success: true,
        data: orders.map(serializeOrderForDeliveryPerson),
        counts,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Live order tracking endpoint (Authenticated owner customer, owning merchant, assigned driver, or admin; supports ETag 304)
router.get('/:id/tracking', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = String(req.params.id || '').trim();
    if (!VALID_ORDER_ID_RE.test(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid order ID format.' });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const isCustomer = String(order.customer) === String(req.user!._id);
    const isAdmin = isAdminRole(req.user!.role);
    const isMerchant = checkMerchantRole(req.user!.role);
    const isDeliveryStaff = isDeliveryPersonRole(req.user!.role);

    let isOwningMerchant = false;
    if (isMerchant) {
      const business = await Business.findById(order.business);
      isOwningMerchant = Boolean(business && String(business.owner) === String(req.user!._id));
    }

    const isAssignedDeliveryPerson = Boolean(
      isDeliveryStaff &&
      order.deliveryType === 'delivery' &&
      String(order.deliveryAssignment?.deliveryPersonId || '') === String(req.user!._id) &&
      String(req.user!.assignedBusiness || '') === String(order.business)
    );

    if (!isCustomer && !isOwningMerchant && !isAdmin && !isAssignedDeliveryPerson) {
      return res.status(403).json({ success: false, message: 'Unauthorized to track this order.' });
    }

    const viewerRole: TrackingViewerRole = isAdmin
      ? 'admin'
      : isOwningMerchant
        ? 'merchant'
        : isAssignedDeliveryPerson
          ? 'delivery_person'
          : 'customer';

    const trackingPayload = serializeOrderTrackingPayload(order, viewerRole);
    const etag = computeTrackingEtag(trackingPayload);

    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');

    const ifNoneMatch = typeof req.headers['if-none-match'] === 'string'
      ? req.headers['if-none-match'].trim()
      : '';
    if (ifNoneMatch && ifNoneMatch === etag) {
      return res.status(304).end();
    }

    return res.json({
      success: true,
      data: trackingPayload,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message || 'Failed to retrieve order tracking.' });
  }
});

// Get single order (Order customer, owning merchant, assigned delivery person, or Admin)
router.get('/:id', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const orderId = String(req.params.id || '').trim();
    if (!VALID_ORDER_ID_RE.test(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid order ID format.' });
    }

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const isCustomer = String(order.customer) === String(req.user!._id);
    const isAdmin = isAdminRole(req.user!.role);
    const isMerchantRole = checkMerchantRole(req.user!.role);
    const isDeliveryStaff = isDeliveryPersonRole(req.user!.role);

    let isOwningMerchant = false;
    if (isMerchantRole) {
      const business = await Business.findById(order.business);
      isOwningMerchant = Boolean(business && String(business.owner) === String(req.user!._id));
    }

    const isAssignedDeliveryPerson = Boolean(
      isDeliveryStaff &&
      order.deliveryType === 'delivery' &&
      String(order.deliveryAssignment?.deliveryPersonId || '') === String(req.user!._id) &&
      String(req.user!.assignedBusiness || '') === String(order.business)
    );

    if (!isCustomer && !isOwningMerchant && !isAdmin && !isAssignedDeliveryPerson) {
      return res.status(403).json({ success: false, message: 'Unauthorized to view this order.' });
    }

    if (isAssignedDeliveryPerson && !isCustomer && !isOwningMerchant && !isAdmin) {
      return res.json({
        success: true,
        data: serializeOrderForDeliveryPerson(order),
      });
    }

    // Customers viewing their own orders should receive full saved order snapshots without internal merchant commission data.
    if (isCustomer && !isOwningMerchant && !isAdmin) {
      return res.json({
        success: true,
        data: sanitizeCustomerOrderPayload(order),
      });
    }

    return res.json({
      success: true,
      data: sanitizeOrderForCaller(order, isAdmin ? 'admin' : 'merchant'),
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Reorder currently purchasable items from a historical customer order into cart
router.post('/:id/reorder', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user!._id);
    if (!checkReorderRateLimit(userId)) {
      return res.status(429).json({
        success: false,
        code: 'REORDER_RATE_LIMITED',
        message: 'Too many reorder requests. Please wait a moment before trying again.',
      });
    }

    const headerKey =
      extractSingleHeaderValue(req.headers['idempotency-key']) ??
      extractSingleHeaderValue(req.headers['x-idempotency-key']);
    const bodyKey = req.body?.idempotencyKey;
    if (
      typeof headerKey === 'string' &&
      headerKey.trim() &&
      typeof bodyKey === 'string' &&
      bodyKey.trim() &&
      headerKey.trim() !== bodyKey.trim()
    ) {
      return res.status(400).json({
        success: false,
        code: 'IDEMPOTENCY_KEY_MISMATCH',
        message: 'Conflicting Idempotency-Key header and body idempotencyKey.',
      });
    }

    const outcome = await reorderFromCustomerOrder({
      userId,
      orderId: req.params.id,
      replaceCart: req.body?.replaceCart === true,
      idempotencyKey: headerKey ?? bodyKey,
    });

    return res.json({
      success: true,
      idempotentReplay: Boolean(outcome.idempotentReplay),
      message: outcome.partialSuccess
        ? `Added available items from Order #${outcome.orderNumber} to your cart (some items could not be added cleanly).`
        : `Added ${outcome.addedItems.length} item(s) from Order #${outcome.orderNumber} to your cart.`,
      data: outcome,
    });
  } catch (error: any) {
    if (error instanceof CartError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to reorder items.' });
  }
});

// Customer-only pending order cancellation workflow
router.post('/:id/cancel', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    if (String(order.customer) !== String(req.user!._id)) {
      return res.status(403).json({ success: false, message: 'Forbidden. You can only cancel your own orders.' });
    }

    if (order.orderStatus !== 'Pending') {
      return res.status(400).json({
        success: false,
        message: 'This order has already been processed and cannot be cancelled.',
      });
    }

    const cleanReason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 300)
        : 'Cancelled by customer';

    const hasPendingCancelRequest = order.cancellationRequest?.status === 'Requested';
    const cancelNow = new Date();
    const cancelSetPayload: Record<string, any> = {
      orderStatus: 'Cancelled',
      lastStatusUpdateAt: cancelNow,
    };
    const cancelPushPayload: Record<string, any> = {
      statusHistory: {
        previousStatus: 'Pending',
        newStatus: 'Cancelled',
        actor: String(req.user!._id),
        actorRole: req.user!.role,
        source: 'customer',
        reason: cleanReason,
        timestamp: cancelNow,
      },
    };
    if (hasPendingCancelRequest) {
      cancelSetPayload['cancellationRequest.status'] = 'Approved';
      cancelSetPayload['cancellationRequest.reviewedBy'] = String(req.user!._id);
      cancelSetPayload['cancellationRequest.reviewedByName'] =
        req.user!.name || req.user!.email || 'Customer';
      cancelSetPayload['cancellationRequest.reviewedByRole'] = req.user!.role;
      cancelSetPayload['cancellationRequest.reviewedAt'] = cancelNow;
      cancelPushPayload['cancellationRequest.history'] = {
        status: 'Approved',
        actor: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || 'Customer',
        actorRole: req.user!.role,
        reason: cleanReason,
        timestamp: cancelNow,
      };
    }

    const cancelled = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: 'Pending' },
      {
        $set: cancelSetPayload,
        $push: cancelPushPayload,
      },
      { returnDocument: 'after' }
    );

    if (!cancelled) {
      return res.status(409).json({
        success: false,
        message: 'This order has already been processed and cannot be cancelled.',
      });
    }

    try {
      const restocked = await restockOrderInventoryOnce({
        orderId: String(cancelled._id),
        movementType: 'order_cancellation',
        reason: cleanReason,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email,
        actorRole: req.user!.role,
      });
      if (restocked) {
        cancelled.inventoryRestored = true;
      }
    } catch (restoreErr) {
      console.error(`[Order Cancel Stock Restore Error] Order ${cancelled._id}:`, restoreErr);
    }

    await syncOfflineCollectionCancelledIfPending({
      orderId: String(cancelled._id),
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorName: req.user!.name || req.user!.email || '',
      reason: cleanReason,
    });

    try {
      await restoreCouponForOrderIfPermitted({
        order: cancelled,
        trigger: 'cancelled',
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        reason: cleanReason,
      });
    } catch (couponErr) {
      console.warn('[Order Cancel Coupon Restore Warning]:', couponErr);
    }

    try {
      await reverseOrderLoyaltyAndReferralOnRefundOrCancel({
        order: cancelled,
        trigger: 'cancelled',
        trancheKey: `cancel:${String(cancelled._id)}`,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        reason: cleanReason,
      });
    } catch (loyaltyErr) {
      console.warn('[Order Cancel Loyalty Reversal Warning]:', loyaltyErr);
    }

    const business = await Business.findById(order.business);
    try {
      await notifyOrderCancelledNotifications({
        order: cancelled,
        business,
        reason: cleanReason,
        cancelSequence: Array.isArray((cancelled as any).statusHistory)
          ? (cancelled as any).statusHistory.length
          : 1,
      });
    } catch (notifyErr) {
      console.warn('[Order Cancel Notification Warning]:', notifyErr);
    }

    return res.json({
      success: true,
      message: 'Order cancelled successfully.',
      data: cancelled,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Shared atomic status transition handler for /status, /accept, and /reject
async function executeOrderStatusTransition(params: {
  orderId: string;
  req: AuthRequest;
  res: Response;
  targetStatus: unknown;
  reason?: unknown;
  adminOverrideInput?: unknown;
  requireReasonForReject?: boolean;
}) {
  const { orderId, req, res, targetStatus, reason, adminOverrideInput, requireReasonForReject = true } = params;

  for (const field of [...PROTECTED_PAYMENT_BODY_FIELDS, 'paymentMethod'] as const) {
    if (req.body?.[field] !== undefined) {
      return res.status(400).json({
        success: false,
        message: `Payment status cannot be modified through the order status endpoint (protected field: "${field}").`,
      });
    }
  }

  for (const field of [
    'thirdPartyDelivery',
    'bookingId',
    'trackingReference',
    'trackingUrl',
    'bookingStatus',
    'source',
    'statusHistory',
    'lastStatusUpdateAt',
  ] as const) {
    if (req.body?.[field] !== undefined) {
      return res.status(400).json({
        success: false,
        message: `Order tracking/status metadata cannot be manually supplied (protected field: "${field}").`,
      });
    }
  }

  const isAdmin = isAdminRole(req.user!.role);
  const isAdminOverride = adminOverrideInput === true;

  if (adminOverrideInput !== undefined && !isAdmin) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden. Only platform administrators can perform a status override.',
    });
  }

  if (typeof targetStatus !== 'string' || !VALID_ORDER_STATUSES.includes(targetStatus)) {
    return res.status(400).json({
      success: false,
      message: `Invalid status. Must be one of: ${VALID_ORDER_STATUSES.join(', ')}`,
    });
  }

  const cleanReason =
    typeof reason === 'string' ? reason.trim().slice(0, 300) : '';

  if (isAdminOverride && cleanReason.length < 5) {
    return res.status(400).json({
      success: false,
      message: 'An administrative status override requires a reason of at least 5 characters.',
    });
  }

  if (
    requireReasonForReject &&
    targetStatus === 'Rejected' &&
    !isAdminOverride &&
    cleanReason.length < 3
  ) {
    return res.status(400).json({
      success: false,
      message: 'A clear rejection reason (at least 3 characters) is required when rejecting an order.',
    });
  }

  const order = await Order.findById(orderId);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Order not found.' });
  }

  // Verify ownership/assignment strictly from database records (never trust body businessId/merchantId)
  const business = await Business.findById(order.business);
  const isMerchant = checkMerchantRole(req.user!.role);
  const isDeliveryStaff = isDeliveryPersonRole(req.user!.role);
  const isOwningMerchant = Boolean(
    isMerchant && business && String(business.owner) === String(req.user!._id)
  );
  const isAssignedDeliveryPerson = Boolean(
    isDeliveryStaff &&
    order.deliveryType === 'delivery' &&
    business &&
    !business.isDeleted &&
    String(order.deliveryAssignment?.deliveryPersonId || '') === String(req.user!._id) &&
    String(req.user!.assignedBusiness || '') === String(order.business)
  );

  if (isDeliveryStaff && !isAdmin && !isMerchant) {
    if (!isAssignedDeliveryPerson) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You are not assigned to deliver this order.',
      });
    }
    if (targetStatus !== 'Out for Delivery' && targetStatus !== 'Completed') {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Assigned delivery personnel can only update "Out for Delivery" or "Completed" statuses.',
      });
    }
  } else if (!isAdmin && !isOwningMerchant) {
    return res.status(403).json({
      success: false,
      message: 'Forbidden. You do not own the business associated with this order.',
    });
  }

  if (!isAdmin && business && business.status !== 'active') {
    return res.status(403).json({
      success: false,
      code: 'BUSINESS_NOT_ACTIVE',
      message:
        business.status === 'suspended'
          ? 'This business storefront is currently suspended. Merchant order updates are blocked.'
          : `Order status updates are disabled while the business is in "${business.status}" state.`,
    });
  }

  if (targetStatus === order.orderStatus) {
    return res.status(400).json({
      success: false,
      message: `Order is already in "${order.orderStatus}" status.`,
    });
  }

  if (!isAdminOverride) {
    const allowedNext = getAllowedNextStatuses(order.orderStatus, order.deliveryType);
    if (!allowedNext.includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status transition from "${order.orderStatus}" to "${targetStatus}" for ${order.deliveryType} order.`,
      });
    }
  }

  if (targetStatus === 'Out for Delivery' && order.deliveryType !== 'delivery') {
    return res.status(400).json({
      success: false,
      message: 'Pickup orders cannot transition to "Out for Delivery".',
    });
  }

  const ACTIVE_TP_BOOKING_STATUSES = new Set([
    'booking_pending',
    'booked',
    'pickup_assigned',
    'picked_up',
    'in_transit',
    'delivered',
  ]);
  if (
    order.deliveryType === 'delivery' &&
    order.deliveryFulfillmentMode === 'third_party' &&
    ACTIVE_TP_BOOKING_STATUSES.has(String(order.thirdPartyDelivery?.status || '')) &&
    (targetStatus === 'Out for Delivery' || targetStatus === 'Completed') &&
    !isAdminOverride
  ) {
    return res.status(403).json({
      success: false,
      code: 'THIRD_PARTY_STATUS_PROTECTED',
      message: `Order "${targetStatus}" status is managed by verified third-party delivery partner events while a booking is active.`,
    });
  }

  if (targetStatus === 'Completed' && order.deliveryType === 'pickup') {
    try {
      const completedOrder = await completePickupHandover({
        orderId: String(order._id),
        otp: req.body?.otp,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: cleanReason,
        adminOverride: isAdminOverride,
      });
      return res.json({
        success: true,
        message: 'Pickup order handed over and marked Completed.',
        data: completedOrder,
      });
    } catch (pickupErr: any) {
      if (pickupErr instanceof PickupError || pickupErr instanceof PickupOtpError) {
        return res.status(pickupErr.statusCode).json({
          success: false,
          code: pickupErr.code,
          message: pickupErr.message,
          ...(pickupErr.details ? { data: pickupErr.details } : {}),
        });
      }
      throw pickupErr;
    }
  }

  if (targetStatus === 'Completed' && order.deliveryType === 'delivery') {
    try {
      const completedDelivery = await completeDeliveryHandover({
        orderId: String(order._id),
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: cleanReason,
        adminOverride: isAdminOverride,
      });
      return res.json({
        success: true,
        message: 'Delivery confirmed and order marked Completed.',
        data: isDeliveryStaff && !isAdmin && !isMerchant
          ? serializeOrderForDeliveryPerson(completedDelivery)
          : sanitizeOrderForCaller(completedDelivery, isAdmin ? 'admin' : 'merchant'),
      });
    } catch (deliveryErr: any) {
      if (deliveryErr instanceof DeliveryError) {
        return res.status(deliveryErr.statusCode).json({
          success: false,
          code: deliveryErr.code,
          message: deliveryErr.message,
          ...(deliveryErr.details ? { data: deliveryErr.details } : {}),
        });
      }
      throw deliveryErr;
    }
  }

  const historyReason = isAdminOverride
    ? `[Admin Override] ${cleanReason}`
    : cleanReason || (targetStatus === 'Accepted' ? 'Accepted by merchant' : '');

  const transitionNow = new Date();
  const statusSetPayload: Record<string, any> = {
    orderStatus: targetStatus,
    lastStatusUpdateAt: transitionNow,
  };
  let generatedPickupOtpPlaintext: string | null = null;
  if (targetStatus === 'Ready' && order.deliveryType === 'pickup') {
    const issuedOtp = createInitialPickupOtpRecord(String(order._id), transitionNow);
    generatedPickupOtpPlaintext = issuedOtp.otp;
    statusSetPayload.readyForPickupAt = transitionNow;
    statusSetPayload.pickupOtp = issuedOtp.pickupOtp;
  } else if (targetStatus === 'Out for Delivery' && order.deliveryType === 'delivery') {
    statusSetPayload.dispatchedAt = order.dispatchedAt || transitionNow;
    statusSetPayload.outForDeliveryAt = transitionNow;
  }

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, orderStatus: order.orderStatus },
    {
      $set: statusSetPayload,
      $push: {
        statusHistory: {
          previousStatus: order.orderStatus,
          newStatus: targetStatus,
          actor: String(req.user!._id),
          actorRole: req.user!.role,
          source: isAdminOverride
            ? 'admin_override'
            : isDeliveryStaff && !isAdmin && !isMerchant
              ? 'delivery_staff'
              : isMerchant
                ? 'merchant'
                : 'admin',
          reason: historyReason,
          timestamp: transitionNow,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    return res.status(409).json({
      success: false,
      message: 'Order status was concurrently modified. Please refresh and try again.',
    });
  }

  const wasNonTerminalInventoryHeld =
    order.orderStatus !== 'Completed' &&
    order.orderStatus !== 'Cancelled' &&
    order.orderStatus !== 'Rejected';
  if (wasNonTerminalInventoryHeld && (targetStatus === 'Cancelled' || targetStatus === 'Rejected')) {
    try {
      const restocked = await restockOrderInventoryOnce({
        orderId: String(updated._id),
        movementType: 'order_cancellation',
        reason: historyReason || `Order marked ${targetStatus}`,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email,
        actorRole: req.user!.role,
      });
      if (restocked) {
        updated.inventoryRestored = true;
      }
    } catch (restoreErr) {
      console.error(`[Order Status Stock Restore Error] Order ${updated._id}:`, restoreErr);
    }

    await syncOfflineCollectionCancelledIfPending({
      orderId: String(updated._id),
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      actorName: req.user!.name || req.user!.email || '',
      reason: historyReason || `Order marked ${targetStatus}`,
    });

    try {
      await restoreCouponForOrderIfPermitted({
        order: updated,
        trigger: targetStatus === 'Rejected' ? 'rejected' : 'cancelled',
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        reason: historyReason || `Order marked ${targetStatus}`,
      });
    } catch (couponErr) {
      console.warn('[Order Status Coupon Restore Warning]:', couponErr);
    }

    try {
      await reverseOrderLoyaltyAndReferralOnRefundOrCancel({
        order: updated,
        trigger: 'cancelled',
        trancheKey: `cancel_status:${String(updated._id)}`,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        reason: historyReason || `Order marked ${targetStatus}`,
      });
    } catch (loyaltyErr) {
      console.warn('[Order Status Loyalty Reversal Warning]:', loyaltyErr);
    }
  }

  let responseOrder: any = updated;
  if (targetStatus === 'Ready' && order.deliveryType === 'pickup' && generatedPickupOtpPlaintext) {
    responseOrder = await dispatchReadyForPickupOtpDelivery({
      order: updated,
      business,
      otp: generatedPickupOtpPlaintext,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
      now: transitionNow,
    });
    generatedPickupOtpPlaintext = null;
  } else {
    if (targetStatus === 'Out for Delivery' && order.deliveryType === 'delivery') {
      try {
        await AuditLog.create({
          actor: String(req.user!._id),
          actorRole: req.user!.role,
          action: 'order.out_for_delivery',
          targetType: 'order',
          targetId: String(updated._id),
          details: {
            orderNumber: updated.orderNumber,
            businessId: String(updated.business),
            outForDeliveryAt: transitionNow.toISOString(),
            assignedDeliveryPersonId: updated.deliveryAssignment?.deliveryPersonId || null,
            reason: historyReason,
          },
        });
      } catch {
        // Non-blocking audit log fallback
      }
    }

    try {
      const courierName = updated.deliveryAssignment?.deliveryPersonName
        ? String(updated.deliveryAssignment.deliveryPersonName)
        : undefined;
      await notifyOrderStatusChangeNotifications({
        order: updated,
        business,
        targetStatus: String(targetStatus),
        reason: cleanReason,
        courierName,
        statusSequence: Array.isArray((updated as any).statusHistory)
          ? (updated as any).statusHistory.length
          : transitionNow.getTime(),
        adminOverride: isAdminOverride,
        isDeliveryStaff,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email,
      });
    } catch (notifyErr) {
      console.warn('[Order Status Notification Warning]:', notifyErr);
    }
  }

  return res.json({
    success: true,
    message: `Order status updated to ${targetStatus}.`,
    data: isDeliveryStaff && !isAdmin && !isMerchant
      ? serializeOrderForDeliveryPerson(responseOrder)
      : sanitizeOrderForCaller(responseOrder, isAdmin ? 'admin' : 'merchant'),
  });
}

// Accept an incoming pending order (Owning Merchant or Admin; preserves existing checkout stock deduction)
router.post('/:id/accept', authenticateToken, requireRole('owner', 'admin'), merchantOrderOpsLimiter, async (req: AuthRequest, res: Response) => {
  try {
    return await executeOrderStatusTransition({
      orderId: req.params.id,
      req,
      res,
      targetStatus: 'Accepted',
      reason: req.body?.reason,
      requireReasonForReject: true,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Reject a pending order with mandatory reason & idempotent stock restoration
router.post('/:id/reject', authenticateToken, requireRole('owner', 'admin'), merchantOrderOpsLimiter, async (req: AuthRequest, res: Response) => {
  try {
    return await executeOrderStatusTransition({
      orderId: req.params.id,
      req,
      res,
      targetStatus: 'Rejected',
      reason: req.body?.reason,
      requireReasonForReject: true,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Complete counter pickup handover with verified Pickup OTP (Ready -> Completed, Pickup orders only, owning merchant or admin)
router.post(
  '/:id/pickup-handover',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const completedOrder = await completePickupHandover({
        orderId: req.params.id,
        otp: req.body?.otp,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: req.body?.note ?? req.body?.reason,
        verificationMethod: req.body?.verificationMethod,
        adminOverride: req.body?.adminOverride === true && isAdminRole(req.user!.role),
      });

      return res.json({
        success: true,
        message: 'Pickup handover completed.',
        data: completedOrder,
      });
    } catch (error: any) {
      if (error instanceof PickupError || error instanceof PickupOtpError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to complete pickup handover.' });
    }
  }
);

// Verify 6-digit Pickup OTP supplied by customer and complete counter handover atomically (Owning merchant or Admin)
router.post(
  '/:id/pickup-otp/verify',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const completedOrder = await verifyPickupOtpAndCompleteHandover({
        orderId: req.params.id,
        otp: req.body?.otp,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: req.body?.note ?? req.body?.reason,
        adminOverride: req.body?.adminOverride === true && isAdminRole(req.user!.role),
      });

      return res.json({
        success: true,
        message: 'Pickup OTP verified and handover completed.',
        data: completedOrder,
      });
    } catch (error: any) {
      if (error instanceof PickupOtpError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to verify pickup OTP.' });
    }
  }
);

// Regenerate and resend Pickup OTP for customer's own eligible Ready for Pickup order (never leaks OTP or hash)
router.post('/:id/pickup-otp/resend', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const updatedOrder = await resendCustomerPickupOtp({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      actorRole: req.user!.role,
    });

    const deliveryStatus = updatedOrder?.pickupOtp?.delivery?.status;
    return res.json({
      success: true,
      message:
        deliveryStatus === 'sent'
          ? 'A new Pickup OTP was generated and sent to your registered email.'
          : 'A new Pickup OTP was generated (note: external email OTP delivery is not configured on this server).',
      data: updatedOrder,
    });
  } catch (error: any) {
    if (error instanceof PickupOtpError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to resend pickup OTP.' });
  }
});

// Assign or reassign a delivery person affiliated with the store to a delivery order (Owning merchant or Admin)
router.post(
  '/:id/delivery-assign',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await assignDeliveryPersonToOrder({
        orderId: req.params.id,
        deliveryPersonId: req.body?.deliveryPersonId,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: req.body?.note ?? req.body?.reason,
      });

      const isAdmin = isAdminRole(req.user!.role);
      return res.json({
        success: true,
        idempotentReplay: result.idempotentReplay,
        action: result.action,
        message:
          result.action === 'unchanged'
            ? 'Delivery person is already assigned to this order.'
            : result.action === 'reassigned'
              ? 'Delivery order reassigned successfully.'
              : 'Delivery person assigned successfully.',
        data: sanitizeOrderForCaller(result.order, isAdmin ? 'admin' : 'merchant'),
      });
    } catch (error: any) {
      if (error instanceof DeliveryError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to assign delivery person.' });
    }
  }
);

// Confirm merchant-managed delivery completion (Out for Delivery -> Completed; owning merchant, assigned delivery person, or Admin)
router.post(
  '/:id/delivery-complete',
  authenticateToken,
  requireRole('owner', 'delivery_person', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const isAdmin = isAdminRole(req.user!.role);
      const isDeliveryStaff = isDeliveryPersonRole(req.user!.role);
      const completedOrder = await completeDeliveryHandover({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: req.body?.note ?? req.body?.reason,
        adminOverride: req.body?.adminOverride === true && isAdmin,
      });

      return res.json({
        success: true,
        message: 'Delivery confirmed and order marked Completed.',
        data: isDeliveryStaff && !isAdmin
          ? serializeOrderForDeliveryPerson(completedOrder)
          : sanitizeOrderForCaller(completedOrder, isAdmin ? 'admin' : 'merchant'),
      });
    } catch (error: any) {
      if (error instanceof DeliveryError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to complete delivery handover.' });
    }
  }
);

// Record an active fulfillment/delivery progress note in statusHistory without altering state
router.post('/:id/progress', authenticateToken, requireRole('owner', 'admin'), merchantOrderOpsLimiter, async (req: AuthRequest, res: Response) => {
  try {
    for (const field of [...PROTECTED_PAYMENT_BODY_FIELDS, 'paymentMethod', 'statusHistory', 'lastStatusUpdateAt'] as const) {
      if (req.body?.[field] !== undefined) {
        return res.status(400).json({
          success: false,
          message: `Protected field "${field}" cannot be modified through fulfillment progress endpoint.`,
        });
      }
    }

    const cleanNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '';
    if (cleanNote.length < 3) {
      return res.status(400).json({
        success: false,
        message: 'A fulfillment progress note of at least 3 characters is required.',
      });
    }

    const order = await Order.findById(req.params.id);
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    const isAdmin = isAdminRole(req.user!.role);
    const business = await Business.findById(order.business);
    const isOwningMerchant = Boolean(business && String(business.owner) === String(req.user!._id));
    if (!isAdmin && !isOwningMerchant) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. You do not own the business associated with this order.',
      });
    }

    if (['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)) {
      return res.status(400).json({
        success: false,
        message: `Cannot record progress updates on a ${order.orderStatus.toLowerCase()} order.`,
      });
    }

    const progressNow = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] } },
      {
        $set: { lastStatusUpdateAt: progressNow },
        $push: {
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: order.orderStatus,
            actor: String(req.user!._id),
            actorRole: req.user!.role,
            source: isAdmin ? 'admin' : 'merchant',
            reason: cleanNote,
            timestamp: progressNow,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      return res.status(409).json({
        success: false,
        message: 'Order was concurrently updated. Please refresh and try again.',
      });
    }

    if (req.body?.notifyCustomer !== false) {
      try {
        await createSafeOrderNotification({
          userId: String(order.customer),
          recipientRole: 'customer',
          title: `Order #${order.orderNumber} Update`,
          message: `${business?.name || 'Store'}: ${cleanNote}`,
          type: 'order',
          eventType: 'order_progress_note',
          orderId: String(order._id),
          businessId: order.business ? String(order.business) : '',
          metadata: { orderNumber: order.orderNumber, orderStatus: order.orderStatus },
        });
      } catch (notifyErr) {
        console.warn('[Order Progress Notification Warning]:', notifyErr);
      }
    }

    return res.json({
      success: true,
      message: 'Fulfillment progress note recorded.',
      data: updated,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Update order status (Owning Merchant, Assigned Delivery Person for delivery transitions, or Admin; keeps paymentStatus strictly separate)
router.put('/:id/status', authenticateToken, requireRole('owner', 'delivery_person', 'admin'), merchantOrderOpsLimiter, async (req: AuthRequest, res: Response) => {
  try {
    return await executeOrderStatusTransition({
      orderId: req.params.id,
      req,
      res,
      targetStatus: req.body?.status,
      reason: req.body?.reason,
      adminOverrideInput: req.body?.adminOverride,
      requireReasonForReject: true,
    });
  } catch (error: any) {
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Separate authorized payment confirmation & outcome endpoint (Owning Merchant, Assigned Delivery Personnel for COD, or Admin)
router.put('/:id/payment', authenticateToken, requireRole('owner', 'delivery_person', 'admin'), merchantOrderOpsLimiter, async (req: AuthRequest, res: Response) => {
  try {
    const { paymentStatus, confirmed, reference, reason, refundAmount, collectedAmount } = req.body || {};
    const isDeliveryStaff = isDeliveryPersonRole(req.user!.role) && !isAdminRole(req.user!.role) && !checkMerchantRole(req.user!.role);

    if (paymentStatus === 'paid') {
      if (confirmed !== true) {
        return res.status(400).json({
          success: false,
          message: 'Explicit payment confirmation (paymentStatus: "paid", confirmed: true) is required.',
        });
      }

      const idempotencyKey =
        extractSingleHeaderValue(req.headers['idempotency-key']) ??
        extractSingleHeaderValue(req.headers['x-idempotency-key']) ??
        req.body?.idempotencyKey;

      const result = await confirmOfflinePayment({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorName: req.user!.name || req.user!.email || '',
        collectedAmount,
        reference,
        reason,
        idempotencyKey,
      });

      const responseData = isDeliveryStaff
        ? serializeOrderForDeliveryPerson(result.order)
        : sanitizeOrderForCaller(
            result.order,
            isAdminRole(req.user!.role) ? 'admin' : 'merchant'
          );

      return res.json({
        success: true,
        idempotentReplay: result.idempotentReplay,
        message: result.idempotentReplay
          ? 'Payment collection confirmation already recorded.'
          : 'Payment confirmed successfully.',
        data: responseData,
      });
    }

    if (isDeliveryStaff) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden. Delivery personnel cannot directly mark payments failed or issue refunds; report a collection issue instead.',
      });
    }

    if (paymentStatus === 'failed' || paymentStatus === 'refunded') {
      const updated = await updatePaymentOutcome({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        targetStatus: paymentStatus,
        reference,
        reason,
        refundAmount,
      });

      const isPartialRefund =
        paymentStatus === 'refunded' && updated.paymentStatus === 'paid';

      return res.json({
        success: true,
        message: isPartialRefund
          ? `Partial refund recorded (₹${Number(updated.refundedAmount || 0).toFixed(2)} refunded).`
          : `Payment status updated to ${paymentStatus}.`,
        data: sanitizeOrderForCaller(
          updated,
          isAdminRole(req.user!.role) ? 'admin' : 'merchant'
        ),
      });
    }

    return res.status(400).json({
      success: false,
      message: 'Invalid paymentStatus update. Allowed targets: "paid" (with confirmed: true), "failed", or "refunded".',
    });
  } catch (error: any) {
    if (error instanceof PaymentError) {
      return res.status(error.statusCode).json({
        success: false,
        ...(error.code ? { code: error.code } : {}),
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error.message });
  }
});

// Report a COD / Pay-at-Store collection issue (Owning Merchant, Assigned Delivery Personnel for COD, or Admin)
router.post(
  '/:id/payment/issue',
  authenticateToken,
  requireRole('owner', 'delivery_person', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const isDeliveryStaff =
        isDeliveryPersonRole(req.user!.role) &&
        !isAdminRole(req.user!.role) &&
        !checkMerchantRole(req.user!.role);

      const updated = await reportOfflinePaymentIssue({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        actorName: req.user!.name || req.user!.email || '',
        issueCode: req.body?.issueCode,
        reason: req.body?.reason,
        markFailed: req.body?.markFailed === true && !isDeliveryStaff,
      });

      const responseData = isDeliveryStaff
        ? serializeOrderForDeliveryPerson(updated)
        : sanitizeOrderForCaller(
            updated,
            isAdminRole(req.user!.role) ? 'admin' : 'merchant'
          );

      return res.json({
        success: true,
        message: 'Collection issue recorded cleanly.',
        data: responseData,
      });
    } catch (error: any) {
      if (error instanceof PaymentError) {
        return res.status(error.statusCode).json({
          success: false,
          ...(error.code ? { code: error.code } : {}),
          message: error.message,
        });
      }
      return res.status(500).json({ success: false, message: error.message });
    }
  }
);

// Customer submits a cancellation request (Pending | Accepted | Preparing)
router.post('/:id/cancellation-request', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const order = await submitCustomerCancellationRequest({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      actorRole: req.user!.role,
      reason: req.body?.reason,
      explanation: req.body?.explanation,
    });

    return res.status(201).json({
      success: true,
      message: 'Cancellation request submitted for review.',
      data: sanitizeCustomerOrderPayload(order),
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to submit cancellation request.' });
  }
});

// Owning merchant or admin approves or rejects a customer cancellation request
router.post(
  '/:id/cancellation-request/review',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { order, idempotentReplay } = await reviewCancellationRequest({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        action: req.body?.action ?? req.body?.status,
        reason: req.body?.reason,
      });

      const decisionLabel =
        order.cancellationRequest?.status === 'Approved' ? 'approved' : 'rejected';
      return res.json({
        success: true,
        idempotentReplay,
        message: `Cancellation request ${decisionLabel}.`,
        data: order,
      });
    } catch (error: any) {
      if (error instanceof CancellationRefundError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to review cancellation request.' });
    }
  }
);

// Customer, Owning Merchant, or Admin fetches itemized refund history & refundable balance for an order
router.get('/:id/refunds', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const details = await getOrderRefundsForViewer({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorRole: req.user!.role,
    });
    return res.json({
      success: true,
      data: details,
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to fetch order refunds.' });
  }
});

// Customer submits a refund request for a paid eligible order (partial or full)
router.post('/:id/refund-request', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const idempotencyKey =
      extractSingleHeaderValue(req.headers['idempotency-key']) ??
      extractSingleHeaderValue(req.headers['x-idempotency-key']) ??
      req.body?.idempotencyKey;

    const order = await submitCustomerRefundRequest({
      orderId: req.params.id,
      customerId: String(req.user!._id),
      actorRole: req.user!.role,
      reason: req.body?.reason,
      explanation: req.body?.explanation,
      requestedAmount: req.body?.requestedAmount,
      idempotencyKey,
    });

    return res.status(201).json({
      success: true,
      message: 'Refund request submitted for review.',
      data: sanitizeCustomerOrderPayload(order),
    });
  } catch (error: any) {
    if (error instanceof CancellationRefundError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({ success: false, message: error?.message || 'Failed to submit refund request.' });
  }
});

// Owning merchant (or admin) adds contextual review info to a refund request without approving/issuing funds
router.post(
  '/:id/refund-request/merchant-note',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const order = await submitMerchantRefundNote({
        orderId: req.params.id,
        refundId: req.body?.refundId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        note: req.body?.note,
      });
      const viewer = isAdminRole(req.user!.role) ? 'admin' : 'merchant';
      return res.json({
        success: true,
        message: 'Merchant review information attached for administrator review.',
        data: sanitizeOrderForCaller(order, viewer),
      });
    } catch (error: any) {
      if (error instanceof CancellationRefundError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to attach merchant review note.' });
    }
  }
);

// Moves a refund request to Under Review, Approved, Rejected, or Cancelled (gateway/online orders strictly Admin-only)
router.post(
  '/:id/refund-request/review',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { order, idempotentReplay } = await reviewRefundRequest({
        orderId: req.params.id,
        refundId: req.body?.refundId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        action: req.body?.action ?? req.body?.status,
        reason: req.body?.reason,
        approvedAmount: req.body?.approvedAmount,
      });

      const viewer = isAdminRole(req.user!.role) ? 'admin' : 'merchant';
      return res.json({
        success: true,
        idempotentReplay,
        message: `Refund request updated to ${order.refundRequest?.status}.`,
        data: sanitizeOrderForCaller(order, viewer),
      });
    } catch (error: any) {
      if (error instanceof CancellationRefundError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to review refund request.' });
    }
  }
);

// Initiates verified gateway refund (Admin-only for gateway orders) or records offline receipt for Approved refunds
router.post(
  '/:id/refund-request/process',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const { order, idempotentReplay } = await processVerifiedRefundRequest({
        orderId: req.params.id,
        refundId: req.body?.refundId,
        actorId: String(req.user!._id),
        actorRole: req.user!.role,
        providerConfirmed: req.body?.providerConfirmed,
        providerRefundReference: req.body?.providerRefundReference ?? req.body?.reference,
        reason: req.body?.reason,
        retry: req.body?.retry === true,
        providerTransactionDetails: req.body?.providerTransactionDetails ?? null,
      });

      const viewer = isAdminRole(req.user!.role) ? 'admin' : 'merchant';
      return res.json({
        success: true,
        idempotentReplay,
        message: 'Verified refund update recorded.',
        data: sanitizeOrderForCaller(order, viewer),
      });
    } catch (error: any) {
      if (error instanceof CancellationRefundError) {
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details ? { data: error.details } : {}),
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Failed to record refund settlement.' });
    }
  }
);

// Report a delivery failure, failed attempt, customer unavailable, or delay (Merchant owner, assigned driver, or Admin)
router.post('/:id/delivery-failure', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const result = await reportDeliveryFailureOrDelay({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorName: req.user!.name || req.user!.email || req.user!.role,
      actorRole: req.user!.role,
      code: req.body?.code,
      reason: req.body?.reason,
      note: req.body?.note,
      scheduledRetryFor: req.body?.scheduledRetryFor,
    });

    const isAdmin = isAdminRole(req.user!.role);
    const isDeliveryStaff = isDeliveryPersonRole(req.user!.role);
    return res.json({
      success: true,
      message:
        result.order.deliveryFailure?.status === 'delayed'
          ? 'Delivery delay recorded and customer notified.'
          : result.order.deliveryFailure?.status === 'final_failure'
            ? 'Delivery marked as final failure requiring manual resolution or cancellation.'
            : 'Delivery failure recorded; redelivery/retry or cancellation is now available.',
      data:
        isDeliveryStaff && !isAdmin
          ? serializeOrderForDeliveryPerson(result.order)
          : sanitizeOrderForCaller(result.order, isAdmin ? 'admin' : 'merchant'),
    });
  } catch (error: any) {
    if (error instanceof DeliveryFailureError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to record delivery failure.',
    });
  }
});

// Retry or reschedule failed delivery and obtain fresh third-party quote/booking without double-charging (Merchant owner or Admin)
router.post(
  '/:id/delivery-retry',
  authenticateToken,
  requireRole('owner', 'admin'),
  async (req: AuthRequest, res: Response) => {
    try {
      const result = await retryFailedDelivery({
        orderId: req.params.id,
        actorId: String(req.user!._id),
        actorName: req.user!.name || req.user!.email || req.user!.role,
        actorRole: req.user!.role,
        note: req.body?.note ?? req.body?.reason,
        scheduledRetryFor: req.body?.scheduledRetryFor,
        rebookThirdParty: req.body?.rebookThirdParty,
        overrideLimit: req.body?.overrideLimit === true,
      });

      const isAdmin = isAdminRole(req.user!.role);
      return res.json({
        success: true,
        bookingAttempted: result.bookingAttempted,
        ...(result.freshQuote ? { freshQuote: result.freshQuote } : {}),
        message: result.bookingAttempted
          ? 'Delivery retry arranged with fresh third-party booking at no extra customer charge.'
          : 'Delivery retry/reschedule recorded cleanly.',
        data: sanitizeOrderForCaller(result.order, isAdmin ? 'admin' : 'merchant'),
      });
    } catch (error: any) {
      if (error instanceof DeliveryFailureError) {
        const viewer = isAdminRole(req.user!.role) ? 'admin' : 'merchant';
        return res.status(error.statusCode).json({
          success: false,
          code: error.code,
          message: error.message,
          ...(error.details?.order ? { data: sanitizeOrderForCaller(error.details.order, viewer) } : {}),
        });
      }
      return res.status(500).json({
        success: false,
        message: error?.message || 'Failed to retry delivery.',
      });
    }
  }
);

// Cancel delivery order with explicit provider cancellation sync, atomic restock once, and paid refund request opening
router.post('/:id/delivery-cancel', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const result = await cancelDeliveryOrderWithProviderSync({
      orderId: req.params.id,
      actorId: String(req.user!._id),
      actorName: req.user!.name || req.user!.email || req.user!.role,
      actorRole: req.user!.role,
      code: req.body?.code,
      reason: req.body?.reason,
      note: req.body?.note,
      forceLocalCancel: req.body?.forceLocalCancel === true,
    });

    const isAdmin = isAdminRole(req.user!.role);
    const viewer = isAdmin ? 'admin' : req.user!.role === 'customer' ? 'customer' : 'merchant';

    if (!result.cancelled) {
      const httpStatus = result.providerCancellationStatus === 'pending' ? 202 : 409;
      return res.status(httpStatus).json({
        success: result.providerCancellationStatus === 'pending',
        cancelled: false,
        providerCancellationStatus: result.providerCancellationStatus,
        providerCancellationMessage: result.providerCancellationMessage,
        restocked: false,
        refundRequestCreated: false,
        message: result.providerCancellationMessage,
        data: sanitizeOrderForCaller(result.order, viewer),
      });
    }

    return res.json({
      success: true,
      cancelled: true,
      providerCancellationStatus: result.providerCancellationStatus,
      providerCancellationMessage: result.providerCancellationMessage,
      restocked: result.restocked,
      refundRequestCreated: result.refundRequestCreated,
      message: 'Delivery cancelled and inventory handled safely.',
      data: sanitizeOrderForCaller(result.order, viewer),
    });
  } catch (error: any) {
    if (error instanceof DeliveryFailureError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
        ...(error.details ? { data: error.details } : {}),
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to cancel delivery order.',
    });
  }
});

function buildDocumentActor(req: AuthRequest) {
  return {
    actorId: String(req.user!._id),
    actorRole: req.user!.role,
    actorEmail: req.user!.email || '',
  };
}

function sendDocumentPdfResponse(
  res: Response,
  rendered: { buffer: Buffer; filename: string; document: { documentNumber: string; documentType: string } }
) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${rendered.filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Document-Number', rendered.document.documentNumber);
  res.setHeader('X-Document-Type', rendered.document.documentType);
  return res.status(200).send(rendered.buffer);
}

router.get('/:id/documents', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const data = await listDocumentsForOrderAuthorized(req.params.id, buildDocumentActor(req));
    return res.json({ success: true, data });
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to load order documents.',
    });
  }
});

router.get('/:id/documents/:docId/pdf', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const actor = buildDocumentActor(req);
    const rendered = await generateAndRecordPdfForDocument({
      documentId: req.params.docId,
      expectedOrderId: req.params.id,
      actor,
      simulateFailure: isAdminRole(req.user!.role) && req.query.simulateFailure === 'true',
    });
    return sendDocumentPdfResponse(res, rendered);
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to generate document PDF.',
    });
  }
});

router.get('/:id/invoice/pdf', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const actor = buildDocumentActor(req);
    const rendered = await generateAndRecordPdfForDocument({
      orderId: req.params.id,
      docType: 'invoice',
      actor,
      simulateFailure: isAdminRole(req.user!.role) && req.query.simulateFailure === 'true',
    });
    return sendDocumentPdfResponse(res, rendered);
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to generate invoice PDF.',
    });
  }
});

router.get('/:id/receipt/pdf', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const actor = buildDocumentActor(req);
    const rendered = await generateAndRecordPdfForDocument({
      orderId: req.params.id,
      docType: 'payment_receipt',
      actor,
    });
    return sendDocumentPdfResponse(res, rendered);
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to generate payment receipt PDF.',
    });
  }
});

router.get('/:id/refunds/:refundRef/receipt/pdf', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const actor = buildDocumentActor(req);
    const rendered = await generateAndRecordPdfForDocument({
      orderId: req.params.id,
      docType: 'refund_receipt',
      refundRef: req.params.refundRef,
      actor,
    });
    return sendDocumentPdfResponse(res, rendered);
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to generate refund receipt PDF.',
    });
  }
});

router.get('/:id/refunds/:refundRef/credit-note/pdf', authenticateToken, async (req: AuthRequest, res: Response) => {
  try {
    const actor = buildDocumentActor(req);
    const rendered = await generateAndRecordPdfForDocument({
      orderId: req.params.id,
      docType: 'credit_note',
      refundRef: req.params.refundRef,
      actor,
    });
    return sendDocumentPdfResponse(res, rendered);
  } catch (error: any) {
    if (error instanceof DocumentServiceError) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code,
        message: error.message,
      });
    }
    return res.status(500).json({
      success: false,
      message: error?.message || 'Failed to generate credit note PDF.',
    });
  }
});

router.all('/:id/documents/:docId', authenticateToken, (req: AuthRequest, res: Response) => {
  if (['PUT', 'PATCH', 'DELETE', 'POST'].includes(req.method.toUpperCase())) {
    return res.status(405).json({
      success: false,
      code: 'DOCUMENT_IMMUTABLE',
      message: 'Issued financial documents are immutable and cannot be modified or deleted.',
    });
  }
  return res.status(404).json({ success: false, message: 'Endpoint not found.' });
});

export default router;
