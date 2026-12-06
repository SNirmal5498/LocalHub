import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Order } from '../types/index.js';
import {
  ShoppingBag,
  ArrowRight,
  Store,
  Truck,
  RotateCcw,
  Search,
  AlertCircle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Clock,
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';
import {
  formatPaymentGatewayStatusLabel,
  formatPaymentMethodLabel,
  getCustomerOrderStatusLabel,
  getOrderStatusBadgeClasses,
  getPaymentGatewayStatusBadgeClasses,
  getPaymentStatusBadgeClasses,
} from '../utils/orderDisplay.js';
import {
  getCancellationStatusBadgeClasses,
  getRefundStatusBadgeClasses,
} from '../components/orders/CancellationRefundReviewPanel.js';
import {
  getDeliveryFailureBadgeClasses,
  getDeliveryFailureStatusLabel,
} from '../components/orders/DeliveryFailurePanel.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import {
  ReorderStoreConflictModal,
  ReorderSummaryBanner,
  useOrderReorder,
} from '../components/orders/ReorderControls.js';

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'Pending', label: 'Pending' },
  { value: 'Confirmed', label: 'Confirmed' },
  { value: 'Processing', label: 'Processing' },
  { value: 'Ready for Pickup', label: 'Ready for Pickup' },
  { value: 'Out for Delivery', label: 'Out for Delivery' },
  { value: 'Delivered', label: 'Delivered' },
  { value: 'Cancelled', label: 'Cancelled' },
  { value: 'Rejected', label: 'Rejected' },
];

