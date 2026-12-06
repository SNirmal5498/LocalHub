import React, { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  RefreshCw,
  ShieldAlert,
  XCircle,
  CheckCircle2,
} from 'lucide-react';
import { Order, OrderDeliveryFailure } from '../../types/index.js';
import { api } from '../../services/api.js';

export function getDeliveryFailureBadgeClasses(status?: string): string {
  switch (status) {
    case 'delayed':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60';
    case 'temporary_failure':
    case 'retry_scheduled':
      return 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300 border border-orange-200 dark:border-orange-800/60';
    case 'final_failure':
    case 'cancelled':
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300 border border-red-200 dark:border-red-800/60';
    case 'resolved':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60';
    default:
      return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300';
  }
}

export function getDeliveryFailureStatusLabel(status?: string): string {
  switch (status) {
    case 'delayed':
      return 'Delivery Delayed';
    case 'temporary_failure':
      return 'Attempt Failed (Retryable)';
    case 'retry_scheduled':
      return 'Redelivery Scheduled';
    case 'final_failure':
      return 'Final Failure (Action Required)';
    case 'cancelled':
      return 'Delivery Cancelled';
    case 'resolved':
      return 'Issue Resolved';
    default:
      return 'Active';
  }
}

const ALL_FAILURE_CODES = [
  { value: 'delivery_delayed', label: 'Delivery Delayed' },
  { value: 'customer_unavailable', label: 'Customer Unavailable at Address' },
  { value: 'delivery_attempt_failed', label: 'Delivery Attempt Failed' },
  { value: 'no_delivery_partner', label: 'No Delivery Partner Available' },
  { value: 'third_party_booking_failed', label: 'Third-Party Booking Failed' },
  { value: 'provider_cancelled_booking', label: 'Provider Cancelled Booking' },
  { value: 'provider_cannot_complete', label: 'Partner Cannot Complete Delivery (Final)' },
  { value: 'merchant_cannot_fulfil', label: 'Merchant Cannot Fulfil Delivery (Final)' },
] as const;

const DRIVER_FAILURE_CODES = [
  { value: 'delivery_delayed', label: 'Delivery Delayed' },
  { value: 'customer_unavailable', label: 'Customer Unavailable' },
  { value: 'delivery_attempt_failed', label: 'Delivery Attempt Failed' },
] as const;

interface DeliveryFailurePanelProps {
  order: Pick<
    Order,
    | '_id'
    | 'orderNumber'
    | 'deliveryType'
    | 'deliveryFulfillmentMode'
    | 'orderStatus'
    | 'paymentStatus'
    | 'dispatchedAt'
    | 'thirdPartyDelivery'
    | 'deliveryFailure'
  >;
  mode: 'customer' | 'merchant' | 'delivery' | 'admin';
  onOrderUpdated?: (updatedOrder: any) => void;
}

