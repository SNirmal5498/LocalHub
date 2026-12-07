import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Flag,
  History,
  KeyRound,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Package,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Store,
  Truck,
  User,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  Order,
  SuperAdminOrderDetailResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { ImageWithFallback } from '../common/ImageWithFallback.js';
import { CancellationRefundReviewPanel } from '../orders/CancellationRefundReviewPanel.js';
import { DeliveryFailurePanel } from '../orders/DeliveryFailurePanel.js';
import { OrderDocumentsPanel } from '../orders/OrderDocumentsPanel.js';

interface SuperAdminOrderDetailModalProps {
  orderId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onOrderUpdated?: () => void;
}

const CANCELLABLE_ORDER_STATUSES = new Set([
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
]);

export function getOrderStatusBadgeClasses(status?: string): string {
  switch (status) {
    case 'Pending':
      return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/50';
    case 'Accepted':
    case 'Preparing':
      return 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/50';
    case 'Ready':
    case 'Out for Delivery':
      return 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800/50';
    case 'Completed':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50';
    case 'Cancelled':
    case 'Rejected':
      return 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800/50';
    default:
      return 'bg-neutral-100 text-neutral-700 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700';
  }
}

export function getEffectivePaymentBadgeClasses(status?: string): string {
  switch (status) {
    case 'paid':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50';
    case 'partially_refunded':
      return 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/50';
    case 'refunded':
      return 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/50';
    case 'failed':
      return 'bg-red-100 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800/50';
    default:
      return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/50';
  }
}

export function formatPaymentMethodLabel(method?: string): string {
  if (method === 'cod') return 'Cash on Delivery (COD)';
  if (method === 'pay_at_store') return 'Pay at Store';
  return 'Online Payment';
}

export function formatEffectivePaymentLabel(status?: string): string {
  if (status === 'partially_refunded') return 'Partially Refunded';
  if (status === 'paid') return 'Paid';
  if (status === 'refunded') return 'Refunded';
  if (status === 'failed') return 'Failed';
  return 'Pending';
}

