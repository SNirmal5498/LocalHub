import { Notification, PlatformSetting, User } from '../db/db.js';
import { NotificationRecipientRole } from '../models/Notification.js';
import { formatCurrency } from '../utils/currency.js';
import { emitNotificationRealtimeEvent } from './notificationRealtime.service.js';
import {
  buildMerchantNewOrderEmailContent,
  buildOrderCancellationEmailContent,
  buildOrderConfirmationCustomerEmailContent,
  buildOrderStatusCustomerEmailContent,
  buildSuperAdminPlatformEmailAlertContent,
  dispatchTransactionalEmail,
  OrderEmailLineItem,
} from './email.service.js';
import {
  dispatchCancellationMessaging,
  dispatchOrderPlacedMessaging,
  dispatchOrderStatusMessaging,
  dispatchSuperAdminCriticalMessagingAlert,
} from './messagingNotifications.service.js';

function extractOrderEmailItems(order: any): OrderEmailLineItem[] {
  if (!Array.isArray(order?.items)) return [];
  return order.items.slice(0, 8).map((item: any) => ({
    name: String(item?.name || 'Item').slice(0, 100),
    quantity: Math.max(1, Number(item?.quantity || 1)),
    subtotal: Number(item?.subtotal || Number(item?.price || 0) * Math.max(1, Number(item?.quantity || 1))),
  }));
}

export interface SafeNotificationInput {
  userId: string;
  recipientRole: NotificationRecipientRole;
  title: string;
  message: string;
  type?: string;
  eventType?: string;
  orderId?: string;
  businessId?: string;
  eventKey?: string;
  metadata?: Record<string, any>;
  dedupeWindowMs?: number;
}

export interface SafeNotificationResult {
  created: boolean;
  duplicate?: boolean;
  suppressed?: boolean;
  failed?: boolean;
  notification?: Record<string, any>;
}

const SENSITIVE_METADATA_KEYS = new Set([
  'password',
  'token',
  'refreshToken',
  'jwt',
  'secret',
  'webhookSecret',
  'signature',
  'phone',
  'address',
  'street',
  'otp',
  'otpPlaintext',
  'pickupOtpHash',
  'cardNumber',
]);

export function sanitizeNotificationMetadata(
  raw?: Record<string, any> | null
): Record<string, any> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (SENSITIVE_METADATA_KEYS.has(k)) continue;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
      clean[k] = v;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export function sanitizeNotificationForClient(doc: any) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    _id: String(plain._id),
    user: String(plain.user),
    recipientRole: plain.recipientRole || 'general',
    title: String(plain.title || ''),
    message: String(plain.message || ''),
    type: String(plain.type || 'general'),
    eventType: plain.eventType || '',
    relatedId: plain.relatedId ? String(plain.relatedId) : '',
    relatedOrder: plain.relatedOrder ? String(plain.relatedOrder) : plain.relatedId ? String(plain.relatedId) : '',
    relatedBusiness: plain.relatedBusiness ? String(plain.relatedBusiness) : '',
    metadata: sanitizeNotificationMetadata(plain.metadata),
    isRead: Boolean(plain.isRead),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

function getSafeFirstName(fullName?: string): string {
  const clean = typeof fullName === 'string' ? fullName.trim() : '';
  if (!clean) return 'Customer';
  return clean.split(/\s+/)[0].slice(0, 40) || 'Customer';
}

async function isInAppNotificationsEnabled(): Promise<boolean> {
  try {
    const setting = await PlatformSetting.findOne({ key: 'global' })
      .select('notificationConfig.inAppEnabled')
      .lean();
    if (setting?.notificationConfig?.inAppEnabled === false) {
      return false;
    }
  } catch {
    // Fail open for critical in-app notifications if settings query errors cleanly
  }
  return true;
}

/**
 * Safely persists an idempotent, sanitized in-app notification and emits a live SSE event
 * for the recipient without ever throwing or aborting committed order/payment operations.
 */
