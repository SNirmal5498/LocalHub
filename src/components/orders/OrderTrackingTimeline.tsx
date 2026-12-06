import React from 'react';
import { Order, TrackingTimelineStage } from '../../types/index.js';
import { formatOrderTimelineStepLabel } from '../../utils/orderDisplay.js';
import { Check, Clock, XCircle, ShieldCheck } from 'lucide-react';

interface OrderTrackingTimelineProps {
  order: Order;
  stages?: TrackingTimelineStage[] | null;
}

const PICKUP_SEQUENCE = ['Pending', 'Accepted', 'Preparing', 'Ready', 'Completed'] as const;
const DELIVERY_SEQUENCE = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
  'Completed',
] as const;

function resolveFallbackStages(order: Order): TrackingTimelineStage[] {
  const isDelivery = order.deliveryType === 'delivery';
  const seq = isDelivery ? DELIVERY_SEQUENCE : PICKUP_SEQUENCE;
  const history = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  const currentStatus = order.orderStatus;
  const isCancelled = currentStatus === 'Cancelled';
  const isRejected = currentStatus === 'Rejected';
  const isHalted = isCancelled || isRejected;
  const currentIdx = seq.indexOf(currentStatus as never);

  const stages: TrackingTimelineStage[] = seq.map((step, idx) => {
    const matched =
      history.find(h => h.newStatus === step && h.previousStatus !== step) ||
      history.find(h => h.newStatus === step) ||
      null;

    const fallbackTs =
      step === 'Pending'
        ? order.createdAt
        : step === 'Ready' && !isDelivery
          ? order.readyForPickupAt || null
          : step === 'Out for Delivery'
            ? order.outForDeliveryAt || order.dispatchedAt || null
            : step === 'Completed'
              ? isDelivery
                ? order.deliveredAt || order.deliveryHandover?.completedAt || null
                : order.pickedUpAt || order.pickupHandover?.completedAt || null
              : null;

    const ts = matched?.timestamp || fallbackTs || null;

    let state: TrackingTimelineStage['state'] = 'pending';
    if (isHalted) {
      state = step === 'Pending' || matched || ts ? 'completed' : 'skipped';
    } else if (currentStatus === 'Completed') {
      state = idx === 0 || matched || ts || idx <= currentIdx ? 'completed' : 'skipped';
    } else if (idx < currentIdx) {
      state = 'completed';
    } else if (idx === currentIdx) {
      state = 'current';
    }

    const reached = state === 'completed' || state === 'current';
    return {
      key: step,
      backendStatus: step,
      label: formatOrderTimelineStepLabel(step, order.deliveryType),
      state,
      timestamp: reached ? ts : null,
      actorRole: reached ? matched?.actorRole || null : null,
      source: reached ? matched?.source || null : null,
      note: reached ? matched?.reason || '' : '',
      ...(step === 'Completed' && !isDelivery && reached
        ? { otpVerified: Boolean(order.pickupHandover?.otpVerified || order.pickupOtp?.verifiedAt) }
        : {}),
    };
  });

  if (isHalted) {
    const haltMatch = [...history]
      .reverse()
      .find(h => h.newStatus === currentStatus);
    stages.push({
      key: currentStatus,
      backendStatus: currentStatus,
      label: currentStatus,
      state: isCancelled ? 'cancelled' : 'rejected',
      timestamp: haltMatch?.timestamp || order.updatedAt || null,
      actorRole: haltMatch?.actorRole || null,
      source: haltMatch?.source || null,
      note: haltMatch?.reason || order.cancellationRequest?.reason || '',
    });
  }

  return stages;
}

