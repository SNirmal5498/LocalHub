import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Order, OrderTrackingPayload, OnlinePaymentSession } from '../types/index.js';
import { WriteReviewModal } from '../components/storefront/WriteReviewModal.js';
import { OnlinePaymentModal } from '../components/payments/OnlinePaymentModal.js';
import { OrderTrackingTimeline } from '../components/orders/OrderTrackingTimeline.js';
import { createTrackingPoller, TrackingPollState } from '../utils/trackingPoller.js';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Store,
  MapPin,
  Phone,
  AlertTriangle,
  Star,
  XCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  MessageSquare,
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';
import {
  canRetryOnlinePaymentOrder,
  formatPaymentGatewayStatusLabel,
  formatPaymentMethodLabel,
  getCustomerOrderStatusLabel,
  getLatestRejectionReason,
  getPaymentGatewayStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
  isOnlinePaymentAwaitingCaptureOrVerification,
} from '../utils/orderDisplay.js';
import {
  formatPickupLocationAddress,
  formatWeeklyOpeningHours,
  getTodayOpeningHoursLabel,
  getVerifiedDeliveryInstructions,
  getVerifiedPickupInstructions,
} from '../utils/pickupDisplay.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import {
  ReorderStoreConflictModal,
  ReorderSummaryBanner,
  useOrderReorder,
} from '../components/orders/ReorderControls.js';
import {
  CANCELLATION_REASON_OPTIONS,
  REFUND_REASON_OPTIONS,
  getCancellationStatusBadgeClasses,
  getRefundStatusBadgeClasses,
} from '../components/orders/CancellationRefundReviewPanel.js';
import { DeliveryFailurePanel } from '../components/orders/DeliveryFailurePanel.js';
import { ThirdPartyDeliverySection } from '../components/orders/ThirdPartyDeliverySection.js';
import { OrderDocumentsPanel } from '../components/orders/OrderDocumentsPanel.js';
import { OrderDisputesPanel } from '../components/orders/OrderDisputesPanel.js';
import { OrderConversationPanel } from '../components/messaging/OrderConversationPanel.js';

