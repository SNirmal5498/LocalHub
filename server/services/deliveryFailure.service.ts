import { AuditLog, Business, Notification, Order } from '../db/db.js';
import { isAdminRole, isDeliveryPersonRole, isMerchantRole } from '../middleware/rbac.js';
import {
  DeliveryFailureCategory,
  DeliveryFailureCode,
  DeliveryFailureStatus,
  IDeliveryFailureHistoryEntry,
  IOrderDeliveryFailure,
  ProviderCancellationStatus,
} from '../models/Order.js';
import { restockOrderInventoryOnce } from './inventory.service.js';
import { ensureRefundRequestForCancelledPaidOrderOnce } from './cancellationRefund.service.js';
import { syncOfflineCollectionCancelledIfPending } from './payment.service.js';
import { buildProviderDropoffAddress, buildProviderPickupAddress } from './deliveryProvider/helpers.js';
import {
  getActiveDeliveryProviderAdapter,
  getDeliveryProviderConfigStatus,
} from './deliveryProvider/registry.js';

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

export const DELIVERY_FAILURE_CODES: readonly DeliveryFailureCode[] = [
  'merchant_cannot_fulfil',
  'no_delivery_partner',
  'third_party_booking_failed',
  'provider_cancelled_booking',
  'customer_unavailable',
  'delivery_attempt_failed',
  'delivery_delayed',
  'provider_cannot_complete',
  'cancelled_before_dispatch',
] as const;

export const DRIVER_REPORTABLE_FAILURE_CODES: readonly DeliveryFailureCode[] = [
  'customer_unavailable',
  'delivery_attempt_failed',
  'delivery_delayed',
] as const;

export const ATTEMPT_INCREMENT_CODES = new Set<DeliveryFailureCode>([
  'customer_unavailable',
  'delivery_attempt_failed',
]);

export const FINAL_FAILURE_CODES = new Set<DeliveryFailureCode>([
  'merchant_cannot_fulfil',
  'provider_cannot_complete',
  'cancelled_before_dispatch',
]);

export const DELIVERY_FAILURE_LABELS: Record<DeliveryFailureCode, string> = {
  merchant_cannot_fulfil: 'Merchant cannot fulfil delivery',
  no_delivery_partner: 'No delivery partner available',
  third_party_booking_failed: 'Third-party delivery booking failed',
  provider_cancelled_booking: 'Delivery partner cancelled booking',
  customer_unavailable: 'Customer unavailable at delivery address',
  delivery_attempt_failed: 'Delivery attempt failed',
  delivery_delayed: 'Delivery delayed',
  provider_cannot_complete: 'Delivery partner could not complete delivery',
  cancelled_before_dispatch: 'Cancelled before dispatch',
};

export class DeliveryFailureError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'DELIVERY_FAILURE_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'DeliveryFailureError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function getConfiguredDeliveryLimits() {
  const parsedAttempts = Number(process.env.DELIVERY_MAX_ATTEMPTS || 3);
  const parsedRetries = Number(process.env.DELIVERY_MAX_RETRIES || 3);
  return {
    maxAttempts:
      Number.isFinite(parsedAttempts) && parsedAttempts >= 1 && parsedAttempts <= 10
        ? Math.floor(parsedAttempts)
        : 3,
    maxRetries:
      Number.isFinite(parsedRetries) && parsedRetries >= 1 && parsedRetries <= 10
        ? Math.floor(parsedRetries)
        : 3,
  };
}

function sanitizeSafeMessage(raw: unknown, fallback: string, maxLen = 300): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) return fallback;
  return str
    .replace(/bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/api[_-]?key\s*[:=]\s*\S+/gi, 'api_key=[REDACTED]')
    .slice(0, maxLen);
}

function validateOrderId(rawId: unknown): string {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id || !VALID_ORDER_ID_RE.test(id)) {
    throw new DeliveryFailureError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }
  return id;
}

export function validateDeliveryFailureCode(rawCode: unknown): DeliveryFailureCode {
  const normalized = typeof rawCode === 'string' ? rawCode.trim().toLowerCase() : '';
  if (!DELIVERY_FAILURE_CODES.includes(normalized as DeliveryFailureCode)) {
    throw new DeliveryFailureError(
      400,
      `Invalid delivery failure code. Expected one of: ${DELIVERY_FAILURE_CODES.join(', ')}.`,
      'INVALID_FAILURE_CODE'
    );
  }
  return normalized as DeliveryFailureCode;
}

export function serializeDeliveryFailureForCaller(
  failure: IOrderDeliveryFailure | any,
  viewer: 'customer' | 'merchant' | 'delivery' | 'admin'
) {
  if (!failure || typeof failure !== 'object') return null;

  const base = {
    status: failure.status || 'none',
    code: failure.code || null,
    codeLabel:
      failure.code && DELIVERY_FAILURE_LABELS[failure.code as DeliveryFailureCode]
        ? DELIVERY_FAILURE_LABELS[failure.code as DeliveryFailureCode]
        : '',
    category: failure.category || null,
    reason: failure.reason || '',
    note: failure.note || '',
    nextAction: failure.nextAction || '',
    attemptCount: Number(failure.attemptCount || 0),
    maxAttempts: Number(failure.maxAttempts || 3),
    retryCount: Number(failure.retryCount || 0),
    maxRetries: Number(failure.maxRetries || 3),
    canRetry: Boolean(failure.canRetry),
    requiresManualAction: Boolean(failure.requiresManualAction),
    providerCancellationStatus: failure.providerCancellationStatus || 'not_applicable',
    providerCancellationMessage: failure.providerCancellationMessage || '',
    reportedAt: failure.reportedAt || null,
    lastAttemptAt: failure.lastAttemptAt || null,
    lastRetryAt: failure.lastRetryAt || null,
    scheduledRetryFor: failure.scheduledRetryFor || null,
    resolvedAt: failure.resolvedAt || null,
    cancelledAt: failure.cancelledAt || null,
  };

  if (viewer === 'customer') {
    return {
      ...base,
      history: Array.isArray(failure.history)
        ? failure.history.slice(-10).map((entry: any) => ({
            eventType: entry.eventType,
            code: entry.code,
            category: entry.category,
            statusAfter: entry.statusAfter,
            reason: entry.reason || '',
            timestamp: entry.timestamp,
          }))
        : [],
    };
  }

  return {
    ...base,
    source: failure.source || 'system',
    reportedBy: failure.reportedBy || null,
    reportedByName: failure.reportedByName || '',
    reportedByRole: failure.reportedByRole || null,
    history: Array.isArray(failure.history) ? failure.history : [],
  };
}

async function sendDeduplicatedFailureNotifications(params: {
  order: any;
  business: any;
  customerTitle?: string;
  customerMessage?: string;
  merchantTitle?: string;
  merchantMessage?: string;
  notifyCustomer?: boolean;
  notifyMerchant?: boolean;
}) {
  const dedupeCutoff = new Date(Date.now() - 2 * 60 * 1000);
  const ops: Promise<any>[] = [];

  if (params.notifyCustomer !== false && params.customerTitle && params.customerMessage && params.order.customer) {
    ops.push(
      (async () => {
        const existing = await Notification.findOne({
          user: String(params.order.customer),
          relatedId: String(params.order._id),
          title: params.customerTitle,
          message: params.customerMessage,
          createdAt: { $gte: dedupeCutoff },
        }).lean();
        if (!existing) {
          await Notification.create({
            user: String(params.order.customer),
            title: params.customerTitle,
            message: params.customerMessage,
            type: 'order',
            relatedId: String(params.order._id),
            isRead: false,
          });
        }
      })()
    );
  }

  if (params.notifyMerchant && params.merchantTitle && params.merchantMessage && params.business?.owner) {
    ops.push(
      (async () => {
        const existing = await Notification.findOne({
          user: String(params.business.owner),
          relatedId: String(params.order._id),
          title: params.merchantTitle,
          message: params.merchantMessage,
          createdAt: { $gte: dedupeCutoff },
        }).lean();
        if (!existing) {
          await Notification.create({
            user: String(params.business.owner),
            title: params.merchantTitle,
            message: params.merchantMessage,
            type: 'order',
            relatedId: String(params.order._id),
            isRead: false,
          });
        }
      })()
    );
  }

  await Promise.allSettled(ops);
}