export async function createSafeOrderNotification(
  input: SafeNotificationInput
): Promise<SafeNotificationResult> {
  try {
    const cleanUserId = String(input.userId || '').trim();
    if (!cleanUserId) {
      return { created: false, failed: true };
    }

    const inAppEnabled = await isInAppNotificationsEnabled();
    if (!inAppEnabled) {
      return { created: false, suppressed: true };
    }

    const cleanOrderId = input.orderId ? String(input.orderId).trim() : '';
    const cleanBusinessId = input.businessId ? String(input.businessId).trim() : '';
    const cleanTitle = String(input.title || '').trim().slice(0, 200);
    const cleanMessage = String(input.message || '').trim().slice(0, 1000);
    const cleanEventKey = input.eventKey ? String(input.eventKey).trim().slice(0, 220) : undefined;

    if (!cleanTitle || !cleanMessage) {
      return { created: false, failed: true };
    }

    if (cleanEventKey) {
      const existingByKey = await Notification.findOne({ eventKey: cleanEventKey }).lean();
      if (existingByKey) {
        return {
          created: false,
          duplicate: true,
          notification: sanitizeNotificationForClient(existingByKey),
        };
      }
    } else if (input.dedupeWindowMs && input.dedupeWindowMs > 0) {
      const cutoff = new Date(Date.now() - input.dedupeWindowMs);
      const existsRecent = await Notification.findOne({
        user: cleanUserId,
        relatedId: cleanOrderId,
        title: cleanTitle,
        message: cleanMessage,
        createdAt: { $gte: cutoff },
      }).lean();
      if (existsRecent) {
        return {
          created: false,
          duplicate: true,
          notification: sanitizeNotificationForClient(existsRecent),
        };
      }
    }

    const createdDoc = await Notification.create({
      user: cleanUserId,
      recipientRole: input.recipientRole,
      title: cleanTitle,
      message: cleanMessage,
      type: input.type || 'order',
      eventType: input.eventType || '',
      relatedId: cleanOrderId || cleanBusinessId || '',
      relatedOrder: cleanOrderId,
      relatedBusiness: cleanBusinessId,
      ...(cleanEventKey ? { eventKey: cleanEventKey } : {}),
      metadata: sanitizeNotificationMetadata(input.metadata),
      isRead: false,
    });

    const sanitized = sanitizeNotificationForClient(createdDoc);
    const unreadCount = await Notification.countDocuments({
      user: cleanUserId,
      isRead: false,
    }).catch(() => undefined);

    emitNotificationRealtimeEvent(cleanUserId, {
      type: 'notification:created',
      notification: sanitized,
      ...(typeof unreadCount === 'number' ? { unreadCount } : {}),
    });

    return { created: true, notification: sanitized };
  } catch (err: any) {
    if (err?.code === 11000 && input.eventKey) {
      return { created: false, duplicate: true };
    }
    console.warn('[Order Notification Safe Error]:', err?.message || err);
    return { created: false, failed: true };
  }
}

/**
 * Targeted SuperAdmin platform-level order alert dispatcher.
 * Only sends concise alerts to active SuperAdmins on escalations / paid cancellations / gateway anomalies.
 */
