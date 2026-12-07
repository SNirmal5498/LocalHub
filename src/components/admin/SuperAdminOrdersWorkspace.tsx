import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Eye,
  FilterX,
  Flag,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Store,
  Truck,
  XCircle,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  SuperAdminManagedOrderSummary,
  SuperAdminOrderListResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  SuperAdminOrderDetailModal,
  formatEffectivePaymentLabel,
  formatOfflineCollectionLabel,
  formatPaymentMethodLabel,
  getEffectivePaymentBadgeClasses,
  getOrderStatusBadgeClasses,
} from './SuperAdminOrderDetailModal.js';

interface FilterState {
  q: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  fulfilmentMethod: string;
  businessId: string;
  merchantId: string;
  range: string;
  startDate: string;
  endDate: string;
  minAmount: string;
  maxAmount: string;
  sort: string;
  escalatedOnly: boolean;
  page: number;
  limit: number;
}

const DEFAULT_FILTERS: FilterState = {
  q: '',
  orderStatus: 'all',
  paymentStatus: 'all',
  paymentMethod: 'all',
  fulfilmentMethod: 'all',
  businessId: 'all',
  merchantId: 'all',
  range: 'all',
  startDate: '',
  endDate: '',
  minAmount: '',
  maxAmount: '',
  sort: 'newest',
  escalatedOnly: false,
  page: 1,
  limit: 20,
};

