import React, { useState, useEffect, useCallback } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useNotifications } from '../../context/NotificationContext.js';
import {
  Business,
  MerchantAnalyticsRange,
  MerchantDashboardAnalytics,
  MerchantEarningsSummaryData,
  MerchantOrderSummary,
  OrderSummaryCounts,
  PaginationMeta,
} from '../../types/index.js';
import {
  getContextualOrderStatusLabel,
  getMerchantOrderActions,
  getOrderStatusBadgeClasses,
} from '../../utils/orderDisplay.js';
import {
  ShoppingBag,
  Package,
  IndianRupee,
  TrendingUp,
  Star,
  AlertTriangle,
  Plus,
  Store,
  Tag,
  BarChart3,
  Wallet,
  Landmark,
  MessageSquare,
  RefreshCw,
  AlertCircle,
  ShieldAlert,
  Clock,
  ChevronLeft,
  ChevronRight,
  Bell,
  CheckCheck,
  Info,
  XCircle,
  Truck,
  CheckCircle2,
} from 'lucide-react';
import { formatCurrency } from '../../utils/currency.js';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';

const RANGE_OPTIONS: Array<{ value: MerchantAnalyticsRange; label: string }> = [
  { value: '7d', label: '7D' },
  { value: '30d', label: '30D' },
  { value: '12m', label: '12M' },
];