export async function notifySuperAdminsPlatformOrderAlert(params: {
  orderId: string;
  businessId?: string;
  orderNumber: string;
  title: string;
  message: string;
  eventSubKey: string;
  eventType?: string;
  metadata?: Record<string, any>;
}) {
  try {
    const superAdmins = await User.find({
      role: 'superadmin',
      status: { $ne: 'suspended' },
    })
      .select('_id')
      .limit(20)
      .lean();

    if (!superAdmins.length) return;

    await Promise.allSettled(
      superAdmins.map(async sa => {
        await createSafeOrderNotification({
          userId: String(sa._id),
          recipientRole: 'superadmin',
          title: params.title,
          message: params.message,
          type: 'order',
          eventType: params.eventType || 'platform_order_alert',
          orderId: params.orderId,
          businessId: params.businessId,
          eventKey: `platform_alert:superadmin:${params.orderId}:${String(sa._id)}:${params.eventSubKey}`,
          metadata: {
            orderNumber: params.orderNumber,
            ...params.metadata,
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:platform_alert:sa:${params.orderId}:${String(sa._id)}:${params.eventSubKey}`,
          eventType: 'platform_order_alert',
          recipientRole: 'superadmin',
          recipientUserId: String(sa._id),
          orderId: params.orderId,
          settingToggleKey: 'disputeAlertEmailsEnabled',
          buildContent: ({ recipientName, brand }) =>
            buildSuperAdminPlatformEmailAlertContent({
              brand,
              adminName: recipientName,
              orderId: params.orderId,
              orderNumber: params.orderNumber,
              businessName: String(params.metadata?.businessName || 'LocalHub Store'),
              subject: `[${brand.platformName}] ${params.title}`,
              headline: params.title,
              summaryText: params.message,
              statusLabel: String(params.metadata?.orderStatus || params.metadata?.paymentStatus || 'Alert'),
                  totalAmount:
                    typeof params.metadata?.totalAmount === 'number'
                      ? params.metadata.totalAmount
                      : undefined,
                }),
            });

            await dispatchSuperAdminCriticalMessagingAlert({
              superAdminUserId: String(sa._id),
              orderId: params.orderId,
              orderNumber: params.orderNumber,
              businessId: params.businessId,
              eventSubKey: params.eventSubKey,
              title: params.title,
              summary: params.message,
            });
          })
    );
  } catch (err: any) {
    console.warn('[SuperAdmin Order Alert Warning]:', err?.message || err);
  }
}

export async function notifyOrderPlacedNotifications(params: {
  order: any;
  businessOwnerId?: string;
  businessName: string;
  customerName?: string;
}) {
  const { order, businessOwnerId, businessName, customerName } = params;
  if (!order) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const deliveryMode =
    order.deliveryType === 'pickup' ? 'Pickup' : 'Delivery';
  const totalLabel = formatCurrency(Number(order.totalAmount || 0));
  const pendingOnlineNote =
    order.paymentMethod === 'online'
      ? ' Complete verified online payment if still pending.'
      : '';

  const jobs: Promise<any>[] = [];

  const orderEmailItems = extractOrderEmailItems(order);

  if (order.customer) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(order.customer),
          recipientRole: 'customer',
          title: `Order #${orderNumber} Placed`,
          message: `${businessName} received your ${deliveryMode.toLowerCase()} order for ${totalLabel}.${pendingOnlineNote}`,
          type: 'order',
          eventType: 'order_placed',
          orderId,
          businessId: order.business ? String(order.business) : '',
          eventKey: `order_placed:customer:${orderId}`,
          metadata: {
            orderNumber,
            orderStatus: order.orderStatus || 'Pending',
            paymentStatus: order.paymentStatus || 'pending',
            deliveryType: order.deliveryType || 'pickup',
          },
        });

        if (order.couponCode && Number(order.discount || 0) > 0) {
          await createSafeOrderNotification({
            userId: String(order.customer),
            recipientRole: 'customer',
            title: `Coupon Applied: ${order.couponCode}`,
            message: `Your coupon ${order.couponCode} saved ${formatCurrency(Number(order.discount || 0))} on Order #${orderNumber}.`,
            type: 'order',
            eventType: 'coupon_applied',
            orderId,
            businessId: order.business ? String(order.business) : '',
            eventKey: `coupon_applied:customer:${orderId}`,
            metadata: {
              orderNumber,
              couponCode: String(order.couponCode),
              discountAmount: Number(order.discount || 0),
            },
          });
        }

        await dispatchTransactionalEmail({
          eventKey: `email:order_placed:customer:${orderId}`,
          eventType: 'order_confirmation',
          recipientRole: 'customer',
          recipientUserId: String(order.customer),
          recipientNameFallback: customerName || order.customerName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildOrderConfirmationCustomerEmailContent({
              brand,
              recipientName,
              orderId,
              orderNumber,
              businessName,
              orderStatus: String(order.orderStatus || 'Pending'),
              deliveryType: String(order.deliveryType || 'pickup'),
              paymentMethod: String(order.paymentMethod || 'cod'),
              paymentStatus: String(order.paymentStatus || 'pending'),
              totalAmount: Number(order.totalAmount || 0),
              items: orderEmailItems,
            }),
        });
      })()
    );
  }

  if (businessOwnerId) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(businessOwnerId),
          recipientRole: 'merchant',
          title: `New Order #${orderNumber}`,
          message: `${getSafeFirstName(customerName || order.customerName)} placed an order for ${totalLabel} (${deliveryMode}${
            order.paymentMethod === 'online' ? ' · Awaiting online payment confirmation' : ''
          }).`,
          type: 'order',
          eventType: 'order_placed',
          orderId,
          businessId: order.business ? String(order.business) : '',
          eventKey: `order_placed:merchant:${orderId}`,
          metadata: {
            orderNumber,
            orderStatus: order.orderStatus || 'Pending',
            paymentStatus: order.paymentStatus || 'pending',
            deliveryType: order.deliveryType || 'pickup',
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:order_placed:merchant:${orderId}`,
          eventType: 'merchant_new_order',
          recipientRole: 'merchant',
          recipientUserId: String(businessOwnerId),
          recipientNameFallback: businessName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildMerchantNewOrderEmailContent({
              brand,
              merchantName: recipientName,
              customerFirstName: getSafeFirstName(customerName || order.customerName),
              orderId,
              orderNumber,
              businessName,
              orderStatus: String(order.orderStatus || 'Pending'),
              deliveryType: String(order.deliveryType || 'pickup'),
              paymentMethod: String(order.paymentMethod || 'cod'),
              paymentStatus: String(order.paymentStatus || 'pending'),
              totalAmount: Number(order.totalAmount || 0),
              items: orderEmailItems,
            }),
        });
      })()
    );
  }

  jobs.push(
    dispatchOrderPlacedMessaging({
      order,
      businessOwnerId,
      businessName,
    })
  );

  await Promise.allSettled(jobs);
}

export async function notifyOrderStatusChangeNotifications(params: {
  order: any;
  business?: any;
  targetStatus: string;
  reason?: string;
  courierName?: string;
  statusSequence: number | string;
  adminOverride?: boolean;
  isDeliveryStaff?: boolean;
  actorId?: string;
  actorName?: string;
}) {
  const {
    order,
    business,
    targetStatus,
    reason,
    courierName,
    statusSequence,
    adminOverride,
    isDeliveryStaff,
    actorId,
    actorName,
  } = params;
  if (!order) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const storeName = business?.name || order.businessName || 'The store';
  const businessId = order.business ? String(order.business) : '';

  const statusLabel =
    targetStatus === 'Ready' && order.deliveryType === 'pickup'
      ? 'Ready for Pickup'
      : targetStatus === 'Ready' && order.deliveryType === 'delivery'
        ? 'Ready for Dispatch'
        : targetStatus;

  let customerMessage = `${storeName} updated order #${orderNumber} status to "${statusLabel}".`;
  if (targetStatus === 'Accepted') {
    customerMessage = `${storeName} accepted your order #${orderNumber}.`;
  } else if (targetStatus === 'Preparing') {
    customerMessage = `${storeName} started preparing your order #${orderNumber}.`;
  } else if (targetStatus === 'Rejected') {
    customerMessage = reason
      ? `${storeName} could not fulfill order #${orderNumber}: ${reason}`
      : `${storeName} rejected order #${orderNumber}.`;
  } else if (targetStatus === 'Out for Delivery') {
    const safeCourier = courierName ? ` (${courierName})` : '';
    customerMessage = `${storeName} dispatched order #${orderNumber} — out for delivery${safeCourier}.`;
  } else if (targetStatus === 'Delivered') {
    customerMessage = `${storeName} marked order #${orderNumber} as delivered.`;
  } else if (targetStatus === 'Completed') {
    customerMessage = `Order #${orderNumber} from ${storeName} is now completed.`;
  } else if (targetStatus === 'Cancelled') {
    customerMessage = reason
      ? `Order #${orderNumber} with ${storeName} was cancelled: ${reason}`
      : `Order #${orderNumber} with ${storeName} was cancelled.`;
  }

  const jobs: Promise<any>[] = [];

  if (order.customer) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(order.customer),
          recipientRole: 'customer',
          title: `Order #${orderNumber} Status: ${statusLabel}`,
          message: customerMessage,
          type: 'order',
          eventType: 'order_status_changed',
          orderId,
          businessId,
          eventKey: `order_status:customer:${orderId}:${targetStatus}:seq_${statusSequence}`,
          metadata: {
            orderNumber,
            orderStatus: targetStatus,
            paymentStatus: order.paymentStatus || 'pending',
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:order_status:customer:${orderId}:${targetStatus}:seq_${statusSequence}`,
          eventType: 'order_status_changed',
          recipientRole: 'customer',
          recipientUserId: String(order.customer),
          recipientNameFallback: order.customerName,
          orderId,
          settingToggleKey: ['Cancelled', 'Rejected'].includes(targetStatus)
            ? undefined
            : 'orderStatusEmailsEnabled',
          buildContent: ({ recipientName, brand }) => {
            if (targetStatus === 'Cancelled') {
              return buildOrderCancellationEmailContent({
                brand,
                recipientName,
                recipientRole: 'customer',
                orderId,
                orderNumber,
                businessName: storeName,
                subject: `[${brand.platformName}] Order #${orderNumber} Cancelled`,
                headline: `Order #${orderNumber} Cancelled`,
                summaryText: customerMessage,
                reason,
                statusLabel: 'Cancelled',
                totalAmount: Number(order.totalAmount || 0),
              });
            }
            return buildOrderStatusCustomerEmailContent({
              brand,
              recipientName,
              orderId,
              orderNumber,
              businessName: storeName,
              statusLabel,
              summaryText: customerMessage,
              nextStepText:
                targetStatus === 'Rejected'
                  ? 'Any eligible paid amounts will follow platform refund handling.'
                  : 'Track real-time progress and receipts on your LocalHub order page.',
              totalAmount: Number(order.totalAmount || 0),
              items: extractOrderEmailItems(order),
            });
          },
        });
      })()
    );
  }

  // Notify merchant when assigned courier completes/updates delivery OR when an admin intervenes
  if (
    business?.owner &&
    ((isDeliveryStaff && ['Delivered', 'Out for Delivery'].includes(targetStatus)) || adminOverride) &&
    String(business.owner) !== String(actorId || '')
  ) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(business.owner),
          recipientRole: 'merchant',
          title: `Order #${orderNumber} ${statusLabel}`,
          message: adminOverride
            ? `Platform administration updated order #${orderNumber} to "${statusLabel}"${reason ? ` (${reason})` : ''}.`
            : `${actorName || 'Assigned courier'} marked order #${orderNumber} as "${statusLabel}".`,
          type: 'order',
          eventType: 'order_status_changed',
          orderId,
          businessId,
          eventKey: `order_status:merchant:${orderId}:${targetStatus}:seq_${statusSequence}`,
          metadata: {
            orderNumber,
            orderStatus: targetStatus,
            adminOverride: Boolean(adminOverride),
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:order_status:merchant:${orderId}:${targetStatus}:seq_${statusSequence}`,
          eventType: 'merchant_order_status_changed',
          recipientRole: 'merchant',
          recipientUserId: String(business.owner),
          recipientNameFallback: storeName,
          orderId,
          settingToggleKey: 'orderStatusEmailsEnabled',
          buildContent: ({ recipientName, brand }) =>
            buildOrderCancellationEmailContent({
              brand,
              recipientName,
              recipientRole: 'merchant',
              orderId,
              orderNumber,
              businessName: storeName,
              subject: `[${brand.platformName}] Order #${orderNumber} Updated: ${statusLabel}`,
              headline: `Order #${orderNumber} ${statusLabel}`,
              summaryText: adminOverride
                ? `Platform administration updated order #${orderNumber} to "${statusLabel}".`
                : `${actorName || 'Assigned courier'} marked order #${orderNumber} as "${statusLabel}".`,
              reason,
              statusLabel,
              totalAmount: Number(order.totalAmount || 0),
            }),
        });
      })()
    );
  }

  // SuperAdmin receives only relevant platform-level order alerts (admin override or paid rejection/cancellation)
  if (
    adminOverride ||
    ((targetStatus === 'Rejected' || targetStatus === 'Cancelled') &&
      order.paymentStatus === 'paid')
  ) {
    jobs.push(
      notifySuperAdminsPlatformOrderAlert({
        orderId,
        businessId,
        orderNumber,
        title: adminOverride
          ? `Platform Override: Order #${orderNumber} -> ${statusLabel}`
          : `Platform Alert: Paid Order #${orderNumber} ${statusLabel}`,
        message: adminOverride
          ? `Admin override transitioned order #${orderNumber} to "${statusLabel}".`
          : `Paid order #${orderNumber} was marked "${statusLabel}". Review refund/settlement state cleanly.`,
        eventSubKey: `status_${targetStatus}_seq_${statusSequence}`,
        eventType: 'platform_order_alert',
        metadata: {
          orderStatus: targetStatus,
          paymentStatus: order.paymentStatus,
          adminOverride: Boolean(adminOverride),
        },
      })
    );
  }

  if (order.customer) {
    jobs.push(
      dispatchOrderStatusMessaging({
        order,
        businessName: storeName,
        targetStatus,
        statusSequence,
      })
    );
  }

  await Promise.allSettled(jobs);
}

