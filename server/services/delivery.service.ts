import { AuditLog, Business, Notification, Order, User } from '../db/db.js';
import {
  isAdminRole,
  isDeliveryPersonRole,
  isMerchantRole,
} from '../middleware/rbac.js';
import {
  IDeliveryAssignment,
  IDeliveryAssignmentHistoryEntry,
  IDeliveryDispatchSnapshot,
  IDeliveryHandover,
} from '../models/Order.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import {
  buildOrderStatusCustomerEmailContent,
  dispatchTransactionalEmail,
} from './email.service.js';
import { dispatchOrderStatusMessaging } from './messagingNotifications.service.js';
import { processOrderLoyaltyAndReferralOnStateChange } from './referral.service.js';

const VALID_ORDER_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const ACTIVE_THIRD_PARTY_BOOKING_STATUSES = new Set([
  'booking_pending',
  'booked',
  'pickup_assigned',
  'picked_up',
  'in_transit',
  'delivered',
]);

export class DeliveryError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'DELIVERY_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'DeliveryError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function formatDispatchAddressLine(source: any): string {
  if (!source || typeof source !== 'object') return '';
  return [source.address, source.city, source.state, source.postalCode]
    .filter((v) => typeof v === 'string' && v.trim())
    .map((v) => v.trim())
    .join(', ');
}

/**
 * Builds an authoritative dispatch snapshot strictly from database Business records.
 * Never accepts or copies client-submitted dispatch location or delivery policy text.
 */
export function buildVerifiedDispatchSnapshot(business: any): IDeliveryDispatchSnapshot {
  const rawInstructions =
    typeof business?.deliveryInstructions === 'string' && business.deliveryInstructions.trim()
      ? business.deliveryInstructions.trim()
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
    deliveryInstructions: rawInstructions,
    capturedAt: new Date(),
  };
}

/**
 * Strips internal staff IDs and merchant assignment audit history when showing
 * assigned delivery contact information to customers.
 */
export function sanitizeDeliveryAssignmentForCustomer(assignment: any) {
  if (!assignment || typeof assignment !== 'object' || !assignment.deliveryPersonName) {
    return null;
  }
  return {
    deliveryPersonName: String(assignment.deliveryPersonName).trim(),
    deliveryPersonPhone: typeof assignment.deliveryPersonPhone === 'string' ? assignment.deliveryPersonPhone.trim() : '',
    assignedAt: assignment.assignedAt || null,
  };
}

/**
 * Privacy-minimized order projection for assigned delivery personnel.
 * Includes only delivery destination, ordered items needed for handover, COD amount,
 * and dispatch instructions. Excludes financial/settlement internals and unrelated metadata.
 */
