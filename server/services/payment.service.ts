import crypto from 'crypto';
import { Business, Order } from '../db/db.js';
import { PaymentStatus } from '../models/Order.js';
import { isAdminRole } from '../middleware/rbac.js';
import { restockOrderInventoryOnce } from './inventory.service.js';
import {
  buildOrderFinancialSnapshot,
  fromPaise,
  resolveCommissionAndPayoutConfig,
  toPaise,
} from './earnings.service.js';

export class PaymentError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'PaymentError';
    this.statusCode = statusCode;
  }
}

export const SUPPORTED_OFFLINE_METHODS = ['cod', 'pay_at_store'] as const;

const PAYMENT_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ['paid', 'failed'],
  paid: ['refunded'],
  failed: [],
  refunded: [],
};

export function isOnlineGatewayConfigured(): boolean {
  return Boolean(
    process.env.PAYMENT_GATEWAY_KEY?.trim() &&
      process.env.PAYMENT_WEBHOOK_SECRET?.trim()
  );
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
  reference?: unknown;
  reason?: unknown;
}

/**
 * Confirms an offline payment (Cash on Delivery or Pay at Store) after authorized collection.
 * Rejects online payment methods, duplicate confirmations, and failed/refunded payments.
 */
export async function confirmOfflinePayment(input: ConfirmOfflinePaymentInput) {
  const order = await loadOrderAndAuthorizeMerchantOrAdmin(
    input.orderId,
    input.actorId,
    input.actorRole
  );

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

  if (order.paymentStatus === 'paid') {
    throw new PaymentError(400, 'Order payment has already been confirmed.');
  }

  if (order.paymentStatus === 'failed' || order.paymentStatus === 'refunded') {
    throw new PaymentError(
      400,
      `Cannot mark a ${order.paymentStatus} payment as paid.`
    );
  }

  const cleanReference =
    typeof input.reference === 'string' && input.reference.trim()
      ? input.reference.trim().slice(0, 120)
      : '';
  const cleanReason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim().slice(0, 300)
      : order.paymentMethod === 'cod'
      ? 'Cash on Delivery collection confirmed'
      : 'Pay at Store counter payment received';

  const now = new Date();
  const backfillSnapshot = !order.financialSnapshot
    ? buildOrderFinancialSnapshot({
        subtotal: Number(order.subtotal || 0),
        discount: Number(order.discount || 0),
        taxAmount: Number(order.taxAmount || 0),
        deliveryFee: Number(order.deliveryFee || 0),
        totalAmount: Number(order.totalAmount || 0),
        commissionRule: await resolveCommissionAndPayoutConfig(
          await Business.findById(order.business).lean()
        ),
      })
    : null;

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, paymentStatus: 'pending' },
    {
      $set: {
        paymentStatus: 'paid',
        paymentConfirmedBy: input.actorId,
        paymentConfirmedAt: now,
        ...(cleanReference ? { paymentReference: cleanReference } : {}),
        ...(backfillSnapshot ? { financialSnapshot: backfillSnapshot } : {}),
      },
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: 'paid',
          actor: input.actorId,
          actorRole: input.actorRole,
          method: order.paymentMethod,
          amount: order.totalAmount,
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
    throw new PaymentError(409, 'Payment status was concurrently updated. Please refresh.');
  }

  return updated;
}

export interface UpdatePaymentOutcomeInput {
  orderId: string;
  actorId: string;
  actorRole: string;
  targetStatus: 'failed' | 'refunded';
  reason?: unknown;
  reference?: unknown;
  refundAmount?: unknown;
}

/**
 * Transitions an order payment to 'failed' (from 'pending') or applies a full/partial refund (from 'paid').
 */