export const DeliveryFailurePanel: React.FC<DeliveryFailurePanelProps> = ({
  order,
  mode,
  onOrderUpdated,
}) => {
  const df: OrderDeliveryFailure | null | undefined = order.deliveryFailure;
  const isDelivery = order.deliveryType === 'delivery';
  const isTerminal = ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus);

  const [showReportForm, setShowReportForm] = useState(false);
  const [reportCode, setReportCode] = useState<string>(
    mode === 'delivery' ? 'customer_unavailable' : 'delivery_delayed'
  );
  const [reportReason, setReportReason] = useState('');
  const [reportNote, setReportNote] = useState('');

  const [retryNote, setRetryNote] = useState('');
  const [retrySchedule, setRetrySchedule] = useState('');
  const [showRetryForm, setShowRetryForm] = useState(false);

  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [forceLocalCancel, setForceLocalCancel] = useState(false);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: boolean; text: string } | null>(null);

  if (!isDelivery) return null;

  const hasVisibleFailure = Boolean(df && df.status && df.status !== 'none');
  const canReportIssue =
    !isTerminal &&
    (mode === 'merchant' ||
      mode === 'admin' ||
      (mode === 'delivery' && ['Ready', 'Out for Delivery'].includes(order.orderStatus)));

  const canMerchantRetry =
    (mode === 'merchant' || mode === 'admin') &&
    !isTerminal &&
    Boolean(
      df &&
        ['delayed', 'temporary_failure', 'retry_scheduled'].includes(df.status) &&
        df.canRetry
    );

  const canAdminOverrideRetry =
    mode === 'admin' && !isTerminal && df?.status === 'final_failure';

  const customerCanDirectCancel =
    mode === 'customer' &&
    !isTerminal &&
    Boolean(
      (df && ['temporary_failure', 'final_failure', 'delayed'].includes(df.status)) ||
        (['Pending', 'Accepted', 'Preparing'].includes(order.orderStatus) && !order.dispatchedAt)
    );

  const merchantAdminCanCancel =
    (mode === 'merchant' || mode === 'admin') && !isTerminal;

  if (!hasVisibleFailure && !canReportIssue) {
    return null;
  }

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await api.reportDeliveryFailure(order._id, {
      code: reportCode,
      reason: reportReason.trim() || undefined,
      note: reportNote.trim() || undefined,
    });
    setBusy(false);

    if (res.success && res.data) {
      setShowReportForm(false);
      setReportReason('');
      setReportNote('');
      setFeedback({ text: res.message || 'Delivery update recorded.' });
      onOrderUpdated?.(res.data);
    } else {
      setFeedback({ error: true, text: res.message || 'Unable to report delivery issue.' });
    }
  };

  const handleRetrySubmit = async (e: React.FormEvent, overrideLimit = false) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await api.retryFailedDelivery(order._id, {
      note: retryNote.trim() || undefined,
      scheduledRetryFor: retrySchedule ? new Date(retrySchedule).toISOString() : undefined,
      overrideLimit,
    });
    setBusy(false);

    if (res.success && res.data) {
      setShowRetryForm(false);
      setRetryNote('');
      setRetrySchedule('');
      setFeedback({ text: res.message || 'Delivery retry scheduled.' });
      onOrderUpdated?.(res.data);
    } else {
      if (res.data) {
        onOrderUpdated?.(res.data);
      }
      setFeedback({ error: true, text: res.message || 'Failed to retry delivery.' });
    }
  };

  const handleCancelDeliverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    const res = await api.cancelDeliveryOrder(order._id, {
      reason: cancelReason.trim() || undefined,
      forceLocalCancel: mode === 'admin' ? forceLocalCancel : false,
    });
    setBusy(false);

    if (res.data) {
      onOrderUpdated?.(res.data);
    }
    if (res.success) {
      setShowCancelForm(false);
      setCancelReason('');
      setFeedback({
        text:
          res.message ||
          (res.providerCancellationStatus === 'pending'
            ? 'Provider cancellation pending confirmation.'
            : 'Delivery cancelled safely.'),
      });
    } else {
      setFeedback({ error: true, text: res.message || 'Could not cancel delivery yet.' });
    }
  };

  const codeOptions = mode === 'delivery' ? DRIVER_FAILURE_CODES : ALL_FAILURE_CODES;
  const isFinal = df?.status === 'final_failure' || df?.status === 'cancelled';
  const isDelayed = df?.status === 'delayed';

  return (
    <div
      className={`rounded-2xl border p-4 space-y-3 text-xs ${
        hasVisibleFailure
          ? isFinal
            ? 'bg-red-50/70 dark:bg-red-950/25 border-red-200 dark:border-red-900/60'
            : isDelayed
              ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/60'
              : df?.status === 'resolved'
                ? 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50'
                : 'bg-orange-50/70 dark:bg-orange-950/25 border-orange-200 dark:border-orange-900/60'
          : 'bg-neutral-50/80 dark:bg-neutral-900/50 border-neutral-200/80 dark:border-neutral-800'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {hasVisibleFailure ? (
            isFinal ? (
              <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            ) : isDelayed ? (
              <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : df?.status === 'resolved' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-orange-600 dark:text-orange-400 shrink-0" />
            )
          ) : (
            <AlertTriangle className="w-4 h-4 text-neutral-500 shrink-0" />
          )}
          <span className="font-bold text-neutral-900 dark:text-white">
            {hasVisibleFailure
              ? getDeliveryFailureStatusLabel(df?.status)
              : 'Delivery Issue & Exception Controls'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasVisibleFailure && (
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getDeliveryFailureBadgeClasses(df?.status)}`}>
              {df?.codeLabel || df?.code || df?.status}
            </span>
          )}
          {df && (df.attemptCount > 0 || df.retryCount > 0) && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/80 dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300">
              Attempts: {df.attemptCount}/{df.maxAttempts} · Retries: {df.retryCount}/{df.maxRetries}
            </span>
          )}
        </div>
      </div>

      {hasVisibleFailure && df && (
        <div className="space-y-1.5 text-neutral-700 dark:text-neutral-300">
          {df.reason && (
            <p>
              <strong className="text-neutral-900 dark:text-white">Reason:</strong> {df.reason}
            </p>
          )}
          {df.note && (
            <p>
              <strong className="text-neutral-900 dark:text-white">Details:</strong> {df.note}
            </p>
          )}
          {df.nextAction && (
            <p className="text-[11px] font-medium text-neutral-800 dark:text-neutral-200">
              <strong className="text-neutral-900 dark:text-white">Next Step:</strong> {df.nextAction}
            </p>
          )}
          {df.scheduledRetryFor && (
            <p className="text-[11px] text-neutral-600 dark:text-neutral-400">
              Scheduled retry target: {new Date(df.scheduledRetryFor).toLocaleString()}
            </p>
          )}
          {df.providerCancellationStatus && df.providerCancellationStatus !== 'not_applicable' && (
            <div className="p-2 rounded-xl bg-white/80 dark:bg-neutral-900/70 border border-neutral-200/80 dark:border-neutral-700 text-[11px] space-y-0.5">
              <p className="font-semibold text-neutral-900 dark:text-white">
                Courier Cancellation Status:{' '}
                <span className="uppercase">{df.providerCancellationStatus}</span>
              </p>
              {df.providerCancellationMessage && (
                <p className="text-neutral-600 dark:text-neutral-400">{df.providerCancellationMessage}</p>
              )}
            </div>
          )}
        </div>
      )}

      {feedback && (
        <div
          className={`p-2.5 rounded-xl text-[11px] font-medium ${
            feedback.error
              ? 'bg-red-100/80 text-red-700 dark:bg-red-950/40 dark:text-red-300'
              : 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {(canReportIssue || canMerchantRetry || canAdminOverrideRetry || customerCanDirectCancel || merchantAdminCanCancel) && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {canReportIssue && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowReportForm(prev => !prev);
                setShowRetryForm(false);
                setShowCancelForm(false);
              }}
              className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-white dark:bg-neutral-900 text-amber-800 dark:text-amber-200 font-semibold hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50"
            >
              {showReportForm ? 'Hide Issue Form' : 'Report Delay / Failure'}
            </button>
          )}

          {(canMerchantRetry || canAdminOverrideRetry) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowRetryForm(prev => !prev);
                setShowReportForm(false);
                setShowCancelForm(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {canAdminOverrideRetry ? 'Admin Override & Retry' : 'Retry / Reschedule Delivery'}
            </button>
          )}

          {(customerCanDirectCancel || merchantAdminCanCancel) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setShowCancelForm(prev => !prev);
                setShowReportForm(false);
                setShowRetryForm(false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-red-300 dark:border-red-800 bg-white dark:bg-neutral-900 text-red-700 dark:text-red-300 font-bold hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50"
            >
              <XCircle className="w-3.5 h-3.5" />
              Cancel Delivery Order
            </button>
          )}
        </div>
      )}

      {showReportForm && canReportIssue && (
        <form
          onSubmit={handleReportSubmit}
          className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 space-y-2.5"
        >
          <div>
            <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
              Failure / Delay Scenario *
            </label>
            <select
              value={reportCode}
              onChange={e => setReportCode(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
            >
              {codeOptions.map(opt => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            value={reportReason}
            onChange={e => setReportReason(e.target.value)}
            maxLength={300}
            placeholder="Reason shown to customer (optional override)"
            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
          />
          <input
            type="text"
            value={reportNote}
            onChange={e => setReportNote(e.target.value)}
            maxLength={400}
            placeholder="Additional details (optional)"
            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowReportForm(false)}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold disabled:opacity-50"
            >
              {busy ? 'Saving...' : 'Submit Update'}
            </button>
          </div>
        </form>
      )}

      {showRetryForm && (canMerchantRetry || canAdminOverrideRetry) && (
        <form
          onSubmit={e => handleRetrySubmit(e, canAdminOverrideRetry)}
          className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-sky-200 dark:border-sky-800 space-y-2.5"
        >
          <p className="text-[11px] text-neutral-600 dark:text-neutral-300">
            Re-checks delivery availability and fetches a fresh courier quote without charging the customer again.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="datetime-local"
              value={retrySchedule}
              onChange={e => setRetrySchedule(e.target.value)}
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
            />
            <input
              type="text"
              value={retryNote}
              onChange={e => setRetryNote(e.target.value)}
              maxLength={300}
              placeholder="Retry note (e.g. Customer confirmed 5 PM slot)"
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRetryForm(false)}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 font-semibold"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold disabled:opacity-50"
            >
              {busy ? 'Retrying...' : 'Confirm Retry / Rebook'}
            </button>
          </div>
        </form>
      )}

      {showCancelForm && (customerCanDirectCancel || merchantAdminCanCancel) && (
        <form
          onSubmit={handleCancelDeliverySubmit}
          className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-800 space-y-2.5"
        >
          <p className="text-[11px] text-neutral-600 dark:text-neutral-300">
            Syncs cancellation with any third-party delivery booking, restores stock cleanly once, and logs a refund request if the order was paid.
          </p>
          <input
            type="text"
            value={cancelReason}
            onChange={e => setCancelReason(e.target.value)}
            maxLength={300}
            placeholder="Reason for delivery cancellation (e.g. Delivery address unreachable)"
            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
          />
          {mode === 'admin' && df?.providerCancellationStatus === 'unavailable' && (
            <label className="flex items-center gap-2 text-[11px] text-red-700 dark:text-red-300 font-medium">
              <input
                type="checkbox"
                checked={forceLocalCancel}
                onChange={e => setForceLocalCancel(e.target.checked)}
              />
              Force local order cancellation if provider endpoint remains unavailable (pre-pickup only)
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCancelForm(false)}
              className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 font-semibold"
            >
              Keep Active
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold disabled:opacity-50"
            >
              {busy ? 'Cancelling...' : 'Confirm Cancel Delivery'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
