import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  RotateCcw,
  RefreshCw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { Order, RefundRequestRecord } from '../../types/index.js';
import { api } from '../../services/api.js';
import { formatCurrency } from '../../utils/currency.js';

export const CANCELLATION_REASON_OPTIONS = [
  'Ordered by mistake',
  'Changed my mind',
  'Incorrect items selected',
  'Delivery/pickup delay',
  'Other',
] as const;

export const REFUND_REASON_OPTIONS = [
  'Order cancelled after payment',
  'Fulfilment or delivery failed',
  'Missing or wrong items',
  'Damaged or poor quality',
  'Approved return or dispute',
  'Delayed beyond acceptable time',
  'Duplicate payment',
  'Other',
] as const;

export function isRefundCompletedStatus(status?: string): boolean {
  return status === 'Successful' || status === 'Processed';
}

export function isRefundActiveStatus(status?: string): boolean {
  return ['Requested', 'Under Review', 'Approved', 'Processing', 'Pending'].includes(
    String(status || '')
  );
}

export function getCancellationStatusBadgeClasses(status?: string): string {
  switch (status) {
    case 'Requested':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800';
    case 'Approved':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800';
    case 'Rejected':
      return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800';
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700';
  }
}

export function getRefundStatusBadgeClasses(status?: string): string {
  switch (status) {
    case 'Requested':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800';
    case 'Under Review':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border border-sky-200 dark:border-sky-800';
    case 'Approved':
      return 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800';
    case 'Processing':
      return 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800';
    case 'Pending':
      return 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800';
    case 'Successful':
    case 'Processed':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800';
    case 'Failed':
    case 'Rejected':
      return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800';
    case 'Cancelled':
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-700';
  }
}

interface CancellationRefundReviewPanelProps {
  order: Order;
  busy?: boolean;
  actorLabel: 'Merchant' | 'Admin';
  onOrderUpdated?: (updatedOrder: Order, feedbackMessage: string) => void | Promise<void>;
}

const CANCELLATION_APPROVABLE_ORDER_STATUSES = ['Pending', 'Accepted', 'Preparing'];
const OFFLINE_PAYMENT_METHODS = ['cod', 'pay_at_store'];

