import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DeliveryPersonnelMember, Order } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  formatPaymentGatewayStatusLabel,
  formatPaymentMethodLabel,
  getContextualOrderStatusLabel,
  getLatestRejectionReason,
  getMerchantOrderActions,
  getOrderStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
  MerchantOrderAction,
} from '../../utils/orderDisplay.js';
import {
  formatPickupLocationAddress,
  getVerifiedDeliveryInstructions,
  getVerifiedPickupInstructions,
} from '../../utils/pickupDisplay.js';
import { ImageWithFallback } from '../common/ImageWithFallback.js';
import { OrderDocumentsPanel } from '../orders/OrderDocumentsPanel.js';
import { OrderDisputesPanel } from '../orders/OrderDisputesPanel.js';
import { OrderConversationPanel } from '../messaging/OrderConversationPanel.js';
import {
  CancellationRefundReviewPanel,
  getCancellationStatusBadgeClasses,
  getRefundStatusBadgeClasses,
} from '../orders/CancellationRefundReviewPanel.js';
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
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { ThirdPartyDeliverySection } from '../orders/ThirdPartyDeliverySection.js';
import {
  DeliveryFailurePanel,
  getDeliveryFailureBadgeClasses,
  getDeliveryFailureStatusLabel,
} from '../orders/DeliveryFailurePanel.js';

interface MerchantOrderDetailModalProps {
  order: Order;
  deliveryPersonnel?: DeliveryPersonnelMember[];
  busy?: boolean;
  onClose: () => void;
  onTriggerAction: (order: Order, action: MerchantOrderAction) => void;
  onRecordProgress: (orderId: string, note: string) => Promise<boolean>;
  onConfirmOfflinePayment: (
    orderId: string,
    reference: string,
    reason: string,
    collectedAmount?: number
  ) => Promise<boolean>;
  onUpdatePaymentOutcome: (
    orderId: string,
    targetStatus: 'failed' | 'refunded',
    reason: string
  ) => Promise<boolean>;
  onOrderUpdated?: (updatedOrder: Order, feedbackMessage: string) => void | Promise<void>;
}