export const BusinessDashboardPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business | null }>();
  const { notifications, unreadCount, markAsRead, markAllAsRead, refreshNotifications } = useNotifications();

  const [analytics, setAnalytics] = useState<MerchantDashboardAnalytics | null>(null);
  const [earningsSummary, setEarningsSummary] = useState<MerchantEarningsSummaryData | null>(null);
  const [recentOrders, setRecentOrders] = useState<MerchantOrderSummary[]>([]);
  const [recentDeliveries, setRecentDeliveries] = useState<MerchantOrderSummary[]>([]);
  const [orderSummaryCounts, setOrderSummaryCounts] = useState<OrderSummaryCounts>({
    totalOrders: 0,
    newOrders: 0,
    processingOrders: 0,
    preparingOrders: 0,
    readyForPickupOrders: 0,
    readyForDeliveryOrders: 0,
    outForDeliveryOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    rejectedOrders: 0,
  });
  const [ordersPagination, setOrdersPagination] = useState<PaginationMeta | null>(null);
  const [ordersPage, setOrdersPage] = useState<number>(1);
  const [range, setRange] = useState<MerchantAnalyticsRange>('7d');

  const [loading, setLoading] = useState(true);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [orderActionError, setOrderActionError] = useState<string | null>(null);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [chartMetric, setChartMetric] = useState<'revenue' | 'orders'>('revenue');

  const isStoreActive = business?.status === 'active';

  const loadAnalytics = useCallback(async () => {
    if (!business?._id || !isStoreActive) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.getBusinessAnalytics(business._id, range);
      if (res.success && res.data) {
        setAnalytics(res.data);
      } else {
        setError(res.message || 'Unable to load dashboard analytics.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load dashboard analytics.');
    } finally {
      setLoading(false);
    }
  }, [business?._id, isStoreActive, range]);

  const loadRecentOrders = useCallback(async () => {
    if (!business?._id || !isStoreActive) {
      setRecentOrders([]);
      setOrdersPagination(null);
      return;
    }
    setOrdersLoading(true);
    try {
      const [res, deliveryRes] = await Promise.all([
        api.getBusinessOrders(business._id, {
          page: ordersPage,
          limit: 5,
          sort: 'updated',
          summary: true,
        }),
        api.getBusinessOrders(business._id, {
          deliveryType: 'delivery',
          sort: 'updated',
          page: 1,
          limit: 5,
          summary: true,
        }),
      ]);
      if (res.success && Array.isArray(res.data)) {
        setRecentOrders(res.data);
        setOrdersPagination(res.pagination || null);
        if (res.summaryCounts) {
          setOrderSummaryCounts(res.summaryCounts);
        }
      } else {
        setOrderActionError(res.message || 'Unable to load recent orders.');
      }
      if (deliveryRes.success && Array.isArray(deliveryRes.data)) {
        setRecentDeliveries(deliveryRes.data);
      }
    } catch (err: any) {
      setOrderActionError(err?.message || 'Unable to load recent orders.');
    } finally {
      setOrdersLoading(false);
    }
  }, [business?._id, isStoreActive, ordersPage]);

  const loadEarningsSummary = useCallback(async () => {
    if (!business?._id || !isStoreActive) {
      setEarningsSummary(null);
      return;
    }
    try {
      const res = await api.getMerchantEarningsSummary(business._id, { range: '30d' });
      if (res.success && res.data) {
        setEarningsSummary(res.data);
      }
    } catch {
      // Optional overview card degrades gracefully if unavailable
    }
  }, [business?._id, isStoreActive]);

  useEffect(() => {
    setOrdersPage(1);
  }, [business?._id]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  useEffect(() => {
    loadRecentOrders();
  }, [loadRecentOrders]);

  useEffect(() => {
    loadEarningsSummary();
  }, [loadEarningsSummary]);

  // Lightweight visibility-aware polling so active tracking counts and delivery updates stay current
  useEffect(() => {
    if (!business?._id || !isStoreActive) return;
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadRecentOrders();
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [business?._id, isStoreActive, loadRecentOrders]);

  const handleRefreshAll = async () => {
    await Promise.all([loadAnalytics(), loadRecentOrders(), loadEarningsSummary(), refreshNotifications()]);
  };

  const handleUpdateStatus = async (orderId: string, newStatus: string, useDeliveryComplete = false) => {
    setOrderActionError(null);
    setUpdatingOrderId(orderId);
    try {
      const res = useDeliveryComplete
        ? await api.completeDeliveryHandover(orderId, 'Delivery confirmed from dashboard')
        : newStatus === 'Accepted'
          ? await api.acceptOrder(orderId)
          : newStatus === 'Rejected'
            ? await api.rejectOrder(orderId, 'Rejected by merchant from dashboard')
            : await api.updateOrderStatus(orderId, newStatus);
      if (res.success) {
        await Promise.all([loadRecentOrders(), loadAnalytics(), refreshNotifications()]);
      } else {
        setOrderActionError(res.message || 'Unable to update order status.');
      }
    } catch (err: any) {
      setOrderActionError(err?.message || 'Unable to update order status.');
    } finally {
      setUpdatingOrderId(null);
    }
  };

  if (!business) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mx-auto">
          <Store className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-black text-neutral-900 dark:text-white">
          Welcome to LocalHub Merchant Portal
        </h2>
        <p className="text-sm text-neutral-500">
          You have not registered a business storefront yet. Launch your local shop to manage products, inventory, and orders.
        </p>
        <Link
          to="/business/new"
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm"
        >
          <Plus className="w-4 h-4" />
          Register Your Business
        </Link>
      </div>
    );
  }

  if (!isStoreActive) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-4 shadow-xs">
          {business.status === 'pending' || business.status === 'under_review' ? (
            <Clock className="w-11 h-11 text-amber-500 mx-auto" />
          ) : (
            <ShieldAlert className="w-11 h-11 text-red-500 mx-auto" />
          )}
          <span className="inline-block px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
            Storefront Status: {business.status.replace('_', ' ')}
          </span>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            {business.name} Dashboard Locked
          </h1>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
            Only approved and active storefronts can access sales analytics, catalog inventory operations, and order fulfillment dashboards.
          </p>
          {business.statusReason && (
            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800 text-left text-xs text-neutral-700 dark:text-neutral-300 max-w-md mx-auto">
              <strong className="block text-[10px] uppercase tracking-wider text-neutral-400 mb-1">
                Administrator Note
              </strong>
              {business.statusReason}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              to="/business/status"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs"
            >
              View Verification Status
            </Link>
            <Link
              to="/business/profile"
              className="px-5 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 font-semibold text-xs"
            >
              Update Business Profile
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (loading && !analytics) {
    return (
      <div className="max-w-7xl mx-auto space-y-6 animate-pulse">
        <div className="h-12 w-72 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map(idx => (
            <div key={idx} className="h-36 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 h-80 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
          <div className="lg:col-span-4 h-80 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
        </div>
      </div>
    );
  }

  if (error && !analytics) {
    return (
      <div className="max-w-2xl mx-auto py-12">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-900/50 p-8 text-center space-y-4">
          <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
          <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
            Failed to load merchant dashboard
          </h2>
          <p className="text-xs text-neutral-500">{error}</p>
          <button
            type="button"
            onClick={handleRefreshAll}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs"
          >
            <RefreshCw className="w-4 h-4" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const summary = analytics?.summary;
  const trends = analytics?.dailyTrends || [];
  const popular = analytics?.popularProducts || [];
  const statusDistribution = analytics?.statusDistribution || [];
  const lowStockItems = analytics?.inventoryAlerts?.lowStockItems || [];
  const outOfStockItems = analytics?.inventoryAlerts?.outOfStockItems || [];
  const attentionProducts = [...outOfStockItems, ...lowStockItems].slice(0, 6);
  const recentNotifications = notifications.slice(0, 5);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
              {business.name} Overview
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
              Approved Store
            </span>
          </div>
          <p className="text-xs text-neutral-500 mt-0.5">
            Real-time sales, order pipeline, inventory health, and customer alerts
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800">
            {RANGE_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRange(opt.value)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors ${range === opt.value
                  ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleRefreshAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 text-xs font-semibold disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <Link
            to="/business/products"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs transition-colors shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Product
          </Link>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={handleRefreshAll} className="font-bold underline shrink-0">
            Retry
          </button>
        </div>
      )}

      {/* Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* 1. Sales KPI */}
        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-500">Total Completed Sales</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center">
              <IndianRupee className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white">
            {formatCurrency(summary?.totalRevenue || 0)}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-neutral-500">
            <span>Avg order: {formatCurrency(summary?.avgOrderValue || 0)}</span>
            <span
              className="inline-flex items-center gap-1 text-neutral-400 cursor-help"
              title={analytics?.revenueDefinition || ''}
            >
              <Info className="w-3 h-3" />
              Excl. cancelled/refunded
            </span>
          </div>
        </div>

        {/* 2. Orders KPI */}
        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-500">Total Orders</span>
            <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center">
              <ShoppingBag className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white">
            {summary?.totalOrders || 0}
          </div>
          <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
            <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300">
              {summary?.pendingOrdersCount || 0} Pending
            </span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
              {summary?.completedOrdersCount || 0} Completed
            </span>
            <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300">
              {(summary?.cancelledOrdersCount || 0) + (summary?.rejectedOrdersCount || 0)} Cancelled
            </span>
          </div>
        </div>

        {/* 3. Catalog & Inventory KPI */}
        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-500">Products & Stock</span>
            <div className="w-9 h-9 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center">
              <Package className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white">
            {summary?.totalProducts || 0}{' '}
            <span className="text-xs font-semibold text-neutral-400">
              ({summary?.activeProducts || 0} active)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
            <span className="px-2 py-0.5 rounded-md bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300">
              {summary?.lowStockProducts || 0} Low Stock
            </span>
            <span className="px-2 py-0.5 rounded-md bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300">
              {summary?.outOfStockProducts || 0} Out of Stock
            </span>
          </div>
        </div>

        {/* 4. Ratings & Storefront Reach KPI */}
        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2.5 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-500">Customer Ratings</span>
            <div className="w-9 h-9 rounded-xl bg-yellow-500/10 text-yellow-600 flex items-center justify-center">
              <Star className="w-4 h-4 fill-yellow-500" />
            </div>
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white">
            {summary?.averageProductRating !== null && summary?.averageProductRating !== undefined ? (
              <>
                {summary.averageProductRating.toFixed(1)} ★{' '}
                <span className="text-xs font-medium text-neutral-400">
                  ({summary.productRatingCount} product)
                </span>
              </>
            ) : (
              <span className="text-base font-bold text-neutral-600 dark:text-neutral-300">
                No product ratings yet
              </span>
            )}
          </div>
          <p className="text-[11px] text-neutral-500">
            Store: <strong>{(summary?.reviewCount || 0) > 0 ? `${summary?.rating?.toFixed(1)} ★ (${summary?.reviewCount})` : 'No store reviews'}</strong> · {summary?.storeViews || 0} views
          </p>
        </div>
      </div>

      {/* Quick Actions Strip */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
        <div className="flex items-center justify-between mb-3 px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
            Quick Operations
          </h2>
          <span className="text-[11px] text-neutral-400">
            {summary?.activeOffersCount || 0} active offer(s) · {summary?.totalServices || 0} service(s)
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <Link
            to="/business/products"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-xs font-bold transition-colors"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>Add Product</span>
          </Link>
          <Link
            to="/business/inventory"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-semibold transition-colors"
          >
            <Package className="w-4 h-4 shrink-0 text-purple-500" />
            <span>Manage Inventory</span>
          </Link>
          <Link
            to="/business/orders"
            className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-semibold transition-colors"
          >
            <span className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 shrink-0 text-amber-500" />
              <span>View Orders</span>
            </span>
            {(summary?.pendingOrdersCount || 0) > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-neutral-950 font-black text-[10px]">
                {summary?.pendingOrdersCount}
              </span>
            )}
          </Link>
          <Link
            to="/business/offers"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-semibold transition-colors"
          >
            <Tag className="w-4 h-4 shrink-0 text-emerald-500" />
            <span>Manage Offers</span>
          </Link>
          <Link
            to="/business/profile"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-semibold transition-colors"
          >
            <Store className="w-4 h-4 shrink-0 text-sky-500" />
            <span>Store Profile</span>
          </Link>
          <Link
            to="/business/analytics"
            className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs font-semibold transition-colors"
          >
            <BarChart3 className="w-4 h-4 shrink-0 text-indigo-500" />
            <span>Full Analytics</span>
          </Link>
        </div>
      </div>

      {/* Earnings & Settlements Snapshot */}
      {earningsSummary && (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-500" />
                Earnings &amp; Settlements Ledger
              </h2>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                {earningsSummary.commissionConfig.statusMessage} · {earningsSummary.payoutConfig.statusMessage}
              </p>
            </div>
            <Link
              to="/business/earnings"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs w-fit transition-colors"
            >
              <Landmark className="w-3.5 h-3.5" />
              Open Earnings &amp; Payouts
            </Link>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
              <span className="text-[11px] text-neutral-500 block">Net Earnings (30d)</span>
              <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                {formatCurrency(earningsSummary.summary.netMerchantEarnings)}
              </span>
              <span className="block text-[10px] text-neutral-400 mt-0.5">
                Gross {formatCurrency(earningsSummary.summary.grossEligibleSales)} − Comm {formatCurrency(earningsSummary.summary.totalPlatformCommission)}
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/20">
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 block">
                Available Payable Balance
              </span>
              <span className="text-lg font-black text-neutral-900 dark:text-white">
                {formatCurrency(earningsSummary.balances.availablePayableBalance)}
              </span>
              <span className="block text-[10px] text-neutral-500 mt-0.5">
                {earningsSummary.balances.unsettledOrdersCount} unsettled paid order(s)
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
              <span className="text-[11px] text-neutral-500 block">Pending &amp; Processing Payouts</span>
              <span className="text-lg font-black text-neutral-900 dark:text-white">
                {formatCurrency(
                  earningsSummary.balances.pendingSettlementAmount +
                  earningsSummary.balances.processingSettlementAmount
                )}
              </span>
              <span className="block text-[10px] text-neutral-400 mt-0.5">
                Pending {formatCurrency(earningsSummary.balances.pendingSettlementAmount)} · Proc {formatCurrency(earningsSummary.balances.processingSettlementAmount)}
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
              <span className="text-[11px] text-neutral-500 block">Settled / Paid Out</span>
              <span className="text-lg font-black text-neutral-900 dark:text-white">
                {formatCurrency(earningsSummary.balances.settledAmount)}
              </span>
              <span className="block text-[10px] text-neutral-400 mt-0.5">
                {earningsSummary.balances.totalSettlementsCount} total settlement record(s)
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Charts + Order Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-amber-500" />
                {chartMetric === 'revenue' ? 'Sales Trend (INR)' : 'Order Volume Trend'}
              </h3>
              <p className="text-xs text-neutral-500">
                Showing {range === '12m' ? 'last 12 months' : range === '30d' ? 'last 30 days' : 'last 7 days'} · Period sales:{' '}
                <strong className="text-neutral-800 dark:text-neutral-200">
                  {formatCurrency(summary?.periodRevenue || 0)}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800 w-fit">
              <button
                type="button"
                onClick={() => setChartMetric('revenue')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold ${chartMetric === 'revenue'
                  ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500'
                  }`}
              >
                Sales (₹)
              </button>
              <button
                type="button"
                onClick={() => setChartMetric('orders')}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold ${chartMetric === 'orders'
                  ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500'
                  }`}
              >
                Orders
              </button>
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              {chartMetric === 'revenue' ? (
                <AreaChart data={trends}>
                  <defs>
                    <linearGradient id="dashRevenueGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                    formatter={(value: any) => [formatCurrency(value), 'Completed Sales']}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#f59e0b"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#dashRevenueGrad)"
                  />
                </AreaChart>
              ) : (
                <BarChart data={trends}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)' }}
                  />
                  <Bar dataKey="orders" name="Active Orders" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top Selling Products + Status Distribution */}
        <div className="lg:col-span-4 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-5">
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              Top Selling Products
            </h3>
            <p className="text-xs text-neutral-500">Completed sales in selected period</p>
          </div>

          <div className="space-y-3">
            {popular.length === 0 ? (
              <p className="text-xs text-neutral-500 py-4 text-center bg-neutral-50 dark:bg-neutral-800/50 rounded-2xl">
                Completed sales will appear here.
              </p>
            ) : (
              popular.map((item, idx) => (
                <div key={item.productId || idx} className="flex items-center justify-between text-xs">
                  <div className="truncate max-w-[180px]">
                    <span className="font-semibold text-neutral-900 dark:text-white truncate block">
                      {item.name}
                    </span>
                    <span className="text-[11px] text-neutral-400">
                      {item.quantity} unit(s) sold
                    </span>
                  </div>
                  <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                    {formatCurrency(item.revenue)}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
              Order Status Breakdown
            </p>
            <div className="flex flex-wrap gap-1.5">
              {statusDistribution
                .filter(s => s.count > 0)
                .map(s => (
                  <span
                    key={s.name}
                    className="px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300"
                  >
                    {s.name}: <strong>{s.count}</strong>
                  </span>
                ))}
              {statusDistribution.every(s => s.count === 0) && (
                <span className="text-xs text-neutral-400">No orders placed yet.</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Inventory Alerts + Merchant Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Inventory Health & Low-Stock Attention */}
        <div className="lg:col-span-7 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-orange-500" />
                Inventory Summary & Stock Alerts
              </h3>
              <p className="text-xs text-neutral-500">
                Alert threshold: ≤ {analytics?.lowStockThreshold || 5} unit(s) remaining
              </p>
            </div>
            <Link
              to="/business/products"
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
            >
              Manage Products
            </Link>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
              <span className="text-[11px] text-neutral-500 block">Total</span>
              <span className="text-lg font-black text-neutral-900 dark:text-white">
                {summary?.totalProducts || 0}
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/20">
              <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block">Active</span>
              <span className="text-lg font-black text-emerald-800 dark:text-emerald-200">
                {summary?.activeProducts || 0}
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-orange-50/70 dark:bg-orange-950/20">
              <span className="text-[11px] text-orange-700 dark:text-orange-300 block">Low Stock</span>
              <span className="text-lg font-black text-orange-800 dark:text-orange-200">
                {summary?.lowStockProducts || 0}
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-red-50/70 dark:bg-red-950/20">
              <span className="text-[11px] text-red-700 dark:text-red-300 block">Out of Stock</span>
              <span className="text-lg font-black text-red-800 dark:text-red-200">
                {summary?.outOfStockProducts || 0}
              </span>
            </div>
          </div>

          {attentionProducts.length === 0 ? (
            <div className="py-6 text-center text-xs text-neutral-500 bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl">
              {summary?.totalProducts === 0
                ? 'Add your first product to track catalog inventory here.'
                : 'All active products are well stocked.'}
            </div>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {attentionProducts.map(item => (
                <div key={item._id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-neutral-900 dark:text-white truncate">
                      {item.name}
                    </p>
                    <p className="text-[11px] text-neutral-400 truncate">
                      {item.category}
                      {item.sku ? ` · SKU: ${item.sku}` : ''}
                      {item.lowVariants && item.lowVariants.length > 0
                        ? ` · Variants: ${item.lowVariants.map(v => `${v.name} (${v.stock})`).join(', ')}`
                        : ''}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-bold shrink-0 ${item.stock <= 0
                      ? 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300'
                      : 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300'
                      }`}
                  >
                    {item.stock <= 0 ? 'Out of stock' : `${item.stock} left`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Notifications & Business Alerts */}
        <div className="lg:col-span-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-500" />
                Alerts & Notifications
                {unreadCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500 text-neutral-950 text-[10px] font-black">
                    {unreadCount}
                  </span>
                )}
              </h3>
              <p className="text-xs text-neutral-500">
                Orders, cancellations, low stock, and platform notices
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markAllAsRead()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          {recentNotifications.length === 0 ? (
            <div className="py-10 text-center text-xs text-neutral-500 bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl">
              No recent merchant alerts. New orders, stock warnings, and account updates appear here.
            </div>
          ) : (
            <div className="space-y-2">
              {recentNotifications.map(notif => (
                <button
                  key={notif._id}
                  type="button"
                  onClick={() => {
                    if (!notif.isRead) markAsRead(notif._id);
                  }}
                  className={`w-full text-left p-3 rounded-2xl border transition-colors ${notif.isRead
                    ? 'bg-neutral-50/70 dark:bg-neutral-800/40 border-neutral-100 dark:border-neutral-800'
                    : 'bg-amber-50/60 dark:bg-amber-950/20 border-amber-200/80 dark:border-amber-900/40'
                    }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                      {notif.title}
                    </span>
                    {!notif.isRead && (
                      <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-600 dark:text-neutral-400 line-clamp-2 mt-0.5">
                    {notif.message}
                  </p>
                  <p className="text-[10px] text-neutral-400 mt-1">
                    {new Date(notif.createdAt).toLocaleString()}
                  </p>
                </button>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs">
            <Link to="/business/messages" className="inline-flex items-center gap-1.5 font-semibold text-neutral-600 dark:text-neutral-300 hover:text-amber-600">
              <MessageSquare className="w-3.5 h-3.5" />
              Customer Inquiries
            </Link>
            <Link to="/business/reviews" className="font-semibold text-amber-600 dark:text-amber-400 hover:underline">
              Customer Reviews →
            </Link>
          </div>
        </div>
      </div>

      {/* Live Fulfilment & Delivery Tracker Section */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
              <Truck className="w-4 h-4 text-amber-500" />
              Active Fulfilment &amp; Delivery Tracking
            </h3>
            <p className="text-xs text-neutral-500">
              Monitor orders being prepared, ready for dispatch, out for delivery, and recently updated delivery statuses
            </p>
          </div>
          <Link
            to="/business/orders"
            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline shrink-0"
          >
            Open Order Console →
          </Link>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Link
            to="/business/orders?status=Preparing"
            className="p-3.5 rounded-2xl border border-amber-200/80 dark:border-amber-900/40 bg-amber-50/50 dark:bg-amber-950/15 hover:border-amber-400 transition-colors"
          >
            <span className="text-[11px] font-semibold text-neutral-500 block">Currently Preparing</span>
            <span className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
              {orderSummaryCounts.preparingOrders ?? orderSummaryCounts.processingOrders}
            </span>
          </Link>
          <Link
            to="/business/orders?status=Ready%20for%20Dispatch"
            className="p-3.5 rounded-2xl border border-sky-200/80 dark:border-sky-900/40 bg-sky-50/50 dark:bg-sky-950/15 hover:border-sky-400 transition-colors"
          >
            <span className="text-[11px] font-semibold text-neutral-500 block">Ready for Dispatch</span>
            <span className="text-2xl font-black text-sky-600 dark:text-sky-400 tabular-nums">
              {orderSummaryCounts.readyForDeliveryOrders}
            </span>
          </Link>
          <Link
            to="/business/orders?status=Out%20for%20Delivery"
            className="p-3.5 rounded-2xl border border-indigo-200/80 dark:border-indigo-900/40 bg-indigo-50/50 dark:bg-indigo-950/15 hover:border-indigo-400 transition-colors"
          >
            <span className="text-[11px] font-semibold text-neutral-500 block">Out for Delivery</span>
            <span className="text-2xl font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
              {orderSummaryCounts.outForDeliveryOrders}
            </span>
          </Link>
          <Link
            to="/business/orders?status=Ready%20for%20Pickup"
            className="p-3.5 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/50 dark:bg-emerald-950/15 hover:border-emerald-400 transition-colors"
          >
            <span className="text-[11px] font-semibold text-neutral-500 block">Ready for Pickup</span>
            <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
              {orderSummaryCounts.readyForPickupOrders}
            </span>
          </Link>
        </div>

        <div className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-neutral-400">
            <span>Recently Updated Delivery Statuses</span>
            <span className="inline-flex items-center gap-1 font-semibold normal-case text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-3 h-3" /> Auto-refreshing
            </span>
          </div>

          {recentDeliveries.length === 0 ? (
            <div className="py-6 text-center text-xs text-neutral-500 bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl">
              No delivery orders recorded yet. Delivery dispatches and timestamps will appear here.
            </div>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {recentDeliveries.map(dOrder => {
                const updatedAtVal = dOrder.lastStatusUpdateAt || dOrder.updatedAt || dOrder.createdAt;
                const actions = getMerchantOrderActions(dOrder as any);
                const isBusy = updatingOrderId === dOrder._id;

                return (
                  <div key={dOrder._id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-neutral-900 dark:text-white">
                          #{dOrder.orderNumber}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getOrderStatusBadgeClasses(
                            dOrder.orderStatus
                          )}`}
                        >
                          {getContextualOrderStatusLabel(dOrder.orderStatus, dOrder.deliveryType)}
                        </span>
                        <span className="text-[11px] text-neutral-500">
                          {dOrder.customerName}
                        </span>
                        {dOrder.deliveryAssignment?.deliveryPersonName && (
                          <span className="text-[11px] text-sky-700 dark:text-sky-300 font-medium">
                            · Courier: {dOrder.deliveryAssignment.deliveryPersonName}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-neutral-500">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          Updated {new Date(updatedAtVal).toLocaleString()}
                        </span>
                        {dOrder.latestStatusEntry?.reason && (
                          <span className="truncate max-w-md text-neutral-600 dark:text-neutral-300">
                            — {dOrder.latestStatusEntry.reason}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {actions
                        .filter(a => a.type !== 'reject')
                        .slice(0, 1)
                        .map(action => (
                          <button
                            key={action.targetStatus}
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleUpdateStatus(
                                dOrder._id,
                                action.targetStatus,
                                action.targetStatus === 'Completed'
                              )
                            }
                            className="px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-black font-bold text-[11px] disabled:opacity-50"
                          >
                            {isBusy ? 'Updating...' : action.label}
                          </button>
                        ))}
                      <Link
                        to={`/business/orders?status=${encodeURIComponent(dOrder.orderStatus)}`}
                        className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                      >
                        Manage
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Paginated Recent Orders Section (Privacy-Safe Summary) */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              Recent Customer Orders
            </h3>
            <p className="text-xs text-neutral-500">
              Overview of recent orders and fulfillment actions (open full Orders page for customer delivery contacts)
            </p>
          </div>
          <Link
            to="/business/orders"
            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline shrink-0"
          >
            View all orders →
          </Link>
        </div>

        {orderActionError && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2">
            <span>{orderActionError}</span>
            <button type="button" onClick={() => setOrderActionError(null)}>
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        )}

        {ordersLoading && recentOrders.length === 0 ? (
          <div className="py-10 text-center text-xs text-neutral-500 animate-pulse">
            Loading recent orders...
          </div>
        ) : recentOrders.length === 0 ? (
          <div className="py-10 text-center text-neutral-500 text-xs bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl">
            No customer orders placed for this business yet.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-100 dark:border-neutral-800 text-neutral-400 font-semibold">
                  <tr>
                    <th className="pb-3 pr-3">Order Ref</th>
                    <th className="pb-3 pr-3">Date</th>
                    <th className="pb-3 pr-3">Customer</th>
                    <th className="pb-3 pr-3">Items</th>
                    <th className="pb-3 pr-3">Fulfillment</th>
                    <th className="pb-3 pr-3">Payment</th>
                    <th className="pb-3 pr-3">Total</th>
                    <th className="pb-3 pr-3">Status</th>
                    <th className="pb-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {recentOrders.map(order => {
                    const isBusy = updatingOrderId === order._id;
                    return (
                      <tr key={order._id} className="hover:bg-neutral-50 dark:hover:bg-neutral-800/50">
                        <td className="py-3 pr-3 font-mono font-semibold text-neutral-900 dark:text-white whitespace-nowrap">
                          #{order.orderNumber}
                        </td>
                        <td className="py-3 pr-3 text-neutral-500 whitespace-nowrap">
                          <span className="block">{new Date(order.createdAt).toLocaleDateString()}</span>
                          {order.lastStatusUpdateAt && (
                            <span className="text-[10px] text-neutral-400">
                              Upd {new Date(order.lastStatusUpdateAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 font-semibold text-neutral-900 dark:text-white whitespace-nowrap">
                          {order.customerName}
                        </td>
                        <td className="py-3 pr-3 text-neutral-600 dark:text-neutral-400 max-w-[200px] truncate">
                          <span className="font-semibold text-neutral-800 dark:text-neutral-200 mr-1">
                            ({order.itemCount || order.items.length})
                          </span>
                          {order.items.map(i => `${i.quantity}x ${i.name}`).join(', ')}
                        </td>
                        <td className="py-3 pr-3 capitalize text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                          {order.deliveryType}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold capitalize ${order.paymentStatus === 'paid'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : order.paymentStatus === 'refunded' || order.paymentStatus === 'failed'
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
                              }`}
                          >
                            {order.paymentStatus}
                          </span>
                        </td>
                        <td className="py-3 pr-3 font-bold text-neutral-900 dark:text-white tabular-nums whitespace-nowrap">
                          {formatCurrency(order.totalAmount)}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${order.orderStatus === 'Completed'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-400'
                              : order.orderStatus === 'Pending'
                                ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/40 dark:text-sky-400'
                                : order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected'
                                  ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-400'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400'
                              }`}
                          >
                            {order.orderStatus}
                          </span>
                        </td>
                        <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                          {order.orderStatus === 'Pending' && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateStatus(order._id, 'Accepted')}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] disabled:opacity-50"
                              >
                                Accept
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateStatus(order._id, 'Rejected')}
                                className="px-2.5 py-1 rounded-md bg-red-100 hover:bg-red-200 text-red-700 text-[11px] disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {order.orderStatus === 'Accepted' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleUpdateStatus(order._id, 'Preparing')}
                              className="px-2.5 py-1 rounded-md bg-amber-500 hover:bg-amber-600 text-neutral-950 font-semibold text-[11px] disabled:opacity-50"
                            >
                              Mark Preparing
                            </button>
                          )}
                          {order.orderStatus === 'Preparing' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleUpdateStatus(order._id, 'Ready')}
                              className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white font-semibold text-[11px] disabled:opacity-50"
                            >
                              Mark Ready
                            </button>
                          )}
                          {order.orderStatus === 'Ready' &&
                            order.deliveryType === 'delivery' &&
                            order.deliveryFulfillmentMode !== 'third_party' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateStatus(order._id, 'Out for Delivery')}
                                className="px-2.5 py-1 rounded-md bg-sky-600 hover:bg-sky-700 text-white font-semibold text-[11px] disabled:opacity-50"
                              >
                                Out for Delivery
                              </button>
                            )}
                          {order.orderStatus === 'Ready' && order.deliveryType === 'pickup' && (
                            <Link
                              to="/business/orders?status=Ready%20for%20Pickup"
                              className="inline-block px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px]"
                            >
                              Verify OTP
                            </Link>
                          )}
                          {order.orderStatus === 'Out for Delivery' &&
                            order.deliveryFulfillmentMode !== 'third_party' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUpdateStatus(order._id, 'Completed', true)}
                                className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] disabled:opacity-50"
                              >
                                Mark Completed
                              </button>
                            )}
                          <Link
                            to="/business/orders"
                            className="inline-block px-2 py-1 rounded-md bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 text-[11px] font-semibold"
                          >
                            Details
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {ordersPagination && ordersPagination.totalPages > 1 && (
              <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs text-neutral-500">
                <span>
                  Page <strong>{ordersPagination.page}</strong> of{' '}
                  <strong>{ordersPagination.totalPages}</strong> ({ordersPagination.total} total)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!ordersPagination.hasPrevPage || ordersLoading}
                    onClick={() => setOrdersPage(p => Math.max(1, p - 1))}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-semibold disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={!ordersPagination.hasNextPage || ordersLoading}
                    onClick={() => setOrdersPage(p => p + 1)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-semibold disabled:opacity-40"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
