import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { AuditLog, Business, Notification, Order } from '../db/db.js';
import { isAdminRole } from '../middleware/rbac.js';
import {
  CancellationRequestStatus,
  IRefundRequest,
  RefundRequestStatus,
} from '../models/Order.js';
import { restockOrderInventoryOnce } from './inventory.service.js';
import {
  applyGatewayRefundFailureAtomic,
  applyGatewayRefundProgressAtomic,
  applyVerifiedGatewayRefundSettlement,
  computeRefundBalanceSummary,
  getNormalizedRefundListForOrder,
  initiateProviderRefundForOrder,
  isOnlineGatewayConfigured,
  isRefundActiveStatus,
  isRefundCompletedStatus,
  PaymentError,
  selectPrimaryRefundSummary,
  sendRefundLifecycleNotifications,
  SUPPORTED_OFFLINE_METHODS,
  syncOfflineCollectionCancelledIfPending,
  toPlainSubdoc,
  updatePaymentOutcome,
} from './payment.service.js';
import { getActivePaymentProviderAdapter } from './paymentProvider/registry.js';
import { serializeRefundForCaller } from './paymentProvider/helpers.js';
import { fromPaise, toPaise } from './earnings.service.js';
import {
  notifyCancellationRequestedNotifications,
  notifyCancellationReviewedNotifications,
} from './orderNotifications.service.js';

export const CANCELLATION_REASON_OPTIONS = [
  'Ordered by mistake',
  'Changed my mind',
  'Incorrect items selected',
  'Delivery/pickup delay',
  'Other',
] as const;

export const REFUND_REASON_OPTIONS = [
  'Order cancelled after payment',
  'Fulfilment or delivery failed',
  'Missing or wrong items',
  'Damaged or poor quality',
  'Approved return or dispute',
  'Delayed beyond acceptable time',
  'Duplicate payment',
  'Other',
] as const;

export const CUSTOMER_CANCELLATION_ELIGIBLE_ORDER_STATUSES = [
  'Pending',
  'Accepted',
  'Preparing',
] as const;

export const CANCELLATION_APPROVABLE_ORDER_STATUSES = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
] as const;

export const REFUND_ELIGIBLE_ORDER_STATUSES = [
  'Completed',
  'Cancelled',
  'Rejected',
] as const;

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

export class CancellationRefundError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'CANCELLATION_REFUND_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'CancellationRefundError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function validateOrderId(rawId: unknown): string {
  if (typeof rawId !== 'string' || !VALID_ORDER_ID_RE.test(rawId.trim())) {
    throw new CancellationRefundError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }
  return rawId.trim();
}

function normalizeRequiredReason(raw: unknown, minLen = 3, label = 'Reason'): string {
  if (typeof raw !== 'string' || raw.trim().length < minLen) {
    throw new CancellationRefundError(
      400,
      `${label} must be at least ${minLen} characters.`,
      'INVALID_REASON'
    );
  }
  return raw.trim().slice(0, 300);
}

function normalizeOptionalExplanation(raw: unknown): string {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') {
    throw new CancellationRefundError(400, 'Explanation must be text.', 'INVALID_EXPLANATION');
  }
  return raw.trim().slice(0, 500);
}

