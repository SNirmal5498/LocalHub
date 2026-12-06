import crypto from 'node:crypto';
import { formatPickupAddressLine } from './pickup.service.js';
import {
  formatDispatchAddressLine,
  sanitizeDeliveryAssignmentForCustomer,
} from './delivery.service.js';
import { serializeThirdPartyDeliveryForCaller } from './deliveryProvider/helpers.js';
import { serializePaymentGatewayForCaller } from './paymentProvider/helpers.js';
import { serializePickupOtpForViewer } from './pickupOtp.service.js';

export type TrackingViewerRole = 'customer' | 'merchant' | 'delivery_person' | 'admin';

export interface TrackingTimelineStage {
  key: string;
  backendStatus: string;
  label: string;
  state: 'completed' | 'current' | 'pending' | 'skipped' | 'cancelled' | 'rejected';
  timestamp: string | null;
  actorRole: string | null;
  source: string | null;
  note: string;
  otpVerified?: boolean;
}

const TERMINAL_ORDER_STATUSES = new Set(['Completed', 'Cancelled', 'Rejected']);
const PICKUP_TIMELINE_SEQUENCE = ['Pending', 'Accepted', 'Preparing', 'Ready', 'Completed'] as const;
const DELIVERY_TIMELINE_SEQUENCE = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
  'Completed',
] as const;

export function isTerminalOrderStatus(status: unknown): boolean {
  return typeof status === 'string' && TERMINAL_ORDER_STATUSES.has(status);
}

export function getStageDisplayLabel(
  status: string,
  deliveryType: 'delivery' | 'pickup' | string
): string {
  if (deliveryType === 'pickup') {
    switch (status) {
      case 'Pending':
        return 'Order Placed';
      case 'Accepted':
        return 'Order Confirmed';
      case 'Preparing':
        return 'Preparing';
      case 'Ready':
        return 'Ready for Pickup';
      case 'Completed':
        return 'Picked Up';
      default:
        return status;
    }
  }
  switch (status) {
    case 'Pending':
      return 'Order Placed';
    case 'Accepted':
      return 'Order Confirmed';
    case 'Preparing':
      return 'Preparing';
    case 'Ready':
      return 'Ready for Dispatch';
    case 'Out for Delivery':
      return 'Out for Delivery';
    case 'Completed':
      return 'Delivered';
    default:
      return status;
  }
}