async function writeSafeAudit(params: {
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

export async function reportDeliveryFailureOrDelay(params: {
  orderId: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  source?: 'merchant' | 'driver' | 'admin' | 'provider_webhook' | 'provider_poll' | 'system';
  code: unknown;
  reason?: unknown;
  note?: unknown;
  scheduledRetryFor?: unknown;
}) {
  const orderId = validateOrderId(params.orderId);
  const code = validateDeliveryFailureCode(params.code);

  const isAdmin = isAdminRole(params.actorRole);
  const isMerchant = isMerchantRole(params.actorRole);
  const isDriver = isDeliveryPersonRole(params.actorRole);
  const isSystem = params.actorRole === 'system' || params.source === 'provider_webhook' || params.source === 'provider_poll';

  if (!isAdmin && !isMerchant && !isDriver && !isSystem) {
    throw new DeliveryFailureError(
      403,
      'Forbidden. Customers and unauthorized roles cannot report delivery failures directly.',
      'FORBIDDEN_ROLE'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new DeliveryFailureError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (order.deliveryType !== 'delivery') {
    throw new DeliveryFailureError(
      400,
      'Delivery failure handling only applies to delivery orders, not pickup orders.',
      'NOT_DELIVERY_ORDER'
    );
  }

  if (['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)) {
    throw new DeliveryFailureError(
      409,
      `Cannot report delivery failure or delay because order is already "${order.orderStatus}".`,
      'ORDER_TERMINAL'
    );
  }

  const business = await Business.findById(String(order.business));
  if (!business || business.isDeleted) {
    throw new DeliveryFailureError(404, 'Associated business not found.', 'BUSINESS_NOT_FOUND');
  }

  if (isMerchant && !isAdmin) {
    if (String(business.owner) !== String(params.actorId)) {
      throw new DeliveryFailureError(
        403,
        'Forbidden. You do not own the business for this order.',
        'OWNERSHIP_MISMATCH'
      );
    }
    if (business.status !== 'active') {
      throw new DeliveryFailureError(
        403,
        'Business must be active to manage order deliveries.',
        'BUSINESS_INACTIVE'
      );
    }
  } else if (isDriver && !isAdmin) {
    if (!order.deliveryAssignment || String(order.deliveryAssignment.deliveryPersonId) !== String(params.actorId)) {
      throw new DeliveryFailureError(
        403,
        'Forbidden. You can only report delivery attempts or delays for orders assigned to you.',
        'DRIVER_NOT_ASSIGNED'
      );
    }
    if (!DRIVER_REPORTABLE_FAILURE_CODES.includes(code)) {
      throw new DeliveryFailureError(
        403,
        `Delivery personnel may only report: ${DRIVER_REPORTABLE_FAILURE_CODES.join(', ')}.`,
        'DRIVER_CODE_FORBIDDEN'
      );
    }
    if (!['Ready', 'Out for Delivery'].includes(order.orderStatus)) {
      throw new DeliveryFailureError(
        409,
        `Drivers can only report delivery attempts or delays when order is Ready or Out for Delivery (currently "${order.orderStatus}").`,
        'INVALID_ORDER_STAGE_FOR_DRIVER'
      );
    }
  }

  const limits = getConfiguredDeliveryLimits();
  const prev: IOrderDeliveryFailure | null = order.deliveryFailure || null;
  const maxAttempts = prev?.maxAttempts || limits.maxAttempts;
  const maxRetries = prev?.maxRetries || limits.maxRetries;
  const existingAttemptCount = Number(prev?.attemptCount || 0);
  const existingRetryCount = Number(prev?.retryCount || 0);

  if (prev?.status === 'final_failure' && !isAdmin) {
    throw new DeliveryFailureError(
      409,
      'Delivery has already reached final failure. Please cancel the order or escalate to an administrator.',
      'ALREADY_FINAL_FAILURE'
    );
  }

  const now = new Date();
  const cleanReason = sanitizeSafeMessage(
    params.reason,
    DELIVERY_FAILURE_LABELS[code] || 'Delivery interruption reported',
    300
  );
  const cleanNote = sanitizeSafeMessage(params.note, '', 500);
  const source: IDeliveryFailureHistoryEntry['source'] =
    params.source || (isDriver ? 'driver' : isAdmin ? 'admin' : isMerchant ? 'merchant' : 'system');

  let parsedSchedule: Date | null = prev?.scheduledRetryFor || null;
  if (params.scheduledRetryFor) {
    const d = new Date(String(params.scheduledRetryFor));
    if (Number.isNaN(d.getTime())) {
      throw new DeliveryFailureError(400, 'Invalid retry schedule timestamp.', 'INVALID_RETRY_TIME');
    }
    parsedSchedule = d;
  }

  let nextCategory: DeliveryFailureCategory;
  let nextStatus: DeliveryFailureStatus;
  let nextAttemptCount = existingAttemptCount;
  let canRetry = false;
  let requiresManualAction = false;
  let nextAction = '';
  let nextOrderStatus: string | null = null;
  let eventType: IDeliveryFailureHistoryEntry['eventType'] = 'reported';

  if (code === 'delivery_delayed') {
    nextCategory = 'delayed';
    nextStatus = 'delayed';
    canRetry = existingRetryCount < maxRetries;
    requiresManualAction = false;
    nextAction =
      'Delivery is delayed. Monitor fulfilment progress or contact support if delay extends significantly.';
    eventType = 'delayed';
  } else if (FINAL_FAILURE_CODES.has(code)) {
    nextCategory = 'final';
    nextStatus = 'final_failure';
    canRetry = false;
    requiresManualAction = true;
    nextAction =
      'Final delivery failure reached. Cancel delivery to release stock and submit eligible refund, or request admin intervention.';
    eventType = 'escalated_final';
    if (order.orderStatus === 'Out for Delivery') {
      nextOrderStatus = 'Ready';
    }
  } else {
    if (ATTEMPT_INCREMENT_CODES.has(code)) {
      nextAttemptCount = existingAttemptCount + 1;
    }

    const attemptsExhausted = nextAttemptCount >= maxAttempts;
    const retriesExhausted = existingRetryCount >= maxRetries;

    if (attemptsExhausted || retriesExhausted) {
      nextCategory = 'final';
      nextStatus = 'final_failure';
      canRetry = false;
      requiresManualAction = true;
      nextAction = attemptsExhausted
        ? `Maximum delivery attempts (${maxAttempts}) reached. Merchant/Admin should cancel delivery and handle refund/restock.`
        : `Maximum delivery retries (${maxRetries}) reached. Manual merchant or admin resolution required.`;
      eventType = 'escalated_final';
    } else {
      nextCategory = 'temporary';
      nextStatus = 'temporary_failure';
      canRetry = true;
      requiresManualAction = false;
      nextAction =
        'Merchant can retry/reschedule delivery or cancel the order before further dispatch.';
      eventType = 'reported';
    }

    if (order.orderStatus === 'Out for Delivery') {
      nextOrderStatus = 'Ready';
    }
  }

  const historyEntry: IDeliveryFailureHistoryEntry = {
    eventType,
    code,
    category: nextCategory,
    statusAfter: nextStatus,
    attemptNumber: nextAttemptCount,
    retryNumber: existingRetryCount,
    actor: String(params.actorId),
    actorName: params.actorName || params.actorRole,
    actorRole: params.actorRole,
    source,
    reason: cleanReason,
    note: cleanNote,
    providerCancelStatus: prev?.providerCancellationStatus || 'not_applicable',
    timestamp: now,
  };

  const setPayload: Record<string, any> = {
    'deliveryFailure.status': nextStatus,
    'deliveryFailure.code': code,
    'deliveryFailure.category': nextCategory,
    'deliveryFailure.reason': cleanReason,
    'deliveryFailure.note': cleanNote,
    'deliveryFailure.nextAction': nextAction,
    'deliveryFailure.source': source,
    'deliveryFailure.attemptCount': nextAttemptCount,
    'deliveryFailure.maxAttempts': maxAttempts,
    'deliveryFailure.retryCount': existingRetryCount,
    'deliveryFailure.maxRetries': maxRetries,
    'deliveryFailure.canRetry': canRetry,
    'deliveryFailure.requiresManualAction': requiresManualAction,
    'deliveryFailure.providerCancellationStatus':
      prev?.providerCancellationStatus || 'not_applicable',
    'deliveryFailure.providerCancellationMessage': prev?.providerCancellationMessage || '',
    'deliveryFailure.reportedBy': prev?.reportedBy || String(params.actorId),
    'deliveryFailure.reportedByName': prev?.reportedByName || params.actorName || params.actorRole,
    'deliveryFailure.reportedByRole': prev?.reportedByRole || params.actorRole,
    'deliveryFailure.reportedAt': prev?.reportedAt || now,
    'deliveryFailure.scheduledRetryFor': parsedSchedule,
  };

  if (ATTEMPT_INCREMENT_CODES.has(code)) {
    setPayload['deliveryFailure.lastAttemptAt'] = now;
  }

  const pushPayload: Record<string, any> = {
    'deliveryFailure.history': historyEntry,
    statusHistory: {
      previousStatus: order.orderStatus,
      newStatus: nextOrderStatus || order.orderStatus,
      actor: String(params.actorId),
      actorRole: params.actorRole,
      source: source === 'provider_webhook' || source === 'provider_poll' ? 'delivery_provider' : source,
      reason: `[Delivery ${nextCategory === 'delayed' ? 'Delay' : nextStatus === 'final_failure' ? 'Final Failure' : 'Attempt Issue'}] ${DELIVERY_FAILURE_LABELS[code]}: ${cleanReason}`,
      timestamp: now,
    },
  };

  if (nextOrderStatus) {
    setPayload.orderStatus = nextOrderStatus;
  }
  setPayload.lastStatusUpdateAt = now;

  let updated: any;
  if (!prev) {
    updated = await Order.findOneAndUpdate(
      {
        _id: String(order._id),
        orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
        deliveryFailure: null,
      },
      {
        $set: {
          ...(nextOrderStatus ? { orderStatus: nextOrderStatus } : {}),
          lastStatusUpdateAt: now,
          deliveryFailure: {
            status: nextStatus,
            code,
            category: nextCategory,
            reason: cleanReason,
            note: cleanNote,
            nextAction,
            source,
            attemptCount: nextAttemptCount,
            maxAttempts,
            retryCount: existingRetryCount,
            maxRetries,
            canRetry,
            requiresManualAction,
            providerCancellationStatus: 'not_applicable',
            providerCancellationMessage: '',
            reportedBy: String(params.actorId),
            reportedByName: params.actorName || params.actorRole,
            reportedByRole: params.actorRole,
            reportedAt: now,
            lastAttemptAt: ATTEMPT_INCREMENT_CODES.has(code) ? now : null,
            lastRetryAt: null,
            scheduledRetryFor: parsedSchedule,
            resolvedAt: null,
            cancelledAt: null,
            history: [historyEntry],
          },
        },
        $push: {
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: nextOrderStatus || order.orderStatus,
            actor: String(params.actorId),
            actorRole: params.actorRole,
            source: source === 'provider_webhook' || source === 'provider_poll' ? 'delivery_provider' : source,
            reason: `[Delivery ${nextCategory === 'delayed' ? 'Delay' : nextStatus === 'final_failure' ? 'Final Failure' : 'Attempt Issue'}] ${DELIVERY_FAILURE_LABELS[code]}: ${cleanReason}`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );
  } else {
    updated = await Order.findOneAndUpdate(
      {
        _id: String(order._id),
        orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
      },
      {
        $set: setPayload,
        $push: pushPayload,
      },
      { returnDocument: 'after' }
    );
  }

  if (!updated) {
    throw new DeliveryFailureError(
      409,
      'Order changed concurrently before delivery issue could be recorded.',
      'CONCURRENT_UPDATE'
    );
  }

  await writeSafeAudit({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: nextStatus === 'delayed' ? 'order.delivery_delayed' : 'order.delivery_failure_reported',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      code,
      category: nextCategory,
      statusAfter: nextStatus,
      attemptCount: nextAttemptCount,
      retryCount: existingRetryCount,
      reason: cleanReason,
    },
  });

  const customerTitle =
    nextStatus === 'delayed'
      ? `Delivery Delayed for Order #${updated.orderNumber}`
      : nextStatus === 'final_failure'
      ? `Delivery Failed for Order #${updated.orderNumber}`
      : `Delivery Update for Order #${updated.orderNumber}`;
  const customerMessage =
    nextStatus === 'delayed'
      ? `Your delivery from ${business.name || updated.businessName} is delayed: ${cleanReason}.`
      : nextStatus === 'final_failure'
      ? `Delivery for order #${updated.orderNumber} could not be completed (${cleanReason}). ${nextAction}`
      : `Delivery attempt update for #${updated.orderNumber}: ${cleanReason}. ${nextAction}`;

  const merchantTitle =
    nextStatus === 'final_failure'
      ? `Action Required: Final Delivery Failure on #${updated.orderNumber}`
      : `Delivery Issue Reported on #${updated.orderNumber}`;
  const merchantMessage = `${DELIVERY_FAILURE_LABELS[code]}: ${cleanReason}. ${nextAction}`;

  await sendDeduplicatedFailureNotifications({
    order: updated,
    business,
    customerTitle,
    customerMessage,
    merchantTitle,
    merchantMessage,
    notifyCustomer: true,
    notifyMerchant: source === 'driver' || source === 'provider_webhook' || source === 'provider_poll' || source === 'system',
  });

  return { order: updated };
}

export async function retryFailedDelivery(params: {
  orderId: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  note?: unknown;
  scheduledRetryFor?: unknown;
  rebookThirdParty?: boolean;
  overrideLimit?: boolean;
}) {
  const orderId = validateOrderId(params.orderId);
  const isAdmin = isAdminRole(params.actorRole);
  const isMerchant = isMerchantRole(params.actorRole);

  if (!isAdmin && !isMerchant) {
    throw new DeliveryFailureError(
      403,
      'Forbidden. Only the owning merchant or an administrator can retry or reschedule delivery.',
      'FORBIDDEN_ROLE'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new DeliveryFailureError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (order.deliveryType !== 'delivery') {
    throw new DeliveryFailureError(
      400,
      'Delivery retry is only applicable to delivery orders.',
      'NOT_DELIVERY_ORDER'
    );
  }

  if (['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)) {
    throw new DeliveryFailureError(
      409,
      `Cannot retry delivery for an order in "${order.orderStatus}" status.`,
      'ORDER_TERMINAL'
    );
  }

  const business = await Business.findById(String(order.business));
  if (!business || business.isDeleted) {
    throw new DeliveryFailureError(404, 'Associated business not found.', 'BUSINESS_NOT_FOUND');
  }

  if (!isAdmin) {
    if (String(business.owner) !== String(params.actorId)) {
      throw new DeliveryFailureError(
        403,
        'Forbidden. You do not own the business associated with this order.',
        'OWNERSHIP_MISMATCH'
      );
    }
    if (business.status !== 'active') {
      throw new DeliveryFailureError(
        403,
        'Business must be active to retry deliveries.',
        'BUSINESS_INACTIVE'
      );
    }
  }

  const prev: IOrderDeliveryFailure | null = order.deliveryFailure || null;
  if (
    !prev ||
    !['temporary_failure', 'delayed', 'retry_scheduled', 'final_failure'].includes(prev.status)
  ) {
    throw new DeliveryFailureError(
      400,
      'Order does not have an active delivery failure or delay eligible for retry.',
      'NO_ACTIVE_FAILURE'
    );
  }

  const limits = getConfiguredDeliveryLimits();
  const maxRetries = prev.maxRetries || limits.maxRetries;
  const maxAttempts = prev.maxAttempts || limits.maxAttempts;
  const currentRetryCount = Number(prev.retryCount || 0);
  const cleanNote = sanitizeSafeMessage(params.note, 'Merchant initiated delivery retry', 300);
  const now = new Date();

  const canBypassLimit = Boolean(params.overrideLimit && isAdmin);
  if (
    !canBypassLimit &&
    (prev.status === 'final_failure' || currentRetryCount >= maxRetries)
  ) {
    // Ensure final failure escalation is persisted cleanly
    const escalated = await Order.findOneAndUpdate(
      { _id: String(order._id), orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] } },
      {
        $set: {
          'deliveryFailure.status': 'final_failure',
          'deliveryFailure.category': 'final',
          'deliveryFailure.canRetry': false,
          'deliveryFailure.requiresManualAction': true,
          'deliveryFailure.nextAction':
            'Maximum delivery retries reached. Cancel delivery & submit refund if paid, or use admin intervention.',
        },
        $push: {
          'deliveryFailure.history': {
            eventType: 'escalated_final',
            code: (prev.code || 'delivery_attempt_failed') as DeliveryFailureCode,
            category: 'final',
            statusAfter: 'final_failure',
            attemptNumber: Number(prev.attemptCount || 0),
            retryNumber: currentRetryCount,
            actor: String(params.actorId),
            actorName: params.actorName || params.actorRole,
            actorRole: params.actorRole,
            source: isAdmin ? 'admin' : 'merchant',
            reason: `Retry rejected: maximum retries (${maxRetries}) reached.`,
            note: cleanNote,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );

    throw new DeliveryFailureError(
      409,
      `Maximum delivery retries (${maxRetries}) reached. Escalated to final failure for manual cancellation or admin intervention.`,
      'MAX_RETRIES_EXCEEDED',
      { order: escalated || order }
    );
  }

  let parsedSchedule: Date | null = null;
  if (params.scheduledRetryFor) {
    const d = new Date(String(params.scheduledRetryFor));
    if (Number.isNaN(d.getTime())) {
      throw new DeliveryFailureError(400, 'Invalid scheduled retry time.', 'INVALID_RETRY_TIME');
    }
    parsedSchedule = d;
  }

  const nextRetryCount = currentRetryCount + 1;
  const isThirdParty =
    order.deliveryFulfillmentMode === 'third_party' ||
    Boolean(order.thirdPartyDelivery?.providerKey);

  // Never duplicate an already-active non-failed/non-cancelled third-party booking
  const activeBookingStatuses = ['booked', 'pickup_assigned', 'picked_up', 'in_transit'];
  const tpStatus = order.thirdPartyDelivery?.status;

  if (isThirdParty && (params.rebookThirdParty !== false || ['failed', 'cancelled', 'not_requested', 'quote_fetched'].includes(String(tpStatus)))) {
    if (tpStatus && activeBookingStatuses.includes(tpStatus)) {
      if (prev.code === 'customer_unavailable' || prev.code === 'delivery_attempt_failed' || prev.code === 'delivery_delayed') {
        // Active booking exists — just record rescheduled attempt cleanly without duplicate booking
        const rescheduledOrder = await Order.findOneAndUpdate(
          { _id: String(order._id) },
          {
            $set: {
              'deliveryFailure.status': 'retry_scheduled',
              'deliveryFailure.category': 'temporary',
              'deliveryFailure.retryCount': nextRetryCount,
              'deliveryFailure.canRetry': nextRetryCount < maxRetries,
              'deliveryFailure.requiresManualAction': false,
              'deliveryFailure.lastRetryAt': now,
              'deliveryFailure.scheduledRetryFor': parsedSchedule,
              'deliveryFailure.nextAction':
                'Redelivery/reschedule recorded on existing courier booking. Monitor provider updates.',
              lastStatusUpdateAt: now,
            },
            $push: {
              'deliveryFailure.history': {
                eventType: 'retry_succeeded',
                code: (prev.code || 'delivery_attempt_failed') as DeliveryFailureCode,
                category: 'temporary',
                statusAfter: 'retry_scheduled',
                attemptNumber: Number(prev.attemptCount || 0),
                retryNumber: nextRetryCount,
                actor: String(params.actorId),
                actorName: params.actorName || params.actorRole,
                actorRole: params.actorRole,
                source: isAdmin ? 'admin' : 'merchant',
                reason: `Rescheduled delivery on active booking (retry ${nextRetryCount}/${maxRetries}).`,
                note: cleanNote,
                timestamp: now,
              },
              statusHistory: {
                previousStatus: order.orderStatus,
                newStatus: order.orderStatus,
                actor: String(params.actorId),
                actorRole: params.actorRole,
                source: isAdmin ? 'admin' : 'merchant',
                reason: `Delivery retry/reschedule #${nextRetryCount}: ${cleanNote}`,
                timestamp: now,
              },
            },
          },
          { returnDocument: 'after' }
        );

        await sendDeduplicatedFailureNotifications({
          order: rescheduledOrder || order,
          business,
          customerTitle: `Delivery Rescheduled for #${order.orderNumber}`,
          customerMessage: `${business.name || order.businessName} rescheduled delivery (${cleanNote}).`,
        });

        return { order: rescheduledOrder || order, bookingAttempted: false };
      }

      throw new DeliveryFailureError(
        409,
        `Active third-party booking (${order.thirdPartyDelivery?.bookingId || tpStatus}) already exists; cannot create a duplicate booking.`,
        'DUPLICATE_THIRD_PARTY_BOOKING'
      );
    }

    const provider = getActiveDeliveryProviderAdapter();
    if (!provider) {
      throw new DeliveryFailureError(
        503,
        getDeliveryProviderConfigStatus().message,
        'PROVIDER_NOT_CONFIGURED'
      );
    }

    const pickup = buildProviderPickupAddress(business);
    const dropoff = buildProviderDropoffAddress(
      order.deliveryAddress || {},
      order.customerName,
      order.phone
    );
    const itemsCount = Array.isArray(order.items)
      ? order.items.reduce((sum: number, i: any) => sum + Number(i?.quantity || 0), 0)
      : 1;

    const svc = await provider.checkServiceability({
      pickup,
      dropoff,
      orderSubtotal: Number(order.subtotal || order.totalAmount || 0),
    });

    if (!svc.serviceable) {
      const willEscalate = !canBypassLimit && nextRetryCount >= maxRetries;
      const failedRetryStatus: DeliveryFailureStatus = willEscalate ? 'final_failure' : 'temporary_failure';
      const failedOrder = await Order.findOneAndUpdate(
        { _id: String(order._id) },
        {
          $set: {
            'deliveryFailure.status': failedRetryStatus,
            'deliveryFailure.category': willEscalate ? 'final' : 'temporary',
            'deliveryFailure.retryCount': nextRetryCount,
            'deliveryFailure.canRetry': !willEscalate,
            'deliveryFailure.requiresManualAction': willEscalate,
            'deliveryFailure.lastRetryAt': now,
            'deliveryFailure.reason': sanitizeSafeMessage(svc.message, 'Address not serviceable'),
            'deliveryFailure.nextAction': willEscalate
              ? 'Retries exhausted and courier unavailable. Cancel order to refund/restock.'
              : 'Delivery partner unserviceable. Try merchant driver or cancel delivery.',
          },
          $push: {
            'deliveryFailure.history': {
              eventType: willEscalate ? 'escalated_final' : 'retry_failed',
              code: 'no_delivery_partner',
              category: willEscalate ? 'final' : 'temporary',
              statusAfter: failedRetryStatus,
              attemptNumber: Number(prev.attemptCount || 0),
              retryNumber: nextRetryCount,
              actor: String(params.actorId),
              actorName: params.actorName || params.actorRole,
              actorRole: params.actorRole,
              source: isAdmin ? 'admin' : 'merchant',
              reason: svc.message,
              note: cleanNote,
              timestamp: now,
            },
          },
        },
        { returnDocument: 'after' }
      );

      throw new DeliveryFailureError(
        409,
        svc.message || 'Third-party delivery partner cannot service this address.',
        'RETRY_UNSERVICEABLE',
        { order: failedOrder }
      );
    }

    const freshQuote = await provider.getQuote({
      pickup,
      dropoff,
      orderSubtotal: Number(order.subtotal || order.totalAmount || 0),
      itemsCount,
    });

    const retryIdempotencyKey = `retry:${String(order._id)}:${nextRetryCount}`;
    const bookingRes = await provider.createBooking({
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      businessId: String(order.business),
      quoteId: freshQuote.quoteId,
      pickup,
      dropoff,
      orderTotal: Number(order.totalAmount || 0),
      paymentMethod: String(order.paymentMethod || 'cod'),
      expectedCharge: freshQuote.deliveryCharge,
      itemsCount,
      notes: order.notes || cleanNote,
      idempotencyKey: retryIdempotencyKey,
    });

    if (!bookingRes.success) {
      const willEscalate = !canBypassLimit && nextRetryCount >= maxRetries;
      const nextFailureStatus: DeliveryFailureStatus = willEscalate ? 'final_failure' : 'temporary_failure';
      const safeErr = sanitizeSafeMessage(
        bookingRes.errorMessage,
        'Courier booking retry failed.'
      );
      const updatedFail = await Order.findOneAndUpdate(
        { _id: String(order._id) },
        {
          $set: {
            'deliveryFailure.status': nextFailureStatus,
            'deliveryFailure.code': 'third_party_booking_failed',
            'deliveryFailure.category': willEscalate ? 'final' : 'temporary',
            'deliveryFailure.retryCount': nextRetryCount,
            'deliveryFailure.canRetry': !willEscalate,
            'deliveryFailure.requiresManualAction': willEscalate,
            'deliveryFailure.lastRetryAt': now,
            'deliveryFailure.reason': safeErr,
            'deliveryFailure.nextAction': willEscalate
              ? 'Retries exhausted after repeated booking failures. Cancel order and process eligible refund.'
              : 'Retry booking again or switch to merchant-managed delivery.',
            'thirdPartyDelivery.providerKey': bookingRes.providerKey,
            'thirdPartyDelivery.providerLabel': bookingRes.providerLabel,
            'thirdPartyDelivery.isMockAdapter': bookingRes.isMockAdapter,
            'thirdPartyDelivery.status': 'failed',
            'thirdPartyDelivery.quoteId': freshQuote.quoteId,
            'thirdPartyDelivery.quotedCharge': freshQuote.deliveryCharge,
            'thirdPartyDelivery.quotedAt': now,
            'thirdPartyDelivery.quoteExpiresAt': freshQuote.expiresAt,
            'thirdPartyDelivery.failedAt': now,
            'thirdPartyDelivery.lastError': safeErr,
            'thirdPartyDelivery.bookingAttemptCount':
              Number(order.thirdPartyDelivery?.bookingAttemptCount || 0) + 1,
          },
          $push: {
            'deliveryFailure.history': {
              eventType: willEscalate ? 'escalated_final' : 'retry_failed',
              code: 'third_party_booking_failed',
              category: willEscalate ? 'final' : 'temporary',
              statusAfter: nextFailureStatus,
              attemptNumber: Number(prev.attemptCount || 0),
              retryNumber: nextRetryCount,
              actor: String(params.actorId),
              actorName: params.actorName || params.actorRole,
              actorRole: params.actorRole,
              source: isAdmin ? 'admin' : 'merchant',
              reason: safeErr,
              note: cleanNote,
              timestamp: now,
            },
            'thirdPartyDelivery.events': {
              source: isAdmin ? 'system' : 'merchant',
              providerStatus: 'BOOKING_RETRY_FAILED',
              normalizedStatus: 'failed',
              mappedOrderStatus: null,
              note: safeErr,
              timestamp: now,
            },
          },
        },
        { returnDocument: 'after' }
      );

      throw new DeliveryFailureError(502, safeErr, 'THIRD_PARTY_REBOOK_FAILED', {
        order: updatedFail,
      });
    }

    // Rebooking succeeded: DO NOT alter order.totalAmount or double-charge the customer!
    const nextOrderStatus = order.orderStatus === 'Out for Delivery' ? 'Ready' : order.orderStatus;
    const rebookedOrder = await Order.findOneAndUpdate(
      { _id: String(order._id), orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] } },
      {
        $set: {
          orderStatus: nextOrderStatus,
          lastStatusUpdateAt: now,
          'deliveryFailure.status': 'retry_scheduled',
          'deliveryFailure.category': 'temporary',
          'deliveryFailure.retryCount': nextRetryCount,
          'deliveryFailure.maxRetries': maxRetries,
          'deliveryFailure.maxAttempts': maxAttempts,
          'deliveryFailure.canRetry': nextRetryCount < maxRetries,
          'deliveryFailure.requiresManualAction': false,
          'deliveryFailure.lastRetryAt': now,
          'deliveryFailure.scheduledRetryFor': parsedSchedule,
          'deliveryFailure.providerCancellationStatus': 'not_applicable',
          'deliveryFailure.providerCancellationMessage': '',
          'deliveryFailure.nextAction': `Replacement courier booked (${bookingRes.trackingReference}). Dispatch in progress.`,
          'thirdPartyDelivery.providerKey': bookingRes.providerKey,
          'thirdPartyDelivery.providerLabel': bookingRes.providerLabel,
          'thirdPartyDelivery.isMockAdapter': bookingRes.isMockAdapter,
          'thirdPartyDelivery.status': bookingRes.status,
          'thirdPartyDelivery.quoteId': freshQuote.quoteId,
          'thirdPartyDelivery.quotedCharge': freshQuote.deliveryCharge,
          'thirdPartyDelivery.deliveryCharge': bookingRes.deliveryCharge,
          'thirdPartyDelivery.currency': 'INR',
          'thirdPartyDelivery.bookingId': bookingRes.bookingId,
          'thirdPartyDelivery.trackingReference': bookingRes.trackingReference,
          'thirdPartyDelivery.trackingUrl': bookingRes.trackingUrl,
          'thirdPartyDelivery.bookingIdempotencyKey': retryIdempotencyKey,
          'thirdPartyDelivery.bookingAttemptCount':
            Number(order.thirdPartyDelivery?.bookingAttemptCount || 0) + 1,
          'thirdPartyDelivery.quotedAt': now,
          'thirdPartyDelivery.quoteExpiresAt': freshQuote.expiresAt,
          'thirdPartyDelivery.bookedAt': bookingRes.bookedAt || now,
          'thirdPartyDelivery.lastProviderStatus': 'BOOKED',
          'thirdPartyDelivery.lastError': '',
        },
        $push: {
          'deliveryFailure.history': {
            eventType: 'retry_succeeded',
            code: (prev.code || 'third_party_booking_failed') as DeliveryFailureCode,
            category: 'temporary',
            statusAfter: 'retry_scheduled',
            attemptNumber: Number(prev.attemptCount || 0),
            retryNumber: nextRetryCount,
            actor: String(params.actorId),
            actorName: params.actorName || params.actorRole,
            actorRole: params.actorRole,
            source: isAdmin ? 'admin' : 'merchant',
            reason: `New third-party booking confirmed (${bookingRes.trackingReference}) with fresh quote ₹${freshQuote.deliveryCharge} without extra customer charge.`,
            note: cleanNote,
            timestamp: now,
          },
          'thirdPartyDelivery.events': {
            source: isAdmin ? 'system' : 'merchant',
            providerStatus: 'BOOKED_RETRY',
            normalizedStatus: bookingRes.status,
            mappedOrderStatus: null,
            note: `Replacement booking ${bookingRes.trackingReference} created on retry #${nextRetryCount}`,
            timestamp: now,
          },
          statusHistory: {
            previousStatus: order.orderStatus,
            newStatus: nextOrderStatus,
            actor: String(params.actorId),
            actorRole: params.actorRole,
            source: isAdmin ? 'admin' : 'merchant',
            reason: `Delivery retry #${nextRetryCount}: new courier booked (${bookingRes.trackingReference})`,
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );

    await writeSafeAudit({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.delivery_retry_third_party_booked',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        retryCount: nextRetryCount,
        quoteId: freshQuote.quoteId,
        bookingId: bookingRes.bookingId,
        trackingReference: bookingRes.trackingReference,
      },
    });

    await sendDeduplicatedFailureNotifications({
      order: rebookedOrder || order,
      business,
      customerTitle: `Delivery Rescheduled for Order #${order.orderNumber}`,
      customerMessage: `${business.name || order.businessName} arranged a replacement courier (${bookingRes.trackingReference}) at no extra charge.`,
    });

    return { order: rebookedOrder || order, bookingAttempted: true, freshQuote };
  }

  // Check merchant-managed delivery availability cleanly using Business.deliveryAvailable
  if (business.deliveryAvailable === false && !isAdmin) {
    throw new DeliveryFailureError(
      400,
      'Merchant-managed delivery is disabled for this business. Please cancel the delivery instead.',
      'MERCHANT_DELIVERY_DISABLED'
    );
  }

  const targetOrderStatus = order.orderStatus === 'Out for Delivery' ? 'Ready' : order.orderStatus;
  const updated = await Order.findOneAndUpdate(
    { _id: String(order._id), orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] } },
    {
      $set: {
        orderStatus: targetOrderStatus,
        lastStatusUpdateAt: now,
        'deliveryFailure.status': 'retry_scheduled',
        'deliveryFailure.category': 'temporary',
        'deliveryFailure.retryCount': nextRetryCount,
        'deliveryFailure.maxRetries': maxRetries,
        'deliveryFailure.maxAttempts': maxAttempts,
        'deliveryFailure.canRetry': nextRetryCount < maxRetries,
        'deliveryFailure.requiresManualAction': false,
        'deliveryFailure.lastRetryAt': now,
        'deliveryFailure.scheduledRetryFor': parsedSchedule,
        'deliveryFailure.nextAction':
          'Redelivery scheduled. Dispatch driver when ready for next attempt.',
      },
      $push: {
        'deliveryFailure.history': {
          eventType: 'retry_requested',
          code: (prev.code || 'delivery_attempt_failed') as DeliveryFailureCode,
          category: 'temporary',
          statusAfter: 'retry_scheduled',
          attemptNumber: Number(prev.attemptCount || 0),
          retryNumber: nextRetryCount,
          actor: String(params.actorId),
          actorName: params.actorName || params.actorRole,
          actorRole: params.actorRole,
          source: isAdmin ? 'admin' : 'merchant',
          reason: `Redelivery retry #${nextRetryCount} scheduled.`,
          note: cleanNote,
          timestamp: now,
        },
        statusHistory: {
          previousStatus: order.orderStatus,
          newStatus: targetOrderStatus,
          actor: String(params.actorId),
          actorRole: params.actorRole,
          source: isAdmin ? 'admin' : 'merchant',
          reason: `Delivery retry #${nextRetryCount} scheduled (${cleanNote})`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  await writeSafeAudit({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: 'order.delivery_retry_scheduled',
    targetId: String(order._id),
    details: {
      orderNumber: order.orderNumber,
      retryCount: nextRetryCount,
      scheduledRetryFor: parsedSchedule,
      note: cleanNote,
    },
  });

  await sendDeduplicatedFailureNotifications({
    order: updated || order,
    business,
    customerTitle: `Delivery Retry Scheduled: Order #${order.orderNumber}`,
    customerMessage: `${business.name || order.businessName} scheduled another delivery attempt for your order.${parsedSchedule ? ` Target window: ${parsedSchedule.toLocaleString()}.` : ''}`,
  });

  return { order: updated || order, bookingAttempted: false };
}

export async function cancelDeliveryOrderWithProviderSync(params: {
  orderId: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  code?: unknown;
  reason?: unknown;
  note?: unknown;
  forceLocalCancel?: boolean;
}) {
  const orderId = validateOrderId(params.orderId);
  const isAdmin = isAdminRole(params.actorRole);
  const isMerchant = isMerchantRole(params.actorRole);
  const isCustomer = params.actorRole === 'customer';

  if (!isAdmin && !isMerchant && !isCustomer) {
    throw new DeliveryFailureError(
      403,
      'Forbidden. You do not have permission to cancel deliveries.',
      'FORBIDDEN_ROLE'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new DeliveryFailureError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (order.deliveryType !== 'delivery') {
    throw new DeliveryFailureError(
      400,
      'Delivery cancellation endpoint only applies to delivery orders.',
      'NOT_DELIVERY_ORDER'
    );
  }

  if (order.orderStatus === 'Completed') {
    throw new DeliveryFailureError(
      409,
      'Cannot cancel an order that has already been delivered/completed.',
      'ORDER_ALREADY_COMPLETED'
    );
  }

  if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected') {
    throw new DeliveryFailureError(
      409,
      `Order is already "${order.orderStatus}". Duplicate delivery cancellation blocked.`,
      'ALREADY_CANCELLED'
    );
  }

  const business = await Business.findById(String(order.business));
  if (!business || business.isDeleted) {
    throw new DeliveryFailureError(404, 'Associated business not found.', 'BUSINESS_NOT_FOUND');
  }

  if (isCustomer) {
    if (String(order.customer) !== String(params.actorId)) {
      throw new DeliveryFailureError(
        403,
        'Forbidden. You can only cancel your own orders.',
        'OWNERSHIP_MISMATCH'
      );
    }
    const failureStatus = order.deliveryFailure?.status;
    const isPreDispatch =
      ['Pending', 'Accepted', 'Preparing'].includes(order.orderStatus) && !order.dispatchedAt;
    const hasFailureEscalation =
      failureStatus === 'temporary_failure' ||
      failureStatus === 'final_failure' ||
      failureStatus === 'delayed';

    if (!isPreDispatch && !hasFailureEscalation) {
      throw new DeliveryFailureError(
        409,
        `Cannot cancel order directly while in "${order.orderStatus}" status after dispatch.`,
        'CUSTOMER_CANCEL_AFTER_DISPATCH'
      );
    }
  } else if (isMerchant && !isAdmin) {
    if (String(business.owner) !== String(params.actorId)) {
      throw new DeliveryFailureError(
        403,
        'Forbidden. You do not own the business for this order.',
        'OWNERSHIP_MISMATCH'
      );
    }
    if (business.status !== 'active') {
      throw new DeliveryFailureError(
        403,
        'Business must be active to cancel orders.',
        'BUSINESS_INACTIVE'
      );
    }
  }

  const prev: IOrderDeliveryFailure | null = order.deliveryFailure || null;
  const code: DeliveryFailureCode = params.code
    ? validateDeliveryFailureCode(params.code)
    : prev?.code || (isCustomer ? 'cancelled_before_dispatch' : 'merchant_cannot_fulfil');
  const cleanReason = sanitizeSafeMessage(
    params.reason,
    prev?.reason || DELIVERY_FAILURE_LABELS[code] || 'Delivery cancelled',
    300
  );
  const cleanNote = sanitizeSafeMessage(params.note, '', 500);
  const now = new Date();

  let providerCancellationStatus: ProviderCancellationStatus = 'not_applicable';
  let providerCancellationMessage = '';
  let tpBookingCancelled = false;

  const tp = order.thirdPartyDelivery;
  const tpNeedsProviderCancel =
    Boolean(tp?.bookingId) &&
    ['booked', 'pickup_assigned', 'picked_up', 'in_transit', 'delayed'].includes(
      String(tp?.status || '')
    );

  if (tpNeedsProviderCancel && tp?.bookingId) {
    const provider = getActiveDeliveryProviderAdapter();
    if (!provider) {
      providerCancellationStatus = 'unavailable';
      providerCancellationMessage =
        getDeliveryProviderConfigStatus().message ||
        'Delivery provider adapter unavailable to confirm booking cancellation.';
    } else {
      try {
        const cancelRes = await provider.cancelBooking({
          bookingId: tp.bookingId,
          trackingReference: tp.trackingReference || undefined,
          reason: cleanReason,
        });
        const resolvedCancelStatus: ProviderCancellationStatus = cancelRes.cancelled
          ? 'accepted'
          : cancelRes.cancelStatus || 'rejected';
        providerCancellationStatus = resolvedCancelStatus;
        providerCancellationMessage = sanitizeSafeMessage(
          cancelRes.message,
          `Provider cancellation status: ${resolvedCancelStatus}.`
        );
        tpBookingCancelled = resolvedCancelStatus === 'accepted';
      } catch (err: any) {
        providerCancellationStatus = 'unavailable';
        providerCancellationMessage = sanitizeSafeMessage(
          err?.message,
          'Third-party delivery partner cancellation endpoint unavailable.'
        );
      }
    }

    // Do NOT claim cancellation succeeded when provider returns pending/rejected/unavailable!
    if (!tpBookingCancelled) {
      const canForceCancel =
        Boolean(params.forceLocalCancel && isAdmin) &&
        !['picked_up', 'in_transit'].includes(String(tp?.status || ''));

      if (!canForceCancel) {
        const nextFailureStatus: DeliveryFailureStatus =
          providerCancellationStatus === 'pending'
            ? prev?.status === 'final_failure'
              ? 'final_failure'
              : 'temporary_failure'
            : 'final_failure';
        const requiresManual = providerCancellationStatus !== 'pending';
        const nextAction =
          providerCancellationStatus === 'pending'
            ? 'Provider booking cancellation is pending confirmation. Await courier confirmation webhook before closing order.'
            : `Provider booking cancellation returned "${providerCancellationStatus}". Resolve booking with courier partner directly before closing order.`;

        const unconfirmedHistoryEntry: IDeliveryFailureHistoryEntry = {
          eventType: 'provider_cancel_synced',
          code: prev?.code || code,
          category: requiresManual ? 'final' : 'temporary',
          statusAfter: nextFailureStatus,
          attemptNumber: Number(prev?.attemptCount || 0),
          retryNumber: Number(prev?.retryCount || 0),
          actor: String(params.actorId),
          actorName: params.actorName || params.actorRole,
          actorRole: params.actorRole,
          source: isCustomer ? 'customer' : isAdmin ? 'admin' : 'merchant',
          reason: providerCancellationMessage,
          note: cleanNote,
          providerCancelStatus: providerCancellationStatus,
          timestamp: now,
        };

        const pendingOrBlockedOrder = !prev
          ? await Order.findOneAndUpdate(
              {
                _id: String(order._id),
                orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
                deliveryFailure: null,
              },
              {
                $set: {
                  deliveryFailure: {
                    status: nextFailureStatus,
                    code: code,
                    category: requiresManual ? 'final' : 'temporary',
                    reason: cleanReason,
                    note: cleanNote,
                    nextAction,
                    source: isCustomer ? 'customer' : isAdmin ? 'admin' : 'merchant',
                    attemptCount: 0,
                    maxAttempts: getConfiguredDeliveryLimits().maxAttempts,
                    retryCount: 0,
                    maxRetries: getConfiguredDeliveryLimits().maxRetries,
                    canRetry: false,
                    requiresManualAction: requiresManual,
                    providerCancellationStatus,
                    providerCancellationMessage,
                    reportedBy: String(params.actorId),
                    reportedByName: params.actorName || params.actorRole,
                    reportedByRole: params.actorRole,
                    reportedAt: now,
                    lastAttemptAt: null,
                    lastRetryAt: null,
                    scheduledRetryFor: null,
                    resolvedAt: null,
                    cancelledAt: null,
                    history: [unconfirmedHistoryEntry],
                  },
                },
              },
              { returnDocument: 'after' }
            )
          : await Order.findOneAndUpdate(
              { _id: String(order._id), orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] } },
              {
                $set: {
                  'deliveryFailure.status': nextFailureStatus,
                  'deliveryFailure.code': prev?.code || code,
                  'deliveryFailure.category': requiresManual ? 'final' : 'temporary',
                  'deliveryFailure.reason': cleanReason,
                  'deliveryFailure.note': cleanNote,
                  'deliveryFailure.nextAction': nextAction,
                  'deliveryFailure.canRetry': false,
                  'deliveryFailure.requiresManualAction': requiresManual,
                  'deliveryFailure.providerCancellationStatus': providerCancellationStatus,
                  'deliveryFailure.providerCancellationMessage': providerCancellationMessage,
                },
                $push: {
                  'deliveryFailure.history': unconfirmedHistoryEntry,
                },
              },
              { returnDocument: 'after' }
            );

        await writeSafeAudit({
          actor: String(params.actorId),
          actorRole: params.actorRole,
          action: 'order.delivery_cancel_provider_unconfirmed',
          targetId: String(order._id),
          details: {
            orderNumber: order.orderNumber,
            bookingId: tp?.bookingId,
            providerCancellationStatus,
            message: providerCancellationMessage,
          },
        });

        await sendDeduplicatedFailureNotifications({
          order: pendingOrBlockedOrder || order,
          business,
          customerTitle: `Cancellation Status Pending for #${order.orderNumber}`,
          customerMessage: `Delivery cancellation could not be confirmed yet (${providerCancellationStatus}: ${providerCancellationMessage}).`,
          merchantTitle: `Courier Cancellation ${providerCancellationStatus.toUpperCase()} for #${order.orderNumber}`,
          merchantMessage: providerCancellationMessage,
          notifyCustomer: true,
          notifyMerchant: true,
        });

        return {
          cancelled: false,
          providerCancellationStatus,
          providerCancellationMessage,
          order: pendingOrBlockedOrder || order,
          restocked: false,
          refundRequestCreated: false,
        };
      }
    }
  }

  const prevHistory = Array.isArray(prev?.history) ? prev!.history : [];
  const cancelHistoryEntry: IDeliveryFailureHistoryEntry = {
    eventType: 'delivery_cancelled',
    code,
    category: 'final',
    statusAfter: 'cancelled',
    attemptNumber: Number(prev?.attemptCount || 0),
    retryNumber: Number(prev?.retryCount || 0),
    actor: String(params.actorId),
    actorName: params.actorName || params.actorRole,
    actorRole: params.actorRole,
    source: isCustomer ? 'customer' : isAdmin ? 'admin' : 'merchant',
    reason: cleanReason,
    note: cleanNote,
    providerCancelStatus: providerCancellationStatus,
    timestamp: now,
  };

  const setPayload: Record<string, any> = {
    orderStatus: 'Cancelled',
    lastStatusUpdateAt: now,
    'deliveryFailure.status': 'cancelled',
    'deliveryFailure.code': code,
    'deliveryFailure.category': 'final',
    'deliveryFailure.reason': cleanReason,
    'deliveryFailure.note': cleanNote,
    'deliveryFailure.nextAction':
      order.paymentStatus === 'paid'
        ? 'Order cancelled. Refund request opened and awaits verified refund processing.'
        : 'Order cancelled and inventory restored.',
    'deliveryFailure.source': isCustomer ? 'customer' : isAdmin ? 'admin' : 'merchant',
    'deliveryFailure.attemptCount': Number(prev?.attemptCount || 0),
    'deliveryFailure.maxAttempts': Number(prev?.maxAttempts || getConfiguredDeliveryLimits().maxAttempts),
    'deliveryFailure.retryCount': Number(prev?.retryCount || 0),
    'deliveryFailure.maxRetries': Number(prev?.maxRetries || getConfiguredDeliveryLimits().maxRetries),
    'deliveryFailure.canRetry': false,
    'deliveryFailure.requiresManualAction': false,
    'deliveryFailure.providerCancellationStatus': providerCancellationStatus,
    'deliveryFailure.providerCancellationMessage': providerCancellationMessage,
    'deliveryFailure.cancelledAt': now,
    'deliveryFailure.reportedBy': prev?.reportedBy || String(params.actorId),
    'deliveryFailure.reportedByName': prev?.reportedByName || params.actorName || params.actorRole,
    'deliveryFailure.reportedByRole': prev?.reportedByRole || params.actorRole,
    'deliveryFailure.reportedAt': prev?.reportedAt || now,
  };

  const pushPayload: Record<string, any> = {
    'deliveryFailure.history': cancelHistoryEntry,
    statusHistory: {
      previousStatus: order.orderStatus,
      newStatus: 'Cancelled',
      actor: String(params.actorId),
      actorRole: params.actorRole,
      source: isCustomer ? 'customer' : isAdmin ? 'admin' : 'merchant',
      reason: `Delivery cancelled: ${cleanReason}`,
      timestamp: now,
    },
  };

  if (tpBookingCancelled && tp?.bookingId) {
    setPayload['thirdPartyDelivery.status'] = 'cancelled';
    setPayload['thirdPartyDelivery.cancelledAt'] = now;
    setPayload['thirdPartyDelivery.lastProviderStatus'] = 'CANCELLED';
    pushPayload['thirdPartyDelivery.events'] = {
      source: isCustomer ? 'system' : isAdmin ? 'system' : 'merchant',
      providerStatus: 'CANCELLED',
      normalizedStatus: 'cancelled',
      mappedOrderStatus: null,
      note: cleanReason,
      timestamp: now,
    };
  }

  // Only set history cleanly if deliveryFailure was previously null so $push works
  const preInitializedOrder = prev
    ? order
    : await Order.findOneAndUpdate(
        {
          _id: String(order._id),
          orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
        },
        {
          $set: {
            deliveryFailure: {
              status: 'none',
              code: null,
              category: null,
              reason: '',
              note: '',
              nextAction: '',
              source: 'system',
              attemptCount: 0,
              maxAttempts: getConfiguredDeliveryLimits().maxAttempts,
              retryCount: 0,
              maxRetries: getConfiguredDeliveryLimits().maxRetries,
              canRetry: false,
              requiresManualAction: false,
              providerCancellationStatus: 'not_applicable',
              providerCancellationMessage: '',
              history: prevHistory,
            },
          },
        },
        { returnDocument: 'after' }
      );

  if (!preInitializedOrder) {
    throw new DeliveryFailureError(
      409,
      'Order state changed concurrently during cancellation.',
      'CONCURRENT_UPDATE'
    );
  }

  const cancelledOrder = await Order.findOneAndUpdate(
    {
      _id: String(order._id),
      orderStatus: { $nin: ['Completed', 'Cancelled', 'Rejected'] },
    },
    {
      $set: setPayload,
      $push: pushPayload,
    },
    { returnDocument: 'after' }
  );

  if (!cancelledOrder) {
    throw new DeliveryFailureError(
      409,
      'Order state changed concurrently during delivery cancellation.',
      'CONCURRENT_UPDATE'
    );
  }

  // Strictly single-time inventory restock
  let restocked = false;
  try {
    restocked = await restockOrderInventoryOnce({
      orderId: String(cancelledOrder._id),
      movementType: 'order_cancellation',
      reason: `Delivery cancelled: ${cleanReason}`,
      actorId: String(params.actorId),
      actorName: params.actorName || params.actorRole,
      actorRole: params.actorRole,
    });
    if (restocked) {
      cancelledOrder.inventoryRestored = true;
    }
  } catch (err) {
    console.error(`[Delivery Cancel Restock Error] Order ${cancelledOrder._id}:`, err);
  }

  // Refund integration ONLY for paid orders: creates a 'Requested' refund, never assumes refunded!
  let refundRequestCreated = false;
  let finalOrder = cancelledOrder;
  if (cancelledOrder.paymentStatus === 'paid') {
    const refRes = await ensureRefundRequestForCancelledPaidOrderOnce({
      orderId: String(cancelledOrder._id),
      actorId: String(params.actorId),
      actorRole: params.actorRole,
      reason: `Delivery cancelled: ${cleanReason}`,
      explanation: cleanNote,
    });
    refundRequestCreated = refRes.created;
    if (refRes.order) {
      finalOrder = refRes.order;
    }
  } else {
    await syncOfflineCollectionCancelledIfPending({
      orderId: String(cancelledOrder._id),
      actorId: String(params.actorId),
      actorRole: params.actorRole,
      actorName: params.actorName,
      reason: `Delivery cancelled: ${cleanReason}`,
    });
    const refreshedCancelled = await Order.findById(String(cancelledOrder._id));
    if (refreshedCancelled) {
      finalOrder = refreshedCancelled;
    }
  }

  await writeSafeAudit({
    actor: String(params.actorId),
    actorRole: params.actorRole,
    action: 'order.delivery_cancelled',
    targetId: String(finalOrder._id),
    details: {
      orderNumber: finalOrder.orderNumber,
      code,
      reason: cleanReason,
      providerCancellationStatus,
      restocked,
      refundRequestCreated,
      paymentStatus: finalOrder.paymentStatus,
    },
  });

  await sendDeduplicatedFailureNotifications({
    order: finalOrder,
    business,
    customerTitle: `Delivery Cancelled: Order #${finalOrder.orderNumber}`,
    customerMessage: `Your delivery order #${finalOrder.orderNumber} was cancelled (${cleanReason}).${
      finalOrder.paymentStatus === 'paid'
        ? ' A refund request has been logged and awaits verified processing.'
        : ''
    }`,
    merchantTitle: `Delivery Cancelled: Order #${finalOrder.orderNumber}`,
    merchantMessage: `Order #${finalOrder.orderNumber} cancelled (${cleanReason}). Stock restored: ${
      restocked ? 'Yes' : 'Already restored / No'
    }.`,
    notifyCustomer: true,
    notifyMerchant: isCustomer || isAdmin,
  });

  return {
    cancelled: true,
    providerCancellationStatus,
    providerCancellationMessage,
    order: finalOrder,
    restocked,
    refundRequestCreated,
  };
}