export async function notifyOrderCancelledNotifications(params: {
  order: any;
  business?: any;
  reason?: string;
  cancelSequence?: number | string;
}) {
  const { order, business, reason, cancelSequence = 1 } = params;
  if (!order) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const businessId = order.business ? String(order.business) : '';
  const storeName = business?.name || order.businessName || 'the store';

  const jobs: Promise<any>[] = [];

  if (order.customer) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(order.customer),
          recipientRole: 'customer',
          title: `Order #${orderNumber} Status: Cancelled`,
          message: `You cancelled your order #${orderNumber} with ${storeName}.`,
          type: 'order',
          eventType: 'order_cancelled',
          orderId,
          businessId,
          eventKey: `order_cancelled:customer:${orderId}:seq_${cancelSequence}`,
          metadata: {
            orderNumber,
            orderStatus: 'Cancelled',
            paymentStatus: order.paymentStatus || 'pending',
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:order_cancelled:customer:${orderId}:seq_${cancelSequence}`,
          eventType: 'order_cancelled',
          recipientRole: 'customer',
          recipientUserId: String(order.customer),
          recipientNameFallback: order.customerName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildOrderCancellationEmailContent({
              brand,
              recipientName,
              recipientRole: 'customer',
              orderId,
              orderNumber,
              businessName: storeName,
              subject: `[${brand.platformName}] Order #${orderNumber} Cancellation Confirmation`,
              headline: `Order #${orderNumber} Cancelled`,
              summaryText: `Your cancellation of order #${orderNumber} with ${storeName} has been confirmed.${
                order.paymentStatus === 'paid'
                  ? ' You may submit or track refund processing from your order page.'
                  : ''
              }`,
              reason,
              statusLabel: 'Cancelled',
              totalAmount: Number(order.totalAmount || 0),
            }),
        });
      })()
    );
  }

  if (business?.owner) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(business.owner),
          recipientRole: 'merchant',
          title: `Order #${orderNumber} Cancelled by Customer`,
          message: `${getSafeFirstName(order.customerName)} cancelled order #${orderNumber}${reason ? ` (${reason})` : ''}.`,
          type: 'order',
          eventType: 'order_cancelled',
          orderId,
          businessId,
          eventKey: `order_cancelled:merchant:${orderId}:seq_${cancelSequence}`,
          metadata: {
            orderNumber,
            orderStatus: 'Cancelled',
            paymentStatus: order.paymentStatus || 'pending',
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:order_cancelled:merchant:${orderId}:seq_${cancelSequence}`,
          eventType: 'merchant_order_cancelled',
          recipientRole: 'merchant',
          recipientUserId: String(business.owner),
          recipientNameFallback: storeName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildOrderCancellationEmailContent({
              brand,
              recipientName,
              recipientRole: 'merchant',
              orderId,
              orderNumber,
              businessName: storeName,
              subject: `[${brand.platformName}] Order #${orderNumber} Cancelled by Customer`,
              headline: `Order #${orderNumber} Cancelled`,
              summaryText: `${getSafeFirstName(order.customerName)} cancelled order #${orderNumber} for ${storeName}. Reserved stock has been restored cleanly.`,
              reason,
              statusLabel: 'Cancelled',
              totalAmount: Number(order.totalAmount || 0),
            }),
        });
      })()
    );
  }

  if (order.paymentStatus === 'paid') {
    jobs.push(
      notifySuperAdminsPlatformOrderAlert({
        orderId,
        businessId,
        orderNumber,
        title: `Platform Alert: Paid Order #${orderNumber} Cancelled`,
        message: `Paid order #${orderNumber} was cancelled by customer. Check refund and commission settlement posture.`,
        eventSubKey: `cust_cancel_paid_seq_${cancelSequence}`,
        metadata: { orderStatus: 'Cancelled', paymentStatus: 'paid' },
      })
    );
  }

  jobs.push(
    dispatchCancellationMessaging({
      order,
      businessOwnerId: business?.owner ? String(business.owner) : undefined,
      businessName: storeName,
      kind: 'cancelled',
      reason,
      sequence: cancelSequence,
    })
  );

  await Promise.allSettled(jobs);
}