export const CustomerOrderDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const openChatRequested = searchParams.get('openChat') === '1';
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const messagesPanelRef = useRef<HTMLDivElement | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [onlinePaymentModal, setOnlinePaymentModal] = useState<{
    session: OnlinePaymentSession | null;
    error?: string | null;
  } | null>(null);
  const [startingOnlinePayment, setStartingOnlinePayment] = useState(false);
  const [reconcilingPayment, setReconcilingPayment] = useState(false);
  const [paymentActionMsg, setPaymentActionMsg] = useState<{ text: string; tone: 'success' | 'info' | 'error' } | null>(null);

  const handleLaunchOnlinePayment = async () => {
    if (!order) return;
    setStartingOnlinePayment(true);
    setPaymentActionMsg(null);
    const shouldRetry = Boolean(
      order.paymentGateway && ['failed', 'cancelled', 'expired'].includes(order.paymentGateway.status)
    );
    const res = await api.createPaymentSession(order._id, { retry: shouldRetry });
    setStartingOnlinePayment(false);
    setOnlinePaymentModal({
      session: res.success && res.data ? (res.data as OnlinePaymentSession) : null,
      error: res.success ? null : (res.message || 'Unable to start online payment session.'),
    });
  };

  const handleReconcileOnlinePayment = async () => {
    if (!order || reconcilingPayment) return;
    setReconcilingPayment(true);
    setPaymentActionMsg(null);
    const res = await api.reconcileOrderPayment(order._id);
    setReconcilingPayment(false);
    if (res.success && res.data) {
      const updated = res.data as Order;
      setOrder(updated);
      setPaymentActionMsg({
        text: res.message || 'Payment status synchronized with gateway.',
        tone: updated.paymentStatus === 'paid' ? 'success' : updated.paymentStatus === 'failed' ? 'error' : 'info',
      });
    } else {
      setPaymentActionMsg({
        text: res.message || 'Unable to verify payment status with provider right now.',
        tone: 'error',
      });
    }
  };
  const [loading, setLoading] = useState(true);
  const [isWriteReviewOpen, setIsWriteReviewOpen] = useState(false);
  const [reviewTargetProduct, setReviewTargetProduct] = useState<{
    productId: string;
    productName: string;
    variantLabel?: string;
  } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [requestFeedback, setRequestFeedback] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState<string>(CANCELLATION_REASON_OPTIONS[0]);
  const [cancelExplanation, setCancelExplanation] = useState('');

  const [showRefundModal, setShowRefundModal] = useState(false);
  const [refundReason, setRefundReason] = useState<string>(REFUND_REASON_OPTIONS[0]);
  const [refundExplanation, setRefundExplanation] = useState('');
  const [refundAmountInput, setRefundAmountInput] = useState('');
  const [requestingRefund, setRequestingRefund] = useState(false);
  const [refundModalError, setRefundModalError] = useState<string | null>(null);

  const [reviewSubmittedSuccess, setReviewSubmittedSuccess] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [accessError, setAccessError] = useState<{ status?: number; message: string } | null>(null);
  const [tracking, setTracking] = useState<OrderTrackingPayload | null>(null);
  const [pollingStatus, setPollingStatus] = useState<TrackingPollState>('idle');
  const [trackingConnectionNote, setTrackingConnectionNote] = useState<string | null>(null);
  const trackingEtagRef = useRef<string | null>(null);
  const pollerRef = useRef<ReturnType<typeof createTrackingPoller> | null>(null);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [otpActionFeedback, setOtpActionFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [otpClockMs, setOtpClockMs] = useState<number>(() => Date.now());
  const {
    reorderingOrderId,
    reorderConflict,
    reorderFeedback,
    executeReorder,
    dismissConflict,
    clearReorderFeedback,
  } = useOrderReorder();

  const loadOrder = useCallback(async (silent = false) => {
    if (!id) return;
    if (silent) {
      setRefreshing(true);
      if (pollerRef.current) {
        await pollerRef.current.pollOnce();
        setRefreshing(false);
        return;
      }
    }
    try {
      trackingEtagRef.current = null;
      const [res, trackRes] = await Promise.all([
        api.getOrderById(id),
        api.getOrderTracking(id),
      ]);
      if (res.success && res.data) {
        setOrder(res.data);
        setAccessError(null);
      } else {
        setOrder(null);
        setAccessError({ status: res.status, message: res.message || 'Order not found.' });
      }
      if (trackRes.success && trackRes.data) {
        const trackData = trackRes.data as OrderTrackingPayload;
        setTracking(trackData);
        if (trackRes.etag) trackingEtagRef.current = trackRes.etag;
        setTrackingConnectionNote(null);
        setPollingStatus(trackData.isTerminal ? 'stopped_terminal' : 'active');
      }
    } catch (err: any) {
      if (!silent) {
        setAccessError({ message: err?.message || 'Unable to load order details.' });
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => {
    setTracking(null);
    trackingEtagRef.current = null;
    void loadOrder(false);
  }, [id, loadOrder]);

  // Authenticated tracking polling via shared createTrackingPoller; stops once order is terminal
  useEffect(() => {
    if (!id || !order) return;
    const isTerminal =
      tracking?.isTerminal ||
      ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus);
    if (isTerminal) {
      setPollingStatus('stopped_terminal');
      return;
    }

    const poller = createTrackingPoller({
      baseIntervalMs: 10000,
      maxBackoffMs: 30000,
      fetcher: (etag) => api.getOrderTracking(id, etag),
      onUpdate: async (trackData, meta) => {
        setTracking(trackData);
        if (meta.etag) trackingEtagRef.current = meta.etag;
        const orderRes = await api.getOrderById(id);
        if (orderRes.success && orderRes.data) {
          setOrder(orderRes.data);
          setAccessError(null);
        }
      },
      onStateChange: (state, note) => {
        setPollingStatus(state);
        setTrackingConnectionNote(note);
      },
      onFatalAccessError: (status, message) => {
        setAccessError({ status, message });
      },
    });
    pollerRef.current = poller;
    poller.start(trackingEtagRef.current);

    if (typeof window !== 'undefined') {
      window.addEventListener('online', poller.handleReconnect);
      window.addEventListener('offline', poller.handleOffline);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', poller.handleReconnect);
    }

    return () => {
      poller.stop('idle');
      if (pollerRef.current === poller) pollerRef.current = null;
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', poller.handleReconnect);
        window.removeEventListener('offline', poller.handleOffline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', poller.handleReconnect);
      }
    };
  }, [id, order?.orderStatus, tracking?.isTerminal]);

  useEffect(() => {
    if (order?.deliveryType !== 'pickup' || order?.orderStatus !== 'Ready' || !order?.pickupOtp) {
      return;
    }
    setOtpClockMs(Date.now());
    const tick = setInterval(() => setOtpClockMs(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [order?._id, order?.deliveryType, order?.orderStatus, order?.pickupOtp?.expiresAt]);

  const handleResendPickupOtp = async () => {
    if (!order || resendingOtp) return;
    setResendingOtp(true);
    setOtpActionFeedback(null);
    const res = await api.resendPickupOtp(order._id);
    setResendingOtp(false);

    if (res.success && res.data) {
      setOrder(res.data);
      setOtpActionFeedback({
        text: res.message || 'New Pickup OTP generated.',
        error: false,
      });
    } else {
      setOtpActionFeedback({
        text: res.message || 'Unable to resend Pickup OTP right now.',
        error: true,
      });
    }
  };

  const handleSubmitCancellationRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;

    setCancelError(null);
    setRequestFeedback(null);
    setCancelling(true);

    const res = await api.requestOrderCancellation(order._id, {
      reason: cancelReason,
      ...(cancelExplanation.trim() ? { explanation: cancelExplanation.trim() } : {}),
    });
    setCancelling(false);

    if (res.success && res.data) {
      setOrder(res.data);
      setShowCancelModal(false);
      setCancelExplanation('');
      setRequestFeedback('Cancellation request submitted for merchant/admin review.');
    } else {
      setCancelError(res.message || 'Could not submit cancellation request.');
    }
  };

  const computeCustomerAvailableRefund = (targetOrder: any) => {
    if (!targetOrder) return 0;
    const captured = Number(targetOrder.capturedAmount || targetOrder.totalAmount || 0);
    const refundedSoFar = Number(targetOrder.refundedAmount || 0);
    const list =
      Array.isArray(targetOrder.refunds) && targetOrder.refunds.length > 0
        ? targetOrder.refunds
        : targetOrder.refundRequest
          ? [targetOrder.refundRequest]
          : [];
    const activeReserved = list
      .filter((r: any) =>
        ['Requested', 'Under Review', 'Approved', 'Processing', 'Pending'].includes(r.status)
      )
      .reduce((sum: number, r: any) => sum + Number(r.approvedAmount ?? r.requestedAmount ?? 0), 0);
    return Math.max(0, Math.round((captured - refundedSoFar - activeReserved) * 100) / 100);
  };

  const openRefundModal = () => {
    if (!order) return;
    const rem = computeCustomerAvailableRefund(order);
    setRefundAmountInput(rem > 0 ? rem.toFixed(2) : '');
    setRefundReason(
      order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected'
        ? 'Order cancelled after payment'
        : order.deliveryFailure?.status &&
            ['final_failure', 'cancelled'].includes(order.deliveryFailure.status)
          ? 'Fulfilment or delivery failed'
          : REFUND_REASON_OPTIONS[2]
    );
    setRefundExplanation('');
    setRefundModalError(null);
    setShowRefundModal(true);
  };

  const handleSubmitRefundRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;

    const rem = computeCustomerAvailableRefund(order);
    const parsedAmount = Number(refundAmountInput);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setRefundModalError('Enter a valid positive refund amount.');
      return;
    }
    if (Math.round(parsedAmount * 100) > Math.round(rem * 100)) {
      setRefundModalError(
        `Requested amount cannot exceed your available refundable paid balance (${formatCurrency(rem)}).`
      );
      return;
    }

    setRefundModalError(null);
    setRequestFeedback(null);
    setRequestingRefund(true);

    const res = await api.requestOrderRefund(order._id, {
      reason: refundReason,
      ...(refundExplanation.trim() ? { explanation: refundExplanation.trim() } : {}),
      requestedAmount: Number(parsedAmount.toFixed(2)),
    });
    setRequestingRefund(false);

    if (res.success && res.data) {
      setOrder(res.data);
      setShowRefundModal(false);
      setRefundExplanation('');
      setRequestFeedback('Refund request submitted and queued for review.');
    } else {
      setRefundModalError(res.message || 'Could not submit refund request.');
    }
  };

  if (loading) {
    return (
      <div className="py-24 text-center">
        <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-neutral-500">Loading order tracker...</p>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="py-20 px-4 text-center space-y-4">
        <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
          {accessError?.status === 403 ? 'Unauthorized to view this order' : 'Order not found'}
        </h2>
        {accessError?.message && (
          <p className="text-xs text-neutral-500">{accessError.message}</p>
        )}
        <Link to="/customer/orders" className="text-xs font-semibold text-amber-500 underline">
          Back to orders
        </Link>
      </div>
    );
  }

  const lastUpdatedTs =
    tracking?.lastStatusUpdateAt ||
    order.lastStatusUpdateAt ||
    order.updatedAt ||
    order.createdAt;
  const isTerminalOrder =
    tracking?.isTerminal ||
    ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      {/* Top Breadcrumb */}
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/customer/orders"
          className="text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to My Orders
        </Link>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={Boolean(reorderingOrderId)}
            onClick={() => void executeReorder(order, false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black text-xs font-bold transition-colors disabled:opacity-50"
          >
            <RotateCcw className={`w-3.5 h-3.5 ${reorderingOrderId === order._id ? 'animate-spin' : ''}`} />
            {reorderingOrderId === order._id ? 'Reordering...' : 'Reorder'}
          </button>
          <button
            type="button"
            onClick={() => loadOrder(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
          <span className="font-mono text-xs font-bold text-neutral-400">
            ORDER #{order.orderNumber}
          </span>
        </div>
      </div>

      <ReorderSummaryBanner
        summary={null}
        feedback={reorderFeedback}
        onDismiss={clearReorderFeedback}
      />

      {cancelError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{cancelError}</span>
        </div>
      )}

      {requestFeedback && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{requestFeedback}</span>
        </div>
      )}

      {/* Main Status Timeline Card */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-8 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-100 dark:border-neutral-800 pb-6">
          <div>
            <span className="text-xs font-semibold text-neutral-500">Live Order Status</span>
            <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
              <h2 className="text-2xl font-black text-neutral-900 dark:text-white">
                {getCustomerOrderStatusLabel(order.orderStatus, order.deliveryType)}
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${getPaymentStatusBadgeClasses(
                  order.paymentStatus
                )}`}
              >
                {formatPaymentMethodLabel(order.paymentMethod)} · {order.paymentStatus}
              </span>
              {order.paymentMethod === 'online' &&
                order.paymentGateway?.status &&
                order.paymentGateway.status !== 'successful' && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${getPaymentGatewayStatusBadgeClasses(
                      order.paymentGateway.status
                    )}`}
                  >
                    Gateway: {formatPaymentGatewayStatusLabel(order.paymentGateway.status)}
                  </span>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-neutral-500 mt-1">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-neutral-400" />
                Placed{' '}
                {new Date(order.createdAt).toLocaleString('en-IN', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </span>
              {lastUpdatedTs && (
                <span className="inline-flex items-center gap-1.5">
                  · Last updated{' '}
                  <strong className="text-neutral-700 dark:text-neutral-300">
                    {new Date(lastUpdatedTs).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </strong>
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  isTerminalOrder
                    ? 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                    : pollingStatus === 'reconnecting' || pollingStatus === 'offline'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                }`}
              >
                {isTerminalOrder
                  ? 'Final status · live polling stopped'
                  : pollingStatus === 'offline'
                    ? 'Offline · paused'
                    : pollingStatus === 'reconnecting'
                      ? 'Reconnecting...'
                      : 'Live tracking active'}
              </span>
            </div>
          </div>

          {/* Action buttons based on eligibility & existing requests */}
          <div className="flex flex-wrap items-center gap-2">
            {['Pending', 'Accepted', 'Preparing'].includes(order.orderStatus) &&
              !order.cancellationRequest?.status && (
                <button
                  onClick={() => {
                    setCancelError(null);
                    setShowCancelModal(true);
                  }}
                  disabled={cancelling}
                  className="px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-50"
                >
                  {cancelling ? 'Submitting...' : 'Cancel Order'}
                </button>
              )}

            {canRetryOnlinePaymentOrder(order) && (
              <button
                type="button"
                disabled={startingOnlinePayment}
                onClick={() => void handleLaunchOnlinePayment()}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black text-xs font-bold transition-colors disabled:opacity-50"
              >
                {startingOnlinePayment
                  ? 'Starting Payment...'
                  : order.paymentGateway && ['failed', 'cancelled', 'expired'].includes(order.paymentGateway.status)
                    ? 'Retry Online Payment'
                    : 'Complete Online Payment'}
              </button>
            )}

            {order.paymentMethod === 'online' &&
              (order.paymentStatus === 'pending' ||
                (order.paymentGateway?.reconciliationState &&
                  order.paymentGateway.reconciliationState !== 'none')) && (
                <button
                  type="button"
                  disabled={reconcilingPayment}
                  onClick={() => void handleReconcileOnlinePayment()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-200 text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${reconcilingPayment ? 'animate-spin' : ''}`} />
                  {reconcilingPayment ? 'Checking Status...' : 'Refresh Payment Status'}
                </button>
              )}

            {order.paymentStatus === 'paid' &&
              (['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus) ||
                ['final_failure', 'cancelled'].includes(order.deliveryFailure?.status || '') ||
                order.paymentGateway?.reconciliationState === 'paid_after_cancellation') &&
              (order.paymentMethod !== 'online' ||
                !order.paymentGateway?.status ||
                order.paymentGateway.status === 'successful') &&
              computeCustomerAvailableRefund(order) > 0 && (
                <button
                  type="button"
                  onClick={openRefundModal}
                  className="px-4 py-2 rounded-xl border border-sky-200 dark:border-sky-900 text-sky-700 dark:text-sky-300 text-xs font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/40 transition-colors"
                >
                  Request Refund
                </button>
              )}

            {order.orderStatus === 'Completed' && (
              <button
                onClick={() => {
                  setReviewTargetProduct(null);
                  setIsWriteReviewOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black text-xs font-bold shadow-xs transition-colors flex items-center gap-1.5"
              >
                <Star className="w-3.5 h-3.5 fill-black" /> Review Store
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                messagesPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-xs font-bold transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Message Merchant
              {chatUnreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-black text-[10px] font-black">
                  {chatUnreadCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {trackingConnectionNote && !isTerminalOrder && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              {trackingConnectionNote}
            </span>
            <button
              type="button"
              onClick={() => void loadOrder(true)}
              className="px-2.5 py-1 rounded-lg bg-amber-500 text-black font-bold text-[11px]"
            >
              Retry Now
            </button>
          </div>
        )}

        {/* Timeline Visualization */}
        <OrderTrackingTimeline order={order} stages={tracking?.timeline} />

        {order.orderStatus !== 'Cancelled' && order.orderStatus !== 'Rejected' ? (
          <div className="space-y-4">

            {order.deliveryType === 'pickup' && order.orderStatus === 'Ready' && (
              <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs space-y-1.5 text-sky-900 dark:text-sky-100">
                <p className="font-bold flex items-center gap-1.5 text-sky-800 dark:text-sky-200">
                  <Store className="w-4 h-4 shrink-0" />
                  Your order #{order.orderNumber} is Ready for Pickup!
                </p>
                {order.readyForPickupAt && (
                  <p className="text-[11px] text-sky-700 dark:text-sky-300">
                    Marked ready on {new Date(order.readyForPickupAt).toLocaleString()}
                  </p>
                )}
                {formatPickupLocationAddress(order.pickupSnapshot) && (
                  <p>
                    <strong>Pickup Location:</strong>{' '}
                    {formatPickupLocationAddress(order.pickupSnapshot)}
                  </p>
                )}
                {getVerifiedPickupInstructions(order.pickupSnapshot) && (
                  <p>
                    <strong>Instructions:</strong>{' '}
                    {getVerifiedPickupInstructions(order.pickupSnapshot)}
                  </p>
                )}

                {order.pickupOtp && (() => {
                  const otpInfo = order.pickupOtp;
                  const expiresMs = otpInfo.expiresAt ? new Date(otpInfo.expiresAt).getTime() : 0;
                  const lockedMs = otpInfo.lockedUntil ? new Date(otpInfo.lockedUntil).getTime() : 0;
                  const nextResendMs = otpInfo.nextResendAvailableAt
                    ? new Date(otpInfo.nextResendAvailableAt).getTime()
                    : 0;
                  const secsLeft = Math.max(0, Math.ceil((expiresMs - otpClockMs) / 1000));
                  const lockSecsLeft = Math.max(0, Math.ceil((lockedMs - otpClockMs) / 1000));
                  const cooldownSecsLeft = Math.max(0, Math.ceil((nextResendMs - otpClockMs) / 1000));
                  const isLocked = lockSecsLeft > 0 || otpInfo.status === 'locked';
                  const isExpired = !isLocked && otpInfo.status !== 'verified' && (otpInfo.status === 'expired' || (expiresMs > 0 && secsLeft === 0));
                  const resendCount = Number(otpInfo.resendCount || 0);
                  const maxResends = Number(otpInfo.maxResends ?? 3);
                  const resendDisabled =
                    resendingOtp ||
                    isLocked ||
                    otpInfo.status === 'verified' ||
                    resendCount >= maxResends ||
                    cooldownSecsLeft > 0;
                  const formatMinsSecs = (secs: number) => {
                    const m = Math.floor(secs / 60);
                    const s = secs % 60;
                    return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
                  };

                  return (
                    <div className="mt-3 pt-3 border-t border-sky-200/80 dark:border-sky-800/80 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold flex items-center gap-1.5 text-sky-900 dark:text-sky-100">
                          <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-sky-300" />
                          Pickup OTP Verification Status
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            isLocked
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                              : isExpired
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                          }`}
                        >
                          {isLocked ? 'Temporarily Locked' : isExpired ? 'OTP Expired' : 'OTP Active'}
                        </span>
                      </div>

                      {otpInfo.delivery?.status === 'sent' ? (
                        <p className="text-[11px] text-sky-800 dark:text-sky-200">
                          A 6-digit Pickup OTP was sent to{' '}
                          <strong>{otpInfo.delivery.destinationHint || 'your registered email'}</strong>.
                          Share this code only with store staff when picking up your order.
                        </p>
                      ) : (
                        <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50/90 dark:bg-amber-950/30 p-2 rounded-lg border border-amber-200/80 dark:border-amber-800/60">
                          A secure 6-digit Pickup OTP is required for handover verification, but external
                          email/SMS OTP delivery is not configured on this server (
                          {otpInfo.delivery?.error || 'no delivery provider configured'}). Plaintext OTPs
                          are never stored or exposed in order details.
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-sky-800 dark:text-sky-200">
                        <div>
                          {isLocked ? (
                            <span className="text-red-700 dark:text-red-300 font-semibold">
                              Locked due to failed verification attempts. Try again in {formatMinsSecs(lockSecsLeft)}.
                            </span>
                          ) : isExpired ? (
                            <span className="text-amber-800 dark:text-amber-200 font-semibold">
                              Previous OTP expired on {otpInfo.expiresAt ? new Date(otpInfo.expiresAt).toLocaleTimeString() : 'N/A'}. Request a new OTP below.
                            </span>
                          ) : (
                            <span>
                              Valid for <strong>{formatMinsSecs(secsLeft)}</strong> (expires{' '}
                              {otpInfo.expiresAt ? new Date(otpInfo.expiresAt).toLocaleTimeString() : 'soon'})
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={handleResendPickupOtp}
                          disabled={resendDisabled}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 text-white font-bold text-[11px] disabled:opacity-50 transition-colors"
                        >
                          <RefreshCw className={`w-3 h-3 ${resendingOtp ? 'animate-spin' : ''}`} />
                          {resendingOtp
                            ? 'Sending...'
                            : cooldownSecsLeft > 0
                              ? `Resend in ${cooldownSecsLeft}s`
                              : resendCount >= maxResends
                                ? `Resend Limit Reached (${resendCount}/${maxResends})`
                                : `Resend OTP (${maxResends - resendCount} left)`}
                        </button>
                      </div>

                      {otpActionFeedback && (
                        <p
                          className={`text-[11px] font-semibold ${
                            otpActionFeedback.error
                              ? 'text-red-700 dark:text-red-300'
                              : 'text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {otpActionFeedback.text}
                        </p>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {order.deliveryType === 'pickup' && order.orderStatus === 'Completed' && (
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1 text-emerald-900 dark:text-emerald-100">
                <p className="font-bold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Order Picked Up &amp; Completed
                </p>
                {(order.pickedUpAt || order.pickupHandover?.completedAt) && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    Handed over on{' '}
                    {new Date(
                      order.pickedUpAt || order.pickupHandover!.completedAt
                    ).toLocaleString()}
                  </p>
                )}
              </div>
            )}

            {order.deliveryType === 'delivery' && order.orderStatus === 'Ready' && (
              <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-xs space-y-1 text-sky-900 dark:text-sky-100">
                <p className="font-bold flex items-center gap-1.5 text-sky-800 dark:text-sky-200">
                  <Store className="w-4 h-4 shrink-0" />
                  Order #{order.orderNumber} is Ready for Dispatch
                </p>
                <p className="text-[11px] text-sky-700 dark:text-sky-300">
                  {order.deliveryAssignment?.deliveryPersonName
                    ? `Assigned to store delivery staff: ${order.deliveryAssignment.deliveryPersonName}.`
                    : `${order.businessName} is preparing to dispatch this order directly to your address.`}
                </p>
                {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot) && (
                  <p className="text-[11px]">
                    <strong>Delivery Instructions:</strong>{' '}
                    {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot)}
                  </p>
                )}
              </div>
            )}

            {order.deliveryType === 'delivery' && order.orderStatus === 'Out for Delivery' && (
              <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-xs space-y-1.5 text-indigo-900 dark:text-indigo-100">
                <p className="font-bold flex items-center gap-1.5 text-indigo-800 dark:text-indigo-200">
                  <Clock className="w-4 h-4 shrink-0" />
                  Your order #{order.orderNumber} is Out for Delivery
                </p>
                {order.outForDeliveryAt && (
                  <p className="text-[11px] text-indigo-700 dark:text-indigo-300">
                    Dispatched on {new Date(order.outForDeliveryAt).toLocaleString()}
                  </p>
                )}
                {order.deliveryAssignment?.deliveryPersonName && (
                  <p>
                    <strong>Delivery Contact:</strong> {order.deliveryAssignment.deliveryPersonName}
                    {order.deliveryAssignment.deliveryPersonPhone
                      ? ` (${order.deliveryAssignment.deliveryPersonPhone})`
                      : ''}
                  </p>
                )}
                {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot) && (
                  <p>
                    <strong>Delivery Instructions:</strong>{' '}
                    {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot)}
                  </p>
                )}
                {order.deliveryFulfillmentMode !== 'third_party' && (
                  <p className="text-[11px] text-indigo-700/90 dark:text-indigo-300/90">
                    Progress updates are confirmed by {order.businessName} and assigned courier staff (live GPS map tracking is not active).
                  </p>
                )}
              </div>
            )}

            {order.deliveryType === 'delivery' && order.orderStatus === 'Completed' && (
              <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs space-y-1 text-emerald-900 dark:text-emerald-100">
                <p className="font-bold flex items-center gap-1.5 text-emerald-800 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Order Delivered &amp; Completed
                </p>
                {(order.deliveredAt || order.deliveryHandover?.completedAt) && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    Delivered on{' '}
                    {new Date(
                      order.deliveredAt || order.deliveryHandover!.completedAt
                    ).toLocaleString()}
                    {order.deliveryAssignment?.deliveryPersonName
                      ? ` by ${order.deliveryAssignment.deliveryPersonName}`
                      : ''}
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 text-xs flex items-start gap-2">
            <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">This order was {order.orderStatus.toLowerCase()}.</span>
              {getLatestRejectionReason(order) && (
                <span className="block mt-0.5">Reason: {getLatestRejectionReason(order)}</span>
              )}
            </div>
          </div>
        )}

        <DeliveryFailurePanel
          order={
            tracking?.deliveryFailure !== undefined
              ? { ...order, deliveryFailure: tracking.deliveryFailure }
              : order
          }
          mode="customer"
          onOrderUpdated={updatedOrder => {
            setOrder(updatedOrder);
            if (id) {
              api.getOrderTracking(id).then(trackRes => {
                if (trackRes.success && trackRes.data) {
                  setTracking(trackRes.data);
                }
              });
            }
          }}
        />

        <ThirdPartyDeliverySection
          order={
            tracking?.thirdPartyDelivery
              ? { ...order, thirdPartyDelivery: tracking.thirdPartyDelivery }
              : order
          }
          mode="customer"
        />

        {Array.isArray(order.statusHistory) && order.statusHistory.length > 0 && (
          <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-500" /> Order Updates
            </span>
            <div className="space-y-1.5">
              {order.statusHistory.map((h, idx) => (
                <div key={idx} className="text-xs flex flex-wrap items-center justify-between gap-2 text-neutral-600 dark:text-neutral-400">
                  <span>
                    <strong className="text-neutral-900 dark:text-white">
                      {getCustomerOrderStatusLabel(h.newStatus, order.deliveryType)}
                    </strong>
                    {h.source === 'delivery_provider' && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 text-[10px] font-semibold">
                        Partner Update
                      </span>
                    )}
                    {h.reason ? ` — ${h.reason}` : ''}
                  </span>
                  <span className="text-[10px] text-neutral-400">
                    {new Date(h.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Cancellation & Refund Request Status Cards */}
      {(order.cancellationRequest ||
        order.refundRequest ||
        (['Cancelled', 'Rejected'].includes(order.orderStatus) && order.paymentStatus !== 'paid')) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {order.cancellationRequest && (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                  Cancellation Request
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getCancellationStatusBadgeClasses(
                    order.cancellationRequest.status
                  )}`}
                >
                  {order.cancellationRequest.status}
                </span>
              </div>
              <div className="text-xs space-y-1 text-neutral-600 dark:text-neutral-400">
                <p>
                  <span className="font-semibold text-neutral-900 dark:text-white">Reason:</span>{' '}
                  {order.cancellationRequest.reason}
                </p>
                {order.cancellationRequest.explanation && (
                  <p>Note: &quot;{order.cancellationRequest.explanation}&quot;</p>
                )}
                {order.cancellationRequest.requestedAt && (
                  <p className="text-[11px] text-neutral-400">
                    Requested on {new Date(order.cancellationRequest.requestedAt).toLocaleString()}
                  </p>
                )}
                {order.cancellationRequest.status === 'Requested' && (
                  <p className="text-amber-700 dark:text-amber-300 font-medium pt-1">
                    Awaiting store or administrator review.
                  </p>
                )}
                {order.cancellationRequest.rejectionReason && (
                  <p className="text-red-600 dark:text-red-400 font-medium pt-1">
                    Store response: &quot;{order.cancellationRequest.rejectionReason}&quot;
                  </p>
                )}
              </div>
            </div>
          )}

          {(Array.isArray(order.refunds) && order.refunds.length > 0) || order.refundRequest ? (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                    Refund Requests &amp; History
                  </h3>
                  <p className="text-[11px] text-neutral-500">
                    Captured: {formatCurrency(Number(order.capturedAmount || order.totalAmount || 0))} · Refunded:{' '}
                    {formatCurrency(Number(order.refundedAmount || 0))} · Remaining Available:{' '}
                    {formatCurrency(computeCustomerAvailableRefund(order))}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {(Array.isArray(order.refunds) && order.refunds.length > 0
                  ? order.refunds
                  : order.refundRequest
                    ? [order.refundRequest]
                    : []
                ).map((refItem, idx) => (
                  <div
                    key={refItem.refundId || `cust-ref-${idx}`}
                    className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-700/70 space-y-1.5 text-xs text-neutral-600 dark:text-neutral-400"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-neutral-900 dark:text-white">
                        {refItem.refundReference || `Refund #${idx + 1}`}
                        {refItem.refundType ? ` · ${refItem.refundType.toUpperCase()}` : ''}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getRefundStatusBadgeClasses(
                          refItem.status
                        )}`}
                      >
                        {refItem.status}
                      </span>
                    </div>

                    <p>
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        Amount:
                      </span>{' '}
                      {formatCurrency(refItem.approvedAmount ?? refItem.requestedAmount)}
                    </p>
                    <p>
                      <span className="font-semibold text-neutral-900 dark:text-white">
                        Reason:
                      </span>{' '}
                      {refItem.reason}
                    </p>
                    {refItem.explanation && <p>Note: &quot;{refItem.explanation}&quot;</p>}
                    {refItem.providerRefundReference && (
                      <p className="font-mono text-[11px] text-neutral-500">
                        Refund Ref: {refItem.providerRefundReference}
                      </p>
                    )}

                    {refItem.status === 'Approved' && (
                      <p className="text-indigo-700 dark:text-indigo-300 font-medium pt-0.5">
                        Approved by administrator — awaiting payment gateway initiation before settlement.
                      </p>
                    )}
                    {(refItem.status === 'Processing' || refItem.status === 'Pending') && (
                      <p className="text-cyan-700 dark:text-cyan-300 font-medium pt-0.5">
                        Submitted to payment provider ({refItem.status}). Funds are marked refunded only after verified provider confirmation.
                      </p>
                    )}
                    {(refItem.status === 'Successful' || refItem.status === 'Processed') && (
                      <p className="text-emerald-700 dark:text-emerald-400 font-semibold pt-0.5">
                        Verified refund settled
                        {refItem.processedAt
                          ? ` on ${new Date(refItem.processedAt).toLocaleString()}`
                          : ''}
                        {refItem.providerRefundReference
                          ? ` · Ref: ${refItem.providerRefundReference}`
                          : ''}
                      </p>
                    )}
                    {refItem.status === 'Failed' && (
                      <p className="text-red-600 dark:text-red-400 font-medium pt-0.5">
                        Refund initiation failed: &quot;{refItem.failureReason || 'Provider declined reversal.'}&quot;
                      </p>
                    )}
                    {refItem.rejectionReason && (
                      <p className="text-red-600 dark:text-red-400 font-medium pt-0.5">
                        Decision note: &quot;{refItem.rejectionReason}&quot;
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            ['Cancelled', 'Rejected'].includes(order.orderStatus) &&
            order.paymentStatus !== 'paid' && (
              <div className="rounded-2xl bg-neutral-50 dark:bg-neutral-900/60 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-1.5 text-xs text-neutral-600 dark:text-neutral-400">
                <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                  No Monetary Refund Needed
                </h3>
                <p>
                  Payment status is <strong className="uppercase">{order.paymentStatus}</strong>, so
                  no settled funds were charged that require a refund.
                </p>
              </div>
            )
          )}
        </div>
      )}

      {/* Grid: Store Info + Itemized Receipt */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
        {/* Left: Items */}
        <div className="md:col-span-7 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
            Ordered Items
          </h3>

          <div className="space-y-3 divide-y divide-neutral-100 dark:divide-neutral-800">
            {order.items.map((item, idx) => (
              <div key={idx} className="pt-3 first:pt-0 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-start gap-3 min-w-0">
                  <ImageWithFallback
                    src={item.image}
                    alt={item.name}
                    className="w-11 h-11 rounded-lg object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                  />
                  <div className="min-w-0">
                    <h4 className="font-semibold text-neutral-900 dark:text-white">
                      {item.name}
                    </h4>
                  {(item.variantName || item.variantOptions || item.variantSku || item.sku) && (
                    <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400 mt-0.5">
                      {item.variantOptions && Object.keys(item.variantOptions).length > 0
                        ? Object.entries(item.variantOptions)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(' · ')
                        : item.variantName}
                      {(item.variantSku || item.sku)
                        ? `${item.variantName || item.variantOptions ? ' · ' : ''}SKU: ${item.variantSku || item.sku}`
                        : ''}
                    </p>
                  )}
                  <p className="text-neutral-500">
                    Qty: {item.quantity} × {formatCurrency(item.price)}
                  </p>
                  {order.orderStatus === 'Completed' && order.paymentStatus !== 'refunded' && (
                    <button
                      type="button"
                      onClick={() => {
                        setReviewTargetProduct({
                          productId: item.product,
                          productName: item.name,
                          variantLabel: item.variantName || undefined,
                        });
                        setIsWriteReviewOpen(true);
                      }}
                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      <Star className="w-3 h-3" /> Review Product
                    </button>
                  )}
                  </div>
                </div>
                <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                  {formatCurrency(
                    typeof item.lineSubtotal === 'number'
                      ? item.lineSubtotal
                      : item.price * item.quantity
                  )}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2 text-xs text-neutral-500">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="tabular-nums font-semibold text-neutral-900 dark:text-white">
                {formatCurrency(order.subtotal)}
              </span>
            </div>

            {order.discount > 0 && (
              <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                <span>
                  {order.couponCode
                    ? `Coupon (${order.couponCode})`
                    : order.appliedOfferTitle || 'Promotional Offer'}
                  {order.appliedOfferSnapshot?.description
                    ? ` · ${order.appliedOfferSnapshot.description}`
                    : ''}
                </span>
                <span className="tabular-nums font-semibold">-{formatCurrency(order.discount)}</span>
              </div>
            )}

            <div className="flex justify-between">
              <span>
                Delivery / Fulfillment Charge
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
              <span>Applicable Taxes</span>
              <span className="tabular-nums font-medium text-neutral-900 dark:text-white">
                {order.pricingSnapshot?.taxConfigured
                  ? formatCurrency(order.taxAmount || 0)
                  : `${formatCurrency(order.taxAmount || 0)} (Not configured)`}
              </span>
            </div>

            <div className="flex justify-between text-base font-bold text-neutral-900 dark:text-white pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <span>Total Paid / Due</span>
              <span className="tabular-nums">{formatCurrency(order.totalAmount)}</span>
            </div>
            {Number(order.refundedAmount || 0) > 0 && (
              <div className="flex justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400">
                <span>Verified Refunded Amount</span>
                <span className="tabular-nums">
                  {formatCurrency(order.refundedAmount || 0)}
                </span>
              </div>
            )}
          </div>

          {/* Order Invoices, Verified Receipts, Refund & Credit Notes */}
          <OrderDocumentsPanel
            orderId={order._id}
            orderNumber={order.orderNumber}
            paymentStatus={order.paymentStatus}
            refundCountHint={Array.isArray(order.refunds) ? order.refunds.length : 0}
            viewerRole="customer"
          />

          {/* Customer-Merchant Order Conversation */}
          <div ref={messagesPanelRef} id="order-messages-panel">
            <OrderConversationPanel
              orderId={order._id}
              orderNumber={order.orderNumber}
              viewerRole="customer"
              autoFocus={openChatRequested}
              onConversationUpdated={conv => setChatUnreadCount(conv.unreadCount || 0)}
            />
          </div>

          {/* Item Return / Refund Action Card for Completed / Delivered Orders */}
          {order.orderStatus === 'Completed' && (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-amber-500" /> Return or Report Product Issue
                </h3>
                <p className="text-xs text-neutral-500">
                  Delivered order with missing, wrong, or damaged items? Submit an item-level return request with supporting photos.
                </p>
              </div>
              <Link
                to={`/customer/returns?orderId=${encodeURIComponent(order._id)}`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Request / Track Return
              </Link>
            </div>
          )}

          {/* Order Disputes & Resolution */}
          <OrderDisputesPanel
            orderId={order._id}
            orderNumber={order.orderNumber}
            viewerRole="customer"
          />
        </div>

        {/* Right: Fulfillment & Store details */}
        <div className="md:col-span-5 space-y-6">
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
              <Store className="w-4 h-4 text-amber-500" /> Store Information
            </h3>

            <div className="space-y-2 text-xs text-neutral-600 dark:text-neutral-400">
              <p className="font-bold text-neutral-900 dark:text-white text-sm">
                {order.businessName}
              </p>
              <p className="flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-neutral-400" /> Contact Store: {order.phone}
              </p>
              <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-neutral-900 dark:text-white">Payment Method:</strong>{' '}
                    {formatPaymentMethodLabel(order.paymentMethod)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      order.paymentStatus === 'paid'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : order.paymentStatus === 'failed'
                          ? 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                          : order.paymentStatus === 'refunded'
                            ? 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300'
                            : ['Cancelled', 'Rejected'].includes(order.orderStatus)
                              ? 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    {order.paymentStatus === 'paid'
                      ? 'Collection Confirmed / Paid'
                      : order.paymentStatus === 'pending' && ['Cancelled', 'Rejected'].includes(order.orderStatus)
                        ? 'Collection Cancelled'
                        : order.paymentStatus === 'pending' && order.paymentMethod !== 'online'
                          ? 'Pending Collection'
                          : order.paymentStatus}
                  </span>
                </div>

                {(order.paymentMethod === 'cod' || order.paymentMethod === 'pay_at_store') && (
                  <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1">
                    {order.paymentStatus === 'pending' && !['Cancelled', 'Rejected'].includes(order.orderStatus) ? (
                      <>
                        <p className="font-semibold text-neutral-900 dark:text-white">
                          Amount Due:{' '}
                          <span className="tabular-nums">
                            {formatCurrency(
                              order.offlinePayment?.outstandingAmount ?? order.totalAmount
                            )}
                          </span>
                        </p>
                        <p className="text-neutral-600 dark:text-neutral-300">
                          {order.paymentMethod === 'cod'
                            ? 'Cash on Delivery Instructions: Please pay exact amount to store staff or assigned delivery personnel when receiving your order. Confirming or delivering your order does not mark payment paid until cash collection is confirmed.'
                            : 'Pay at Store Instructions: Pay directly at the merchant store counter upon pickup. Present your 6-digit Pickup OTP (when Ready for Pickup) and store staff will confirm both payment and handover.'}
                        </p>
                      </>
                    ) : order.paymentStatus === 'paid' ? (
                      <>
                        <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                          Payment Collected: {formatCurrency(order.offlinePayment?.collectedAmount ?? order.totalAmount)}
                        </p>
                        {order.offlinePayment?.collectorName && (
                          <p className="text-neutral-600 dark:text-neutral-300">
                            Confirmed by <strong>{order.offlinePayment.collectorName}</strong>
                            {order.offlinePayment.collectorRole
                              ? ` (${order.offlinePayment.collectorRole.replace('_', ' ')})`
                              : ''}
                          </p>
                        )}
                      </>
                    ) : order.paymentStatus === 'failed' ? (
                      <p className="text-red-600 dark:text-red-400 font-medium">
                        {order.offlinePayment?.issueReason ||
                          'Offline collection was marked failed or uncollected.'}
                      </p>
                    ) : (
                      <p className="text-neutral-500">
                        Order is {order.orderStatus.toLowerCase()}; no payment due.
                      </p>
                    )}

                    {order.offlinePayment?.issueReported && order.paymentStatus === 'pending' && (
                      <p className="text-amber-700 dark:text-amber-300 font-medium">
                        Collection Issue Logged: {order.offlinePayment.issueReason}
                      </p>
                    )}
                  </div>
                )}

                {order.paymentGateway && (
                  <p>
                    <strong className="text-neutral-900 dark:text-white">Gateway State:</strong>{' '}
                    {order.paymentGateway.providerLabel} ·{' '}
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${getPaymentGatewayStatusBadgeClasses(
                        order.paymentGateway.status
                      )}`}
                    >
                      {formatPaymentGatewayStatusLabel(order.paymentGateway.status)}
                    </span>
                    {order.paymentGateway.providerMethod ? ` (${order.paymentGateway.providerMethod})` : ''}
                  </p>
                )}
                {(order.paymentReference || order.paymentGateway?.activeReceiptReference) && (
                  <p>
                    <strong className="text-neutral-900 dark:text-white">
                      {order.paymentReference ? 'Payment Reference:' : 'Active Receipt Ref:'}
                    </strong>{' '}
                    <span className="font-mono">
                      {order.paymentReference || order.paymentGateway?.activeReceiptReference}
                    </span>
                  </p>
                )}
                {order.paymentGateway && (
                  <p>
                    <strong className="text-neutral-900 dark:text-white">Attempts:</strong>{' '}
                    {order.paymentGateway.attemptCount} / {order.paymentGateway.maxAttempts}
                  </p>
                )}
                {order.paymentConfirmedAt && (
                  <p className="text-emerald-700 dark:text-emerald-300 font-medium">
                    <strong>Verified At:</strong>{' '}
                    {new Date(order.paymentConfirmedAt).toLocaleString()}
                  </p>
                )}
                {isOnlinePaymentAwaitingCaptureOrVerification(order) && (
                  <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/50 text-sky-900 dark:text-sky-200">
                    {order.paymentGateway?.status === 'authorized'
                      ? 'Your payment is authorized and awaiting capture confirmation. Avoid retrying right now to prevent duplicate charges — click "Refresh Payment Status".'
                      : 'Payment verification is pending. Click "Refresh Payment Status" to check the latest bank confirmation before retrying.'}
                  </div>
                )}
                {order.paymentGateway?.reconciliationState === 'paid_after_cancellation' && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200">
                    <strong>Late Payment Notice:</strong> Payment was confirmed after order cancellation. Refund review is flagged for this order.
                  </div>
                )}
                {order.paymentGateway?.lastError && order.paymentStatus !== 'paid' && (
                  <p className="text-red-600 dark:text-red-400">
                    Status detail: {order.paymentGateway.lastError}
                  </p>
                )}
                {paymentActionMsg && (
                  <p
                    className={`p-2 rounded-lg font-medium ${
                      paymentActionMsg.tone === 'success'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                        : paymentActionMsg.tone === 'error'
                          ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                          : 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                    }`}
                  >
                    {paymentActionMsg.text}
                  </p>
                )}
                {Array.isArray(order.paymentHistory) && order.paymentHistory.length > 0 && (
                  <div className="pt-2 space-y-1 border-t border-neutral-100 dark:border-neutral-800">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
                      Payment History
                    </span>
                    {order.paymentHistory.map((ph, idx) => (
                      <div key={idx} className="flex items-start justify-between gap-2 text-[10px] text-neutral-600 dark:text-neutral-300">
                        <span>
                          <strong className="uppercase">{ph.newStatus}</strong>
                          {ph.reason ? ` — ${ph.reason}` : ''}
                        </span>
                        <span className="text-neutral-400 shrink-0">
                          {new Date(ph.timestamp).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {Array.isArray(order.paymentGateway?.attempts) &&
                  order.paymentGateway.attempts.length > 0 && (
                    <div className="pt-2 space-y-1.5 border-t border-neutral-100 dark:border-neutral-800">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block">
                        Recent Payment Attempts
                      </span>
                      {order.paymentGateway.attempts.map(att => (
                        <div
                          key={`${att.attemptNumber}-${att.receiptReference}`}
                          className="p-2 rounded-lg bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-700/60 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                              Attempt #{att.attemptNumber} ·{' '}
                              <span className="font-mono text-[10px]">{att.receiptReference}</span>
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${getPaymentGatewayStatusBadgeClasses(
                                att.status
                              )}`}
                            >
                              {formatPaymentGatewayStatusLabel(att.status)}
                            </span>
                          </div>
                          {att.failureReason && att.status !== 'successful' && (
                            <p className="text-[10px] text-neutral-500">{att.failureReason}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
              Fulfillment Method:{' '}
              <span className="capitalize text-amber-500">
                {order.deliveryType === 'pickup'
                  ? 'In-Store Pickup'
                  : order.deliveryFulfillmentMode === 'third_party'
                    ? 'Third-Party Courier'
                    : 'Delivery'}
              </span>
            </h3>

            {order.deliveryType === 'delivery' ? (
              <>
                {(order.deliverySnapshot || order.deliveryDispatchSnapshot || order.deliveryAssignment) && (
                  <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 text-[11px] space-y-1 text-neutral-600 dark:text-neutral-300">
                    {formatPickupLocationAddress(order.deliveryDispatchSnapshot) && (
                      <p>
                        <strong className="text-neutral-900 dark:text-white">Dispatched From:</strong>{' '}
                        {formatPickupLocationAddress(order.deliveryDispatchSnapshot)}
                      </p>
                    )}
                    {order.deliveryAssignment?.deliveryPersonName && (
                      <p>
                        <strong className="text-neutral-900 dark:text-white">Delivery Contact:</strong>{' '}
                        {order.deliveryAssignment.deliveryPersonName}
                        {order.deliveryAssignment.deliveryPersonPhone
                          ? ` (${order.deliveryAssignment.deliveryPersonPhone})`
                          : ''}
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
                          ? ` · ${order.deliverySnapshot.distanceKm} km`
                          : ''}
                      </p>
                    )}
                    {order.deliverySnapshot && (
                      <p>
                        {order.deliverySnapshot.estimateDisplay ||
                          (order.deliverySnapshot.estimatedDeliveryTime
                            ? `Estimated delivery: ${order.deliverySnapshot.estimatedDeliveryTime} (approximate)`
                            : 'Delivery time estimate not configured')}
                      </p>
                    )}
                    {order.deliverySnapshot?.estimateDisclaimer && (
                      <p className="text-[10px] text-neutral-500">
                        {order.deliverySnapshot.estimateDisclaimer}
                      </p>
                    )}
                    {order.deliverySnapshot?.ruleDescription && (
                      <p className="text-neutral-500">{order.deliverySnapshot.ruleDescription}</p>
                    )}
                  </div>
                )}

                {order.deliveryAddress && (
                  <div className="text-xs text-neutral-600 dark:text-neutral-400 space-y-1">
                    <p className="font-medium text-neutral-900 dark:text-white">
                      Delivery Address
                      {order.deliveryAddress.addressType
                        ? ` (${order.deliveryAddress.label && order.deliveryAddress.label !== order.deliveryAddress.addressType ? `${order.deliveryAddress.addressType} · ${order.deliveryAddress.label}` : order.deliveryAddress.addressType})`
                        : ''}:
                    </p>
                    {order.deliveryAddress.fullName && (
                      <p className="font-medium text-neutral-800 dark:text-neutral-200">
                        {order.deliveryAddress.fullName}
                        {order.deliveryAddress.phone ? ` · ${order.deliveryAddress.phone}` : ''}
                      </p>
                    )}
                    <p>{order.deliveryAddress.street}</p>
                    {(order.deliveryAddress.area || order.deliveryAddress.landmark) && (
                      <p>
                        {[
                          order.deliveryAddress.area,
                          order.deliveryAddress.landmark ? `Near ${order.deliveryAddress.landmark}` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    <p>
                      {order.deliveryAddress.city}, {order.deliveryAddress.state} {order.deliveryAddress.postalCode}
                    </p>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-400">
                <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1.5">
                  <span className="text-[10px] uppercase font-bold text-neutral-400 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-amber-500" /> Verified Pickup Location
                  </span>
                  <p className="font-bold text-neutral-900 dark:text-white">
                    {order.pickupSnapshot?.businessName || order.businessName}
                  </p>
                  <p>
                    {formatPickupLocationAddress(order.pickupSnapshot) ||
                      'Collect at store counter (show your Order ID).'}
                  </p>
                  {order.pickupSnapshot?.phone && (
                    <p className="flex items-center gap-1 text-[11px] text-neutral-500">
                      <Phone className="w-3 h-3" /> {order.pickupSnapshot.phone}
                    </p>
                  )}
                </div>

                {order.pickupSnapshot?.openingHours && (
                  <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1.5">
                    <span className="text-[10px] uppercase font-bold text-neutral-400 flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-500" /> Pickup Operating Hours
                    </span>
                    <p className="font-semibold text-neutral-900 dark:text-white">
                      Today ({getTodayOpeningHoursLabel(order.pickupSnapshot.openingHours).dayLabel}):{' '}
                      {getTodayOpeningHoursLabel(order.pickupSnapshot.openingHours).scheduleLabel}
                    </p>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px] text-neutral-500 pt-1 border-t border-neutral-200/70 dark:border-neutral-700/70">
                      {formatWeeklyOpeningHours(order.pickupSnapshot.openingHours).map(h => (
                        <div key={h.day} className="flex justify-between">
                          <span className="font-semibold">{h.label}:</span>
                          <span>{h.schedule}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 space-y-1">
                  <span className="font-bold text-neutral-900 dark:text-white block">
                    Pickup Instructions
                  </span>
                  <p className="leading-relaxed">
                    {getVerifiedPickupInstructions(order.pickupSnapshot) ||
                      `Pickup directly at the store counter. Show Order #${order.orderNumber}.`}
                  </p>
                </div>

                {(order.readyForPickupAt || order.pickedUpAt) && (
                  <div className="space-y-1 text-[11px] text-neutral-500 pt-1">
                    {order.readyForPickupAt && (
                      <p>
                        Ready for Pickup at:{' '}
                        <strong className="text-neutral-800 dark:text-neutral-200">
                          {new Date(order.readyForPickupAt).toLocaleString()}
                        </strong>
                      </p>
                    )}
                    {order.pickedUpAt && (
                      <p>
                        Picked Up at:{' '}
                        <strong className="text-emerald-700 dark:text-emerald-300">
                          {new Date(order.pickedUpAt).toLocaleString()}
                        </strong>
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {order.notes && (
              <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs text-neutral-500">
                <span className="font-semibold block">Notes:</span>
                <p className="italic">&quot;{order.notes}&quot;</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {onlinePaymentModal && order && (
        <OnlinePaymentModal
          order={order}
          session={onlinePaymentModal.session}
          initialError={onlinePaymentModal.error}
          onSuccess={updated => {
            setOrder(updated);
            setOnlinePaymentModal(null);
            if (id) {
              api.getOrderTracking(id).then(trackRes => {
                if (trackRes.success && trackRes.data) {
                  setTracking(trackRes.data);
                }
              });
            }
          }}
          onAttemptUpdated={updated => setOrder(updated)}
          onClose={() => setOnlinePaymentModal(null)}
        />
      )}

      {/* Review Modal for store or completed delivered product */}
      <WriteReviewModal
        isOpen={isWriteReviewOpen}
        onClose={() => {
          setIsWriteReviewOpen(false);
          setReviewTargetProduct(null);
        }}
        businessId={order.business}
        businessName={order.businessName}
        productId={reviewTargetProduct?.productId}
        productName={reviewTargetProduct?.productName}
        purchasedVariantLabel={reviewTargetProduct?.variantLabel}
        orderId={order._id}
        onReviewSubmitted={() => {
          setReviewSubmittedSuccess(true);
          setTimeout(() => setReviewSubmittedSuccess(false), 5000);
        }}
      />

      {/* Review Success Toast */}
      {reviewSubmittedSuccess && (
        <div className="fixed bottom-6 right-6 z-50 p-4 rounded-2xl bg-emerald-600 text-white text-xs font-bold shadow-xl flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Thank you! Your verified review has been published.</span>
        </div>
      )}

      {/* Structured Cancellation Request Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitCancellationRequest}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl"
          >
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Request Order Cancellation
              </h3>
              <p className="text-xs text-neutral-500 mt-1">
                Order #{order.orderNumber} is currently <strong>{order.orderStatus}</strong>. Your
                request will be sent to {order.businessName} for review.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Cancellation Reason
              </label>
              <select
                value={cancelReason}
                onChange={e => setCancelReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                {CANCELLATION_REASON_OPTIONS.map(option => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Additional Explanation (Optional)
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={cancelExplanation}
                onChange={e => setCancelExplanation(e.target.value)}
                placeholder="Share helpful details for the store..."
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                disabled={cancelling}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
              >
                Keep Order
              </button>
              <button
                type="submit"
                disabled={cancelling}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition-colors"
              >
                {cancelling ? 'Submitting...' : 'Confirm Cancellation Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Structured Refund Request Modal */}
      {showRefundModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitRefundRequest}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl"
          >
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Request a Refund
              </h3>
              <p className="text-xs text-neutral-500 mt-1">
                Order #{order.orderNumber} · Available refundable balance:{' '}
                <strong>
                  {formatCurrency(computeCustomerAvailableRefund(order))}
                </strong>
              </p>
            </div>

            {refundModalError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{refundModalError}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Refund Reason
              </label>
              <select
                value={refundReason}
                onChange={e => setRefundReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                {REFUND_REASON_OPTIONS.map(option => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Requested Refund Amount (INR)
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={refundAmountInput}
                onChange={e => setRefundAmountInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Explanation (Optional)
              </label>
              <textarea
                rows={3}
                maxLength={500}
                value={refundExplanation}
                onChange={e => setRefundExplanation(e.target.value)}
                placeholder="Describe missing items, quality issues, or other details..."
                className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <p className="text-[11px] text-neutral-500 bg-neutral-50 dark:bg-neutral-800/60 p-2.5 rounded-xl border border-neutral-200/70 dark:border-neutral-700/70">
              Refund requests are reviewed before approval. Refunds are marked Processed only after
              verified payout or payment gateway confirmation.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRefundModal(false)}
                disabled={requestingRefund}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={requestingRefund}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50 transition-colors"
              >
                {requestingRefund ? 'Submitting...' : 'Submit Refund Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ReorderStoreConflictModal
        conflict={reorderConflict}
        busy={Boolean(reorderingOrderId)}
        onKeepCurrent={dismissConflict}
        onConfirmReplace={() => {
          if (!reorderConflict) return;
          void executeReorder(
            {
              _id: reorderConflict.orderId,
              orderNumber: reorderConflict.orderNumber,
              businessName: reorderConflict.requestedBusinessName,
            },
            true
          );
        }}
      />
    </div>
  );
};
