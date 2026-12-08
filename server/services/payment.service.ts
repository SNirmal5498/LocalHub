import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  AuditLog,
  Business,
  Notification,
  Order,
  PaymentWebhookEvent,
  User,
  supportsMongoTransactions,
} from '../db/db.js';
import {
  IRefundRequest,
  OfflineCollectionStatus,
  PaymentAttemptStatus,
  PaymentStatus,
  RefundRequestStatus,
} from '../models/Order.js';
import { isAdminRole, isDeliveryPersonRole } from '../middleware/rbac.js';
import { restockOrderInventoryOnce } from './inventory.service.js';
import {
  buildOrderFinancialSnapshot,
  fromPaise,
  processSettlementProviderWebhookEvent,
  recordVerifiedOrderCommissionOnce,
  recordVerifiedRefundCommissionAdjustmentOnce,
  resolveCommissionAndPayoutConfig,
  toPaise,
} from './earnings.service.js';
import {
  ensureOrderInvoiceDocument,
  ensureOrderPaymentReceiptDocument,
  ensureOrderRefundDocuments,
} from './document.service.js';
import {
  getActivePaymentProviderAdapter,
  getPaymentProviderConfigStatus,
  resolveConfiguredPaymentProviderMode,
  resolveWebhookSecretEnv,
} from './paymentProvider/registry.js';
import {
  parseRazorpayWebhookPayload,
  verifyRazorpayWebhookSignatureStrict,
  WebhookPayloadParseError,
} from './paymentProvider/razorpayWebhookParser.js';
import { serializePaymentGatewayForCaller, serializeRefundForCaller } from './paymentProvider/helpers.js';
import { MockPaymentProviderAdapter } from './paymentProvider/adapters/mock.adapter.js';
import {
  createSafeOrderNotification,
  notifySuperAdminsPlatformOrderAlert,
} from './orderNotifications.service.js';
import {
  buildPaymentStatusEmailContent,
  buildSuperAdminPlatformEmailAlertContent,
  dispatchTransactionalEmail,
} from './email.service.js';
import { dispatchPaymentMessaging } from './messagingNotifications.service.js';

export class PaymentError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'PAYMENT_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'PaymentError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const SUPPORTED_OFFLINE_METHODS = ['cod', 'pay_at_store'] as const;

const PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ['paid', 'failed'],
  paid: ['refunded'],
  failed: [],
  refunded: [],
};

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

function validateOrderId(rawId: unknown): string {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id || !VALID_ORDER_ID_RE.test(id)) {
    throw new PaymentError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }
  return id;
}

export function isOnlineGatewayConfigured(): boolean {
  if (getPaymentProviderConfigStatus().configured) {
    return true;
  }
  const webhookSecret = resolveWebhookSecretEnv();
  if (resolveConfiguredPaymentProviderMode() === 'razorpay' && webhookSecret) {
    return true;
  }
  return Boolean(process.env.PAYMENT_GATEWAY_KEY?.trim() && webhookSecret);
}

function resolveConfiguredMaxAttempts(): number {
  const raw = Number(process.env.PAYMENT_MAX_ATTEMPTS || 5);
  return Number.isFinite(raw) && raw >= 1 && raw <= 10 ? Math.floor(raw) : 5;
}

function sanitizeSafeError(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return fallback;
  return s
    .replace(/rzp_(?:test|live)_[a-zA-Z0-9]+/gi, '[REDACTED_KEY]')
    .replace(/bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[REDACTED_NUMBER]')
    .slice(0, 300);
}

function formatCustomerFriendlyPaymentError(raw: unknown, fallback: string): string {
  const sanitized = sanitizeSafeError(raw, fallback);
  const lower = sanitized.toLowerCase();
  if (/insufficient/i.test(lower)) {
    return 'Payment declined due to insufficient funds. Please try another payment method.';
  }
  if (/incorrect.*pin|wrong.*pin|otp/i.test(lower)) {
    return 'Authentication was not completed (incorrect PIN or verification code). You can retry safely.';
  }
  if (/expired|timeout|timed out/i.test(lower)) {
    return 'The payment session timed out before confirmation. Please retry or check status.';
  }
  if (/network|connection|econnreset|etimedout/i.test(lower)) {
    return 'A network interruption occurred during verification. Refresh status before retrying.';
  }
  if (/cancel|dismissed|abandoned/i.test(lower)) {
    return 'Payment checkout was cancelled before completion. No charge was confirmed.';
  }
  if (/declined|bank/i.test(lower)) {
    return 'Your bank declined this payment attempt. You can retry with another card or UPI ID.';
  }
  return sanitized;
}

function clonePlainAttempts(rawAttempts: unknown): any[] {
  if (!Array.isArray(rawAttempts)) return [];
  return rawAttempts.map((a: any) =>
    a && typeof a.toObject === 'function' ? a.toObject() : { ...a }
  );
}

async function expireStaleGatewayAttemptsIfNeeded(order: any): Promise<any> {
  if (
    order?.paymentMethod !== 'online' ||
    order?.paymentStatus !== 'pending' ||
    !order?.paymentGateway ||
    !['pending', 'processing'].includes(order.paymentGateway.status) ||
    !order.paymentGateway.activeSessionExpiresAt ||
    new Date(order.paymentGateway.activeSessionExpiresAt).getTime() > Date.now()
  ) {
    return order;
  }

  const expiredAt = new Date();
  const attempts = clonePlainAttempts(order.paymentGateway.attempts);
  const expiredAttempts = attempts.map((a: any) =>
    a.status === 'pending' || a.status === 'processing'
      ? {
          ...a,
          status: 'expired',
          failureReason: a.failureReason || 'Payment session timed out before verification.',
          updatedAt: expiredAt,
        }
      : a
  );
  const maxAttempts = order.paymentGateway.maxAttempts || resolveConfiguredMaxAttempts();
  const attemptsExhausted = expiredAttempts.length >= maxAttempts;

  const updated = await Order.findOneAndUpdate(
    { _id: String(order._id), paymentStatus: 'pending' },
    {
      $set: {
        ...(attemptsExhausted ? { paymentStatus: 'failed' } : {}),
        'paymentGateway.status': 'expired',
        'paymentGateway.activeProviderOrderId': null,
        'paymentGateway.activeSessionExpiresAt': null,
        'paymentGateway.lastError': 'Payment session expired before verification.',
        'paymentGateway.attempts': expiredAttempts,
      },
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: attemptsExhausted ? 'failed' : 'pending',
          actor: 'system',
          actorRole: 'system',
          method: order.paymentMethod,
          amount: Number(order.totalAmount || 0),
          currency: 'INR',
          reference: order.paymentGateway.activeProviderOrderId || '',
          reason: `Payment session expired before confirmation${attemptsExhausted ? ' (max attempts reached)' : ''}`,
          timestamp: expiredAt,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (attemptsExhausted && updated && updated.orderStatus !== 'Completed') {
    try {
      await restockOrderInventoryOnce({
        orderId: String(updated._id),
        movementType: 'payment_failure_restock',
        reason: 'Online payment attempts expired without capture',
        actorId: 'system',
        actorRole: 'system',
      });
    } catch (restockErr) {
      console.error(`[Expired Payment Restock Warning] Order ${updated._id}:`, restockErr);
    }
  }

  return updated || order;
}

async function flagLateCaptureOnIneligibleOrder(params: {
  order: any;
  providerOrderId?: string;
  providerPaymentId?: string;
  method?: string;
  source: 'checkout_verify' | 'provider_webhook' | 'provider_poll';
  reason: string;
}) {
  const { order, providerOrderId, providerPaymentId, method, source, reason } = params;
  const now = new Date();
  const isAlreadyCancelled = ['Cancelled', 'Rejected'].includes(order.orderStatus);
  const reconciliationState = isAlreadyCancelled ? 'paid_after_cancellation' : 'provider_discrepancy';
  const ref = String(providerPaymentId || providerOrderId || '').trim();
  const safeNote = sanitizeSafeError(reason, 'Captured payment reported after order became ineligible.');
  const attempts: any[] = clonePlainAttempts(order.paymentGateway?.attempts).map((a: any) =>
    (!providerOrderId || a.providerOrderId === providerOrderId) && a.status !== 'successful'
      ? {
          ...a,
          status: 'verification_required',
          ...(ref ? { providerPaymentId: ref } : {}),
          ...(method ? { providerMethod: method } : {}),
          failureReason: safeNote,
          updatedAt: now,
        }
      : a
  );

  const updated = await Order.findByIdAndUpdate(
    String(order._id),
    {
      $set: {
        ...(order.paymentGateway
          ? {
              'paymentGateway.status': 'verification_required',
              'paymentGateway.activeProviderOrderId': null,
              'paymentGateway.activeSessionExpiresAt': null,
              ...(providerOrderId ? { 'paymentGateway.providerOrderId': providerOrderId } : {}),
              ...(ref ? { 'paymentGateway.providerPaymentId': ref } : {}),
              ...(method ? { 'paymentGateway.providerMethod': method } : {}),
              'paymentGateway.verifiedSource': source,
              'paymentGateway.reconciliationState': reconciliationState,
              'paymentGateway.reconciliationNote': safeNote,
              'paymentGateway.reconciliationUpdatedAt': now,
              'paymentGateway.lastError': safeNote,
              ...(attempts.length > 0 ? { 'paymentGateway.attempts': attempts } : {}),
            }
          : {}),
      },
      $push: {
        paymentHistory: {
          previousStatus: order.paymentStatus,
          newStatus: order.paymentStatus,
          actor: source,
          actorRole: 'system',
          method: order.paymentMethod,
          amount: Number(order.totalAmount || 0),
          currency: 'INR',
          reference: ref,
          reason: `Reconciliation alert (${reconciliationState}): ${safeNote}`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  const business = await Business.findById(String(order.business)).lean();
  await recordPaymentAudit({
    actor: source,
    actorRole: 'system',
    action: `payment.${reconciliationState}`,
    targetId: String(order._id),
    details: {
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      paymentStatus: order.paymentStatus,
      providerOrderId: providerOrderId || null,
      providerPaymentId: ref || null,
      source,
    },
  });

  await sendPaymentNotifications({
    order: updated || order,
    business,
    customerTitle: `Payment Review Needed: Order #${order.orderNumber}`,
    customerMessage: `We received confirmation for your payment (Ref: ${ref || order.orderNumber}) after order #${order.orderNumber} was marked ${order.orderStatus.toLowerCase()}. Support / merchant review has been notified for refund resolution.`,
    merchantTitle: `Action Required · Late Payment on #${order.orderNumber}`,
    merchantMessage: `Online payment (${ref || 'gateway'}) was captured after order #${order.orderNumber} became ${order.orderStatus.toLowerCase()}. Review reconciliation before closing.`,
  });

  return updated || order;
}

async function recordPaymentAudit(params: {
  actor: string;
  actorRole: string;
  action: string;
  targetId: string;
  details?: Record<string, any>;
}) {
  try {
    await AuditLog.create({
      actor: params.actor,
      actorRole: params.actorRole,
      action: params.action,
      targetType: 'order',
      targetId: params.targetId,
      details: params.details || {},
    });
  } catch {
    // Non-blocking audit logging
  }
}

async function sendPaymentNotifications(params: {
  order: any;
  business: any;
  customerTitle: string;
  customerMessage: string;
  merchantTitle?: string;
  merchantMessage?: string;
}) {
  const dedupeWindowMs = 2 * 60 * 1000;
  const orderId = String(params.order?._id || '');
  const businessId = params.business?._id
    ? String(params.business._id)
    : params.order?.business
      ? String(params.order.business)
      : '';
  const ops: Promise<any>[] = [];

  const paymentStatusLabel = String(params.order?.paymentStatus || 'pending');
  const businessName = String(params.business?.name || params.order?.businessName || 'LocalHub Store');
  const orderNumber = String(params.order?.orderNumber || orderId);
  const amount = Number(params.order?.totalAmount || 0);
  const isTerminalPaymentEvent =
    paymentStatusLabel === 'paid' ||
    paymentStatusLabel === 'refunded' ||
    params.customerTitle.startsWith('Payment Failed:');

  if (params.order?.customer) {
    ops.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(params.order.customer),
          recipientRole: 'customer',
          title: params.customerTitle,
          message: params.customerMessage,
          type: 'order',
          eventType: 'payment_updated',
          orderId,
          businessId,
          dedupeWindowMs,
          metadata: {
            orderNumber: params.order.orderNumber,
            paymentStatus: params.order.paymentStatus,
          },
        });

        await dispatchTransactionalEmail({
          eventKey: isTerminalPaymentEvent
            ? `email:payment:cust:${orderId}:${paymentStatusLabel}:${params.customerTitle.replace(/\W+/g, '_').slice(0, 40)}`
            : undefined,
          eventType: 'payment_updated',
          recipientRole: 'customer',
          recipientUserId: String(params.order.customer),
          recipientNameFallback: params.order.customerName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildPaymentStatusEmailContent({
              brand,
              recipientName,
              recipientRole: 'customer',
              orderId,
              orderNumber,
              businessName,
              paymentStatusLabel,
              subject: `[${brand.platformName}] ${params.customerTitle}`,
              headline: params.customerTitle,
              summaryText: params.customerMessage,
              nextStepText:
                paymentStatusLabel === 'paid'
                  ? 'Your verified payment is confirmed. Track order fulfillment and download receipts from your order page.'
                  : 'Visit your order page to inspect updated payment instructions.',
              amount,
            }),
        });
      })()
    );
  }

  if (params.merchantTitle && params.merchantMessage && params.business?.owner) {
    ops.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(params.business.owner),
          recipientRole: 'merchant',
          title: params.merchantTitle!,
          message: params.merchantMessage!,
          type: 'order',
          eventType: 'payment_updated',
          orderId,
          businessId,
          dedupeWindowMs,
          metadata: {
            orderNumber: params.order.orderNumber,
            paymentStatus: params.order.paymentStatus,
          },
        });

        await dispatchTransactionalEmail({
          eventKey: isTerminalPaymentEvent
            ? `email:payment:merch:${orderId}:${paymentStatusLabel}:${params.merchantTitle!.replace(/\W+/g, '_').slice(0, 40)}`
            : undefined,
          eventType: 'merchant_payment_updated',
          recipientRole: 'merchant',
          recipientUserId: String(params.business.owner),
          recipientNameFallback: businessName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildPaymentStatusEmailContent({
              brand,
              recipientName,
              recipientRole: 'merchant',
              orderId,
              orderNumber,
              businessName,
              paymentStatusLabel,
              subject: `[${brand.platformName}] ${params.merchantTitle!}`,
              headline: params.merchantTitle!,
              summaryText: params.merchantMessage!,
              amount,
            }),
        });
      })()
    );
  }

  if (isTerminalPaymentEvent || paymentStatusLabel === 'failed') {
    ops.push(
      dispatchPaymentMessaging({
        order: params.order,
        businessOwnerId: params.business?.owner ? String(params.business.owner) : undefined,
        businessName,
        customerLabel: params.customerTitle,
        merchantLabel: params.merchantTitle,
        isTerminalEvent: isTerminalPaymentEvent,
      })
    );
  }

  await Promise.allSettled(ops);
}

async function loadOrderAndAuthorizeMerchantOrAdmin(
  orderId: string,
  actorId: string,
  actorRole: string
) {
  const order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.');
  }

  const isAdmin = isAdminRole(actorRole);
  const business = await Business.findById(order.business);
  const isOwningMerchant = Boolean(business && String(business.owner) === String(actorId));

  if (!isAdmin && !isOwningMerchant) {
    throw new PaymentError(403, 'Forbidden. You do not own the business associated with this order.');
  }

  return order;
}

export interface ConfirmOfflinePaymentInput {
  orderId: string;
  actorId: string;
  actorRole: string;
  actorName?: string;
  collectedAmount?: unknown;
  reference?: unknown;
  reason?: unknown;
  idempotencyKey?: unknown;
}

export interface ConfirmOfflinePaymentResult {
  order: any;
  idempotentReplay: boolean;
}

async function resolveActorDisplayName(actorId: string, providedName?: string): Promise<string> {
  if (typeof providedName === 'string' && providedName.trim()) {
    return providedName.trim().slice(0, 120);
  }
  try {
    const u: any = await User.findById(actorId).select('name email').lean();
    if (u?.name) return String(u.name).trim().slice(0, 120);
    if (u?.email) return String(u.email).trim().slice(0, 120);
  } catch {
    // fallback
  }
  return '';
}

async function authorizeOfflineCollectionActor(params: {
  orderId: string;
  actorId: string;
  actorRole: string;
  requireDeliveryEligibleStatus?: boolean;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const isDeliveryStaff = isDeliveryPersonRole(params.actorRole);
  const business = await Business.findById(order.business);

  if (isAdmin) {
    return { order, business, isAdmin: true, isDeliveryStaff: false };
  }

  if (isDeliveryStaff) {
    const driverUser: any = await User.findById(params.actorId)
      .select('role status assignedBusiness name')
      .lean();
    if (
      !driverUser ||
      driverUser.role !== 'delivery_person' ||
      (driverUser.status || 'active') !== 'active' ||
      String(driverUser.assignedBusiness || '') !== String(order.business)
    ) {
      throw new PaymentError(
        403,
        'Forbidden. Your delivery account is not authorized for this store.'
      );
    }

    if (order.deliveryType !== 'delivery' || order.paymentMethod !== 'cod') {
      throw new PaymentError(
        403,
        'Forbidden. Delivery personnel can only confirm Cash on Delivery (COD) collection for assigned delivery orders.'
      );
    }

    if (String(order.deliveryAssignment?.deliveryPersonId || '') !== String(params.actorId)) {
      throw new PaymentError(
        403,
        'Forbidden. You are not assigned to deliver this order.'
      );
    }

    if (params.requireDeliveryEligibleStatus) {
      if (
        order.deliveryFailure?.status === 'final_failure' ||
        order.deliveryFailure?.status === 'cancelled'
      ) {
        throw new PaymentError(
          400,
          'Cannot confirm COD collection on an order with final delivery failure or cancelled delivery.'
        );
      }
      if (!['Out for Delivery', 'Completed'].includes(order.orderStatus)) {
        throw new PaymentError(
          400,
          `COD collection by delivery staff is only allowed once the order is Out for Delivery or Delivered (current status: "${order.orderStatus}").`
        );
      }
    }

    return { order, business, isAdmin: false, isDeliveryStaff: true };
  }

  const isOwningMerchant = Boolean(business && String(business.owner) === String(params.actorId));
  if (!isOwningMerchant) {
    throw new PaymentError(403, 'Forbidden. You do not own the business associated with this order.');
  }

  return { order, business, isAdmin: false, isDeliveryStaff: false };
}

/**
 * Confirms an offline payment (Cash on Delivery or Pay at Store) after authorized collection.
 * Rejects online payment methods, amount mismatches, duplicate non-idempotent confirmations, and cancelled/failed/refunded payments.
 */
export async function confirmOfflinePayment(
  input: ConfirmOfflinePaymentInput
): Promise<ConfirmOfflinePaymentResult> {
  const { order, business, isDeliveryStaff } = await authorizeOfflineCollectionActor({
    orderId: input.orderId,
    actorId: input.actorId,
    actorRole: input.actorRole,
    requireDeliveryEligibleStatus: true,
  });

  if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected') {
    throw new PaymentError(
      400,
      `Cannot confirm payment for a ${order.orderStatus.toLowerCase()} order.`
    );
  }

  if (!SUPPORTED_OFFLINE_METHODS.includes(order.paymentMethod as any)) {
    throw new PaymentError(
      400,
      `Manual payment confirmation is only permitted for offline payment methods (${SUPPORTED_OFFLINE_METHODS.join(', ')}).`
    );
  }

  const cleanIdemKey =
    typeof input.idempotencyKey === 'string' && input.idempotencyKey.trim()
      ? input.idempotencyKey.trim().slice(0, 128)
      : '';

  if (order.paymentStatus === 'paid') {
    if (
      cleanIdemKey &&
      order.offlinePayment?.idempotencyKey &&
      order.offlinePayment.idempotencyKey === cleanIdemKey
    ) {
      return { order, idempotentReplay: true };
    }
    throw new PaymentError(400, 'Order payment has already been confirmed.');
  }

  if (order.paymentStatus === 'failed' || order.paymentStatus === 'refunded') {
    throw new PaymentError(
      400,
      `Cannot mark a ${order.paymentStatus} payment as paid.`
    );
  }

  const expectedTotalRupees = Number(order.totalAmount || 0);
  const expectedTotalPaise = toPaise(expectedTotalRupees);
  if (
    input.collectedAmount !== undefined &&
    input.collectedAmount !== null &&
    input.collectedAmount !== ''
  ) {
    const parsedCollected = Number(input.collectedAmount);
    if (!Number.isFinite(parsedCollected) || parsedCollected <= 0) {
      throw new PaymentError(
        400,
        'Collected payment amount must be a valid positive number.',
        'INVALID_COLLECTED_AMOUNT'
      );
    }
    const collectedPaise = toPaise(parsedCollected);
    if (collectedPaise !== expectedTotalPaise) {
      throw new PaymentError(
        400,
        collectedPaise > expectedTotalPaise
          ? `Collected amount (₹${parsedCollected.toFixed(2)}) exceeds the outstanding order total (₹${expectedTotalRupees.toFixed(2)}).`
          : `Collected amount (₹${parsedCollected.toFixed(2)}) does not match the outstanding order total (₹${expectedTotalRupees.toFixed(2)}).`,
        'COLLECTION_AMOUNT_MISMATCH'
      );
    }
  }

  const collectorName = await resolveActorDisplayName(input.actorId, input.actorName);
  const cleanReference =
    typeof input.reference === 'string' && input.reference.trim()
      ? input.reference.trim().slice(0, 120)
      : '';
  const cleanReason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim().slice(0, 300)
      : order.paymentMethod === 'cod'
        ? isDeliveryStaff
          ? `Cash on Delivery collected by ${collectorName || 'assigned courier'}`
          : 'Cash on Delivery collection confirmed'
        : 'Pay at Store counter payment received';

  const now = new Date();
  const backfillSnapshot = !order.financialSnapshot
    ? buildOrderFinancialSnapshot({
        subtotal: Number(order.subtotal || 0),
        discount: Number(order.discount || 0),
        taxAmount: Number(order.taxAmount || 0),
        deliveryFee: Number(order.deliveryFee || 0),
        totalAmount: expectedTotalRupees,
        commissionRule: await resolveCommissionAndPayoutConfig(business ? business.toObject() : null),
      })
    : null;

  const prevOfflineStatus: OfflineCollectionStatus =
    (order.offlinePayment?.collectionStatus as OfflineCollectionStatus) || 'pending_collection';
  const existingOfflineHistory = Array.isArray(order.offlinePayment?.history)
    ? order.offlinePayment!.history.map((h: any) => (typeof h.toObject === 'function' ? h.toObject() : { ...h }))
    : [];

  const updated = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: 'pending',
      orderStatus: { $nin: ['Cancelled', 'Rejected'] },
    },
    {
      $set: {
        paymentStatus: 'paid',
        capturedAmount: expectedTotalRupees,
        paymentConfirmedBy: input.actorId,
        paymentConfirmedAt: now,
        ...(cleanReference ? { paymentReference: cleanReference } : {}),
        ...(backfillSnapshot ? { financialSnapshot: backfillSnapshot } : {}),
        offlinePayment: {
          paymentMethod: order.paymentMethod as 'cod' | 'pay_at_store',
          collectionStatus: 'collection_confirmed',
          outstandingAmount: 0,
          collectedAmount: expectedTotalRupees,
          collectorId: input.actorId,
          collectorName,
          collectorRole: input.actorRole,
          collectionReference: cleanReference,
          collectionNotes: cleanReason,
          collectedAt: now,
          idempotencyKey: cleanIdemKey || null,
          issueReported: false,
          issueCode: order.offlinePayment?.issueCode || '',
          issueReason: order.offlinePayment?.issueReason || '',
          issueReportedBy: order.offlinePayment?.issueReportedBy || null,
          issueReportedByName: order.offlinePayment?.issueReportedByName || '',
          issueReportedByRole: order.offlinePayment?.issueReportedByRole || null,
          issueReportedAt: order.offlinePayment?.issueReportedAt || null,
          history: [
            ...existingOfflineHistory,
            {
              eventType: 'collection_confirmed',
              previousStatus: prevOfflineStatus,
              newStatus: 'collection_confirmed',
              paymentMethod: order.paymentMethod as 'cod' | 'pay_at_store',
              amount: expectedTotalRupees,
              currency: 'INR',
              actor: input.actorId,
              actorName: collectorName,
              actorRole: input.actorRole,
              reference: cleanReference,
              issueCode: '',
              note: cleanReason,
              timestamp: now,
            },
          ],
        },
      },
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: 'paid',
          actor: input.actorId,
          actorRole: input.actorRole,
          method: order.paymentMethod,
          amount: expectedTotalRupees,
          currency: 'INR',
          reference: cleanReference,
          reason: cleanReason,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    const fresh = await Order.findById(String(order._id));
    if (
      fresh?.paymentStatus === 'paid' &&
      cleanIdemKey &&
      fresh.offlinePayment?.idempotencyKey === cleanIdemKey
    ) {
      return { order: fresh, idempotentReplay: true };
    }
    throw new PaymentError(409, 'Payment status was concurrently updated. Please refresh.');
  }

  await recordVerifiedOrderCommissionOnce(updated, {
    actorId: input.actorId,
    actorRole: input.actorRole,
  });

  try {
    const { processOrderLoyaltyAndReferralOnStateChange } = await import('./referral.service.js');
    await processOrderLoyaltyAndReferralOnStateChange({
      order: updated,
      actorId: input.actorId,
      actorRole: input.actorRole,
    });
  } catch (loyaltyErr) {
    console.warn('[Loyalty Hook Warning]:', loyaltyErr);
  }

  try {
    await Promise.all([
      ensureOrderInvoiceDocument(updated, {
        actorId: input.actorId,
        actorRole: input.actorRole,
      }),
      ensureOrderPaymentReceiptDocument(updated, {
        actorId: input.actorId,
        actorRole: input.actorRole,
      }),
    ]);
  } catch (docErr) {
    console.warn('[Document Warning] Offline payment confirmed, failed issuing receipt/invoice:', docErr);
  }

  await recordPaymentAudit({
    actor: input.actorId,
    actorRole: input.actorRole,
    action: 'order.offline_payment_collected',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      paymentMethod: updated.paymentMethod,
      collectedAmount: expectedTotalRupees,
      collectorId: input.actorId,
      collectorName,
      collectorRole: input.actorRole,
      reference: cleanReference,
    },
  });

  const methodLabel = updated.paymentMethod === 'cod' ? 'Cash on Delivery' : 'Pay at Store';
  await sendPaymentNotifications({
    order: updated,
    business,
    customerTitle: `Payment Confirmed: Order #${updated.orderNumber}`,
    customerMessage: `${methodLabel} payment of ₹${expectedTotalRupees.toFixed(2)} for order #${updated.orderNumber} has been confirmed.`,
    merchantTitle: isDeliveryStaff ? `COD Cash Collected: #${updated.orderNumber}` : undefined,
    merchantMessage: isDeliveryStaff
      ? `${collectorName || 'Assigned courier'} confirmed COD cash collection of ₹${expectedTotalRupees.toFixed(2)} for order #${updated.orderNumber}.`
      : undefined,
  });

  return { order: updated, idempotentReplay: false };
}

