import React, { useState } from 'react';
import { api } from '../../services/api.js';
import { Order, ThirdPartyBookingStatus } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Truck,
  ExternalLink,
  RefreshCw,
  XCircle,
  AlertCircle,
  CheckCircle2,
  PackageCheck,
} from 'lucide-react';

interface ThirdPartyDeliverySectionProps {
  order: Order;
  mode: 'customer' | 'merchant';
  busy?: boolean;
  onOrderUpdated?: (updatedOrder: Order, feedbackMessage: string) => void | Promise<void>;
}

const BOOKING_STATUS_META: Record<
  ThirdPartyBookingStatus,
  { label: string; badgeClass: string }
> = {
  not_requested: {
    label: 'Quote Not Requested',
    badgeClass: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  },
  quote_fetched: {
    label: 'Partner Quote Ready',
    badgeClass: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
  },
  booking_pending: {
    label: 'Booking in Progress',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  booked: {
    label: 'Partner Booked',
    badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300',
  },
  pickup_assigned: {
    label: 'Courier Assigned',
    badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300',
  },
  picked_up: {
    label: 'Picked Up by Courier',
    badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300',
  },
  in_transit: {
    label: 'Courier In Transit',
    badgeClass: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300',
  },
  delayed: {
    label: 'Courier Delayed',
    badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  },
  delivered: {
    label: 'Delivered by Partner',
    badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  cancelled: {
    label: 'Booking Cancelled',
    badgeClass: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  },
  failed: {
    label: 'Booking Failed',
    badgeClass: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300',
  },
};

export const ThirdPartyDeliverySection: React.FC<ThirdPartyDeliverySectionProps> = ({
  order,
  mode,
  busy = false,
  onOrderUpdated,
}) => {
  const [actionBusy, setActionBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  if (order.deliveryType !== 'delivery') return null;

  const tp = order.thirdPartyDelivery || null;
  const bookingStatus: ThirdPartyBookingStatus = tp?.status || 'not_requested';
  const hasMeaningfulThirdPartyState =
    order.deliveryFulfillmentMode === 'third_party' ||
    (tp !== null && bookingStatus !== 'not_requested');

  const isTerminal = ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus);
  const isConfirmedPreDispatch = ['Accepted', 'Preparing', 'Ready'].includes(order.orderStatus);
  const isPaymentEligible =
    order.paymentStatus !== 'failed' &&
    order.paymentStatus !== 'refunded' &&
    (order.paymentMethod === 'cod' || order.paymentStatus === 'paid');

  // Customers only see this card when third-party fulfillment was chosen or recorded
  if (mode === 'customer' && !hasMeaningfulThirdPartyState) {
    return null;
  }

  // Merchants only see partner booking controls on active eligible delivery orders without an internal driver,
  // or whenever third-party state/mode already exists on the order.
  if (
    mode === 'merchant' &&
    !hasMeaningfulThirdPartyState &&
    (isTerminal || Boolean(order.deliveryAssignment?.deliveryPersonId))
  ) {
    return null;
  }

  const meta = BOOKING_STATUS_META[bookingStatus] || BOOKING_STATUS_META.not_requested;
  const canFetchOrBook =
    mode === 'merchant' &&
    isConfirmedPreDispatch &&
    isPaymentEligible &&
    !order.deliveryAssignment?.deliveryPersonId &&
    ['not_requested', 'quote_fetched', 'failed', 'cancelled'].includes(bookingStatus);

  const canRefreshStatus =
    mode === 'merchant' &&
    ['booked', 'pickup_assigned', 'picked_up', 'in_transit'].includes(bookingStatus);

  const canCancelPrePickup =
    mode === 'merchant' &&
    ['booked', 'pickup_assigned'].includes(bookingStatus) &&
    order.orderStatus !== 'Out for Delivery' &&
    order.orderStatus !== 'Completed';

  const displayCharge =
    typeof tp?.deliveryCharge === 'number'
      ? tp.deliveryCharge
      : typeof tp?.quotedCharge === 'number'
        ? tp.quotedCharge
        : null;

  const safeTrackingUrl =
    typeof tp?.trackingUrl === 'string' && /^https?:\/\//i.test(tp.trackingUrl.trim())
      ? tp.trackingUrl.trim()
      : null;

  const runAction = async (
    fn: () => Promise<{ success: boolean; data?: any; message?: string }>,
    extractOrder: (data: any) => Order | null,
    defaultSuccess: string
  ) => {
    setActionBusy(true);
    setFeedback(null);
    const res = await fn();
    setActionBusy(false);
    if (res.success && res.data) {
      const updated = extractOrder(res.data);
      const msg = res.message || defaultSuccess;
      setFeedback({ text: msg, error: false });
      setConfirmCancel(false);
      setCancelReason('');
      if (updated) {
        await onOrderUpdated?.(updated, msg);
      }
    } else {
      setFeedback({
        text: res.message || 'Could not complete third-party delivery operation.',
        error: true,
      });
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200 dark:border-sky-800/70 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
            <Truck className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            {tp?.providerLabel || 'Third-Party Delivery Partner'}
          </span>
          {tp?.isMockAdapter && (
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold">
              Mock / Sandbox Adapter
            </span>
          )}
        </div>
        <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${meta.badgeClass}`}>
          {meta.label}
        </span>
      </div>

      {feedback && (
        <div
          className={`p-2.5 rounded-xl flex items-start gap-2 text-[11px] ${
            feedback.error
              ? 'bg-red-50 text-red-700 dark:bg-red-950/30 dark:text-red-300'
              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
          }`}
        >
          {feedback.error ? (
            <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {tp?.lastError && bookingStatus === 'failed' && (
        <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-[11px] text-red-700 dark:text-red-300 flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            <strong>Partner Error:</strong> {tp.lastError}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-neutral-700 dark:text-neutral-300">
        {displayCharge !== null && (
          <p>
            <strong className="text-neutral-900 dark:text-white">Partner Delivery Charge:</strong>{' '}
            {formatCurrency(displayCharge)}
          </p>
        )}
        {tp?.trackingReference && (
          <p>
            <strong className="text-neutral-900 dark:text-white">Tracking Ref:</strong>{' '}
            <span className="font-mono font-semibold text-neutral-900 dark:text-white">
              {tp.trackingReference}
            </span>
          </p>
        )}
        {mode === 'merchant' && tp?.quoteId && (
          <p>
            <strong className="text-neutral-900 dark:text-white">Quote ID:</strong>{' '}
            <span className="font-mono">{tp.quoteId}</span>
          </p>
        )}
        {mode === 'merchant' && tp?.bookingId && (
          <p>
            <strong className="text-neutral-900 dark:text-white">Booking ID:</strong>{' '}
            <span className="font-mono">{tp.bookingId}</span>
          </p>
        )}
        {tp?.bookedAt && (
          <p>
            <strong className="text-neutral-900 dark:text-white">Booked At:</strong>{' '}
            {new Date(tp.bookedAt).toLocaleString()}
          </p>
        )}
        {tp?.deliveredAt && (
          <p className="text-emerald-700 dark:text-emerald-300 font-semibold">
            Delivered at {new Date(tp.deliveredAt).toLocaleString()}
          </p>
        )}
      </div>

      {safeTrackingUrl && (
        <a
          href={safeTrackingUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-sky-200 dark:border-sky-800 text-[11px] font-bold text-sky-700 dark:text-sky-300 hover:underline"
        >
          Track on Partner Portal <ExternalLink className="w-3.5 h-3.5" />
        </a>
      )}

      {mode === 'merchant' && (
        <div className="space-y-2 pt-1">
          {!isConfirmedPreDispatch &&
            !isTerminal &&
            bookingStatus !== 'booked' &&
            bookingStatus !== 'pickup_assigned' &&
            bookingStatus !== 'picked_up' &&
            bookingStatus !== 'in_transit' && (
              <p className="text-[11px] text-neutral-500">
                Confirm the order (Accepted, Preparing, or Ready) before booking a delivery partner.
              </p>
            )}

          {isConfirmedPreDispatch && !isPaymentEligible && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300 font-medium">
              Third-party partner booking requires confirmed payment for prepaid orders.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {canFetchOrBook && (
              <>
                <button
                  type="button"
                  disabled={actionBusy || busy}
                  onClick={() =>
                    void runAction(
                      () => api.fetchOrderThirdPartyQuote(order._id),
                      d => d?.order || null,
                      'Partner quote updated.'
                    )
                  }
                  className="px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-sky-200 dark:border-sky-700 text-sky-700 dark:text-sky-300 font-bold text-[11px] hover:bg-sky-50 dark:hover:bg-neutral-800 disabled:opacity-50"
                >
                  {actionBusy ? 'Checking...' : bookingStatus === 'quote_fetched' ? 'Refresh Quote' : 'Fetch Partner Quote'}
                </button>
                <button
                  type="button"
                  disabled={actionBusy || busy}
                  onClick={() =>
                    void runAction(
                      () => api.bookOrderThirdPartyDelivery(order._id),
                      d => (d?._id ? d : null),
                      'Delivery partner booked.'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] disabled:opacity-50"
                >
                  <PackageCheck className="w-3.5 h-3.5" />
                  {bookingStatus === 'failed' ? 'Retry Partner Booking' : 'Book Delivery Partner'}
                </button>
              </>
            )}

            {canRefreshStatus && (
              <button
                type="button"
                disabled={actionBusy || busy}
                onClick={() =>
                  void runAction(
                    () => api.refreshOrderThirdPartyStatus(order._id),
                    d => (d?._id ? d : null),
                    'Partner tracking status refreshed.'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 font-bold text-[11px] hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${actionBusy ? 'animate-spin' : ''}`} />
                Refresh Partner Status
              </button>
            )}

            {canCancelPrePickup && !confirmCancel && (
              <button
                type="button"
                disabled={actionBusy || busy}
                onClick={() => setConfirmCancel(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 font-bold text-[11px] hover:bg-red-100 disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" />
                Cancel Booking
              </button>
            )}
          </div>

          {canCancelPrePickup && confirmCancel && (
            <div className="p-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-800/70 space-y-2">
              <p className="text-[11px] font-semibold text-neutral-800 dark:text-neutral-200">
                Cancel the pre-pickup third-party partner booking?
              </p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={cancelReason}
                  onChange={e => setCancelReason(e.target.value)}
                  placeholder="Optional cancellation reason"
                  maxLength={250}
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-[11px]"
                />
                <button
                  type="button"
                  disabled={actionBusy || busy}
                  onClick={() =>
                    void runAction(
                      () => api.cancelOrderThirdPartyBooking(order._id, cancelReason.trim() || undefined),
                      d => (d?._id ? d : null),
                      'Third-party booking cancelled.'
                    )
                  }
                  className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold disabled:opacity-50"
                >
                  {actionBusy ? 'Cancelling...' : 'Confirm Cancel'}
                </button>
                <button
                  type="button"
                  disabled={actionBusy || busy}
                  onClick={() => setConfirmCancel(false)}
                  className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold"
                >
                  Keep
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {Array.isArray(tp?.events) && tp.events.length > 0 && (
        <div className="pt-2 border-t border-sky-200/70 dark:border-sky-800/50 space-y-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-500 block">
            Partner Delivery Updates
          </span>
          <div className="space-y-1">
            {tp.events.map((ev, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-600 dark:text-neutral-300"
              >
                <span>
                  <strong className="text-neutral-900 dark:text-white">{ev.providerStatus}</strong>
                  {ev.note ? ` — ${ev.note}` : ''}
                </span>
                <span className="text-[10px] text-neutral-400">
                  {ev.source === 'provider_webhook'
                    ? 'Webhook'
                    : ev.source === 'provider_poll'
                      ? 'Synced'
                      : ev.source === 'merchant'
                        ? 'Merchant'
                        : 'System'}{' '}
                  · {new Date(ev.timestamp).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
