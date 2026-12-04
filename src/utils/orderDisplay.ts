import { Order, OrderStatus } from '../types/index.js';

export function getContextualOrderStatusLabel(
  status: string,
  deliveryType?: 'delivery' | 'pickup' | string
): string {
  if (status === 'Ready') {
    return deliveryType === 'delivery' ? 'Ready to Dispatch' : 'Ready for Pickup';
  }
  if (status === 'Preparing') {
    return 'Preparing';
  }
  return status;
}

export function getOrderStatusBadgeClasses(status: string): string {
  switch (status) {
    case 'Pending':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border-amber-200 dark:border-amber-800/60';
    case 'Accepted':
    case 'Preparing':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 border-sky-200 dark:border-sky-800/60';
    case 'Ready':
    case 'Out for Delivery':
      return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/60';
    case 'Completed':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60';
    case 'Cancelled':
    case 'Rejected':
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300 border-red-200 dark:border-red-800/60';
    default:
      return 'bg-neutral-100 text-neutral-800 dark:bg-neutral-800 dark:text-neutral-200 border-neutral-200 dark:border-neutral-700';
  }
}

export function getPaymentStatusBadgeClasses(paymentStatus: string): string {
  switch (paymentStatus) {
    case 'paid':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'failed':
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300';
    case 'refunded':
      return 'bg-purple-100 text-purple-800 dark:bg-purple-950/50 dark:text-purple-300';
    default:
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
  }
}

export function formatPaymentMethodLabel(method?: string): string {
  if (method === 'pay_at_store') return 'Pay at Store';
  if (method === 'cod') return 'Cash on Delivery';
  return method || 'Offline';
}

export function formatOrderTimelineStepLabel(
  step: string,
  deliveryType?: 'delivery' | 'pickup' | string
): string {
  if (step === 'Ready') {
    return deliveryType === 'delivery' ? 'Ready' : 'Ready for Pickup';
  }
  return step;
}

export function getLatestRejectionReason(order: Order): string | null {
  if (order.orderStatus !== 'Rejected' && order.orderStatus !== 'Cancelled') return null;
  const entries = Array.isArray(order.statusHistory) ? [...order.statusHistory].reverse() : [];
  const match = entries.find(
    e => (e.newStatus === 'Rejected' || e.newStatus === 'Cancelled') && e.reason
  );
  return match?.reason || null;
}

export interface MerchantOrderAction {
  type: 'accept' | 'reject' | 'transition';
  targetStatus: OrderStatus;
  label: string;
  tone: 'emerald' | 'red' | 'amber' | 'sky';
  requiresConfirm?: boolean;
}

export function getMerchantOrderActions(order: Order): MerchantOrderAction[] {
  const actions: MerchantOrderAction[] = [];

  if (order.orderStatus === 'Pending') {
    actions.push({
      type: 'accept',
      targetStatus: 'Accepted',
      label: 'Accept Order',
      tone: 'emerald',
    });
    actions.push({
      type: 'reject',
      targetStatus: 'Rejected',
      label: 'Reject Order',
      tone: 'red',
      requiresConfirm: true,
    });
    return actions;
  }

  if (order.orderStatus === 'Accepted') {
    actions.push({
      type: 'transition',
      targetStatus: 'Preparing',
      label: 'Start Preparing',
      tone: 'amber',
    });
  } else if (order.orderStatus === 'Preparing') {
    actions.push({
      type: 'transition',
      targetStatus: 'Ready',
      label: order.deliveryType === 'delivery' ? 'Mark Ready for Dispatch' : 'Mark Ready for Pickup',
      tone: 'sky',
    });
  } else if (order.orderStatus === 'Ready') {
    if (order.deliveryType === 'delivery') {
      actions.push({
        type: 'transition',
        targetStatus: 'Out for Delivery',
        label: 'Dispatch Out for Delivery',
        tone: 'sky',
      });
    } else {
      actions.push({
        type: 'transition',
        targetStatus: 'Completed',
        label: 'Confirm Pickup Handover',
        tone: 'emerald',
        requiresConfirm: true,
      });
    }
  } else if (order.orderStatus === 'Out for Delivery') {
    actions.push({
      type: 'transition',
      targetStatus: 'Completed',
      label: 'Confirm Delivery Completed',
      tone: 'emerald',
      requiresConfirm: true,
    });
  }

  return actions;
}
