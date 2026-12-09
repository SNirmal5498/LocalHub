import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext, useSearchParams } from 'react-router-dom';
import { api } from '../../services/api.js';
import {
  Business,
  DeliveryPersonnelMember,
  Order,
  OrderSummaryCounts,
  PaginationMeta,
} from '../../types/index.js';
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
import { MerchantOrderDetailModal } from '../../components/business/MerchantOrderDetailModal.js';
import {
  formatPickupLocationAddress,
  getVerifiedDeliveryInstructions,
  getVerifiedPickupInstructions,
} from '../../utils/pickupDisplay.js';
import {
  getCancellationStatusBadgeClasses,
  getRefundStatusBadgeClasses,
} from '../../components/orders/CancellationRefundReviewPanel.js';
import {
  getDeliveryFailureBadgeClasses,
  getDeliveryFailureStatusLabel,
} from '../../components/orders/DeliveryFailurePanel.js';
import { ImageWithFallback } from '../../components/common/ImageWithFallback.js';
import {
  ShoppingBag,
  Phone,
  CheckCircle2,
  Clock,
  Truck,
  Store,
  AlertCircle,
  Search,
  RefreshCw,
  Eye,
  XCircle,
  Package,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
} from 'lucide-react';

const EMPTY_SUMMARY: OrderSummaryCounts = {
  totalOrders: 0,
  newOrders: 0,
  processingOrders: 0,
  readyForPickupOrders: 0,
  readyForDeliveryOrders: 0,
  outForDeliveryOrders: 0,
  completedOrders: 0,
  cancelledOrders: 0,
  rejectedOrders: 0,
};

