import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Order, OnlinePaymentSession } from '../types/index.js';
import { OnlinePaymentModal } from '../components/payments/OnlinePaymentModal.js';
import {
  CheckCircle2,
  Clock,
  Store,
  ArrowRight,
  MapPin,
  Phone,
  Truck,
  ShoppingBag,
  AlertCircle,
  Lock,
  RefreshCw,
  CreditCard,
  Copy,
  Check,
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';
import {
  canRetryOnlinePaymentOrder,
  formatPaymentGatewayStatusLabel,
  formatPaymentMethodLabel,
  getContextualOrderStatusLabel,
  getOrderStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
  isOnlinePaymentAwaitingCaptureOrVerification,
} from '../utils/orderDisplay.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { OrderTrackingTimeline } from '../components/orders/OrderTrackingTimeline.js';
import {
  formatPickupLocationAddress,
  getTodayOpeningHoursLabel,
  getVerifiedDeliveryInstructions,
  getVerifiedPickupInstructions,
} from '../utils/pickupDisplay.js';
import { ThirdPartyDeliverySection } from '../components/orders/ThirdPartyDeliverySection.js';

function formatPaymentStatusLabel(paymentStatus: string): string {
  switch (paymentStatus) {
    case 'paid':
      return 'Paid';
    case 'failed':
      return 'Failed';
    case 'refunded':
      return 'Refunded';
    default:
      return 'Pending (Unpaid)';
  }
}

export const OrderConfirmationPage: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorState, setErrorState] = useState<{
    status?: number;
    message: string;
  } | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const [onlineModal, setOnlineModal] = useState<{
    session: OnlinePaymentSession | null;
    error?: string | null;
  } | null>(null);
  const [startingOnlinePay, setStartingOnlinePay] = useState(false);
  const [reconcilingPay, setReconcilingPay] = useState(false);
  const [reconcileNotice, setReconcileNotice] = useState<string | null>(null);

  const handleOpenOnlinePayment = async () => {
    if (!order) return;
    setStartingOnlinePay(true);
    setReconcileNotice(null);
    const res = await api.createPaymentSession(order._id, {
      retry: Boolean(order.paymentGateway && ['failed', 'cancelled', 'expired'].includes(order.paymentGateway.status)),
    });
    setStartingOnlinePay(false);
    setOnlineModal({
      session: res.success && res.data ? (res.data as OnlinePaymentSession) : null,
      error: res.success ? null : (res.message || 'Unable to start online payment session.'),
    });
  };

  const handleReconcileConfirmationPayment = async () => {
    if (!order || reconcilingPay) return;
    setReconcilingPay(true);
    setReconcileNotice(null);
    const res = await api.reconcileOrderPayment(order._id);
    setReconcilingPay(false);
    if (res.success && res.data) {
      setOrder(res.data as Order);
    }
    setReconcileNotice(res.message || (res.success ? 'Payment status refreshed.' : 'Could not verify payment status yet.'));
  };

  const fetchOrder = useCallback(async () => {
    if (!orderId) {
      setErrorState({ status: 400, message: 'Missing order reference in URL.' });
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorState(null);
    try {
      const res = await api.getOrderById(orderId);
      if (res.success && res.data) {
        setOrder(res.data);
      } else {
        setOrder(null);
        setErrorState({
          status: res.status,
          message: res.message || 'Unable to retrieve this order confirmation.',
        });
      }
    } catch (err: any) {
      setOrder(null);
      setErrorState({
        message: err?.message || 'Network error while loading your order confirmation.',
      });
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void fetchOrder();
  }, [fetchOrder]);

  const handleCopyReference = () => {
    if (!order?.orderNumber || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard
      .writeText(order.orderNumber)
      .then(() => {
        setCopiedRef(true);
        setTimeout(() => setCopiedRef(false), 2000);
      })
      .catch(() => undefined);
  };

  if (loading) {
    return (
      <div className="py-24 text-center">
        <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
        <p className="text-xs text-neutral-500">Verifying order confirmation details...</p>
      </div>
    );
  }

  if (!order) {
    const isForbidden = errorState?.status === 403;
    const isUnauthorized = errorState?.status === 401;
    const isMissing = errorState?.status === 404 || errorState?.status === 400;

    return (
      <div className="max-w-lg mx-auto py-20 px-4 text-center space-y-5">
        <div className="w-14 h-14 rounded-full bg-red-50 dark:bg-red-950/40 flex items-center justify-center mx-auto text-red-500">
          {isForbidden || isUnauthorized ? <Lock className="w-7 h-7" /> : <AlertCircle className="w-7 h-7" />}
        </div>
        <div className="space-y-1.5">
          <h2 className="text-xl font-black text-neutral-900 dark:text-white">
            {isForbidden
              ? 'Order Access Restricted'
              : isUnauthorized
                ? 'Sign In Required'
                : isMissing
                  ? 'Order Not Found'
                  : 'Could Not Load Order Confirmation'}
          </h2>
          <p className="text-xs text-neutral-500 leading-relaxed">
            {errorState?.message || 'This order could not be verified.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          {!isForbidden && !isMissing && !isUnauthorized && (
            <button
              type="button"
              onClick={() => void fetchOrder()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          )}
          {isUnauthorized ? (
            <Link
              to={`/login?redirect=/order-success/${encodeURIComponent(orderId || '')}`}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs transition-colors"
            >
              Sign In to View Order
            </Link>
          ) : (
            <Link
              to="/customer/orders"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs transition-colors"
            >
              View My Orders
            </Link>
          )}
          <Link
            to="/businesses"
            className="px-5 py-2.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs transition-colors"
          >
            Continue Shopping
          </Link>
        </div>
      </div>
    );
  }

  const formattedCreatedAt = new Date(order.createdAt).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const deliveryAddr = order.deliveryAddress;
  const fullDeliveryAddressLines = deliveryAddr
    ? [
        [deliveryAddr.houseNumber, deliveryAddr.street].filter(Boolean).join(', '),
        [deliveryAddr.area, deliveryAddr.landmark ? `Near ${deliveryAddr.landmark}` : '']
          .filter(Boolean)
          .join(' · '),
        [deliveryAddr.city, deliveryAddr.state, deliveryAddr.postalCode]
          .filter(Boolean)
          .join(', '),
        deliveryAddr.country || '',
      ].filter(Boolean)
    : [];

  const isOnlinePendingVerification =
    order.paymentMethod === 'online' && order.paymentStatus === 'pending';
  const isOnlineFailed =
    order.paymentMethod === 'online' && order.paymentStatus === 'failed';
  const isAwaitingCaptureOrVerify = isOnlinePaymentAwaitingCaptureOrVerification(order);
  const isRetryEligible = canRetryOnlinePaymentOrder(order);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      {/* Truthful Order & Payment Status Header (never claims false paid success while pending verification) */}
      <div className="text-center space-y-3">
        <div
          className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto ${
            isOnlineFailed
              ? 'bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400'
              : isOnlinePendingVerification
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
                : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {isOnlineFailed ? (
            <AlertCircle className="w-10 h-10" />
          ) : isOnlinePendingVerification ? (
            <Clock className="w-10 h-10" />
          ) : (
            <CheckCircle2 className="w-10 h-10" />
          )}
        </div>
        <h1 className="text-3xl font-black text-neutral-900 dark:text-white">
          {isOnlineFailed
            ? 'Order Payment Failed'
            : isOnlinePendingVerification
              ? isAwaitingCaptureOrVerify
                ? 'Order Placed · Payment Verification Pending'
                : 'Order Saved · Awaiting Online Payment'
              : 'Order Placed Successfully!'}
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 max-w-xl mx-auto">
          {isOnlineFailed ? (
            <>
              Payment for order <span className="font-mono font-semibold">#{order.orderNumber}</span> at{' '}
              <Link
                to={`/business/${order.business}`}
                className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                {order.businessName}
              </Link>{' '}
              could not be completed. Reserved items were released safely.
            </>
          ) : isOnlinePendingVerification ? (
            <>
              Thank you,{' '}
              <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                {order.customerName}
              </span>
              . Your order with{' '}
              <Link
                to={`/business/${order.business}`}
                className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                {order.businessName}
              </Link>{' '}
              has been created, and online payment verification is still pending confirmation.
            </>
          ) : (
            <>
              Thank you,{' '}
              <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                {order.customerName}
              </span>
              . Your order has been saved and sent to{' '}
              <Link
                to={`/business/${order.business}`}
                className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                {order.businessName}
              </Link>
              .
            </>
          )}
        </p>

        <div className="inline-flex flex-wrap items-center justify-center gap-2 pt-1">
          <span className="px-3 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-mono font-bold text-neutral-800 dark:text-neutral-200">
            Order Ref: #{order.orderNumber}
          </span>
          <button
            type="button"
            onClick={handleCopyReference}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
          >
            {copiedRef ? (
              <>
                <Check className="w-3 h-3 text-emerald-500" /> Copied
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" /> Copy Reference
              </>
            )}
          </button>
        </div>
      </div>

      {/* Order Status, Payment Status & Timeline */}
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-5 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-100 dark:border-neutral-800 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getOrderStatusBadgeClasses(
                  order.orderStatus
                )}`}
              >
                Order: {getContextualOrderStatusLabel(order.orderStatus, order.deliveryType)}
              </span>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getPaymentStatusBadgeClasses(
                  order.paymentStatus
                )}`}
              >
                Payment: {formatPaymentStatusLabel(order.paymentStatus)}
              </span>
            </div>
            <p className="text-[11px] text-neutral-500 flex items-center gap-1.5 pt-1">
              <Clock className="w-3.5 h-3.5 text-neutral-400" />
              Placed on {formattedCreatedAt}
            </p>
          </div>

          <div className="text-left sm:text-right text-xs">
            <span className="text-neutral-400 block text-[11px]">Merchant</span>
            <Link
              to={`/business/${order.business}`}
              className="font-bold text-neutral-900 dark:text-white hover:text-amber-600 dark:hover:text-amber-400 inline-flex items-center gap-1"
            >
              <Store className="w-3.5 h-3.5 text-amber-500" />
              {order.businessName}
            </Link>
          </div>
        </div>

        {/* Chronological Order Status Timeline */}
        <OrderTrackingTimeline order={order} />
      </div>

      {/* Fulfilment, Address & Payment Method Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 space-y-2.5 text-xs shadow-xs">
          <h3 className="font-bold text-neutral-900 dark:text-white flex items-center gap-2">
            {order.deliveryType === 'delivery' ? (
              <Truck className="w-4 h-4 text-amber-500" />
            ) : (
              <Store className="w-4 h-4 text-amber-500" />
            )}
            Fulfilment Details
          </h3>
          <div className="space-y-1 text-neutral-600 dark:text-neutral-300">
            <p>
              Method:{' '}
              <span className="font-semibold text-neutral-900 dark:text-white">
                {order.deliveryType === 'delivery'
                  ? order.deliveryFulfillmentMode === 'third_party'
                    ? `Third-Party Partner (${order.thirdPartyDelivery?.providerLabel || 'Courier'})`
                    : 'Doorstep Delivery'
                  : 'In-Store Pickup'}
              </span>
              {order.deliverySnapshot?.zoneName ? ` (${order.deliverySnapshot.zoneName})` : ''}
            </p>
            {order.deliveryType === 'delivery' && order.deliverySnapshot && (
              <div className="space-y-0.5">
                <p>
                  Delivery Window:{' '}
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    {order.deliverySnapshot.estimateDisplay ||
                      (order.deliverySnapshot.estimatedDeliveryTime
                        ? `${order.deliverySnapshot.estimatedDeliveryTime} (approximate)`
                        : 'Estimate not configured')}
                  </span>
                </p>
                {order.deliverySnapshot.estimateDisclaimer && (
                  <p className="text-[10px] text-neutral-500">
                    {order.deliverySnapshot.estimateDisclaimer}
                  </p>
                )}
              </div>
            )}
            {order.deliveryType === 'delivery' && order.deliveryDispatchSnapshot && (
              <div className="pt-2 mt-1 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5">
                {formatPickupLocationAddress(order.deliveryDispatchSnapshot) && (
                  <p className="flex items-start gap-1.5">
                    <Store className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-neutral-900 dark:text-white">Dispatched From:</strong>{' '}
                      {formatPickupLocationAddress(order.deliveryDispatchSnapshot)}
                    </span>
                  </p>
                )}
                {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot) && (
                  <p className="p-2.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200/70 dark:border-sky-900/40 text-neutral-700 dark:text-neutral-300">
                    <strong className="text-neutral-900 dark:text-white block">Delivery Instructions:</strong>
                    {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot)}
                  </p>
                )}
              </div>
            )}
            {order.deliveryType === 'delivery' && order.deliveryFulfillmentMode === 'third_party' && (
              <div className="pt-2">
                <ThirdPartyDeliverySection order={order} mode="customer" />
              </div>
            )}
            {order.deliveryType === 'pickup' && (
              <div className="pt-2 mt-1 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5">
                {order.pickupSnapshot && (
                  <>
                    <p className="flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                      <span>
                        <strong className="text-neutral-900 dark:text-white">Pickup Location:</strong>{' '}
                        {formatPickupLocationAddress(order.pickupSnapshot) || order.businessName}
                      </span>
                    </p>
                    <p className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>
                        <strong className="text-neutral-900 dark:text-white">Store Hours ({getTodayOpeningHoursLabel(order.pickupSnapshot.openingHours).dayLabel}):</strong>{' '}
                        {getTodayOpeningHoursLabel(order.pickupSnapshot.openingHours).scheduleLabel}
                      </span>
                    </p>
                  </>
                )}
                {getVerifiedPickupInstructions(order.pickupSnapshot) && (
                  <p className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-neutral-700 dark:text-neutral-300">
                    <strong className="text-neutral-900 dark:text-white block">Pickup Instructions:</strong>
                    {getVerifiedPickupInstructions(order.pickupSnapshot)}
                  </p>
                )}
              </div>
            )}
            {order.phone && (
              <p className="flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-neutral-400" />
                <span>{order.phone}</span>
              </p>
            )}
            {order.notes && (
              <p className="text-[11px] text-neutral-500 pt-1 border-t border-neutral-100 dark:border-neutral-800">
                Instructions: &ldquo;{order.notes}&rdquo;
              </p>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 space-y-2.5 text-xs shadow-xs">
          <h3 className="font-bold text-neutral-900 dark:text-white flex items-center gap-2">
            {order.deliveryType === 'delivery' ? (
              <MapPin className="w-4 h-4 text-amber-500" />
            ) : (
              <CreditCard className="w-4 h-4 text-amber-500" />
            )}
            {order.deliveryType === 'delivery' ? 'Delivery Address & Payment' : 'Payment Details'}
          </h3>
          {order.deliveryType === 'delivery' && deliveryAddr && (
            <div className="text-neutral-600 dark:text-neutral-300 space-y-0.5 leading-relaxed">
              {deliveryAddr.fullName && (
                <p className="font-semibold text-neutral-900 dark:text-white">
                  {deliveryAddr.fullName}
                  {deliveryAddr.label || deliveryAddr.addressType
                    ? ` (${deliveryAddr.label || deliveryAddr.addressType})`
                    : ''}
                </p>
              )}
              {fullDeliveryAddressLines.map((line, i) => (
                <p key={i}>{line}</p>
              ))}
            </div>
          )}
          <div className="pt-1 border-t border-neutral-100 dark:border-neutral-800 space-y-1 text-neutral-600 dark:text-neutral-300">
            <p>
              Method:{' '}
              <span className="font-semibold text-neutral-900 dark:text-white">
                {formatPaymentMethodLabel(order.paymentMethod)}
              </span>
            </p>
            <p>
              Status:{' '}
              <span className="font-semibold text-neutral-900 dark:text-white">
                {formatPaymentStatusLabel(order.paymentStatus)}
              </span>
            </p>
            {order.paymentGateway && (
              <>
                <p>
                  Gateway:{' '}
                  <span className="font-semibold text-neutral-900 dark:text-white">
                    {order.paymentGateway.providerLabel} · {formatPaymentGatewayStatusLabel(order.paymentGateway.status)}
                    {order.paymentGateway.providerMethod ? ` (${order.paymentGateway.providerMethod})` : ''}
                  </span>
                </p>
                {order.paymentReference && (
                  <p>
                    Transaction Ref:{' '}
                    <span className="font-mono text-neutral-900 dark:text-white">{order.paymentReference}</span>
                  </p>
                )}
              </>
            )}
            {order.paymentMethod === 'online' &&
              order.paymentStatus === 'pending' &&
              !['Cancelled', 'Rejected', 'Completed'].includes(order.orderStatus) && (
                <div className="pt-2 space-y-2">
                  {order.paymentGateway?.lastError && (
                    <p className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/40 text-[11px] text-amber-900 dark:text-amber-200">
                      {order.paymentGateway.lastError}
                    </p>
                  )}
                  {reconcileNotice && (
                    <p className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-900/40 text-[11px] text-sky-900 dark:text-sky-200">
                      {reconcileNotice}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {isRetryEligible && (
                      <button
                        type="button"
                        disabled={startingOnlinePay}
                        onClick={() => void handleOpenOnlinePayment()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs disabled:opacity-50"
                      >
                        <CreditCard className="w-3.5 h-3.5" />
                        {startingOnlinePay
                          ? 'Initializing...'
                          : order.paymentGateway?.status === 'failed' ||
                              order.paymentGateway?.status === 'cancelled' ||
                              order.paymentGateway?.status === 'expired'
                            ? 'Retry Online Payment'
                            : 'Complete Online Payment'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={reconcilingPay}
                      onClick={() => void handleReconcileConfirmationPayment()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 font-semibold text-xs hover:bg-neutral-50 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${reconcilingPay ? 'animate-spin' : ''}`} />
                      {reconcilingPay ? 'Checking...' : 'Check Payment Status'}
                    </button>
                  </div>
                </div>
              )}
          </div>
          {onlineModal && (
            <OnlinePaymentModal
              order={order}
              session={onlineModal.session}
              initialError={onlineModal.error}
              onSuccess={updated => {
                setOrder(updated);
                setOnlineModal(null);
              }}
              onAttemptUpdated={updated => setOrder(updated)}
              onClose={() => setOnlineModal(null)}
            />
          )}
        </div>
      </div>

      {/* Itemized Order Summary */}
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4 shadow-xs">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-amber-500" />
            Order Summary ({order.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)} items)
          </h3>
          <span className="text-[11px] font-semibold text-neutral-500">{order.businessName}</span>
        </div>

        <div className="space-y-3 divide-y divide-neutral-100 dark:divide-neutral-800">
          {order.items.map((item, idx) => {
            const lineSubtotal =
              typeof item.lineSubtotal === 'number'
                ? item.lineSubtotal
                : Number(item.price) * Number(item.quantity);
            const hasStrike =
              typeof item.originalPrice === 'number' && item.originalPrice > item.price;

            return (
              <div
                key={`${item.product}-${item.variantId || 'base'}-${idx}`}
                className="pt-3 first:pt-0 flex items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ImageWithFallback
                    src={item.image || ''}
                    alt={item.name}
                    className="w-11 h-11 rounded-xl object-cover shrink-0 bg-neutral-100 dark:bg-neutral-800"
                  />
                  <div className="min-w-0">
                    <span className="font-semibold text-neutral-900 dark:text-white block truncate">
                      {item.name}
                    </span>
                    {item.variantName && (
                      <span className="text-[11px] text-amber-600 dark:text-amber-400 font-medium block">
                        Variant: {item.variantName}
                      </span>
                    )}
                    <span className="text-[11px] text-neutral-500 block">
                      Qty: {item.quantity} × {formatCurrency(item.price)}
                      {hasStrike && (
                        <span className="line-through text-neutral-400 ml-1.5">
                          {formatCurrency(item.originalPrice!)}
                        </span>
                      )}
                      {(item.variantSku || item.sku) && (
                        <span className="ml-2 font-mono text-[10px] text-neutral-400">
                          SKU: {item.variantSku || item.sku}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
                <span className="font-bold text-neutral-900 dark:text-white tabular-nums shrink-0">
                  {formatCurrency(lineSubtotal)}
                </span>
              </div>
            );
          })}
        </div>

        <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-1.5 text-xs text-neutral-500">
          <div className="flex justify-between">
            <span>Merchandise Subtotal</span>
            <span className="tabular-nums font-semibold text-neutral-900 dark:text-white">
              {formatCurrency(order.subtotal)}
            </span>
          </div>

          {order.discount > 0 && (
            <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
              <span>
                {order.couponCode
                  ? `Coupon Discount (${order.couponCode})`
                  : order.appliedOfferTitle || 'Promotional Discount'}
              </span>
              <span className="tabular-nums font-semibold">-{formatCurrency(order.discount)}</span>
            </div>
          )}

          <div className="flex justify-between">
            <span>{order.deliveryType === 'delivery' ? 'Delivery Charge' : 'Pickup Fee'}</span>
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

          <div className="flex justify-between text-base font-bold text-neutral-900 dark:text-white pt-3 border-t border-neutral-100 dark:border-neutral-800">
            <span>Final Order Amount</span>
            <span className="tabular-nums">{formatCurrency(order.totalAmount)}</span>
          </div>
        </div>
      </div>

      {/* Required Confirmation Actions */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <Link
          to={`/customer/orders/${order._id}/track`}
          className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-md transition-colors flex items-center gap-1.5"
        >
          Track Order Live <ArrowRight className="w-4 h-4" />
        </Link>
        <Link
          to="/customer/orders"
          className="px-6 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-neutral-900 dark:text-white font-semibold text-xs transition-colors"
        >
          View My Orders
        </Link>
        <Link
          to="/businesses"
          className="px-6 py-2.5 rounded-xl bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs transition-colors"
        >
          Continue Shopping
        </Link>
      </div>
    </div>
  );
};