export async function notifyCancellationRequestedNotifications(params: {
  order: any;
  businessOwnerId?: string;
  businessName?: string;
  reason: string;
  requestSequence?: number | string;
}) {
  const { order, businessOwnerId, businessName, reason, requestSequence = 1 } = params;
  if (!order) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const businessId = order.business ? String(order.business) : '';

  const jobs: Promise<any>[] = [];

  if (order.customer) {
    jobs.push(
      createSafeOrderNotification({
        userId: String(order.customer),
        recipientRole: 'customer',
        title: `Cancellation Request Sent: Order #${orderNumber}`,
        message: `Your cancellation request for order #${orderNumber} has been sent to ${businessName || 'the store'} for review.`,
        type: 'order',
        eventType: 'cancellation_requested',
        orderId,
        businessId,
        eventKey: `cancel_req:customer:${orderId}:seq_${requestSequence}`,
        metadata: {
          orderNumber,
          orderStatus: order.orderStatus,
        },
      })
    );
  }

  if (businessOwnerId) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(businessOwnerId),
          recipientRole: 'merchant',
          title: `Cancellation Request: Order #${orderNumber}`,
          message: `${getSafeFirstName(order.customerName)} requested cancellation for order #${orderNumber} (${reason}). Please review.`,
          type: 'order',
          eventType: 'cancellation_requested',
          orderId,
          businessId,
          eventKey: `cancel_req:merchant:${orderId}:seq_${requestSequence}`,
          metadata: {
            orderNumber,
            orderStatus: order.orderStatus,
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:cancel_req:merchant:${orderId}:seq_${requestSequence}`,
          eventType: 'merchant_cancellation_requested',
          recipientRole: 'merchant',
          recipientUserId: String(businessOwnerId),
          recipientNameFallback: businessName || 'Merchant',
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildOrderCancellationEmailContent({
              brand,
              recipientName,
              recipientRole: 'merchant',
              orderId,
              orderNumber,
              businessName: businessName || order.businessName || 'your store',
              subject: `[${brand.platformName}] Cancellation Request for Order #${orderNumber}`,
              headline: `Customer Requested Cancellation (#${orderNumber})`,
              summaryText: `${getSafeFirstName(order.customerName)} submitted a cancellation request for order #${orderNumber}. Review and approve or decline it from your Merchant Orders dashboard.`,
              reason,
              statusLabel: String(order.orderStatus || 'Pending'),
              totalAmount: Number(order.totalAmount || 0),
            }),
        });
      })()
    );
  }

  jobs.push(
    dispatchCancellationMessaging({
      order,
      businessOwnerId: businessOwnerId ? String(businessOwnerId) : undefined,
      businessName: businessName || order.businessName || 'your store',
      kind: 'cancel_request',
      reason,
      sequence: requestSequence,
    })
  );

  await Promise.allSettled(jobs);
}