export const MerchantOrderDetailModal: React.FC<MerchantOrderDetailModalProps> = ({
  order,
  deliveryPersonnel = [],
  busy = false,
  onClose,
  onTriggerAction,
  onRecordProgress,
  onConfirmOfflinePayment,
  onUpdatePaymentOutcome,
  onOrderUpdated,
}) => {
  const [progressNote, setProgressNote] = useState('');
  const [progressBusy, setProgressBusy] = useState(false);

  const [showPayConfirm, setShowPayConfirm] = useState(false);
  const [payRef, setPayRef] = useState('');
  const [payReason, setPayReason] = useState('');
  const [collectedAmountInput, setCollectedAmountInput] = useState(String(order.totalAmount || ''));
  const [payBusy, setPayBusy] = useState(false);

  const [showIssueForm, setShowIssueForm] = useState(false);
  const [issueCode, setIssueCode] = useState('customer_refused_payment');
  const [issueReason, setIssueReason] = useState('');
  const [issueMarkFailed, setIssueMarkFailed] = useState(false);
  const [issueFeedback, setIssueFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const [outcomeTarget, setOutcomeTarget] = useState<'failed' | 'refunded' | null>(null);
  const [outcomeReason, setOutcomeReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const [otpInput, setOtpInput] = useState('');
  const [otpNote, setOtpNote] = useState('');
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [otpFeedback, setOtpFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const [selectedDriverId, setSelectedDriverId] = useState<string>(
    order.deliveryAssignment?.deliveryPersonId || ''
  );
  const [assignNote, setAssignNote] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignFeedback, setAssignFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const activeDeliveryPersonnel = deliveryPersonnel.filter((p) => p.status === 'active');

  useEffect(() => {
    setSelectedDriverId(order.deliveryAssignment?.deliveryPersonId || '');
    setAssignFeedback(null);
    setCollectedAmountInput(String(order.totalAmount || ''));
  }, [order._id, order.deliveryAssignment?.deliveryPersonId, order.totalAmount]);

  const handleAssignDriverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDriverId || assignBusy) return;
    setAssignBusy(true);
    setAssignFeedback(null);
    const res = await api.assignOrderDeliveryPerson(
      order._id,
      selectedDriverId,
      assignNote.trim() || undefined
    );
    setAssignBusy(false);
    if (res.success && res.data) {
      setAssignNote('');
      setAssignFeedback({
        text: res.message || 'Delivery person assigned.',
        error: false,
      });
      await onOrderUpdated?.(res.data as Order, res.message || 'Delivery person assigned.');
    } else {
      setAssignFeedback({
        text: res.message || 'Failed to assign delivery person.',
        error: true,
      });
    }
  };

  const actions = getMerchantOrderActions(order);
  const hasActiveThirdPartyBooking =
    order.deliveryType === 'delivery' &&
    order.deliveryFulfillmentMode === 'third_party' &&
    ['booking_pending', 'booked', 'pickup_assigned', 'picked_up', 'in_transit', 'delivered'].includes(
      String(order.thirdPartyDelivery?.status || '')
    );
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
    const parsedAmt = Number(collectedAmountInput);
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setLocalError('Enter the exact collected INR amount.');
      return;
    }
    setPayBusy(true);
    const ok = await onConfirmOfflinePayment(
      order._id,
      payRef.trim(),
      payReason.trim(),
      parsedAmt
    );
    setPayBusy(false);
    if (ok) {
      setShowPayConfirm(false);
      setPayRef('');
      setPayReason('');
    }
  };

  const handleReportIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssueFeedback(null);
    if (issueReason.trim().length < 3) {
      setIssueFeedback({ text: 'Please provide details (at least 3 characters).', error: true });
      return;
    }
    setPayBusy(true);
    const res = await api.reportOfflinePaymentIssue(order._id, {
      issueCode,
      reason: issueReason.trim(),
      markFailed: issueMarkFailed,
    });
    setPayBusy(false);
    if (res.success && res.data) {
      setShowIssueForm(false);
      setIssueReason('');
      setIssueMarkFailed(false);
      setIssueFeedback({ text: 'Collection issue recorded.', error: false });
      await onOrderUpdated?.(res.data as Order, 'Offline collection issue logged.');
    } else {
      setIssueFeedback({ text: res.message || 'Unable to log collection issue.', error: true });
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

  const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (verifyingOtp || busy) return;
    setOtpFeedback(null);

    const trimmedOtp = otpInput.trim();
    if (!/^\d{6}$/.test(trimmedOtp)) {
      setOtpFeedback({
        text: 'Enter the exact 6-digit numeric Pickup OTP provided by the customer.',
        error: true,
      });
      return;
    }

    setVerifyingOtp(true);
    const res = await api.verifyPickupOtp(order._id, {
      otp: trimmedOtp,
      ...(otpNote.trim() ? { note: otpNote.trim() } : {}),
    });
    setVerifyingOtp(false);

    if (res.success && res.data) {
      setOtpInput('');
      setOtpNote('');
      const msg = `Pickup OTP verified and Order #${order.orderNumber} completed.`;
      setOtpFeedback({ text: msg, error: false });
      await onOrderUpdated?.(res.data as Order, msg);
    } else {
      setOtpFeedback({
        text: res.message || 'Pickup OTP verification failed.',
        error: true,
      });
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
              {order.cancellationRequest?.status && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getCancellationStatusBadgeClasses(
                    order.cancellationRequest.status
                  )}`}
                >
                  Cancel: {order.cancellationRequest.status}
                </span>
              )}
              {order.refundRequest?.status && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getRefundStatusBadgeClasses(
                    order.refundRequest.status
                  )}`}
                >
                  Refund: {order.refundRequest.status}
                </span>
              )}
              {order.deliveryFailure?.status && order.deliveryFailure.status !== 'none' && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getDeliveryFailureBadgeClasses(
                    order.deliveryFailure.status
                  )}`}
                >
                  {getDeliveryFailureStatusLabel(order.deliveryFailure.status)}
                </span>
              )}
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

        {/* Customer Cancellation & Refund Request Review Panel */}
        <CancellationRefundReviewPanel
          order={order}
          busy={busy}
          actorLabel="Merchant"
          onOrderUpdated={onOrderUpdated}
        />

        {/* Failed, Delayed & Cancelled Delivery Management Panel */}
        <DeliveryFailurePanel
          order={order}
          mode="merchant"
          onOrderUpdated={updatedOrder => onOrderUpdated?.(updatedOrder, 'Delivery status updated.')}
        />

        {/* Workflow Actions & Delivery/Pickup Progress Controls */}
        {(!isTerminal || actions.length > 0) && (
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Fulfilment Workflow Actions
              </span>
              <div className="flex flex-wrap gap-2">
                {actions
                  .filter(
                    action =>
                      !(
                        order.deliveryType === 'pickup' &&
                        order.orderStatus === 'Ready' &&
                        action.targetStatus === 'Completed'
                      )
                  )
                  .map(action => (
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

            {/* Mandatory Pickup OTP Verification Form when pickup order is Ready */}
            {order.deliveryType === 'pickup' && order.orderStatus === 'Ready' && (
              <form
                onSubmit={handleVerifyOtpSubmit}
                className="p-3.5 rounded-xl bg-white dark:bg-neutral-900 border border-sky-200 dark:border-sky-800/80 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    Verify Customer Pickup OTP to Complete Handover
                  </span>
                  {order.pickupOtp && (
                    <span className="text-[11px] font-semibold text-neutral-500">
                      {order.pickupOtp.status === 'locked'
                        ? 'Temporarily locked'
                        : order.pickupOtp.status === 'expired'
                          ? 'Expired — customer must resend'
                          : `Attempts left: ${order.pickupOtp.remainingAttempts ?? order.pickupOtp.maxAttempts ?? 5}`}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-neutral-500 leading-relaxed">
                  Ask <strong>{order.customerName}</strong> for their 6-digit Pickup OTP. Pickup orders
                  cannot be marked Picked Up without OTP verification (does not change unpaid payment status).
                </p>

                {otpFeedback && (
                  <div
                    className={`p-2.5 rounded-lg text-xs ${
                      otpFeedback.error
                        ? 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
                    }`}
                  >
                    {otpFeedback.text}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpInput}
                    onChange={e => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit OTP *"
                    disabled={verifyingOtp || busy}
                    className="sm:col-span-4 px-3 py-2 text-xs font-mono tracking-widest rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-sky-500"
                  />
                  <input
                    type="text"
                    maxLength={300}
                    value={otpNote}
                    onChange={e => setOtpNote(e.target.value)}
                    placeholder="Optional handover note"
                    disabled={verifyingOtp || busy}
                    className="sm:col-span-5 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={verifyingOtp || busy || !/^\d{6}$/.test(otpInput.trim())}
                    className="sm:col-span-3 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-45 transition-colors"
                  >
                    {verifyingOtp ? 'Verifying...' : 'Verify OTP'}
                  </button>
                </div>
              </form>
            )}

            {/* Third-Party Delivery Partner Quote, Booking & Live Sync Panel */}
            {order.deliveryType === 'delivery' && (
              <ThirdPartyDeliverySection
                order={order}
                mode="merchant"
                busy={busy}
                onOrderUpdated={onOrderUpdated}
              />
            )}

            {/* Delivery Person Assignment (Merchant-Managed Delivery in active states) */}
            {order.deliveryType === 'delivery' && !isTerminal && (
              <div className="p-3.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700/80 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-amber-500" />
                    Delivery Person Assignment
                  </span>
                  {hasActiveThirdPartyBooking ? (
                    <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                      Partner Booking Active
                    </span>
                  ) : order.deliveryAssignment ? (
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                      Assigned: {order.deliveryAssignment.deliveryPersonName}
                      {order.deliveryAssignment.deliveryPersonPhone
                        ? ` (${order.deliveryAssignment.deliveryPersonPhone})`
                        : ''}
                    </span>
                  ) : (
                    <span className="text-[11px] font-semibold text-neutral-500">Unassigned</span>
                  )}
                </div>

                {hasActiveThirdPartyBooking ? (
                  <p className="text-[11px] text-sky-700 dark:text-sky-300">
                    Managed by {order.thirdPartyDelivery?.providerLabel || 'third-party delivery partner'}.
                    Cancel the pre-pickup partner booking above to assign internal delivery staff instead.
                  </p>
                ) : (
                  <>

                {assignFeedback && (
                  <div
                    className={`p-2 rounded-lg text-[11px] ${
                      assignFeedback.error
                        ? 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
                    }`}
                  >
                    {assignFeedback.text}
                  </div>
                )}

                {activeDeliveryPersonnel.length > 0 ? (
                  <form onSubmit={handleAssignDriverSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <select
                      value={selectedDriverId}
                      onChange={(e) => setSelectedDriverId(e.target.value)}
                      disabled={assignBusy || busy}
                      className="sm:col-span-5 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    >
                      <option value="">Select delivery person...</option>
                      {activeDeliveryPersonnel.map((staff) => (
                        <option key={staff._id} value={staff._id}>
                          {staff.name}
                          {staff.phone ? ` (${staff.phone})` : ''}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      maxLength={300}
                      value={assignNote}
                      onChange={(e) => setAssignNote(e.target.value)}
                      placeholder="Optional dispatch note"
                      disabled={assignBusy || busy}
                      className="sm:col-span-4 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                    <button
                      type="submit"
                      disabled={assignBusy || busy || !selectedDriverId}
                      className="sm:col-span-3 px-3 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold disabled:opacity-45"
                    >
                      {assignBusy
                        ? 'Saving...'
                        : order.deliveryAssignment
                          ? 'Reassign Staff'
                          : 'Assign Staff'}
                    </button>
                  </form>
                ) : (
                  <p className="text-[11px] text-neutral-500">
                    No active delivery staff configured. Add staff in{' '}
                    <Link to="/business/settings" className="text-amber-600 dark:text-amber-400 font-semibold hover:underline">
                      Store Settings
                    </Link>
                    , or dispatch and complete this order directly as the store owner.
                  </p>
                )}
                  </>
                )}
              </div>
            )}

            {!isTerminal && (
              <form onSubmit={handleProgressSubmit} className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-700/60">
                <input
                  type="text"
                  value={progressNote}
                  onChange={e => setProgressNote(e.target.value)}
                  maxLength={300}
                  placeholder={
                    order.deliveryType === 'delivery'
                      ? 'Add delivery progress update (e.g. Packed cleanly and handed to delivery staff)...'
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

            {/* Order Invoices, Verified Receipts, Refund & Credit Notes */}
            <OrderDocumentsPanel
              orderId={order._id}
              orderNumber={order.orderNumber}
              paymentStatus={order.paymentStatus}
              refundCountHint={Array.isArray(order.refunds) ? order.refunds.length : 0}
              viewerRole="merchant"
            />

            {/* Customer-Merchant Order Messaging */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                  Order Messages
                </span>
                <Link
                  to={`/business/messages?orderId=${encodeURIComponent(order._id)}`}
                  className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline"
                >
                  Open Full Messages Inbox →
                </Link>
              </div>
              <OrderConversationPanel
                orderId={order._id}
                orderNumber={order.orderNumber}
                viewerRole="merchant"
                compact
              />
            </div>

            {/* Customer Disputes & Responses */}
            <OrderDisputesPanel
              orderId={order._id}
              orderNumber={order.orderNumber}
              viewerRole="merchant"
            />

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
                            {entry.source === 'delivery_provider' ? 'Delivery Partner' : entry.actorRole}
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
                    {order.deliveryType === 'delivery'
                      ? order.deliveryFulfillmentMode === 'third_party'
                        ? `Third-Party Partner (${order.thirdPartyDelivery?.providerLabel || 'Courier'})`
                        : 'Merchant-Managed Delivery'
                      : 'In-Store Counter Pickup'}
                  </span>
                </div>

                {order.deliveryType === 'delivery' && (order.deliverySnapshot || order.deliveryDispatchSnapshot || order.deliveryAssignment || order.outForDeliveryAt || order.deliveredAt) && (
                  <div className="p-2.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-[11px] space-y-1 text-neutral-700 dark:text-neutral-300">
                    {formatPickupLocationAddress(order.deliveryDispatchSnapshot) && (
                      <p>
                        <strong className="text-neutral-900 dark:text-white">Dispatch Location:</strong>{' '}
                        {formatPickupLocationAddress(order.deliveryDispatchSnapshot)}
                      </p>
                    )}
                    {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot) && (
                      <p>
                        <strong className="text-neutral-900 dark:text-white">Delivery Instructions:</strong>{' '}
                        {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot)}
                      </p>
                    )}
                    {order.deliverySnapshot?.zoneName && (
                      <p className="font-bold text-neutral-900 dark:text-white">
                        Zone: {order.deliverySnapshot.zoneName}
                        {order.deliverySnapshot.distanceKm !== null &&
                        order.deliverySnapshot.distanceKm !== undefined
                          ? ` (${order.deliverySnapshot.distanceKm} km)`
                          : ''}
                      </p>
                    )}
                    {order.deliverySnapshot && (
                      <p>
                        {order.deliverySnapshot.estimateDisplay ||
                          (order.deliverySnapshot.estimatedDeliveryTime
                            ? `Delivery Window: ${order.deliverySnapshot.estimatedDeliveryTime} (approx.)`
                            : 'Delivery time estimate not configured')}
                      </p>
                    )}
                    {order.deliverySnapshot?.ruleDescription && (
                      <p className="text-neutral-500">{order.deliverySnapshot.ruleDescription}</p>
                    )}
                    {order.deliveryAssignment && (
                      <p className="text-neutral-800 dark:text-neutral-200 font-medium">
                        <strong>Assigned Courier:</strong> {order.deliveryAssignment.deliveryPersonName}
                        {order.deliveryAssignment.deliveryPersonPhone
                          ? ` (${order.deliveryAssignment.deliveryPersonPhone})`
                          : ''}
                        {order.deliveryAssignment.assignedAt
                          ? ` · Assigned ${new Date(order.deliveryAssignment.assignedAt).toLocaleString()}`
                          : ''}
                      </p>
                    )}
                    {order.outForDeliveryAt && (
                      <p className="text-sky-700 dark:text-sky-300 font-medium">
                        Dispatched Out for Delivery: {new Date(order.outForDeliveryAt).toLocaleString()}
                      </p>
                    )}
                    {(order.deliveredAt || order.deliveryHandover?.completedAt) && (
                      <p className="text-emerald-700 dark:text-emerald-300 font-medium">
                        Delivered:{' '}
                        {new Date(
                          order.deliveredAt || order.deliveryHandover!.completedAt
                        ).toLocaleString()}
                        {order.deliveryHandover?.completedByName
                          ? ` by ${order.deliveryHandover.completedByName}`
                          : ''}
                        {order.deliveryHandover?.note ? ` (${order.deliveryHandover.note})` : ''}
                      </p>
                    )}
                  </div>
                )}

                {order.deliveryType === 'pickup' && (
                  <div className="p-2.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-[11px] space-y-1 text-neutral-700 dark:text-neutral-300">
                    {formatPickupLocationAddress(order.pickupSnapshot) && (
                      <p>
                        <strong className="text-neutral-900 dark:text-white">Pickup Counter:</strong>{' '}
                        {formatPickupLocationAddress(order.pickupSnapshot)}
                      </p>
                    )}
                    {getVerifiedPickupInstructions(order.pickupSnapshot) && (
                      <p>
                        <strong className="text-neutral-900 dark:text-white">Pickup Instructions:</strong>{' '}
                        {getVerifiedPickupInstructions(order.pickupSnapshot)}
                      </p>
                    )}
                    {order.readyForPickupAt && (
                      <p className="text-sky-700 dark:text-sky-300 font-medium">
                        Marked Ready for Pickup: {new Date(order.readyForPickupAt).toLocaleString()}
                      </p>
                    )}
                    {(order.pickedUpAt || order.pickupHandover?.completedAt) && (
                      <p className="text-emerald-700 dark:text-emerald-300 font-medium">
                        Handed Over:{' '}
                        {new Date(
                          order.pickedUpAt || order.pickupHandover!.completedAt
                        ).toLocaleString()}
                        {order.pickupHandover?.completedByName
                          ? ` by ${order.pickupHandover.completedByName}`
                          : ''}
                        {order.pickupHandover?.otpVerified
                          ? ' · OTP Verified'
                          : ''}
                        {order.pickupHandover?.note ? ` (${order.pickupHandover.note})` : ''}
                      </p>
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
                    Customer Note: &quot;{order.notes}&quot;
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
                {isOfflineMethod && (
                  <div className="flex justify-between">
                    <span>{order.paymentStatus === 'paid' ? 'Collected Amount' : 'Outstanding Due'}</span>
                    <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                      {order.paymentStatus === 'paid'
                        ? formatCurrency(order.offlinePayment?.collectedAmount ?? order.totalAmount)
                        : ['Cancelled', 'Rejected'].includes(order.orderStatus) || order.paymentStatus === 'failed'
                          ? `${formatCurrency(0)} (Closed)`
                          : formatCurrency(order.offlinePayment?.outstandingAmount ?? order.totalAmount)}
                    </span>
                  </div>
                )}
                {order.offlinePayment?.collectorName && (
                  <div className="flex justify-between">
                    <span>Collected By</span>
                    <span className="font-medium text-neutral-900 dark:text-white">
                      {order.offlinePayment.collectorName}
                      {order.offlinePayment.collectorRole
                        ? ` (${order.offlinePayment.collectorRole.replace('_', ' ')})`
                        : ''}
                    </span>
                  </div>
                )}
                {order.offlinePayment?.issueReported && (
                  <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[11px]">
                    <strong>Collection Issue ({order.offlinePayment.issueCode || 'dispute'}):</strong>{' '}
                    {order.offlinePayment.issueReason}
                  </div>
                )}
                {order.paymentReference && (
                  <div className="flex justify-between">
                    <span>Receipt / Reference</span>
                    <span className="font-mono text-neutral-900 dark:text-white">{order.paymentReference}</span>
                  </div>
                )}
                {order.paymentGateway && (
                  <div className="flex justify-between">
                    <span>Gateway Status</span>
                    <span className="font-semibold text-neutral-900 dark:text-white">
                      {order.paymentGateway.providerLabel} · {formatPaymentGatewayStatusLabel(order.paymentGateway.status)}
                      {order.paymentGateway.providerMethod ? ` (${order.paymentGateway.providerMethod})` : ''}
                    </span>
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
                    : order.paymentGateway?.reconciliationState &&
                        order.paymentGateway.reconciliationState !== 'none'
                      ? 'This order has an unresolved payment discrepancy flagged for verification / refund review.'
                      : order.paymentGateway?.status === 'authorized' ||
                          order.paymentGateway?.status === 'processing' ||
                          order.paymentGateway?.status === 'verification_required'
                        ? 'Online payment is awaiting bank/provider capture verification. Merchants cannot manually override online payments.'
                        : 'Online gateway payments are confirmed automatically after cryptographic verification; merchants cannot manually mark online payments as paid.'
                  : order.paymentStatus === 'paid'
                    ? isOfflineMethod
                      ? 'Offline payment collection verified.'
                      : 'Online payment verified securely via payment gateway.'
                    : `Payment is marked ${order.paymentStatus}.`}
              </p>

              {order.paymentMethod === 'online' &&
                order.paymentGateway?.reconciliationState === 'paid_after_cancellation' && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-[11px] text-amber-900 dark:text-amber-200">
                    <strong>Reconciliation Alert:</strong> A late online payment was captured after this order was cancelled. Coordinate refund handling cleanly with customer/admin.
                  </div>
                )}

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

                {order.paymentStatus === 'pending' &&
                  isOfflineMethod &&
                  !['Cancelled', 'Rejected'].includes(order.orderStatus) &&
                  !outcomeTarget &&
                  !showIssueForm && (
                  <>
                    <button
                      type="button"
                      disabled={payBusy}
                      onClick={() => {
                        setShowIssueForm(true);
                        setShowPayConfirm(false);
                        setOutcomeTarget(null);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 font-semibold text-xs"
                    >
                      Report Collection Issue
                    </button>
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
                  </>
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
                    Confirm receiving exact total {formatCurrency(order.totalAmount)} ({formatPaymentMethodLabel(order.paymentMethod)})
                  </p>
                  {localError && (
                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                      {localError}
                    </p>
                  )}
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-neutral-600 dark:text-neutral-300">
                      Collected Amount (₹)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={collectedAmountInput}
                      onChange={e => setCollectedAmountInput(e.target.value)}
                      className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono"
                    />
                  </div>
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

              {showIssueForm && (
                <form
                  onSubmit={handleReportIssueSubmit}
                  className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 space-y-2"
                >
                  <p className="text-[11px] font-bold text-amber-900 dark:text-amber-200">
                    Report {formatPaymentMethodLabel(order.paymentMethod)} Collection Issue
                  </p>
                  {issueFeedback && (
                    <p className={`text-[11px] font-semibold ${issueFeedback.error ? 'text-red-600' : 'text-emerald-700'}`}>
                      {issueFeedback.text}
                    </p>
                  )}
                  <select
                    value={issueCode}
                    onChange={e => setIssueCode(e.target.value)}
                    className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  >
                    <option value="customer_refused_payment">Customer refused payment</option>
                    <option value="insufficient_cash">Customer did not have sufficient cash</option>
                    <option value="customer_unavailable_cash">Customer unavailable at payment</option>
                    <option value="counter_dispute">Counter amount / billing dispute</option>
                    <option value="suspected_counterfeit">Suspected counterfeit / invalid note</option>
                    <option value="other">Other collection issue</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={issueReason}
                    onChange={e => setIssueReason(e.target.value)}
                    placeholder="Describe collection issue (min 3 chars)..."
                    className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                  />
                  <label className="flex items-center gap-2 text-[11px] text-neutral-700 dark:text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={issueMarkFailed}
                      onChange={e => setIssueMarkFailed(e.target.checked)}
                    />
                    <span>Also mark payment Failed &amp; restock unfulfilled items</span>
                  </label>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowIssueForm(false)}
                      className="px-2.5 py-1 text-xs text-neutral-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={payBusy}
                      className="px-3 py-1 rounded-lg bg-amber-600 text-white font-bold text-xs"
                    >
                      {payBusy ? 'Saving...' : 'Submit Issue'}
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