export const CustomerOrdersPage: React.FC = () => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('all');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const limit = 10;

  const [pagination, setPagination] = useState<{
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPrevPage: boolean;
  }>({
    total: 0,
    page: 1,
    limit,
    totalPages: 1,
    hasNextPage: false,
    hasPrevPage: false,
  });

  const {
    reorderingOrderId,
    reorderConflict,
    reorderFeedback,
    executeReorder,
    dismissConflict,
    clearReorderFeedback,
  } = useOrderReorder();

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getMyOrders({
        page,
        limit,
        status: statusFilter,
        deliveryType: fulfillmentFilter,
        q: appliedSearch.trim() || undefined,
      });
      if (res.success && Array.isArray(res.data)) {
        setOrders(res.data);
        if (res.pagination) {
          setPagination(res.pagination);
        } else {
          setPagination({
            total: res.data.length,
            page: 1,
            limit,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          });
        }
      } else {
        setError(res.message || 'Unable to load your order history.');
      }
    } catch (err: any) {
      setError(err?.message || 'Network error while loading your order history.');
    } finally {
      setLoading(false);
    }
  }, [page, limit, statusFilter, fulfillmentFilter, appliedSearch]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const resetFilters = () => {
    setStatusFilter('all');
    setFulfillmentFilter('all');
    setSearchInput('');
    setAppliedSearch('');
    setPage(1);
  };

  const hasActiveFilters =
    statusFilter !== 'all' || fulfillmentFilter !== 'all' || Boolean(appliedSearch);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
            My Orders
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 mt-1">
            Review past receipts, check current status, or reorder from local stores
          </p>
        </div>
        <Link
          to="/businesses"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline w-fit"
        >
          Browse Local Stores <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {/* Filters & Search Bar */}
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xs">
        <form onSubmit={handleSearchSubmit} className="flex-1 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search order # or store name..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-semibold text-xs hover:bg-amber-500 hover:text-black transition-colors shrink-0"
          >
            Search
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by order status"
            value={statusFilter}
            onChange={e => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
          >
            {STATUS_FILTER_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by fulfilment type"
            value={fulfillmentFilter}
            onChange={e => {
              setFulfillmentFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
          >
            <option value="all">All Fulfilment</option>
            <option value="delivery">Delivery</option>
            <option value="pickup">In-Store Pickup</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Reorder Feedback Banner */}
      <ReorderSummaryBanner
        summary={null}
        feedback={reorderFeedback}
        onDismiss={clearReorderFeedback}
      />

      {error && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOrders()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-800 font-bold text-[11px]"
          >
            <RefreshCw className="w-3 h-3" /> Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading your orders...</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-4">
          <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <ShoppingBag className="w-8 h-8" />
          </div>
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {hasActiveFilters ? 'No matching orders found' : 'No orders yet.'}
            </h3>
            <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
              {hasActiveFilters
                ? 'Try clearing or adjusting your order status, fulfilment, or search filter.'
                : 'Explore your neighbourhood shops and artisan stores to place your first order.'}
            </p>
          </div>
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-block px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-xs transition-colors"
            >
              Clear Filters
            </button>
          ) : (
            <Link
              to="/businesses"
              className="inline-block px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-xs transition-colors"
            >
              Explore Local Stores
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="text-[11px] font-semibold text-neutral-500 flex items-center justify-between">
            <span>
              Showing {orders.length} of {pagination.total} order
              {pagination.total === 1 ? '' : 's'} (newest first)
            </span>
          </div>

          {orders.map(order => {
            const unitCount =
              order.itemCount ??
              order.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0);
            const productCount = order.productCount ?? order.items.length;
            const thumbSrc = order.previewImage || order.items[0]?.image || '';
            const createdStr = new Date(order.createdAt).toLocaleString('en-IN', {
              dateStyle: 'medium',
              timeStyle: 'short',
            });
            const isReordering = reorderingOrderId === order._id;

            return (
              <div
                key={order._id}
                className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 sm:p-6 hover:border-neutral-300 dark:hover:border-neutral-700 transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs"
              >
                <div className="flex items-start gap-4 min-w-0">
                  <ImageWithFallback
                    src={thumbSrc}
                    alt={order.businessName}
                    className="w-16 h-16 rounded-2xl object-cover shrink-0 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200/80 dark:border-neutral-700"
                  />

                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-neutral-500 dark:text-neutral-400">
                        #{order.orderNumber}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getOrderStatusBadgeClasses(
                          order.orderStatus
                        )}`}
                      >
                        {getCustomerOrderStatusLabel(order.orderStatus, order.deliveryType)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${getPaymentStatusBadgeClasses(
                          order.paymentStatus
                        )}`}
                      >
                        {formatPaymentMethodLabel(order.paymentMethod)} · {order.paymentStatus}
                      </span>
                      {order.paymentMethod === 'online' &&
                        order.paymentStatus === 'pending' &&
                        order.paymentGateway?.status &&
                        order.paymentGateway.status !== 'pending' && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${getPaymentGatewayStatusBadgeClasses(
                              order.paymentGateway.status
                            )}`}
                          >
                            Gateway: {formatPaymentGatewayStatusLabel(order.paymentGateway.status)}
                          </span>
                        )}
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
                      {Number(order.refundedAmount || 0) > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          Refunded {formatCurrency(order.refundedAmount || 0)}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-[10px] font-semibold text-neutral-700 dark:text-neutral-300">
                        {order.deliveryType === 'delivery' ? (
                          <>
                            <Truck className="w-3 h-3 text-amber-500" /> Delivery
                          </>
                        ) : (
                          <>
                            <Store className="w-3 h-3 text-amber-500" /> Pickup
                          </>
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <h3 className="font-bold text-base text-neutral-900 dark:text-white truncate">
                        {order.businessName}
                      </h3>
                      <span className="text-[11px] text-neutral-400 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {createdStr}
                        {order.lastStatusUpdateAt &&
                          order.lastStatusUpdateAt !== order.createdAt ? (
                          <span>
                            · Updated{' '}
                            {new Date(order.lastStatusUpdateAt).toLocaleString('en-IN', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}
                          </span>
                        ) : null}
                      </span>
                    </div>

                    <p className="text-xs text-neutral-500 line-clamp-1">
                      <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                        {productCount} product{productCount === 1 ? '' : 's'} ({unitCount} unit
                        {unitCount === 1 ? '' : 's'})
                      </span>{' '}
                      ·{' '}
                      {order.items
                        .map(
                          i =>
                            `${i.quantity}x ${i.name}${i.variantName ? ` (${i.variantName})` : ''}`
                        )
                        .join(', ')}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap sm:flex-nowrap lg:flex-col items-center lg:items-end justify-between border-t lg:border-t-0 pt-3 lg:pt-0 border-neutral-100 dark:border-neutral-800 gap-3 shrink-0">
                  <div className="text-left lg:text-right">
                    <span className="text-[10px] uppercase tracking-wider text-neutral-400 block">
                      Order Total
                    </span>
                    <span className="text-base font-black text-neutral-900 dark:text-white tabular-nums">
                      {formatCurrency(order.totalAmount)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(reorderingOrderId)}
                      onClick={() => void executeReorder(order, false)}
                      className="px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 font-bold text-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${isReordering ? 'animate-spin' : ''}`} />
                      {isReordering ? 'Reordering...' : 'Reorder'}
                    </button>

                    <Link
                      to={
                        ['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)
                          ? `/customer/orders/${order._id}`
                          : `/customer/orders/${order._id}/track`
                      }
                      className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-semibold text-xs hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 dark:hover:text-black transition-colors flex items-center gap-1.5"
                    >
                      {['Completed', 'Cancelled', 'Rejected'].includes(order.orderStatus)
                        ? 'View Details'
                        : 'Track Order'}{' '}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            );
          })}

          {/* Pagination Controls */}
          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-4 border-t border-neutral-200/80 dark:border-neutral-800 text-xs">
              <button
                type="button"
                disabled={!pagination.hasPrevPage || loading}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold text-neutral-700 dark:text-neutral-300 disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                <ChevronLeft className="w-4 h-4" /> Previous
              </button>
              <span className="font-semibold text-neutral-600 dark:text-neutral-400">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={!pagination.hasNextPage || loading}
                onClick={() => setPage(p => p + 1)}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 font-semibold text-neutral-700 dark:text-neutral-300 disabled:opacity-40 hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                Next <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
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