export async function notifyCancellationReviewedNotifications(params: {
  order: any;
  businessName?: string;
  approved: boolean;
  reason?: string;
  reviewSequence?: number | string;
}) {
  const { order, businessName, approved, reason, reviewSequence = 1 } = params;
  if (!order) return;

  const orderId = String(order._id);
  const orderNumber = String(order.orderNumber || orderId);
  const businessId = order.business ? String(order.business) : '';

  const jobs: Promise<any>[] = [];

  if (order.customer) {
    jobs.push(
      (async () => {
        await createSafeOrderNotification({
          userId: String(order.customer),
          recipientRole: 'customer',
          title: approved
            ? `Order #${orderNumber} Cancellation Approved`
            : `Cancellation Request Declined: Order #${orderNumber}`,
          message: approved
            ? `${businessName || 'Store'} approved your cancellation request.${
                order.paymentStatus === 'paid' ? ' You may submit a refund request if needed.' : ''
              }`
            : `${businessName || 'Store'} declined your cancellation request${reason ? `: ${reason}` : '.'}`,
          type: 'order',
          eventType: 'cancellation_reviewed',
          orderId,
          businessId,
          eventKey: `cancel_review:customer:${orderId}:${approved ? 'approved' : 'rejected'}:seq_${reviewSequence}`,
          metadata: {
            orderNumber,
            approved,
            orderStatus: order.orderStatus,
            paymentStatus: order.paymentStatus,
          },
        });

        await dispatchTransactionalEmail({
          eventKey: `email:cancel_review:customer:${orderId}:${approved ? 'approved' : 'rejected'}:seq_${reviewSequence}`,
          eventType: 'cancellation_reviewed',
          recipientRole: 'customer',
          recipientUserId: String(order.customer),
          recipientNameFallback: order.customerName,
          orderId,
          buildContent: ({ recipientName, brand }) =>
            buildOrderCancellationEmailContent({
              brand,
              recipientName,
              recipientRole: 'customer',
              orderId,
              orderNumber,
              businessName: businessName || order.businessName || 'Store',
              subject: approved
                ? `[${brand.platformName}] Cancellation Approved for Order #${orderNumber}`
                : `[${brand.platformName}] Cancellation Request Update for Order #${orderNumber}`,
              headline: approved
                ? `Cancellation Approved (#${orderNumber})`
                : `Cancellation Request Declined (#${orderNumber})`,
              summaryText: approved
                ? `${businessName || 'Store'} approved your cancellation request for order #${orderNumber}.${
                    order.paymentStatus === 'paid' ? ' You may request a refund on your order page.' : ''
                  }`
                : `${businessName || 'Store'} declined your cancellation request for order #${orderNumber}.`,
              reason,
              statusLabel: String(order.orderStatus || 'Updated'),
              totalAmount: Number(order.totalAmount || 0),
            }),
        });
      })()
    );
  }

  if (approved && order.paymentStatus === 'paid') {
    jobs.push(
      notifySuperAdminsPlatformOrderAlert({
        orderId,
        businessId,
        orderNumber,
        title: `Platform Alert: Approved Cancellation on Paid Order #${orderNumber}`,
        message: `Cancellation was approved on paid order #${orderNumber}. Refund processing may be initiated.`,
        eventSubKey: `cancel_approved_paid_seq_${reviewSequence}`,
        metadata: { orderStatus: order.orderStatus, paymentStatus: 'paid' },
      })
    );
  }

  jobs.push(
    dispatchCancellationMessaging({
      order,
      businessName: businessName || order.businessName || 'Store',
      kind: 'cancel_reviewed',
      approved,
      reason,
      sequence: reviewSequence,
    })
  );

  await Promise.allSettled(jobs);
}
