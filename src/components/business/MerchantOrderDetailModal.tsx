import React, { useState } from 'react';
import { Order } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  formatPaymentMethodLabel,
  getContextualOrderStatusLabel,
  getLatestRejectionReason,
  getMerchantOrderActions,
  getOrderStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
  MerchantOrderAction,
} from '../../utils/orderDisplay.js';
import { ImageWithFallback } from '../common/ImageWithFallback.js';
import {
  X,
  Phone,
  MapPin,
  Store,
  Truck,
  Clock,
  CreditCard,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Package,
  Send,
  RotateCcw,
} from 'lucide-react';

interface MerchantOrderDetailModalProps {
  order: Order;
  busy?: boolean;
  onClose: () => void;
  onTriggerAction: (order: Order, action: MerchantOrderAction) => void;
  onRecordProgress: (orderId: string, note: string) => Promise<boolean>;
  onConfirmOfflinePayment: (orderId: string, reference: string, reason: string) => Promise<boolean>;
  onUpdatePaymentOutcome: (
    orderId: string,
    targetStatus: 'failed' | 'refunded',
    reason: string
  ) => Promise<boolean>;
}

export const MerchantOrderDetailModal: React.FC<MerchantOrderDetailModalProps> = ({
  order,
  busy = false,
  onClose,
  onTriggerAction,
  onRecordProgress,
  onConfirmOfflinePayment,
  onUpdatePaymentOutcome,
}) => {
  const [progressNote, setProgressNote] = useState('');
  const [progressBusy, setProgressBusy] = useState(false);

  const [showPayConfirm, setShowPayConfirm] = useState(false);
  const [payRef, setPayRef] = useState('');
  const [payReason, setPayReason] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  const [outcomeTarget, setOutcomeTarget] = useState<'failed' | 'refunded' | null>(null);
  const [outcomeReason, setOutcomeReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const actions = getMerchantOrderActions(order);
  const rejectionReason = getLatestRejectionReason(order);
  const isTerminal = ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus);
  const isOfflineMethod = order.paymentMethod === 'cod' || order.paymentMethod === 'pay_at_store';
  const canConfirmOfflinePay =
    isOfflineMethod &&
    order.paymentStatus === 'pending' &&
    order.orderStatus !== 'Cancelled' &&
    order.orderStatus !== 'Rejected';

  const handleProgressSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const trimmed = progressNote.trim();
    if (trimmed.length < 3) {
      setLocalError('Progress note must be at least 3 characters.');
      return;
    }
    setProgressBusy(true);
    const ok = await onRecordProgress(order._id, trimmed);
    setProgressBusy(false);
    if (ok) setProgressNote('');
  };

  const handleConfirmPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setPayBusy(true);
    const ok = await onConfirmOfflinePayment(order._id, payRef.trim(), payReason.trim());
    setPayBusy(false);
    if (ok) {
      setShowPayConfirm(false);
      setPayRef('');
      setPayReason('');
    }
  };

  const handleOutcomeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!outcomeTarget) return;
    setLocalError(null);
    const clean = outcomeReason.trim();
    if (clean.length < 3) {
      setLocalError(`Please enter a reason (at least 3 characters) to mark payment ${outcomeTarget}.`);
      return;
    }
    setPayBusy(true);
    const ok = await onUpdatePaymentOutcome(order._id, outcomeTarget, clean);
    setPayBusy(false);
    if (ok) {
      setOutcomeTarget(null);
      setOutcomeReason('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-5 sm:p-6 z-10 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-base font-black text-neutral-900 dark:text-white">
                Order #{order.orderNumber}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getOrderStatusBadgeClasses(
                  order.orderStatus
                )}`}
              >
                {getContextualOrderStatusLabel(order.orderStatus, order.deliveryType)}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${getPaymentStatusBadgeClasses(
                  order.paymentStatus
                )}`}
              >
                Payment: {order.paymentStatus}
              </span>
            </div>
            <p className="text-[11px] text-neutral-500">
              Placed on {new Date(order.createdAt).toLocaleString()} · Last updated{' '}
              {new Date(order.updatedAt).toLocaleString()}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
            aria-label="Close order details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {localError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{localError}</span>
          </div>
        )}

        {rejectionReason && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/25 border border-red-200 dark:border-red-900/50 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">
                {order.orderStatus === 'Rejected' ? 'Rejection Reason' : 'Cancellation Reason'}
              </span>
              <span>{rejectionReason}</span>
            </div>
          </div>
        )}

        {order.inventoryRestored && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200/80 dark:border-emerald-900/40 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <RotateCcw className="w-4 h-4 shrink-0" />
            <span>
              Inventory stock restored automatically
              {order.inventoryRestoredAt
                ? ` on ${new Date(order.inventoryRestoredAt).toLocaleString()}`
                : ''}
              {order.inventoryRestoredReason ? ` (${order.inventoryRestoredReason})` : ''}.
            </span>
          </div>
        )}

        {/* Workflow Actions & Delivery/Pickup Progress Controls */}
        {(!isTerminal || actions.length > 0) && (
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Fulfilment Workflow Actions
              </span>
              <div className="flex flex-wrap gap-2">
                {actions.map(action => (
                  <button
                    key={`${action.type}-${action.targetStatus}`}
                    type="button"
                    disabled={busy}
                    onClick={() => onTriggerAction(order, action)}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 ${
                      action.tone === 'emerald'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : action.tone === 'red'
                          ? 'bg-red-100 hover:bg-red-200 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                          : action.tone === 'amber'
                            ? 'bg-amber-500 hover:bg-amber-600 text-neutral-950'
                            : 'bg-sky-600 hover:bg-sky-700 text-white'
                    }`}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </div>

            {!isTerminal && (
              <form onSubmit={handleProgressSubmit} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-700/60">
                <input
                  type="text"
                  value={progressNote}
                  onChange={e => setProgressNote(e.target.value)}
                  maxLength={300}
                  placeholder={
                    order.deliveryType === 'delivery'
                      ? 'Add delivery progress update (e.g. Rider dispatched, arrives in 15 mins)...'
                      : 'Add pickup preparation update (e.g. Order packed at Counter #2)...'
                  }
                  className="flex-1 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="submit"
                  disabled={progressBusy || progressNote.trim().length < 3}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold disabled:opacity-40"
                >
                  <Send className="w-3.5 h-3.5" />
                  {progressBusy ? 'Saving...' : 'Post Progress Update'}
                </button>
              </form>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Ordered Items Snapshot & Totals */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-amber-500" /> Ordered Items (Purchase-Time Snapshot)
              </h4>

              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 space-y-3">
                {order.items.map((item, idx) => {
                  const skuVal = item.variantSku || item.sku;
                  const variantLabel =
                    item.variantOptions && Object.keys(item.variantOptions).length > 0
                      ? Object.entries(item.variantOptions)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(' · ')
                      : item.variantName;

                  return (
                    <div key={idx} className="pt-3 first:pt-0 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <ImageWithFallback
                          src={item.image}
                          alt={item.name}
                          className="w-12 h-12 rounded-xl object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                        />
                        <div className="min-w-0 space-y-0.5 text-xs">
                          <p className="font-bold text-neutral-900 dark:text-white truncate">
                            {item.name}
                          </p>
                          {variantLabel && (
                            <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                              {variantLabel}
                            </p>
                          )}
                          {skuVal && (
                            <p className="text-[10px] font-mono text-neutral-500">SKU: {skuVal}</p>
                          )}
                          <p className="text-[11px] text-neutral-500">
                            Qty: <strong className="text-neutral-800 dark:text-neutral-200">{item.quantity}</strong> ×{' '}
                            {formatCurrency(item.price)}
                          </p>
                        </div>
                      </div>

                      <span className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums shrink-0">
                        {formatCurrency(item.price * item.quantity)}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5 text-xs text-neutral-600 dark:text-neutral-400">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="tabular-nums font-medium text-neutral-900 dark:text-white">
                    {formatCurrency(order.subtotal)}
                  </span>
                </div>
                {order.discount > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>
                      Discount{' '}
                      {order.couponCode
                        ? `(${order.couponCode})`
                        : order.appliedOfferTitle
                          ? `(${order.appliedOfferTitle})`
                          : ''}
                    </span>
                    <span className="tabular-nums font-medium">-{formatCurrency(order.discount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>
                    Delivery / Fulfilment Charge
                    {order.deliverySnapshot?.zoneName ? ` (${order.deliverySnapshot.zoneName})` : ''}
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${
                      (order.deliveryFee || 0) === 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-neutral-900 dark:text-white'
                    }`}
                  >
                    {(order.deliveryFee || 0) > 0 ? formatCurrency(order.deliveryFee) : 'FREE'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Taxes</span>
                  <span>Included</span>
                </div>
                <div className="flex justify-between text-sm font-black text-neutral-900 dark:text-white pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <span>Order Total</span>
                  <span className="tabular-nums">{formatCurrency(order.totalAmount)}</span>
                </div>
              </div>
            </div>

            {/* Status History Audit Trail */}
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-500" /> Status History Timeline
              </h4>

              {Array.isArray(order.statusHistory) && order.statusHistory.length > 0 ? (
                <div className="space-y-3">
                  {order.statusHistory.map((entry, idx) => (
                    <div key={idx} className="flex gap-3 text-xs">
                      <div className="flex flex-col items-center">
                        <div className="w-2.5 h-2.5 rounded-full bg-amber-500 mt-1" />
                        {idx < (order.statusHistory?.length || 0) - 1 && (
                          <div className="w-px flex-1 bg-neutral-200 dark:bg-neutral-800 my-1" />
                        )}
                      </div>
                      <div className="pb-2 flex-1 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-neutral-900 dark:text-white">
                            {entry.previousStatus && entry.previousStatus === entry.newStatus
                              ? `Update (${getContextualOrderStatusLabel(entry.newStatus, order.deliveryType)})`
                              : entry.previousStatus
                                ? `${getContextualOrderStatusLabel(entry.previousStatus, order.deliveryType)} → ${getContextualOrderStatusLabel(entry.newStatus, order.deliveryType)}`
                                : getContextualOrderStatusLabel(entry.newStatus, order.deliveryType)}
                          </span>
                          <span className="text-[10px] text-neutral-400">
                            {new Date(entry.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-[11px] text-neutral-500 mt-0.5 flex flex-wrap items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] capitalize">
                            {entry.actorRole}
                          </span>
                          {entry.reason && (
                            <span className="text-neutral-700 dark:text-neutral-300">{entry.reason}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-500">Order placed on {new Date(order.createdAt).toLocaleString()}.</p>
              )}
            </div>
          </div>

          {/* Right: Customer, Fulfilment & Payment */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3 text-xs">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Customer & Fulfilment Details
              </h4>

              <div className="space-y-1.5">
                <p className="font-bold text-sm text-neutral-900 dark:text-white">{order.customerName}</p>
                <a
                  href={`tel:${order.phone}`}
                  className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-semibold hover:underline"
                >
                  <Phone className="w-3.5 h-3.5" /> {order.phone}
                </a>
              </div>

              <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-white">
                  {order.deliveryType === 'delivery' ? (
                    <Truck className="w-4 h-4 text-amber-500" />
                  ) : (
                    <Store className="w-4 h-4 text-amber-500" />
                  )}
                  <span>
                    {order.deliveryType === 'delivery' ? 'Merchant-Managed Delivery' : 'In-Store Counter Pickup'}
                  </span>
                </div>

                {order.deliverySnapshot && (
                  <div className="p-2.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-[11px] space-y-0.5 text-neutral-700 dark:text-neutral-300">
                    {order.deliverySnapshot.zoneName && (
                      <p className="font-bold text-neutral-900 dark:text-white">
                        Zone: {order.deliverySnapshot.zoneName}
                        {order.deliverySnapshot.distanceKm !== null &&
                        order.deliverySnapshot.distanceKm !== undefined
                          ? ` (${order.deliverySnapshot.distanceKm} km)`
                          : ''}
                      </p>
                    )}
                    {order.deliverySnapshot.estimatedDeliveryTime && (
                      <p>Est. Delivery Window: {order.deliverySnapshot.estimatedDeliveryTime}</p>
                    )}
                    {order.deliverySnapshot.ruleDescription && (
                      <p className="text-neutral-500">{order.deliverySnapshot.ruleDescription}</p>
                    )}
                  </div>
                )}

                {order.deliveryType === 'delivery' && order.deliveryAddress ? (
                  <div className="flex items-start gap-1.5 text-neutral-600 dark:text-neutral-400">
                    <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-neutral-400" />
                    <div>
                      {order.deliveryAddress.fullName && (
                        <p className="font-semibold text-neutral-800 dark:text-neutral-200">
                          {order.deliveryAddress.fullName}
                          {order.deliveryAddress.phone ? ` (${order.deliveryAddress.phone})` : ''}
                        </p>
                      )}
                      <p>{order.deliveryAddress.street}</p>
                      {(order.deliveryAddress.area || order.deliveryAddress.landmark) && (
                        <p>
                          {[
                            order.deliveryAddress.area,
                            order.deliveryAddress.landmark
                              ? `Near ${order.deliveryAddress.landmark}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      <p>
                        {[order.deliveryAddress.city, order.deliveryAddress.state, order.deliveryAddress.postalCode]
                          .filter(Boolean)
                          .join(', ')}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-neutral-500">
                    Customer collects directly at store counter using Order #{order.orderNumber}.
                  </p>
                )}

                {order.notes && (
                  <div className="mt-2 p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 text-neutral-700 dark:text-neutral-300 italic">
                    Customer Note: "{order.notes}"
                  </div>
                )}
              </div>
            </div>

            {/* Payment Verification & Audit Panel */}
            <div className="rounded-2xl border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-amber-500" /> Payment Information
                </h4>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${getPaymentStatusBadgeClasses(
                    order.paymentStatus
                  )}`}
                >
                  {order.paymentStatus}
                </span>
              </div>

              <div className="space-y-1 text-neutral-600 dark:text-neutral-400">
                <div className="flex justify-between">
                  <span>Method</span>
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    {formatPaymentMethodLabel(order.paymentMethod)}
                  </span>
                </div>
                {order.paymentReference && (
                  <div className="flex justify-between">
                    <span>Receipt / Reference</span>
                    <span className="font-mono text-neutral-900 dark:text-white">{order.paymentReference}</span>
                  </div>
                )}
                {order.paymentConfirmedAt && (
                  <div className="flex justify-between">
                    <span>Confirmed At</span>
                    <span>{new Date(order.paymentConfirmedAt).toLocaleString()}</span>
                  </div>
                )}
              </div>

              <p className="text-[11px] text-neutral-500 leading-relaxed">
                {order.paymentStatus === 'pending'
                  ? isOfflineMethod
                    ? 'Order completion never marks an unpaid order as paid. Confirm offline collection separately only after receiving cash/UPI at store or delivery.'
                    : 'Online gateway payments are verified exclusively via server webhooks.'
                  : order.paymentStatus === 'paid'
                    ? 'Offline payment collection verified.'
                    : `Payment is marked ${order.paymentStatus}.`}
              </p>

              {/* Guarded offline payment action buttons */}
              <div className="flex flex-wrap gap-2 pt-1">
                {canConfirmOfflinePay && !showPayConfirm && (
                  <button
                    type="button"
                    disabled={payBusy}
                    onClick={() => {
                      setShowPayConfirm(true);
                      setOutcomeTarget(null);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Confirm Offline Payment Received
                  </button>
                )}

                {order.paymentStatus === 'pending' && isOfflineMethod && !outcomeTarget && (
                  <button
                    type="button"
                    disabled={payBusy}
                    onClick={() => {
                      setOutcomeTarget('failed');
                      setShowPayConfirm(false);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 dark:bg-red-950/30 text-red-600 dark:text-red-400 font-semibold text-xs"
                  >
                    Mark Payment Failed
                  </button>
                )}

                {order.paymentStatus === 'paid' && isOfflineMethod && !outcomeTarget && (
                  <button
                    type="button"
                    disabled={payBusy}
                    onClick={() => {
                      setOutcomeTarget('refunded');
                      setShowPayConfirm(false);
                    }}
                    className="px-3 py-1.5 rounded-xl bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 font-semibold text-xs"
                  >
                    Record Refund Issued
                  </button>
                )}
              </div>

              {showPayConfirm && (
                <form
                  onSubmit={handleConfirmPaymentSubmit}
                  className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 space-y-2"
                >
                  <p className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200">
                    Confirm receiving {formatCurrency(order.totalAmount)} ({formatPaymentMethodLabel(order.paymentMethod)})
                  </p>
                  <input
                    type="text"
                    value={payRef}
                    onChange={e => setPayRef(e.target.value)}
                    placeholder="Receipt / UPI Ref (optional)"
                    className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  />
                  <input
                    type="text"
                    value={payReason}
                    onChange={e => setPayReason(e.target.value)}
                    placeholder="Verification note (optional)"
                    className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPayConfirm(false)}
                      className="px-2.5 py-1 text-xs text-neutral-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={payBusy}
                      className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold text-xs"
                    >
                      {payBusy ? 'Confirming...' : 'Verify & Mark Paid'}
                    </button>
                  </div>
                </form>
              )}

              {outcomeTarget && (
                <form
                  onSubmit={handleOutcomeSubmit}
                  className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700 space-y-2"
                >
                  <p className="text-[11px] font-bold text-neutral-900 dark:text-white">
                    {outcomeTarget === 'failed'
                      ? 'Mark payment failed (unfulfilled items restocked automatically)'
                      : 'Record verified offline refund'}
                  </p>
                  <input
                    type="text"
                    required
                    value={outcomeReason}
                    onChange={e => setOutcomeReason(e.target.value)}
                    placeholder="Required reason (min 3 characters)..."
                    className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setOutcomeTarget(null);
                        setOutcomeReason('');
                      }}
                      className="px-2.5 py-1 text-xs text-neutral-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={payBusy}
                      className="px-3 py-1 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs"
                    >
                      {payBusy ? 'Saving...' : 'Submit'}
                    </button>
                  </div>
                </form>
              )}

              {Array.isArray(order.paymentHistory) && order.paymentHistory.length > 0 && (
                <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                    Payment Audit Log
                  </span>
                  {order.paymentHistory.map((ph, idx) => (
                    <div key={idx} className="text-[11px] text-neutral-500 flex items-center justify-between gap-2">
                      <span>
                        <strong className="uppercase text-neutral-800 dark:text-neutral-200">{ph.newStatus}</strong>
                        {ph.reason ? ` · ${ph.reason}` : ''}
                      </span>
                      <span className="text-[10px] shrink-0">{new Date(ph.timestamp).toLocaleDateString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
