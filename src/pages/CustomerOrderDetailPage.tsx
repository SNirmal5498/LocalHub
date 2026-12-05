import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Order } from '../types/index.js';
import { WriteReviewModal } from '../components/storefront/WriteReviewModal.js';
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
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';
import {
  formatOrderTimelineStepLabel,
  formatPaymentMethodLabel,
  getContextualOrderStatusLabel,
  getLatestRejectionReason,
  getPaymentStatusBadgeClasses,
} from '../utils/orderDisplay.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';

export const CustomerOrderDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const [order, setOrder] = useState<Order | null>(null);
  const [loading, setLoading] = useState(true);
  const [isWriteReviewOpen, setIsWriteReviewOpen] = useState(false);
  const [reviewTargetProduct, setReviewTargetProduct] = useState<{
    productId: string;
    productName: string;
    variantLabel?: string;
  } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [reviewSubmittedSuccess, setReviewSubmittedSuccess] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const loadOrder = async (silent = false) => {
    if (!id) return;
    if (silent) setRefreshing(true);
    try {
      const res = await api.getOrderById(id);
      if (res.success && res.data) {
        setOrder(res.data);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadOrder(false);
  }, [id]);

  // Poll lightweight updates every 15s while order is active so merchant updates appear smoothly
  useEffect(() => {
    if (!order || ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)) {
      return;
    }
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        loadOrder(true);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [id, order?.orderStatus]);

  const handleCancelOrder = async () => {
    if (!order) return;
    setShowCancelModal(false);
    setCancelling(true);
    setCancelError(null);

    const res = await api.cancelOrder(order._id);
    setCancelling(false);

    if (res.success && res.data) {
      setOrder(res.data);
    } else {
      setCancelError(res.message || 'Could not cancel order.');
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
      <div className="py-20 text-center space-y-4">
        <h2 className="text-lg font-bold text-neutral-900 dark:text-white">Order not found</h2>
        <Link to="/customer/orders" className="text-xs font-semibold text-amber-500 underline">
          Back to orders
        </Link>
      </div>
    );
  }

  const timelineSteps =
    order.deliveryType === 'delivery'
      ? ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed']
      : ['Pending', 'Accepted', 'Preparing', 'Ready', 'Completed'];
  const currentStepIndex = timelineSteps.indexOf(order.orderStatus);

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

      {cancelError && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{cancelError}</span>
        </div>
      )}

      {/* Main Status Timeline Card */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-8 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-100 dark:border-neutral-800 pb-6">
          <div>
            <span className="text-xs font-semibold text-neutral-500">Live Order Status</span>
            <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
              <h2 className="text-2xl font-black text-neutral-900 dark:text-white">
                {getContextualOrderStatusLabel(order.orderStatus, order.deliveryType)}
              </h2>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${getPaymentStatusBadgeClasses(
                  order.paymentStatus
                )}`}
              >
                {formatPaymentMethodLabel(order.paymentMethod)} · {order.paymentStatus}
              </span>
            </div>
          </div>

          {/* Action buttons based on status */}
          <div className="flex items-center gap-2">
            {order.orderStatus === 'Pending' && (
              <button
                onClick={() => setShowCancelModal(true)}
                disabled={cancelling}
                className="px-4 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors disabled:opacity-50"
              >
                {cancelling ? 'Cancelling...' : 'Cancel Order'}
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
          </div>
        </div>

        {/* Timeline Visualization */}
        {order.orderStatus !== 'Cancelled' && order.orderStatus !== 'Rejected' ? (
          <div className="space-y-4">
            <div className="relative">
              <div className="overflow-hidden h-2.5 mb-2 text-xs flex rounded-full bg-neutral-100 dark:bg-neutral-800">
                <div
                  style={{ width: `${Math.max(12, ((currentStepIndex + 1) / timelineSteps.length) * 100)}%` }}
                  className="shadow-none flex flex-col text-center whitespace-nowrap text-white justify-center bg-amber-500 transition-all duration-500"
                />
              </div>

              <div className="flex justify-between text-xs font-semibold text-neutral-400">
                {timelineSteps.map((step, idx) => (
                  <span
                    key={step}
                    className={idx <= currentStepIndex ? 'text-amber-500 font-bold' : ''}
                  >
                    {formatOrderTimelineStepLabel(step, order.deliveryType)}
                  </span>
                ))}
              </div>
            </div>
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
                      {getContextualOrderStatusLabel(h.newStatus, order.deliveryType)}
                    </strong>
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
                  {formatCurrency(item.price * item.quantity)}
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
          </div>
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
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
              Fulfillment Method: <span className="capitalize text-amber-500">{order.deliveryType}</span>
            </h3>

            {order.deliverySnapshot && (
              <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 text-[11px] space-y-1 text-neutral-600 dark:text-neutral-300">
                {order.deliverySnapshot.zoneName && (
                  <p className="font-bold text-neutral-900 dark:text-white">
                    Zone: {order.deliverySnapshot.zoneName}
                    {order.deliverySnapshot.distanceKm !== null &&
                    order.deliverySnapshot.distanceKm !== undefined
                      ? ` · ${order.deliverySnapshot.distanceKm} km`
                      : ''}
                  </p>
                )}
                {order.deliverySnapshot.estimatedDeliveryTime && (
                  <p>Estimated Time: {order.deliverySnapshot.estimatedDeliveryTime}</p>
                )}
                {order.deliverySnapshot.ruleDescription && (
                  <p className="text-neutral-500">{order.deliverySnapshot.ruleDescription}</p>
                )}
              </div>
            )}

            {order.deliveryAddress ? (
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
            ) : (
              <p className="text-xs text-neutral-500">
                Pickup directly at store counter. Show your order ID #{order.orderNumber}.
              </p>
            )}

            {order.notes && (
              <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 text-xs text-neutral-500">
                <span className="font-semibold block">Notes:</span>
                <p className="italic">"{order.notes}"</p>
              </div>
            )}
          </div>
        </div>
      </div>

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

      {/* Cancel Order Confirmation Modal */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              Cancel Order
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              Are you sure you want to cancel this pending order? This action cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
              >
                Keep Order
              </button>
              <button
                type="button"
                onClick={handleCancelOrder}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white transition-colors"
              >
                Confirm Cancellation
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