export function serializeOrderForDeliveryPerson(order: any) {
  if (!order) return order;
  const obj = typeof order.toObject === 'function' ? order.toObject() : { ...order };
  const items = Array.isArray(obj.items) ? obj.items : [];

  return {
    _id: String(obj._id),
    orderNumber: obj.orderNumber,
    business: String(obj.business || ''),
    businessName: obj.businessName || '',
    customerName: obj.customerName || '',
    phone: obj.phone || '',
    deliveryType: obj.deliveryType,
    orderStatus: obj.orderStatus,
    paymentMethod: obj.paymentMethod,
    paymentStatus: obj.paymentStatus,
    paymentConfirmedAt: obj.paymentConfirmedAt || null,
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
        }
      : null,
    notes: obj.notes || '',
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
    deliveryDispatchSnapshot: obj.deliveryDispatchSnapshot
      ? {
          businessName: obj.deliveryDispatchSnapshot.businessName || obj.businessName || '',
          address: obj.deliveryDispatchSnapshot.address || '',
          city: obj.deliveryDispatchSnapshot.city || '',
          state: obj.deliveryDispatchSnapshot.state || '',
          postalCode: obj.deliveryDispatchSnapshot.postalCode || '',
          country: obj.deliveryDispatchSnapshot.country || 'India',
          phone: obj.deliveryDispatchSnapshot.phone || '',
          deliveryInstructions: obj.deliveryDispatchSnapshot.deliveryInstructions || '',
        }
      : null,
    deliverySnapshot: obj.deliverySnapshot
      ? {
          fulfillmentMethod: obj.deliverySnapshot.fulfillmentMethod,
          zoneName: obj.deliverySnapshot.zoneName || '',
          estimatedDeliveryTime: obj.deliverySnapshot.estimatedDeliveryTime || '',
        }
      : null,
    deliveryAssignment: obj.deliveryAssignment
      ? {
          deliveryPersonId: String(obj.deliveryAssignment.deliveryPersonId || ''),
          deliveryPersonName: obj.deliveryAssignment.deliveryPersonName || '',
          deliveryPersonPhone: obj.deliveryAssignment.deliveryPersonPhone || '',
          assignedAt: obj.deliveryAssignment.assignedAt || null,
        }
      : null,
    deliveryHandover: obj.deliveryHandover
      ? {
          completedAt: obj.deliveryHandover.completedAt,
          completedBy: String(obj.deliveryHandover.completedBy || ''),
          completedByName: obj.deliveryHandover.completedByName || '',
          completedByRole: obj.deliveryHandover.completedByRole || '',
          note: obj.deliveryHandover.note || '',
        }
      : null,
    deliveryFailure: obj.deliveryFailure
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
          lastAttemptAt: obj.deliveryFailure.lastAttemptAt || null,
          lastRetryAt: obj.deliveryFailure.lastRetryAt || null,
          scheduledRetryFor: obj.deliveryFailure.scheduledRetryFor || null,
        }
      : null,
    dispatchedAt: obj.dispatchedAt || null,
    outForDeliveryAt: obj.outForDeliveryAt || null,
    deliveredAt: obj.deliveredAt || null,
    lastStatusUpdateAt: obj.lastStatusUpdateAt || obj.updatedAt || obj.createdAt || null,
    items: items.map((item: any) => ({
      product: String(item.product || ''),
      variantId: item.variantId || null,
      variantName: item.variantName || '',
      name: item.name,
      price: Number(item.price || 0),
      quantity: Number(item.quantity || 1),
      image: item.image || '',
    })),
    subtotal: Number(obj.subtotal || 0),
    discount: Number(obj.discount || 0),
    deliveryFee: Number(obj.deliveryFee || 0),
    taxAmount: Number(obj.taxAmount || 0),
    totalAmount: Number(obj.totalAmount || 0),
    statusHistory: Array.isArray(obj.statusHistory)
      ? obj.statusHistory.map((h: any) => ({
          previousStatus: h.previousStatus || null,
          newStatus: h.newStatus,
          reason: h.reason || '',
          timestamp: h.timestamp,
        }))
      : [],
    createdAt: obj.createdAt,
    updatedAt: obj.updatedAt,
  };
}