export function formatOfflineCollectionLabel(status?: string | null): string {
  switch (status) {
    case 'collection_confirmed':
      return 'Collection Confirmed';
    case 'pending_collection':
      return 'Pending Collection';
    case 'failed':
      return 'Collection Failed';
    case 'cancelled':
      return 'Collection Cancelled';
    case 'refunded':
      return 'Refunded';
    default:
      return status ? status.replace(/_/g, ' ') : '';
  }
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'N/A';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const SuperAdminOrderDetailModal: React.FC<SuperAdminOrderDetailModalProps> = ({
  orderId,
  isOpen,
  onClose,
  onOrderUpdated,
}) => {
  const [detail, setDetail] = useState<SuperAdminOrderDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Internal Admin Note state
  const [noteInput, setNoteInput] = useState('');

  // Investigation Escalation / Resolution state
  const [escalationPriority, setEscalationPriority] = useState<'normal' | 'high' | 'critical'>('high');
  const [escalationReason, setEscalationReason] = useState('');

  // Cancel Order state
  const [cancelPanelOpen, setCancelPanelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const loadDetail = useCallback(async () => {
    if (!orderId || !isOpen) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getSuperAdminOrderDetail(orderId);
      if (res.success && res.data) {
        setDetail(res.data as SuperAdminOrderDetailResponse);
      } else {
        setError(res.message || 'Failed to load order details.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load order details.');
    } finally {
      setLoading(false);
    }
  }, [orderId, isOpen]);

  useEffect(() => {
    if (isOpen && orderId) {
      setActionFeedback(null);
      setNoteInput('');
      setEscalationReason('');
      setCancelPanelOpen(false);
      setCancelReason('');
      void loadDetail();
    } else {
      setDetail(null);
    }
  }, [isOpen, orderId, loadDetail]);

  const handleRefreshAfterMutation = async (nextData?: SuperAdminOrderDetailResponse, successMsg?: string) => {
    if (nextData) {
      setDetail(nextData);
    } else {
      await loadDetail();
    }
    if (successMsg) {
      setActionFeedback({ type: 'success', message: successMsg });
    }
    onOrderUpdated?.();
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderId) return;
    const clean = noteInput.trim();
    if (clean.length < 3) {
      setActionFeedback({ type: 'error', message: 'Internal note must be at least 3 characters.' });
      return;
    }
    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.addSuperAdminOrderNote(orderId, { note: clean });
    setActionBusy(false);
    if (res.success && res.data) {
      setNoteInput('');
      await handleRefreshAfterMutation(
        res.data as SuperAdminOrderDetailResponse,
        res.message || 'Internal admin note recorded.'
      );
    } else {
      setActionFeedback({ type: 'error', message: res.message || 'Failed to add internal note.' });
    }
  };

  const handleEscalationSubmit = async (action: 'escalate' | 'resolve') => {
    if (!orderId) return;
    const clean = escalationReason.trim();
    if (clean.length < 3) {
      setActionFeedback({
        type: 'error',
        message: 'Provide a clear reason (at least 3 characters) to update investigation status.',
      });
      return;
    }
    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.updateSuperAdminOrderEscalation(orderId, {
      action,
      ...(action === 'escalate' ? { priority: escalationPriority } : {}),
      reason: clean,
    });
    setActionBusy(false);
    if (res.success && res.data) {
      setEscalationReason('');
      await handleRefreshAfterMutation(
        res.data as SuperAdminOrderDetailResponse,
        res.message || 'Investigation status updated.'
      );
    } else {
      setActionFeedback({ type: 'error', message: res.message || 'Failed to update investigation flag.' });
    }
  };

  const handleCancelOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderId) return;
    const clean = cancelReason.trim();
    if (clean.length < 3) {
      setActionFeedback({ type: 'error', message: 'Cancellation reason must be at least 3 characters.' });
      return;
    }
    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.cancelSuperAdminOrder(orderId, { reason: clean });
    setActionBusy(false);
    if (res.success && res.data) {
      setCancelReason('');
      setCancelPanelOpen(false);
      await handleRefreshAfterMutation(
        res.data as SuperAdminOrderDetailResponse,
        res.message || 'Order cancelled.'
      );
    } else {
      setActionFeedback({ type: 'error', message: res.message || 'Failed to cancel order.' });
    }
  };

  if (!isOpen) return null;

  const order = detail?.order;
  const canCancel = Boolean(order && CANCELLABLE_ORDER_STATUSES.has(order.orderStatus));
  const isEscalated = Boolean(order?.investigation?.isEscalated);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Order Detail Inspector"
    >
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Sticky Header */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-4 bg-neutral-50/80 dark:bg-neutral-900/90">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white truncate">
                {order ? `Order #${order.orderNumber}` : 'Order Investigation'}
              </h2>
              {order && (
                <>
                  <span
                    className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${getOrderStatusBadgeClasses(
                      order.orderStatus
                    )}`}
                  >
                    {order.orderStatus}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${getEffectivePaymentBadgeClasses(
                      order.effectivePaymentStatus
                    )}`}
                  >
                    {formatEffectivePaymentLabel(order.effectivePaymentStatus)}
                  </span>
                  {isEscalated && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-full bg-rose-100 text-rose-800 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/50">
                      <Flag className="w-3 h-3" />
                      Escalated ({order.investigation?.priority || 'high'})
                    </span>
                  )}
                </>
              )}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 truncate">
              {order
                ? `ID: ${order._id} • Placed ${formatDateTime(order.createdAt)} • Updated ${formatDateTime(
                    order.updatedAt
                  )}`
                : 'Loading marketplace order snapshot...'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDetail()}
              disabled={loading || actionBusy}
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
              title="Refresh order details"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {actionFeedback && (
            <div
              className={`rounded-xl px-4 py-3 text-sm border flex items-start gap-2.5 ${
                actionFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/60 dark:text-emerald-300'
                  : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-800/60 dark:text-red-300'
              }`}
            >
              {actionFeedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              )}
              <span>{actionFeedback.message}</span>
            </div>
          )}

          {loading && !detail ? (
            <div className="py-16 flex flex-col items-center justify-center text-neutral-500 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-sky-600" />
              <p className="text-sm font-medium">Loading verified order data...</p>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/50 p-5 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-red-600 mx-auto" />
              <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
              <button
                type="button"
                onClick={() => void loadDetail()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
              >
                Retry
              </button>
            </div>
          ) : (
            detail &&
            order && (
              <>
                {/* Active Escalation Alert */}
                {isEscalated && order.investigation && (
                  <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 p-4 flex items-start gap-3">
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                    <div className="text-sm space-y-1">
                      <p className="font-semibold text-rose-900 dark:text-rose-200">
                        Active Platform Investigation ({order.investigation.priority.toUpperCase()} Priority)
                      </p>
                      <p className="text-rose-800 dark:text-rose-300">{order.investigation.reason}</p>
                      <p className="text-xs text-rose-600 dark:text-rose-400">
                        Flagged by {order.investigation.flaggedByEmail || 'SuperAdmin'} on{' '}
                        {formatDateTime(order.investigation.flaggedAt)}
                      </p>
                    </div>
                  </div>
                )}

                {/* Parties & Fulfilment Overview */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Customer Card */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50/50 dark:bg-neutral-950/40 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      <User className="w-3.5 h-3.5 text-sky-600" />
                      Customer
                    </div>
                    <p className="font-semibold text-neutral-900 dark:text-white">{detail.customer.name}</p>
                    {detail.customer.email && (
                      <p className="text-xs text-neutral-600 dark:text-neutral-300 break-all">
                        {detail.customer.email}
                      </p>
                    )}
                    <p className="text-xs text-neutral-600 dark:text-neutral-300">
                      Phone: {detail.customer.phone || order.phone || 'N/A'}
                    </p>
                    <p className="text-[11px] text-neutral-500">
                      Account Status:{' '}
                      <span className="font-medium capitalize">{detail.customer.status}</span>
                    </p>
                  </div>

                  {/* Merchant & Business Card */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50/50 dark:bg-neutral-950/40 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                      Merchant & Business
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-neutral-900 dark:text-white">{detail.business.name}</p>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-full font-medium capitalize ${
                          detail.business.status === 'active'
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                        }`}
                      >
                        {detail.business.status}
                      </span>
                    </div>
                    {detail.business.category && (
                      <p className="text-xs text-neutral-500">
                        Category: {detail.business.category}
                        {detail.business.city ? ` • ${detail.business.city}` : ''}
                      </p>
                    )}
                    {detail.merchant ? (
                      <div className="pt-1 border-t border-neutral-200/70 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-300 space-y-0.5">
                        <p className="font-medium text-neutral-800 dark:text-neutral-200">
                          Owner: {detail.merchant.name}
                        </p>
                        {detail.merchant.email && <p className="break-all">{detail.merchant.email}</p>}
                        {detail.merchant.phone && <p>Phone: {detail.merchant.phone}</p>}
                      </div>
                    ) : (
                      <p className="text-xs text-neutral-500">Merchant profile unavailable</p>
                    )}
                  </div>

                  {/* Fulfilment Card */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50/50 dark:bg-neutral-950/40 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-neutral-500">
                      {order.deliveryType === 'pickup' ? (
                        <Store className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Truck className="w-3.5 h-3.5 text-amber-600" />
                      )}
                      {order.deliveryType === 'pickup' ? 'Store Pickup Progress' : 'Delivery Progress'}
                    </div>
                    {order.deliveryType === 'pickup' ? (
                      <div className="text-xs space-y-1.5 text-neutral-600 dark:text-neutral-300">
                        {order.pickupSnapshot?.address && (
                          <p className="flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-neutral-400" />
                            <span>
                              {order.pickupSnapshot.address}
                              {order.pickupSnapshot.city ? `, ${order.pickupSnapshot.city}` : ''}
                            </span>
                          </p>
                        )}
                        <p>
                          OTP Status:{' '}
                          <span className="inline-flex items-center gap-1 font-semibold text-neutral-900 dark:text-white capitalize">
                            <KeyRound className="w-3 h-3 text-sky-600" />
                            {(order.pickupOtp?.status || 'not_generated').replace(/_/g, ' ')}
                          </span>
                        </p>
                        <p>Ready for Pickup: {formatDateTime(order.readyForPickupAt)}</p>
                        <p>Picked Up: {formatDateTime(order.pickedUpAt)}</p>
                      </div>
                    ) : (
                      <div className="text-xs space-y-1.5 text-neutral-600 dark:text-neutral-300">
                        {order.deliveryAddress && (
                          <p className="flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-neutral-400" />
                            <span>
                              {[
                                order.deliveryAddress.houseNumber,
                                order.deliveryAddress.street,
                                order.deliveryAddress.area,
                                order.deliveryAddress.city,
                                order.deliveryAddress.postalCode,
                              ]
                                .filter(Boolean)
                                .join(', ')}
                            </span>
                          </p>
                        )}
                        <p>
                          Fulfilment Mode:{' '}
                          <span className="font-semibold capitalize">
                            {(order.deliveryFulfillmentMode || 'merchant').replace(/_/g, ' ')}
                          </span>
                        </p>
                        {order.deliveryAssignment?.deliveryPersonName && (
                          <p>
                            Driver:{' '}
                            <span className="font-medium">{order.deliveryAssignment.deliveryPersonName}</span> • Assigned{' '}
                            {formatDateTime(order.deliveryAssignment.assignedAt)}
                          </p>
                        )}
                        {order.thirdPartyDelivery?.providerLabel && (
                          <p>
                            Courier: <span className="font-medium">{order.thirdPartyDelivery.providerLabel}</span> •{' '}
                            {order.thirdPartyDelivery.status}
                            {order.thirdPartyDelivery.trackingReference
                              ? ` (${order.thirdPartyDelivery.trackingReference})`
                              : ''}
                          </p>
                        )}
                        <p>Delivered At: {formatDateTime(order.deliveredAt)}</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Ordered Items & Pricing Breakdown */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                  <div className="px-4 py-3 bg-neutral-50 dark:bg-neutral-800/50 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
                    <span className="text-sm font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                      <Package className="w-4 h-4 text-sky-600" />
                      Ordered Items ({order.itemCount} unit{order.itemCount === 1 ? '' : 's'})
                    </span>
                    <span className="text-xs text-neutral-500">
                      {order.itemLineCount} line item{order.itemLineCount === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {order.items.map((item, idx) => (
                      <div key={`${item.product}-${idx}`} className="p-3.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <ImageWithFallback
                            src={item.image}
                            alt={item.name}
                            className="w-11 h-11 rounded-lg object-cover border border-neutral-200 dark:border-neutral-700 shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-neutral-900 dark:text-white truncate">
                              {item.name}
                            </p>
                            <p className="text-xs text-neutral-500">
                              {item.variantName ? `${item.variantName} • ` : ''}
                              {formatCurrency(item.price)} × {item.quantity}
                            </p>
                          </div>
                        </div>
                        <p className="text-sm font-semibold text-neutral-900 dark:text-white shrink-0">
                          {formatCurrency(item.price * item.quantity)}
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="bg-neutral-50/70 dark:bg-neutral-900/60 px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                    <div>
                      <span className="text-neutral-500 block">Subtotal</span>
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        {formatCurrency(order.subtotal)}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-500 block">
                        Discount {order.couponCode ? `(${order.couponCode})` : ''}
                      </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        -{formatCurrency(order.discount || 0)}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-500 block">Tax</span>
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        {formatCurrency(order.taxAmount || 0)}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-500 block">Delivery Fee</span>
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        {formatCurrency(order.deliveryFee || 0)}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-500 block">Order Total</span>
                      <span className="text-sm font-bold text-neutral-900 dark:text-white">
                        {formatCurrency(order.totalAmount)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Payment & Offline Collection Overview */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-neutral-900 dark:text-white flex items-center gap-2">
                        {order.paymentMethod === 'online' ? (
                          <CreditCard className="w-4 h-4 text-sky-600" />
                        ) : (
                          <Banknote className="w-4 h-4 text-emerald-600" />
                        )}
                        Payment Information
                      </span>
                      <span
                        className={`px-2 py-0.5 text-xs font-semibold rounded-full border ${getEffectivePaymentBadgeClasses(
                          order.effectivePaymentStatus
                        )}`}
                      >
                        {formatEffectivePaymentLabel(order.effectivePaymentStatus)}
                      </span>
                    </div>
                    <div className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1">
                      <p>
                        Method:{' '}
                        <span className="font-medium text-neutral-900 dark:text-white">
                          {formatPaymentMethodLabel(order.paymentMethod)}
                        </span>
                      </p>
                      <p>
                        Captured: <span className="font-medium">{formatCurrency(order.capturedAmount || 0)}</span> •
                        Refunded: <span className="font-medium">{formatCurrency(order.refundedAmount || 0)}</span>
                      </p>
                      {order.paymentReference && (
                        <p className="break-all">
                          Payment Reference:{' '}
                          <code className="bg-neutral-100 dark:bg-neutral-800 px-1.5 py-0.5 rounded">
                            {order.paymentReference}
                          </code>
                        </p>
                      )}
                      {(order.paymentGateway?.providerLabel || order.paymentGateway?.providerKey) && (
                        <p className="break-all">
                          Gateway: {order.paymentGateway.providerLabel || order.paymentGateway.providerKey}
                          {order.paymentGateway.providerOrderId
                            ? ` • OrderRef: ${order.paymentGateway.providerOrderId}`
                            : ''}
                          {order.paymentGateway.providerPaymentId
                            ? ` • Txn: ${order.paymentGateway.providerPaymentId}`
                            : ''}
                        </p>
                      )}
                      {order.paymentConfirmedAt && (
                        <p>Confirmed At: {formatDateTime(order.paymentConfirmedAt)}</p>
                      )}
                    </div>
                  </div>

                  {order.offlinePayment ? (
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-neutral-900 dark:text-white">
                          COD / Pay-at-Store Collection
                        </span>
                        <span className="px-2 py-0.5 text-xs font-semibold rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                          {formatOfflineCollectionLabel(order.offlinePayment.collectionStatus)}
                        </span>
                      </div>
                      <div className="text-xs text-neutral-600 dark:text-neutral-300 space-y-1">
                        <p>
                          Collected: <span className="font-medium">{formatCurrency(order.offlinePayment.collectedAmount)}</span>{' '}
                          • Outstanding:{' '}
                          <span className="font-medium">{formatCurrency(order.offlinePayment.outstandingAmount)}</span>
                        </p>
                        {order.offlinePayment.collectorName && (
                          <p>
                            Collector: {order.offlinePayment.collectorName} ({order.offlinePayment.collectorRole})
                          </p>
                        )}
                        {order.offlinePayment.collectionReference && (
                          <p>Ref: {order.offlinePayment.collectionReference}</p>
                        )}
                        {order.offlinePayment.collectedAt && (
                          <p>Collected At: {formatDateTime(order.offlinePayment.collectedAt)}</p>
                        )}
                        {order.offlinePayment.issueReported && (
                          <p className="text-amber-700 dark:text-amber-400 font-medium">
                            Collection Issue: {order.offlinePayment.issueReason || order.offlinePayment.issueCode}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2">
                      <span className="text-sm font-semibold text-neutral-900 dark:text-white">
                        Customer Notes & Preferences
                      </span>
                      <p className="text-xs text-neutral-600 dark:text-neutral-300">
                        {order.notes ? order.notes : 'No customer checkout instructions recorded.'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Existing Reusable Order Operations Panels */}
                <div className="space-y-4">
                  <OrderDocumentsPanel
                    orderId={order._id}
                    orderNumber={order.orderNumber}
                    paymentStatus={order.paymentStatus}
                    refundCountHint={order.refunds?.length || 0}
                    viewerRole="admin"
                  />

                  <CancellationRefundReviewPanel
                    order={order as Order}
                    busy={actionBusy}
                    actorLabel="Admin"
                    onOrderUpdated={() => void handleRefreshAfterMutation()}
                  />

                  <DeliveryFailurePanel
                    order={order}
                    mode="admin"
                    onOrderUpdated={() => void handleRefreshAfterMutation()}
                  />
                </div>

                {/* Controlled SuperAdmin Moderation Controls */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-5 bg-neutral-50/40 dark:bg-neutral-950/30">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-sky-600" />
                        SuperAdmin Investigation & Moderation Controls
                      </h3>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        Financial fields and unverified payment/completion states are strictly protected.
                      </p>
                    </div>
                    {canCancel ? (
                      <button
                        type="button"
                        onClick={() => setCancelPanelOpen((v) => !v)}
                        disabled={actionBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        {cancelPanelOpen ? 'Hide Cancel Form' : 'Cancel Order'}
                      </button>
                    ) : (
                      <span className="text-xs text-neutral-500 bg-neutral-100 dark:bg-neutral-800 px-2.5 py-1 rounded-lg">
                        Order is {order.orderStatus} (cannot cancel)
                      </span>
                    )}
                  </div>

                  {/* Cancellation Confirmation Panel */}
                  {cancelPanelOpen && canCancel && (
                    <form
                      onSubmit={handleCancelOrderSubmit}
                      className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 p-4 space-y-3"
                    >
                      <p className="text-xs font-semibold text-red-900 dark:text-red-200">
                        Cancel Order #{order.orderNumber}
                      </p>
                      <p className="text-xs text-red-700 dark:text-red-300">
                        Cancelling runs inventory restock, cancels pending COD/pay-at-store collection, cancels any
                        active third-party courier booking, and automatically creates a refund request if verified
                        payment was already captured.
                      </p>
                      <textarea
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        rows={2}
                        placeholder="Mandatory cancellation reason (min 3 characters)..."
                        className="w-full rounded-lg border border-red-300 dark:border-red-800 bg-white dark:bg-neutral-900 px-3 py-2 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-red-500"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setCancelPanelOpen(false)}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300"
                        >
                          Keep Order
                        </button>
                        <button
                          type="submit"
                          disabled={actionBusy || cancelReason.trim().length < 3}
                          className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                        >
                          {actionBusy ? 'Cancelling...' : 'Confirm Order Cancellation'}
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Escalation & Notes Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Escalation Control */}
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3">
                      <p className="text-xs font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                        <Flag className="w-3.5 h-3.5 text-rose-500" />
                        {isEscalated ? 'Resolve Escalated Investigation' : 'Flag / Escalate for Investigation'}
                      </p>
                      {!isEscalated && (
                        <div className="flex items-center gap-2">
                          <label className="text-xs text-neutral-600 dark:text-neutral-400">Priority:</label>
                          <select
                            value={escalationPriority}
                            onChange={(e) =>
                              setEscalationPriority(e.target.value as 'normal' | 'high' | 'critical')
                            }
                            className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-2.5 py-1 text-xs text-neutral-900 dark:text-white"
                          >
                            <option value="normal">Normal</option>
                            <option value="high">High</option>
                            <option value="critical">Critical</option>
                          </select>
                        </div>
                      )}
                      <textarea
                        value={escalationReason}
                        onChange={(e) => setEscalationReason(e.target.value)}
                        rows={2}
                        placeholder={
                          isEscalated
                            ? 'Enter resolution summary (min 3 characters)...'
                            : 'Reason for flagging this order for investigation (min 3 characters)...'
                        }
                        className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 px-3 py-2 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <button
                        type="button"
                        disabled={actionBusy || escalationReason.trim().length < 3}
                        onClick={() => void handleEscalationSubmit(isEscalated ? 'resolve' : 'escalate')}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white disabled:opacity-50 ${
                          isEscalated
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-rose-600 hover:bg-rose-700'
                        }`}
                      >
                        {isEscalated ? 'Mark Investigation Resolved' : 'Flag / Escalate Order'}
                      </button>

                      {order.investigation?.history && order.investigation.history.length > 0 && (
                        <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5 max-h-36 overflow-y-auto">
                          <p className="text-[11px] font-semibold text-neutral-500">Investigation History</p>
                          {order.investigation.history
                            .slice()
                            .reverse()
                            .map((h, i) => (
                              <div key={i} className="text-[11px] text-neutral-600 dark:text-neutral-400">
                                <span className="font-semibold capitalize">{h.action}</span>
                                {h.priority ? ` (${h.priority})` : ''}: {h.reason} •{' '}
                                {formatDateTime(h.timestamp)}
                              </div>
                            ))}
                        </div>
                      )}
                    </div>

                    {/* Internal Admin Notes */}
                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3">
                      <p className="text-xs font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                        <MessageSquarePlus className="w-3.5 h-3.5 text-sky-600" />
                        Internal Admin Notes ({order.adminNotes?.length || 0})
                      </p>
                      <form onSubmit={handleAddNote} className="space-y-2">
                        <textarea
                          value={noteInput}
                          onChange={(e) => setNoteInput(e.target.value)}
                          rows={2}
                          placeholder="Add an internal note (never visible to customers or merchants)..."
                          className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 px-3 py-2 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                        />
                        <button
                          type="submit"
                          disabled={actionBusy || noteInput.trim().length < 3}
                          className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-neutral-900 dark:bg-sky-600 text-white hover:opacity-90 disabled:opacity-50"
                        >
                          Add Internal Note
                        </button>
                      </form>
                      <div className="space-y-2 max-h-40 overflow-y-auto pt-1">
                        {order.adminNotes && order.adminNotes.length > 0 ? (
                          order.adminNotes
                            .slice()
                            .reverse()
                            .map((entry, idx) => (
                              <div
                                key={entry._id || idx}
                                className="rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 p-2.5 text-xs space-y-1"
                              >
                                <p className="text-neutral-900 dark:text-white">{entry.note}</p>
                                <p className="text-[11px] text-neutral-500">
                                  {entry.actorName || entry.actorEmail || entry.actorRole} •{' '}
                                  {formatDateTime(entry.createdAt)}
                                </p>
                              </div>
                            ))
                        ) : (
                          <p className="text-xs text-neutral-400">No internal admin notes yet.</p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Status History & Audit Trail */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      Order Status Timeline
                    </h4>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {order.statusHistory && order.statusHistory.length > 0 ? (
                        order.statusHistory
                          .slice()
                          .reverse()
                          .map((st, idx) => (
                            <div
                              key={idx}
                              className="text-xs border-l-2 border-sky-500 pl-3 py-0.5 space-y-0.5"
                            >
                              <p className="font-semibold text-neutral-900 dark:text-white">
                                {st.previousStatus ? `${st.previousStatus} → ${st.newStatus}` : st.newStatus}
                              </p>
                              {st.reason && (
                                <p className="text-neutral-600 dark:text-neutral-300">{st.reason}</p>
                              )}
                              <p className="text-[11px] text-neutral-400">
                                {st.actorRole} • {formatDateTime(st.timestamp)}
                              </p>
                            </div>
                          ))
                      ) : (
                        <p className="text-xs text-neutral-400">No status transitions recorded.</p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" />
                      SuperAdmin & System Audit Logs
                    </h4>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {detail.auditLogs.length > 0 ? (
                        detail.auditLogs.map((log) => (
                          <div
                            key={log._id}
                            className="text-xs rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 p-2.5 space-y-0.5"
                          >
                            <p className="font-semibold text-neutral-900 dark:text-white">{log.action}</p>
                            <p className="text-[11px] text-neutral-500">
                              {log.actorEmail || log.actor} ({log.actorRole}) • {formatDateTime(log.createdAt)}
                            </p>
                          </div>
                        ))
                      ) : (
                        <p className="text-xs text-neutral-400">No audit logs recorded for this order yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
};