export const CancellationRefundReviewPanel: React.FC<CancellationRefundReviewPanelProps> = ({
  order,
  busy = false,
  actorLabel,
  onOrderUpdated,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [panelSuccess, setPanelSuccess] = useState<string | null>(null);

  const [rejectCancelMode, setRejectCancelMode] = useState(false);
  const [rejectCancelReason, setRejectCancelReason] = useState('');

  const [rejectRefundId, setRejectRefundId] = useState<string | null>(null);
  const [rejectRefundReason, setRejectRefundReason] = useState('');
  const [merchantNoteDrafts, setMerchantNoteDrafts] = useState<Record<string, string>>({});

  const [providerConfirmed, setProviderConfirmed] = useState(false);
  const [providerRefundReference, setProviderRefundReference] = useState('');
  const [settlementNote, setSettlementNote] = useState('');

  const cancelReq = order.cancellationRequest;
  const refundList: RefundRequestRecord[] =
    Array.isArray(order.refunds) && order.refunds.length > 0
      ? order.refunds
      : order.refundRequest
        ? [order.refundRequest]
        : [];

  if (!cancelReq && refundList.length === 0) {
    return null;
  }

  const isDisabled = busy || submitting;
  const capturedAmt = Number(order.capturedAmount || order.totalAmount || 0);
  const remainingRefundable = Math.max(
    0,
    Math.round((capturedAmt - Number(order.refundedAmount || 0)) * 100) / 100
  );
  const canApproveCancellationNow = CANCELLATION_APPROVABLE_ORDER_STATUSES.includes(order.orderStatus);
  const isOfflineMethod = OFFLINE_PAYMENT_METHODS.includes(
    String(order.paymentMethod || '').toLowerCase()
  );
  const isAdminActor = actorLabel === 'Admin';

  const handleCancellationDecision = async (action: 'approve' | 'reject') => {
    setPanelError(null);
    setPanelSuccess(null);

    if (action === 'reject' && rejectCancelReason.trim().length < 3) {
      setPanelError('Please enter a clear rejection reason (at least 3 characters).');
      return;
    }

    setSubmitting(true);
    const res = await api.reviewOrderCancellation(order._id, {
      action,
      ...(action === 'reject' ? { reason: rejectCancelReason.trim() } : {}),
    });
    setSubmitting(false);

    if (res.success && res.data) {
      const msg =
        action === 'approve'
          ? `Cancellation request approved — Order #${order.orderNumber} is now Cancelled.`
          : `Cancellation request rejected for Order #${order.orderNumber}.`;
      setRejectCancelMode(false);
      setRejectCancelReason('');
      setPanelSuccess(msg);
      await onOrderUpdated?.(res.data as Order, msg);
    } else {
      setPanelError(res.message || 'Unable to review cancellation request.');
    }
  };

  const handleRefundReview = async (
    refundItem: RefundRequestRecord,
    action: 'under_review' | 'approve' | 'reject' | 'cancel'
  ) => {
    setPanelError(null);
    setPanelSuccess(null);

    if (action === 'reject' && rejectRefundReason.trim().length < 3) {
      setPanelError('Please enter a clear rejection reason (at least 3 characters).');
      return;
    }

    setSubmitting(true);
    const res =
      isAdminActor && refundItem.refundId
        ? await api.adminReviewRefund(refundItem.refundId, {
            orderId: order._id,
            action,
            ...(action === 'reject' ? { reason: rejectRefundReason.trim() } : {}),
          })
        : await api.reviewOrderRefund(order._id, {
            ...(refundItem.refundId ? { refundId: refundItem.refundId } : {}),
            action,
            ...(action === 'reject' ? { reason: rejectRefundReason.trim() } : {}),
          });
    setSubmitting(false);

    if (res.success && res.data) {
      const nextOrder = (res.data as any).order || (res.data as Order);
      const msg =
        action === 'under_review'
          ? `Refund ${refundItem.refundReference || ''} marked Under Review.`
          : action === 'approve'
            ? `Refund request approved (awaiting provider initiation/settlement before completion).`
            : action === 'cancel'
              ? `Refund request cancelled.`
              : `Refund request rejected for Order #${order.orderNumber}.`;
      setRejectRefundId(null);
      setRejectRefundReason('');
      setPanelSuccess(msg);
      await onOrderUpdated?.(nextOrder, msg);
    } else {
      setPanelError(res.message || 'Unable to update refund request.');
    }
  };

  const handleMerchantNoteSubmit = async (refundItem: RefundRequestRecord) => {
    const key = refundItem.refundId || 'default';
    const note = (merchantNoteDrafts[key] || '').trim();
    setPanelError(null);
    setPanelSuccess(null);
    if (note.length < 3) {
      setPanelError('Please enter at least 3 characters for the store review note.');
      return;
    }
    setSubmitting(true);
    const res = await api.submitMerchantRefundNote(order._id, {
      ...(refundItem.refundId ? { refundId: refundItem.refundId } : {}),
      note,
    });
    setSubmitting(false);
    if (res.success && res.data) {
      setMerchantNoteDrafts(prev => ({ ...prev, [key]: '' }));
      const msg = 'Store review information saved for administrator verification.';
      setPanelSuccess(msg);
      await onOrderUpdated?.(res.data as Order, msg);
    } else {
      setPanelError(res.message || 'Could not save store review note.');
    }
  };

  const handleAdminInitiateGatewayRefund = async (
    refundItem: RefundRequestRecord,
    retry = false
  ) => {
    setPanelError(null);
    setPanelSuccess(null);
    setSubmitting(true);
    const res = refundItem.refundId
      ? await api.adminInitiateRefund(refundItem.refundId, {
          orderId: order._id,
          retry,
        })
      : await api.processVerifiedOrderRefund(order._id, { retry });
    setSubmitting(false);
    if (res.success && res.data) {
      const nextOrder = (res.data as any).order || (res.data as Order);
      const msg = res.message || 'Refund initiation submitted to payment provider.';
      setPanelSuccess(msg);
      await onOrderUpdated?.(nextOrder, msg);
    } else {
      setPanelError(res.message || 'Could not initiate gateway refund.');
    }
  };

  const handleAdminSyncRefund = async (refundItem: RefundRequestRecord) => {
    if (!refundItem.refundId) return;
    setPanelError(null);
    setPanelSuccess(null);
    setSubmitting(true);
    const res = await api.adminSyncRefundStatus(refundItem.refundId, order._id);
    setSubmitting(false);
    if (res.success && res.data) {
      const nextOrder = (res.data as any).order || (res.data as Order);
      const msg = res.message || 'Refund status checked with payment provider.';
      setPanelSuccess(msg);
      await onOrderUpdated?.(nextOrder, msg);
    } else {
      setPanelError(res.message || 'Could not sync refund status with provider.');
    }
  };

  const handleAdminMockSettle = async (
    refundItem: RefundRequestRecord,
    outcome: 'processed' | 'failed'
  ) => {
    if (!refundItem.refundId) return;
    setPanelError(null);
    setPanelSuccess(null);
    setSubmitting(true);
    const res = await api.adminMockSettleRefund(refundItem.refundId, { outcome });
    setSubmitting(false);
    if (res.success && res.data) {
      const nextOrder = (res.data as any).order;
      const msg = res.message || 'Mock refund webhook applied.';
      setPanelSuccess(msg);
      if (nextOrder) {
        await onOrderUpdated?.(nextOrder, msg);
      }
    } else {
      setPanelError(res.message || 'Could not apply mock refund webhook.');
    }
  };

  const handleProcessOfflineRefund = async (
    e: React.FormEvent,
    refundItem: RefundRequestRecord
  ) => {
    e.preventDefault();
    setPanelError(null);
    setPanelSuccess(null);

    if (!providerConfirmed) {
      setPanelError('Confirm that the refund payout has actually been settled with the customer.');
      return;
    }
    if (providerRefundReference.trim().length < 4) {
      setPanelError('Enter a verified payout reference or receipt number (at least 4 characters).');
      return;
    }

    setSubmitting(true);
    const res = await api.processVerifiedOrderRefund(order._id, {
      ...(refundItem.refundId ? { refundId: refundItem.refundId } : {}),
      providerConfirmed: true,
      providerRefundReference: providerRefundReference.trim(),
      ...(settlementNote.trim() ? { reason: settlementNote.trim() } : {}),
    });
    setSubmitting(false);

    if (res.success && res.data) {
      const msg = `Verified refund payout recorded (${providerRefundReference.trim()}).`;
      setProviderConfirmed(false);
      setProviderRefundReference('');
      setSettlementNote('');
      setPanelSuccess(msg);
      await onOrderUpdated?.(res.data as Order, msg);
    } else {
      setPanelError(res.message || 'Unable to record verified refund settlement.');
    }
  };

  return (
    <div className="space-y-4">
      {panelError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{panelError}</span>
        </div>
      )}

      {panelSuccess && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{panelSuccess}</span>
        </div>
      )}

      {/* Cancellation Request Section */}
      {cancelReq && (
        <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5">
              <XCircle className="w-3.5 h-3.5 text-amber-500" />
              Customer Cancellation Request
            </h4>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getCancellationStatusBadgeClasses(
                cancelReq.status
              )}`}
            >
              {cancelReq.status}
            </span>
          </div>

          <div className="text-xs space-y-1 text-neutral-700 dark:text-neutral-300">
            <p>
              <span className="font-semibold text-neutral-900 dark:text-white">Reason:</span>{' '}
              {cancelReq.reason}
            </p>
            {cancelReq.explanation && (
              <p className="text-neutral-600 dark:text-neutral-400">
                <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                  Customer note:
                </span>{' '}
                &quot;{cancelReq.explanation}&quot;
              </p>
            )}
            <p className="text-[11px] text-neutral-500 flex items-center gap-1">
              <Clock className="w-3 h-3" />
              Requested on{' '}
              {cancelReq.requestedAt ? new Date(cancelReq.requestedAt).toLocaleString() : 'N/A'}
            </p>
            {cancelReq.reviewedAt && (
              <p className="text-[11px] text-neutral-500">
                Reviewed on {new Date(cancelReq.reviewedAt).toLocaleString()}
                {cancelReq.reviewedByRole ? ` by ${cancelReq.reviewedByRole}` : ''}
              </p>
            )}
            {cancelReq.rejectionReason && (
              <p className="text-xs text-red-600 dark:text-red-400 font-medium pt-1">
                Rejection reason: &quot;{cancelReq.rejectionReason}&quot;
              </p>
            )}
          </div>

          {cancelReq.status === 'Requested' && (
            <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2.5">
              {!canApproveCancellationNow && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Order has reached <strong>{order.orderStatus}</strong>, so cancellation can no
                    longer be approved. Reject this request with an explanation for the customer.
                  </span>
                </div>
              )}

              {!rejectCancelMode ? (
                <div className="flex flex-wrap items-center gap-2">
                  {canApproveCancellationNow && (
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => void handleCancellationDecision('approve')}
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 transition-colors"
                    >
                      Approve & Cancel Order
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => setRejectCancelMode(true)}
                    className="px-3.5 py-2 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold disabled:opacity-50 transition-colors"
                  >
                    Reject Request
                  </button>
                </div>
              ) : (
                <div className="space-y-2 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700">
                  <label className="block text-[11px] font-bold text-neutral-700 dark:text-neutral-300">
                    Mandatory Rejection Reason
                  </label>
                  <textarea
                    rows={2}
                    value={rejectCancelReason}
                    onChange={e => setRejectCancelReason(e.target.value)}
                    placeholder="Explain why cancellation cannot be approved..."
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => {
                        setRejectCancelMode(false);
                        setRejectCancelReason('');
                      }}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isDisabled}
                      onClick={() => void handleCancellationDecision('reject')}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
                    >
                      Confirm Rejection
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {Array.isArray(cancelReq.history) && cancelReq.history.length > 0 && (
            <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-1">
              <span className="text-[10px] font-bold uppercase text-neutral-400">
                Cancellation Audit Log
              </span>
              {cancelReq.history.map((entry, idx) => (
                <div
                  key={`${entry.newStatus}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500"
                >
                  <span>
                    <strong className="text-neutral-800 dark:text-neutral-200">
                      {entry.newStatus}
                    </strong>{' '}
                    ({entry.actorRole}) — {entry.reason}
                  </span>
                  <span>{new Date(entry.timestamp).toLocaleString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Refund Requests Section (Supports full, partial, and multiple requests cleanly) */}
      {refundList.length > 0 && (
        <div className="space-y-3">
          {refundList.map((refundReq, rIdx) => {
            const rKey = refundReq.refundId || `refund-${rIdx}`;
            const isRejectingThis = rejectRefundId === rKey;
            const canMerchantActOffline = !isAdminActor && isOfflineMethod;
            const canReviewStatuses =
              refundReq.status === 'Requested' || refundReq.status === 'Under Review';
            const canAdminManageGateway = isAdminActor || isOfflineMethod;

            return (
              <div
                key={rKey}
                className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-200 flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5 text-sky-500" />
                      {refundReq.refundReference || `Refund Request #${rIdx + 1}`}
                    </h4>
                    {refundReq.refundType && (
                      <span className="px-2 py-0.5 rounded bg-neutral-200/70 dark:bg-neutral-700 text-[10px] font-bold uppercase text-neutral-700 dark:text-neutral-200">
                        {refundReq.refundType}
                      </span>
                    )}
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getRefundStatusBadgeClasses(
                      refundReq.status
                    )}`}
                  >
                    {refundReq.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 text-xs">
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-neutral-400 block">
                      Requested
                    </span>
                    <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                      {formatCurrency(refundReq.requestedAmount)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-neutral-400 block">
                      Captured Paid
                    </span>
                    <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                      {formatCurrency(capturedAmt)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-neutral-400 block">
                      Total Refunded
                    </span>
                    <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                      {formatCurrency(order.refundedAmount || 0)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-neutral-400 block">
                      Remaining Balance
                    </span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                      {formatCurrency(remainingRefundable)}
                    </span>
                  </div>
                </div>

                <div className="text-xs space-y-1 text-neutral-700 dark:text-neutral-300">
                  <p>
                    <span className="font-semibold text-neutral-900 dark:text-white">Reason:</span>{' '}
                    {refundReq.reason}
                  </p>
                  {refundReq.explanation && (
                    <p className="text-neutral-600 dark:text-neutral-400">
                      <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                        Customer note:
                      </span>{' '}
                      &quot;{refundReq.explanation}&quot;
                    </p>
                  )}
                  {refundReq.merchantNote && (
                    <p className="text-sky-700 dark:text-sky-300 font-medium">
                      Store review info: &quot;{refundReq.merchantNote}&quot;
                    </p>
                  )}
                  {(refundReq.paymentReference || order.paymentGateway?.providerPaymentId) && (
                    <p className="text-[11px] font-mono text-neutral-500">
                      Payment Ref:{' '}
                      {refundReq.paymentReference || order.paymentGateway?.providerPaymentId}
                      {refundReq.providerRefundReference
                        ? ` · Refund Ref: ${refundReq.providerRefundReference}`
                        : ''}
                    </p>
                  )}
                  <p className="text-[11px] text-neutral-500 flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    Requested on{' '}
                    {refundReq.requestedAt ? new Date(refundReq.requestedAt).toLocaleString() : 'N/A'}
                  </p>
                  {refundReq.rejectionReason && (
                    <p className="text-xs text-red-600 dark:text-red-400 font-medium pt-1">
                      Rejection reason: &quot;{refundReq.rejectionReason}&quot;
                    </p>
                  )}
                  {refundReq.status === 'Failed' && refundReq.failureReason && (
                    <p className="text-xs text-red-600 dark:text-red-400 font-medium pt-1">
                      Gateway failure: &quot;{refundReq.failureReason}&quot;
                    </p>
                  )}
                  {isRefundCompletedStatus(refundReq.status) && (
                    <p className="text-xs text-emerald-700 dark:text-emerald-400 font-semibold pt-1 flex items-center gap-1.5">
                      <FileCheck2 className="w-3.5 h-3.5" />
                      Verified refund settled on{' '}
                      {refundReq.processedAt
                        ? new Date(refundReq.processedAt).toLocaleString()
                        : 'N/A'}
                      {refundReq.providerRefundReference
                        ? ` · Ref: ${refundReq.providerRefundReference}`
                        : ''}
                    </p>
                  )}
                </div>

                {/* Merchant informational review note (Merchants cannot approve or initiate gateway refunds) */}
                {!isAdminActor && (
                  <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2">
                    {!isOfflineMethod && (
                      <p className="text-[11px] text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/60 px-2.5 py-2 rounded-xl">
                        Gateway refund approvals and payouts are restricted to platform administrators. Add any helpful store context below for the admin review team.
                      </p>
                    )}
                    {isRefundActiveStatus(refundReq.status) && (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={merchantNoteDrafts[rKey] || ''}
                          onChange={e =>
                            setMerchantNoteDrafts(prev => ({ ...prev, [rKey]: e.target.value }))
                          }
                          placeholder="Add store info for admin review (item condition, counter check, etc.)"
                          className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                        />
                        <button
                          type="button"
                          disabled={isDisabled}
                          onClick={() => void handleMerchantNoteSubmit(refundReq)}
                          className="px-3 py-1.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold disabled:opacity-50 shrink-0"
                        >
                          Submit Review Info
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Review Controls (Admin for gateway/online, or Admin / owning Merchant for offline cash counter) */}
                {canManageOrReview(canReviewStatuses, canAdminManageGateway) && (
                  <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2.5">
                    {!isRejectingThis ? (
                      <div className="flex flex-wrap items-center gap-2">
                        {refundReq.status === 'Requested' && (
                          <button
                            type="button"
                            disabled={isDisabled}
                            onClick={() => void handleRefundReview(refundReq, 'under_review')}
                            className="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-50 transition-colors"
                          >
                            Mark Under Review
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isDisabled}
                          onClick={() => void handleRefundReview(refundReq, 'approve')}
                          className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50 transition-colors"
                        >
                          Approve Refund Request
                        </button>
                        <button
                          type="button"
                          disabled={isDisabled}
                          onClick={() => setRejectRefundId(rKey)}
                          className="px-3.5 py-2 rounded-xl border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold disabled:opacity-50 transition-colors"
                        >
                          Reject Request
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700">
                        <label className="block text-[11px] font-bold text-neutral-700 dark:text-neutral-300">
                          Mandatory Refund Rejection Reason
                        </label>
                        <textarea
                          rows={2}
                          value={rejectRefundReason}
                          onChange={e => setRejectRefundReason(e.target.value)}
                          placeholder="Explain clearly why the refund request was declined..."
                          className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs focus:outline-none focus:ring-2 focus:ring-red-500"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isDisabled}
                            onClick={() => {
                              setRejectRefundId(null);
                              setRejectRefundReason('');
                            }}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isDisabled}
                            onClick={() => void handleRefundReview(refundReq, 'reject')}
                            className="px-3 py-1.5 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
                          >
                            Confirm Rejection
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Gateway Refund Initiation & Sync (Strictly Admin-only for gateway orders) */}
                {!isOfflineMethod &&
                  isAdminActor &&
                  ['Approved', 'Processing', 'Pending', 'Failed'].includes(refundReq.status) && (
                    <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2.5">
                      <div className="p-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-xs text-indigo-900 dark:text-indigo-200 space-y-2">
                        <p className="font-bold flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5" />
                          {refundReq.status === 'Approved'
                            ? 'Approved — Ready for Provider Refund Initiation'
                            : refundReq.status === 'Failed'
                              ? 'Provider Refund Failed — Ready to Retry or Close'
                              : `${refundReq.status} with Payment Provider — Awaiting Verified Confirmation`}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {refundReq.status === 'Approved' && (
                            <button
                              type="button"
                              disabled={isDisabled}
                              onClick={() => void handleAdminInitiateGatewayRefund(refundReq, false)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] disabled:opacity-50"
                            >
                              Initiate Gateway Refund
                            </button>
                          )}
                          {refundReq.status === 'Failed' && (
                            <button
                              type="button"
                              disabled={isDisabled}
                              onClick={() => void handleAdminInitiateGatewayRefund(refundReq, true)}
                              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] disabled:opacity-50"
                            >
                              Retry Gateway Refund
                            </button>
                          )}
                          {['Processing', 'Pending'].includes(refundReq.status) &&
                            refundReq.providerRefundReference && (
                              <>
                                <button
                                  type="button"
                                  disabled={isDisabled}
                                  onClick={() => void handleAdminSyncRefund(refundReq)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] disabled:opacity-50"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  Sync Refund Status
                                </button>
                                {(refundReq.isMockAdapter || order.paymentGateway?.isMockAdapter) && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isDisabled}
                                      onClick={() => void handleAdminMockSettle(refundReq, 'processed')}
                                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] disabled:opacity-50"
                                    >
                                      Sandbox: Confirm Processed Webhook
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isDisabled}
                                      onClick={() => void handleAdminMockSettle(refundReq, 'failed')}
                                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold text-[11px] disabled:opacity-50"
                                    >
                                      Sandbox: Simulate Failed Webhook
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                        </div>
                      </div>
                    </div>
                  )}

                {/* Offline Refund Settlement Verification (COD / Pay at Store) */}
                {isOfflineMethod &&
                  refundReq.status === 'Approved' &&
                  (isAdminActor || canMerchantActOffline) && (
                    <form
                      onSubmit={e => void handleProcessOfflineRefund(e, refundReq)}
                      className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 space-y-2.5"
                    >
                      <p className="text-[11px] font-bold text-neutral-900 dark:text-white">
                        Record Verified Offline Payout Receipt ({order.paymentMethod.toUpperCase()})
                      </p>
                      <label className="flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={providerConfirmed}
                          onChange={e => setProviderConfirmed(e.target.checked)}
                          className="mt-0.5 rounded border-neutral-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>
                          I verify that{' '}
                          <strong>{formatCurrency(refundReq.approvedAmount ?? refundReq.requestedAmount)}</strong> has actually
                          been paid back / settled with the customer.
                        </span>
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={providerRefundReference}
                          onChange={e => setProviderRefundReference(e.target.value)}
                          placeholder="Verified receipt / UTR reference *"
                          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                        <input
                          type="text"
                          value={settlementNote}
                          onChange={e => setSettlementNote(e.target.value)}
                          placeholder="Optional settlement note"
                          className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={isDisabled}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 transition-colors"
                        >
                          Confirm &amp; Mark Refund Processed
                        </button>
                      </div>
                    </form>
                  )}

                {Array.isArray(refundReq.history) && refundReq.history.length > 0 && (
                  <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-1">
                    <span className="text-[10px] font-bold uppercase text-neutral-400">
                      Refund Audit Log
                    </span>
                    {refundReq.history.map((entry, idx) => (
                      <div
                        key={`${entry.newStatus}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500"
                      >
                        <span>
                          <strong className="text-neutral-800 dark:text-neutral-200">
                            {entry.newStatus}
                          </strong>{' '}
                          ({entry.actorRole}) — {entry.reason}
                          {entry.reference ? ` [${entry.reference}]` : ''}
                        </span>
                        <span>{new Date(entry.timestamp).toLocaleString()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

function canManageOrReview(canReviewStatuses: boolean, canAdminManageGateway: boolean): boolean {
  return canReviewStatuses && canAdminManageGateway;
}
