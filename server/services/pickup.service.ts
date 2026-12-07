import { Notification, AuditLog } from '../db/db.js';
import { IPickupSnapshot } from '../models/Order.js';
import { verifyPickupOtpAndCompleteHandover } from './pickupOtp.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import {
  buildOrderStatusCustomerEmailContent,
  dispatchTransactionalEmail,
} from './email.service.js';
import { dispatchOrderStatusMessaging } from './messagingNotifications.service.js';

export class PickupError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'PICKUP_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'PickupError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function formatPickupAddressLine(source: any): string {
  if (!source || typeof source !== 'object') return '';
  return [source.address, source.city, source.state, source.postalCode]
    .filter(v => typeof v === 'string' && v.trim())
    .map(v => v.trim())
    .join(', ');
}

/**
 * Builds an authoritative pickup snapshot strictly from database Business records.
 * Never accepts or copies client-submitted pickup location details.
 */
export function buildVerifiedPickupSnapshot(business: any): IPickupSnapshot {
  const rawInstructions =
    typeof business?.pickupInstructions === 'string' && business.pickupInstructions.trim()
      ? business.pickupInstructions.trim()
      : typeof business?.policies?.deliveryInfo === 'string'
        ? business.policies.deliveryInfo.trim()
        : '';

  return {
    businessName: String(business?.name || '').trim(),
    address: String(business?.address || '').trim(),
    city: String(business?.city || '').trim(),
    state: String(business?.state || '').trim(),
    postalCode: String(business?.postalCode || '').trim(),
    country: String(business?.country || 'India').trim() || 'India',
    phone: String(business?.phone || '').trim(),
    latitude: typeof business?.latitude === 'number' ? business.latitude : null,
    longitude: typeof business?.longitude === 'number' ? business.longitude : null,
    openingHours: business?.openingHours ? { ...business.openingHours } : null,
    pickupInstructions: rawInstructions,
    capturedAt: new Date(),
  };
}

export async function recordPickupReadySideEffects(params: {
  order: any;
  business: any;
  actorId: string;
  actorRole: string;
  now: Date;
}) {
  const { order, business, actorId, actorRole, now } = params;
  const locationText = formatPickupAddressLine(order.pickupSnapshot || business);
  const instructionsText =
    order.pickupSnapshot?.pickupInstructions ||
    business?.pickupInstructions ||
    '';

  try {
    await AuditLog.create({
      actor: actorId,
      actorRole,
      action: 'order.ready_for_pickup',
      targetType: 'order',
      targetId: String(order._id),
      details: {
        orderNumber: order.orderNumber,
        businessId: String(order.business),
        readyForPickupAt: now.toISOString(),
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  try {
    const locationPart = locationText ? ` at ${locationText}` : '';
    const instrPart = instructionsText ? ` Instructions: ${instructionsText}` : '';
    await createSafeOrderNotification({
      userId: String(order.customer),
      recipientRole: 'customer',
      title: `Order #${order.orderNumber} Status: Ready for Pickup`,
      message: `${business?.name || order.businessName || 'The store'} marked your order #${order.orderNumber} as Ready for Pickup${locationPart}.${instrPart}`,
      type: 'order',
      eventType: 'order_ready_for_pickup',
      orderId: String(order._id),
      businessId: order.business ? String(order.business) : '',
      eventKey: `pickup_ready_direct:customer:${String(order._id)}`,
      metadata: { orderNumber: order.orderNumber, orderStatus: 'Ready' },
    });

    await dispatchTransactionalEmail({
      eventKey: `email:pickup_ready_direct:customer:${String(order._id)}`,
      eventType: 'order_ready_for_pickup',
      recipientRole: 'customer',
      recipientUserId: String(order.customer),
      recipientNameFallback: order.customerName,
      orderId: String(order._id),
      settingToggleKey: 'orderStatusEmailsEnabled',
      buildContent: ({ recipientName, brand }) =>
        buildOrderStatusCustomerEmailContent({
          brand,
          recipientName,
          orderId: String(order._id),
          orderNumber: String(order.orderNumber),
          businessName: business?.name || order.businessName || 'The store',
          statusLabel: 'Ready for Pickup',
          summaryText: `${business?.name || order.businessName || 'The store'} marked your order #${order.orderNumber} as Ready for Pickup${locationPart}.${instrPart}`,
          nextStepText: 'Visit the store counter to collect your order.',
          totalAmount: Number(order.totalAmount || 0),
        }),
    });

    await dispatchOrderStatusMessaging({
      order,
      businessName: business?.name || order.businessName || 'The store',
      targetStatus: 'Ready',
      statusSequence: 'ready_pickup_direct',
    });
  } catch (notifyErr) {
    console.warn('[Pickup Ready Notification Warning]:', notifyErr);
  }
}

export interface CompletePickupHandoverInput {
  orderId: unknown;
  otp?: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  note?: unknown;
  verificationMethod?: unknown;
  adminOverride?: boolean;
}

/**
 * Enforces verified Pickup OTP handover completion (`Ready` -> `Completed`).
 * Rejects unverified manual handover bypasses unless an authorized admin
 * supplies explicit override authorization.
 */
export async function completePickupHandover(input: CompletePickupHandoverInput) {
  return verifyPickupOtpAndCompleteHandover({
    orderId: input.orderId,
    otp: input.otp,
    actorId: input.actorId,
    actorName: input.actorName,
    actorRole: input.actorRole,
    note: input.note,
    adminOverride: input.adminOverride,
  });
}