export const OrderTrackingTimeline: React.FC<OrderTrackingTimelineProps> = ({
  order,
  stages,
}) => {
  const items = Array.isArray(stages) && stages.length > 0 ? stages : resolveFallbackStages(order);
  const completedCount = items.filter(
    s => s.state === 'completed' || s.state === 'current'
  ).length;
  const isHalted = order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected';
  const progressPct = isHalted
    ? Math.max(10, Math.round((completedCount / Math.max(1, items.length)) * 100))
    : Math.max(10, Math.round((completedCount / Math.max(1, items.length)) * 100));

  return (
    <div className="space-y-5">
      {/* Linear progress summary */}
      <div className="space-y-1.5">
        <div className="h-2.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
          <div
            style={{ width: `${progressPct}%` }}
            className={`h-full transition-all duration-500 ${
              isHalted
                ? 'bg-red-500'
                : order.orderStatus === 'Completed'
                  ? 'bg-emerald-500'
                  : 'bg-amber-500'
            }`}
          />
        </div>
        <div className="flex items-center justify-between text-[11px] font-semibold text-neutral-500">
          <span>
            {order.deliveryType === 'pickup' ? 'Pickup Fulfilment Stages' : 'Delivery Fulfilment Stages'}
          </span>
          <span>
            {isHalted
              ? order.orderStatus
              : order.orderStatus === 'Completed'
                ? 'All Stages Completed'
                : `${completedCount} of ${items.length} stages reached`}
          </span>
        </div>
      </div>

      {/* Chronological step list with verified timestamps */}
      <ol className="space-y-0">
        {items.map((stage, idx) => {
          const isLast = idx === items.length - 1;
          const isCompleted = stage.state === 'completed';
          const isCurrent = stage.state === 'current';
          const isError = stage.state === 'cancelled' || stage.state === 'rejected';
          const isSkipped = stage.state === 'skipped';

          return (
            <li key={stage.key} className="relative flex gap-3.5 pb-5 last:pb-0">
              {!isLast && (
                <div
                  className={`absolute left-[13px] top-7 bottom-0 w-0.5 ${
                    isCompleted
                      ? 'bg-emerald-400 dark:bg-emerald-700'
                      : 'bg-neutral-200 dark:bg-neutral-800'
                  }`}
                />
              )}

              <div className="relative z-10 shrink-0 mt-0.5">
                {isError ? (
                  <div className="w-7 h-7 rounded-full bg-red-100 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-red-600 dark:text-red-400 flex items-center justify-center">
                    <XCircle className="w-4 h-4" />
                  </div>
                ) : isCompleted ? (
                  <div className="w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center shadow-xs">
                    <Check className="w-4 h-4" />
                  </div>
                ) : isCurrent ? (
                  <div className="w-7 h-7 rounded-full bg-amber-500 text-neutral-950 ring-4 ring-amber-500/20 flex items-center justify-center">
                    <Clock className="w-4 h-4" />
                  </div>
                ) : (
                  <div className="w-7 h-7 rounded-full border-2 border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 flex items-center justify-center">
                    <span className="w-2 h-2 rounded-full bg-neutral-300 dark:bg-neutral-700" />
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0 pt-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-xs font-bold ${
                        isError
                          ? 'text-red-700 dark:text-red-300'
                          : isCurrent
                            ? 'text-amber-600 dark:text-amber-400'
                            : isCompleted
                              ? 'text-neutral-900 dark:text-white'
                              : isSkipped
                                ? 'text-neutral-400 line-through'
                                : 'text-neutral-400 dark:text-neutral-500'
                      }`}
                    >
                      {stage.label}
                    </span>

                    {isCurrent && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-[10px] font-bold">
                        Current Stage
                      </span>
                    )}

                    {stage.otpVerified && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 text-[10px] font-bold">
                        <ShieldCheck className="w-3 h-3" /> Pickup OTP Verified
                      </span>
                    )}

                    {stage.source === 'delivery_provider' && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300 text-[10px] font-bold">
                        Verified Partner Update
                      </span>
                    )}

                    {stage.state === 'pending' && (
                      <span className="text-[10px] font-semibold text-neutral-400">
                        Pending
                      </span>
                    )}
                    {isSkipped && (
                      <span className="text-[10px] font-semibold text-neutral-400">
                        Not Reached
                      </span>
                    )}
                  </div>

                  {stage.timestamp && (
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                      {new Date(stage.timestamp).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                  )}
                </div>

                {stage.note && (stage.state !== 'pending' && stage.state !== 'skipped') && (
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5 leading-relaxed">
                    {stage.note}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