export const OFFLINE_ISSUE_CODES = [
  'customer_refused_payment',
  'insufficient_cash',
  'customer_unavailable_cash',
  'counter_dispute',
  'suspected_counterfeit',
  'other',
] as const;

export async function reportOfflinePaymentIssue(params: {
  orderId: string;
  actorId: string;
  actorRole: string;
  actorName?: string;
  issueCode?: unknown;
  reason?: unknown;
  markFailed?: boolean;
}) {
  const { order, business, isAdmin, isDeliveryStaff } = await authorizeOfflineCollectionActor({
    orderId: params.orderId,
    actorId: params.actorId,
    actorRole: params.actorRole,
    requireDeliveryEligibleStatus: false,
  });

  if (!SUPPORTED_OFFLINE_METHODS.includes(order.paymentMethod as any)) {
    throw new PaymentError(
      400,
      'Offline collection issues can only be reported on COD or Pay-at-Store orders.'
    );
  }

  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
    throw new PaymentError(
      400,
      `Cannot report an unpaid collection issue because payment is already "${order.paymentStatus}".`
    );
  }

  if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected') {
    throw new PaymentError(
      400,
      `Cannot report a collection issue on a ${order.orderStatus.toLowerCase()} order.`
    );
  }

  const rawCode = typeof params.issueCode === 'string' ? params.issueCode.trim() : 'other';
  const issueCode = (OFFLINE_ISSUE_CODES as readonly string[]).includes(rawCode)
    ? rawCode
    : 'other';
  const cleanReason =
    typeof params.reason === 'string' ? params.reason.trim().slice(0, 300) : '';
  if (cleanReason.length < 3) {
    throw new PaymentError(400, 'Please enter an issue description (at least 3 characters).');
  }

  const reporterName = await resolveActorDisplayName(params.actorId, params.actorName);
  const now = new Date();
  const prevOfflineStatus: OfflineCollectionStatus =
    (order.offlinePayment?.collectionStatus as OfflineCollectionStatus) || 'pending_collection';
  const existingHistory = Array.isArray(order.offlinePayment?.history)
    ? order.offlinePayment!.history.map((h: any) => (typeof h.toObject === 'function' ? h.toObject() : { ...h }))
    : [];

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: 'pending' },
    {
      $set: {
        offlinePayment: {
          paymentMethod: order.paymentMethod as 'cod' | 'pay_at_store',
          collectionStatus: prevOfflineStatus,
          outstandingAmount: Number(order.totalAmount || 0),
          collectedAmount: 0,
          collectorId: order.offlinePayment?.collectorId || null,
          collectorName: order.offlinePayment?.collectorName || '',
          collectorRole: order.offlinePayment?.collectorRole || '',
          collectionReference: order.offlinePayment?.collectionReference || '',
          collectionNotes: order.offlinePayment?.collectionNotes || '',
          collectedAt: order.offlinePayment?.collectedAt || null,
          idempotencyKey: order.offlinePayment?.idempotencyKey || null,
          issueReported: true,
          issueCode,
          issueReason: cleanReason,
          issueReportedBy: params.actorId,
          issueReportedByName: reporterName,
          issueReportedByRole: params.actorRole,
          issueReportedAt: now,
          history: [
            ...existingHistory,
            {
              eventType: 'issue_reported',
              previousStatus: prevOfflineStatus,
              newStatus: prevOfflineStatus,
              paymentMethod: order.paymentMethod as 'cod' | 'pay_at_store',
              amount: Number(order.totalAmount || 0),
              currency: 'INR',
              actor: params.actorId,
              actorName: reporterName,
              actorRole: params.actorRole,
              reference: '',
              issueCode,
              note: cleanReason,
              timestamp: now,
            },
          ],
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new PaymentError(409, 'Payment state changed concurrently. Please refresh.');
  }

  await recordPaymentAudit({
    actor: params.actorId,
    actorRole: params.actorRole,
    action: 'order.offline_collection_issue',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      paymentMethod: updated.paymentMethod,
      issueCode,
      reason: cleanReason,
      reportedByRole: params.actorRole,
    },
  });

  if (isDeliveryStaff && business?.owner) {
    await createSafeOrderNotification({
      userId: String(business.owner),
      recipientRole: 'merchant',
      title: `COD Collection Issue: #${updated.orderNumber}`,
      message: `${reporterName || 'Assigned courier'} reported a COD collection issue (${issueCode}): ${cleanReason}`,
      type: 'order',
      eventType: 'cod_collection_issue',
      orderId: String(updated._id),
      businessId: updated.business ? String(updated.business) : '',
      metadata: { orderNumber: updated.orderNumber, issueCode },
    });
  }

  if (params.markFailed === true && !isDeliveryStaff && (isAdmin || business)) {
    return await updatePaymentOutcome({
      orderId: String(updated._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
      targetStatus: 'failed',
      reason: cleanReason,
    });
  }

  return updated;
}

function buildSafeOfflinePaymentUpdate(
  order: any,
  params: {
    eventType: 'collection_confirmed' | 'issue_reported' | 'failed' | 'cancelled' | 'refunded';
    newStatus: OfflineCollectionStatus;
    outstandingAmount: number;
    collectedAmount?: number;
    entryAmount?: number;
    actorId: string;
    actorName?: string;
    actorRole: string;
    reference?: string;
    issueReported?: boolean;
    issueCode?: string;
    issueReason?: string;
    note?: string;
    timestamp: Date;
  }
) {
  const existing =
    order.offlinePayment && typeof order.offlinePayment === 'object'
      ? typeof order.offlinePayment.toObject === 'function'
        ? order.offlinePayment.toObject()
        : { ...order.offlinePayment }
      : null;
  const prevStatus: OfflineCollectionStatus =
    (existing?.collectionStatus as OfflineCollectionStatus) ||
    (order.paymentStatus === 'paid' ? 'collection_confirmed' : 'pending_collection');
  const existingHistory = Array.isArray(existing?.history)
    ? existing.history.map((h: any) => (typeof h.toObject === 'function' ? h.toObject() : { ...h }))
    : [];

  return {
    paymentMethod: order.paymentMethod as 'cod' | 'pay_at_store',
    collectionStatus: params.newStatus,
    outstandingAmount: params.outstandingAmount,
    collectedAmount:
      params.collectedAmount !== undefined
        ? params.collectedAmount
        : Number(
            existing?.collectedAmount ??
              (order.paymentStatus === 'paid' ? order.totalAmount || 0 : 0)
          ),
    collectorId: existing?.collectorId ?? order.paymentConfirmedBy ?? null,
    collectorName: existing?.collectorName ?? '',
    collectorRole: existing?.collectorRole ?? '',
    collectionReference: existing?.collectionReference ?? order.paymentReference ?? '',
    collectionNotes: existing?.collectionNotes ?? '',
    collectedAt: existing?.collectedAt ?? order.paymentConfirmedAt ?? null,
    idempotencyKey: existing?.idempotencyKey ?? null,
    issueReported:
      params.issueReported !== undefined ? params.issueReported : Boolean(existing?.issueReported),
    issueCode: params.issueCode !== undefined ? params.issueCode : String(existing?.issueCode || ''),
    issueReason:
      params.issueReason !== undefined ? params.issueReason : String(existing?.issueReason || ''),
    issueReportedBy: existing?.issueReportedBy ?? null,
    issueReportedByName: existing?.issueReportedByName ?? '',
    issueReportedByRole: existing?.issueReportedByRole ?? null,
    issueReportedAt: existing?.issueReportedAt ?? null,
    history: [
      ...existingHistory,
      {
        eventType: params.eventType,
        previousStatus: prevStatus,
        newStatus: params.newStatus,
        paymentMethod: order.paymentMethod as 'cod' | 'pay_at_store',
        amount:
          params.entryAmount !== undefined ? params.entryAmount : Number(order.totalAmount || 0),
        currency: 'INR' as const,
        actor: params.actorId,
        actorName: params.actorName || '',
        actorRole: params.actorRole,
        reference: params.reference || '',
        issueCode: params.issueCode || '',
        note: params.note || '',
        timestamp: params.timestamp,
      },
    ],
  };
}

export async function syncOfflineCollectionCancelledIfPending(params: {
  orderId: string;
  actorId: string;
  actorRole: string;
  actorName?: string;
  reason?: string;
}) {
  try {
    const order: any = await Order.findById(params.orderId);
    if (
      !order ||
      !SUPPORTED_OFFLINE_METHODS.includes(order.paymentMethod) ||
      order.paymentStatus !== 'pending'
    ) {
      return;
    }

    const prevOfflineStatus: OfflineCollectionStatus =
      (order.offlinePayment?.collectionStatus as OfflineCollectionStatus) || 'pending_collection';
    if (prevOfflineStatus === 'cancelled') return;

    const now = new Date();
    const cleanReason =
      typeof params.reason === 'string' && params.reason.trim()
        ? params.reason.trim().slice(0, 300)
        : `Order marked ${order.orderStatus}`;

    await Order.updateOne(
      { _id: order._id, paymentStatus: 'pending' },
      {
        $set: {
          offlinePayment: buildSafeOfflinePaymentUpdate(order, {
            eventType: 'cancelled',
            newStatus: 'cancelled',
            outstandingAmount: 0,
            actorId: params.actorId,
            actorName: params.actorName,
            actorRole: params.actorRole,
            note: cleanReason,
            timestamp: now,
          }),
        },
      }
    );
  } catch (err) {
    console.warn('[Offline Payment Cancel Sync Warning]:', err);
  }
}

export interface UpdatePaymentOutcomeInput {
  orderId: string;
  actorId: string;
  actorRole: string;
  targetStatus: 'failed' | 'refunded';
  reason?: unknown;
  reference?: unknown;
  refundAmount?: unknown;
  trustedSystemWebhook?: boolean;
}

/**
 * Transitions an order payment to 'failed' (from 'pending') or applies a full/partial refund (from 'paid').
 */
export async function updatePaymentOutcome(input: UpdatePaymentOutcomeInput) {
  let order: any;
  if (input.trustedSystemWebhook === true) {
    order = await Order.findById(input.orderId);
    if (!order) {
      throw new PaymentError(404, 'Order not found.');
    }
  } else {
    order = await loadOrderAndAuthorizeMerchantOrAdmin(
      input.orderId,
      input.actorId,
      input.actorRole
    );
  }

  const currentStatus = order.paymentStatus as PaymentStatus;
  const allowedNext = PAYMENT_TRANSITIONS[currentStatus] || [];
  if (!allowedNext.includes(input.targetStatus)) {
    throw new PaymentError(
      400,
      `Invalid payment status transition from "${currentStatus}" to "${input.targetStatus}".`
    );
  }

  const cleanReason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim().slice(0, 300)
      : '';
  if (cleanReason.length < 3) {
    throw new PaymentError(
      400,
      `A reason of at least 3 characters is required to mark payment as "${input.targetStatus}".`
    );
  }

  const cleanReference =
    typeof input.reference === 'string' && input.reference.trim()
      ? input.reference.trim().slice(0, 120)
      : '';

  if (input.targetStatus === 'failed') {
    if (
      input.refundAmount !== undefined &&
      input.refundAmount !== null &&
      input.refundAmount !== ''
    ) {
      throw new PaymentError(400, 'refundAmount is only applicable when targetStatus is "refunded".');
    }

    const isOfflineOrder = SUPPORTED_OFFLINE_METHODS.includes(order.paymentMethod as any);
    const failNow = new Date();
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: currentStatus },
      {
        $set: {
          paymentStatus: 'failed',
          ...(cleanReference ? { paymentReference: cleanReference } : {}),
          ...(isOfflineOrder
            ? {
                offlinePayment: buildSafeOfflinePaymentUpdate(order, {
                  eventType: 'failed',
                  newStatus: 'failed',
                  outstandingAmount: 0,
                  actorId: input.actorId,
                  actorRole: input.actorRole,
                  reference: cleanReference,
                  issueReported: true,
                  issueReason: cleanReason,
                  note: cleanReason,
                  timestamp: failNow,
                }),
              }
            : {}),
        },
        $push: {
          paymentHistory: {
            previousStatus: currentStatus,
            newStatus: 'failed',
            actor: input.actorId,
            actorRole: input.actorRole,
            method: order.paymentMethod,
            amount: order.totalAmount,
            currency: 'INR',
            reference: cleanReference,
            reason: cleanReason,
            timestamp: failNow,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      throw new PaymentError(409, 'Payment status was concurrently modified. Please refresh.');
    }

    // Safely restock unfulfilled orders once when payment fails (never restock Completed/fulfilled orders)
    if (updated.orderStatus !== 'Completed') {
      try {
        await restockOrderInventoryOnce({
          orderId: String(updated._id),
          movementType: 'payment_failure_restock',
          reason: `Payment failed: ${cleanReason}`,
          actorId: input.actorId,
          actorRole: input.actorRole,
        });
      } catch (restockErr) {
        console.error(`[Payment Failure Restock Warning] Order ${updated._id}:`, restockErr);
      }
    }

    return updated;
  }

  // Refund path (full or partial, integer paise arithmetic)
  if (!input.trustedSystemWebhook && !SUPPORTED_OFFLINE_METHODS.includes(order.paymentMethod as any)) {
    throw new PaymentError(
      403,
      'Online payment refunds cannot be forced manually via payment outcome updates. Use the Admin refund management flow with verified gateway confirmation.',
      'ONLINE_MANUAL_REFUND_FORBIDDEN'
    );
  }

  if (
    cleanReference &&
    (order.paymentHistory || []).some(
      (entry: any) =>
        entry.newStatus === 'refunded' &&
        String(entry.reference || '').trim() === cleanReference
    )
  ) {
    throw new PaymentError(
      409,
      `Duplicate refund reference "${cleanReference}". This refund has already been recorded.`
    );
  }

  const totalPaise = Math.max(0, toPaise(order.totalAmount || 0));
  const alreadyRefundedPaise = Math.max(0, toPaise(order.refundedAmount || 0));
  const remainingRefundablePaise = Math.max(0, totalPaise - alreadyRefundedPaise);
  if (remainingRefundablePaise <= 0) {
    throw new PaymentError(400, 'Order payment has already been fully refunded.');
  }

  let requestedRefundPaise = remainingRefundablePaise;
  if (
    input.refundAmount !== undefined &&
    input.refundAmount !== null &&
    input.refundAmount !== ''
  ) {
    const parsedRefund = Number(input.refundAmount);
    if (!Number.isFinite(parsedRefund) || parsedRefund <= 0) {
      throw new PaymentError(400, 'Refund amount must be a positive number.');
    }
    requestedRefundPaise = toPaise(parsedRefund);
    if (requestedRefundPaise <= 0) {
      throw new PaymentError(400, 'Refund amount must be greater than zero.');
    }
    if (requestedRefundPaise > remainingRefundablePaise) {
      throw new PaymentError(
        400,
        `Refund amount (₹${fromPaise(requestedRefundPaise).toFixed(2)}) exceeds remaining refundable balance (₹${fromPaise(remainingRefundablePaise).toFixed(2)}).`
      );
    }
  }

  const newRefundedTotalPaise = alreadyRefundedPaise + requestedRefundPaise;
  const nextPaymentStatus: PaymentStatus =
    newRefundedTotalPaise >= totalPaise ? 'refunded' : 'paid';
  const refundTrancheRupees = fromPaise(requestedRefundPaise);
  const nextRefundedTotalRupees = fromPaise(newRefundedTotalPaise);

  const refundFilter =
    alreadyRefundedPaise === 0
      ? {
          _id: order._id,
          paymentStatus: 'paid',
          $or: [
            { refundedAmount: { $exists: false } },
            { refundedAmount: null },
            { refundedAmount: 0 },
          ],
        }
      : {
          _id: order._id,
          paymentStatus: 'paid',
          refundedAmount: Number(order.refundedAmount || 0),
        };

  const isOfflineRefundOrder = SUPPORTED_OFFLINE_METHODS.includes(order.paymentMethod as any);
  const refundNow = new Date();
  const updated = await Order.findOneAndUpdate(
    refundFilter,
    {
      $set: {
        paymentStatus: nextPaymentStatus,
        refundedAmount: nextRefundedTotalRupees,
        ...(cleanReference ? { paymentReference: cleanReference } : {}),
        ...(isOfflineRefundOrder
          ? {
              offlinePayment: buildSafeOfflinePaymentUpdate(order, {
                eventType: 'refunded',
                newStatus:
                  nextPaymentStatus === 'refunded' ? 'refunded' : 'collection_confirmed',
                outstandingAmount: 0,
                entryAmount: refundTrancheRupees,
                actorId: input.actorId,
                actorRole: input.actorRole,
                reference: cleanReference,
                note:
                  nextPaymentStatus === 'paid'
                    ? `Partial refund (₹${refundTrancheRupees.toFixed(2)}): ${cleanReason}`
                    : cleanReason,
                timestamp: refundNow,
              }),
            }
          : {}),
      },
      $push: {
        paymentHistory: {
          previousStatus: currentStatus,
          newStatus: 'refunded',
          actor: input.actorId,
          actorRole: input.actorRole,
          method: order.paymentMethod,
          amount: refundTrancheRupees,
          currency: 'INR',
          reference: cleanReference,
          reason:
            nextPaymentStatus === 'paid'
              ? `Partial refund (₹${refundTrancheRupees.toFixed(2)}): ${cleanReason}`
              : cleanReason,
          timestamp: refundNow,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new PaymentError(409, 'Payment status or refunded amount was concurrently modified. Please refresh.');
  }

  await recordVerifiedRefundCommissionAdjustmentOnce({
    order: updated,
    refundTranchePaise: requestedRefundPaise,
    totalRefundedAfterPaise: newRefundedTotalPaise,
    refundReference: cleanReference,
    actorId: input.actorId,
    actorRole: input.actorRole,
    reason: cleanReason,
    isCancellation: updated.orderStatus === 'Cancelled' || updated.orderStatus === 'Rejected',
  });

  try {
    await ensureOrderRefundDocuments(updated, cleanReference || undefined, {
      actorId: input.actorId,
      actorRole: input.actorRole,
    });
  } catch (docErr) {
    console.warn('[Document Warning] Offline refund recorded, failed issuing refund docs:', docErr);
  }

  return updated;
}

/**
 * Verifies an HMAC-SHA256 webhook signature using constant-time comparison.
 */
export function verifyWebhookSignature(
  rawPayload: string,
  signatureHeader: string,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
  const sigBuf = Buffer.from(signatureHeader.trim());
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

/**
 * Initiates or safely resumes an online payment gateway session for a pending online order.
 * Validates ownership, payable order state, authoritative backend amount, and idempotency.
 */
export async function createOrResumeOnlinePaymentSession(params: {
  orderId: unknown;
  customerId: string;
  idempotencyKey?: unknown;
  retry?: boolean;
}) {
  const orderId = validateOrderId(params.orderId);
  let order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (String(order.customer) !== String(params.customerId)) {
    throw new PaymentError(
      403,
      'Forbidden. Only the customer who placed this order can initiate online payment.',
      'FORBIDDEN_ORDER_ACCESS'
    );
  }

  if (order.paymentMethod !== 'online') {
    throw new PaymentError(
      400,
      `Payment sessions are only created for online payment orders (current method: "${order.paymentMethod}").`,
      'NOT_ONLINE_PAYMENT_ORDER'
    );
  }

  order = await expireStaleGatewayAttemptsIfNeeded(order);

  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
    throw new PaymentError(
      409,
      `Order payment is already "${order.paymentStatus}". Duplicate payment blocked.`,
      'PAYMENT_ALREADY_COMPLETED'
    );
  }

  if (order.paymentStatus === 'failed') {
    throw new PaymentError(
      400,
      'Order payment has failed permanently. Please place a new order.',
      'PAYMENT_PERMANENTLY_FAILED'
    );
  }

  if (['Cancelled', 'Rejected', 'Completed'].includes(order.orderStatus)) {
    throw new PaymentError(
      409,
      `Cannot initiate payment while order is "${order.orderStatus}".`,
      'ORDER_NOT_PAYABLE'
    );
  }

  const adapter = getActivePaymentProviderAdapter();
  if (!adapter) {
    throw new PaymentError(
      503,
      getPaymentProviderConfigStatus().message,
      'GATEWAY_NOT_CONFIGURED'
    );
  }

  const amountPaise = toPaise(Number(order.totalAmount || 0));
  if (amountPaise <= 0) {
    throw new PaymentError(
      400,
      'Order payable total must be greater than ₹0.00.',
      'INVALID_ORDER_AMOUNT'
    );
  }

  const cleanIdempKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim().slice(0, 128)
      : null;

  const pg = order.paymentGateway;
  const initialAttemptCount = Number(pg?.attemptCount || 0);
  const attempts: any[] = clonePlainAttempts(pg?.attempts);
  const now = new Date();
  const maxAttempts = pg?.maxAttempts || resolveConfiguredMaxAttempts();
  const business = await Business.findById(String(order.business)).lean();
  const customerUser = await User.findById(String(order.customer)).lean();

  const buildSafeSessionResponse = (attempt: any, idempotentReplay: boolean) => ({
    idempotentReplay,
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    businessName: business?.name || order.businessName,
    customerName: order.customerName,
    customerEmail: customerUser?.email || undefined,
    customerPhone: order.phone || '',
    receiptReference: attempt.receiptReference,
    providerKey: adapter.providerKey,
    providerLabel: adapter.providerLabel,
    isMockAdapter: adapter.isMockAdapter,
    checkoutMode: adapter.isMockAdapter ? ('mock_modal' as const) : ('razorpay_checkout' as const),
    publicKeyId:
      process.env.PAYMENT_GATEWAY_KEY?.trim() ||
      (adapter.isMockAdapter ? 'pk_test_mock_localhub' : undefined),
    providerOrderId: attempt.providerOrderId,
    amount: fromPaise(amountPaise),
    amountPaise,
    currency: 'INR' as const,
    status: attempt.status,
    attemptNumber: attempt.attemptNumber,
    maxAttempts,
    expiresAt: attempt.expiresAt,
  });

  if (cleanIdempKey) {
    const matchedByKey = attempts.find((a) => a.idempotencyKey === cleanIdempKey);
    if (matchedByKey) {
      return buildSafeSessionResponse(matchedByKey, true);
    }
  }

  // Prevent double charge if an in-flight payment is authorized, processing, or requires verification
  const latestInFlight = attempts
    .slice()
    .reverse()
    .find(
      (a) =>
        ['authorized', 'processing', 'verification_required'].includes(a.status) ||
        (a.status === 'pending' && pg?.status === 'authorized')
    );

  if (latestInFlight || ['authorized', 'verification_required'].includes(String(pg?.status || ''))) {
    let providerConfirmedSafeToRetry = false;
    const probeOrderId = latestInFlight?.providerOrderId || pg?.activeProviderOrderId || pg?.providerOrderId;
    if (probeOrderId && adapter.retrieveOrderPayments) {
      try {
        const providerPays = await adapter.retrieveOrderPayments(probeOrderId);
        const captured = providerPays.find((p) => p.status === 'successful');
        if (captured) {
          await reconcileOrderPaymentStatus({
            orderId: String(order._id),
            actorId: String(params.customerId),
            actorRole: 'customer',
            providerPaymentId: captured.providerPaymentId,
          });
          throw new PaymentError(
            409,
            'Your previous payment was already confirmed by the provider. No retry is needed.',
            'PAYMENT_ALREADY_COMPLETED'
          );
        }
        const stillPendingProvider = providerPays.some((p) =>
          ['authorized', 'processing'].includes(p.status)
        );
        if (!stillPendingProvider && latestInFlight?.status === 'verification_required') {
          const failedAtProvider = providerPays.find((p) => p.status === 'failed');
          if (failedAtProvider || providerPays.length === 0) {
            providerConfirmedSafeToRetry = true;
            latestInFlight.status = failedAtProvider ? 'failed' : 'cancelled';
            latestInFlight.failureReason =
              failedAtProvider?.failureReason || 'No captured charge found at provider; cleared for retry.';
            latestInFlight.updatedAt = now;
          }
        }
      } catch (err: any) {
        if (err instanceof PaymentError && err.code === 'PAYMENT_ALREADY_COMPLETED') {
          throw err;
        }
      }
    }

    if (!providerConfirmedSafeToRetry) {
      throw new PaymentError(
        409,
        'An existing payment attempt is currently awaiting bank verification or capture. Refresh payment status before retrying to avoid duplicate charges.',
        'PAYMENT_VERIFICATION_IN_PROGRESS'
      );
    }
  }

  const latestActive = attempts
    .slice()
    .reverse()
    .find(
      (a) =>
        a.status === 'pending' &&
        a.providerKey === adapter.providerKey &&
        (!a.expiresAt || new Date(a.expiresAt).getTime() > now.getTime())
    );

  if (latestActive && params.retry !== true) {
    return buildSafeSessionResponse(latestActive, true);
  }

  if (latestActive && params.retry === true) {
    latestActive.status = 'cancelled';
    latestActive.failureReason = 'Superseded by fresh retry attempt';
    latestActive.updatedAt = now;
  }

  for (const att of attempts) {
    if (
      (att.status === 'pending' || att.status === 'processing') &&
      att.expiresAt &&
      new Date(att.expiresAt).getTime() <= now.getTime()
    ) {
      att.status = 'expired';
      att.failureReason = att.failureReason || 'Payment session timed out';
      att.updatedAt = now;
    }
  }

  if (attempts.length >= maxAttempts) {
    throw new PaymentError(
      409,
      `Maximum online payment attempts (${maxAttempts}) reached for this order. Please cancel this order or place a new one.`,
      'MAX_PAYMENT_ATTEMPTS_EXCEEDED'
    );
  }

  const nextAttemptNumber = attempts.length + 1;
  const randSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const receiptReference = `PAY-${order.orderNumber}-A${nextAttemptNumber}-${randSuffix}`;

  const created = await adapter.createPaymentOrder({
    internalOrderId: String(order._id),
    orderNumber: order.orderNumber,
    receiptReference,
    amountPaise,
    currency: 'INR',
    customerId: String(order.customer),
    customerName: order.customerName,
    customerEmail: customerUser?.email || undefined,
    customerPhone: order.phone || undefined,
    idempotencyKey: cleanIdempKey || undefined,
  });

  const newAttempt = {
    attemptNumber: nextAttemptNumber,
    receiptReference,
    idempotencyKey: cleanIdempKey,
    providerKey: created.providerKey,
    providerLabel: created.providerLabel,
    providerOrderId: created.providerOrderId,
    providerPaymentId: null,
    providerMethod: '',
    amount: fromPaise(amountPaise),
    amountPaise,
    currency: 'INR' as const,
    status: 'pending' as PaymentAttemptStatus,
    failureReason: '',
    initiatedAt: now,
    expiresAt: created.expiresAt,
    updatedAt: now,
    completedAt: null,
  };
  attempts.push(newAttempt);

  const casGatewayGuard = pg
    ? { 'paymentGateway.attemptCount': initialAttemptCount }
    : { $or: [{ paymentGateway: null }, { paymentGateway: { $exists: false } }] };

  const updated = await Order.findOneAndUpdate(
    {
      _id: String(order._id),
      paymentMethod: 'online',
      paymentStatus: 'pending',
      orderStatus: { $nin: ['Cancelled', 'Rejected', 'Completed'] },
      ...casGatewayGuard,
    },
    {
      $set: {
        paymentGateway: {
          providerKey: created.providerKey,
          providerLabel: created.providerLabel,
          isMockAdapter: created.isMockAdapter,
          status: 'pending',
          activeProviderOrderId: created.providerOrderId,
          activeReceiptReference: receiptReference,
          activeSessionExpiresAt: created.expiresAt,
          providerOrderId: created.providerOrderId,
          providerPaymentId: pg?.providerPaymentId || null,
          providerMethod: pg?.providerMethod || '',
          amount: fromPaise(amountPaise),
          amountPaise,
          currency: 'INR',
          attemptCount: attempts.length,
          maxAttempts,
          verifiedAt: pg?.verifiedAt || null,
          verifiedSource: pg?.verifiedSource || null,
          reconciliationState: 'none',
          reconciliationNote: '',
          reconciliationUpdatedAt: null,
          lastError: '',
          processedEventIds: Array.isArray(pg?.processedEventIds) ? pg.processedEventIds : [],
          attempts,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new PaymentError(
      409,
      'Order payment state changed concurrently. Please refresh and try again.',
      'CONCURRENT_SESSION_UPDATE'
    );
  }

  await recordPaymentAudit({
    actor: String(params.customerId),
    actorRole: 'customer',
    action: 'order.payment_session_created',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      providerKey: created.providerKey,
      providerOrderId: created.providerOrderId,
      receiptReference,
      attemptNumber: nextAttemptNumber,
      amountPaise,
    },
  });

  return buildSafeSessionResponse(newAttempt, false);
}

/**
 * Verifies payment gateway callback using official cryptographic signature verification
 * and server-to-server payment detail inspection (amount, currency, order binding, and state).
 */
export async function verifyOnlinePaymentResponse(params: {
  orderId: unknown;
  customerId: string;
  providerOrderId: unknown;
  providerPaymentId: unknown;
  signature: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  const providerOrderId =
    typeof params.providerOrderId === 'string' ? params.providerOrderId.trim() : '';
  const providerPaymentId =
    typeof params.providerPaymentId === 'string' ? params.providerPaymentId.trim() : '';
  const signature = typeof params.signature === 'string' ? params.signature.trim() : '';

  if (!providerOrderId || !providerPaymentId || !signature) {
    throw new PaymentError(
      400,
      'providerOrderId, providerPaymentId, and signature are required to verify payment.',
      'MISSING_VERIFICATION_FIELDS'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (String(order.customer) !== String(params.customerId)) {
    throw new PaymentError(
      403,
      'Forbidden. You can only verify payments for your own orders.',
      'FORBIDDEN_ORDER_ACCESS'
    );
  }

  if (order.paymentMethod !== 'online') {
    throw new PaymentError(400, 'Order does not use online payment.', 'NOT_ONLINE_PAYMENT_ORDER');
  }

  const pg = order.paymentGateway;
  const attempts: any[] = clonePlainAttempts(pg?.attempts);
  const matchedAttempt = attempts.find((a) => a.providerOrderId === providerOrderId);
  if (!pg || (!matchedAttempt && pg.activeProviderOrderId !== providerOrderId)) {
    throw new PaymentError(
      400,
      'Payment session reference does not belong to this order.',
      'PAYMENT_ORDER_MISMATCH'
    );
  }

  const adapter = getActivePaymentProviderAdapter();
  if (!adapter) {
    throw new PaymentError(
      503,
      getPaymentProviderConfigStatus().message,
      'GATEWAY_NOT_CONFIGURED'
    );
  }

  const sigValid = adapter.verifyPaymentSignature({
    providerOrderId,
    providerPaymentId,
    signature,
  });

  if (!sigValid) {
    await recordPaymentAudit({
      actor: String(params.customerId),
      actorRole: 'customer',
      action: 'order.payment_verification_invalid_signature',
      targetId: String(order._id),
      details: { orderNumber: order.orderNumber, providerOrderId, providerPaymentId },
    });
    throw new PaymentError(
      401,
      'Payment signature verification failed. Order remains unpaid.',
      'INVALID_PAYMENT_SIGNATURE'
    );
  }

  if (order.paymentStatus === 'paid') {
    if (pg.providerPaymentId === providerPaymentId) {
      return { idempotentReplay: true, verified: true, processing: false, order };
    }
    throw new PaymentError(
      409,
      'This order is already paid with a different transaction ID.',
      'ORDER_ALREADY_PAID'
    );
  }

  if (order.paymentStatus === 'refunded') {
    throw new PaymentError(409, 'Order payment has already been refunded.', 'PAYMENT_ALREADY_REFUNDED');
  }

  if (['Cancelled', 'Rejected'].includes(order.orderStatus)) {
    const expectedCheckPaise = toPaise(Number(order.totalAmount || 0));
    try {
      const lateDetails = await adapter.retrievePaymentDetails({
        providerPaymentId,
        expectedProviderOrderId: providerOrderId,
        expectedAmountPaise: expectedCheckPaise,
        expectedCurrency: 'INR',
      });
      if (lateDetails.status === 'successful') {
        await flagLateCaptureOnIneligibleOrder({
          order,
          providerOrderId,
          providerPaymentId,
          method: lateDetails.method,
          source: 'checkout_verify',
          reason: `Payment was confirmed by gateway after order was marked ${order.orderStatus.toLowerCase()}; refund reconciliation required.`,
        });
      }
    } catch {
      // Non-blocking reconciliation probe
    }
    throw new PaymentError(
      409,
      `Order is "${order.orderStatus}" and cannot be confirmed as paid via checkout callback. If you were charged, refund reconciliation has been flagged.`,
      'ORDER_NOT_PAYABLE'
    );
  }

  const expectedPaise = toPaise(Number(order.totalAmount || 0));
  const details = await adapter.retrievePaymentDetails({
    providerPaymentId,
    expectedProviderOrderId: providerOrderId,
    expectedAmountPaise: expectedPaise,
    expectedCurrency: 'INR',
  });

  if (details.providerOrderId && details.providerOrderId !== providerOrderId) {
    throw new PaymentError(
      400,
      'Gateway payment does not match the payment session issued for this order.',
      'PROVIDER_ORDER_MISMATCH'
    );
  }

  if (String(details.currency || '').toUpperCase() !== 'INR') {
    throw new PaymentError(
      400,
      `Currency mismatch: expected INR, received "${details.currency}".`,
      'CURRENCY_MISMATCH'
    );
  }

  if (Number(details.amountPaise) !== expectedPaise) {
    throw new PaymentError(
      400,
      `Payment amount mismatch: expected ₹${fromPaise(expectedPaise).toFixed(2)}, gateway reported ₹${fromPaise(details.amountPaise).toFixed(2)}.`,
      'AMOUNT_MISMATCH'
    );
  }

  const now = new Date();
  if (details.status === 'processing' || details.status === 'authorized') {
    const targetGwStatus = details.status;
    for (const att of attempts) {
      if (att.providerOrderId === providerOrderId) {
        att.status = targetGwStatus;
        att.providerPaymentId = providerPaymentId;
        att.providerMethod = details.method || '';
        att.updatedAt = now;
      }
    }
    const processingOrder = await Order.findOneAndUpdate(
      { _id: String(order._id), paymentStatus: 'pending' },
      {
        $set: {
          'paymentGateway.status': targetGwStatus,
          'paymentGateway.providerPaymentId': providerPaymentId,
          'paymentGateway.providerMethod': details.method || '',
          'paymentGateway.attempts': attempts,
        },
      },
      { returnDocument: 'after' }
    );
    return {
      idempotentReplay: false,
      verified: false,
      processing: true,
      authorized: targetGwStatus === 'authorized',
      order: processingOrder || order,
    };
  }

  if (details.status !== 'successful') {
    const failMsg = formatCustomerFriendlyPaymentError(
      details.failureReason,
      `Payment status from provider is "${details.status}".`
    );
    await recordOnlinePaymentAttemptOutcome({
      orderId: String(order._id),
      customerId: String(params.customerId),
      providerOrderId,
      providerPaymentId,
      status: details.status === 'cancelled' || details.status === 'expired' ? details.status : 'failed',
      reason: failMsg,
    });
    throw new PaymentError(402, failMsg, 'PAYMENT_NOT_CAPTURED');
  }

  for (const att of attempts) {
    if (att.providerOrderId === providerOrderId) {
      att.status = 'successful';
      att.providerPaymentId = providerPaymentId;
      att.providerMethod = details.method || '';
      att.failureReason = '';
      att.updatedAt = now;
      att.completedAt = now;
    }
  }

  const business = await Business.findById(String(order.business)).lean();
  const backfillSnapshot = !order.financialSnapshot
    ? buildOrderFinancialSnapshot({
        subtotal: Number(order.subtotal || 0),
        discount: Number(order.discount || 0),
        taxAmount: Number(order.taxAmount || 0),
        deliveryFee: Number(order.deliveryFee || 0),
        totalAmount: Number(order.totalAmount || 0),
        commissionRule: await resolveCommissionAndPayoutConfig(business),
      })
    : null;

  const updated = await Order.findOneAndUpdate(
    { _id: String(order._id), paymentStatus: 'pending' },
    {
      $set: {
        paymentStatus: 'paid',
        capturedAmount: Number(order.totalAmount || 0),
        paymentReference: providerPaymentId,
        paymentConfirmedBy: 'payment_gateway',
        paymentConfirmedAt: now,
        ...(backfillSnapshot ? { financialSnapshot: backfillSnapshot } : {}),
        'paymentGateway.status': 'successful',
        'paymentGateway.activeProviderOrderId': null,
        'paymentGateway.activeSessionExpiresAt': null,
        'paymentGateway.providerOrderId': providerOrderId,
        'paymentGateway.providerPaymentId': providerPaymentId,
        'paymentGateway.providerMethod': details.method || '',
        'paymentGateway.verifiedAt': now,
        'paymentGateway.verifiedSource': 'checkout_verify',
        'paymentGateway.lastError': '',
        'paymentGateway.attempts': attempts,
      },
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: 'paid',
          actor: String(params.customerId),
          actorRole: 'customer',
          method: order.paymentMethod,
          amount: Number(order.totalAmount || 0),
          currency: 'INR',
          reference: providerPaymentId,
          reason: `Verified via ${adapter.providerLabel}${details.method ? ` (${details.method})` : ''}`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    const fresh = await Order.findById(String(order._id));
    if (fresh?.paymentStatus === 'paid' && fresh.paymentGateway?.providerPaymentId === providerPaymentId) {
      await recordVerifiedOrderCommissionOnce(fresh, {
        actorId: String(params.customerId),
        actorRole: 'customer',
      });
      try {
        const { processOrderLoyaltyAndReferralOnStateChange } = await import('./referral.service.js');
        await processOrderLoyaltyAndReferralOnStateChange({
          order: fresh,
          actorId: String(params.customerId),
          actorRole: 'customer',
        });
      } catch (loyaltyErr) {
        console.warn('[Loyalty Hook Warning]:', loyaltyErr);
      }
      return { idempotentReplay: true, verified: true, processing: false, order: fresh };
    }
    throw new PaymentError(409, 'Payment state changed concurrently. Please refresh.', 'CONCURRENT_VERIFY');
  }

  await recordVerifiedOrderCommissionOnce(updated, {
    actorId: String(params.customerId),
    actorRole: 'customer',
  });

  try {
    const { processOrderLoyaltyAndReferralOnStateChange } = await import('./referral.service.js');
    await processOrderLoyaltyAndReferralOnStateChange({
      order: updated,
      actorId: String(params.customerId),
      actorRole: 'customer',
    });
  } catch (loyaltyErr) {
    console.warn('[Loyalty Hook Warning]:', loyaltyErr);
  }

  try {
    await Promise.all([
      ensureOrderInvoiceDocument(updated, {
        actorId: String(params.customerId),
        actorRole: 'customer',
      }),
      ensureOrderPaymentReceiptDocument(updated, {
        actorId: String(params.customerId),
        actorRole: 'customer',
      }),
    ]);
  } catch (docErr) {
    console.warn('[Document Warning] Online payment verified, failed issuing receipt/invoice:', docErr);
  }

  await recordPaymentAudit({
    actor: String(params.customerId),
    actorRole: 'customer',
    action: 'order.online_payment_verified',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      providerKey: adapter.providerKey,
      providerOrderId,
      providerPaymentId,
      method: details.method || '',
      amount: updated.totalAmount,
    },
  });

  await sendPaymentNotifications({
    order: updated,
    business,
    customerTitle: `Payment Confirmed: Order #${updated.orderNumber}`,
    customerMessage: `Online payment of ₹${Number(updated.totalAmount || 0).toFixed(2)} for #${updated.orderNumber} was verified (Ref: ${providerPaymentId}).`,
    merchantTitle: `Online Payment Received: Order #${updated.orderNumber}`,
    merchantMessage: `Verified online payment of ₹${Number(updated.totalAmount || 0).toFixed(2)} received for order #${updated.orderNumber}.`,
  });

  return { idempotentReplay: false, verified: true, processing: false, order: updated };
}

/**
 * Records non-successful or interrupted checkout outcomes (failed, cancelled, expired, interrupted)
 * cleanly without ever granting 'paid' status or overwriting an already-successful payment.
 */
export async function recordOnlinePaymentAttemptOutcome(params: {
  orderId: unknown;
  customerId: string;
  providerOrderId?: unknown;
  providerPaymentId?: unknown;
  status: 'failed' | 'cancelled' | 'expired' | 'abandoned' | 'interrupted';
  reason?: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  const rawStatus = typeof params.status === 'string' ? params.status.trim().toLowerCase() : '';
  if (!['failed', 'cancelled', 'expired', 'abandoned', 'interrupted'].includes(rawStatus)) {
    throw new PaymentError(
      400,
      'Outcome endpoint only accepts "failed", "cancelled", "abandoned", "interrupted", or "expired".',
      'INVALID_ATTEMPT_OUTCOME'
    );
  }
  const normalizedAttemptStatus: 'failed' | 'cancelled' | 'expired' | 'verification_required' =
    rawStatus === 'abandoned'
      ? 'cancelled'
      : rawStatus === 'interrupted'
        ? 'verification_required'
        : (rawStatus as 'failed' | 'cancelled' | 'expired');

  const order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (String(order.customer) !== String(params.customerId)) {
    throw new PaymentError(403, 'Forbidden. You do not own this order.', 'FORBIDDEN_ORDER_ACCESS');
  }

  if (order.paymentMethod !== 'online') {
    throw new PaymentError(400, 'Order does not use online payment.', 'NOT_ONLINE_PAYMENT_ORDER');
  }

  if (order.paymentStatus === 'paid' || order.paymentGateway?.status === 'successful') {
    return { ignoredAlreadyPaid: true, order };
  }

  const pg = order.paymentGateway;
  if (!pg) {
    throw new PaymentError(400, 'No payment session initiated for this order.', 'NO_PAYMENT_SESSION');
  }

  const targetProviderOrderId =
    typeof params.providerOrderId === 'string' && params.providerOrderId.trim()
      ? params.providerOrderId.trim()
      : pg.activeProviderOrderId || pg.providerOrderId;

  const cleanReason = formatCustomerFriendlyPaymentError(
    params.reason,
    rawStatus === 'interrupted'
      ? 'A network or browser interruption occurred before confirmation could finish. Please refresh payment status.'
      : rawStatus === 'abandoned'
        ? 'Checkout was dismissed before completing payment. You can safely retry.'
        : normalizedAttemptStatus === 'cancelled'
          ? 'Payment checkout was cancelled before completion.'
          : normalizedAttemptStatus === 'expired'
            ? 'Payment session timed out before confirmation.'
            : 'Online payment attempt was declined.'
  );
  const now = new Date();
  const attempts: any[] = clonePlainAttempts(pg.attempts);

  for (const att of attempts) {
    if (
      att.providerOrderId === targetProviderOrderId &&
      att.status !== 'successful' &&
      !(rawStatus === 'interrupted' && att.status === 'authorized')
    ) {
      att.status = normalizedAttemptStatus;
      if (typeof params.providerPaymentId === 'string' && params.providerPaymentId.trim()) {
        att.providerPaymentId = params.providerPaymentId.trim();
      }
      att.failureReason = cleanReason;
      att.updatedAt = now;
    }
  }

  const maxAttempts = pg.maxAttempts || resolveConfiguredMaxAttempts();
  const attemptsExhausted =
    (normalizedAttemptStatus === 'failed' || normalizedAttemptStatus === 'expired') &&
    attempts.length >= maxAttempts;
  const keepActiveForVerify = normalizedAttemptStatus === 'verification_required';

  const updated = await Order.findOneAndUpdate(
    { _id: String(order._id), paymentStatus: 'pending' },
    {
      $set: {
        ...(attemptsExhausted ? { paymentStatus: 'failed' } : {}),
        'paymentGateway.status': normalizedAttemptStatus,
        ...(keepActiveForVerify
          ? {
              'paymentGateway.reconciliationState': 'verification_required',
              'paymentGateway.reconciliationNote': cleanReason,
              'paymentGateway.reconciliationUpdatedAt': now,
            }
          : {
              'paymentGateway.activeProviderOrderId': null,
              'paymentGateway.activeSessionExpiresAt': null,
            }),
        'paymentGateway.lastError': cleanReason,
        'paymentGateway.attempts': attempts,
      },
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: attemptsExhausted ? 'failed' : 'pending',
          actor: String(params.customerId),
          actorRole: 'customer',
          method: order.paymentMethod,
          amount: Number(order.totalAmount || 0),
          currency: 'INR',
          reference:
            typeof params.providerPaymentId === 'string' ? params.providerPaymentId.trim() : '',
          reason: `${cleanReason}${attemptsExhausted ? ' (max attempts reached)' : ''}`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (attemptsExhausted && updated && updated.orderStatus !== 'Completed') {
    try {
      await restockOrderInventoryOnce({
        orderId: String(updated._id),
        movementType: 'payment_failure_restock',
        reason: cleanReason,
        actorId: String(params.customerId),
        actorRole: 'customer',
      });
    } catch (restockErr) {
      console.error(`[Payment Exhausted Restock Warning] Order ${updated._id}:`, restockErr);
    }
  }

  const business = await Business.findById(String(order.business)).lean();
  if (normalizedAttemptStatus === 'verification_required') {
    await sendPaymentNotifications({
      order: updated || order,
      business,
      customerTitle: `Payment Verification Required: Order #${order.orderNumber}`,
      customerMessage: `Payment confirmation for order #${order.orderNumber} could not complete due to an interruption. Refresh payment status on your order page before retrying.`,
    });
  } else if (attemptsExhausted) {
    await sendPaymentNotifications({
      order: updated || order,
      business,
      customerTitle: `Payment Failed: Order #${order.orderNumber}`,
      customerMessage: `Payment for order #${order.orderNumber} could not be completed after ${attempts.length} attempt(s). Reserved items have been released.`,
    });
    await notifySuperAdminsPlatformOrderAlert({
      orderId: String(order._id),
      businessId: String(order.business || ''),
      orderNumber: String(order.orderNumber),
      title: `Platform Alert: Payment Failed for Order #${order.orderNumber}`,
      message: `Online payment for order #${order.orderNumber} failed permanently after ${attempts.length} attempt(s).`,
      eventSubKey: `payment_failed_exhausted_${attempts.length}`,
      metadata: { paymentStatus: 'failed' },
    });
  } else if (normalizedAttemptStatus === 'failed' || normalizedAttemptStatus === 'expired') {
    await sendPaymentNotifications({
      order: updated || order,
      business,
      customerTitle: `Payment ${normalizedAttemptStatus === 'expired' ? 'Expired' : 'Attempt Failed'}: Order #${order.orderNumber}`,
      customerMessage: `${cleanReason} You can retry online payment safely from Order #${order.orderNumber}.`,
    });
  }

  return { ignoredAlreadyPaid: false, order: updated || order };
}

/**
 * Sandbox-only test checkout simulator. Strictly blocked unless PAYMENT_GATEWAY_MODE="mock".
 */
export async function simulateMockOnlinePayment(params: {
  orderId: unknown;
  customerId: string;
  providerOrderId: unknown;
  outcome: 'successful' | 'failed' | 'cancelled' | 'expired';
  method?: string;
  reason?: string;
}) {
  const adapter = getActivePaymentProviderAdapter();
  if (!adapter || !adapter.isMockAdapter || String(process.env.PAYMENT_GATEWAY_MODE).toLowerCase() !== 'mock') {
    throw new PaymentError(
      403,
      'Sandbox payment simulation is strictly disabled outside mock test mode.',
      'MOCK_MODE_ONLY'
    );
  }

  const orderId = validateOrderId(params.orderId);
  const order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }
  if (String(order.customer) !== String(params.customerId)) {
    throw new PaymentError(403, 'Forbidden. You do not own this order.', 'FORBIDDEN_ORDER_ACCESS');
  }
  if (order.paymentMethod !== 'online') {
    throw new PaymentError(400, 'Order does not use online payment.', 'NOT_ONLINE_PAYMENT_ORDER');
  }

  const providerOrderId =
    typeof params.providerOrderId === 'string' && params.providerOrderId.trim()
      ? params.providerOrderId.trim()
      : order.paymentGateway?.activeProviderOrderId || '';
  if (!providerOrderId) {
    throw new PaymentError(400, 'No active payment session found to simulate.', 'NO_ACTIVE_SESSION');
  }

  const mockAdapter = adapter as MockPaymentProviderAdapter;
  const amountPaise = toPaise(Number(order.totalAmount || 0));

  if (params.outcome === 'successful') {
    const sim = mockAdapter.registerSimulatedPaymentOutcome({
      providerOrderId,
      amountPaise,
      currency: 'INR',
      status: 'successful',
      method: params.method || 'upi',
    });
    return await verifyOnlinePaymentResponse({
      orderId: String(order._id),
      customerId: String(params.customerId),
      providerOrderId,
      providerPaymentId: sim.providerPaymentId,
      signature: sim.signature,
    });
  }

  const sim = mockAdapter.registerSimulatedPaymentOutcome({
    providerOrderId,
    amountPaise,
    currency: 'INR',
    status: params.outcome,
    method: params.method || 'upi',
    failureReason: params.reason,
  });

  const outcomeRes = await recordOnlinePaymentAttemptOutcome({
    orderId: String(order._id),
    customerId: String(params.customerId),
    providerOrderId,
    providerPaymentId: sim.providerPaymentId,
    status: params.outcome,
    reason: params.reason,
  });

  return {
    idempotentReplay: false,
    verified: false,
    processing: false,
    order: outcomeRes.order,
  };
}

export function isRefundCompletedStatus(status?: string | null): boolean {
  return status === 'Successful' || status === 'Processed';
}

export function isRefundActiveStatus(status?: string | null): boolean {
  return ['Requested', 'Under Review', 'Approved', 'Processing', 'Pending'].includes(
    String(status || '')
  );
}

export function toPlainSubdoc<T = any>(entry: any): T {
  return entry && typeof entry.toObject === 'function' ? entry.toObject() : { ...entry };
}

export function getNormalizedRefundListForOrder(order: any): IRefundRequest[] {
  if (!order) return [];
  if (Array.isArray(order.refunds) && order.refunds.length > 0) {
    return order.refunds.map((entry: any, idx: number) => {
      const plain = toPlainSubdoc<IRefundRequest>(entry);
      if (!plain.refundId) {
        plain.refundId = `rfndreq_${String(order._id)}_${idx + 1}`;
      }
      if (!plain.refundReference) {
        plain.refundReference = `RFND-${order.orderNumber}-${String(idx + 1).padStart(2, '0')}`;
      }
      if (!plain.orderReference) {
        plain.orderReference = order.orderNumber || String(order._id);
      }
      if (plain.paymentReference === undefined || plain.paymentReference === null) {
        plain.paymentReference =
          order.paymentGateway?.providerPaymentId || order.paymentReference || null;
      }
      plain.history = Array.isArray(plain.history)
        ? plain.history.map((h: any) => toPlainSubdoc(h))
        : [];
      plain.processedWebhookEventIds = Array.isArray(plain.processedWebhookEventIds)
        ? [...plain.processedWebhookEventIds]
        : [];
      return plain;
    });
  }

  if (order.refundRequest && typeof order.refundRequest === 'object' && order.refundRequest.status) {
    const legacy = toPlainSubdoc<IRefundRequest>(order.refundRequest);
    if (!legacy.refundId) {
      legacy.refundId = `rfndreq_legacy_${String(order._id)}`;
    }
    if (!legacy.refundReference) {
      legacy.refundReference = `RFND-${order.orderNumber}-01`;
    }
    if (!legacy.orderReference) {
      legacy.orderReference = order.orderNumber || String(order._id);
    }
    if (legacy.paymentReference === undefined || legacy.paymentReference === null) {
      legacy.paymentReference =
        order.paymentGateway?.providerPaymentId || order.paymentReference || null;
    }
    legacy.history = Array.isArray(legacy.history)
      ? legacy.history.map((h: any) => toPlainSubdoc(h))
      : [];
    legacy.processedWebhookEventIds = Array.isArray(legacy.processedWebhookEventIds)
      ? [...legacy.processedWebhookEventIds]
      : [];
    return [legacy];
  }

  return [];
}

export function selectPrimaryRefundSummary(refunds: IRefundRequest[]): IRefundRequest | null {
  if (!Array.isArray(refunds) || refunds.length === 0) return null;
  const active = refunds.filter((r) => isRefundActiveStatus(r.status));
  if (active.length > 0) {
    return toPlainSubdoc(active[active.length - 1]);
  }
  return toPlainSubdoc(refunds[refunds.length - 1]);
}

export function resolveCapturedPaiseForOrder(order: any): number {
  if (!order) return 0;
  const explicitCaptured = Number(order.capturedAmount || 0);
  if (explicitCaptured > 0) {
    return Math.max(0, toPaise(explicitCaptured));
  }
  if (order.paymentMethod === 'online' && Number(order.paymentGateway?.amountPaise || 0) > 0) {
    return Math.max(0, Math.round(Number(order.paymentGateway.amountPaise)));
  }
  return Math.max(0, toPaise(order.totalAmount || 0));
}

export function computeRefundBalanceSummary(order: any) {
  const capturedPaise = resolveCapturedPaiseForOrder(order);
  const refundedPaise = Math.max(0, toPaise(order.refundedAmount || 0));
  const refundsList = getNormalizedRefundListForOrder(order);
  const inFlightReservedPaise = refundsList.reduce((acc, r) => {
    if (isRefundActiveStatus(r.status)) {
      return acc + Math.max(0, toPaise(r.approvedAmount ?? r.requestedAmount ?? 0));
    }
    return acc;
  }, 0);
  const remainingRefundablePaise = Math.max(0, capturedPaise - refundedPaise);
  const availableToRequestPaise = Math.max(
    0,
    capturedPaise - refundedPaise - inFlightReservedPaise
  );

  return {
    capturedPaise,
    refundedPaise,
    inFlightReservedPaise,
    remainingRefundablePaise,
    availableToRequestPaise,
    capturedAmount: fromPaise(capturedPaise),
    refundedAmount: fromPaise(refundedPaise),
    inFlightReservedAmount: fromPaise(inFlightReservedPaise),
    remainingRefundableAmount: fromPaise(remainingRefundablePaise),
    availableToRequestAmount: fromPaise(availableToRequestPaise),
  };
}

export async function sendRefundLifecycleNotifications(params: {
  order: any;
  customerTitle?: string;
  customerMessage?: string;
  notifyAdmins?: boolean;
  adminTitle?: string;
  adminMessage?: string;
  notifyMerchant?: boolean;
  merchantTitle?: string;
  merchantMessage?: string;
}) {
  const { order } = params;
  if (!order) return;
  const orderId = String(order._id);
  const businessId = order.business ? String(order.business) : '';
  const ops: Promise<any>[] = [];

  const orderNumber = String(order.orderNumber || orderId);
  const businessName = String(order.businessName || 'LocalHub Store');
  const amount = Number(order.totalAmount || 0);
  const paymentStatusLabel = String(order.paymentStatus || 'paid');

  if (params.customerTitle && params.customerMessage && order.customer) {
    ops.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(order.customer),
          recipientRole: 'customer',
          title: params.customerTitle!,
          message: params.customerMessage!,
          type: 'order',
          eventType: 'refund_updated',
          orderId,
          businessId,
          metadata: { orderNumber: order.orderNumber, paymentStatus: order.paymentStatus },
        });

        await dispatchTransactionalEmail({
          eventType: 'refund_updated',
          recipientRole: 'customer',
          recipientUserId: String(order.customer),
          recipientNameFallback: order.customerName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildPaymentStatusEmailContent({
              brand,
              recipientName,
              recipientRole: 'customer',
              orderId,
              orderNumber,
              businessName,
              paymentStatusLabel,
              subject: `[${brand.platformName}] ${params.customerTitle!}`,
              headline: params.customerTitle!,
              summaryText: params.customerMessage!,
              amount,
            }),
        });

        await dispatchPaymentMessaging({
          order: {
            _id: order._id,
            orderNumber: order.orderNumber,
            business: order.business,
            totalAmount: order.totalAmount,
            paymentStatus: order.paymentStatus,
            customerName: order.customerName,
            customer: order.customer,
          },
          businessName,
          customerLabel: params.customerTitle!,
          isTerminalEvent: true,
        });
      })()
    );
  }

  if (params.notifyMerchant && params.merchantTitle && params.merchantMessage && order.business) {
    ops.push(
      (async () => {
        const business = await Business.findById(String(order.business)).select('owner name').lean();
        if (business?.owner) {
          await createSafeOrderNotification({
            userId: String(business.owner),
            recipientRole: 'merchant',
            title: params.merchantTitle!,
            message: params.merchantMessage!,
            type: 'order',
            eventType: 'refund_updated',
            orderId,
            businessId,
            metadata: { orderNumber: order.orderNumber, paymentStatus: order.paymentStatus },
          });

          await dispatchTransactionalEmail({
            eventType: 'merchant_refund_updated',
            recipientRole: 'merchant',
            recipientUserId: String(business.owner),
            recipientNameFallback: business.name || businessName,
            orderId,
            buildContent: ({ recipientName, brand }) =>
              buildPaymentStatusEmailContent({
                brand,
                recipientName,
                recipientRole: 'merchant',
                orderId,
                orderNumber,
                businessName: business.name || businessName,
                paymentStatusLabel,
                subject: `[${brand.platformName}] ${params.merchantTitle!}`,
                headline: params.merchantTitle!,
                summaryText: params.merchantMessage!,
                amount,
              }),
          });

          await dispatchPaymentMessaging({
            order: {
              _id: order._id,
              orderNumber: order.orderNumber,
              business: order.business,
              totalAmount: order.totalAmount,
              paymentStatus: order.paymentStatus,
              customerName: order.customerName,
              customer: null,
            },
            businessOwnerId: String(business.owner),
            businessName: business.name || businessName,
            customerLabel: params.merchantTitle!,
            merchantLabel: params.merchantTitle!,
            isTerminalEvent: true,
          });
        }
      })()
    );
  }

  if (params.notifyAdmins && params.adminTitle && params.adminMessage) {
    ops.push(
      (async () => {
        const admins = await User.find({
          role: { $in: ['admin', 'superadmin'] },
          status: { $ne: 'suspended' },
        })
          .select('_id role')
          .limit(20)
          .lean();
        for (const admin of admins) {
          await createSafeOrderNotification({
            userId: String(admin._id),
            recipientRole: admin.role === 'superadmin' ? 'superadmin' : 'admin',
            title: params.adminTitle!,
            message: params.adminMessage!,
            type: 'order',
            eventType: 'refund_updated',
            orderId,
            businessId,
            metadata: { orderNumber: order.orderNumber, paymentStatus: order.paymentStatus },
          });

          if (admin.role === 'superadmin') {
            await dispatchTransactionalEmail({
              eventType: 'platform_refund_alert',
              recipientRole: 'superadmin',
              recipientUserId: String(admin._id),
              orderId,
              settingToggleKey: 'disputeAlertEmailsEnabled',
              buildContent: ({ recipientName, brand }) =>
                buildSuperAdminPlatformEmailAlertContent({
                  brand,
                  adminName: recipientName,
                  orderId,
                  orderNumber,
                  businessName,
                  subject: `[${brand.platformName}] ${params.adminTitle!}`,
                  headline: params.adminTitle!,
                  summaryText: params.adminMessage!,
                  statusLabel: paymentStatusLabel,
                  totalAmount: amount,
                }),
            });
          }
        }
      })()
    );
  }

  await Promise.allSettled(ops);
}

/**
 * Initiates a refund through the active payment provider adapter.
 * Restricted strictly to platform administrators; enforces captured payment & remaining balance checks.
 */
export async function initiateProviderRefundForOrder(params: {
  orderId: string;
  actorId: string;
  actorRole: string;
  refundAmount?: number;
  reason?: string;
  receiptReference?: string;
  idempotencyKey?: string;
}) {
  if (!isAdminRole(params.actorRole)) {
    throw new PaymentError(
      403,
      'Forbidden. Only authorized platform administrators can initiate gateway refunds.',
      'FORBIDDEN_ADMIN_ONLY_REFUND'
    );
  }

  const order = await loadOrderAndAuthorizeMerchantOrAdmin(
    params.orderId,
    params.actorId,
    params.actorRole
  );
  const adapter = getActivePaymentProviderAdapter();
  if (!adapter) {
    throw new PaymentError(
      503,
      getPaymentProviderConfigStatus().message,
      'GATEWAY_NOT_CONFIGURED'
    );
  }

  if (order.paymentStatus !== 'paid') {
    throw new PaymentError(
      400,
      `Refunds can only be initiated for verified captured payments (current status: "${order.paymentStatus}").`,
      'PAYMENT_NOT_CAPTURED'
    );
  }

  if (
    order.paymentMethod === 'online' &&
    order.paymentGateway?.status &&
    order.paymentGateway.status !== 'successful'
  ) {
    throw new PaymentError(
      400,
      `Gateway payment must be captured ("successful") before refunding (current gateway state: "${order.paymentGateway.status}").`,
      'PAYMENT_NOT_CAPTURED'
    );
  }

  const providerPaymentId = order.paymentGateway?.providerPaymentId || order.paymentReference;
  if (!providerPaymentId) {
    throw new PaymentError(
      400,
      'Order does not have a verified online provider payment ID to refund.',
      'MISSING_PROVIDER_PAYMENT_ID'
    );
  }

  const balance = computeRefundBalanceSummary(order);
  const amountRupees =
    typeof params.refundAmount === 'number' && params.refundAmount > 0
      ? params.refundAmount
      : Number(order.refundRequest?.requestedAmount || balance.remainingRefundableAmount || 0);
  const amountPaise = toPaise(amountRupees);
  if (amountPaise <= 0 || amountPaise > balance.remainingRefundablePaise) {
    throw new PaymentError(
      400,
      `Requested refund amount (₹${fromPaise(amountPaise).toFixed(2)}) exceeds remaining refundable balance (₹${balance.remainingRefundableAmount.toFixed(2)}).`,
      'REFUND_EXCEEDS_PAID_AMOUNT'
    );
  }

  const receiptRef =
    (typeof params.receiptReference === 'string' && params.receiptReference.trim()) ||
    `RFND-${order.orderNumber}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  return await adapter.initiateRefund({
    providerPaymentId: String(providerPaymentId),
    amountPaise,
    currency: 'INR',
    receiptReference: receiptRef,
    reason: params.reason,
    idempotencyKey: params.idempotencyKey || receiptRef,
  });
}

/**
 * Authorized payment and refund status lookup (customer, owning merchant, or admin).
 */
export async function getOrderPaymentStatusDetails(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const orderId = validateOrderId(params.orderId);
  let order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const isOwnerCustomer = String(order.customer) === String(params.actorId);
  let viewer: 'customer' | 'merchant' | 'admin' = 'customer';

  if (isAdmin) {
    viewer = 'admin';
  } else if (isOwnerCustomer) {
    viewer = 'customer';
  } else {
    const business = await Business.findById(String(order.business)).lean();
    if (business && String(business.owner) === String(params.actorId)) {
      viewer = 'merchant';
    } else {
      throw new PaymentError(403, 'Forbidden. Access denied.', 'FORBIDDEN_ORDER_ACCESS');
    }
  }

  order = await expireStaleGatewayAttemptsIfNeeded(order);
  const balance = computeRefundBalanceSummary(order);
  const refundsList = getNormalizedRefundListForOrder(order)
    .map((entry) => serializeRefundForCaller(entry, viewer))
    .filter(Boolean);
  const summaryRefund = order.refundRequest
    ? serializeRefundForCaller(order.refundRequest, viewer)
    : refundsList.length > 0
      ? refundsList[refundsList.length - 1]
      : null;

  return {
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    paymentReference: order.paymentReference || null,
    paymentConfirmedAt: order.paymentConfirmedAt || null,
    totalAmount: Number(order.totalAmount || 0),
    capturedAmount: balance.capturedAmount,
    refundedAmount: balance.refundedAmount,
    inFlightReservedRefundAmount: balance.inFlightReservedAmount,
    remainingRefundableAmount: balance.remainingRefundableAmount,
    availableToRequestRefundAmount: balance.availableToRequestAmount,
    currency: 'INR',
    paymentGateway: order.paymentGateway
      ? serializePaymentGatewayForCaller(order.paymentGateway, viewer)
      : null,
    refundRequest: summaryRefund,
    refunds: refundsList,
  };
}

function locateMatchingRefundIndex(
  refunds: IRefundRequest[],
  opts: {
    refundId?: string;
    providerRefundRef?: string;
    receiptReference?: string;
    amountPaise?: number | null;
  }
): number {
  if (!Array.isArray(refunds) || refunds.length === 0) return -1;
  if (opts.refundId) {
    const idx = refunds.findIndex((r) => r.refundId === opts.refundId);
    if (idx !== -1) return idx;
  }
  if (opts.providerRefundRef) {
    const idx = refunds.findIndex(
      (r) =>
        r.providerRefundReference &&
        String(r.providerRefundReference) === String(opts.providerRefundRef)
    );
    if (idx !== -1) return idx;
  }
  if (opts.receiptReference) {
    const idx = refunds.findIndex(
      (r) => r.refundReference && String(r.refundReference) === String(opts.receiptReference)
    );
    if (idx !== -1) return idx;
  }
  if (typeof opts.amountPaise === 'number' && opts.amountPaise > 0) {
    const activeExact = refunds.findIndex(
      (r) =>
        ['Processing', 'Pending', 'Approved', 'Failed'].includes(String(r.status)) &&
        toPaise(r.approvedAmount ?? r.requestedAmount ?? 0) === opts.amountPaise
    );
    if (activeExact !== -1) return activeExact;
  }
  const activeIdx = refunds.findIndex((r) =>
    ['Processing', 'Pending', 'Approved'].includes(String(r.status))
  );
  return activeIdx;
}

function refundVersionFilter(order: any): Record<string, any> {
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

export async function applyGatewayRefundProgressAtomic(params: {
  orderId: string;
  refundId?: string;
  providerRefundRef?: string;
  receiptReference?: string;
  nextStatus: 'Processing' | 'Pending';
  providerRefundStatus?: string;
  amountPaise?: number | null;
  actorId: string;
  actorRole: string;
  source: 'admin_initiate' | 'provider_poll' | 'gateway_webhook';
  eventId?: string;
  note?: string;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const refunds = getNormalizedRefundListForOrder(order);
  const idx = locateMatchingRefundIndex(refunds, {
    refundId: params.refundId,
    providerRefundRef: params.providerRefundRef,
    receiptReference: params.receiptReference,
    amountPaise: params.amountPaise,
  });

  if (idx === -1) {
    return { order, updated: false, ignoredOutOfOrder: true };
  }

  const target = refunds[idx];
  if (isRefundCompletedStatus(target.status)) {
    return { order, updated: false, ignoredOutOfOrder: true };
  }
  if (
    target.status === params.nextStatus &&
    (!params.providerRefundRef || target.providerRefundReference === params.providerRefundRef) &&
    (!params.eventId || (target.processedWebhookEventIds || []).includes(params.eventId))
  ) {
    return { order, updated: false, duplicate: true, ignoredOutOfOrder: false };
  }
  if (target.status === 'Rejected' || target.status === 'Cancelled') {
    return { order, updated: false, ignoredOutOfOrder: true };
  }

  const prevStatus = target.status;
  const now = new Date();
  const cleanNote =
    (typeof params.note === 'string' && params.note.trim()) ||
    `Refund marked ${params.nextStatus} via ${params.source}.`;

  target.status = params.nextStatus;
  if (params.providerRefundRef) {
    target.providerRefundReference = params.providerRefundRef;
  }
  if (params.providerRefundStatus) {
    target.providerRefundStatus = params.providerRefundStatus;
  }
  if (params.nextStatus === 'Processing' && !target.initiatedAt) {
    target.initiatedAt = now;
    target.initiatedBy = params.actorId;
  }
  target.failureReason = '';
  if (params.eventId && !(target.processedWebhookEventIds || []).includes(params.eventId)) {
    target.processedWebhookEventIds = [...(target.processedWebhookEventIds || []), params.eventId];
  }
  target.history = [
    ...(target.history || []),
    {
      previousStatus: prevStatus,
      newStatus: params.nextStatus,
      actor: params.actorId,
      actorRole: params.actorRole,
      amount: target.approvedAmount ?? target.requestedAmount,
      reason: cleanNote.slice(0, 300),
      reference: params.providerRefundRef || target.providerRefundReference || target.refundReference || '',
      timestamp: now,
    },
  ];
  refunds[idx] = target;
  const primarySummary = selectPrimaryRefundSummary(refunds);

  const saved = await Order.findOneAndUpdate(
    {
      _id: order._id,
      ...refundVersionFilter(order),
    },
    {
      $set: {
        refunds,
        refundRequest: primarySummary,
      },
      $inc: { refundVersion: 1 },
      ...(params.eventId && order.paymentGateway
        ? { $addToSet: { 'paymentGateway.processedEventIds': params.eventId } }
        : {}),
    },
    { returnDocument: 'after' }
  );

  if (!saved) {
    throw new PaymentError(409, 'Order refund state changed concurrently. Please refresh.', 'REFUND_STATE_CONFLICT');
  }

  await recordPaymentAudit({
    actor: params.actorId,
    actorRole: params.actorRole,
    action: `order.refund_${params.nextStatus.toLowerCase()}`,
    targetId: String(saved._id),
    details: {
      orderNumber: saved.orderNumber,
      refundId: target.refundId,
      refundReference: target.refundReference,
      providerRefundReference: target.providerRefundReference,
      source: params.source,
    },
  });

  if (prevStatus !== params.nextStatus) {
    await sendRefundLifecycleNotifications({
      order: saved,
      customerTitle: `Refund ${params.nextStatus}: Order #${saved.orderNumber}`,
      customerMessage: `Your ₹${Number(target.approvedAmount ?? target.requestedAmount).toFixed(2)} refund (${target.refundReference}) is now ${params.nextStatus.toLowerCase()} with the payment provider${target.providerRefundReference ? ` (Ref: ${target.providerRefundReference})` : ''}.`,
    });
  }

  try {
    const { syncLinkedReturnRequestsForOrderRefund } = await import('./returnsDisputes.service.js');
    await syncLinkedReturnRequestsForOrderRefund({
      order: saved,
      refund: target,
      actorId: params.actorId,
      actorRole: params.actorRole,
      eventSource: params.source || 'gateway_progress',
    });
  } catch (retErr) {
    console.warn('[Return Sync Warning] Unable to sync return status on refund progress:', retErr);
  }

  return { order: saved, refund: target, updated: true, ignoredOutOfOrder: false };
}

export async function applyGatewayRefundFailureAtomic(params: {
  orderId: string;
  refundId?: string;
  providerRefundRef?: string;
  receiptReference?: string;
  amountPaise?: number | null;
  failureReason: string;
  actorId: string;
  actorRole: string;
  source: 'admin_initiate' | 'provider_poll' | 'gateway_webhook';
  eventId?: string;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const refunds = getNormalizedRefundListForOrder(order);
  const idx = locateMatchingRefundIndex(refunds, {
    refundId: params.refundId,
    providerRefundRef: params.providerRefundRef,
    receiptReference: params.receiptReference,
    amountPaise: params.amountPaise,
  });

  if (idx === -1) {
    return { order, updated: false, ignoredOutOfOrder: true };
  }

  const target = refunds[idx];
  if (isRefundCompletedStatus(target.status)) {
    return { order, updated: false, ignoredOutOfOrder: true };
  }
  if (
    target.status === 'Failed' &&
    (!params.eventId || (target.processedWebhookEventIds || []).includes(params.eventId))
  ) {
    return { order, updated: false, duplicate: true, ignoredOutOfOrder: false };
  }

  const prevStatus = target.status;
  const now = new Date();
  const safeReason = sanitizeSafeError(
    params.failureReason,
    'Refund processing failed at the payment gateway.'
  );

  target.status = 'Failed';
  target.failedAt = now;
  target.failureReason = safeReason;
  target.providerRefundStatus = 'failed';
  if (params.providerRefundRef) {
    target.providerRefundReference = params.providerRefundRef;
  }
  if (params.eventId && !(target.processedWebhookEventIds || []).includes(params.eventId)) {
    target.processedWebhookEventIds = [...(target.processedWebhookEventIds || []), params.eventId];
  }
  target.history = [
    ...(target.history || []),
    {
      previousStatus: prevStatus,
      newStatus: 'Failed',
      actor: params.actorId,
      actorRole: params.actorRole,
      amount: target.approvedAmount ?? target.requestedAmount,
      reason: safeReason,
      reference: params.providerRefundRef || target.providerRefundReference || target.refundReference || '',
      timestamp: now,
    },
  ];
  refunds[idx] = target;
  const primarySummary = selectPrimaryRefundSummary(refunds);

  const saved = await Order.findOneAndUpdate(
    {
      _id: order._id,
      ...refundVersionFilter(order),
    },
    {
      $set: {
        refunds,
        refundRequest: primarySummary,
      },
      $inc: { refundVersion: 1 },
      ...(params.eventId && order.paymentGateway
        ? { $addToSet: { 'paymentGateway.processedEventIds': params.eventId } }
        : {}),
    },
    { returnDocument: 'after' }
  );

  if (!saved) {
    throw new PaymentError(409, 'Order refund state changed concurrently. Please refresh.', 'REFUND_STATE_CONFLICT');
  }

  await recordPaymentAudit({
    actor: params.actorId,
    actorRole: params.actorRole,
    action: 'order.refund_failed',
    targetId: String(saved._id),
    details: {
      orderNumber: saved.orderNumber,
      refundId: target.refundId,
      refundReference: target.refundReference,
      providerRefundReference: target.providerRefundReference,
      failureReason: safeReason,
      source: params.source,
    },
  });

  if (prevStatus !== 'Failed') {
    await sendRefundLifecycleNotifications({
      order: saved,
      customerTitle: `Refund Failed: Order #${saved.orderNumber}`,
      customerMessage: `Your ₹${Number(target.approvedAmount ?? target.requestedAmount).toFixed(2)} refund (${target.refundReference}) failed (${safeReason}). Our support team can retry or review this refund cleanly.`,
      notifyAdmins: true,
      adminTitle: `Gateway Refund Failed: Order #${saved.orderNumber}`,
      adminMessage: `Refund ${target.refundReference} (₹${Number(target.approvedAmount ?? target.requestedAmount).toFixed(2)}) failed via ${params.source}: ${safeReason}.`,
    });
  }

  try {
    const { syncLinkedReturnRequestsForOrderRefund } = await import('./returnsDisputes.service.js');
    await syncLinkedReturnRequestsForOrderRefund({
      order: saved,
      refund: target,
      actorId: params.actorId,
      actorRole: params.actorRole,
      eventSource: params.source || 'gateway_failure',
    });
  } catch (retErr) {
    console.warn('[Return Sync Warning] Unable to sync return status on refund failure:', retErr);
  }

  return { order: saved, refund: target, updated: true, ignoredOutOfOrder: false };
}

export async function applyVerifiedGatewayRefundSettlement(params: {
  orderId: string;
  refundId?: string;
  providerRefundRef: string;
  receiptReference?: string;
  amountPaise?: number | null;
  currency?: string;
  actorId: string;
  actorRole: string;
  completedStatus: 'Successful' | 'Processed';
  source: 'admin_initiate' | 'provider_poll' | 'gateway_webhook';
  eventId?: string;
  note?: string;
  safeProviderDetails?: Record<string, any> | null;
}) {
  const order = await Order.findById(params.orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const refunds = getNormalizedRefundListForOrder(order);
  const idx = locateMatchingRefundIndex(refunds, {
    refundId: params.refundId,
    providerRefundRef: params.providerRefundRef,
    receiptReference: params.receiptReference,
    amountPaise: params.amountPaise,
  });
  const target = idx !== -1 ? refunds[idx] : null;

  const cleanRef = String(params.providerRefundRef || params.eventId || '').trim();
  const alreadyCompletedByRef =
    (target && isRefundCompletedStatus(target.status)) ||
    (cleanRef &&
      (order.paymentHistory || []).some(
        (entry: any) =>
          entry.newStatus === 'refunded' && String(entry.reference || '').trim() === cleanRef
      ));

  if (alreadyCompletedByRef) {
    if (params.eventId && order.paymentGateway) {
      await Order.updateOne(
        { _id: order._id },
        { $addToSet: { 'paymentGateway.processedEventIds': params.eventId } }
      );
    }
    return { order, refund: target, duplicate: true, ignoredOutOfOrder: false };
  }

  if (order.paymentStatus !== 'paid') {
    throw new PaymentError(
      400,
      `Cannot finalize gateway refund when payment status is "${order.paymentStatus}".`,
      'INVALID_REFUND_STATE'
    );
  }

  const capturedPaise = resolveCapturedPaiseForOrder(order);
  const alreadyRefundedPaise = Math.max(0, toPaise(order.refundedAmount || 0));
  const remainingPaise = Math.max(0, capturedPaise - alreadyRefundedPaise);
  if (remainingPaise <= 0) {
    throw new PaymentError(400, 'Order payment has already been fully refunded.', 'NO_REFUNDABLE_BALANCE');
  }

  const targetExpectedPaise = target
    ? toPaise(target.approvedAmount ?? target.requestedAmount ?? 0)
    : 0;
  const refundPaise =
    typeof params.amountPaise === 'number' && Number.isFinite(params.amountPaise)
      ? Math.round(params.amountPaise)
      : targetExpectedPaise > 0
        ? targetExpectedPaise
        : remainingPaise;

  if (!Number.isFinite(refundPaise) || refundPaise <= 0 || refundPaise > remainingPaise) {
    throw new PaymentError(
      400,
      'Gateway refund amount is invalid or exceeds remaining paid balance.',
      'INVALID_REFUND_AMOUNT'
    );
  }

  const newRefundedTotalPaise = alreadyRefundedPaise + refundPaise;
  const nextPaymentStatus: PaymentStatus =
    newRefundedTotalPaise >= capturedPaise ? 'refunded' : 'paid';
  const trancheRupees = fromPaise(refundPaise);
  const nextRefundedTotalRupees = fromPaise(newRefundedTotalPaise);
  const now = new Date();
  const cleanReason =
    (typeof params.note === 'string' && params.note.trim()) ||
    'Verified payment gateway refund confirmation';

  let nextRefunds: IRefundRequest[];
  let updatedRecord: IRefundRequest;

  if (target) {
    const prevStatus = target.status;
    updatedRecord = {
      ...target,
      status: params.completedStatus,
      processedBy: params.actorId,
      processedAt: now,
      refundedAmount: trancheRupees,
      providerRefundReference: cleanRef,
      providerRefundStatus: 'processed',
      failureReason: '',
      providerTransactionDetails: params.safeProviderDetails || {
        source: params.source,
        providerKey: order.paymentGateway?.providerKey || 'gateway',
        refundId: cleanRef,
        eventId: params.eventId || null,
        amount: trancheRupees,
        currency: params.currency || 'INR',
        status: 'processed',
      },
      processedWebhookEventIds:
        params.eventId && !(target.processedWebhookEventIds || []).includes(params.eventId)
          ? [...(target.processedWebhookEventIds || []), params.eventId]
          : target.processedWebhookEventIds || [],
      history: [
        ...(target.history || []),
        {
          previousStatus: prevStatus,
          newStatus: params.completedStatus,
          actor: params.actorId,
          actorRole: params.actorRole,
          amount: trancheRupees,
          reason: cleanReason.slice(0, 300),
          reference: cleanRef,
          timestamp: now,
        },
      ],
    };
    nextRefunds = refunds.map((r, i) => (i === idx ? updatedRecord : r));
  } else {
    const seq = refunds.length + 1;
    updatedRecord = {
      refundId: `rfndreq_${new mongoose.Types.ObjectId().toString()}`,
      refundReference:
        params.receiptReference || `RFND-${order.orderNumber}-${String(seq).padStart(2, '0')}`,
      orderReference: order.orderNumber || String(order._id),
      paymentReference: order.paymentGateway?.providerPaymentId || order.paymentReference || null,
      status: params.completedStatus,
      reason: 'Gateway refund confirmed by provider',
      explanation: cleanReason.slice(0, 500),
      requestedAmount: trancheRupees,
      approvedAmount: trancheRupees,
      refundedAmount: trancheRupees,
      currency: 'INR',
      refundType: refundPaise >= capturedPaise && alreadyRefundedPaise === 0 ? 'full' : 'partial',
      isMockAdapter: Boolean(order.paymentGateway?.isMockAdapter),
      providerKey: order.paymentGateway?.providerKey || null,
      requestedBy: params.actorId,
      requestedAt: now,
      processedBy: params.actorId,
      processedAt: now,
      providerRefundReference: cleanRef,
      providerRefundStatus: 'processed',
      providerTransactionDetails: params.safeProviderDetails || {
        source: params.source,
        providerKey: order.paymentGateway?.providerKey || 'gateway',
        refundId: cleanRef,
        eventId: params.eventId || null,
        amount: trancheRupees,
        currency: params.currency || 'INR',
        status: 'processed',
      },
      processedWebhookEventIds: params.eventId ? [params.eventId] : [],
      history: [
        {
          previousStatus: null,
          newStatus: params.completedStatus,
          actor: params.actorId,
          actorRole: params.actorRole,
          amount: trancheRupees,
          reason: cleanReason.slice(0, 300),
          reference: cleanRef,
          timestamp: now,
        },
      ],
    };
    nextRefunds = [...refunds, updatedRecord];
  }

  const primarySummary = selectPrimaryRefundSummary(nextRefunds);
  const refundedAmountMatchFilter =
    alreadyRefundedPaise === 0
      ? {
          $or: [
            { refundedAmount: { $exists: false } },
            { refundedAmount: null },
            { refundedAmount: 0 },
          ],
        }
      : { refundedAmount: Number(order.refundedAmount || 0) };

  const saved = await Order.findOneAndUpdate(
    {
      _id: order._id,
      paymentStatus: 'paid',
      ...refundedAmountMatchFilter,
      ...refundVersionFilter(order),
    },
    {
      $set: {
        paymentStatus: nextPaymentStatus,
        refundedAmount: nextRefundedTotalRupees,
        ...(cleanRef ? { paymentReference: cleanRef } : {}),
        refunds: nextRefunds,
        refundRequest: primarySummary,
      },
      $inc: { refundVersion: 1 },
      ...(params.eventId && order.paymentGateway
        ? { $addToSet: { 'paymentGateway.processedEventIds': params.eventId } }
        : {}),
      $push: {
        paymentHistory: {
          previousStatus: order.paymentStatus,
          newStatus: 'refunded',
          actor: params.actorId,
          actorRole: params.actorRole,
          method: order.paymentMethod,
          amount: trancheRupees,
          currency: 'INR',
          reference: cleanRef,
          reason:
            nextPaymentStatus === 'paid'
              ? `Partial refund (₹${trancheRupees.toFixed(2)}): ${cleanReason}`
              : cleanReason,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!saved) {
    throw new PaymentError(
      409,
      'Order payment or refund balance was concurrently modified. Please refresh.',
      'REFUND_CONCURRENCY_CONFLICT'
    );
  }

  await recordVerifiedRefundCommissionAdjustmentOnce({
    order: saved,
    refundTranchePaise: refundPaise,
    totalRefundedAfterPaise: newRefundedTotalPaise,
    refundReference: updatedRecord.refundReference || cleanRef,
    actorId: params.actorId,
    actorRole: params.actorRole,
    reason: cleanReason,
    isCancellation: saved.orderStatus === 'Cancelled' || saved.orderStatus === 'Rejected',
  });

  try {
    await ensureOrderRefundDocuments(
      saved,
      updatedRecord.refundReference || updatedRecord.refundId || cleanRef || undefined,
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
      }
    );
  } catch (docErr) {
    console.warn('[Document Warning] Refund settled, failed issuing refund receipt/credit note:', docErr);
  }

  await recordPaymentAudit({
    actor: params.actorId,
    actorRole: params.actorRole,
    action: 'order.refund_successful',
    targetId: String(saved._id),
    details: {
      orderNumber: saved.orderNumber,
      refundId: updatedRecord.refundId,
      refundReference: updatedRecord.refundReference,
      providerRefundReference: cleanRef,
      trancheRupees,
      totalRefundedRupees: nextRefundedTotalRupees,
      paymentStatus: nextPaymentStatus,
      source: params.source,
    },
  });

  await sendRefundLifecycleNotifications({
    order: saved,
    customerTitle: `Refund ${params.completedStatus}: Order #${saved.orderNumber}`,
    customerMessage: `Your ₹${trancheRupees.toFixed(2)} refund (${updatedRecord.refundReference}) has been confirmed by the payment provider (Ref: ${cleanRef}).`,
    notifyMerchant: true,
    merchantTitle: `Refund Completed: Order #${saved.orderNumber}`,
    merchantMessage: `Verified ${nextPaymentStatus === 'paid' ? 'partial ' : ''}refund of ₹${trancheRupees.toFixed(2)} confirmed for Order #${saved.orderNumber} (Ref: ${cleanRef}).`,
  });

  try {
    const { syncLinkedReturnRequestsForOrderRefund } = await import('./returnsDisputes.service.js');
    await syncLinkedReturnRequestsForOrderRefund({
      order: saved,
      refund: updatedRecord,
      actorId: params.actorId,
      actorRole: params.actorRole,
      eventSource: params.source || 'gateway_settlement',
    });
  } catch (retErr) {
    console.warn('[Return Sync Warning] Unable to sync return status on refund settlement:', retErr);
  }

  if (nextPaymentStatus === 'refunded') {
    try {
      const { restoreCouponForOrderIfPermitted } = await import('./offer.service.js');
      await restoreCouponForOrderIfPermitted({
        order: saved,
        trigger: 'full_refund',
        actorId: params.actorId,
        actorRole: params.actorRole,
        reason: cleanReason || 'Full verified refund settled',
      });
    } catch (couponErr) {
      console.warn('[Coupon Restore Warning] Full refund coupon restoration check failed:', couponErr);
    }
  }

  try {
    const { reverseOrderLoyaltyAndReferralOnRefundOrCancel } = await import('./referral.service.js');
    await reverseOrderLoyaltyAndReferralOnRefundOrCancel({
      order: saved,
      trigger: nextPaymentStatus === 'refunded' ? 'full_refund' : 'partial_refund',
      refundAmount: trancheRupees,
      trancheKey: cleanRef,
      actorId: params.actorId,
      actorRole: params.actorRole,
      reason: cleanReason || 'Verified refund settled',
    });
  } catch (loyaltyRevErr) {
    console.warn('[Loyalty Reversal Warning] Refund loyalty reversal failed:', loyaltyRevErr);
  }

  return { order: saved, refund: updatedRecord, duplicate: false, ignoredOutOfOrder: false };
}

/**
 * Reconciles an unresolved, pending, authorized, or interrupted online order against the
 * authoritative active payment provider adapter without trusting frontend state.
 */
export async function reconcileOrderPaymentStatus(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
  providerPaymentId?: string;
}) {
  const orderId = validateOrderId(params.orderId);
  let order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const isOwnerCustomer = String(order.customer) === String(params.actorId);
  let viewer: 'customer' | 'merchant' | 'admin' = 'customer';

  if (isAdmin) {
    viewer = 'admin';
  } else if (isOwnerCustomer) {
    viewer = 'customer';
  } else {
    const business = await Business.findById(String(order.business)).lean();
    if (business && String(business.owner) === String(params.actorId)) {
      viewer = 'merchant';
    } else {
      throw new PaymentError(403, 'Forbidden. You do not have permission to reconcile this order payment.', 'FORBIDDEN_ORDER_ACCESS');
    }
  }

  if (order.paymentMethod !== 'online') {
    throw new PaymentError(
      400,
      `Only online payment orders can be reconciled with a gateway (method: "${order.paymentMethod}").`,
      'NOT_ONLINE_PAYMENT_ORDER'
    );
  }

  if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
    return {
      reconciled: false,
      alreadySettled: true,
      outcome: order.paymentStatus,
      message: `Order payment is already "${order.paymentStatus}".`,
      order,
      viewer,
    };
  }

  order = await expireStaleGatewayAttemptsIfNeeded(order);
  const pg = order.paymentGateway;
  if (!pg) {
    return {
      reconciled: false,
      alreadySettled: false,
      outcome: order.paymentStatus,
      message: 'No online payment attempt has been initiated for this order yet.',
      order,
      viewer,
    };
  }

  const adapter = getActivePaymentProviderAdapter();
  if (!adapter) {
    throw new PaymentError(503, getPaymentProviderConfigStatus().message, 'GATEWAY_NOT_CONFIGURED');
  }

  const attempts: any[] = clonePlainAttempts(pg.attempts);
  const targetAttempt =
    attempts
      .slice()
      .reverse()
      .find((a) =>
        ['pending', 'processing', 'authorized', 'verification_required', 'expired', 'failed'].includes(a.status)
      ) || attempts[attempts.length - 1];
  const targetProviderOrderId =
    pg.activeProviderOrderId || targetAttempt?.providerOrderId || pg.providerOrderId;
  const knownPaymentId =
    (typeof params.providerPaymentId === 'string' && params.providerPaymentId.trim()) ||
    pg.providerPaymentId ||
    targetAttempt?.providerPaymentId ||
    '';

  const expectedPaise = toPaise(Number(order.totalAmount || 0));
  let matchedDetail: any = null;

  if (targetProviderOrderId && adapter.retrieveOrderPayments) {
    const orderPays = await adapter.retrieveOrderPayments(String(targetProviderOrderId));
    matchedDetail =
      orderPays.find((p) => p.status === 'successful') ||
      orderPays.find((p) => p.status === 'authorized') ||
      orderPays.find((p) => p.status === 'processing') ||
      orderPays.find((p) => p.status === 'failed') ||
      null;
  }

  if (!matchedDetail && knownPaymentId) {
    matchedDetail = await adapter.retrievePaymentDetails({
      providerPaymentId: String(knownPaymentId),
      expectedProviderOrderId: targetProviderOrderId ? String(targetProviderOrderId) : undefined,
      expectedAmountPaise: expectedPaise,
      expectedCurrency: 'INR',
    });
  }

  const business = await Business.findById(String(order.business)).lean();
  const now = new Date();

  if (!matchedDetail) {
    await recordPaymentAudit({
      actor: params.actorId,
      actorRole: params.actorRole,
      action: 'order.payment_reconcile_checked',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        providerOrderId: targetProviderOrderId || null,
        gatewayStatus: pg.status,
        result: 'no_provider_payment_found',
      },
    });
    return {
      reconciled: false,
      alreadySettled: false,
      outcome: pg.status || 'pending',
      message:
        pg.status === 'expired'
          ? 'Payment session expired with no confirmed charge at the provider. You may safely retry.'
          : 'No completed or captured payment was reported by the gateway yet. Wait briefly or retry if previous checkout did not complete.',
      order,
      viewer,
    };
  }

  if (String(matchedDetail.currency || '').toUpperCase() !== 'INR' || Number(matchedDetail.amountPaise) !== expectedPaise) {
    const mismatchMsg = `Provider payment discrepancy (${matchedDetail.currency || 'unknown'} ${fromPaise(Number(matchedDetail.amountPaise || 0)).toFixed(2)} vs expected ₹${fromPaise(expectedPaise).toFixed(2)}). Verification required.`;
    const flagged = await Order.findByIdAndUpdate(
      String(order._id),
      {
        $set: {
          'paymentGateway.status': 'verification_required',
          'paymentGateway.reconciliationState': 'amount_mismatch',
          'paymentGateway.reconciliationNote': mismatchMsg,
          'paymentGateway.reconciliationUpdatedAt': now,
          'paymentGateway.lastError': mismatchMsg,
        },
      },
      { returnDocument: 'after' }
    );
    await recordPaymentAudit({
      actor: params.actorId,
      actorRole: params.actorRole,
      action: 'order.payment_reconcile_mismatch',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        reportedPaise: matchedDetail.amountPaise,
        expectedPaise,
        currency: matchedDetail.currency,
      },
    });
    return {
      reconciled: true,
      alreadySettled: false,
      outcome: 'verification_required',
      message: mismatchMsg,
      order: flagged || order,
      viewer,
    };
  }

  if (matchedDetail.status === 'successful') {
    if (['Cancelled', 'Rejected'].includes(order.orderStatus) || order.paymentStatus === 'failed') {
      const flagged = await flagLateCaptureOnIneligibleOrder({
        order,
        providerOrderId: matchedDetail.providerOrderId || targetProviderOrderId || undefined,
        providerPaymentId: matchedDetail.providerPaymentId,
        method: matchedDetail.method,
        source: 'provider_poll',
        reason: `Gateway confirmed captured payment during reconciliation after order became "${order.orderStatus}" (payment state: "${order.paymentStatus}"). Refund review required.`,
      });
      return {
        reconciled: true,
        alreadySettled: false,
        outcome: 'verification_required',
        message: `Gateway captured payment (${matchedDetail.providerPaymentId}), but order is "${order.orderStatus}". Flagged for refund reconciliation.`,
        order: flagged,
        viewer,
      };
    }

    const updatedAttempts = attempts.map((a: any) =>
      !targetProviderOrderId || a.providerOrderId === (matchedDetail.providerOrderId || targetProviderOrderId)
        ? {
            ...a,
            status: 'successful',
            providerPaymentId: matchedDetail.providerPaymentId,
            providerMethod: matchedDetail.method || '',
            failureReason: '',
            updatedAt: now,
            completedAt: now,
          }
        : a
    );
    const financialSnapshot = !order.financialSnapshot
      ? buildOrderFinancialSnapshot({
          subtotal: Number(order.subtotal || 0),
          discount: Number(order.discount || 0),
          taxAmount: Number(order.taxAmount || 0),
          deliveryFee: Number(order.deliveryFee || 0),
          totalAmount: Number(order.totalAmount || 0),
          commissionRule: await resolveCommissionAndPayoutConfig(business),
        })
      : null;

    const paidUpdated = await Order.findOneAndUpdate(
      { _id: String(order._id), paymentStatus: 'pending' },
      {
        $set: {
          paymentStatus: 'paid',
          capturedAmount: Number(order.totalAmount || 0),
          paymentReference: matchedDetail.providerPaymentId,
          paymentConfirmedBy: 'provider_reconciliation',
          paymentConfirmedAt: now,
          ...(financialSnapshot ? { financialSnapshot } : {}),
          'paymentGateway.status': 'successful',
          'paymentGateway.activeProviderOrderId': null,
          'paymentGateway.activeSessionExpiresAt': null,
          ...(matchedDetail.providerOrderId
            ? { 'paymentGateway.providerOrderId': matchedDetail.providerOrderId }
            : {}),
          'paymentGateway.providerPaymentId': matchedDetail.providerPaymentId,
          'paymentGateway.providerMethod': matchedDetail.method || '',
          'paymentGateway.verifiedAt': now,
          'paymentGateway.verifiedSource': 'provider_poll',
          'paymentGateway.reconciliationState': 'none',
          'paymentGateway.reconciliationNote': 'Confirmed via provider reconciliation check.',
          'paymentGateway.reconciliationUpdatedAt': now,
          'paymentGateway.lastError': '',
          'paymentGateway.attempts': updatedAttempts,
        },
        $push: {
          paymentHistory: {
            previousStatus: 'pending',
            newStatus: 'paid',
            actor: params.actorId,
            actorRole: params.actorRole,
            method: order.paymentMethod,
            amount: Number(order.totalAmount || 0),
            currency: 'INR',
            reference: matchedDetail.providerPaymentId,
            reason: `Reconciled captured payment from ${adapter.providerLabel}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (paidUpdated) {
      await recordVerifiedOrderCommissionOnce(paidUpdated, {
        actorId: params.actorId,
        actorRole: params.actorRole,
      });

      try {
        const { processOrderLoyaltyAndReferralOnStateChange } = await import('./referral.service.js');
        await processOrderLoyaltyAndReferralOnStateChange({
          order: paidUpdated,
          actorId: params.actorId,
          actorRole: params.actorRole,
        });
      } catch (loyaltyErr) {
        console.warn('[Loyalty Hook Warning]:', loyaltyErr);
      }

      try {
        await Promise.all([
          ensureOrderInvoiceDocument(paidUpdated, {
            actorId: params.actorId,
            actorRole: params.actorRole,
          }),
          ensureOrderPaymentReceiptDocument(paidUpdated, {
            actorId: params.actorId,
            actorRole: params.actorRole,
          }),
        ]);
      } catch (docErr) {
        console.warn('[Document Warning] Reconciled payment captured, failed issuing receipt/invoice:', docErr);
      }
      await sendPaymentNotifications({
        order: paidUpdated,
        business,
        customerTitle: `Payment Confirmed: Order #${paidUpdated.orderNumber}`,
        customerMessage: `Payment of ₹${Number(paidUpdated.totalAmount || 0).toFixed(2)} for #${paidUpdated.orderNumber} has been verified (Ref: ${matchedDetail.providerPaymentId}).`,
        merchantTitle: `Online Payment Received: Order #${paidUpdated.orderNumber}`,
        merchantMessage: `Verified online payment of ₹${Number(paidUpdated.totalAmount || 0).toFixed(2)} confirmed for order #${paidUpdated.orderNumber}.`,
      });
    }

    await recordPaymentAudit({
      actor: params.actorId,
      actorRole: params.actorRole,
      action: 'order.payment_reconciled_paid',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        providerPaymentId: matchedDetail.providerPaymentId,
      },
    });

    return {
      reconciled: true,
      alreadySettled: false,
      outcome: 'paid',
      message: 'Payment capture verified with provider and order marked Paid.',
      order: paidUpdated || (await Order.findById(String(order._id))),
      viewer,
    };
  }

  if (matchedDetail.status === 'authorized' || matchedDetail.status === 'processing') {
    const targetStatus = matchedDetail.status;
    const updatedAttempts = attempts.map((a: any) =>
      !targetProviderOrderId || a.providerOrderId === (matchedDetail.providerOrderId || targetProviderOrderId)
        ? {
            ...a,
            status: targetStatus,
            providerPaymentId: matchedDetail.providerPaymentId,
            providerMethod: matchedDetail.method || '',
            updatedAt: now,
          }
        : a
    );
    const updated = await Order.findOneAndUpdate(
      { _id: String(order._id), paymentStatus: 'pending' },
      {
        $set: {
          'paymentGateway.status': targetStatus,
          'paymentGateway.providerPaymentId': matchedDetail.providerPaymentId,
          'paymentGateway.providerMethod': matchedDetail.method || '',
          'paymentGateway.reconciliationNote':
            targetStatus === 'authorized'
              ? 'Payment authorized by bank; awaiting final capture confirmation.'
              : 'Payment still processing with bank.',
          'paymentGateway.reconciliationUpdatedAt': now,
          'paymentGateway.attempts': updatedAttempts,
        },
      },
      { returnDocument: 'after' }
    );
    return {
      reconciled: true,
      alreadySettled: false,
      outcome: targetStatus,
      message:
        targetStatus === 'authorized'
          ? 'Payment is currently authorized by your bank and awaiting capture settlement. Do not retry right now to avoid duplicate charges.'
          : 'Payment is still processing at your bank. Please refresh shortly.',
      order: updated || order,
      viewer,
    };
  }

  // Provider confirmed payment failure / expiry / cancellation
  const cleanFailMsg = formatCustomerFriendlyPaymentError(
    matchedDetail.failureReason,
    `Provider reported payment "${matchedDetail.status}".`
  );
  const maxAttempts = pg.maxAttempts || resolveConfiguredMaxAttempts();
  const isPermanentFail =
    (matchedDetail.status === 'failed' || matchedDetail.status === 'expired') &&
    attempts.length >= maxAttempts;

  const nextAttempts = attempts.map((a: any) =>
    !targetProviderOrderId || a.providerOrderId === (matchedDetail.providerOrderId || targetProviderOrderId)
      ? {
          ...a,
          status: matchedDetail.status,
          providerPaymentId: matchedDetail.providerPaymentId,
          failureReason: cleanFailMsg,
          updatedAt: now,
        }
      : a
  );
  const updatedFail = await Order.findOneAndUpdate(
    { _id: String(order._id), paymentStatus: 'pending' },
    {
      $set: {
        ...(isPermanentFail ? { paymentStatus: 'failed' } : {}),
        'paymentGateway.status': matchedDetail.status,
        'paymentGateway.activeProviderOrderId': null,
        'paymentGateway.activeSessionExpiresAt': null,
        'paymentGateway.providerPaymentId': matchedDetail.providerPaymentId,
        'paymentGateway.reconciliationState': 'none',
        'paymentGateway.reconciliationNote': cleanFailMsg,
        'paymentGateway.reconciliationUpdatedAt': now,
        'paymentGateway.lastError': cleanFailMsg,
        'paymentGateway.attempts': nextAttempts,
      },
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: isPermanentFail ? 'failed' : 'pending',
          actor: params.actorId,
          actorRole: params.actorRole,
          method: order.paymentMethod,
          amount: Number(order.totalAmount || 0),
          currency: 'INR',
          reference: matchedDetail.providerPaymentId || '',
          reason: `Reconciled from provider: ${cleanFailMsg}`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (isPermanentFail && updatedFail && updatedFail.orderStatus !== 'Completed') {
    await restockOrderInventoryOnce({
      orderId: String(updatedFail._id),
      movementType: 'payment_failure_restock',
      reason: cleanFailMsg,
      actorId: params.actorId,
      actorRole: params.actorRole,
    }).catch(() => {});
  }

  return {
    reconciled: true,
    alreadySettled: false,
    outcome: matchedDetail.status,
    message: isPermanentFail
      ? `Provider confirmed failure and retry limit was reached. Reserved stock has been restored.`
      : `${cleanFailMsg} You may safely retry payment.`,
    order: updatedFail || order,
    viewer,
  };
}

/**
 * Administrative resolution tool for stuck/unresolved online payment states.
 * Strictly forbids falsely marking an online payment 'paid' without verified provider evidence.
 */
export async function resolveOrderPaymentDiscrepancy(params: {
  orderId: unknown;
  adminId: string;
  adminRole: string;
  action: 'mark_verification_required' | 'mark_failed_release_stock' | 'acknowledge_refund_reconciliation';
  reason?: unknown;
}) {
  if (!isAdminRole(params.adminRole)) {
    throw new PaymentError(403, 'Forbidden. Admin privileges required.', 'FORBIDDEN_ADMIN_ONLY');
  }
  const orderId = validateOrderId(params.orderId);
  const order = await Order.findById(orderId);
  if (!order) {
    throw new PaymentError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }
  if (order.paymentMethod !== 'online') {
    throw new PaymentError(400, 'Discrepancy resolution applies only to online payment orders.', 'NOT_ONLINE_PAYMENT_ORDER');
  }

  const cleanReason =
    typeof params.reason === 'string' && params.reason.trim().length >= 3
      ? sanitizeSafeError(params.reason, 'Administrative resolution recorded.')
      : '';
  if (!cleanReason) {
    throw new PaymentError(400, 'An audit reason of at least 3 characters is required.', 'MISSING_ADMIN_REASON');
  }

  const now = new Date();
  const business = await Business.findById(String(order.business)).lean();

  if (params.action === 'mark_verification_required') {
    const updated = await Order.findOneAndUpdate(
      { _id: String(order._id), paymentStatus: 'pending' },
      {
        $set: {
          'paymentGateway.status': 'verification_required',
          'paymentGateway.reconciliationState': 'verification_required',
          'paymentGateway.reconciliationNote': cleanReason,
          'paymentGateway.reconciliationUpdatedAt': now,
          'paymentGateway.lastError': cleanReason,
        },
        $push: {
          paymentHistory: {
            previousStatus: 'pending',
            newStatus: 'pending',
            actor: params.adminId,
            actorRole: params.adminRole,
            method: order.paymentMethod,
            amount: Number(order.totalAmount || 0),
            currency: 'INR',
            reference: order.paymentGateway?.providerPaymentId || '',
            reason: `Admin flagged verification required: ${cleanReason}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );
    if (!updated) {
      throw new PaymentError(409, `Order payment is already "${order.paymentStatus}".`);
    }
    await recordPaymentAudit({
      actor: params.adminId,
      actorRole: params.adminRole,
      action: 'admin.payment_marked_verification_required',
      targetId: String(order._id),
      details: { orderNumber: order.orderNumber, reason: cleanReason },
    });
    return updated;
  }

  if (params.action === 'acknowledge_refund_reconciliation') {
    if (!order.paymentGateway || !['paid_after_cancellation', 'provider_discrepancy', 'amount_mismatch'].includes(order.paymentGateway.reconciliationState || '')) {
      throw new PaymentError(
        400,
        'Order does not currently have a captured discrepancy awaiting acknowledgment.',
        'NO_DISCREPANCY_TO_ACKNOWLEDGE'
      );
    }
    const updated = await Order.findByIdAndUpdate(
      String(order._id),
      {
        $set: {
          'paymentGateway.reconciliationState': 'none',
          'paymentGateway.reconciliationNote': `Resolved by admin: ${cleanReason}`,
          'paymentGateway.reconciliationUpdatedAt': now,
        },
        $push: {
          paymentHistory: {
            previousStatus: order.paymentStatus,
            newStatus: order.paymentStatus,
            actor: params.adminId,
            actorRole: params.adminRole,
            method: order.paymentMethod,
            amount: Number(order.totalAmount || 0),
            currency: 'INR',
            reference: order.paymentGateway?.providerPaymentId || '',
            reason: `Admin reconciled discrepancy: ${cleanReason}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );
    await recordPaymentAudit({
      actor: params.adminId,
      actorRole: params.adminRole,
      action: 'admin.payment_discrepancy_reconciled',
      targetId: String(order._id),
      details: { orderNumber: order.orderNumber, reason: cleanReason },
    });
    return updated || order;
  }

  if (params.action === 'mark_failed_release_stock') {
    if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
      throw new PaymentError(
        409,
        `Cannot mark a "${order.paymentStatus}" payment as failed.`,
        'PAYMENT_ALREADY_SETTLED'
      );
    }

    // Refuse marking failed if active provider actually shows captured funds!
    const adapter = getActivePaymentProviderAdapter();
    const probeOrderId = order.paymentGateway?.activeProviderOrderId || order.paymentGateway?.providerOrderId;
    if (adapter && probeOrderId && adapter.retrieveOrderPayments) {
      const providerPays = await adapter.retrieveOrderPayments(String(probeOrderId)).catch(() => []);
      if (providerPays.some((p) => p.status === 'successful')) {
        throw new PaymentError(
          409,
          'Provider shows a captured payment on this order. Run "Sync with Provider" instead of failing.',
          'PROVIDER_PAYMENT_ALREADY_CAPTURED'
        );
      }
    }

    const updated = await Order.findOneAndUpdate(
      { _id: String(order._id), paymentStatus: 'pending' },
      {
        $set: {
          paymentStatus: 'failed',
          'paymentGateway.status': 'failed',
          'paymentGateway.activeProviderOrderId': null,
          'paymentGateway.activeSessionExpiresAt': null,
          'paymentGateway.reconciliationState': 'none',
          'paymentGateway.reconciliationNote': cleanReason,
          'paymentGateway.reconciliationUpdatedAt': now,
          'paymentGateway.lastError': cleanReason,
        },
        $push: {
          paymentHistory: {
            previousStatus: 'pending',
            newStatus: 'failed',
            actor: params.adminId,
            actorRole: params.adminRole,
            method: order.paymentMethod,
            amount: Number(order.totalAmount || 0),
            currency: 'INR',
            reference: order.paymentGateway?.providerPaymentId || '',
            reason: `Admin marked unresolved payment failed: ${cleanReason}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );
    if (!updated) {
      throw new PaymentError(409, 'Payment state changed concurrently. Please refresh.');
    }
    if (updated.orderStatus !== 'Completed') {
      await restockOrderInventoryOnce({
        orderId: String(updated._id),
        movementType: 'payment_failure_restock',
        reason: cleanReason,
        actorId: params.adminId,
        actorRole: params.adminRole,
      });
    }
    await sendPaymentNotifications({
      order: updated,
      business,
      customerTitle: `Payment Failed: Order #${updated.orderNumber}`,
      customerMessage: `Payment for order #${updated.orderNumber} was closed as unpaid (${cleanReason}). Reserved items have been released.`,
    });
    await recordPaymentAudit({
      actor: params.adminId,
      actorRole: params.adminRole,
      action: 'admin.payment_marked_failed_released_stock',
      targetId: String(updated._id),
      details: { orderNumber: updated.orderNumber, reason: cleanReason },
    });
    return updated;
  }

  throw new PaymentError(400, `Unsupported administrative payment resolution action "${String(params.action)}".`);
}

export interface OnlinePaymentWebhookResult {
  duplicate: boolean;
  inProgress?: boolean;
  ignoredOutOfOrder: boolean;
  ignoredUnsupportedEvent?: boolean;
  processingStatus:
    | 'processed'
    | 'duplicate'
    | 'ignored_out_of_order'
    | 'ignored_unsupported';
  eventId: string;
  eventType: string;
  settlementId?: string | null;
  settlementStatus?: string | null;
  order: any | null;
}

const VALID_PAYMENT_ORDER_REF_RE = /^[a-zA-Z0-9_-]{1,120}$/;

async function runWithOptionalMongoTransaction<T>(
  fn: (session?: mongoose.ClientSession) => Promise<T>
): Promise<T> {
  const txSupported = await supportsMongoTransactions().catch(() => false);
  if (!txSupported) {
    return await fn(undefined);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function waitForConcurrentWebhookResolution(
  providerKey: string,
  eventId: string
): Promise<any | null> {
  const maxChecks = 12;
  const delayMs = 50;
  for (let i = 0; i < maxChecks; i++) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    const doc = await PaymentWebhookEvent.findOne({ providerKey, eventId }).lean();
    if (!doc || doc.processingStatus !== 'processing') {
      return doc || null;
    }
  }
  return await PaymentWebhookEvent.findOne({ providerKey, eventId }).lean();
}

async function claimPaymentWebhookEvent(input: {
  providerKey: string;
  eventId: string;
  payloadFingerprint: string;
  sourceEndpoint: string;
  eventType: string;
  normalizedStatus: string | null;
  providerOrderId?: string;
  providerPaymentId?: string;
  receiptReference?: string;
  amountPaise?: number | null;
  currency?: string;
  method?: string;
  providerCreatedAt?: Date | null;
  safeSummary?: Record<string, any> | null;
}): Promise<
  | { claimed: true; claimToken: string; isRetryRecovery: boolean }
  | { claimed: false; existing: any }
> {
  const now = new Date();
  const claimToken = crypto.randomUUID();
  const staleCutoff = new Date(Date.now() - 30_000);

  try {
    await PaymentWebhookEvent.create({
      eventId: input.eventId,
      payloadFingerprint: input.payloadFingerprint,
      providerKey: input.providerKey,
      sourceEndpoint: input.sourceEndpoint,
      eventType: input.eventType,
      normalizedStatus: input.normalizedStatus,
      providerOrderId: input.providerOrderId || null,
      providerPaymentId: input.providerPaymentId || null,
      receiptReference: input.receiptReference || null,
      amountPaise: input.amountPaise ?? null,
      currency: input.currency || '',
      method: input.method || '',
      signatureVerified: true,
      processingStatus: 'processing',
      retryable: false,
      claimToken,
      deliveryCount: 1,
      attemptCount: 1,
      providerCreatedAt: input.providerCreatedAt || null,
      safeSummary: input.safeSummary || null,
      receivedAt: now,
      lastReceivedAt: now,
      history: [{ status: 'claimed', note: 'Verified webhook claimed for processing', timestamp: now }],
    });
    return { claimed: true, claimToken, isRetryRecovery: false };
  } catch (err: any) {
    if (err?.code !== 11000) {
      throw err;
    }
  }

  let existing: any = await PaymentWebhookEvent.findOne({
    providerKey: input.providerKey,
    eventId: input.eventId,
  }).lean();

  if (existing?.processingStatus === 'processing') {
    const isFresh =
      existing.lastReceivedAt && new Date(existing.lastReceivedAt).getTime() > staleCutoff.getTime();
    if (isFresh) {
      const resolved = await waitForConcurrentWebhookResolution(input.providerKey, input.eventId);
      if (resolved) existing = resolved;
    }
  }

  if (
    existing &&
    ['failed', 'unmatched', 'processing'].includes(existing.processingStatus)
  ) {
    const reclaimed = await PaymentWebhookEvent.findOneAndUpdate(
      {
        providerKey: input.providerKey,
        eventId: input.eventId,
        $or: [
          { processingStatus: { $in: ['failed', 'unmatched'] } },
          { processingStatus: 'processing', lastReceivedAt: { $lte: staleCutoff } },
        ],
      },
      {
        $set: {
          processingStatus: 'processing',
          claimToken,
          lastReceivedAt: now,
          errorCode: null,
          errorMessage: '',
          sourceEndpoint: input.sourceEndpoint,
        },
        $inc: { deliveryCount: 1, attemptCount: 1 },
        $push: {
          history: {
            status: 'retry_claimed',
            note: `Re-claimed webhook (${existing.processingStatus}) for controlled recovery`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();

    if (reclaimed) {
      return { claimed: true, claimToken, isRetryRecovery: true };
    }

    const latestAfterRace = await PaymentWebhookEvent.findOne({
      providerKey: input.providerKey,
      eventId: input.eventId,
    }).lean();
    if (latestAfterRace?.processingStatus === 'processing') {
      const settled = await waitForConcurrentWebhookResolution(input.providerKey, input.eventId);
      existing = settled || latestAfterRace;
    } else if (latestAfterRace) {
      existing = latestAfterRace;
    }
  }

  if (existing) {
    await PaymentWebhookEvent.updateOne(
      { _id: existing._id },
      {
        $set: { lastReceivedAt: now },
        $inc: { deliveryCount: 1 },
        $push: {
          history: {
            status: 'duplicate',
            note: `Duplicate delivery skipped cleanly (prior state: ${existing.processingStatus})`,
            timestamp: now,
          },
        },
      }
    ).catch(() => {});
  }

  return { claimed: false, existing };
}

async function finalizePaymentWebhookClaim(params: {
  providerKey: string;
  eventId: string;
  claimToken: string;
  processingStatus: 'processed' | 'duplicate' | 'ignored_out_of_order' | 'ignored_unsupported';
  orderId?: string | null;
  orderNumber?: string | null;
  paymentAttemptNumber?: number | null;
  note: string;
}) {
  const now = new Date();
  await PaymentWebhookEvent.updateOne(
    { providerKey: params.providerKey, eventId: params.eventId, claimToken: params.claimToken },
    {
      $set: {
        processingStatus: params.processingStatus,
        retryable: false,
        claimToken: null,
        processedAt: now,
        ...(params.orderId ? { orderId: params.orderId } : {}),
        ...(params.orderNumber ? { orderNumber: params.orderNumber } : {}),
        ...(params.paymentAttemptNumber != null ? { paymentAttemptNumber: params.paymentAttemptNumber } : {}),
      },
      $push: {
        history: {
          status: params.processingStatus,
          note: params.note.slice(0, 300),
          timestamp: now,
        },
      },
    }
  ).catch(() => {});
}

async function failPaymentWebhookClaim(params: {
  providerKey: string;
  eventId: string;
  claimToken: string;
  processingStatus: 'failed' | 'unmatched';
  retryable: boolean;
  errorCode: string;
  errorMessage: string;
  orderId?: string | null;
  orderNumber?: string | null;
}) {
  const now = new Date();
  const cleanMsg = sanitizeSafeError(params.errorMessage, 'Webhook processing failed.');
  await PaymentWebhookEvent.updateOne(
    { providerKey: params.providerKey, eventId: params.eventId, claimToken: params.claimToken },
    {
      $set: {
        processingStatus: params.processingStatus,
        retryable: params.retryable,
        claimToken: null,
        errorCode: params.errorCode,
        errorMessage: cleanMsg,
        failedAt: now,
        ...(params.orderId ? { orderId: params.orderId } : {}),
        ...(params.orderNumber ? { orderNumber: params.orderNumber } : {}),
      },
      $push: {
        history: {
          status: params.processingStatus,
          errorCode: params.errorCode,
          note: cleanMsg,
          timestamp: now,
        },
      },
    }
  ).catch(() => {});
}

function locateMatchingPaymentAttempt(order: any, providerOrderId?: string, receiptReference?: string) {
  const attempts: any[] = Array.isArray(order?.paymentGateway?.attempts)
    ? order.paymentGateway.attempts
    : [];
  if (providerOrderId) {
    const byOrder = attempts.find((a) => a.providerOrderId === providerOrderId);
    if (byOrder) return byOrder;
  }
  if (receiptReference) {
    const byReceipt = attempts.find((a) => a.receiptReference === receiptReference);
    if (byReceipt) return byReceipt;
  }
  return null;
}

async function matchOrderForPaymentWebhook(params: {
  orderLookupId?: string;
  providerOrderId?: string;
  providerPaymentId?: string;
  providerRefundId?: string;
  receiptReference?: string;
  isStructuredRazorpayEvent?: boolean;
}) {
  const {
    orderLookupId,
    providerOrderId,
    providerPaymentId,
    providerRefundId,
    receiptReference,
    isStructuredRazorpayEvent,
  } = params;

  const orderByProviderOrder = providerOrderId
    ? await Order.findOne({
        $or: [
          { 'paymentGateway.providerOrderId': providerOrderId },
          { 'paymentGateway.activeProviderOrderId': providerOrderId },
          { 'paymentGateway.attempts.providerOrderId': providerOrderId },
        ],
      })
    : null;

  const orderByRefundRef =
    !orderByProviderOrder && providerRefundId
      ? await Order.findOne({
          $or: [
            { 'refunds.providerRefundReference': providerRefundId },
            { 'refundRequest.providerRefundReference': providerRefundId },
          ],
        })
      : null;

  const orderByReceipt =
    !orderByProviderOrder && !orderByRefundRef && receiptReference
      ? await Order.findOne({
          $or: [
            { 'paymentGateway.activeReceiptReference': receiptReference },
            { 'paymentGateway.attempts.receiptReference': receiptReference },
            { 'refunds.refundReference': receiptReference },
            { 'refundRequest.refundReference': receiptReference },
          ],
        })
      : null;

  const orderByProviderPay =
    !orderByProviderOrder && !orderByRefundRef && !orderByReceipt && providerPaymentId
      ? await Order.findOne({
          $or: [
            { 'paymentGateway.providerPaymentId': providerPaymentId },
            { paymentReference: providerPaymentId },
            { 'paymentGateway.attempts.providerPaymentId': providerPaymentId },
          ],
        })
      : null;

  let orderById: any = null;
  if (orderLookupId) {
    if (!VALID_PAYMENT_ORDER_REF_RE.test(orderLookupId)) {
      throw new PaymentError(400, 'Invalid internal order identifier in webhook payload.', 'INVALID_ORDER_ID');
    }
    orderById = await Order.findById(orderLookupId);
  }

  if (orderByProviderOrder && orderById && String(orderByProviderOrder._id) !== String(orderById._id)) {
    throw new PaymentError(
      409,
      'Webhook gateway order reference belongs to a different LocalHub order.',
      'CROSS_ORDER_MISMATCH'
    );
  }
  if (orderByRefundRef && orderById && String(orderByRefundRef._id) !== String(orderById._id)) {
    throw new PaymentError(
      409,
      'Webhook refund reference belongs to a different LocalHub order.',
      'CROSS_ORDER_MISMATCH'
    );
  }

  const matchedOrder =
    orderByProviderOrder || orderByRefundRef || orderByReceipt || orderByProviderPay || orderById;
  if (!matchedOrder) {
    throw new PaymentError(404, 'No matching LocalHub order found for webhook references.', 'UNMATCHED_ORDER');
  }

  if (
    providerOrderId &&
    matchedOrder.paymentGateway &&
    !locateMatchingPaymentAttempt(matchedOrder, providerOrderId, receiptReference) &&
    matchedOrder.paymentGateway.activeProviderOrderId !== providerOrderId &&
    matchedOrder.paymentGateway.providerOrderId !== providerOrderId
  ) {
    throw new PaymentError(
      400,
      'Gateway order ID does not match any payment session on the target order.',
      'PROVIDER_ORDER_MISMATCH'
    );
  }

  if (
    matchedOrder.paymentMethod !== 'online' &&
    (isStructuredRazorpayEvent || Boolean(providerOrderId))
  ) {
    throw new PaymentError(
      400,
      `Order #${matchedOrder.orderNumber} uses "${matchedOrder.paymentMethod}", not online gateway payment.`,
      'NOT_ONLINE_PAYMENT_ORDER'
    );
  }

  if (providerPaymentId) {
    const conflictingOrder = await Order.findOne({
      _id: { $ne: String(matchedOrder._id) },
      $or: [
        { 'paymentGateway.providerPaymentId': providerPaymentId },
        { paymentReference: providerPaymentId },
        { 'paymentGateway.attempts.providerPaymentId': providerPaymentId },
      ],
    })
      .select('_id orderNumber')
      .lean();
    if (conflictingOrder) {
      throw new PaymentError(
        409,
        `Provider payment ID is already bound to another order (#${conflictingOrder.orderNumber}).`,
        'CROSS_ORDER_PAYMENT_CONFLICT'
      );
    }
  }

  const matchedAttempt = locateMatchingPaymentAttempt(
    matchedOrder,
    providerOrderId,
    receiptReference
  );
  return { order: matchedOrder, matchedAttempt };
}

/**
 * Online payment webhook entry point (shared by /api/payments/webhook/razorpay, /api/payments/webhook & /api/orders/webhook/payment).
 * Rejects unconfigured servers with 503 and invalid signatures with 401 before payload processing.
 */
export async function handleOnlinePaymentWebhook(
  params: {
    rawBody: string;
    signatureHeader?: string;
    headerEventId?: string;
    sourceEndpoint?: string;
    enforceRawBody?: boolean;
    requireRazorpaySignatureVerification?: boolean;
    event?: Record<string, any>;
  },
  deps?: {
    persistWebhookOrderUpdate?: (fn: () => Promise<any>) => Promise<any>;
  }
): Promise<OnlinePaymentWebhookResult> {
  if (!isOnlineGatewayConfigured()) {
    throw new PaymentError(
      503,
      'Online payment gateway is not configured on this server. Webhook confirmation is disabled.',
      'GATEWAY_NOT_CONFIGURED'
    );
  }

  if (params.enforceRawBody && (!params.rawBody || typeof params.rawBody !== 'string')) {
    throw new PaymentError(
      400,
      'Original raw webhook payload is required for cryptographic signature verification.',
      'MISSING_RAW_WEBHOOK_BODY'
    );
  }

  const webhookSecret = resolveWebhookSecretEnv();
  const adapter = getActivePaymentProviderAdapter();
  const payloadFingerprint = crypto
    .createHash('sha256')
    .update(params.rawBody || '', 'utf8')
    .digest('hex');

  const sigValid =
    params.requireRazorpaySignatureVerification || (adapter && !adapter.isMockAdapter)
      ? verifyRazorpayWebhookSignatureStrict({
          rawBody: params.rawBody,
          signatureHeader: params.signatureHeader || '',
          webhookSecret,
        })
      : adapter
        ? adapter.verifyWebhookSignature({
            rawBody: params.rawBody,
            signatureHeader: params.signatureHeader || '',
          })
        : verifyWebhookSignature(
            params.rawBody,
            params.signatureHeader || '',
            webhookSecret
          );

  if (!sigValid) {
    await recordPaymentAudit({
      actor: 'gateway_webhook',
      actorRole: 'system',
      action: 'payment_webhook.signature_rejected',
      targetId: payloadFingerprint.slice(0, 24),
      details: {
        sourceEndpoint: params.sourceEndpoint || 'unknown',
        hasSignatureHeader: Boolean(params.signatureHeader && params.signatureHeader.trim()),
        payloadFingerprint,
      },
    });
    throw new PaymentError(401, 'Invalid payment webhook signature.', 'INVALID_WEBHOOK_SIGNATURE');
  }

  let rawEvent: Record<string, any> | undefined = params.event;
  if (!rawEvent) {
    try {
      rawEvent = JSON.parse(params.rawBody);
    } catch {
      await recordPaymentAudit({
        actor: 'gateway_webhook',
        actorRole: 'system',
        action: 'payment_webhook.malformed_payload',
        targetId: payloadFingerprint.slice(0, 24),
        details: { sourceEndpoint: params.sourceEndpoint || 'unknown', payloadFingerprint },
      });
      throw new PaymentError(400, 'Malformed webhook JSON payload.', 'MALFORMED_WEBHOOK_PAYLOAD');
    }
  }

  if (!rawEvent || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
    throw new PaymentError(400, 'Invalid webhook payload object.', 'MALFORMED_WEBHOOK_PAYLOAD');
  }

  const headerEventId =
    typeof params.headerEventId === 'string' && params.headerEventId.trim()
      ? params.headerEventId.trim()
      : undefined;

  let normalizedEventId =
    headerEventId || (typeof rawEvent.eventId === 'string' ? rawEvent.eventId.trim() : '');
  let orderLookupId = typeof rawEvent.orderId === 'string' ? rawEvent.orderId.trim() : '';
  let providerOrderId =
    typeof rawEvent.providerOrderId === 'string' ? rawEvent.providerOrderId.trim() : '';
  let providerPaymentId =
    typeof rawEvent.transactionId === 'string' && !String(rawEvent.transactionId).startsWith('rfnd_')
      ? rawEvent.transactionId.trim()
      : typeof rawEvent.providerPaymentId === 'string'
        ? rawEvent.providerPaymentId.trim()
        : '';
  let providerRefundId =
    typeof rawEvent.refundId === 'string'
      ? rawEvent.refundId.trim()
      : typeof rawEvent.providerRefundId === 'string'
        ? rawEvent.providerRefundId.trim()
        : typeof rawEvent.transactionId === 'string' && String(rawEvent.transactionId).startsWith('rfnd_')
          ? rawEvent.transactionId.trim()
          : '';
  let receiptReference =
    typeof rawEvent.receiptReference === 'string' ? rawEvent.receiptReference.trim() : '';
  let status = typeof rawEvent.status === 'string' ? rawEvent.status.trim().toLowerCase() : '';
  let rawEventName =
    typeof rawEvent.event === 'string'
      ? rawEvent.event.trim().toLowerCase()
      : status || 'unknown';
  let currency = typeof rawEvent.currency === 'string' ? rawEvent.currency.trim().toUpperCase() : '';
  let amountPaise: number | null =
    typeof rawEvent.amountPaise === 'number'
      ? Math.round(rawEvent.amountPaise)
      : typeof rawEvent.amount === 'number'
        ? toPaise(rawEvent.amount)
        : null;
  let method = typeof rawEvent.method === 'string' ? rawEvent.method.trim() : '';
  let reason = typeof rawEvent.reason === 'string' ? rawEvent.reason.trim() : '';
  let unsupportedEvent = false;
  let isStructuredRazorpayEvent = Boolean(rawEvent.event || rawEvent.payload);
  let providerTransferId =
    typeof rawEvent.providerTransferId === 'string'
      ? rawEvent.providerTransferId.trim()
      : typeof rawEvent.providerPayoutId === 'string'
        ? rawEvent.providerPayoutId.trim()
        : '';
  let settlementIdLookup =
    typeof rawEvent.settlementId === 'string' ? rawEvent.settlementId.trim() : '';
  let linkedAccountIdLookup =
    typeof rawEvent.linkedAccountId === 'string' ? rawEvent.linkedAccountId.trim() : '';
  let orderEntityCurrency: string | undefined;
  let providerKey = adapter?.providerKey || (isStructuredRazorpayEvent ? 'razorpay' : 'legacy');
  let providerCreatedAt: Date | null = null;
  let safeSummary: Record<string, any> | null = null;

  if (isStructuredRazorpayEvent || (adapter && !normalizedEventId) || (adapter && !status)) {
    try {
      const parsed = adapter
        ? adapter.parseAndNormalizeWebhook(rawEvent, {
            headerEventId,
            rawBodyFingerprint: payloadFingerprint,
          })
        : parseRazorpayWebhookPayload(rawEvent, {
            providerKey,
            headerEventId,
            rawBodyFingerprint: payloadFingerprint,
          });
      normalizedEventId = parsed.eventId;
      orderLookupId = parsed.internalOrderId || orderLookupId;
      providerOrderId = parsed.providerOrderId || providerOrderId;
      providerPaymentId = parsed.providerPaymentId || providerPaymentId;
      providerRefundId = parsed.providerRefundId || providerRefundId;
      providerTransferId = parsed.providerTransferId || providerTransferId;
      settlementIdLookup = parsed.settlementId || settlementIdLookup;
      linkedAccountIdLookup = parsed.linkedAccountId || linkedAccountIdLookup;
      receiptReference = parsed.receiptReference || receiptReference;
      status = parsed.normalizedStatus;
      rawEventName = parsed.rawEventName || rawEventName;
      unsupportedEvent = Boolean(parsed.unsupportedEvent);
      isStructuredRazorpayEvent = Boolean(parsed.isStructuredRazorpayEvent || isStructuredRazorpayEvent);
      currency = parsed.currency || '';
      orderEntityCurrency = parsed.orderEntityCurrency;
      amountPaise = parsed.amountPaise ?? amountPaise;
      method = parsed.method || method;
      reason = parsed.failureReason || reason;
      providerCreatedAt = parsed.eventTimestamp || null;
      safeSummary = {
        entityStatus: parsed.entityStatus || null,
        refundEntityStatus: parsed.refundEntityStatus || null,
        orderEntityStatus: parsed.orderEntityStatus || null,
        amountDuePaise: parsed.orderEntityAmountDuePaise ?? null,
        amountPaidPaise: parsed.orderEntityAmountPaidPaise ?? null,
      };
    } catch (err: any) {
      if (err instanceof WebhookPayloadParseError) {
        throw new PaymentError(err.statusCode, err.message, err.code);
      }
      throw new PaymentError(400, err?.message || 'Invalid webhook payload.', 'INVALID_WEBHOOK_PAYLOAD');
    }
  } else if (
    status &&
    ![
      'paid',
      'captured',
      'successful',
      'processing',
      'authorized',
      'failed',
      'cancelled',
      'canceled',
      'expired',
      'refund_pending',
      'refund_processing',
      'refund_failed',
      'refunded',
      'transfer_processing',
      'transfer_processed',
      'transfer_failed',
      'transfer_reversed',
    ].includes(status)
  ) {
    unsupportedEvent = true;
  }

  if (
    !unsupportedEvent &&
    (!normalizedEventId ||
      (!orderLookupId &&
        !providerOrderId &&
        !receiptReference &&
        !providerPaymentId &&
        !providerRefundId &&
        !providerTransferId &&
        !settlementIdLookup))
  ) {
    throw new PaymentError(
      400,
      'Webhook payload must include eventId and order/payment/refund reference.',
      'MISSING_WEBHOOK_IDENTIFIERS'
    );
  }

  if (!normalizedEventId) {
    normalizedEventId = `${providerKey}:${rawEventName}:${payloadFingerprint.slice(0, 16)}`;
  }

  const claim = await claimPaymentWebhookEvent({
    providerKey,
    eventId: normalizedEventId,
    payloadFingerprint,
    sourceEndpoint: params.sourceEndpoint || '/api/payments/webhook',
    eventType: rawEventName,
    normalizedStatus: status || null,
    providerOrderId,
    providerPaymentId,
    receiptReference,
    amountPaise,
    currency,
    method,
    providerCreatedAt,
    safeSummary,
  });

  if (!claim.claimed) {
    const existing = claim.existing;
    const existingOrder = existing?.orderId ? await Order.findById(String(existing.orderId)) : null;
    const isInProgress = existing?.processingStatus === 'processing';
    return {
      duplicate: true,
      ...(isInProgress ? { inProgress: true } : {}),
      ignoredOutOfOrder: existing?.processingStatus === 'ignored_out_of_order',
      ignoredUnsupportedEvent: existing?.processingStatus === 'ignored_unsupported',
      processingStatus: isInProgress
        ? 'duplicate'
        : existing?.processingStatus === 'ignored_out_of_order'
          ? 'ignored_out_of_order'
          : existing?.processingStatus === 'ignored_unsupported'
            ? 'ignored_unsupported'
            : 'duplicate',
      eventId: normalizedEventId,
      eventType: rawEventName,
      order: existingOrder,
    };
  }

  const { claimToken } = claim;
  let matchedOrderIdForFail: string | null = null;
  let matchedOrderNumberForFail: string | null = null;

  try {
    if (unsupportedEvent) {
      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: 'ignored_unsupported',
        note: `Unknown webhook event "${rawEventName}" ignored safely without mutating order state.`,
      });
      await recordPaymentAudit({
        actor: 'gateway_webhook',
        actorRole: 'system',
        action: 'payment_webhook.unsupported_event_ignored',
        targetId: normalizedEventId,
        details: { eventType: rawEventName, providerKey, sourceEndpoint: params.sourceEndpoint || '' },
      });
      return {
        duplicate: false,
        ignoredOutOfOrder: false,
        ignoredUnsupportedEvent: true,
        processingStatus: 'ignored_unsupported',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: null,
      };
    }

    if (
      [
        'transfer_processing',
        'transfer_processed',
        'transfer_failed',
        'transfer_reversed',
      ].includes(status)
    ) {
      const stlRes = await processSettlementProviderWebhookEvent({
        eventId: normalizedEventId,
        headerEventId,
        providerKey,
        rawEventName,
        unsupportedEvent: false,
        providerTransferId: providerTransferId || undefined,
        linkedAccountId: linkedAccountIdLookup || undefined,
        settlementId: settlementIdLookup || undefined,
        receiptReference: receiptReference || undefined,
        normalizedStatus: status as any,
        amountPaise,
        currency: currency || 'INR',
        eventTimestamp: providerCreatedAt || new Date(),
        failureReason: reason || undefined,
      });

      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: stlRes.duplicate
          ? 'duplicate'
          : stlRes.matched
            ? 'processed'
            : 'ignored_unsupported',
        note: stlRes.note,
      });

      return {
        duplicate: Boolean(stlRes.duplicate),
        ignoredOutOfOrder: false,
        ignoredUnsupportedEvent: !stlRes.matched,
        processingStatus: stlRes.duplicate
          ? 'duplicate'
          : stlRes.matched
            ? 'processed'
            : 'ignored_unsupported',
        eventId: normalizedEventId,
        eventType: rawEventName,
        settlementId: stlRes.settlement?._id ? String(stlRes.settlement._id) : null,
        settlementStatus: stlRes.settlement?.status || null,
        order: null,
      };
    }

    const { order, matchedAttempt } = await matchOrderForPaymentWebhook({
      orderLookupId,
      providerOrderId,
      providerPaymentId,
      providerRefundId,
      receiptReference,
      isStructuredRazorpayEvent,
    });
    matchedOrderIdForFail = String(order._id);
    matchedOrderNumberForFail = order.orderNumber || null;

    if (currency !== 'INR' || (orderEntityCurrency && orderEntityCurrency !== 'INR')) {
      throw new PaymentError(
        400,
        `Currency mismatch: expected INR, received "${String(currency || orderEntityCurrency || 'missing')}".`,
        'CURRENCY_MISMATCH'
      );
    }

    const expectedPaise = toPaise(Number(order.totalAmount || 0));
    const isRefundWebhookStatus = [
      'refunded',
      'refund_pending',
      'refund_processing',
      'refund_failed',
    ].includes(status);
    if (!isRefundWebhookStatus) {
      if (amountPaise === null || !Number.isFinite(amountPaise) || amountPaise !== expectedPaise) {
        throw new PaymentError(
          400,
          `Payment amount mismatch against order total (expected ${expectedPaise} paise, received ${String(amountPaise)} paise).`,
          'AMOUNT_MISMATCH'
        );
      }
      if (matchedAttempt?.amountPaise && matchedAttempt.amountPaise !== amountPaise) {
        throw new PaymentError(
          400,
          'Webhook amount does not match targeted payment attempt amount.',
          'ATTEMPT_AMOUNT_MISMATCH'
        );
      }
    }

    const processedGatewayIds: string[] = Array.isArray(order.paymentGateway?.processedEventIds)
      ? order.paymentGateway.processedEventIds
      : [];
    if (processedGatewayIds.includes(normalizedEventId)) {
      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: 'duplicate',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: 'Event ID already recorded on target order paymentGateway.processedEventIds.',
      });
      return {
        duplicate: true,
        ignoredOutOfOrder: false,
        processingStatus: 'duplicate',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order,
      };
    }

    const executePersist = async (fn: () => Promise<any>) => {
      if (deps?.persistWebhookOrderUpdate) {
        return await deps.persistWebhookOrderUpdate(fn);
      }
      return await fn();
    };

    // --- REFUND WEBHOOK LIFECYCLE SYNC (Pending / Processing / Failed / Verified Settlement) ---
    if (status === 'refund_pending' || status === 'refund_processing') {
      const targetStage = status === 'refund_processing' ? 'Processing' : 'Pending';
      const refId = String(providerRefundId || providerPaymentId || normalizedEventId).trim();
      const progRes = await executePersist(() =>
        applyGatewayRefundProgressAtomic({
          orderId: String(order._id),
          providerRefundRef: refId,
          receiptReference,
          nextStatus: targetStage,
          providerRefundStatus: status === 'refund_processing' ? 'processing' : 'pending',
          amountPaise,
          actorId: 'gateway_webhook',
          actorRole: 'system',
          source: 'gateway_webhook',
          eventId: normalizedEventId,
          note: reason || `Verified gateway webhook (${rawEventName}) reported refund ${targetStage.toLowerCase()}.`,
        })
      );

      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: progRes.ignoredOutOfOrder
          ? 'ignored_out_of_order'
          : progRes.duplicate
            ? 'duplicate'
            : 'processed',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: progRes.ignoredOutOfOrder
          ? `Refund ${rawEventName} ignored cleanly (refund already completed or closed).`
          : `Processed refund progress webhook (${rawEventName} -> ${targetStage}).`,
      });
      return {
        duplicate: Boolean(progRes.duplicate),
        ignoredOutOfOrder: Boolean(progRes.ignoredOutOfOrder),
        processingStatus: progRes.ignoredOutOfOrder
          ? 'ignored_out_of_order'
          : progRes.duplicate
            ? 'duplicate'
            : 'processed',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: progRes.order,
      };
    }

    if (status === 'refund_failed') {
      const refId = String(providerRefundId || providerPaymentId || normalizedEventId).trim();
      const failRes = await executePersist(() =>
        applyGatewayRefundFailureAtomic({
          orderId: String(order._id),
          providerRefundRef: refId,
          receiptReference,
          amountPaise,
          failureReason: reason || 'Payment gateway reported refund failure.',
          actorId: 'gateway_webhook',
          actorRole: 'system',
          source: 'gateway_webhook',
          eventId: normalizedEventId,
        })
      );

      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: failRes.ignoredOutOfOrder
          ? 'ignored_out_of_order'
          : failRes.duplicate
            ? 'duplicate'
            : 'processed',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: failRes.ignoredOutOfOrder
          ? `Late ${rawEventName} webhook ignored safely (refund already settled).`
          : `Recorded verified refund failure (${rawEventName}).`,
      });
      return {
        duplicate: Boolean(failRes.duplicate),
        ignoredOutOfOrder: Boolean(failRes.ignoredOutOfOrder),
        processingStatus: failRes.ignoredOutOfOrder
          ? 'ignored_out_of_order'
          : failRes.duplicate
            ? 'duplicate'
            : 'processed',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: failRes.order,
      };
    }

    if (status === 'refunded') {
      const ref = String(providerRefundId || providerPaymentId || normalizedEventId).trim();
      const useSuccessfulLabel =
        order.paymentMethod === 'online' || isStructuredRazorpayEvent;
      const settleRes = await executePersist(() =>
        applyVerifiedGatewayRefundSettlement({
          orderId: String(order._id),
          providerRefundRef: ref,
          receiptReference,
          amountPaise,
          currency,
          actorId: 'gateway_webhook',
          actorRole: 'system',
          completedStatus: useSuccessfulLabel ? 'Successful' : 'Processed',
          source: 'gateway_webhook',
          eventId: normalizedEventId,
          note: reason || 'Verified payment gateway refund confirmation webhook',
          safeProviderDetails: {
            source: 'gateway_webhook',
            providerKey,
            refundId: providerRefundId || ref,
            eventId: normalizedEventId,
            transactionId: providerPaymentId || null,
            amount: amountPaise ? fromPaise(amountPaise) : null,
            currency,
            status: 'processed',
          },
        })
      );

      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: settleRes.duplicate ? 'duplicate' : 'processed',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: settleRes.duplicate
          ? `Duplicate refund settlement webhook ignored safely (${rawEventName}).`
          : `Processed verified refund webhook (${rawEventName}).`,
      });
      return {
        duplicate: Boolean(settleRes.duplicate),
        ignoredOutOfOrder: false,
        processingStatus: settleRes.duplicate ? 'duplicate' : 'processed',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: settleRes.order,
      };
    }

    // --- ALREADY PAID / REFUNDED CROSS-DELIVERY IDEMPOTENCY & OUT-OF-ORDER PROTECTION ---
    if (['paid', 'refunded'].includes(order.paymentStatus)) {
      if (status === 'paid' || status === 'captured') {
        const samePayment =
          (providerPaymentId &&
            (order.paymentGateway?.providerPaymentId === providerPaymentId ||
              order.paymentReference === providerPaymentId)) ||
          (!providerPaymentId &&
            providerOrderId &&
            order.paymentGateway?.providerOrderId === providerOrderId);

        if (!samePayment) {
          throw new PaymentError(
            409,
            'Order payment is already settled under a different provider payment reference.',
            'CONFLICTING_PAYMENT_ID'
          );
        }

        if (order.paymentGateway) {
          await Order.updateOne(
            { _id: order._id },
            { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
          );
        }
        await finalizePaymentWebhookClaim({
          providerKey,
          eventId: normalizedEventId,
          claimToken,
          processingStatus: 'duplicate',
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
          note: `Order already paid under same transaction; ${rawEventName} acknowledged idempotently without duplicate notifications.`,
        });
        return {
          duplicate: true,
          ignoredOutOfOrder: false,
          processingStatus: 'duplicate',
          eventId: normalizedEventId,
          eventType: rawEventName,
          order,
        };
      }

      if (['failed', 'cancelled', 'expired', 'processing', 'authorized'].includes(status)) {
        if (order.paymentGateway) {
          await Order.updateOne(
            { _id: order._id },
            { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
          );
        }
        await finalizePaymentWebhookClaim({
          providerKey,
          eventId: normalizedEventId,
          claimToken,
          processingStatus: 'ignored_out_of_order',
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
          note: `Delayed "${rawEventName}" ignored because order payment is already "${order.paymentStatus}".`,
        });
        return {
          duplicate: false,
          ignoredOutOfOrder: true,
          processingStatus: 'ignored_out_of_order',
          eventId: normalizedEventId,
          eventType: rawEventName,
          order,
        };
      }
    }

    // --- TERMINAL FAILED ORDER GUARD ---
    if (order.paymentStatus === 'failed') {
      if (status === 'failed' || status === 'cancelled' || status === 'expired') {
        if (order.paymentGateway) {
          await Order.updateOne(
            { _id: order._id },
            { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
          );
        }
        await finalizePaymentWebhookClaim({
          providerKey,
          eventId: normalizedEventId,
          claimToken,
          processingStatus: 'ignored_out_of_order',
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
          note: `Order payment already marked failed; repeated "${rawEventName}" ignored without re-restocking.`,
        });
        return {
          duplicate: false,
          ignoredOutOfOrder: true,
          processingStatus: 'ignored_out_of_order',
          eventId: normalizedEventId,
          eventType: rawEventName,
          order,
        };
      }
      if (status === 'paid' || status === 'captured') {
        const ref = String(providerPaymentId || normalizedEventId);
        const flagged = await executePersist(() =>
          flagLateCaptureOnIneligibleOrder({
            order,
            providerOrderId,
            providerPaymentId: ref,
            method,
            source: 'provider_webhook',
            reason: `Gateway reported captured payment (${rawEventName}) after order payment had already permanently failed.`,
          })
        );
        if (order.paymentGateway) {
          await Order.updateOne(
            { _id: order._id },
            { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
          );
        }
        await finalizePaymentWebhookClaim({
          providerKey,
          eventId: normalizedEventId,
          claimToken,
          processingStatus: 'processed',
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
          note: `Late captured webhook recorded under provider_discrepancy reconciliation on failed order.`,
        });
        return {
          duplicate: false,
          ignoredOutOfOrder: false,
          processingStatus: 'processed',
          eventId: normalizedEventId,
          eventType: rawEventName,
          order: flagged,
        };
      }
    }

    const business = await Business.findById(String(order.business)).lean();
    const isSupersededAttempt = Boolean(
      order.paymentGateway?.activeProviderOrderId &&
        providerOrderId &&
        order.paymentGateway.activeProviderOrderId !== providerOrderId &&
        status !== 'paid' &&
        status !== 'captured'
    );

    // --- SUPERSEDED OLD ATTEMPT LATE AUTH / FAILURE EVENTS ---
    if (isSupersededAttempt && order.paymentStatus === 'pending') {
      const now = new Date();
      const updatedOldAttempts = clonePlainAttempts(order.paymentGateway?.attempts).map((a: any) =>
        a.providerOrderId === providerOrderId && a.status !== 'successful'
          ? {
              ...a,
              status: status === 'processing' ? 'processing' : status,
              ...(providerPaymentId ? { providerPaymentId } : {}),
              ...(method ? { providerMethod: method } : {}),
              ...(reason ? { failureReason: reason } : {}),
              updatedAt: now,
            }
          : a
      );
      const updated = await executePersist(() =>
        Order.findOneAndUpdate(
          { _id: order._id, paymentStatus: 'pending' },
          {
            $set: { 'paymentGateway.attempts': updatedOldAttempts },
            $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId },
          },
          { returnDocument: 'after' }
        )
      );
      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: 'ignored_out_of_order',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: `Late "${rawEventName}" for superseded attempt (${providerOrderId}) ignored safely without disrupting active session.`,
      });
      return {
        duplicate: false,
        ignoredOutOfOrder: true,
        processingStatus: 'ignored_out_of_order',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: updated || order,
      };
    }

    // --- AUTHORIZATION / PROCESSING EVENT (NEVER marks order paid) ---
    if ((status === 'authorized' || status === 'processing') && order.paymentStatus === 'pending') {
      const targetGwStatus = status === 'authorized' ? 'authorized' : 'processing';
      const now = new Date();
      const updated = await executePersist(async () => {
        const nextAttempts = Array.isArray(order.paymentGateway?.attempts)
          ? clonePlainAttempts(order.paymentGateway.attempts).map((a: any) =>
              (!providerOrderId || a.providerOrderId === providerOrderId) &&
              a.status !== 'successful'
                ? {
                    ...a,
                    status: targetGwStatus,
                    ...(providerPaymentId ? { providerPaymentId } : {}),
                    ...(method ? { providerMethod: method } : {}),
                    updatedAt: now,
                  }
                : a
            )
          : undefined;
        return await Order.findOneAndUpdate(
          { _id: order._id, paymentStatus: 'pending' },
          {
            $set: {
              ...(order.paymentGateway
                ? {
                    'paymentGateway.status': targetGwStatus,
                    ...(providerPaymentId ? { 'paymentGateway.providerPaymentId': providerPaymentId } : {}),
                    ...(method ? { 'paymentGateway.providerMethod': method } : {}),
                    ...(nextAttempts ? { 'paymentGateway.attempts': nextAttempts } : {}),
                  }
                : {}),
            },
            ...(order.paymentGateway
              ? { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
              : {}),
          },
          { returnDocument: 'after' }
        );
      });
      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: 'processed',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: `${rawEventName} recorded as ${targetGwStatus} (paymentStatus remains pending until capture).`,
      });
      await recordPaymentAudit({
        actor: 'gateway_webhook',
        actorRole: 'system',
        action: 'payment_webhook.payment_authorized',
        targetId: String(order._id),
        details: {
          orderNumber: order.orderNumber,
          eventId: normalizedEventId,
          providerOrderId,
          providerPaymentId,
          method,
          gatewayStatus: targetGwStatus,
        },
      });
      return {
        duplicate: false,
        ignoredOutOfOrder: false,
        processingStatus: 'processed',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: updated || order,
      };
    }

    // --- CAPTURED / ORDER.PAID EVENT ---
    if (status === 'paid' || status === 'captured') {
      if (['Cancelled', 'Rejected'].includes(order.orderStatus)) {
        const ref = String(providerPaymentId || normalizedEventId);
        const flagged = await executePersist(() =>
          flagLateCaptureOnIneligibleOrder({
            order,
            providerOrderId,
            providerPaymentId: ref,
            method,
            source: 'provider_webhook',
            reason: `Gateway captured payment (${rawEventName}) after order #${order.orderNumber} was marked ${order.orderStatus.toLowerCase()}.`,
          })
        );
        if (order.paymentGateway) {
          await Order.updateOne(
            { _id: order._id },
            { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
          );
        }
        await finalizePaymentWebhookClaim({
          providerKey,
          eventId: normalizedEventId,
          claimToken,
          processingStatus: 'processed',
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
          note: `Late captured webhook preserved under paid_after_cancellation reconciliation on ${order.orderStatus} order.`,
        });
        return {
          duplicate: false,
          ignoredOutOfOrder: false,
          processingStatus: 'processed',
          eventId: normalizedEventId,
          eventType: rawEventName,
          order: flagged,
        };
      }

      const now = new Date();
      const ref = String(providerPaymentId || normalizedEventId);
      const commissionRule = await resolveCommissionAndPayoutConfig(business);
      const financialSnapshot = !order.financialSnapshot
        ? buildOrderFinancialSnapshot({
            subtotal: Number(order.subtotal || 0),
            discount: Number(order.discount || 0),
            taxAmount: Number(order.taxAmount || 0),
            deliveryFee: Number(order.deliveryFee || 0),
            totalAmount: Number(order.totalAmount || 0),
            commissionRule,
          })
        : null;

      const updatedGatewaySet: Record<string, any> = {};
      if (order.paymentGateway) {
        updatedGatewaySet['paymentGateway.status'] = 'successful';
        updatedGatewaySet['paymentGateway.activeProviderOrderId'] = null;
        updatedGatewaySet['paymentGateway.activeSessionExpiresAt'] = null;
        if (providerOrderId) updatedGatewaySet['paymentGateway.providerOrderId'] = providerOrderId;
        updatedGatewaySet['paymentGateway.providerPaymentId'] = ref;
        if (method) updatedGatewaySet['paymentGateway.providerMethod'] = method;
        updatedGatewaySet['paymentGateway.verifiedAt'] = now;
        updatedGatewaySet['paymentGateway.verifiedSource'] = 'provider_webhook';
        updatedGatewaySet['paymentGateway.lastError'] = '';
        if (Array.isArray(order.paymentGateway.attempts)) {
          updatedGatewaySet['paymentGateway.attempts'] = clonePlainAttempts(
            order.paymentGateway.attempts
          ).map((a: any) =>
            !providerOrderId || a.providerOrderId === providerOrderId
              ? {
                  ...a,
                  status: 'successful',
                  providerPaymentId: ref,
                  providerMethod: method || a.providerMethod || '',
                  failureReason: '',
                  updatedAt: now,
                  completedAt: now,
                }
              : a
          );
        }
      }

      const updated = await executePersist(() =>
        runWithOptionalMongoTransaction(async (session) => {
          return await Order.findOneAndUpdate(
            { _id: order._id, paymentStatus: 'pending' },
            {
              $set: {
                paymentStatus: 'paid',
                capturedAmount: fromPaise(amountPaise!),
                paymentReference: ref,
                paymentConfirmedBy: 'gateway_webhook',
                paymentConfirmedAt: now,
                ...updatedGatewaySet,
                ...(financialSnapshot ? { financialSnapshot } : {}),
              },
              ...(order.paymentGateway
                ? { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
                : {}),
              $push: {
                paymentHistory: {
                  previousStatus: 'pending',
                  newStatus: 'paid',
                  actor: 'gateway_webhook',
                  actorRole: 'system',
                  method: order.paymentMethod,
                  amount: fromPaise(amountPaise!),
                  currency,
                  reference: ref,
                  reason: `Verified gateway ${rawEventName} webhook${method ? ` (${method})` : ''}`,
                  timestamp: now,
                },
              },
            },
            { returnDocument: 'after', ...(session ? { session } : {}) }
          );
        })
      );

      if (!updated) {
        const fresh = await Order.findById(String(order._id));
        if (
          fresh?.paymentStatus === 'paid' &&
          (fresh.paymentReference === ref || fresh.paymentGateway?.providerPaymentId === ref)
        ) {
          await finalizePaymentWebhookClaim({
            providerKey,
            eventId: normalizedEventId,
            claimToken,
            processingStatus: 'duplicate',
            orderId: String(order._id),
            orderNumber: order.orderNumber,
            paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
            note: 'Order already marked paid concurrently with identical payment reference.',
          });
          return {
            duplicate: true,
            ignoredOutOfOrder: false,
            processingStatus: 'duplicate',
            eventId: normalizedEventId,
            eventType: rawEventName,
            order: fresh,
          };
        }
        throw new PaymentError(
          409,
          'Order payment state changed concurrently before webhook update.',
          'CONCURRENT_WEBHOOK_CONFLICT'
        );
      }

      await recordVerifiedOrderCommissionOnce(updated, {
        actorId: 'gateway_webhook',
        actorRole: 'system',
        providerEventId: normalizedEventId,
      });

      try {
        const { processOrderLoyaltyAndReferralOnStateChange } = await import('./referral.service.js');
        await processOrderLoyaltyAndReferralOnStateChange({
          order: updated,
          actorId: 'gateway_webhook',
          actorRole: 'system',
        });
      } catch (loyaltyErr) {
        console.warn('[Loyalty Hook Warning]:', loyaltyErr);
      }

      try {
        await Promise.all([
          ensureOrderInvoiceDocument(updated, {
            actorId: 'gateway_webhook',
            actorRole: 'system',
          }),
          ensureOrderPaymentReceiptDocument(updated, {
            actorId: 'gateway_webhook',
            actorRole: 'system',
          }),
        ]);
      } catch (docErr) {
        console.warn('[Document Warning] Webhook payment captured, failed issuing receipt/invoice:', docErr);
      }

      await sendPaymentNotifications({
        order: updated,
        business,
        customerTitle: `Payment Confirmed: Order #${updated.orderNumber}`,
        customerMessage: `Payment of ₹${Number(updated.totalAmount || 0).toFixed(2)} confirmed via gateway (Ref: ${ref}).`,
        merchantTitle: `Online Payment Received: Order #${updated.orderNumber}`,
        merchantMessage: `Online payment for order #${updated.orderNumber} was confirmed via gateway.`,
      });

      await recordPaymentAudit({
        actor: 'gateway_webhook',
        actorRole: 'system',
        action: 'payment_webhook.payment_captured',
        targetId: String(updated._id),
        details: {
          orderNumber: updated.orderNumber,
          eventId: normalizedEventId,
          eventType: rawEventName,
          providerOrderId,
          providerPaymentId: ref,
          amount: updated.totalAmount,
          method,
        },
      });

      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: 'processed',
        orderId: String(updated._id),
        orderNumber: updated.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: `Order payment confirmed via verified "${rawEventName}" webhook.`,
      });

      return {
        duplicate: false,
        ignoredOutOfOrder: false,
        processingStatus: 'processed',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: updated,
      };
    }

    // --- FAILED / CANCELLED / EXPIRED PAYMENT WEBHOOK ---
    if ((status === 'failed' || status === 'cancelled' || status === 'expired') && order.paymentStatus === 'pending') {
      const now = new Date();
      const ref = String(providerPaymentId || normalizedEventId);
      const failReason = formatCustomerFriendlyPaymentError(reason, `Gateway reported ${status} payment`);
      const attemptsArr: any[] = Array.isArray(order.paymentGateway?.attempts)
        ? [...order.paymentGateway.attempts]
        : [];
      const maxAttempts = order.paymentGateway?.maxAttempts || resolveConfiguredMaxAttempts();
      const isPermanentFail =
        (status === 'failed' || status === 'expired') &&
        (!order.paymentGateway || attemptsArr.length >= maxAttempts);

      const nextPgSet: Record<string, any> = {};
      if (order.paymentGateway) {
        nextPgSet['paymentGateway.status'] = status;
        nextPgSet['paymentGateway.activeProviderOrderId'] = null;
        nextPgSet['paymentGateway.activeSessionExpiresAt'] = null;
        nextPgSet['paymentGateway.lastError'] = failReason;
        if (Array.isArray(order.paymentGateway.attempts)) {
          nextPgSet['paymentGateway.attempts'] = clonePlainAttempts(
            order.paymentGateway.attempts
          ).map((a: any) =>
            !providerOrderId || a.providerOrderId === providerOrderId
              ? {
                  ...a,
                  status,
                  ...(providerPaymentId ? { providerPaymentId } : {}),
                  ...(method ? { providerMethod: method } : {}),
                  failureReason: failReason,
                  updatedAt: now,
                }
              : a
          );
        }
      }

      const updated = await executePersist(() =>
        Order.findOneAndUpdate(
          { _id: order._id, paymentStatus: 'pending' },
          {
            $set: {
              ...(isPermanentFail ? { paymentStatus: 'failed', paymentReference: ref } : {}),
              ...nextPgSet,
            },
            ...(order.paymentGateway
              ? { $addToSet: { 'paymentGateway.processedEventIds': normalizedEventId } }
              : {}),
            $push: {
              paymentHistory: {
                previousStatus: 'pending',
                newStatus: isPermanentFail ? 'failed' : 'pending',
                actor: 'gateway_webhook',
                actorRole: 'system',
                method: order.paymentMethod,
                amount: fromPaise(amountPaise!),
                currency,
                reference: ref,
                reason: `${failReason}${isPermanentFail && order.paymentGateway ? ' (max attempts reached)' : ''}`,
                timestamp: now,
              },
            },
          },
          { returnDocument: 'after' }
        )
      );

      if (isPermanentFail && updated && updated.orderStatus !== 'Completed') {
        try {
          await restockOrderInventoryOnce({
            orderId: String(updated._id),
            movementType: 'payment_failure_restock',
            reason: failReason,
            actorId: 'gateway_webhook',
            actorRole: 'system',
          });
        } catch (restockErr) {
          console.error(`[Webhook Failure Restock Warning] Order ${updated._id}:`, restockErr);
        }
        await sendPaymentNotifications({
          order: updated,
          business,
          customerTitle: `Payment Failed: Order #${updated.orderNumber}`,
          customerMessage: `${failReason} Reserved items for order #${updated.orderNumber} have been released.`,
        });
        await notifySuperAdminsPlatformOrderAlert({
          orderId: String(updated._id),
          businessId: String(updated.business || ''),
          orderNumber: String(updated.orderNumber),
          title: `Platform Alert: Webhook Payment Failure #${updated.orderNumber}`,
          message: `Verified gateway webhook reported terminal failure for order #${updated.orderNumber}: ${failReason}`,
          eventSubKey: `webhook_payment_failed_${normalizedEventId}`,
          metadata: { paymentStatus: 'failed' },
        });
      } else if (status === 'failed' && updated) {
        await sendPaymentNotifications({
          order: updated,
          business,
          customerTitle: `Payment Attempt Failed: Order #${updated.orderNumber}`,
          customerMessage: `${failReason} You can retry online payment safely from Order #${updated.orderNumber}.`,
        });
      }

      await recordPaymentAudit({
        actor: 'gateway_webhook',
        actorRole: 'system',
        action: isPermanentFail
          ? 'payment_webhook.payment_failed_terminal'
          : 'payment_webhook.attempt_failed_retryable',
        targetId: String(order._id),
        details: {
          orderNumber: order.orderNumber,
          eventId: normalizedEventId,
          eventType: rawEventName,
          providerOrderId,
          providerPaymentId: ref,
          permanent: isPermanentFail,
        },
      });

      await finalizePaymentWebhookClaim({
        providerKey,
        eventId: normalizedEventId,
        claimToken,
        processingStatus: 'processed',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        paymentAttemptNumber: matchedAttempt?.attemptNumber ?? null,
        note: isPermanentFail
          ? `Recorded terminal payment failure (${rawEventName}) and released inventory.`
          : `Recorded retryable payment attempt failure (${rawEventName}); order remains pending for retry.`,
      });

      return {
        duplicate: false,
        ignoredOutOfOrder: false,
        processingStatus: 'processed',
        eventId: normalizedEventId,
        eventType: rawEventName,
        order: updated || order,
      };
    }

    throw new PaymentError(
      400,
      `Unsupported or invalid gateway payment status "${String(status)}".`,
      'UNSUPPORTED_PAYMENT_STATUS'
    );
  } catch (err: any) {
    const isClientErr = err instanceof PaymentError && err.statusCode < 500;
    const isUnmatched = err instanceof PaymentError && err.code === 'UNMATCHED_ORDER';
    await failPaymentWebhookClaim({
      providerKey,
      eventId: normalizedEventId,
      claimToken,
      processingStatus: isUnmatched ? 'unmatched' : 'failed',
      retryable: !isClientErr,
      errorCode: err instanceof PaymentError ? err.code : 'WEBHOOK_DB_ERROR',
      errorMessage: err?.message || 'Unexpected webhook processing error.',
      orderId: matchedOrderIdForFail,
      orderNumber: matchedOrderNumberForFail,
    });
    if (isUnmatched) {
      await recordPaymentAudit({
        actor: 'gateway_webhook',
        actorRole: 'system',
        action: 'payment_webhook.unmatched_quarantined',
        targetId: normalizedEventId,
        details: {
          eventType: rawEventName,
          providerKey,
          providerOrderId: providerOrderId || null,
          providerPaymentId: providerPaymentId || null,
        },
      });
    }
    if (err instanceof PaymentError) {
      throw err;
    }
    throw new PaymentError(
      500,
      'Transient webhook database processing failure; delivery can be safely retried.',
      'WEBHOOK_PROCESSING_FAILED'
    );
  }
}