function formatShortDate(value?: string): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const SuperAdminOrdersWorkspace: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [searchDraft, setSearchDraft] = useState('');
  const [data, setData] = useState<SuperAdminOrderListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(() => searchParams.get('orderId'));

  useEffect(() => {
    const paramId = searchParams.get('orderId');
    if (paramId) {
      setSelectedOrderId(paramId);
    }
  }, [searchParams]);

  // Debounce search input updates cleanly without spamming backend
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters((prev) => {
        if (prev.q === searchDraft.trim()) return prev;
        return { ...prev, q: searchDraft.trim(), page: 1 };
      });
    }, 280);
    return () => clearTimeout(timer);
  }, [searchDraft]);

  const fetchOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const effectiveRange =
        filters.range === 'custom' || filters.startDate || filters.endDate ? 'custom' : filters.range;
      const res = await api.getSuperAdminOrders({
        q: filters.q || undefined,
        orderStatus: filters.orderStatus,
        paymentStatus: filters.paymentStatus,
        paymentMethod: filters.paymentMethod,
        fulfilmentMethod: filters.fulfilmentMethod,
        businessId: filters.businessId,
        merchantId: filters.merchantId,
        range: effectiveRange,
        startDate: effectiveRange === 'custom' ? filters.startDate || undefined : undefined,
        endDate: effectiveRange === 'custom' ? filters.endDate || undefined : undefined,
        minAmount: filters.minAmount || undefined,
        maxAmount: filters.maxAmount || undefined,
        escalatedOnly: filters.escalatedOnly,
        sort: filters.sort,
        page: filters.page,
        limit: filters.limit,
      });
      if (res.success && res.data) {
        setData(res.data as SuperAdminOrderListResponse);
      } else {
        setError(res.message || 'Failed to load marketplace orders.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load marketplace orders.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  const hasActiveFilters = useMemo(() => {
    return (
      filters.q !== '' ||
      filters.orderStatus !== 'all' ||
      filters.paymentStatus !== 'all' ||
      filters.paymentMethod !== 'all' ||
      filters.fulfilmentMethod !== 'all' ||
      filters.businessId !== 'all' ||
      filters.merchantId !== 'all' ||
      filters.range !== 'all' ||
      filters.startDate !== '' ||
      filters.endDate !== '' ||
      filters.minAmount !== '' ||
      filters.maxAmount !== '' ||
      filters.escalatedOnly ||
      filters.sort !== 'newest'
    );
  }, [filters]);

  const handleClearFilters = () => {
    setSearchDraft('');
    setFilters(DEFAULT_FILTERS);
  };

  const summary = data?.summary || {
    totalOrders: 0,
    pendingOrders: 0,
    processingOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    awaitingPaymentOrders: 0,
    awaitingFulfilmentOrders: 0,
    escalatedOrders: 0,
    pendingCancellationRequests: 0,
    pendingRefundRequests: 0,
  };

  const orders: SuperAdminManagedOrderSummary[] = data?.orders || [];
  const pagination = data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 };
  const businesses = data?.filterOptions?.businesses || [];
  const merchants = data?.filterOptions?.merchants || [];

  const summaryCards = [
    {
      label: 'Total Orders',
      value: summary.totalOrders,
      icon: ShoppingBag,
      tone: 'text-neutral-900 dark:text-white',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.orderStatus === 'all' && filters.paymentStatus === 'all' && !filters.escalatedOnly,
      onClick: () =>
        setFilters((p) => ({
          ...p,
          orderStatus: 'all',
          paymentStatus: 'all',
          escalatedOnly: false,
          page: 1,
        })),
    },
    {
      label: 'Pending',
      value: summary.pendingOrders,
      icon: Clock,
      tone: 'text-amber-600 dark:text-amber-400',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.orderStatus === 'Pending',
      onClick: () => setFilters((p) => ({ ...p, orderStatus: 'Pending', paymentStatus: 'all', page: 1 })),
    },
    {
      label: 'Processing',
      value: summary.processingOrders,
      icon: Package,
      tone: 'text-sky-600 dark:text-sky-400',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.orderStatus === 'processing',
      onClick: () => setFilters((p) => ({ ...p, orderStatus: 'processing', paymentStatus: 'all', page: 1 })),
    },
    {
      label: 'Completed',
      value: summary.completedOrders,
      icon: CheckCircle2,
      tone: 'text-emerald-600 dark:text-emerald-400',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.orderStatus === 'Completed',
      onClick: () => setFilters((p) => ({ ...p, orderStatus: 'Completed', paymentStatus: 'all', page: 1 })),
    },
    {
      label: 'Cancelled',
      value: summary.cancelledOrders,
      icon: XCircle,
      tone: 'text-red-600 dark:text-red-400',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.orderStatus === 'Cancelled',
      onClick: () => setFilters((p) => ({ ...p, orderStatus: 'Cancelled', paymentStatus: 'all', page: 1 })),
    },
    {
      label: 'Awaiting Payment',
      value: summary.awaitingPaymentOrders,
      icon: Banknote,
      tone: 'text-orange-600 dark:text-orange-400',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.paymentStatus === 'awaiting_payment',
      onClick: () =>
        setFilters((p) => ({ ...p, paymentStatus: 'awaiting_payment', orderStatus: 'all', page: 1 })),
    },
    {
      label: 'Awaiting Fulfilment',
      value: summary.awaitingFulfilmentOrders,
      icon: Truck,
      tone: 'text-indigo-600 dark:text-indigo-400',
      bg: 'bg-white dark:bg-neutral-900',
      active: filters.orderStatus === 'awaiting_fulfilment',
      onClick: () =>
        setFilters((p) => ({ ...p, orderStatus: 'awaiting_fulfilment', paymentStatus: 'all', page: 1 })),
    },
  ];

  const startIndex = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endIndex = Math.min(pagination.total, pagination.page * pagination.limit);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-white tracking-tight">
            Orders Management
          </h1>
          <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1">
            Monitor, search, inspect, escalate, and moderate all marketplace orders across Pickup, Delivery, Online,
            COD, and Pay-at-Store workflows.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            >
              <FilterX className="w-3.5 h-3.5" />
              Clear All Filters
            </button>
          )}
          <button
            type="button"
            onClick={() => void fetchOrders()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-neutral-900 dark:bg-sky-600 text-white hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* 7 KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-3">
        {summaryCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.label}
              type="button"
              onClick={card.onClick}
              className={`${card.bg} text-left rounded-2xl p-3.5 border transition-all ${
                card.active
                  ? 'border-sky-500 ring-2 ring-sky-500/20 shadow-xs'
                  : 'border-neutral-200/80 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  {card.label}
                </span>
                <Icon className={`w-4 h-4 ${card.tone} shrink-0`} />
              </div>
              <p className={`text-2xl font-bold mt-2 ${card.tone}`}>{card.value}</p>
            </button>
          );
        })}
      </div>

      {/* Escalated / Cancellation / Refund Queue Shortcuts */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() =>
            setFilters((p) => ({ ...p, escalatedOnly: !p.escalatedOnly, page: 1 }))
          }
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
            filters.escalatedOnly
              ? 'bg-rose-600 text-white border-rose-600'
              : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/50 hover:bg-rose-100'
          }`}
        >
          <Flag className="w-3.5 h-3.5" />
          Escalated Orders ({summary.escalatedOrders})
        </button>

        <button
          type="button"
          onClick={() =>
            setFilters((p) => ({
              ...p,
              orderStatus: p.orderStatus === 'cancellation_requested' ? 'all' : 'cancellation_requested',
              page: 1,
            }))
          }
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
            filters.orderStatus === 'cancellation_requested'
              ? 'bg-amber-600 text-white border-amber-600'
              : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/50 hover:bg-amber-100'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          Cancellation Requests ({summary.pendingCancellationRequests})
        </button>

        <button
          type="button"
          onClick={() =>
            setFilters((p) => ({
              ...p,
              orderStatus: p.orderStatus === 'refund_requested' ? 'all' : 'refund_requested',
              page: 1,
            }))
          }
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
            filters.orderStatus === 'refund_requested'
              ? 'bg-violet-600 text-white border-violet-600'
              : 'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/50 hover:bg-violet-100'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Refund Requests ({summary.pendingRefundRequests})
        </button>
      </div>

      {/* Combinable Search, Filter & Sort Controls */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          {/* Search Input */}
          <div className="md:col-span-4 relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Search Order #, ID, customer, merchant, business, payment ref..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          {/* Order Status */}
          <div className="md:col-span-2">
            <select
              aria-label="Filter by order status"
              value={filters.orderStatus}
              onChange={(e) => setFilters((p) => ({ ...p, orderStatus: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">All Order Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Accepted">Accepted</option>
              <option value="Preparing">Preparing</option>
              <option value="Ready">Ready</option>
              <option value="Out for Delivery">Out for Delivery</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
              <option value="Rejected">Rejected</option>
              <option value="processing">Processing Group</option>
              <option value="awaiting_fulfilment">Awaiting Fulfilment</option>
              <option value="cancellation_requested">Pending Cancellation</option>
              <option value="refund_requested">Pending Refund</option>
              <option value="escalated">Escalated</option>
            </select>
          </div>

          {/* Payment Status */}
          <div className="md:col-span-2">
            <select
              aria-label="Filter by payment status"
              value={filters.paymentStatus}
              onChange={(e) => setFilters((p) => ({ ...p, paymentStatus: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">All Payment Statuses</option>
              <option value="pending">Pending</option>
              <option value="awaiting_payment">Awaiting Payment</option>
              <option value="paid">Paid</option>
              <option value="partially_refunded">Partially Refunded</option>
              <option value="refunded">Refunded</option>
              <option value="failed">Failed</option>
            </select>
          </div>

          {/* Payment Method */}
          <div className="md:col-span-2">
            <select
              aria-label="Filter by payment method"
              value={filters.paymentMethod}
              onChange={(e) => setFilters((p) => ({ ...p, paymentMethod: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">All Payment Methods</option>
              <option value="online">Online Payment</option>
              <option value="cod">Cash on Delivery (COD)</option>
              <option value="pay_at_store">Pay at Store</option>
            </select>
          </div>

          {/* Fulfilment Method */}
          <div className="md:col-span-2">
            <select
              aria-label="Filter by fulfilment method"
              value={filters.fulfilmentMethod}
              onChange={(e) => setFilters((p) => ({ ...p, fulfilmentMethod: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">Pickup & Delivery</option>
              <option value="pickup">Store Pickup</option>
              <option value="delivery">Delivery</option>
            </select>
          </div>
        </div>

        {/* Second Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          {/* Business / Store */}
          <div className="lg:col-span-3">
            <select
              aria-label="Filter by business store"
              value={filters.businessId}
              onChange={(e) => setFilters((p) => ({ ...p, businessId: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">All Businesses / Stores</option>
              {businesses.map((b) => (
                <option key={b._id} value={b._id}>
                  {b.name} {b.status && b.status !== 'active' ? `(${b.status})` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Merchant */}
          <div className="lg:col-span-2">
            <select
              aria-label="Filter by merchant owner"
              value={filters.merchantId}
              onChange={(e) => setFilters((p) => ({ ...p, merchantId: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">All Merchants</option>
              {merchants.map((m) => (
                <option key={m._id} value={m._id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>

          {/* Date Range */}
          <div className="lg:col-span-2">
            <select
              aria-label="Filter by date range"
              value={filters.range}
              onChange={(e) =>
                setFilters((p) => ({
                  ...p,
                  range: e.target.value,
                  ...(e.target.value !== 'custom' ? { startDate: '', endDate: '' } : {}),
                  page: 1,
                }))
              }
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Dates</option>
            </select>
          </div>

          {/* Min & Max Amount */}
          <div className="lg:col-span-3 grid grid-cols-2 gap-2">
            <input
              type="number"
              min="0"
              placeholder="Min ₹"
              value={filters.minAmount}
              onChange={(e) => setFilters((p) => ({ ...p, minAmount: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            />
            <input
              type="number"
              min="0"
              placeholder="Max ₹"
              value={filters.maxAmount}
              onChange={(e) => setFilters((p) => ({ ...p, maxAmount: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            />
          </div>

          {/* Sort */}
          <div className="lg:col-span-2">
            <select
              aria-label="Sort orders"
              value={filters.sort}
              onChange={(e) => setFilters((p) => ({ ...p, sort: e.target.value, page: 1 }))}
              className="w-full px-3 py-2 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
            >
              <option value="newest">Date: Newest First</option>
              <option value="oldest">Date: Oldest First</option>
              <option value="amount_desc">Total: High to Low</option>
              <option value="amount_asc">Total: Low to High</option>
            </select>
          </div>
        </div>

        {/* Custom Start/End Dates when selected */}
        {filters.range === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div>
              <label className="text-[11px] font-semibold text-neutral-500 block mb-1">Start Date</label>
              <input
                type="date"
                value={filters.startDate}
                onChange={(e) => setFilters((p) => ({ ...p, startDate: e.target.value, page: 1 }))}
                className="w-full px-3 py-1.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-[11px] font-semibold text-neutral-500 block mb-1">End Date</label>
              <input
                type="date"
                value={filters.endDate}
                onChange={(e) => setFilters((p) => ({ ...p, endDate: e.target.value, page: 1 }))}
                className="w-full px-3 py-1.5 text-sm rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
              />
            </div>
          </div>
        )}
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-red-700 dark:text-red-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchOrders()}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-red-600 text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Orders List (Desktop Table + Mobile Cards) */}
      <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
        {loading && orders.length === 0 ? (
          <div className="p-6 space-y-3">
            {[...Array(5)].map((_, idx) => (
              <div
                key={idx}
                className="h-14 rounded-xl bg-neutral-100 dark:bg-neutral-800/70 animate-pulse"
              />
            ))}
          </div>
        ) : orders.length === 0 ? (
          <div className="py-16 px-4 text-center space-y-3">
            <ShoppingBag className="w-10 h-10 text-neutral-300 dark:text-neutral-700 mx-auto" />
            <p className="text-base font-semibold text-neutral-900 dark:text-white">No matching orders found</p>
            <p className="text-sm text-neutral-500 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Try adjusting or clearing your active search terms or filters.'
                : 'No customer orders have been placed on the platform yet.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-neutral-900 dark:bg-sky-600 text-white"
              >
                <FilterX className="w-3.5 h-3.5" />
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                    <th className="py-3.5 px-4">Order</th>
                    <th className="py-3.5 px-4">Customer</th>
                    <th className="py-3.5 px-4">Merchant & Business</th>
                    <th className="py-3.5 px-4">Date</th>
                    <th className="py-3.5 px-4">Items</th>
                    <th className="py-3.5 px-4">Total (₹)</th>
                    <th className="py-3.5 px-4">Payment</th>
                    <th className="py-3.5 px-4">Fulfilment</th>
                    <th className="py-3.5 px-4">Order Status</th>
                    <th className="py-3.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80 text-sm">
                  {orders.map((order) => (
                    <tr
                      key={order._id}
                      className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30 transition-colors"
                    >
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-semibold text-neutral-900 dark:text-white flex items-center gap-1.5">
                          <span>#{order.orderNumber}</span>
                          {order.investigation?.isEscalated && (
                            <span
                              title={`Escalated: ${order.investigation.reason}`}
                              className="inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 text-[10px] font-bold"
                            >
                              <Flag className="w-2.5 h-2.5 mr-0.5" />
                              {order.investigation.priority}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-400 font-mono truncate max-w-[125px]">
                          {order._id}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-medium text-neutral-900 dark:text-white">
                          {order.customerInfo?.name || order.customerName}
                        </p>
                        <p className="text-xs text-neutral-500">
                          {order.customerInfo?.phone || order.customerInfo?.email || order.phone}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-medium text-neutral-900 dark:text-white">
                          {order.businessInfo?.name || order.businessName}
                        </p>
                        <p className="text-xs text-neutral-500">
                          Merchant: {order.merchantInfo?.name || 'Merchant'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-xs text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                        {formatShortDate(order.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-medium text-neutral-900 dark:text-white">
                          {order.itemCount} unit{order.itemCount === 1 ? '' : 's'}
                        </p>
                        <p className="text-xs text-neutral-500 truncate max-w-[140px]">
                          {order.items?.[0]?.name || `${order.itemLineCount} line(s)`}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top font-semibold text-neutral-900 dark:text-white whitespace-nowrap">
                        {formatCurrency(order.totalAmount)}
                        {(order.refundedAmount || 0) > 0 && (
                          <span className="block text-[11px] font-normal text-violet-600 dark:text-violet-400">
                            Refunded: {formatCurrency(order.refundedAmount)}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top space-y-1">
                        <div className="flex items-center gap-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                          {order.paymentMethod === 'online' ? (
                            <CreditCard className="w-3.5 h-3.5 text-sky-600" />
                          ) : (
                            <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                          )}
                          <span>{formatPaymentMethodLabel(order.paymentMethod)}</span>
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded-full border ${getEffectivePaymentBadgeClasses(
                            order.effectivePaymentStatus
                          )}`}
                        >
                          {formatEffectivePaymentLabel(order.effectivePaymentStatus)}
                        </span>
                        {order.offlineCollectionStatus && (
                          <p className="text-[10px] text-neutral-500">
                            {formatOfflineCollectionLabel(order.offlineCollectionStatus)}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                          {order.deliveryType === 'pickup' ? (
                            <>
                              <Store className="w-3.5 h-3.5 text-emerald-600" />
                              Pickup
                            </>
                          ) : (
                            <>
                              <Truck className="w-3.5 h-3.5 text-amber-600" />
                              Delivery
                            </>
                          )}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 align-top space-y-1">
                        <span
                          className={`inline-block px-2.5 py-0.5 text-xs font-semibold rounded-full border ${getOrderStatusBadgeClasses(
                            order.orderStatus
                          )}`}
                        >
                          {order.orderStatus}
                        </span>
                        {order.cancellationRequest?.status === 'Requested' && (
                          <span className="block text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                            Cancel Requested
                          </span>
                        )}
                        {order.refundRequest?.status &&
                          ['Requested', 'Under Review'].includes(order.refundRequest.status) && (
                            <span className="block text-[10px] font-semibold text-violet-700 dark:text-violet-400">
                              Refund Pending
                            </span>
                          )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(order._id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-700"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card Layout */}
            <div className="lg:hidden divide-y divide-neutral-200 dark:divide-neutral-800">
              {orders.map((order) => (
                <div key={order._id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-neutral-900 dark:text-white">#{order.orderNumber}</span>
                        {order.investigation?.isEscalated && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                            Escalated
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500 mt-0.5">{formatShortDate(order.createdAt)}</p>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${getOrderStatusBadgeClasses(
                        order.orderStatus
                      )}`}
                    >
                      {order.orderStatus}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-neutral-400 block">Customer</span>
                      <span className="font-medium text-neutral-900 dark:text-white">
                        {order.customerInfo?.name || order.customerName}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-400 block">Business & Merchant</span>
                      <span className="font-medium text-neutral-900 dark:text-white">
                        {order.businessInfo?.name || order.businessName} ({order.merchantInfo?.name || 'Merchant'})
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-400 block">Payment</span>
                      <span className="font-medium text-neutral-800 dark:text-neutral-200">
                        {formatPaymentMethodLabel(order.paymentMethod)} •{' '}
                        {formatEffectivePaymentLabel(order.effectivePaymentStatus)}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-400 block">Fulfilment & Items</span>
                      <span className="font-medium text-neutral-800 dark:text-neutral-200 capitalize">
                        {order.deliveryType} • {order.itemCount} unit(s)
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    <span className="text-base font-bold text-neutral-900 dark:text-white">
                      {formatCurrency(order.totalAmount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedOrderId(order._id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 dark:bg-sky-600 text-white"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Inspect Order
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Pagination Bar */}
        <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs text-neutral-600 dark:text-neutral-400">
          <div className="flex items-center gap-3">
            <span>
              Showing <strong className="text-neutral-900 dark:text-white">{startIndex}</strong>–
              <strong className="text-neutral-900 dark:text-white">{endIndex}</strong> of{' '}
              <strong className="text-neutral-900 dark:text-white">{pagination.total}</strong> orders
            </span>
            <select
              aria-label="Rows per page"
              value={filters.limit}
              onChange={(e) => setFilters((p) => ({ ...p, limit: Number(e.target.value), page: 1 }))}
              className="rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 px-2 py-1 text-xs"
            >
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1 || loading}
              onClick={() => setFilters((p) => ({ ...p, page: Math.max(1, p.page - 1) }))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Previous
            </button>
            <span className="px-2 font-medium text-neutral-800 dark:text-neutral-200">
              Page {pagination.page} of {pagination.totalPages}
            </span>
            <button
              type="button"
              disabled={pagination.page >= pagination.totalPages || loading}
              onClick={() =>
                setFilters((p) => ({ ...p, page: Math.min(pagination.totalPages, p.page + 1) }))
              }
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold disabled:opacity-40"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* SuperAdmin Order Detail & Moderation Modal */}
      <SuperAdminOrderDetailModal
        orderId={selectedOrderId}
        isOpen={Boolean(selectedOrderId)}
        onClose={() => {
          setSelectedOrderId(null);
          if (searchParams.has('orderId')) {
            const next = new URLSearchParams(searchParams);
            next.delete('orderId');
            setSearchParams(next, { replace: true });
          }
        }}
        onOrderUpdated={() => void fetchOrders()}
      />
    </div>
  );
};