async function authorizeReviewerForOrder(params: {
  orderId: string;
  actorId: string;
  actorRole: string;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) {
    throw new CancellationRefundError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const business = await Business.findById(order.business).lean();
  const isOwningMerchant = Boolean(
    business && !business.isDeleted && String(business.owner) === String(params.actorId)
  );

  if (!isAdmin && !isOwningMerchant) {
    throw new CancellationRefundError(
      403,
      'Forbidden. Only the owning merchant or a platform administrator can review this request.',
      'FORBIDDEN_REVIEWER'
    );
  }

  if (!isAdmin && business && business.status !== 'active') {
    throw new CancellationRefundError(
      403,
      'Storefront must be active to review customer order requests.',
      'STOREFRONT_INACTIVE'
    );
  }

  return { order, business, isAdmin, isOwningMerchant };
}

async function writeAuditTrail(params: {
  actor: string;
  actorRole: string;
  action: string;
  targetId: string;
  details: Record<string, any>;
}) {
  try {
    await AuditLog.create({
      actor: params.actor,
      actorRole: params.actorRole,
      action: params.action,
      targetType: 'order',
      targetId: params.targetId,
      details: params.details,
    });
  } catch {
    // Non-blocking audit log fallback
  }
}

export async function submitCustomerCancellationRequest(params: {
  orderId: unknown;
  customerId: string;
  actorRole: string;
  reason: unknown;
  explanation?: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  const cleanReason = normalizeRequiredReason(params.reason, 3, 'Cancellation reason');
  const cleanExplanation = normalizeOptionalExplanation(params.explanation);

  const order = await Order.findById(orderId);
  if (!order) {
    throw new CancellationRefundError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (String(order.customer) !== String(params.customerId)) {
    throw new CancellationRefundError(
      403,
      'Forbidden. You can only request cancellation for your own orders.',
      'FORBIDDEN_ORDER_ACCESS'
    );
  }

  if (order.cancellationRequest?.status) {
    throw new CancellationRefundError(
      409,
      `A cancellation request already exists for this order (status: ${order.cancellationRequest.status}).`,
      'DUPLICATE_CANCELLATION_REQUEST'
    );
  }

  if (
    !CUSTOMER_CANCELLATION_ELIGIBLE_ORDER_STATUSES.includes(order.orderStatus as any)
  ) {
    throw new CancellationRefundError(
      400,
      `Orders in "${order.orderStatus}" status are no longer eligible for customer cancellation requests.`,
      'CANCELLATION_INELIGIBLE'
    );
  }

  const now = new Date();
  const cancellationPayload = {
    status: 'Requested' as CancellationRequestStatus,
    reason: cleanReason,
    explanation: cleanExplanation,
    requestedBy: String(params.customerId),
    requestedAt: now,
    reviewedBy: null,
    reviewedByRole: null,
    reviewedAt: null,
    rejectionReason: '',
    history: [
      {
        previousStatus: null,
        newStatus: 'Requested' as CancellationRequestStatus,
        actor: String(params.customerId),
        actorRole: params.actorRole || 'customer',
        reason: cleanExplanation ? `${cleanReason}: ${cleanExplanation}` : cleanReason,
        timestamp: now,
      },
    ],
  };

  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      customer: String(params.customerId),
      orderStatus: { $in: [...CUSTOMER_CANCELLATION_ELIGIBLE_ORDER_STATUSES] },
      $or: [
        { cancellationRequest: null },
        { cancellationRequest: { $exists: false } },
      ],
    },
    { $set: { cancellationRequest: cancellationPayload } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new CancellationRefundError(
      409,
      'Order eligibility or cancellation request state changed concurrently. Please refresh.',
      'CANCELLATION_STATE_CONFLICT'
    );
  }

  await writeAuditTrail({
    actor: String(params.customerId),
    actorRole: params.actorRole || 'customer',
    action: 'order.cancellation_requested',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      orderStatus: updated.orderStatus,
      reason: cleanReason,
    },
  });

  try {
    const business = await Business.findById(updated.business).select('owner name').lean();
    await notifyCancellationRequestedNotifications({
      order: updated,
      businessOwnerId: business?.owner ? String(business.owner) : undefined,
      businessName: business?.name || updated.businessName,
      reason: cleanReason,
      requestSequence: Array.isArray(updated.cancellationRequest?.history)
        ? updated.cancellationRequest.history.length
        : 1,
    });
  } catch {
    // Non-blocking notification
  }

  return updated;
}

export async function reviewCancellationRequest(params: {
  orderId: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  action: unknown;
  reason?: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  if (params.action !== 'approve' && params.action !== 'reject') {
    throw new CancellationRefundError(
      400,
      'Review action must be either "approve" or "reject".',
      'INVALID_REVIEW_ACTION'
    );
  }

  const { order, business } = await authorizeReviewerForOrder({
    orderId,
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  if (!order.cancellationRequest) {
    throw new CancellationRefundError(
      400,
      'This order does not have a customer cancellation request to review.',
      'NO_CANCELLATION_REQUEST'
    );
  }

  // Idempotent retry protection for repeated approval calls
  if (params.action === 'approve' && order.cancellationRequest.status === 'Approved') {
    return { order, idempotentReplay: true };
  }

  if (order.cancellationRequest.status !== 'Requested') {
    throw new CancellationRefundError(
      409,
      `Cancellation request has already been ${order.cancellationRequest.status.toLowerCase()}.`,
      'CANCELLATION_ALREADY_REVIEWED'
    );
  }

  const now = new Date();

  if (params.action === 'reject') {
    const rejectionReason = normalizeRequiredReason(
      params.reason,
      3,
      'Cancellation rejection reason'
    );

    const rejected = await Order.findOneAndUpdate(
      {
        _id: order._id,
        'cancellationRequest.status': 'Requested',
      },
      {
        $set: {
          'cancellationRequest.status': 'Rejected',
          'cancellationRequest.reviewedBy': String(params.actorId),
          'cancellationRequest.reviewedByRole': params.actorRole,
          'cancellationRequest.reviewedAt': now,
          'cancellationRequest.rejectionReason': rejectionReason,
        },
        $push: {
          'cancellationRequest.history': {
            previousStatus: 'Requested',
            newStatus: 'Rejected',
            actor: String(params.actorId),
            actorRole: params.actorRole,
            reason: rejectionReason,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!rejected) {
      throw new CancellationRefundError(
        409,
        'Cancellation request was concurrently updated. Please refresh.',
        'CANCELLATION_STATE_CONFLICT'
      );
    }

    await writeAuditTrail({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.cancellation_rejected',
      targetId: String(rejected._id),
      details: { orderNumber: rejected.orderNumber, reason: rejectionReason },
    });

    try {
      await notifyCancellationReviewedNotifications({
        order: rejected,
        businessName: business?.name || rejected.businessName,
        approved: false,
        reason: rejectionReason,
        reviewSequence: Array.isArray(rejected.cancellationRequest?.history)
          ? rejected.cancellationRequest.history.length
          : 1,
      });
    } catch {
      // Non-blocking notification
    }

    return { order: rejected, idempotentReplay: false };
  }

  // Approve cancellation: reject if order already reached incompatible fulfilment state
  if (!CANCELLATION_APPROVABLE_ORDER_STATUSES.includes(order.orderStatus as any)) {
    throw new CancellationRefundError(
      400,
      `Cannot approve cancellation because order is already in "${order.orderStatus}" status.`,
      'INCOMPATIBLE_FULFILMENT_STATE'
    );
  }

  const approvalNote =
    typeof params.reason === 'string' && params.reason.trim()
      ? params.reason.trim().slice(0, 300)
      : `Approved customer cancellation request (${order.cancellationRequest.reason})`;

  const approved = await Order.findOneAndUpdate(
    {
      _id: order._id,
      orderStatus: { $in: [...CANCELLATION_APPROVABLE_ORDER_STATUSES] },
      'cancellationRequest.status': 'Requested',
    },
    {
      $set: {
        orderStatus: 'Cancelled',
        lastStatusUpdateAt: now,
        'cancellationRequest.status': 'Approved',
        'cancellationRequest.reviewedBy': String(params.actorId),
        'cancellationRequest.reviewedByRole': params.actorRole,
        'cancellationRequest.reviewedAt': now,
      },
      $push: {
        statusHistory: {
          previousStatus: order.orderStatus,
          newStatus: 'Cancelled',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          reason: approvalNote,
          timestamp: now,
        },
        'cancellationRequest.history': {
          previousStatus: 'Requested',
          newStatus: 'Approved',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          reason: approvalNote,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!approved) {
    throw new CancellationRefundError(
      409,
      'Order or cancellation request changed concurrently. Please refresh.',
      'CANCELLATION_STATE_CONFLICT'
    );
  }

  // Restore inventory strictly once using existing idempotent restock service
  try {
    const restocked = await restockOrderInventoryOnce({
      orderId: String(approved._id),
      movementType: 'order_cancellation',
      reason: approvalNote,
      actorId: String(params.actorId),
      actorName: params.actorName || params.actorRole,
      actorRole: params.actorRole,
    });
    if (restocked) {
      approved.inventoryRestored = true;
    }
  } catch (err) {
    console.error(`[Cancellation Approval Restock Error] Order ${approved._id}:`, err);
  }

  await syncOfflineCollectionCancelledIfPending({
    orderId: String(approved._id),
    actorId: String(params.actorId),
    actorRole: params.actorRole,
    reason: approvalNote,
  });

  try {
    const { restoreCouponForOrderIfPermitted } = await import('./offer.service.js');
    await restoreCouponForOrderIfPermitted({
      order: approved,
      trigger: 'cancelled',
      actorId: String(params.actorId),
      actorRole: params.actorRole,
      reason: approvalNote,
    });
  } catch (couponErr) {
    console.warn('[Cancellation Approval Coupon Restore Warning]:', couponErr);
  }

  try {
    const { reverseOrderLoyaltyAndReferralOnRefundOrCancel } = await import('./referral.service.js');
    await reverseOrderLoyaltyAndReferralOnRefundOrCancel({
      order: approved,
      trigger: 'cancelled',
      trancheKey: `cancel_approved:${String(approved._id)}`,
      actorId: String(params.actorId),
      actorRole: params.actorRole,
      reason: approvalNote,
    });
  } catch (loyaltyErr) {
    console.warn('[Cancellation Approval Loyalty Reversal Warning]:', loyaltyErr);
  }

  await writeAuditTrail({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: 'order.cancellation_approved',
    targetId: String(approved._id),
    details: {
      orderNumber: approved.orderNumber,
      previousOrderStatus: order.orderStatus,
      inventoryRestored: approved.inventoryRestored,
    },
  });

  try {
    await notifyCancellationReviewedNotifications({
      order: approved,
      businessName: business?.name || approved.businessName,
      approved: true,
      reviewSequence: Array.isArray(approved.cancellationRequest?.history)
        ? approved.cancellationRequest.history.length
        : 1,
    });
  } catch {
    // Non-blocking notification
  }

  return { order: approved, idempotentReplay: false };
}

function buildRefundVersionMatch(order: any): Record<string, any> {
  const ver = Number(order?.refundVersion || 0);
  if (ver === 0) {
    return {
      $or: [
        { refundVersion: 0 },
        { refundVersion: { $exists: false } },
        { refundVersion: null },
      ],
    };
  }
  return { refundVersion: ver };
}

function isOrderRefundEligible(order: any): boolean {
  if (!order) return false;
  if (REFUND_ELIGIBLE_ORDER_STATUSES.includes(order.orderStatus as any)) {
    return true;
  }
  if (
    order.deliveryFailure?.status &&
    ['final_failure', 'cancelled'].includes(String(order.deliveryFailure.status))
  ) {
    return true;
  }
  if (order.paymentGateway?.reconciliationState === 'paid_after_cancellation') {
    return true;
  }
  return false;
}

function assertCapturedPaymentEligibleForRefund(order: any) {
  if (order.paymentStatus === 'refunded') {
    throw new CancellationRefundError(
      400,
      'This order payment has already been fully refunded.',
      'REFUND_ALREADY_COMPLETED'
    );
  }
  if (order.paymentStatus !== 'paid') {
    throw new CancellationRefundError(
      400,
      `Refund requests are only available for verified captured payments (current payment status: ${order.paymentStatus}).`,
      'REFUND_INELIGIBLE_UNPAID'
    );
  }
  if (order.paymentMethod === 'online') {
    const hasRef = Boolean(order.paymentGateway?.providerPaymentId || order.paymentReference);
    const gwStatus = order.paymentGateway?.status;
    if (!hasRef || (gwStatus && gwStatus !== 'successful')) {
      throw new CancellationRefundError(
        400,
        'Online payment has not been verified as captured yet and cannot be refunded.',
        'PAYMENT_NOT_CAPTURED'
      );
    }
  }
}

async function locateOrderAndRefundByIdOrOrderId(params: {
  refundId?: unknown;
  orderId?: unknown;
}) {
  const cleanRefundId =
    typeof params.refundId === 'string' && params.refundId.trim() ? params.refundId.trim() : '';
  const cleanOrderId =
    typeof params.orderId === 'string' && params.orderId.trim() ? validateOrderId(params.orderId) : '';

  let order: any = null;
  if (cleanOrderId) {
    order = await Order.findById(cleanOrderId);
  } else if (cleanRefundId) {
    order = await Order.findOne({
      $or: [
        { 'refunds.refundId': cleanRefundId },
        { 'refundRequest.refundId': cleanRefundId },
      ],
    });
    if (!order && cleanRefundId.startsWith('rfndreq_legacy_')) {
      const legacyOrderId = cleanRefundId.replace('rfndreq_legacy_', '');
      if (VALID_ORDER_ID_RE.test(legacyOrderId)) {
        order = await Order.findById(legacyOrderId);
      }
    }
  }

  if (!order) {
    throw new CancellationRefundError(404, 'Refund request or order not found.', 'ORDER_NOT_FOUND');
  }

  const refunds = getNormalizedRefundListForOrder(order);
  if (refunds.length === 0) {
    throw new CancellationRefundError(
      400,
      'This order does not have any refund requests.',
      'NO_REFUND_REQUEST'
    );
  }

  let idx = cleanRefundId ? refunds.findIndex((r) => r.refundId === cleanRefundId) : -1;
  if (idx === -1 && !cleanRefundId) {
    const primary = selectPrimaryRefundSummary(refunds);
    idx = primary?.refundId ? refunds.findIndex((r) => r.refundId === primary.refundId) : refunds.length - 1;
  }
  if (idx === -1) {
    throw new CancellationRefundError(404, 'Refund record not found on order.', 'REFUND_NOT_FOUND');
  }

  return { order, refunds, idx, target: refunds[idx] };
}

export async function submitCustomerRefundRequest(params: {
  orderId: unknown;
  customerId: string;
  actorRole: string;
  reason: unknown;
  explanation?: unknown;
  requestedAmount?: unknown;
  idempotencyKey?: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  const cleanReason = normalizeRequiredReason(params.reason, 3, 'Refund reason');
  const cleanExplanation = normalizeOptionalExplanation(params.explanation);
  const cleanIdempotencyKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim().slice(0, 120)
      : null;

  const MAX_CAS_ATTEMPTS = 4;
  let finalUpdated: any = null;
  let createdRefundRecord: IRefundRequest | null = null;
  let idempotentReplay = false;

  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new CancellationRefundError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }

    if (String(order.customer) !== String(params.customerId)) {
      throw new CancellationRefundError(
        403,
        'Forbidden. You can only request a refund for your own orders.',
        'FORBIDDEN_ORDER_ACCESS'
      );
    }

    assertCapturedPaymentEligibleForRefund(order);

    if (!isOrderRefundEligible(order)) {
      throw new CancellationRefundError(
        400,
        `Paid orders in "${order.orderStatus}" status must be cancelled, failed fulfilment, or completed before requesting a refund.`,
        'REFUND_INELIGIBLE_ORDER_STATUS'
      );
    }

    const existingList = getNormalizedRefundListForOrder(order);

    if (cleanIdempotencyKey) {
      const replayTarget = existingList.find((r) => r.idempotencyKey === cleanIdempotencyKey);
      if (replayTarget) {
        finalUpdated = order;
        createdRefundRecord = replayTarget;
        idempotentReplay = true;
        break;
      }
    }

    const balance = computeRefundBalanceSummary(order);
    if (balance.remainingRefundablePaise <= 0) {
      throw new CancellationRefundError(
        400,
        'No refundable balance remains on this order.',
        'NO_REFUNDABLE_BALANCE'
      );
    }

    const activeRefunds = existingList.filter((r) => isRefundActiveStatus(r.status));
    if (balance.availableToRequestPaise <= 0 && activeRefunds.length > 0) {
      throw new CancellationRefundError(
        409,
        `An active refund request already covers the remaining refundable balance (status: ${activeRefunds[activeRefunds.length - 1].status}).`,
        'DUPLICATE_REFUND_REQUEST'
      );
    }

    let requestedPaise = balance.availableToRequestPaise;
    if (
      params.requestedAmount !== undefined &&
      params.requestedAmount !== null &&
      params.requestedAmount !== ''
    ) {
      const parsed = Number(params.requestedAmount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new CancellationRefundError(
          400,
          'Requested refund amount must be a positive number.',
          'INVALID_REFUND_AMOUNT'
        );
      }
      requestedPaise = toPaise(parsed);
      if (requestedPaise <= 0) {
        throw new CancellationRefundError(
          400,
          'Requested refund amount must be greater than zero.',
          'INVALID_REFUND_AMOUNT'
        );
      }
      if (requestedPaise > balance.availableToRequestPaise) {
        throw new CancellationRefundError(
          400,
          `Requested refund amount (₹${fromPaise(requestedPaise).toFixed(2)}) exceeds available refundable balance (₹${balance.availableToRequestAmount.toFixed(2)}).`,
          'REFUND_EXCEEDS_PAID_AMOUNT'
        );
      }
    }

    const duplicateSameActive = activeRefunds.find(
      (r) =>
        r.reason.toLowerCase() === cleanReason.toLowerCase() &&
        toPaise(r.requestedAmount || 0) === requestedPaise
    );
    if (duplicateSameActive) {
      throw new CancellationRefundError(
        409,
        `A matching active refund request already exists for this order (status: ${duplicateSameActive.status}).`,
        'DUPLICATE_REFUND_REQUEST'
      );
    }

    const normalizedRequestedAmount = fromPaise(requestedPaise);
    const now = new Date();
    const seq = existingList.length + 1;
    const refundId = `rfndreq_${new mongoose.Types.ObjectId().toString()}`;
    const refundReference = `RFND-${order.orderNumber}-${String(seq).padStart(2, '0')}`;
    const paymentRef = order.paymentGateway?.providerPaymentId || order.paymentReference || null;

    const newRefund: IRefundRequest = {
      refundId,
      refundReference,
      orderReference: order.orderNumber || String(order._id),
      paymentReference: paymentRef,
      idempotencyKey: cleanIdempotencyKey,
      initiateIdempotencyKey: `rfnd_init_${refundId}`,
      status: 'Requested',
      reason: cleanReason,
      explanation: cleanExplanation,
      merchantNote: '',
      merchantNoteBy: null,
      merchantNoteAt: null,
      requestedAmount: normalizedRequestedAmount,
      approvedAmount: null,
      refundedAmount: 0,
      currency: 'INR',
      refundType:
        requestedPaise === balance.capturedPaise && balance.refundedPaise === 0 ? 'full' : 'partial',
      isMockAdapter: Boolean(order.paymentGateway?.isMockAdapter),
      providerKey: order.paymentGateway?.providerKey || null,
      requestedBy: String(params.customerId),
      requestedAt: now,
      underReviewBy: null,
      underReviewAt: null,
      reviewedBy: null,
      reviewedByRole: null,
      reviewedAt: null,
      reviewNotes: '',
      rejectionReason: '',
      initiatedBy: null,
      initiatedAt: null,
      processedBy: null,
      processedAt: null,
      failedAt: null,
      failureReason: '',
      cancelledBy: null,
      cancelledAt: null,
      cancellationReason: '',
      providerRefundReference: null,
      providerRefundStatus: null,
      providerTransactionDetails: null,
      processedWebhookEventIds: [],
      history: [
        {
          previousStatus: null,
          newStatus: 'Requested',
          actor: String(params.customerId),
          actorRole: params.actorRole || 'customer',
          amount: normalizedRequestedAmount,
          reason: cleanExplanation ? `${cleanReason}: ${cleanExplanation}` : cleanReason,
          reference: refundReference,
          timestamp: now,
        },
      ],
    };

    const nextRefunds = [...existingList, newRefund];
    const updated = await Order.findOneAndUpdate(
      {
        _id: order._id,
        customer: String(params.customerId),
        paymentStatus: 'paid',
        ...buildRefundVersionMatch(order),
      },
      {
        $set: {
          refunds: nextRefunds,
          refundRequest: selectPrimaryRefundSummary(nextRefunds),
        },
        $inc: { refundVersion: 1 },
      },
      { returnDocument: 'after' }
    );

    if (updated) {
      finalUpdated = updated;
      createdRefundRecord = newRefund;
      break;
    }
  }

  if (!finalUpdated || !createdRefundRecord) {
    throw new CancellationRefundError(
      409,
      'Refund eligibility or available balance changed concurrently. Please refresh and try again.',
      'REFUND_STATE_CONFLICT'
    );
  }

  if (!idempotentReplay) {
    await writeAuditTrail({
      actor: String(params.customerId),
      actorRole: params.actorRole || 'customer',
      action: 'order.refund_requested',
      targetId: String(finalUpdated._id),
      details: {
        orderNumber: finalUpdated.orderNumber,
        refundId: createdRefundRecord.refundId,
        refundReference: createdRefundRecord.refundReference,
        requestedAmount: createdRefundRecord.requestedAmount,
        reason: cleanReason,
      },
    });

    await sendRefundLifecycleNotifications({
      order: finalUpdated,
      customerTitle: `Refund Request Received: Order #${finalUpdated.orderNumber}`,
      customerMessage: `Your ₹${createdRefundRecord.requestedAmount.toFixed(2)} refund request (${createdRefundRecord.refundReference}) was received and queued for administrator review.`,
      notifyMerchant: true,
      merchantTitle: `Refund Request: Order #${finalUpdated.orderNumber}`,
      merchantMessage: `${finalUpdated.customerName} requested a ₹${createdRefundRecord.requestedAmount.toFixed(2)} refund (${cleanReason}).`,
      notifyAdmins: true,
      adminTitle: `New Refund Request: Order #${finalUpdated.orderNumber}`,
      adminMessage: `${finalUpdated.customerName} requested ₹${createdRefundRecord.requestedAmount.toFixed(2)} refund on Order #${finalUpdated.orderNumber} (${finalUpdated.businessName}) — Reason: ${cleanReason}.`,
    });
  }

  return finalUpdated;
}

/**
 * Owning merchant (or admin) adds contextual review information to a refund request
 * without granting approval or initiating money movement.
 */
export async function submitMerchantRefundNote(params: {
  orderId: unknown;
  refundId?: unknown;
  actorId: string;
  actorRole: string;
  note: unknown;
}) {
  const cleanNote = normalizeRequiredReason(params.note, 3, 'Merchant review note').slice(0, 500);
  const { order, business, isAdmin } = await authorizeReviewerForOrder({
    orderId: validateOrderId(params.orderId),
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  const refunds = getNormalizedRefundListForOrder(order);
  if (refunds.length === 0) {
    throw new CancellationRefundError(400, 'This order does not have a refund request.', 'NO_REFUND_REQUEST');
  }

  const targetRefundId =
    typeof params.refundId === 'string' && params.refundId.trim() ? params.refundId.trim() : '';
  const idx = targetRefundId
    ? refunds.findIndex((r) => r.refundId === targetRefundId)
    : Math.max(0, refunds.length - 1);
  if (idx === -1) {
    throw new CancellationRefundError(404, 'Target refund request not found.', 'REFUND_NOT_FOUND');
  }

  const now = new Date();
  const target = { ...refunds[idx] };
  target.merchantNote = cleanNote;
  target.merchantNoteBy = String(params.actorId);
  target.merchantNoteAt = now;
  target.history = [
    ...(target.history || []),
    {
      previousStatus: target.status,
      newStatus: target.status,
      actor: String(params.actorId),
      actorRole: params.actorRole || (isAdmin ? 'admin' : 'owner'),
      amount: target.requestedAmount,
      reason: `Store info added: ${cleanNote}`,
      reference: target.refundReference || '',
      timestamp: now,
    },
  ];
  refunds[idx] = target;

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, ...buildRefundVersionMatch(order) },
    {
      $set: {
        refunds,
        refundRequest: selectPrimaryRefundSummary(refunds),
      },
      $inc: { refundVersion: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new CancellationRefundError(409, 'Order refund state changed concurrently. Please refresh.');
  }

  await writeAuditTrail({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: 'order.refund_merchant_note_added',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      refundId: target.refundId,
      refundReference: target.refundReference,
      note: cleanNote,
    },
  });

  await sendRefundLifecycleNotifications({
    order: updated,
    notifyAdmins: true,
    adminTitle: `Merchant Info Added: Refund #${updated.orderNumber}`,
    adminMessage: `${business?.name || 'Store'} added review info for refund ${target.refundReference}: "${cleanNote}".`,
  });

  return updated;
}

export async function reviewRefundRequest(params: {
  orderId?: unknown;
  refundId?: unknown;
  actorId: string;
  actorRole: string;
  action: unknown;
  reason?: unknown;
  approvedAmount?: unknown;
  requireAdminOnly?: boolean;
}) {
  if (
    params.action !== 'under_review' &&
    params.action !== 'approve' &&
    params.action !== 'reject' &&
    params.action !== 'cancel'
  ) {
    throw new CancellationRefundError(
      400,
      'Refund review action must be "under_review", "approve", "reject", or "cancel".',
      'INVALID_REVIEW_ACTION'
    );
  }

  const { order: initialOrder, target: initialTarget } = await locateOrderAndRefundByIdOrOrderId({
    orderId: params.orderId,
    refundId: params.refundId,
  });

  const isAdmin = isAdminRole(params.actorRole);
  const isOfflineOrder = SUPPORTED_OFFLINE_METHODS.includes(initialOrder.paymentMethod as any);

  if (params.requireAdminOnly || !isOfflineOrder) {
    if (!isAdmin) {
      throw new CancellationRefundError(
        403,
        'Forbidden. Only authorized platform administrators can approve, reject, or manage gateway refunds.',
        'FORBIDDEN_ADMIN_ONLY_REFUND'
      );
    }
  } else {
    await authorizeReviewerForOrder({
      orderId: String(initialOrder._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  const business = await Business.findById(initialOrder.business).select('name owner').lean();
  const { order, refunds, idx, target } = await locateOrderAndRefundByIdOrOrderId({
    orderId: String(initialOrder._id),
    refundId: initialTarget.refundId,
  });

  if (params.action === 'approve' && target.status === 'Approved') {
    return { order, refund: target, idempotentReplay: true };
  }
  if (params.action === 'cancel' && target.status === 'Cancelled') {
    return { order, refund: target, idempotentReplay: true };
  }

  const currentReqStatus = target.status;
  const allowedActions: Record<string, string[]> = {
    under_review: ['Requested'],
    approve: ['Requested', 'Under Review'],
    reject: ['Requested', 'Under Review', 'Approved'],
    cancel: ['Requested', 'Under Review', 'Approved', 'Failed'],
  };

  if (!allowedActions[params.action].includes(currentReqStatus)) {
    throw new CancellationRefundError(
      409,
      `Cannot perform "${params.action}" when refund status is "${currentReqStatus}".`,
      'INVALID_REFUND_TRANSITION'
    );
  }

  const now = new Date();
  const note =
    typeof params.reason === 'string' && params.reason.trim()
      ? params.reason.trim().slice(0, 300)
      : '';

  if (params.action === 'reject') {
    const rejectionReason = normalizeRequiredReason(params.reason, 3, 'Refund rejection reason');
    const updatedTarget: IRefundRequest = {
      ...target,
      status: 'Rejected',
      reviewedBy: String(params.actorId),
      reviewedByRole: params.actorRole,
      reviewedAt: now,
      rejectionReason,
      history: [
        ...(target.history || []),
        {
          previousStatus: currentReqStatus,
          newStatus: 'Rejected',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          amount: target.requestedAmount,
          reason: rejectionReason,
          reference: target.refundReference || '',
          timestamp: now,
        },
      ],
    };
    const nextRefunds = refunds.map((r, i) => (i === idx ? updatedTarget : r));
    const rejected = await Order.findOneAndUpdate(
      { _id: order._id, ...buildRefundVersionMatch(order) },
      {
        $set: {
          refunds: nextRefunds,
          refundRequest: selectPrimaryRefundSummary(nextRefunds),
        },
        $inc: { refundVersion: 1 },
      },
      { returnDocument: 'after' }
    );

    if (!rejected) {
      throw new CancellationRefundError(409, 'Refund request changed concurrently. Please refresh.');
    }

    await writeAuditTrail({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.refund_rejected',
      targetId: String(rejected._id),
      details: {
        orderNumber: rejected.orderNumber,
        refundId: updatedTarget.refundId,
        refundReference: updatedTarget.refundReference,
        reason: rejectionReason,
      },
    });

    await sendRefundLifecycleNotifications({
      order: rejected,
      customerTitle: `Refund Request Declined: Order #${rejected.orderNumber}`,
      customerMessage: `${isAdmin ? 'Platform Admin' : business?.name || 'Store'} declined refund ${updatedTarget.refundReference}: ${rejectionReason}`,
    });

    return { order: rejected, refund: updatedTarget, idempotentReplay: false };
  }

  if (params.action === 'cancel') {
    const cancelReason = note || 'Refund request cancelled before settlement';
    const updatedTarget: IRefundRequest = {
      ...target,
      status: 'Cancelled',
      cancelledBy: String(params.actorId),
      cancelledAt: now,
      cancellationReason: cancelReason,
      history: [
        ...(target.history || []),
        {
          previousStatus: currentReqStatus,
          newStatus: 'Cancelled',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          amount: target.requestedAmount,
          reason: cancelReason,
          reference: target.refundReference || '',
          timestamp: now,
        },
      ],
    };
    const nextRefunds = refunds.map((r, i) => (i === idx ? updatedTarget : r));
    const cancelled = await Order.findOneAndUpdate(
      { _id: order._id, ...buildRefundVersionMatch(order) },
      {
        $set: {
          refunds: nextRefunds,
          refundRequest: selectPrimaryRefundSummary(nextRefunds),
        },
        $inc: { refundVersion: 1 },
      },
      { returnDocument: 'after' }
    );
    if (!cancelled) {
      throw new CancellationRefundError(409, 'Refund request changed concurrently. Please refresh.');
    }

    await writeAuditTrail({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.refund_cancelled',
      targetId: String(cancelled._id),
      details: {
        orderNumber: cancelled.orderNumber,
        refundId: updatedTarget.refundId,
        reason: cancelReason,
      },
    });

    await sendRefundLifecycleNotifications({
      order: cancelled,
      customerTitle: `Refund Request Cancelled: Order #${cancelled.orderNumber}`,
      customerMessage: `Refund request ${updatedTarget.refundReference} for Order #${cancelled.orderNumber} was cancelled (${cancelReason}).`,
    });

    return { order: cancelled, refund: updatedTarget, idempotentReplay: false };
  }

  if (params.action === 'under_review') {
    const updatedTarget: IRefundRequest = {
      ...target,
      status: 'Under Review',
      underReviewBy: String(params.actorId),
      underReviewAt: now,
      reviewNotes: note || target.reviewNotes || '',
      history: [
        ...(target.history || []),
        {
          previousStatus: 'Requested',
          newStatus: 'Under Review',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          amount: target.requestedAmount,
          reason: note || 'Marked under review',
          reference: target.refundReference || '',
          timestamp: now,
        },
      ],
    };
    const nextRefunds = refunds.map((r, i) => (i === idx ? updatedTarget : r));
    const moved = await Order.findOneAndUpdate(
      { _id: order._id, ...buildRefundVersionMatch(order) },
      {
        $set: {
          refunds: nextRefunds,
          refundRequest: selectPrimaryRefundSummary(nextRefunds),
        },
        $inc: { refundVersion: 1 },
      },
      { returnDocument: 'after' }
    );
    if (!moved) {
      throw new CancellationRefundError(409, 'Refund request changed concurrently.');
    }
    return { order: moved, refund: updatedTarget, idempotentReplay: false };
  }

  // Approve: re-verify payment captured & remaining balance sufficient; NEVER mark settled/refunded!
  assertCapturedPaymentEligibleForRefund(order);
  const balance = computeRefundBalanceSummary(order);
  const targetRequestedPaise = toPaise(target.requestedAmount || 0);
  let approvedPaise = targetRequestedPaise;

  if (
    params.approvedAmount !== undefined &&
    params.approvedAmount !== null &&
    params.approvedAmount !== ''
  ) {
    const parsedApproved = Number(params.approvedAmount);
    if (!Number.isFinite(parsedApproved) || parsedApproved <= 0) {
      throw new CancellationRefundError(
        400,
        'Approved refund amount must be a positive number.',
        'INVALID_REFUND_AMOUNT'
      );
    }
    approvedPaise = toPaise(parsedApproved);
    if (approvedPaise > targetRequestedPaise) {
      throw new CancellationRefundError(
        400,
        `Approved amount (₹${fromPaise(approvedPaise).toFixed(2)}) cannot exceed requested amount (₹${fromPaise(targetRequestedPaise).toFixed(2)}).`,
        'REFUND_EXCEEDS_REQUESTED_AMOUNT'
      );
    }
  }

  // Remaining unreserved balance excluding this refund's own active reservation
  const otherReservedPaise = Math.max(0, balance.inFlightReservedPaise - targetRequestedPaise);
  const maxApprovablePaise = Math.max(
    0,
    balance.capturedPaise - balance.refundedPaise - otherReservedPaise
  );
  if (approvedPaise <= 0 || approvedPaise > maxApprovablePaise) {
    throw new CancellationRefundError(
      400,
      `Refund request cannot be approved because payment status or remaining refundable balance (₹${fromPaise(maxApprovablePaise).toFixed(2)}) is insufficient.`,
      'REFUND_BALANCE_INELIGIBLE'
    );
  }

  const approvedRupees = fromPaise(approvedPaise);
  const updatedTarget: IRefundRequest = {
    ...target,
    status: 'Approved',
    approvedAmount: approvedRupees,
    reviewedBy: String(params.actorId),
    reviewedByRole: params.actorRole,
    reviewedAt: now,
    reviewNotes: note || 'Approved for verified refund initiation',
    history: [
      ...(target.history || []),
      {
        previousStatus: currentReqStatus,
        newStatus: 'Approved',
        actor: String(params.actorId),
        actorRole: params.actorRole,
        amount: approvedRupees,
        reason: note || 'Approved for verified refund initiation',
        reference: target.refundReference || '',
        timestamp: now,
      },
    ],
  };
  const nextRefunds = refunds.map((r, i) => (i === idx ? updatedTarget : r));

  const approved = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: 'paid', ...buildRefundVersionMatch(order) },
    {
      $set: {
        refunds: nextRefunds,
        refundRequest: selectPrimaryRefundSummary(nextRefunds),
      },
      $inc: { refundVersion: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!approved) {
    throw new CancellationRefundError(409, 'Refund request changed concurrently. Please refresh.');
  }

  await writeAuditTrail({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: 'order.refund_approved',
    targetId: String(approved._id),
    details: {
      orderNumber: approved.orderNumber,
      refundId: updatedTarget.refundId,
      refundReference: updatedTarget.refundReference,
      approvedAmount: approvedRupees,
      note: note || undefined,
    },
  });

  await sendRefundLifecycleNotifications({
    order: approved,
    customerTitle: `Refund Request Approved: Order #${approved.orderNumber}`,
    customerMessage: `Your ₹${approvedRupees.toFixed(2)} refund request (${updatedTarget.refundReference}) was approved and awaits verified gateway processing.`,
  });

  return { order: approved, refund: updatedTarget, idempotentReplay: false };
}

/**
 * Initiates a verified gateway refund (Admin only for gateway orders) or records verified
 * offline settlement for an already-Approved refund request.
 * Never claims refund completion before provider confirmation.
 */
export async function processVerifiedRefundRequest(params: {
  orderId?: unknown;
  refundId?: unknown;
  actorId: string;
  actorRole: string;
  providerConfirmed?: unknown;
  providerRefundReference?: unknown;
  reason?: unknown;
  retry?: boolean;
  requireAdminOnly?: boolean;
  providerTransactionDetails?: Record<string, any> | null;
}) {
  const { order: initialOrder, target: initialTarget } = await locateOrderAndRefundByIdOrOrderId({
    orderId: params.orderId,
    refundId: params.refundId,
  });

  const isAdmin = isAdminRole(params.actorRole);
  const isOfflineMethod = SUPPORTED_OFFLINE_METHODS.includes(initialOrder.paymentMethod as any);

  if (params.requireAdminOnly || !isOfflineMethod) {
    if (!isAdmin) {
      throw new CancellationRefundError(
        403,
        'Forbidden. Only authorized platform administrators can initiate or process gateway refunds.',
        'FORBIDDEN_ADMIN_ONLY_REFUND'
      );
    }
  } else {
    await authorizeReviewerForOrder({
      orderId: String(initialOrder._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (isRefundCompletedStatus(initialTarget.status)) {
    return { order: initialOrder, refund: initialTarget, idempotentReplay: true };
  }

  const allowedStartStatuses =
    params.retry && !isOfflineMethod ? ['Approved', 'Failed'] : ['Approved'];
  if (!allowedStartStatuses.includes(initialTarget.status)) {
    if (['Processing', 'Pending'].includes(initialTarget.status)) {
      return { order: initialOrder, refund: initialTarget, idempotentReplay: true };
    }
    throw new CancellationRefundError(
      400,
      `Refund request must be Approved before processing (current status: "${initialTarget.status}").`,
      'REFUND_NOT_APPROVED'
    );
  }

  // Online / Gateway Refund Flow
  if (!isOfflineMethod) {
    if (!isOnlineGatewayConfigured()) {
      throw new CancellationRefundError(
        503,
        'Automated payment refund gateway is not configured on this server. Refunds cannot be completed without verified provider confirmation.',
        'REFUND_GATEWAY_CONFIRMATION_REQUIRED'
      );
    }

    assertCapturedPaymentEligibleForRefund(initialOrder);
    const providerPaymentId =
      initialOrder.paymentGateway?.providerPaymentId || initialOrder.paymentReference;
    if (!providerPaymentId) {
      throw new CancellationRefundError(
        400,
        'Online refunds must be finalized via the verified payment gateway with a captured payment reference.',
        'REFUND_GATEWAY_CONFIRMATION_REQUIRED'
      );
    }

    const amountRupees = Number(initialTarget.approvedAmount ?? initialTarget.requestedAmount ?? 0);
    const balance = computeRefundBalanceSummary(initialOrder);
    if (toPaise(amountRupees) <= 0 || toPaise(amountRupees) > balance.remainingRefundablePaise) {
      throw new CancellationRefundError(
        400,
        `Refund amount (₹${amountRupees.toFixed(2)}) exceeds remaining refundable balance (₹${balance.remainingRefundableAmount.toFixed(2)}).`,
        'REFUND_EXCEEDS_PAID_AMOUNT'
      );
    }

    const { order, refunds, idx, target } = await locateOrderAndRefundByIdOrOrderId({
      orderId: String(initialOrder._id),
      refundId: initialTarget.refundId,
    });
    if (isRefundCompletedStatus(target.status) || ['Processing', 'Pending'].includes(target.status)) {
      return { order, refund: target, idempotentReplay: true };
    }

    const lockKey =
      target.initiateIdempotencyKey && !params.retry
        ? target.initiateIdempotencyKey
        : `rfnd_init_${target.refundId}_${Date.now()}`;
    const lockNow = new Date();
    const lockedTarget: IRefundRequest = {
      ...target,
      status: 'Processing',
      initiateIdempotencyKey: lockKey,
      initiatedBy: String(params.actorId),
      initiatedAt: target.initiatedAt || lockNow,
      failureReason: '',
      history: [
        ...(target.history || []),
        {
          previousStatus: target.status,
          newStatus: 'Processing',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          amount: amountRupees,
          reason: 'Initiating refund request with payment provider adapter',
          reference: target.refundReference || '',
          timestamp: lockNow,
        },
      ],
    };
    const lockedRefunds = refunds.map((r, i) => (i === idx ? lockedTarget : r));
    const lockOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        paymentStatus: 'paid',
        ...buildRefundVersionMatch(order),
      },
      {
        $set: {
          refunds: lockedRefunds,
          refundRequest: selectPrimaryRefundSummary(lockedRefunds),
        },
        $inc: { refundVersion: 1 },
      },
      { returnDocument: 'after' }
    );

    if (!lockOrder) {
      throw new CancellationRefundError(
        409,
        'Concurrent refund initiation detected. Please refresh refund status before retrying.',
        'REFUND_INITIATION_CONFLICT'
      );
    }

    let gwRefund: any;
    try {
      gwRefund = await initiateProviderRefundForOrder({
        orderId: String(order._id),
        actorId: params.actorId,
        actorRole: params.actorRole,
        refundAmount: amountRupees,
        reason: params.reason ? String(params.reason) : target.reason,
        receiptReference: target.refundReference,
        idempotencyKey: lockKey,
      });
    } catch (adapterErr: any) {
      const failMessage =
        adapterErr?.message || 'Payment provider encountered an error initiating this refund.';
      await applyGatewayRefundFailureAtomic({
        orderId: String(order._id),
        refundId: target.refundId,
        failureReason: failMessage,
        actorId: params.actorId,
        actorRole: params.actorRole,
        source: 'admin_initiate',
      });
      throw new CancellationRefundError(502, failMessage, 'PROVIDER_REFUND_FAILED');
    }

    if (gwRefund.status === 'failed') {
      const failReason = gwRefund.failureReason || 'Payment gateway rejected refund initiation.';
      await applyGatewayRefundFailureAtomic({
        orderId: String(order._id),
        refundId: target.refundId,
        providerRefundRef: gwRefund.refundId,
        failureReason: failReason,
        actorId: params.actorId,
        actorRole: params.actorRole,
        source: 'admin_initiate',
      });
      throw new CancellationRefundError(502, failReason, 'PROVIDER_REFUND_FAILED');
    }

    if (gwRefund.status === 'pending') {
      const pendingRes = await applyGatewayRefundProgressAtomic({
        orderId: String(order._id),
        refundId: target.refundId,
        providerRefundRef: gwRefund.refundId,
        nextStatus: 'Pending',
        providerRefundStatus: 'pending',
        amountPaise: gwRefund.amountPaise,
        actorId: params.actorId,
        actorRole: params.actorRole,
        source: 'admin_initiate',
        note: 'Refund accepted by payment provider; awaiting verified settlement webhook.',
      });
      return {
        order: pendingRes.order,
        refund: pendingRes.refund,
        idempotentReplay: false,
      };
    }

    // Only if active provider adapter explicitly returned 'processed' synchronously
    const cleanGatewayReason =
      typeof params.reason === 'string' && params.reason.trim().length >= 3
        ? params.reason.trim().slice(0, 300)
        : `Verified gateway refund (${target.reason})`;
    const settled = await applyVerifiedGatewayRefundSettlement({
      orderId: String(order._id),
      refundId: target.refundId,
      providerRefundRef: gwRefund.refundId,
      receiptReference: target.refundReference,
      amountPaise: gwRefund.amountPaise,
      currency: gwRefund.currency || 'INR',
      actorId: params.actorId,
      actorRole: params.actorRole,
      completedStatus: order.paymentMethod === 'online' ? 'Successful' : 'Processed',
      source: 'admin_initiate',
      note: cleanGatewayReason,
      safeProviderDetails: {
        source: 'payment_gateway_adapter',
        providerKey: order.paymentGateway?.providerKey || null,
        refundId: gwRefund.refundId,
        amount: amountRupees,
        currency: 'INR',
        status: 'processed',
      },
    });
    return { order: settled.order, refund: settled.refund, idempotentReplay: false };
  }

  // Offline Method Verified Payout Settlement Flow (cod / pay_at_store)
  if (params.providerConfirmed !== true) {
    throw new CancellationRefundError(
      400,
      'Verified settlement confirmation (providerConfirmed: true) and refund receipt reference are required.',
      'VERIFIED_PROVIDER_CONFIRMATION_REQUIRED'
    );
  }

  const ref =
    typeof params.providerRefundReference === 'string' &&
    params.providerRefundReference.trim().length >= 4
      ? params.providerRefundReference.trim().slice(0, 120)
      : '';
  if (!ref) {
    throw new CancellationRefundError(
      400,
      'A verified refund reference or settlement receipt ID (at least 4 characters) is required.',
      'MISSING_REFUND_REFERENCE'
    );
  }

  const offlineAmount = Number(initialTarget.approvedAmount ?? initialTarget.requestedAmount ?? 0);
  const cleanReason =
    typeof params.reason === 'string' && params.reason.trim().length >= 3
      ? params.reason.trim().slice(0, 300)
      : `Verified refund settlement (${initialTarget.reason})`;

  let paymentUpdated: any;
  try {
    paymentUpdated = await updatePaymentOutcome({
      orderId: String(initialOrder._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
      targetStatus: 'refunded',
      reference: ref,
      reason: cleanReason,
      refundAmount: offlineAmount,
    });
  } catch (err: any) {
    if (err instanceof PaymentError) {
      throw new CancellationRefundError(err.statusCode, err.message, 'PAYMENT_REFUND_ERROR');
    }
    throw err;
  }

  const now = new Date();
  const updatedRefunds = getNormalizedRefundListForOrder(paymentUpdated);
  const targetIdx = updatedRefunds.findIndex((r) => r.refundId === initialTarget.refundId);
  const finalizedTarget: IRefundRequest = {
    ...(targetIdx !== -1 ? updatedRefunds[targetIdx] : initialTarget),
    status: 'Processed',
    refundedAmount: offlineAmount,
    processedBy: String(params.actorId),
    processedAt: now,
    providerRefundReference: ref,
    providerRefundStatus: 'processed',
    providerTransactionDetails: params.providerTransactionDetails || {
      source: 'verified_offline_reconciliation',
      method: paymentUpdated.paymentMethod,
      reference: ref,
      amount: offlineAmount,
      currency: 'INR',
    },
    history: [
      ...(initialTarget.history || []),
      {
        previousStatus: 'Approved',
        newStatus: 'Processed',
        actor: String(params.actorId),
        actorRole: params.actorRole,
        amount: offlineAmount,
        reason: cleanReason,
        reference: ref,
        timestamp: now,
      },
    ],
  };
  const nextList =
    targetIdx !== -1
      ? updatedRefunds.map((r, i) => (i === targetIdx ? finalizedTarget : r))
      : [...updatedRefunds, finalizedTarget];

  const processed = await Order.findOneAndUpdate(
    { _id: paymentUpdated._id, ...buildRefundVersionMatch(paymentUpdated) },
    {
      $set: {
        refunds: nextList,
        refundRequest: selectPrimaryRefundSummary(nextList),
      },
      $inc: { refundVersion: 1 },
    },
    { returnDocument: 'after' }
  );

  const finalOrder = processed || paymentUpdated;
  await writeAuditTrail({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: 'order.refund_processed',
    targetId: String(finalOrder._id),
    details: {
      orderNumber: finalOrder.orderNumber,
      refundId: finalizedTarget.refundId,
      refundReference: finalizedTarget.refundReference,
      amount: offlineAmount,
      reference: ref,
    },
  });

  await sendRefundLifecycleNotifications({
    order: finalOrder,
    customerTitle: `Refund Processed: Order #${finalOrder.orderNumber}`,
    customerMessage: `Your refund of ₹${offlineAmount.toFixed(2)} (${finalizedTarget.refundReference}) has been verified and recorded (Ref: ${ref}).`,
  });

  return { order: finalOrder, refund: finalizedTarget, idempotentReplay: false };
}

/**
 * Admin queries the payment provider for authoritative status of a Pending/Processing refund.
 */
export async function syncAdminRefundStatusFromProvider(params: {
  refundId: unknown;
  orderId?: unknown;
  actorId: string;
  actorRole: string;
}) {
  if (!isAdminRole(params.actorRole)) {
    throw new CancellationRefundError(
      403,
      'Forbidden. Only authorized platform administrators can synchronize gateway refund status.',
      'FORBIDDEN_ADMIN_ONLY_REFUND'
    );
  }

  const { order, target } = await locateOrderAndRefundByIdOrOrderId({
    orderId: params.orderId,
    refundId: params.refundId,
  });

  if (isRefundCompletedStatus(target.status)) {
    return {
      order,
      refund: target,
      synced: false,
      alreadySettled: true,
      message: 'Refund is already settled.',
    };
  }

  if (!target.providerRefundReference) {
    throw new CancellationRefundError(
      400,
      'Refund has not been initiated with the payment provider yet.',
      'MISSING_PROVIDER_REFUND_REF'
    );
  }

  const adapter = getActivePaymentProviderAdapter();
  if (!adapter) {
    throw new CancellationRefundError(
      503,
      'Payment provider is not configured on this server.',
      'GATEWAY_NOT_CONFIGURED'
    );
  }

  let providerDetails: any;
  try {
    providerDetails = await adapter.getRefundStatus(target.providerRefundReference);
  } catch (err: any) {
    throw new CancellationRefundError(
      502,
      err?.message || 'Unable to reach payment provider for refund status.',
      'PROVIDER_REFUND_SYNC_FAILED'
    );
  }

  if (providerDetails.status === 'processed') {
    const settled = await applyVerifiedGatewayRefundSettlement({
      orderId: String(order._id),
      refundId: target.refundId,
      providerRefundRef: providerDetails.refundId || target.providerRefundReference,
      receiptReference: target.refundReference,
      amountPaise:
        providerDetails.amountPaise > 0
          ? providerDetails.amountPaise
          : toPaise(target.approvedAmount ?? target.requestedAmount ?? 0),
      currency: providerDetails.currency || 'INR',
      actorId: params.actorId,
      actorRole: params.actorRole,
      completedStatus: order.paymentMethod === 'online' ? 'Successful' : 'Processed',
      source: 'provider_poll',
      note: 'Refund confirmed as processed via provider status sync',
    });
    return {
      order: settled.order,
      refund: settled.refund,
      synced: true,
      alreadySettled: Boolean(settled.duplicate),
      message: 'Verified refund settlement confirmed from payment provider.',
    };
  }

  if (providerDetails.status === 'failed') {
    const failedRes = await applyGatewayRefundFailureAtomic({
      orderId: String(order._id),
      refundId: target.refundId,
      providerRefundRef: providerDetails.refundId || target.providerRefundReference,
      failureReason: providerDetails.failureReason || 'Provider reported refund failure.',
      actorId: params.actorId,
      actorRole: params.actorRole,
      source: 'provider_poll',
    });
    return {
      order: failedRes.order,
      refund: failedRes.refund,
      synced: true,
      alreadySettled: false,
      message: 'Payment provider reported that this refund failed.',
    };
  }

  return {
    order,
    refund: target,
    synced: false,
    alreadySettled: false,
    message: 'Refund is still pending confirmation at the payment provider.',
  };
}

/**
 * Returns flattened, audited refund records across all platform orders for the Admin Refund Console.
 */
export async function getAdminRefundsList(filters: {
  status?: unknown;
  paymentMethod?: unknown;
  q?: unknown;
  range?: unknown;
}) {
  const orders = await Order.find({
    $or: [
      { refundRequest: { $ne: null } },
      { 'refunds.0': { $exists: true } },
    ],
  }).sort({ updatedAt: -1 });

  const now = new Date();
  let startDate: Date | null = null;
  if (filters.range === 'today') {
    startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  } else if (filters.range === '7d') {
    startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  } else if (filters.range === '30d') {
    startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }

  const allItems: Array<{
    refund: any;
    order: {
      _id: string;
      orderNumber: string;
      orderStatus: string;
      paymentMethod: string;
      paymentStatus: string;
      paymentReference: string | null;
      providerPaymentId: string | null;
      providerKey: string | null;
      isMockAdapter: boolean;
      customerName: string;
      businessId: string;
      businessName: string;
      totalAmount: number;
      capturedAmount: number;
      refundedAmount: number;
      remainingRefundableAmount: number;
      createdAt: Date;
    };
  }> = [];

  for (const order of orders) {
    const balance = computeRefundBalanceSummary(order);
    const list = getNormalizedRefundListForOrder(order);
    for (const r of list) {
      const sanitizedRefund = serializeRefundForCaller(r, 'admin');
      if (!sanitizedRefund) continue;
      if (startDate && new Date(sanitizedRefund.requestedAt) < startDate) continue;

      if (
        typeof filters.paymentMethod === 'string' &&
        filters.paymentMethod.trim() &&
        filters.paymentMethod !== 'all' &&
        order.paymentMethod !== filters.paymentMethod.trim()
      ) {
        continue;
      }

      if (
        typeof filters.status === 'string' &&
        filters.status.trim() &&
        filters.status !== 'all'
      ) {
        const fs = filters.status.trim();
        if (fs === 'Successful') {
          if (!isRefundCompletedStatus(sanitizedRefund.status)) continue;
        } else if (sanitizedRefund.status !== fs) {
          continue;
        }
      }

      if (typeof filters.q === 'string' && filters.q.trim()) {
        const ql = filters.q.trim().toLowerCase();
        const hay = `${order.orderNumber} ${order.customerName} ${order.businessName} ${sanitizedRefund.refundReference} ${sanitizedRefund.providerRefundReference || ''}`.toLowerCase();
        if (!hay.includes(ql)) continue;
      }

      allItems.push({
        refund: sanitizedRefund,
        order: {
          _id: String(order._id),
          orderNumber: order.orderNumber,
          orderStatus: order.orderStatus,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          paymentReference: order.paymentReference || null,
          providerPaymentId: order.paymentGateway?.providerPaymentId || null,
          providerKey: order.paymentGateway?.providerKey || null,
          isMockAdapter: Boolean(order.paymentGateway?.isMockAdapter),
          customerName: order.customerName,
          businessId: String(order.business),
          businessName: order.businessName,
          totalAmount: Number(order.totalAmount || 0),
          capturedAmount: balance.capturedAmount,
          refundedAmount: balance.refundedAmount,
          remainingRefundableAmount: balance.remainingRefundableAmount,
          createdAt: order.createdAt,
        },
      });
    }
  }

  allItems.sort(
    (a, b) => new Date(b.refund.requestedAt).getTime() - new Date(a.refund.requestedAt).getTime()
  );

  const summary = {
    totalRequests: allItems.length,
    pendingReview: allItems.filter((i) => ['Requested', 'Under Review'].includes(i.refund.status)).length,
    awaitingInitiation: allItems.filter((i) => i.refund.status === 'Approved').length,
    inProgress: allItems.filter((i) => ['Processing', 'Pending'].includes(i.refund.status)).length,
    completed: allItems.filter((i) => isRefundCompletedStatus(i.refund.status)).length,
    failedOrRejected: allItems.filter((i) => ['Failed', 'Rejected'].includes(i.refund.status)).length,
    totalRefundedAmount: fromPaise(
      allItems
        .filter((i) => isRefundCompletedStatus(i.refund.status))
        .reduce((acc, i) => acc + toPaise(i.refund.refundedAmount || i.refund.requestedAmount || 0), 0)
    ),
  };

  return { items: allItems, summary };
}

export async function getOrderRefundsForViewer(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const orderId = validateOrderId(params.orderId);
  const order = await Order.findById(orderId);
  if (!order) {
    throw new CancellationRefundError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  let viewer: 'customer' | 'merchant' | 'admin' = 'customer';
  if (isAdminRole(params.actorRole)) {
    viewer = 'admin';
  } else if (String(order.customer) === String(params.actorId)) {
    viewer = 'customer';
  } else {
    const business = await Business.findById(String(order.business)).select('owner').lean();
    if (business && String(business.owner) === String(params.actorId)) {
      viewer = 'merchant';
    } else {
      throw new CancellationRefundError(
        403,
        'Forbidden. You do not have access to this order refund history.',
        'FORBIDDEN_ORDER_ACCESS'
      );
    }
  }

  const balance = computeRefundBalanceSummary(order);
  const refunds = getNormalizedRefundListForOrder(order)
    .map((r) => serializeRefundForCaller(r, viewer))
    .filter(Boolean);

  return {
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    ...balance,
    refunds,
  };
}

/**
 * Creates a pending ('Requested') refund request for a cancelled paid delivery order
 * if no active refund request already exists. Never marks paymentStatus as 'refunded'
 * or assumes refund settlement succeeded without explicit confirmation.
 */
export async function ensureRefundRequestForCancelledPaidOrderOnce(params: {
  orderId: string;
  actorId: string;
  actorRole: string;
  reason: string;
  explanation?: string;
}): Promise<{ created: boolean; order: any | null }> {
  const existing = await Order.findById(String(params.orderId));
  if (!existing) {
    return { created: false, order: null };
  }

  if (existing.paymentStatus !== 'paid') {
    return { created: false, order: existing };
  }

  if (!['Cancelled', 'Rejected'].includes(existing.orderStatus)) {
    return { created: false, order: existing };
  }

  const existingList = getNormalizedRefundListForOrder(existing);
  const hasActiveOrDone = existingList.some(
    (r) => isRefundActiveStatus(r.status) || isRefundCompletedStatus(r.status)
  );
  if (hasActiveOrDone) {
    return { created: false, order: existing };
  }

  const balance = computeRefundBalanceSummary(existing);
  if (balance.availableToRequestPaise <= 0) {
    return { created: false, order: existing };
  }

  const normalizedRequestedAmount = balance.availableToRequestAmount;
  const now = new Date();
  const cleanReason =
    typeof params.reason === 'string' && params.reason.trim()
      ? params.reason.trim().slice(0, 120)
      : 'Order cancelled after delivery failure';
  const cleanExplanation =
    typeof params.explanation === 'string' ? params.explanation.trim().slice(0, 500) : '';

  const seq = existingList.length + 1;
  const refundId = `rfndreq_${new mongoose.Types.ObjectId().toString()}`;
  const refundReference = `RFND-${existing.orderNumber}-${String(seq).padStart(2, '0')}`;

  const refundPayload: IRefundRequest = {
    refundId,
    refundReference,
    orderReference: existing.orderNumber || String(existing._id),
    paymentReference: existing.paymentGateway?.providerPaymentId || existing.paymentReference || null,
    status: 'Requested',
    reason: cleanReason,
    explanation: cleanExplanation,
    requestedAmount: normalizedRequestedAmount,
    approvedAmount: null,
    refundedAmount: 0,
    currency: 'INR',
    refundType:
      balance.availableToRequestPaise === balance.capturedPaise && balance.refundedPaise === 0
        ? 'full'
        : 'partial',
    isMockAdapter: Boolean(existing.paymentGateway?.isMockAdapter),
    providerKey: existing.paymentGateway?.providerKey || null,
    requestedBy: String(params.actorId),
    requestedAt: now,
    underReviewBy: null,
    underReviewAt: null,
    reviewedBy: null,
    reviewedByRole: null,
    reviewedAt: null,
    reviewNotes: '',
    rejectionReason: '',
    processedBy: null,
    processedAt: null,
    providerRefundReference: null,
    providerTransactionDetails: null,
    history: [
      {
        previousStatus: null,
        newStatus: 'Requested',
        actor: String(params.actorId),
        actorRole: params.actorRole || 'system',
        amount: normalizedRequestedAmount,
        reason: cleanExplanation ? `${cleanReason}: ${cleanExplanation}` : cleanReason,
        reference: refundReference,
        timestamp: now,
      },
    ],
  };

  const nextRefunds = [...existingList, refundPayload];
  const updated = await Order.findOneAndUpdate(
    {
      _id: String(existing._id),
      paymentStatus: 'paid',
      orderStatus: { $in: ['Cancelled', 'Rejected'] },
      ...buildRefundVersionMatch(existing),
    },
    {
      $set: {
        refunds: nextRefunds,
        refundRequest: selectPrimaryRefundSummary(nextRefunds),
      },
      $inc: { refundVersion: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    return { created: false, order: await Order.findById(String(existing._id)) };
  }

  await writeAuditTrail({
    actor: String(params.actorId),
    actorRole: params.actorRole || 'system',
    action: 'order.refund_requested_on_delivery_cancel',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      refundId,
      refundReference,
      requestedAmount: normalizedRequestedAmount,
      reason: cleanReason,
    },
  });

  await sendRefundLifecycleNotifications({
    order: updated,
    customerTitle: `Refund Request Logged: Order #${updated.orderNumber}`,
    customerMessage: `Because paid Order #${updated.orderNumber} was cancelled, a refund request (${refundReference}) for ₹${normalizedRequestedAmount.toFixed(2)} has been queued for review.`,
    notifyAdmins: true,
    adminTitle: `New Refund Request: Order #${updated.orderNumber}`,
    adminMessage: `Auto-queued ₹${normalizedRequestedAmount.toFixed(2)} refund request (${refundReference}) after paid delivery cancellation on Order #${updated.orderNumber}.`,
  });

  return { created: true, order: updated };
}

/**
 * Allows an authorized SuperAdmin resolving a verified dispute to either link an existing
 * refund on that order or initiate a new 'Requested' refund request without creating duplicates
 * or auto-marking any refund or payment as completed.
 */
export async function submitDisputeRefundRequest(params: {
  orderId: unknown;
  disputeId: string;
  disputeNumber: string;
  actorId: string;
  actorRole: string;
  mode?: 'initiate' | 'link_existing';
  existingRefundId?: unknown;
  requestedAmount?: unknown;
  reason?: unknown;
  explanation?: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  const mode = params.mode === 'link_existing' ? 'link_existing' : 'initiate';

  if (mode === 'link_existing') {
    const cleanExistingId =
      typeof params.existingRefundId === 'string' ? params.existingRefundId.trim() : '';
    const order = await Order.findById(orderId);
    if (!order) {
      throw new CancellationRefundError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }
    const existingList = getNormalizedRefundListForOrder(order);
    if (existingList.length === 0) {
      throw new CancellationRefundError(
        400,
        'No existing refund request found on this order to link.',
        'NO_REFUND_REQUEST'
      );
    }
    const target = cleanExistingId
      ? existingList.find((r) => r.refundId === cleanExistingId || r.refundReference === cleanExistingId)
      : selectPrimaryRefundSummary(existingList) || existingList[existingList.length - 1];
    if (!target) {
      throw new CancellationRefundError(404, 'Specified refund record not found on order.', 'REFUND_NOT_FOUND');
    }

    await writeAuditTrail({
      actor: String(params.actorId),
      actorRole: params.actorRole || 'superadmin',
      action: 'order.refund_linked_to_dispute',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        disputeId: params.disputeId,
        disputeNumber: params.disputeNumber,
        refundId: target.refundId,
        refundReference: target.refundReference,
        refundStatus: target.status,
      },
    });

    return {
      order,
      refund: target,
      linkedExisting: true,
      balanceSummary: computeRefundBalanceSummary(order),
    };
  }

  const cleanReason = normalizeRequiredReason(
    params.reason || 'Approved return or dispute',
    3,
    'Refund reason'
  );
  const cleanExplanation = normalizeOptionalExplanation(
    params.explanation || `Initiated via dispute ${params.disputeNumber}`
  );
  const idempotencyKey = `dispute_rfnd_${params.disputeId}`;

  const MAX_CAS_ATTEMPTS = 4;
  let finalUpdated: any = null;
  let createdRefundRecord: IRefundRequest | null = null;
  let idempotentReplay = false;

  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const order = await Order.findById(orderId);
    if (!order) {
      throw new CancellationRefundError(404, 'Order not found.', 'ORDER_NOT_FOUND');
    }

    assertCapturedPaymentEligibleForRefund(order);

    const existingList = getNormalizedRefundListForOrder(order);
    const existingForDispute = existingList.find((r) => r.idempotencyKey === idempotencyKey);
    if (existingForDispute) {
      finalUpdated = order;
      createdRefundRecord = existingForDispute;
      idempotentReplay = true;
      break;
    }

    const balance = computeRefundBalanceSummary(order);
    if (balance.remainingRefundablePaise <= 0) {
      throw new CancellationRefundError(
        400,
        'No refundable balance remains on this order.',
        'NO_REFUNDABLE_BALANCE'
      );
    }

    const activeRefunds = existingList.filter((r) => isRefundActiveStatus(r.status));
    if (balance.availableToRequestPaise <= 0 && activeRefunds.length > 0) {
      throw new CancellationRefundError(
        409,
        `An active refund request already covers the remaining refundable balance (status: ${activeRefunds[activeRefunds.length - 1].status}). Link the existing refund instead of creating a duplicate.`,
        'DUPLICATE_REFUND_REQUEST'
      );
    }

    let requestedPaise = balance.availableToRequestPaise;
    if (
      params.requestedAmount !== undefined &&
      params.requestedAmount !== null &&
      params.requestedAmount !== ''
    ) {
      const parsed = Number(params.requestedAmount);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        throw new CancellationRefundError(
          400,
          'Requested refund amount must be a positive number.',
          'INVALID_REFUND_AMOUNT'
        );
      }
      requestedPaise = toPaise(parsed);
      if (requestedPaise <= 0) {
        throw new CancellationRefundError(
          400,
          'Requested refund amount must be greater than zero.',
          'INVALID_REFUND_AMOUNT'
        );
      }
      if (requestedPaise > balance.availableToRequestPaise) {
        throw new CancellationRefundError(
          400,
          `Requested refund amount (₹${fromPaise(requestedPaise).toFixed(2)}) exceeds available refundable balance (₹${balance.availableToRequestAmount.toFixed(2)}).`,
          'REFUND_EXCEEDS_PAID_AMOUNT'
        );
      }
    }

    const normalizedRequestedAmount = fromPaise(requestedPaise);
    const now = new Date();
    const seq = existingList.length + 1;
    const refundId = `rfndreq_${new mongoose.Types.ObjectId().toString()}`;
    const refundReference = `RFND-${order.orderNumber}-${String(seq).padStart(2, '0')}`;
    const paymentRef = order.paymentGateway?.providerPaymentId || order.paymentReference || null;

    const newRefund: IRefundRequest = {
      refundId,
      refundReference,
      orderReference: order.orderNumber || String(order._id),
      paymentReference: paymentRef,
      idempotencyKey,
      initiateIdempotencyKey: `rfnd_init_${refundId}`,
      status: 'Requested',
      reason: cleanReason,
      explanation: cleanExplanation,
      merchantNote: '',
      merchantNoteBy: null,
      merchantNoteAt: null,
      requestedAmount: normalizedRequestedAmount,
      approvedAmount: null,
      refundedAmount: 0,
      currency: 'INR',
      refundType:
        requestedPaise === balance.capturedPaise && balance.refundedPaise === 0 ? 'full' : 'partial',
      isMockAdapter: Boolean(order.paymentGateway?.isMockAdapter),
      providerKey: order.paymentGateway?.providerKey || null,
      requestedBy: String(params.actorId),
      requestedAt: now,
      underReviewBy: null,
      underReviewAt: null,
      reviewedBy: null,
      reviewedByRole: null,
      reviewedAt: null,
      reviewNotes: '',
      rejectionReason: '',
      initiatedBy: null,
      initiatedAt: null,
      processedBy: null,
      processedAt: null,
      failedAt: null,
      failureReason: '',
      cancelledBy: null,
      cancelledAt: null,
      cancellationReason: '',
      providerRefundReference: null,
      providerRefundStatus: null,
      providerTransactionDetails: null,
      processedWebhookEventIds: [],
      history: [
        {
          previousStatus: null,
          newStatus: 'Requested',
          actor: String(params.actorId),
          actorRole: params.actorRole || 'superadmin',
          amount: normalizedRequestedAmount,
          reason: `Dispute ${params.disputeNumber}: ${cleanExplanation ? `${cleanReason} — ${cleanExplanation}` : cleanReason}`,
          reference: refundReference,
          timestamp: now,
        },
      ],
    };

    const nextRefunds = [...existingList, newRefund];
    const updated = await Order.findOneAndUpdate(
      {
        _id: order._id,
        paymentStatus: 'paid',
        ...buildRefundVersionMatch(order),
      },
      {
        $set: {
          refunds: nextRefunds,
          refundRequest: selectPrimaryRefundSummary(nextRefunds),
        },
        $inc: { refundVersion: 1 },
      },
      { returnDocument: 'after' }
    );

    if (updated) {
      finalUpdated = updated;
      createdRefundRecord = newRefund;
      break;
    }
  }

  if (!finalUpdated || !createdRefundRecord) {
    throw new CancellationRefundError(
      409,
      'Order refund state changed concurrently. Please refresh and try again.',
      'REFUND_STATE_CONFLICT'
    );
  }

  if (!idempotentReplay) {
    await writeAuditTrail({
      actor: String(params.actorId),
      actorRole: params.actorRole || 'superadmin',
      action: 'order.refund_initiated_from_dispute',
      targetId: String(finalUpdated._id),
      details: {
        orderNumber: finalUpdated.orderNumber,
        disputeId: params.disputeId,
        disputeNumber: params.disputeNumber,
        refundId: createdRefundRecord.refundId,
        refundReference: createdRefundRecord.refundReference,
        requestedAmount: createdRefundRecord.requestedAmount,
        reason: cleanReason,
      },
    });

    await sendRefundLifecycleNotifications({
      order: finalUpdated,
      customerTitle: `Refund Initiated for Dispute ${params.disputeNumber}`,
      customerMessage: `A ₹${createdRefundRecord.requestedAmount.toFixed(2)} refund request (${createdRefundRecord.refundReference}) on Order #${finalUpdated.orderNumber} was queued for verified payout processing.`,
      notifyMerchant: true,
      merchantTitle: `Dispute Refund Queued: Order #${finalUpdated.orderNumber}`,
      merchantMessage: `SuperAdmin queued a ₹${createdRefundRecord.requestedAmount.toFixed(2)} refund request (${createdRefundRecord.refundReference}) from dispute ${params.disputeNumber}.`,
    });
  }

  return {
    order: finalUpdated,
    refund: createdRefundRecord,
    linkedExisting: idempotentReplay,
    balanceSummary: computeRefundBalanceSummary(finalUpdated),
  };
}