export const BusinessOrdersPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const [orders, setOrders] = useState<Order[]>([]);
  const [deliveryPersonnel, setDeliveryPersonnel] = useState<DeliveryPersonnelMember[]>([]);
  const [summaryCounts, setSummaryCounts] = useState<OrderSummaryCounts>(EMPTY_SUMMARY);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>(() => searchParams.get('status') || 'all');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>('all');
  const [deliveryFilter, setDeliveryFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [sortBy, setSortBy] = useState<string>('newest');
  const [page, setPage] = useState<number>(1);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [rejectTargetOrder, setRejectTargetOrder] = useState<Order | null>(null);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [rejectError, setRejectError] = useState<string | null>(null);

  const [completeConfirmTarget, setCompleteConfirmTarget] = useState<Order | null>(null);
  const [handoverNote, setHandoverNote] = useState<string>('');
  const [pickupOtpInput, setPickupOtpInput] = useState<string>('');
  const [completeConfirmError, setCompleteConfirmError] = useState<string | null>(null);
  const [completeConfirmBusy, setCompleteConfirmBusy] = useState<boolean>(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadOrders = useCallback(
    async (silent = false) => {
      if (!business?._id) return;
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      const dateFromIso = dateFrom ? new Date(`${dateFrom}T00:00:00`).toISOString() : undefined;
      const dateToIso = dateTo ? new Date(`${dateTo}T23:59:59.999`).toISOString() : undefined;

      const isIssueFilter = statusFilter === 'Delivery Issues';
      const res = await api.getBusinessOrders(business._id, {
        status: isIssueFilter ? undefined : statusFilter,
        deliveryFailureStatus: isIssueFilter ? 'issues' : undefined,
        paymentStatus: paymentFilter,
        paymentMethod: paymentMethodFilter,
        deliveryType: deliveryFilter,
        q: debouncedSearch || undefined,
        dateFrom: dateFromIso,
        dateTo: dateToIso,
        sort: sortBy,
        page,
        limit: 10,
      });

      if (res.success && Array.isArray(res.data)) {
        setOrders(res.data);
        if (res.summaryCounts) setSummaryCounts(res.summaryCounts);
        setPagination(res.pagination || null);
        setSelectedOrder(prev => {
          if (!prev) return null;
          const fresh = res.data.find((o: Order) => o._id === prev._id);
          return fresh || prev;
        });
      } else {
        setOrders([]);
        setError(res.message || 'Unable to load orders for this business.');
      }

      setLoading(false);
      setRefreshing(false);
    },
    [business?._id, statusFilter, paymentFilter, paymentMethodFilter, deliveryFilter, debouncedSearch, dateFrom, dateTo, sortBy, page]
  );

  useEffect(() => {
    loadOrders(false);
  }, [loadOrders]);

  useEffect(() => {
    const deepOrderId = searchParams.get('orderId');
    if (!deepOrderId || !business?._id) return;
    const localMatch = orders.find(o => o._id === deepOrderId);
    if (localMatch) {
      setSelectedOrder(localMatch);
      return;
    }
    let cancelled = false;
    api.getOrderById(deepOrderId).then((res: any) => {
      if (!cancelled && res.success && res.data && String(res.data.business?._id || res.data.business) === String(business._id)) {
        setSelectedOrder(res.data);
      }
    }).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [searchParams, orders, business?._id]);

  useEffect(() => {
    if (!business?._id) return;
    let cancelled = false;
    api.getDeliveryPersonnel(business._id).then((res) => {
      if (!cancelled && res.success && Array.isArray(res.data)) {
        setDeliveryPersonnel(res.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [business?._id]);

  // Lightweight polling while tab is visible and no confirmation dialog is open
  useEffect(() => {
    const interval = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        !rejectTargetOrder &&
        !completeConfirmTarget
      ) {
        loadOrders(true);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [loadOrders, rejectTargetOrder, completeConfirmTarget]);

  const syncUpdatedOrder = async (updatedOrder: Order, feedback: string) => {
    setOrders(prev => prev.map(o => (o._id === updatedOrder._id ? updatedOrder : o)));
    setSelectedOrder(prev => (prev && prev._id === updatedOrder._id ? updatedOrder : prev));
    setSuccessMsg(feedback);
    await loadOrders(true);
  };

  const executeAction = async (order: Order, action: MerchantOrderAction) => {
    if (action.type === 'reject') {
      setRejectTargetOrder(order);
      setRejectReason('');
      setRejectError(null);
      return;
    }

    if (action.targetStatus === 'Completed') {
      setHandoverNote('');
      setPickupOtpInput('');
      setCompleteConfirmError(null);
      setCompleteConfirmTarget(order);
      return;
    }

    setBusyOrderId(order._id);
    setError(null);
    setSuccessMsg(null);

    const res =
      action.type === 'accept'
        ? await api.acceptOrder(order._id)
        : await api.updateOrderStatus(order._id, action.targetStatus);

    setBusyOrderId(null);

    if (res.success && res.data) {
      await syncUpdatedOrder(
        res.data as Order,
        `Order #${order.orderNumber} updated to ${getContextualOrderStatusLabel(
          action.targetStatus,
          order.deliveryType
        )}.`
      );
    } else {
      setError(res.message || 'Unable to update order status.');
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTargetOrder) return;

    const cleanReason = rejectReason.trim();
    if (cleanReason.length < 3) {
      setRejectError('Please provide a clear rejection reason (at least 3 characters).');
      return;
    }

    setBusyOrderId(rejectTargetOrder._id);
    setRejectError(null);
    setError(null);

    const res = await api.rejectOrder(rejectTargetOrder._id, cleanReason);
    setBusyOrderId(null);

    if (res.success && res.data) {
      const targetOrderNumber = rejectTargetOrder.orderNumber;
      setRejectTargetOrder(null);
      setRejectReason('');
      await syncUpdatedOrder(
        res.data as Order,
        `Order #${targetOrderNumber} rejected and eligible stock restored.`
      );
    } else {
      setRejectError(res.message || 'Failed to reject order.');
    }
  };

  const handleConfirmComplete = async () => {
    if (!completeConfirmTarget || completeConfirmBusy) return;
    const order = completeConfirmTarget;
    const trimmedNote = handoverNote.trim();
    const trimmedOtp = pickupOtpInput.trim();

    if (order.deliveryType === 'pickup' && !/^\d{6}$/.test(trimmedOtp)) {
      setCompleteConfirmError('Please enter the customer’s 6-digit numeric Pickup OTP.');
      return;
    }

    setCompleteConfirmBusy(true);
    setCompleteConfirmError(null);
    setBusyOrderId(order._id);
    setError(null);
    setSuccessMsg(null);

    const res =
      order.deliveryType === 'pickup'
        ? await api.verifyPickupOtp(order._id, {
          otp: trimmedOtp,
          ...(trimmedNote ? { note: trimmedNote } : {}),
        })
        : await api.completeDeliveryHandover(order._id, trimmedNote || 'Delivery confirmed completed');
    setBusyOrderId(null);
    setCompleteConfirmBusy(false);

    if (res.success && res.data) {
      setCompleteConfirmTarget(null);
      setHandoverNote('');
      setPickupOtpInput('');
      setCompleteConfirmError(null);
      await syncUpdatedOrder(
        res.data as Order,
        order.deliveryType === 'pickup'
          ? `Order #${order.orderNumber} Pickup OTP verified and completed.`
          : `Order #${order.orderNumber} marked as Completed.`
      );
    } else if (order.deliveryType === 'pickup') {
      setCompleteConfirmError(res.message || 'Unable to verify Pickup OTP.');
      await loadOrders(true);
    } else {
      setCompleteConfirmTarget(null);
      setHandoverNote('');
      setError(res.message || 'Unable to complete order.');
    }
  };

  const handleRecordProgress = async (orderId: string, note: string): Promise<boolean> => {
    setError(null);
    const res = await api.addOrderProgressNote(orderId, note, true);
    if (res.success && res.data) {
      await syncUpdatedOrder(res.data as Order, 'Fulfilment progress update saved.');
      return true;
    }
    setError(res.message || 'Failed to save progress note.');
    return false;
  };

  const handleConfirmOfflinePayment = async (
    orderId: string,
    reference: string,
    reason: string,
    collectedAmount?: number
  ): Promise<boolean> => {
    setError(null);
    const res = await api.confirmOrderPayment(orderId, reference, reason, {
      ...(collectedAmount !== undefined ? { collectedAmount } : {}),
    });
    if (res.success && res.data) {
      await syncUpdatedOrder(res.data as Order, 'Offline payment verified and marked Paid.');
      return true;
    }
    setError(res.message || 'Failed to confirm payment.');
    return false;
  };

  const handleUpdatePaymentOutcome = async (
    orderId: string,
    targetStatus: 'failed' | 'refunded',
    reason: string
  ): Promise<boolean> => {
    setError(null);
    const res = await api.updateOrderPaymentOutcome(orderId, targetStatus, reason);
    if (res.success && res.data) {
      await syncUpdatedOrder(res.data as Order, `Payment status recorded as ${targetStatus}.`);
      return true;
    }
    setError(res.message || 'Failed to update payment outcome.');
    return false;
  };

  const resetFilters = () => {
    setStatusFilter('all');
    setPaymentFilter('all');
    setPaymentMethodFilter('all');
    setDeliveryFilter('all');
    setSearchInput('');
    setDebouncedSearch('');
    setDateFrom('');
    setDateTo('');
    setSortBy('newest');
    setPage(1);
  };

  const hasActiveFilters =
    statusFilter !== 'all' ||
    paymentFilter !== 'all' ||
    paymentMethodFilter !== 'all' ||
    deliveryFilter !== 'all' ||
    Boolean(debouncedSearch) ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    sortBy !== 'newest';

  const summaryCards = [
    {
      key: 'all',
      label: 'Total Orders',
      value: summaryCounts.totalOrders,
      icon: ShoppingBag,
      tone: 'text-neutral-900 dark:text-white',
    },
    {
      key: 'Pending',
      label: 'New Orders',
      value: summaryCounts.newOrders,
      icon: Clock,
      tone: 'text-amber-600 dark:text-amber-400',
    },
    {
      key: 'Processing',
      label: 'Processing',
      value: summaryCounts.processingOrders,
      icon: Package,
      tone: 'text-sky-600 dark:text-sky-400',
    },
    {
      key: 'Ready for Pickup',
      label: 'Ready for Pickup',
      value: summaryCounts.readyForPickupOrders,
      sub:
        summaryCounts.readyForDeliveryOrders > 0
          ? `+${summaryCounts.readyForDeliveryOrders} dispatch ready`
          : undefined,
      icon: Store,
      tone: 'text-indigo-600 dark:text-indigo-400',
    },
    {
      key: 'Out for Delivery',
      label: 'Out for Delivery',
      value: summaryCounts.outForDeliveryOrders,
      icon: Truck,
      tone: 'text-indigo-600 dark:text-indigo-400',
    },
    {
      key: 'Completed',
      label: 'Completed',
      value: summaryCounts.completedOrders,
      icon: CheckCircle2,
      tone: 'text-emerald-600 dark:text-emerald-400',
    },
    {
      key: 'Cancelled',
      label: 'Cancelled',
      value: summaryCounts.cancelledOrders,
      sub: summaryCounts.rejectedOrders > 0 ? `${summaryCounts.rejectedOrders} rejected` : undefined,
      icon: XCircle,
      tone: 'text-red-600 dark:text-red-400',
    },
  ];

  const statusTabs = [
    { id: 'all', label: 'All Orders' },
    { id: 'Pending', label: `New (${summaryCounts.newOrders})` },
    { id: 'Processing', label: `Processing (${summaryCounts.processingOrders})` },
    { id: 'Accepted', label: 'Accepted' },
    { id: 'Preparing', label: 'Preparing' },
    { id: 'Ready for Pickup', label: `Ready for Pickup (${summaryCounts.readyForPickupOrders})` },
    { id: 'Ready for Dispatch', label: `Ready for Dispatch (${summaryCounts.readyForDeliveryOrders})` },
    { id: 'Ready', label: 'All Ready' },
    { id: 'Out for Delivery', label: 'Out for Delivery' },
    { id: 'Delivery Issues', label: 'Delivery Issues' },
    { id: 'Completed', label: 'Completed' },
    { id: 'Cancelled', label: 'Cancelled' },
    { id: 'Rejected', label: `Rejected (${summaryCounts.rejectedOrders})` },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Order Management
          </h1>
          <p className="text-xs text-neutral-500">
            Accept incoming orders, coordinate pickup and delivery fulfilment, and monitor live status timelines for {business.name}
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadOrders(true)}
          disabled={refreshing || loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* 7 Real-Time DB Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {summaryCards.map(card => {
          const Icon = card.icon;
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setStatusFilter(card.key);
                setPage(1);
              }}
              className={`text-left p-3.5 rounded-2xl border transition-all ${active
                ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/25 shadow-xs'
                : 'border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:border-neutral-300 dark:hover:border-neutral-700'
                }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-neutral-500 truncate">{card.label}</span>
                <Icon className={`w-3.5 h-3.5 shrink-0 ${card.tone}`} />
              </div>
              <div className={`text-xl font-black tabular-nums ${card.tone}`}>{card.value}</div>
              {card.sub && <div className="text-[10px] text-neutral-400 mt-0.5 truncate">{card.sub}</div>}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {successMsg}
          </span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-[11px] underline opacity-70 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search, Filters & Sort Controls */}
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
          <div className="lg:col-span-4 relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search Order #, customer, phone, item, or SKU..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <select
            value={paymentFilter}
            onChange={e => {
              setPaymentFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by payment status"
            className="lg:col-span-2 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          >
            <option value="all">All Payment Statuses</option>
            <option value="pending">Pending Collection / Unpaid</option>
            <option value="paid">Paid / Collected</option>
            <option value="failed">Failed</option>
            <option value="refunded">Refunded</option>
          </select>

          <select
            value={paymentMethodFilter}
            onChange={e => {
              setPaymentMethodFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by payment method"
            className="lg:col-span-2 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          >
            <option value="all">All Methods</option>
            <option value="cod">Cash on Delivery (COD)</option>
            <option value="pay_at_store">Pay at Store</option>
            <option value="online">Online Payment</option>
          </select>

          <select
            value={deliveryFilter}
            onChange={e => {
              setDeliveryFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by fulfilment method"
            className="lg:col-span-2 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          >
            <option value="all">All Fulfilment</option>
            <option value="pickup">Pickup Only</option>
            <option value="delivery">Delivery Only</option>
          </select>

          <input
            type="date"
            value={dateFrom}
            onChange={e => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            aria-label="Start date"
            className="lg:col-span-1 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          />

          <input
            type="date"
            value={dateTo}
            onChange={e => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            aria-label="End date"
            className="lg:col-span-1 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          />

          <select
            value={sortBy}
            onChange={e => {
              setSortBy(e.target.value);
              setPage(1);
            }}
            aria-label="Sort orders"
            className="lg:col-span-2 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="oldest">Sort: Oldest First</option>
            <option value="amount_desc">Sort: Highest Value</option>
            <option value="amount_asc">Sort: Lowest Value</option>
          </select>
        </div>

        {/* Status Tabs + Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {statusTabs.map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${statusFilter === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                  : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                  }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline shrink-0"
            >
              <SlidersHorizontal className="w-3 h-3" /> Clear Filters
            </button>
          )}
        </div>
      </div>

      {/* Orders Listing */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading store orders...</p>
        </div>
      ) : orders.length === 0 ? (
        <div className="py-16 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3">
          <ShoppingBag className="w-8 h-8 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            {hasActiveFilters ? 'No orders match these filters.' : 'No orders yet.'}
          </h3>
          <p className="text-xs text-neutral-500">
            {hasActiveFilters
              ? 'Try widening your date range, clearing search keywords, or resetting status filters.'
              : 'New customer orders placed at your storefront will appear here automatically.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map(order => {
            const actions = getMerchantOrderActions(order);
            const rejectionReason = getLatestRejectionReason(order);
            const isBusy = busyOrderId === order._id;

            return (
              <div
                key={order._id}
                className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 space-y-4 shadow-xs"
              >
                {/* Header Row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-100 dark:border-neutral-800 pb-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono font-bold text-sm text-neutral-900 dark:text-white">
                      #{order.orderNumber}
                    </span>
                    <span className="text-neutral-300 dark:text-neutral-700">·</span>
                    <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                      {order.customerName}
                    </span>
                    <a
                      href={`tel:${order.phone}`}
                      className="text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 font-medium"
                    >
                      <Phone className="w-3 h-3" /> {order.phone}
                    </a>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-neutral-500">
                    <span>Placed {new Date(order.createdAt).toLocaleString()}</span>
                    {order.lastStatusUpdateAt && (
                      <span className="text-[11px] text-neutral-400">
                        · Updated {new Date(order.lastStatusUpdateAt).toLocaleString()}
                      </span>
                    )}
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
                      {formatPaymentMethodLabel(order.paymentMethod)} · {order.paymentStatus}
                    </span>
                    {order.cancellationRequest?.status && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getCancellationStatusBadgeClasses(
                          order.cancellationRequest.status
                        )}`}
                      >
                        Cancel: {order.cancellationRequest.status}
                      </span>
                    )}
                    {order.refundRequest?.status && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getRefundStatusBadgeClasses(
                          order.refundRequest.status
                        )}`}
                      >
                        Refund: {order.refundRequest.status}
                      </span>
                    )}
                    {order.deliveryFailure?.status && order.deliveryFailure.status !== 'none' && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getDeliveryFailureBadgeClasses(
                          order.deliveryFailure.status
                        )}`}
                      >
                        {getDeliveryFailureStatusLabel(order.deliveryFailure.status)}
                      </span>
                    )}
                    {order.deliveryType === 'pickup' && order.pickupOtp?.status && (
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${order.pickupOtp.status === 'verified'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                          : order.pickupOtp.status === 'locked'
                            ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                            : order.pickupOtp.status === 'expired'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                          }`}
                      >
                        {order.pickupOtp.status === 'verified'
                          ? 'OTP Verified'
                          : order.pickupOtp.status === 'locked'
                            ? 'OTP Locked'
                            : order.pickupOtp.status === 'expired'
                              ? 'OTP Expired'
                              : 'OTP Active'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Items & Logistics Grid */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 text-xs">
                  <div className="md:col-span-7 space-y-2">
                    <span className="text-[11px] font-bold text-neutral-400 uppercase tracking-wider block">
                      Ordered Items ({order.items.reduce((s, i) => s + Number(i.quantity || 1), 0)})
                    </span>
                    <ul className="space-y-2">
                      {order.items.map((item, idx) => {
                        const skuVal = item.variantSku || item.sku;
                        const variantLabel =
                          item.variantOptions && Object.keys(item.variantOptions).length > 0
                            ? Object.entries(item.variantOptions)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(' · ')
                            : item.variantName;

                        return (
                          <li key={idx} className="flex items-center justify-between gap-2 text-neutral-700 dark:text-neutral-300">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <ImageWithFallback
                                src={item.image}
                                alt={item.name}
                                className="w-9 h-9 rounded-lg object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                              />
                              <div className="min-w-0">
                                <span className="block truncate">
                                  <span className="font-bold text-neutral-900 dark:text-white">{item.quantity}x</span>{' '}
                                  {item.name}
                                </span>
                                {(variantLabel || skuVal) && (
                                  <span className="block text-[11px] text-amber-600 dark:text-amber-400 truncate">
                                    {variantLabel}
                                    {skuVal ? `${variantLabel ? ' · ' : ''}SKU: ${skuVal}` : ''}
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="font-mono tabular-nums shrink-0 text-neutral-900 dark:text-white font-semibold">
                              {formatCurrency(item.price * item.quantity)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>

                    {rejectionReason && (
                      <div className="p-2.5 rounded-xl bg-red-50/70 dark:bg-red-950/20 text-[11px] text-red-700 dark:text-red-300">
                        <strong>Reason:</strong> {rejectionReason}
                      </div>
                    )}

                    {order.notes && (
                      <div className="p-2 rounded-lg bg-neutral-50 dark:bg-neutral-800/50 text-[11px] text-neutral-600 dark:text-neutral-400 italic">
                        Notes: &quot;{order.notes}&quot;
                      </div>
                    )}
                  </div>

                  {/* Fulfilment & Order Total */}
                  <div className="md:col-span-5 space-y-2 border-t md:border-t-0 md:border-l border-neutral-100 dark:border-neutral-800 pt-3 md:pt-0 md:pl-4">
                    <div className="flex items-center gap-1.5 text-neutral-900 dark:text-white font-semibold">
                      {order.deliveryType === 'delivery' ? (
                        <Truck className="w-4 h-4 text-amber-500" />
                      ) : (
                        <Store className="w-4 h-4 text-amber-500" />
                      )}
                      <span className="capitalize">{order.deliveryType} Fulfilment</span>
                    </div>

                    {order.deliveryType === 'delivery' ? (
                      <div className="space-y-1 text-[11px] text-neutral-500">
                        {order.deliveryAddress ? (
                          <p>
                            {order.deliveryAddress.fullName ? `${order.deliveryAddress.fullName} · ` : ''}
                            {[order.deliveryAddress.street, order.deliveryAddress.city, order.deliveryAddress.postalCode]
                              .filter(Boolean)
                              .join(', ')}
                          </p>
                        ) : (
                          <p>Delivery order (address attached)</p>
                        )}
                        {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot) && (
                          <p className="text-sky-700 dark:text-sky-300 font-medium line-clamp-2">
                            Delivery note: {getVerifiedDeliveryInstructions(order.deliveryDispatchSnapshot)}
                          </p>
                        )}
                        {order.deliveryFulfillmentMode === 'third_party' ? (
                          <p className="text-sky-700 dark:text-sky-300 font-medium">
                            Partner: {order.thirdPartyDelivery?.providerLabel || 'Third-Party Courier'} (
                            {order.thirdPartyDelivery?.status || 'requested'})
                            {order.thirdPartyDelivery?.trackingReference
                              ? ` · ${order.thirdPartyDelivery.trackingReference}`
                              : ''}
                          </p>
                        ) : (
                          <p className={order.deliveryAssignment ? 'text-emerald-700 dark:text-emerald-300 font-medium' : 'text-neutral-400'}>
                            {order.deliveryAssignment
                              ? `Assigned: ${order.deliveryAssignment.deliveryPersonName}`
                              : 'Delivery staff: Unassigned'}
                          </p>
                        )}
                        {order.outForDeliveryAt && (
                          <p className="text-sky-600 dark:text-sky-400">
                            Dispatched: {new Date(order.outForDeliveryAt).toLocaleString()}
                          </p>
                        )}
                        {order.deliveredAt && (
                          <p className="text-emerald-600 dark:text-emerald-400 font-medium">
                            Delivered: {new Date(order.deliveredAt).toLocaleString()}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1 text-[11px] text-neutral-500">
                        <p>
                          {formatPickupLocationAddress(order.pickupSnapshot) ||
                            'Counter pickup by customer'}
                        </p>
                        {getVerifiedPickupInstructions(order.pickupSnapshot) && (
                          <p className="text-amber-700 dark:text-amber-300 font-medium line-clamp-2">
                            Pickup note: {getVerifiedPickupInstructions(order.pickupSnapshot)}
                          </p>
                        )}
                        {order.readyForPickupAt && (
                          <p className="text-sky-600 dark:text-sky-400">
                            Ready: {new Date(order.readyForPickupAt).toLocaleString()}
                          </p>
                        )}
                        {order.pickedUpAt && (
                          <p className="text-emerald-600 dark:text-emerald-400 font-medium">
                            Picked up: {new Date(order.pickedUpAt).toLocaleString()}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="pt-2 flex justify-between font-bold text-sm text-neutral-900 dark:text-white border-t border-neutral-100 dark:border-neutral-800">
                      <span>Order Total:</span>
                      <span className="tabular-nums">{formatCurrency(order.totalAmount)}</span>
                    </div>
                  </div>
                </div>

                {/* Action Controls */}
                <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedOrder(order)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-semibold text-xs transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5 text-amber-500" />
                    View Full Details & Timeline
                  </button>

                  <div className="flex flex-wrap items-center gap-2">
                    {actions.map(action => (
                      <button
                        key={`${action.type}-${action.targetStatus}`}
                        type="button"
                        disabled={isBusy}
                        onClick={() => executeAction(order, action)}
                        className={`px-3.5 py-1.5 rounded-lg font-semibold text-xs transition-colors disabled:opacity-50 ${action.tone === 'emerald'
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : action.tone === 'red'
                            ? 'bg-red-100 hover:bg-red-200 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                            : action.tone === 'amber'
                              ? 'bg-amber-500 hover:bg-amber-600 text-black'
                              : 'bg-sky-600 hover:bg-sky-700 text-white'
                          }`}
                      >
                        {isBusy ? 'Updating...' : action.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Footer */}
      {pagination && pagination.totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-neutral-500">
          <span>
            Page <strong className="text-neutral-900 dark:text-white">{pagination.page}</strong> of{' '}
            <strong className="text-neutral-900 dark:text-white">{pagination.totalPages}</strong> ({pagination.total}{' '}
            orders)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!pagination.hasPrevPage || loading}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={!pagination.hasNextPage || loading}
              onClick={() => setPage(p => p + 1)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Detailed Order Drawer / Modal */}
      {selectedOrder && (
        <MerchantOrderDetailModal
          order={selectedOrder}
          deliveryPersonnel={deliveryPersonnel}
          busy={busyOrderId === selectedOrder._id}
          onClose={() => {
            setSelectedOrder(null);
            if (searchParams.has('orderId')) {
              const next = new URLSearchParams(searchParams);
              next.delete('orderId');
              setSearchParams(next, { replace: true });
            }
          }}
          onTriggerAction={executeAction}
          onRecordProgress={handleRecordProgress}
          onConfirmOfflinePayment={handleConfirmOfflinePayment}
          onUpdatePaymentOutcome={handleUpdatePaymentOutcome}
          onOrderUpdated={syncUpdatedOrder}
        />
      )}

      {/* Mandatory Rejection Reason Confirmation Dialog */}
      {rejectTargetOrder && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmReject}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Reject Order #{rejectTargetOrder.orderNumber}
              </h3>
              <XCircle className="w-5 h-5 text-red-500" />
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Rejecting this order notifies <strong>{rejectTargetOrder.customerName}</strong> immediately and restores reserved item stock once. A clear reason is required.
            </p>
            {rejectError && (
              <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs">
                {rejectError}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Rejection Reason *
              </label>
              <textarea
                rows={3}
                required
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                placeholder="e.g. Requested item batch damaged / Store closing early today"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRejectTargetOrder(null);
                  setRejectReason('');
                  setRejectError(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyOrderId === rejectTargetOrder._id}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs disabled:opacity-50"
              >
                {busyOrderId === rejectTargetOrder._id ? 'Rejecting...' : 'Confirm Reject Order'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Order Completion Confirmation Dialog */}
      {completeConfirmTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {completeConfirmTarget.deliveryType === 'pickup'
                ? `Verify Pickup OTP — Order #${completeConfirmTarget.orderNumber}`
                : `Complete Order #${completeConfirmTarget.orderNumber}?`}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {completeConfirmTarget.deliveryType === 'pickup'
                ? 'Enter the 6-digit Pickup OTP provided by the customer to verify handover. This does not automatically mark unpaid payments as paid.'
                : 'Confirm that this delivery order has been handed over to the customer. Marking completed does not automatically mark COD payment as paid.'}
            </p>
            {completeConfirmError && (
              <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs">
                {completeConfirmError}
              </div>
            )}
            {completeConfirmTarget.deliveryType === 'pickup' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                    6-Digit Customer Pickup OTP *
                  </label>
                  {completeConfirmTarget.pickupOtp && (
                    <span className="text-[10px] text-neutral-500">
                      Attempts left:{' '}
                      {completeConfirmTarget.pickupOtp.remainingAttempts ??
                        completeConfirmTarget.pickupOtp.maxAttempts ??
                        5}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={pickupOtpInput}
                  onChange={e =>
                    setPickupOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="Enter 6-digit OTP"
                  disabled={completeConfirmBusy}
                  className="w-full px-3 py-2 text-sm font-mono tracking-widest rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                {completeConfirmTarget.deliveryType === 'pickup'
                  ? 'Handover Note (Optional)'
                  : 'Completion Note (Optional)'}
              </label>
              <input
                type="text"
                maxLength={300}
                value={handoverNote}
                onChange={e => setHandoverNote(e.target.value)}
                disabled={completeConfirmBusy}
                placeholder={
                  completeConfirmTarget.deliveryType === 'pickup'
                    ? 'e.g. Verified Order ID & handed bags at counter'
                    : 'e.g. Delivered cleanly at door'
                }
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={completeConfirmBusy}
                onClick={() => {
                  setCompleteConfirmTarget(null);
                  setHandoverNote('');
                  setPickupOtpInput('');
                  setCompleteConfirmError(null);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-neutral-500 disabled:opacity-45"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  completeConfirmBusy ||
                  (completeConfirmTarget.deliveryType === 'pickup' &&
                    !/^\d{6}$/.test(pickupOtpInput.trim()))
                }
                onClick={handleConfirmComplete}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs disabled:opacity-45"
              >
                {completeConfirmBusy
                  ? 'Verifying...'
                  : completeConfirmTarget.deliveryType === 'pickup'
                    ? 'Verify OTP & Complete'
                    : 'Yes, Mark Completed'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