export async function updatePaymentOutcome(input: UpdatePaymentOutcomeInput) {
  const order = await loadOrderAndAuthorizeMerchantOrAdmin(
    input.orderId,
    input.actorId,
    input.actorRole
  );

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

    const updated = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: currentStatus },
      {
        $set: {
          paymentStatus: 'failed',
          ...(cleanReference ? { paymentReference: cleanReference } : {}),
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
            timestamp: new Date(),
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

  const updated = await Order.findOneAndUpdate(
    refundFilter,
    {
      $set: {
        paymentStatus: nextPaymentStatus,
        refundedAmount: nextRefundedTotalRupees,
        ...(cleanReference ? { paymentReference: cleanReference } : {}),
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
          timestamp: new Date(),
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new PaymentError(409, 'Payment status or refunded amount was concurrently modified. Please refresh.');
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
 * Online payment webhook entry point.
 * Rejects all requests with 503 when no real payment gateway is configured.
 */
export async function handleOnlinePaymentWebhook(params: {
  rawBody: string;
  signatureHeader?: string;
  event?: Record<string, any>;
}) {
  if (!isOnlineGatewayConfigured()) {
    throw new PaymentError(
      503,
      'Online payment gateway is not configured on this server. Webhook confirmation is disabled.'
    );
  }

  const secret = process.env.PAYMENT_WEBHOOK_SECRET!.trim();
  if (!verifyWebhookSignature(params.rawBody, params.signatureHeader || '', secret)) {
    throw new PaymentError(401, 'Invalid payment webhook signature.');
  }

  const event = params.event;
  if (!event || typeof event !== 'object') {
    throw new PaymentError(400, 'Invalid webhook payload.');
  }

  const { eventId, orderId, status, amount, currency, transactionId } = event;
  if (typeof orderId !== 'string' || !orderId.trim() || typeof eventId !== 'string' || !eventId.trim()) {
    throw new PaymentError(400, 'Webhook payload must include orderId and eventId.');
  }

  const order = await Order.findById(orderId.trim());
  if (!order) {
    throw new PaymentError(404, 'Order not found for webhook event.');
  }

  // Idempotency: ignore duplicate webhook delivery for an already-processed eventId/transactionId
  const alreadyProcessed = (order.paymentHistory || []).some(
    (entry: any) => entry.reference && (entry.reference === eventId || entry.reference === transactionId)
  );
  if (alreadyProcessed) {
    return { duplicate: true, order };
  }

  if (currency !== 'INR') {
    throw new PaymentError(400, `Currency mismatch: expected INR, received ${String(currency)}.`);
  }

  if (typeof amount !== 'number' || Math.abs(amount - order.totalAmount) > 0.01) {
    throw new PaymentError(400, 'Payment amount mismatch against order total.');
  }

  if (status === 'paid' || status === 'captured') {
    if (order.paymentStatus !== 'pending') {
      throw new PaymentError(400, `Cannot mark ${order.paymentStatus} payment as paid.`);
    }
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: 'pending' },
      {
        $set: {
          paymentStatus: 'paid',
          paymentReference: String(transactionId || eventId),
          paymentConfirmedBy: 'gateway_webhook',
          paymentConfirmedAt: new Date(),
          ...(!order.financialSnapshot
            ? {
                financialSnapshot: buildOrderFinancialSnapshot({
                  subtotal: Number(order.subtotal || 0),
                  discount: Number(order.discount || 0),
                  taxAmount: Number(order.taxAmount || 0),
                  deliveryFee: Number(order.deliveryFee || 0),
                  totalAmount: Number(order.totalAmount || 0),
                  commissionRule: await resolveCommissionAndPayoutConfig(
                    await Business.findById(order.business).lean()
                  ),
                }),
              }
            : {}),
        },
        $push: {
          paymentHistory: {
            previousStatus: 'pending',
            newStatus: 'paid',
            actor: 'gateway_webhook',
            actorRole: 'system',
            method: order.paymentMethod,
            amount,
            currency,
            reference: String(transactionId || eventId),
            reason: 'Verified gateway payment webhook',
            timestamp: new Date(),
          },
        },
      },
      { returnDocument: 'after' }
    );
    if (updated && updated.orderStatus !== 'Completed') {
      try {
        await restockOrderInventoryOnce({
          orderId: String(updated._id),
          movementType: 'payment_failure_restock',
          reason: 'Gateway reported failed payment',
          actorId: 'gateway_webhook',
          actorRole: 'system',
        });
      } catch (restockErr) {
        console.error(`[Webhook Failure Restock Warning] Order ${updated._id}:`, restockErr);
      }
    }
    return { duplicate: false, order: updated };
  }

  if (status === 'failed' && order.paymentStatus === 'pending') {
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: 'pending' },
      {
        $set: { paymentStatus: 'failed', paymentReference: String(transactionId || eventId) },
        $push: {
          paymentHistory: {
            previousStatus: 'pending',
            newStatus: 'failed',
            actor: 'gateway_webhook',
            actorRole: 'system',
            method: order.paymentMethod,
            amount,
            currency,
            reference: String(transactionId || eventId),
            reason: 'Gateway reported failed payment',
            timestamp: new Date(),
          },
        },
      },
      { returnDocument: 'after' }
    );
    if (updated && updated.orderStatus !== 'Completed') {
      try {
        await restockOrderInventoryOnce({
          orderId: String(updated._id),
          movementType: 'payment_failure_restock',
          reason: 'Gateway reported failed payment',
          actorId: 'gateway_webhook',
          actorRole: 'system',
        });
      } catch (restockErr) {
        console.error(`[Webhook Failure Restock Warning] Order ${updated._id}:`, restockErr);
      }
    }
    return { duplicate: false, order: updated };
  }

  throw new PaymentError(400, `Unsupported or invalid gateway payment status "${String(status)}".`);
}