function toIsoOrNull(val: unknown): string | null {
  if (!val) return null;
  const d = val instanceof Date ? val : new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function getSortedStatusHistory(order: any): Array<{
  previousStatus: string | null;
  newStatus: string;
  actor: string;
  actorRole: string;
  source?: string;
  reason: string;
  timestamp: string;
}> {
  const raw = Array.isArray(order?.statusHistory) ? order.statusHistory : [];
  return [...raw]
    .map((entry: any) => ({
      previousStatus: entry?.previousStatus ?? null,
      newStatus: String(entry?.newStatus || ''),
      actor: String(entry?.actor || ''),
      actorRole: String(entry?.actorRole || 'system'),
      ...(entry?.source ? { source: String(entry.source) } : {}),
      reason: String(entry?.reason || ''),
      timestamp: toIsoOrNull(entry?.timestamp) || toIsoOrNull(order?.createdAt) || new Date().toISOString(),
    }))
    .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
}

export function resolveOrderLastStatusUpdateAt(order: any): string {
  const explicit = toIsoOrNull(order?.lastStatusUpdateAt);
  if (explicit) return explicit;
  const history = getSortedStatusHistory(order);
  if (history.length > 0) {
    return history[history.length - 1].timestamp;
  }
  return (
    toIsoOrNull(order?.deliveredAt) ||
    toIsoOrNull(order?.pickedUpAt) ||
    toIsoOrNull(order?.outForDeliveryAt) ||
    toIsoOrNull(order?.readyForPickupAt) ||
    toIsoOrNull(order?.updatedAt) ||
    toIsoOrNull(order?.createdAt) ||
    new Date().toISOString()
  );
}

function findMilestoneTransitionEntry(
  history: ReturnType<typeof getSortedStatusHistory>,
  stageStatus: string
) {
  // Prefer actual status transition entry (previousStatus !== newStatus), falling back to earliest match
  const transition = history.find(
    h => h.newStatus === stageStatus && h.previousStatus !== stageStatus
  );
  if (transition) return transition;
  return history.find(h => h.newStatus === stageStatus) || null;
}

function resolveMilestoneFallbackTimestamp(order: any, stageStatus: string): string | null {
  if (stageStatus === 'Pending') return toIsoOrNull(order?.createdAt);
  if (stageStatus === 'Ready' && order?.deliveryType === 'pickup') {
    return toIsoOrNull(order?.readyForPickupAt);
  }
  if (stageStatus === 'Out for Delivery') {
    return toIsoOrNull(order?.outForDeliveryAt) || toIsoOrNull(order?.dispatchedAt);
  }
  if (stageStatus === 'Completed') {
    if (order?.deliveryType === 'pickup') {
      return toIsoOrNull(order?.pickedUpAt) || toIsoOrNull(order?.pickupHandover?.completedAt);
    }
    return toIsoOrNull(order?.deliveredAt) || toIsoOrNull(order?.deliveryHandover?.completedAt);
  }
  return null;
}

export function buildOrderTrackingTimeline(order: any): TrackingTimelineStage[] {
  const deliveryType = order?.deliveryType === 'delivery' ? 'delivery' : 'pickup';
  const sequence =
    deliveryType === 'delivery' ? DELIVERY_TIMELINE_SEQUENCE : PICKUP_TIMELINE_SEQUENCE;
  const history = getSortedStatusHistory(order);
  const currentStatus = String(order?.orderStatus || 'Pending');
  const isCancelled = currentStatus === 'Cancelled';
  const isRejected = currentStatus === 'Rejected';
  const isHalted = isCancelled || isRejected;
  const currentIdx = sequence.indexOf(currentStatus as never);

  const stages: TrackingTimelineStage[] = [];

  for (let i = 0; i < sequence.length; i++) {
    const stageStatus = sequence[i];
    const matchedEntry = findMilestoneTransitionEntry(history, stageStatus);
    const ts = matchedEntry?.timestamp || resolveMilestoneFallbackTimestamp(order, stageStatus);
    const label = getStageDisplayLabel(stageStatus, deliveryType);

    if (isHalted) {
      const wasReached =
        stageStatus === 'Pending' ||
        Boolean(matchedEntry) ||
        Boolean(ts);
      stages.push({
        key: stageStatus,
        backendStatus: stageStatus,
        label,
        state: wasReached ? 'completed' : 'skipped',
        timestamp: wasReached ? ts : null,
        actorRole: wasReached ? matchedEntry?.actorRole || null : null,
        source: wasReached ? matchedEntry?.source || null : null,
        note: wasReached ? matchedEntry?.reason || '' : '',
      });
      continue;
    }

    let state: TrackingTimelineStage['state'] = 'pending';
    if (currentStatus === 'Completed') {
      const wasReached = i === 0 || Boolean(matchedEntry) || Boolean(ts) || i <= currentIdx;
      state = wasReached ? 'completed' : 'skipped';
    } else if (i < currentIdx) {
      state = 'completed';
    } else if (i === currentIdx) {
      state = 'current';
    }

    const reached = state === 'completed' || state === 'current';
    stages.push({
      key: stageStatus,
      backendStatus: stageStatus,
      label,
      state,
      timestamp: reached ? ts : null,
      actorRole: reached ? matchedEntry?.actorRole || null : null,
      source: reached ? matchedEntry?.source || null : null,
      note: reached ? matchedEntry?.reason || '' : '',
      ...(stageStatus === 'Completed' && deliveryType === 'pickup' && reached
        ? { otpVerified: Boolean(order?.pickupHandover?.otpVerified || order?.pickupOtp?.verifiedAt) }
        : {}),
    });
  }

  if (isHalted) {
    const haltEntry = findMilestoneTransitionEntry(history, currentStatus);
    stages.push({
      key: currentStatus,
      backendStatus: currentStatus,
      label: currentStatus,
      state: isCancelled ? 'cancelled' : 'rejected',
      timestamp: haltEntry?.timestamp || toIsoOrNull(order?.updatedAt),
      actorRole: haltEntry?.actorRole || null,
      source: haltEntry?.source || null,
      note: haltEntry?.reason || order?.cancellationRequest?.reason || '',
    });
  }

  return stages;
}

function resolveEstimatedDeliveryRange(order: any) {
  if (order?.deliveryType !== 'delivery') return null;
  const snap = order?.deliverySnapshot;
  if (!snap || snap.estimateAvailable !== true || !snap.estimatedDeliveryTime) {
    return null;
  }
  return {
    estimatedTimeMin: typeof snap.estimatedTimeMin === 'number' ? snap.estimatedTimeMin : null,
    estimatedTimeMax: typeof snap.estimatedTimeMax === 'number' ? snap.estimatedTimeMax : null,
    estimatedDeliveryTime: String(snap.estimatedDeliveryTime),
    estimateDisplay: String(snap.estimateDisplay || snap.estimatedDeliveryTime),
    estimateDisclaimer: String(snap.estimateDisclaimer || ''),
    isStoreOpenNow: typeof snap.isStoreOpenNow === 'boolean' ? snap.isStoreOpenNow : true,
    nextOperatingWindow: snap.nextOperatingWindow || null,
  };
}

export function serializeOrderTrackingPayload(
  order: any,
  viewer: TrackingViewerRole
) {
  const obj = typeof order?.toObject === 'function' ? order.toObject() : { ...order };
  const isDelivery = obj.deliveryType === 'delivery';
  const isPickup = obj.deliveryType === 'pickup';
  const sortedHistory = getSortedStatusHistory(obj);
  const lastStatusUpdateAt = resolveOrderLastStatusUpdateAt(obj);
  const items = Array.isArray(obj.items) ? obj.items : [];

  const sanitizedHistory = sortedHistory.map((h) => ({
    previousStatus: h.previousStatus,
    newStatus: h.newStatus,
    ...(viewer === 'merchant' || viewer === 'admin' ? { actor: h.actor } : {}),
    actorRole: h.actorRole,
    ...(h.source ? { source: h.source } : {}),
    reason: h.reason,
    timestamp: h.timestamp,
  }));

  const cancellationEntry = [...sortedHistory]
    .reverse()
    .find((h) => h.newStatus === 'Cancelled' || h.newStatus === 'Rejected');

  const pickupDetails = isPickup
    ? {
        businessName: obj.pickupSnapshot?.businessName || obj.businessName || '',
        locationLine: formatPickupAddressLine(obj.pickupSnapshot),
        address: obj.pickupSnapshot?.address || '',
        city: obj.pickupSnapshot?.city || '',
        state: obj.pickupSnapshot?.state || '',
        postalCode: obj.pickupSnapshot?.postalCode || '',
        phone: obj.pickupSnapshot?.phone || '',
        openingHours: obj.pickupSnapshot?.openingHours || null,
        pickupInstructions: obj.pickupSnapshot?.pickupInstructions || '',
        readyForPickupAt: toIsoOrNull(obj.readyForPickupAt),
        pickedUpAt: toIsoOrNull(obj.pickedUpAt || obj.pickupHandover?.completedAt),
        otpVerified: Boolean(obj.pickupHandover?.otpVerified || obj.pickupOtp?.verifiedAt),
        handover: obj.pickupHandover
          ? {
              completedAt: toIsoOrNull(obj.pickupHandover.completedAt),
              completedByName: obj.pickupHandover.completedByName || '',
              verificationMethod: obj.pickupHandover.verificationMethod || 'merchant_confirmation',
              otpVerified: Boolean(obj.pickupHandover.otpVerified),
              note: obj.pickupHandover.note || '',
            }
          : null,
        pickupOtp:
          viewer === 'delivery_person'
            ? null
            : serializePickupOtpForViewer(
                obj.pickupOtp,
                viewer === 'admin' ? 'admin' : viewer === 'merchant' ? 'merchant' : 'customer'
              ),
      }
    : null;

  const deliveryDetails = isDelivery
    ? {
        deliveryFulfillmentMode:
          obj.deliveryFulfillmentMode === 'third_party' ? 'third_party' : 'merchant',
        deliveryAddress: obj.deliveryAddress
          ? {
              fullName: obj.deliveryAddress.fullName || obj.customerName || '',
              phone: obj.deliveryAddress.phone || obj.phone || '',
              addressType: obj.deliveryAddress.addressType || '',
              label: obj.deliveryAddress.label || '',
              houseNumber: obj.deliveryAddress.houseNumber || '',
              street: obj.deliveryAddress.street || '',
              area: obj.deliveryAddress.area || '',
              landmark: obj.deliveryAddress.landmark || '',
              city: obj.deliveryAddress.city || '',
              state: obj.deliveryAddress.state || '',
              postalCode: obj.deliveryAddress.postalCode || '',
              country: obj.deliveryAddress.country || 'India',
            }
          : null,
        dispatchLocationLine: formatDispatchAddressLine(obj.deliveryDispatchSnapshot),
        deliveryInstructions: obj.deliveryDispatchSnapshot?.deliveryInstructions || '',
        zoneName: obj.deliverySnapshot?.zoneName || obj.deliveryZoneName || '',
        dispatchedAt: toIsoOrNull(obj.dispatchedAt),
        outForDeliveryAt: toIsoOrNull(obj.outForDeliveryAt),
        deliveredAt: toIsoOrNull(obj.deliveredAt || obj.deliveryHandover?.completedAt),
        handover: obj.deliveryHandover
          ? {
              completedAt: toIsoOrNull(obj.deliveryHandover.completedAt),
              completedByName: obj.deliveryHandover.completedByName || '',
              note: obj.deliveryHandover.note || '',
            }
          : null,
      }
    : null;

  const assignedDeliveryPerson = isDelivery
    ? viewer === 'customer'
      ? sanitizeDeliveryAssignmentForCustomer(obj.deliveryAssignment)
      : obj.deliveryAssignment && obj.deliveryAssignment.deliveryPersonName
        ? {
            deliveryPersonId: String(obj.deliveryAssignment.deliveryPersonId || ''),
            deliveryPersonName: String(obj.deliveryAssignment.deliveryPersonName || ''),
            deliveryPersonPhone: String(obj.deliveryAssignment.deliveryPersonPhone || ''),
            assignedAt: toIsoOrNull(obj.deliveryAssignment.assignedAt),
          }
        : null
    : null;

  return {
    orderId: String(obj._id),
    _id: String(obj._id),
    orderNumber: String(obj.orderNumber || ''),
    deliveryType: isDelivery ? 'delivery' : 'pickup',
    deliveryFulfillmentMode: isDelivery
      ? obj.deliveryFulfillmentMode === 'third_party'
        ? 'third_party'
        : 'merchant'
      : null,
    orderStatus: String(obj.orderStatus),
    isTerminal: isTerminalOrderStatus(obj.orderStatus),
    paymentStatus: String(obj.paymentStatus || 'pending'),
    paymentMethod: String(obj.paymentMethod || 'cod'),
    business: {
      _id: String(obj.business || ''),
      name: String(obj.businessName || ''),
      phone:
        obj.pickupSnapshot?.phone ||
        obj.deliveryDispatchSnapshot?.phone ||
        '',
    },
    ...(viewer === 'merchant' || viewer === 'admin' || viewer === 'delivery_person'
      ? {
          customerName: obj.customerName || '',
          phone: obj.phone || '',
        }
      : {}),
    items: items.map((item: any) => ({
      product: String(item.product || ''),
      variantId: item.variantId || null,
      variantName: item.variantName || '',
      variantOptions: item.variantOptions || null,
      name: item.name,
      price: Number(item.price || 0),
      quantity: Number(item.quantity || 1),
      lineSubtotal:
        typeof item.lineSubtotal === 'number'
          ? item.lineSubtotal
          : Number(item.price || 0) * Number(item.quantity || 1),
      image: item.image || '',
    })),
    subtotal: Number(obj.subtotal || 0),
    discount: Number(obj.discount || 0),
    deliveryFee: Number(obj.deliveryFee || 0),
    taxAmount: Number(obj.taxAmount || 0),
    totalAmount: Number(obj.totalAmount || 0),
    pickupDetails,
    deliveryDetails,
    assignedDeliveryPerson,
    estimatedDeliveryRange: resolveEstimatedDeliveryRange(obj),
    thirdPartyDelivery: isDelivery
      ? serializeThirdPartyDeliveryForCaller(
          obj.thirdPartyDelivery,
          viewer === 'merchant' || viewer === 'admin' ? viewer : 'customer'
        )
      : null,
    deliveryFailure:
      isDelivery && obj.deliveryFailure
        ? {
            status: obj.deliveryFailure.status || 'none',
            code: obj.deliveryFailure.code || null,
            category: obj.deliveryFailure.category || null,
            reason: obj.deliveryFailure.reason || '',
            note: obj.deliveryFailure.note || '',
            nextAction: obj.deliveryFailure.nextAction || '',
            attemptCount: Number(obj.deliveryFailure.attemptCount || 0),
            maxAttempts: Number(obj.deliveryFailure.maxAttempts || 3),
            retryCount: Number(obj.deliveryFailure.retryCount || 0),
            maxRetries: Number(obj.deliveryFailure.maxRetries || 3),
            canRetry: Boolean(obj.deliveryFailure.canRetry),
            requiresManualAction: Boolean(obj.deliveryFailure.requiresManualAction),
            providerCancellationStatus:
              obj.deliveryFailure.providerCancellationStatus || 'not_applicable',
            providerCancellationMessage: obj.deliveryFailure.providerCancellationMessage || '',
            reportedAt: toIsoOrNull(obj.deliveryFailure.reportedAt),
            lastAttemptAt: toIsoOrNull(obj.deliveryFailure.lastAttemptAt),
            lastRetryAt: toIsoOrNull(obj.deliveryFailure.lastRetryAt),
            scheduledRetryFor: toIsoOrNull(obj.deliveryFailure.scheduledRetryFor),
            resolvedAt: toIsoOrNull(obj.deliveryFailure.resolvedAt),
            cancelledAt: toIsoOrNull(obj.deliveryFailure.cancelledAt),
          }
        : null,
    liveLocationSupported: false,
    paymentGateway: obj.paymentGateway
      ? serializePaymentGatewayForCaller(
          obj.paymentGateway,
          viewer === 'merchant' || viewer === 'admin' ? viewer : 'customer'
        )
      : null,
    cancellationInfo:
      obj.orderStatus === 'Cancelled' ||
      obj.orderStatus === 'Rejected' ||
      obj.cancellationRequest?.status
        ? {
            orderStatus: obj.orderStatus,
            reason: cancellationEntry?.reason || obj.cancellationRequest?.reason || '',
            cancelledAt: cancellationEntry?.timestamp || toIsoOrNull(obj.updatedAt),
            cancelledByRole: cancellationEntry?.actorRole || null,
            requestStatus: obj.cancellationRequest?.status || null,
            requestReason: obj.cancellationRequest?.reason || '',
          }
        : null,
    timeline: buildOrderTrackingTimeline(obj),
    statusHistory: sanitizedHistory,
    lastStatusUpdateAt,
    createdAt: toIsoOrNull(obj.createdAt),
    updatedAt: toIsoOrNull(obj.updatedAt),
  };
}

export function computeTrackingEtag(trackingPayload: Record<string, any>): string {
  const fingerprint = JSON.stringify({
    orderId: trackingPayload.orderId,
    orderStatus: trackingPayload.orderStatus,
    paymentStatus: trackingPayload.paymentStatus,
    lastStatusUpdateAt: trackingPayload.lastStatusUpdateAt,
    historyCount: Array.isArray(trackingPayload.statusHistory)
      ? trackingPayload.statusHistory.length
      : 0,
    driver: trackingPayload.assignedDeliveryPerson?.deliveryPersonName || null,
    otpStatus: trackingPayload.pickupDetails?.pickupOtp?.status || null,
    tpStatus: trackingPayload.thirdPartyDelivery?.status || null,
    tpEventsCount: Array.isArray(trackingPayload.thirdPartyDelivery?.events)
      ? trackingPayload.thirdPartyDelivery.events.length
      : 0,
    dfStatus: trackingPayload.deliveryFailure?.status || null,
    dfRetry: trackingPayload.deliveryFailure?.retryCount || 0,
    dfAttempts: trackingPayload.deliveryFailure?.attemptCount || 0,
    pgStatus: trackingPayload.paymentGateway?.status || null,
    cancelReq: trackingPayload.cancellationInfo?.requestStatus || null,
  });
  const digest = crypto.createHash('sha1').update(fingerprint).digest('hex').slice(0, 20);
  return `W/"${digest}"`;
}
