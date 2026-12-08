import { Notification } from '../types/index.js';

export function resolveNotificationOrderId(notif: Notification): string {
  const raw = notif.relatedOrder || (notif.type === 'order' ? notif.relatedId : '');
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Resolves the role-authorized route for a notification click.
 * Never returns another portal's route for the active user's role.
 */
export function resolveNotificationTargetRoute(
  notif: Notification,
  userRole?: string
): string | null {
  const isOrderMsg =
    notif.type === 'message' &&
    (notif.eventType === 'order_message' || Boolean(notif.metadata?.conversationId));
  const orderId = resolveNotificationOrderId(notif);

  if (isOrderMsg) {
    const convId =
      typeof notif.metadata?.conversationId === 'string' ? notif.metadata.conversationId.trim() : '';
    if (userRole === 'owner' || userRole === 'business_owner') {
      if (convId) return `/business/messages?conversationId=${encodeURIComponent(convId)}`;
      if (orderId) return `/business/messages?orderId=${encodeURIComponent(orderId)}`;
      return '/business/messages';
    }
    if (orderId) {
      return `/customer/orders/${encodeURIComponent(orderId)}?openChat=1`;
    }
  }

  if (notif.type === 'return' || Boolean(notif.metadata?.returnRequestId)) {
    const rid =
      typeof notif.metadata?.returnRequestId === 'string' ? notif.metadata.returnRequestId.trim() : '';
    const suffix = rid ? `?requestId=${encodeURIComponent(rid)}` : '';
    if (userRole === 'admin' || userRole === 'superadmin') {
      return `/admin/returns${suffix}`;
    }
    if (userRole === 'owner' || userRole === 'business_owner') {
      return `/business/returns${suffix}`;
    }
    return `/customer/returns${suffix}`;
  }

  if (notif.type === 'support' || Boolean(notif.metadata?.ticketId)) {
    const tid =
      typeof notif.metadata?.ticketId === 'string' ? notif.metadata.ticketId.trim() : '';
    const suffix = tid ? `?ticketId=${encodeURIComponent(tid)}` : '';
    if (userRole === 'admin' || userRole === 'superadmin') {
      return `/admin/support${suffix}`;
    }
    if (userRole === 'owner' || userRole === 'business_owner') {
      return `/business/support${suffix}`;
    }
    return `/customer/support${suffix}`;
  }

  if (orderId) {
    if (userRole === 'owner' || userRole === 'business_owner') {
      return `/business/orders?orderId=${encodeURIComponent(orderId)}`;
    }
    if (userRole === 'admin' || userRole === 'superadmin') {
      return `/admin/orders?orderId=${encodeURIComponent(orderId)}`;
    }
    if (userRole === 'delivery_person') {
      return `/delivery/orders?orderId=${encodeURIComponent(orderId)}`;
    }
    return `/customer/orders/${encodeURIComponent(orderId)}`;
  }

  if (
    notif.type === 'loyalty' ||
    String(notif.eventType || '').startsWith('loyalty_') ||
    String(notif.eventType || '').startsWith('referral_')
  ) {
    if (userRole === 'admin' || userRole === 'superadmin') return '/admin/loyalty';
    return '/customer/rewards';
  }
  if (notif.type === 'offer' || notif.type === 'campaign' || Boolean(notif.metadata?.campaignId)) {
    if (userRole === 'admin' || userRole === 'superadmin') return '/admin/campaigns';
    if (userRole === 'owner' || userRole === 'business_owner') return '/business/offers';
    return '/customer/coupons';
  }
  if (notif.type === 'inventory' && (userRole === 'owner' || userRole === 'business_owner')) {
    return '/business/inventory';
  }
  if (notif.type === 'review' && (userRole === 'owner' || userRole === 'business_owner')) {
    return '/business/reviews';
  }
  return null;
}

export function resolveNotificationsCenterPath(userRole?: string): string {
  if (userRole === 'owner' || userRole === 'business_owner') return '/business/notifications';
  if (userRole === 'admin' || userRole === 'superadmin') return '/admin/notifications';
  return '/notifications';
}