export async function assignDeliveryPersonToOrder(params: {
  orderId: unknown;
  deliveryPersonId: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  note?: unknown;
}) {
  const orderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!orderId || !VALID_ORDER_ID_RE.test(orderId)) {
    throw new DeliveryError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const isMerchant = isMerchantRole(params.actorRole);
  if (!isAdmin && !isMerchant) {
    throw new DeliveryError(
      403,
      'Forbidden. Only the owning merchant or an administrator can assign delivery personnel.',
      'ASSIGNMENT_FORBIDDEN'
    );
  }

  const deliveryPersonId =
    typeof params.deliveryPersonId === 'string' ? params.deliveryPersonId.trim() : '';
  if (!deliveryPersonId || !VALID_ORDER_ID_RE.test(deliveryPersonId)) {
    throw new DeliveryError(400, 'A valid deliveryPersonId is required.', 'INVALID_DELIVERY_PERSON_ID');
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new DeliveryError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const business = await Business.findById(String(order.business));
  if (!business || business.isDeleted) {
    throw new DeliveryError(404, 'Associated business not found.', 'BUSINESS_NOT_FOUND');
  }

  if (!isAdmin) {
    if (String(business.owner) !== String(params.actorId)) {
      throw new DeliveryError(
        403,
        'Forbidden. You do not own the business associated with this order.',
        'OWNERSHIP_MISMATCH'
      );
    }
    if (business.status !== 'active') {
      throw new DeliveryError(
        403,
        'Storefront must be approved and active to manage delivery assignments.',
        'BUSINESS_NOT_ACTIVE'
      );
    }
  }

  if (order.deliveryType !== 'delivery') {
    throw new DeliveryError(
      400,
      'Pickup orders cannot be assigned to delivery personnel.',
      'PICKUP_ORDER_NOT_DELIVERABLE'
    );
  }

  if (['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)) {
    throw new DeliveryError(
      400,
      `Cannot assign delivery personnel to a ${order.orderStatus.toLowerCase()} order.`,
      'ORDER_NOT_ASSIGNABLE_STATUS'
    );
  }

  if (
    order.deliveryFulfillmentMode === 'third_party' &&
    ACTIVE_THIRD_PARTY_BOOKING_STATUSES.has(String(order.thirdPartyDelivery?.status || ''))
  ) {
    throw new DeliveryError(
      409,
      'This order has an active third-party delivery partner booking. Cancel the partner booking before assigning store delivery staff.',
      'THIRD_PARTY_BOOKING_ACTIVE'
    );
  }

  const targetUser: any = await User.findById(deliveryPersonId).lean();
  if (!targetUser) {
    throw new DeliveryError(404, 'Selected delivery person was not found.', 'DELIVERY_PERSON_NOT_FOUND');
  }

  if (targetUser.role !== 'delivery_person') {
    throw new DeliveryError(
      400,
      'Selected user is not a registered delivery person account.',
      'INVALID_DELIVERY_PERSON_ROLE'
    );
  }

  const staffStatus = targetUser.status || 'active';
  if (staffStatus !== 'active') {
    throw new DeliveryError(
      400,
      `Selected delivery person account is currently ${staffStatus} and cannot be assigned orders.`,
      'DELIVERY_PERSON_INACTIVE'
    );
  }

  if (String(targetUser.assignedBusiness || '') !== String(order.business)) {
    throw new DeliveryError(
      403,
      'Selected delivery person is not affiliated with this store.',
      'DELIVERY_PERSON_WRONG_BUSINESS'
    );
  }

  const previousAssignment = order.deliveryAssignment || null;
  const previousDriverId = previousAssignment?.deliveryPersonId
    ? String(previousAssignment.deliveryPersonId)
    : null;

  if (previousDriverId === deliveryPersonId) {
    return {
      order,
      idempotentReplay: true,
      action: 'unchanged' as const,
    };
  }

  const now = new Date();
  const cleanNote =
    typeof params.note === 'string' ? params.note.trim().slice(0, 300) : '';
  const action: 'assigned' | 'reassigned' = previousDriverId ? 'reassigned' : 'assigned';

  const existingHistory = Array.isArray(previousAssignment?.history)
    ? previousAssignment.history.map((entry: any) => ({ ...entry }))
    : [];

  const historyEntry: IDeliveryAssignmentHistoryEntry = {
    previousDeliveryPersonId: previousDriverId,
    previousDeliveryPersonName: previousAssignment?.deliveryPersonName || '',
    deliveryPersonId,
    deliveryPersonName: String(targetUser.name || 'Delivery Partner').trim(),
    deliveryPersonPhone: typeof targetUser.phone === 'string' ? targetUser.phone.trim() : '',
    assignedBy: String(params.actorId),
    assignedByName: params.actorName || '',
    assignedByRole: params.actorRole,
    action,
    note: cleanNote,
    assignedAt: now,
  };

  const nextAssignment: IDeliveryAssignment = {
    deliveryPersonId,
    deliveryPersonName: historyEntry.deliveryPersonName,
    deliveryPersonPhone: historyEntry.deliveryPersonPhone,
    assignedBy: String(params.actorId),
    assignedByName: params.actorName || '',
    assignedByRole: params.actorRole,
    assignedAt: now,
    reassignmentCount: previousDriverId
      ? Number(previousAssignment?.reassignmentCount || 0) + 1
      : 0,
    history: [...existingHistory, historyEntry],
  };

  const atomicFilter: Record<string, any> = {
    _id: String(order._id),
    deliveryType: 'delivery',
    orderStatus: { $in: ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'] },
  };
  if (previousDriverId) {
    atomicFilter['deliveryAssignment.deliveryPersonId'] = previousDriverId;
  } else {
    atomicFilter.$or = [
      { deliveryAssignment: null },
      { deliveryAssignment: { $exists: false } },
    ];
  }

  const updated = await Order.findOneAndUpdate(
    atomicFilter,
    {
      $set: {
        deliveryAssignment: nextAssignment,
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DeliveryError(
      409,
      'Order assignment or status was concurrently modified. Please refresh and try again.',
      'CONCURRENT_ASSIGNMENT_CONFLICT'
    );
  }

  try {
    await AuditLog.create({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: action === 'reassigned' ? 'order.delivery_reassigned' : 'order.delivery_assigned',
      targetType: 'order',
      targetId: String(updated._id),
      details: {
        orderNumber: updated.orderNumber,
        businessId: String(updated.business),
        previousDeliveryPersonId: previousDriverId,
        deliveryPersonId,
        deliveryPersonName: historyEntry.deliveryPersonName,
        note: cleanNote,
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  try {
    const dispatchAddress = formatDispatchAddressLine(updated.deliveryDispatchSnapshot || business);
    const dispatchPart = dispatchAddress ? ` Dispatch from ${dispatchAddress}.` : '';
    await createSafeOrderNotification({
      userId: deliveryPersonId,
      recipientRole: 'delivery_person',
      title: `New Delivery Assignment: #${updated.orderNumber}`,
      message: `${business.name || updated.businessName} assigned delivery order #${updated.orderNumber} to you.${dispatchPart}`,
      type: 'order',
      eventType: 'delivery_assigned',
      orderId: String(updated._id),
      businessId: updated.business ? String(updated.business) : '',
      metadata: { orderNumber: updated.orderNumber, orderStatus: updated.orderStatus },
    });

    if (previousDriverId && previousDriverId !== deliveryPersonId) {
      await createSafeOrderNotification({
        userId: previousDriverId,
        recipientRole: 'delivery_person',
        title: `Delivery Reassigned: #${updated.orderNumber}`,
        message: `Order #${updated.orderNumber} has been reassigned by ${business.name || updated.businessName}.`,
        type: 'order',
        eventType: 'delivery_reassigned',
        orderId: String(updated._id),
        businessId: updated.business ? String(updated.business) : '',
        metadata: { orderNumber: updated.orderNumber, orderStatus: updated.orderStatus },
      });
    }
  } catch (notifyErr) {
    console.warn('[Delivery Assignment Notification Warning]:', notifyErr);
  }

  return {
    order: updated,
    idempotentReplay: false,
    action,
  };
}

export async function completeDeliveryHandover(params: {
  orderId: unknown;
  actorId: string;
  actorName?: string;
  actorRole: string;
  note?: unknown;
  adminOverride?: boolean;
}) {
  const orderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!orderId || !VALID_ORDER_ID_RE.test(orderId)) {
    throw new DeliveryError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }

  const isAdmin = isAdminRole(params.actorRole);
  const isMerchant = isMerchantRole(params.actorRole);
  const isDeliveryStaff = isDeliveryPersonRole(params.actorRole);
  if (!isAdmin && !isMerchant && !isDeliveryStaff) {
    throw new DeliveryError(
      403,
      'Forbidden. Customers cannot mark delivery orders as delivered.',
      'DELIVERY_COMPLETE_FORBIDDEN'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new DeliveryError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const business = await Business.findById(String(order.business));
  if (!business || business.isDeleted) {
    throw new DeliveryError(404, 'Associated business not found.', 'BUSINESS_NOT_FOUND');
  }

  if (!isAdmin) {
    if (isMerchant) {
      if (String(business.owner) !== String(params.actorId)) {
        throw new DeliveryError(
          403,
          'Forbidden. You do not own the business associated with this order.',
          'OWNERSHIP_MISMATCH'
        );
      }
      if (business.status !== 'active') {
        throw new DeliveryError(
          403,
          'Storefront must be approved and active to complete deliveries.',
          'BUSINESS_NOT_ACTIVE'
        );
      }
    } else if (isDeliveryStaff) {
      const driverUser: any = await User.findById(String(params.actorId))
        .select('role status assignedBusiness name')
        .lean();
      if (
        !driverUser ||
        driverUser.role !== 'delivery_person' ||
        (driverUser.status || 'active') !== 'active' ||
        String(driverUser.assignedBusiness || '') !== String(order.business)
      ) {
        throw new DeliveryError(
          403,
          'Forbidden. Your delivery account is not active for this business.',
          'DELIVERY_STAFF_UNAUTHORIZED'
        );
      }
      if (String(order.deliveryAssignment?.deliveryPersonId || '') !== String(params.actorId)) {
        throw new DeliveryError(
          403,
          'Forbidden. You are not assigned to deliver this order.',
          'DELIVERY_NOT_ASSIGNED_TO_CALLER'
        );
      }
    }
  }

  if (order.deliveryType !== 'delivery') {
    throw new DeliveryError(
      400,
      'Pickup orders cannot be completed through merchant delivery handover. Use pickup handover verification instead.',
      'PICKUP_ORDER_NOT_DELIVERABLE'
    );
  }

  if (order.orderStatus === 'Completed' || order.deliveredAt || order.deliveryHandover?.completedAt) {
    throw new DeliveryError(
      409,
      'Delivery has already been completed for this order.',
      'DELIVERY_ALREADY_COMPLETED'
    );
  }

  if (['Cancelled', 'Rejected'].includes(order.orderStatus)) {
    throw new DeliveryError(
      400,
      `Cannot complete delivery for a ${order.orderStatus.toLowerCase()} order.`,
      'INVALID_DELIVERY_STATUS'
    );
  }

  const allowOverride = Boolean(isAdmin && params.adminOverride);
  if (order.deliveryFailure?.status === 'final_failure' && !allowOverride) {
    throw new DeliveryError(
      409,
      'Cannot complete delivery after final failure escalation. Resolve via admin override or cancel the order.',
      'DELIVERY_FINAL_FAILURE_BLOCKED'
    );
  }
  if (
    order.deliveryFulfillmentMode === 'third_party' &&
    ACTIVE_THIRD_PARTY_BOOKING_STATUSES.has(String(order.thirdPartyDelivery?.status || '')) &&
    !allowOverride
  ) {
    throw new DeliveryError(
      403,
      'Delivery status for a third-party booked order is managed by verified partner delivery events (or cancelled pre-pickup / admin override).',
      'THIRD_PARTY_STATUS_PROTECTED'
    );
  }
  if (order.orderStatus !== 'Out for Delivery' && !allowOverride) {
    throw new DeliveryError(
      400,
      `Invalid status transition from "${order.orderStatus}" to "Completed" for delivery order. Mark the order "Out for Delivery" before confirming delivery.`,
      'DELIVERY_NOT_DISPATCHED'
    );
  }

  const now = new Date();
  const cleanNote =
    typeof params.note === 'string' ? params.note.trim().slice(0, 300) : '';
  const historyReason = allowOverride
    ? `[Admin Override] ${cleanNote || 'Delivery completed by administrator'}`
    : cleanNote || 'Delivered to customer';

  const handoverRecord: IDeliveryHandover = {
    completedAt: now,
    completedBy: String(params.actorId),
    completedByName: params.actorName || '',
    completedByRole: params.actorRole,
    note: cleanNote,
  };

  const resolveFailureSet =
    order.deliveryFailure &&
    ['delayed', 'temporary_failure', 'retry_scheduled', 'final_failure'].includes(
      String(order.deliveryFailure.status || '')
    )
      ? {
          'deliveryFailure.status': 'resolved',
          'deliveryFailure.canRetry': false,
          'deliveryFailure.requiresManualAction': false,
          'deliveryFailure.resolvedAt': now,
          'deliveryFailure.nextAction': 'Delivery completed successfully.',
        }
      : {};

  const updated = await Order.findOneAndUpdate(
    {
      _id: String(order._id),
      deliveryType: 'delivery',
      orderStatus: order.orderStatus,
      deliveredAt: null,
    },
    {
      $set: {
        orderStatus: 'Completed',
        lastStatusUpdateAt: now,
        dispatchedAt: order.dispatchedAt || order.outForDeliveryAt || now,
        deliveredAt: now,
        deliveryHandover: handoverRecord,
        ...resolveFailureSet,
      },
      $push: {
        statusHistory: {
          previousStatus: order.orderStatus,
          newStatus: 'Completed',
          actor: String(params.actorId),
          actorRole: params.actorRole,
          reason: historyReason,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DeliveryError(
      409,
      'Order status was concurrently updated or already completed. Please refresh and try again.',
      'CONCURRENT_DELIVERY_COMPLETE'
    );
  }

  try {
    await AuditLog.create({
      actor: String(params.actorId),
      actorRole: params.actorRole,
      action: 'order.delivery_completed',
      targetType: 'order',
      targetId: String(updated._id),
      details: {
        orderNumber: updated.orderNumber,
        businessId: String(updated.business),
        deliveredAt: now.toISOString(),
        assignedDeliveryPersonId: updated.deliveryAssignment?.deliveryPersonId || null,
        note: cleanNote,
      },
    });
  } catch {
    // Non-blocking audit log fallback
  }

  try {
    await createSafeOrderNotification({
      userId: String(updated.customer),
      recipientRole: 'customer',
      title: `Order #${updated.orderNumber} Delivered`,
      message: `${business.name || updated.businessName} has confirmed delivery of your order #${updated.orderNumber}.`,
      type: 'order',
      eventType: 'order_delivered',
      orderId: String(updated._id),
      businessId: updated.business ? String(updated.business) : '',
      eventKey: `order_delivered:customer:${String(updated._id)}`,
      metadata: { orderNumber: updated.orderNumber, orderStatus: 'Delivered' },
    });

    await dispatchTransactionalEmail({
      eventKey: `email:order_delivered:customer:${String(updated._id)}`,
      eventType: 'order_delivered',
      recipientRole: 'customer',
      recipientUserId: String(updated.customer),
      recipientNameFallback: updated.customerName,
      orderId: String(updated._id),
      settingToggleKey: 'orderStatusEmailsEnabled',
      buildContent: ({ recipientName, brand }) =>
        buildOrderStatusCustomerEmailContent({
          brand,
          recipientName,
          orderId: String(updated._id),
          orderNumber: String(updated.orderNumber),
          businessName: business.name || updated.businessName || 'Store',
          statusLabel: 'Delivered',
          summaryText: `${business.name || updated.businessName} has confirmed delivery of your order #${updated.orderNumber}.`,
          nextStepText: 'We hope you enjoy your order! View details or receipts anytime in LocalHub.',
          totalAmount: Number(updated.totalAmount || 0),
        }),
    });

    await dispatchOrderStatusMessaging({
      order: updated,
      businessName: business.name || updated.businessName || 'Store',
      targetStatus: 'Delivered',
      statusSequence: 'delivery_completed',
    });

    if (isDeliveryStaff && business.owner && String(business.owner) !== String(params.actorId)) {
      await createSafeOrderNotification({
        userId: String(business.owner),
        recipientRole: 'merchant',
        title: `Order #${updated.orderNumber} Delivered`,
        message: `${params.actorName || 'Assigned delivery staff'} marked order #${updated.orderNumber} as Delivered.`,
        type: 'order',
        eventType: 'order_delivered',
        orderId: String(updated._id),
        businessId: updated.business ? String(updated.business) : '',
        eventKey: `order_delivered:merchant:${String(updated._id)}`,
        metadata: { orderNumber: updated.orderNumber, orderStatus: 'Delivered' },
      });
    }
  } catch (notifyErr) {
    console.warn('[Delivery Completion Notification Warning]:', notifyErr);
  }

  try {
    await processOrderLoyaltyAndReferralOnStateChange({
      order: updated,
      actorId: String(params.actorId),
      actorRole: params.actorRole,
    });
  } catch (loyaltyErr) {
    console.warn('[Delivery Completion Loyalty Warning]:', loyaltyErr);
  }

  return updated;
}
