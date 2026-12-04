import React, { useCallback, useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import {
  AnalyticsOverviewData,
  Business,
  CustomerAnalyticsData,
  ExtendedAnalyticsRange,
  InventoryAnalyticsData,
  OfferAnalyticsData,
  OrderAnalyticsData,
  ProductAnalyticsData,
  RevenueTrendsData,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  Info,
  Package,
  RefreshCw,
  Search,
  ShieldAlert,
  ShoppingBag,
  Star,
  Tag,
  TrendingDown,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';

const RANGE_PRESETS: Array<{ value: ExtendedAnalyticsRange; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '90d', label: 'Last 90 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'previous_month', label: 'Previous Month' },
  { value: 'custom', label: 'Custom' },
];

const STATUS_COLORS: Record<string, string> = {
  Pending: '#0284c7',
  Accepted: '#f59e0b',
  Preparing: '#d97706',
  Ready: '#0ea5e9',
  'Out for Delivery': '#6366f1',
  Completed: '#10b981',
  Cancelled: '#ef4444',
  Rejected: '#991b1b',
};

const MOVEMENT_LABELS: Record<string, string> = {
  initial_stock: 'Initial Stock',
  manual_addition: 'Manual Restock',
  manual_reduction: 'Manual Deduction',
  inventory_correction: 'Inventory Correction',
  order_reservation: 'Order Deductions',
  order_cancellation: 'Cancellation Restock',
  payment_failure_restock: 'Payment Failure Restock',
};

function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysAgoIsoLocal(days: number): string {
  const d = new Date(Date.now() - days * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const BusinessAnalyticsPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business | null }>();
  const isStoreActive = business?.status === 'active';

  // Date & granularity filters
  const [range, setRange] = useState<ExtendedAnalyticsRange>('30d');
  const [customStart, setCustomStart] = useState<string>(() => daysAgoIsoLocal(29));
  const [customEnd, setCustomEnd] = useState<string>(() => todayIsoLocal());
  const [appliedCustom, setAppliedCustom] = useState<{ startDate: string; endDate: string } | null>(
    null
  );
  const [granularity, setGranularity] = useState<'auto' | 'daily' | 'weekly' | 'monthly'>('auto');

  // Product table filters & pagination
  const [prodSearchInput, setProdSearchInput] = useState('');
  const [debouncedProdSearch, setDebouncedProdSearch] = useState('');
  const [prodCategory, setProdCategory] = useState('all');
  const [prodSortBy, setProdSortBy] = useState<'unitsSold' | 'netRevenue' | 'grossRevenue' | 'stock' | 'name'>('unitsSold');
  const [prodSortOrder, setProdSortOrder] = useState<'desc' | 'asc'>('desc');
  const [prodPage, setProdPage] = useState(1);
  const [expandedVariantsProdId, setExpandedVariantsProdId] = useState<string | null>(null);

  // Customer pagination
  const [custPage, setCustPage] = useState(1);

  // Analytics datasets
  const [overviewData, setOverviewData] = useState<AnalyticsOverviewData | null>(null);
  const [trendsData, setTrendsData] = useState<RevenueTrendsData | null>(null);
  const [productsData, setProductsData] = useState<ProductAnalyticsData | null>(null);
  const [ordersData, setOrdersData] = useState<OrderAnalyticsData | null>(null);
  const [customersData, setCustomersData] = useState<CustomerAnalyticsData | null>(null);
  const [inventoryData, setInventoryData] = useState<InventoryAnalyticsData | null>(null);
  const [offersData, setOffersData] = useState<OfferAnalyticsData | null>(null);

  const [loading, setLoading] = useState(true);
  const [productsLoading, setProductsLoading] = useState(false);
  const [exportingType, setExportingType] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedProdSearch(prodSearchInput.trim());
      setProdPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [prodSearchInput]);

  const dateFilterParams = React.useMemo(() => {
    if (range === 'custom' && appliedCustom) {
      return {
        range: 'custom',
        startDate: appliedCustom.startDate,
        endDate: appliedCustom.endDate,
      };
    }
    return { range: range === 'custom' ? '30d' : range };
  }, [range, appliedCustom]);

  const loadCoreAnalytics = useCallback(async () => {
    if (!business?._id || !isStoreActive) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [ovRes, trRes, ordRes, custRes, invRes, offRes] = await Promise.all([
        api.getMerchantAnalyticsOverview(business._id, dateFilterParams),
        api.getMerchantAnalyticsRevenueTrends(business._id, {
          ...dateFilterParams,
          granularity,
        }),
        api.getMerchantAnalyticsOrders(business._id, dateFilterParams),
        api.getMerchantAnalyticsCustomers(business._id, {
          ...dateFilterParams,
          page: custPage,
          limit: 8,
        }),
        api.getMerchantAnalyticsInventory(business._id, dateFilterParams),
        api.getMerchantAnalyticsOffers(business._id, dateFilterParams),
      ]);

      if (!ovRes.success) {
        setError(ovRes.message || 'Unable to load merchant analytics.');
      } else {
        setOverviewData(ovRes.data);
      }
      if (trRes.success) setTrendsData(trRes.data);
      if (ordRes.success) setOrdersData(ordRes.data);
      if (custRes.success) setCustomersData(custRes.data);
      if (invRes.success) setInventoryData(invRes.data);
      if (offRes.success) setOffersData(offRes.data);
    } catch (err: any) {
      setError(err?.message || 'Unable to load merchant analytics.');
    } finally {
      setLoading(false);
    }
  }, [business?._id, isStoreActive, dateFilterParams, granularity, custPage]);

  const loadProductPerformance = useCallback(async () => {
    if (!business?._id || !isStoreActive) return;
    setProductsLoading(true);
    try {
      const res = await api.getMerchantAnalyticsProducts(business._id, {
        ...dateFilterParams,
        category: prodCategory !== 'all' ? prodCategory : undefined,
        q: debouncedProdSearch || undefined,
        sortBy: prodSortBy,
        sortOrder: prodSortOrder,
        page: prodPage,
        limit: 10,
      });
      if (res.success && res.data) {
        setProductsData(res.data);
      }
    } finally {
      setProductsLoading(false);
    }
  }, [
    business?._id,
    isStoreActive,
    dateFilterParams,
    prodCategory,
    debouncedProdSearch,
    prodSortBy,
    prodSortOrder,
    prodPage,
  ]);

  useEffect(() => {
    loadCoreAnalytics();
  }, [loadCoreAnalytics]);

  useEffect(() => {
    loadProductPerformance();
  }, [loadProductPerformance]);

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customStart || !customEnd || customStart > customEnd) {
      setError('Start date must be on or before end date.');
      return;
    }
    setProdPage(1);
    setCustPage(1);
    setAppliedCustom({ startDate: customStart, endDate: customEnd });
  };

  const handleExportCsv = async (type: 'sales' | 'orders' | 'products') => {
    if (!business?._id) return;
    setExportingType(type);
    setExportError(null);
    const res = await api.downloadMerchantAnalyticsCsv(business._id, {
      type,
      ...dateFilterParams,
      category: type === 'products' && prodCategory !== 'all' ? prodCategory : undefined,
      q: type === 'products' && debouncedProdSearch ? debouncedProdSearch : undefined,
    });
    setExportingType(null);
    if (!res.success) {
      setExportError(res.message || 'Could not export CSV report.');
    }
  };

  if (!business) {
    return (
      <div className="max-w-xl mx-auto py-12 text-center space-y-4">
        <h1 className="text-xl font-black text-neutral-900 dark:text-white">No Storefront Selected</h1>
        <Link
          to="/business/new"
          className="inline-flex px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
        >
          Register Your Business
        </Link>
      </div>
    );
  }

  if (!isStoreActive) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-xl font-black text-neutral-900 dark:text-white">
            Analytics Locked Until Storefront Verification
          </h1>
          <p className="text-xs text-neutral-500 max-w-md mx-auto">
            Your storefront <span className="font-semibold">{business.name}</span> is currently{' '}
            <span className="font-semibold uppercase">{business.status}</span>. Analytics become available once approved.
          </p>
          <Link
            to="/business/status"
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
          >
            Check Application Status
          </Link>
        </div>
      </div>
    );
  }

  if (loading && !overviewData) {
    return (
      <div className="max-w-7xl mx-auto space-y-6 animate-pulse">
        <div className="h-12 w-72 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3, 4, 5, 6, 7].map(i => (
            <div key={i} className="h-28 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-80 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
          <div className="h-80 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
        </div>
      </div>
    );
  }

  const ov = overviewData?.overview;
  const series = trendsData?.activeSeries || [];
  const fulfillmentRows = ordersData?.fulfillmentDistribution || [];
  const statusRows = ordersData?.statusDistribution || [];
  const productChartData = (productsData?.bestSelling || []).slice(0, 5);

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Header + Date Filter Controls + CSV Export */}
      <div className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
                Merchant Analytics &amp; Reports
              </h1>
              {overviewData?.timezone && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                  <Clock className="w-3 h-3 text-amber-500" />
                  {overviewData.timezone}
                </span>
              )}
            </div>
            <p className="text-xs text-neutral-500 mt-0.5">
              Verified gross/net sales, order breakdowns, customer cohorts, inventory velocity &amp; promo performance for{' '}
              <strong>{business.name}</strong>
              {overviewData?.dateRange
                ? ` (${overviewData.dateRange.startDate} to ${overviewData.dateRange.endDate})`
                : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['sales', 'orders', 'products'] as const).map(exportType => (
              <button
                key={exportType}
                type="button"
                disabled={exportingType !== null}
                onClick={() => handleExportCsv(exportType)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 hover:bg-neutral-50 dark:hover:bg-neutral-800 text-xs font-bold text-neutral-700 dark:text-neutral-200 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-amber-500" />
                {exportingType === exportType
                  ? 'Exporting...'
                  : `${exportType.charAt(0).toUpperCase() + exportType.slice(1)} CSV`}
              </button>
            ))}

            <button
              type="button"
              onClick={() => {
                loadCoreAnalytics();
                loadProductPerformance();
              }}
              disabled={loading}
              className="p-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200"
              title="Refresh all metrics"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Date Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-amber-500 mx-1" />
            {RANGE_PRESETS.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setProdPage(1);
                  setCustPage(1);
                  setRange(opt.value);
                  if (opt.value === 'custom' && !appliedCustom) {
                    setAppliedCustom({ startDate: customStart, endDate: customEnd });
                  }
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${
                  range === opt.value
                    ? 'bg-amber-500 text-neutral-950 shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {range === 'custom' && (
            <form onSubmit={handleApplyCustomRange} className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                value={customStart}
                onChange={e => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
              <span className="text-neutral-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={e => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold"
              >
                Apply
              </button>
            </form>
          )}
        </div>
      </div>

      {(error || exportError) && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error || exportError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setExportError(null);
              loadCoreAnalytics();
            }}
            className="font-bold underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Accounting Transparency Banner */}
      {overviewData?.definitions && (
        <div className="p-4 rounded-2xl bg-neutral-100/80 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-400 space-y-1">
          <p className="flex items-start gap-2">
            <Info className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
            <span>
              <strong>Net Revenue vs Gross Sales:</strong> {overviewData.definitions.netRevenue}
            </span>
          </p>
          {(ov?.unpaidCompletedOrdersCount || 0) > 0 && (
            <p className="pl-5 text-amber-700 dark:text-amber-300 font-semibold">
              Note: {ov!.unpaidCompletedOrdersCount} completed order(s) totalling{' '}
              {formatCurrency(ov!.unpaidCompletedAmount)} still have pending payment confirmation and are excluded from Net Revenue.
            </p>
          )}
        </div>
      )}

      {/* Section 2: Overview Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Net Revenue</span>
            {ov?.revenueChangePercent !== null && ov?.revenueChangePercent !== undefined && ov.revenueChangePercent < 0 ? (
              <TrendingDown className="w-4 h-4 text-red-500" />
            ) : (
              <TrendingUp className="w-4 h-4 text-emerald-500" />
            )}
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
            {formatCurrency(ov?.netRevenue || 0)}
          </div>
          <p className="text-[11px] text-neutral-500">
            Gross: <strong className="text-neutral-800 dark:text-neutral-200">{formatCurrency(ov?.grossSales || 0)}</strong>
            {ov?.revenueChangePercent !== null && ov?.revenueChangePercent !== undefined && (
              <span
                className={`ml-2 font-bold ${
                  ov.revenueChangePercent >= 0 ? 'text-emerald-600' : 'text-red-500'
                }`}
              >
                {ov.revenueChangePercent >= 0 ? '+' : ''}
                {ov.revenueChangePercent}%
              </span>
            )}
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Discounts &amp; Refunds</span>
            <Tag className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
            {formatCurrency((ov?.discountsApplied || 0) + (ov?.refundedAmount || 0))}
          </div>
          <p className="text-[11px] text-neutral-500">
            Discounts: {formatCurrency(ov?.discountsApplied || 0)} · Refunds:{' '}
            <span className="text-red-500 font-semibold">{formatCurrency(ov?.refundedAmount || 0)}</span>
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Total Orders &amp; AOV</span>
            <ShoppingBag className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
            {ov?.totalOrders || 0}
            <span className="text-xs font-semibold text-neutral-400 ml-2">
              AOV {formatCurrency(ov?.avgOrderValue || 0)}
            </span>
          </div>
          <p className="text-[11px] text-neutral-500">
            Completed: <strong className="text-emerald-600">{ov?.completedOrdersCount || 0}</strong> · Pending:{' '}
            <strong>{ov?.pendingOrdersCount || 0}</strong> · Cancelled:{' '}
            <strong className="text-red-500">{ov?.cancelledOrdersCount || 0}</strong>
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Catalog &amp; Customers</span>
            <Users className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
            {ov?.totalCustomers || 0} <span className="text-xs font-semibold text-neutral-400">buyers</span>
          </div>
          <p className="text-[11px] text-neutral-500">
            Products: <strong>{ov?.activeProducts || 0}/{ov?.totalProducts || 0}</strong> active · Low stock:{' '}
            <strong className="text-amber-600">{ov?.lowStockProducts || 0}</strong>
          </p>
        </div>
      </div>

      {/* Extra Secondary Overview Strip (Ratings, Pending Unpaid, Delivery Fees, Offers) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between">
          <span className="text-neutral-500">Avg Product Rating</span>
          <strong className="text-neutral-900 dark:text-white flex items-center gap-1">
            <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
            {ov?.averageProductRating !== null && ov?.averageProductRating !== undefined
              ? `${ov.averageProductRating.toFixed(1)} (${ov.productRatingCount})`
              : 'No ratings yet'}
          </strong>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between">
          <span className="text-neutral-500">Unpaid / Pending</span>
          <strong className="text-amber-600 dark:text-amber-400 tabular-nums">
            {formatCurrency(ov?.unpaidCompletedAmount || 0)}
          </strong>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between">
          <span className="text-neutral-500">Delivery Fees Collected</span>
          <strong className="text-neutral-900 dark:text-white tabular-nums">
            {formatCurrency(ov?.deliveryFeesCollected || 0)}
          </strong>
        </div>

        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between">
          <span className="text-neutral-500">Active Offers</span>
          <strong className="text-neutral-900 dark:text-white">
            {ov?.activeOffersCount || 0} / {ov?.totalOffersCreated || 0}
          </strong>
        </div>
      </div>

      {/* Section 3: Sales & Revenue Charts */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-500" />
              Sales, Revenue &amp; AOV Trends
            </h2>
            <p className="text-[11px] text-neutral-500">
              Time-series aggregated in store timezone ({overviewData?.timezone})
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-neutral-800 rounded-xl">
            {(['auto', 'daily', 'weekly', 'monthly'] as const).map(g => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`px-3 py-1 rounded-lg text-[11px] font-bold capitalize ${
                  granularity === g
                    ? 'bg-white dark:bg-neutral-950 text-neutral-900 dark:text-white shadow-xs'
                    : 'text-neutral-500'
                }`}
              >
                {g}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
              Gross Sales vs Net Revenue ({trendsData?.granularity || 'daily'})
            </h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <defs>
                    <linearGradient id="netGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#737373' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#737373' }} />
                  <Tooltip
                    formatter={(value: any, name: any) => [formatCurrency(value), String(name)]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="grossSales"
                    name="Gross Sales"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    fillOpacity={0.08}
                    fill="#f59e0b"
                  />
                  <Area
                    type="monotone"
                    dataKey="netRevenue"
                    name="Net Revenue"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#netGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
              Order Volume &amp; Average Order Value
            </h3>
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#737373' }} />
                  <YAxis yAxisId="left" allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: '#737373' }} />
                  <Tooltip
                    formatter={(value: any, name: any) =>
                      String(name).includes('AOV')
                        ? [formatCurrency(value), String(name)]
                        : [value, String(name)]
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    yAxisId="left"
                    dataKey="completedOrders"
                    name="Completed Orders"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    barSize={18}
                  />
                  <Bar
                    yAxisId="left"
                    dataKey="cancelledOrders"
                    name="Cancelled/Rejected"
                    fill="#ef4444"
                    radius={[4, 4, 0, 0]}
                    barSize={18}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="avgOrderValue"
                    name="Avg Order Value (AOV)"
                    stroke="#6366f1"
                    strokeWidth={2}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Section 5: Order & Fulfillment Distribution Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                Orders by Status
              </h3>
              <p className="text-[11px] text-neutral-500">
                Completion rate: <strong>{ordersData?.summary.completionRatePercent ?? 0}%</strong> · Cancellation rate:{' '}
                <strong>{ordersData?.summary.cancellationRatePercent ?? 0}%</strong>
              </p>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={statusRows}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#737373' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} />
                <Tooltip />
                <Bar dataKey="count" name="Orders" radius={[6, 6, 0, 0]} barSize={28}>
                  {statusRows.map(s => (
                    <Cell key={s.name} fill={STATUS_COLORS[s.name] || '#f59e0b'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
            <Truck className="w-4 h-4 text-amber-500" />
            Fulfilment Method Split (Pickup vs Delivery)
          </h3>

          {(ordersData?.summary.totalOrders || 0) === 0 ? (
            <div className="py-16 text-center text-xs text-neutral-400">
              No orders placed in this date range yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={fulfillmentRows}
                      dataKey="count"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={72}
                    >
                      <Cell fill="#f59e0b" />
                      <Cell fill="#0ea5e9" />
                    </Pie>
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="space-y-3 text-xs">
                {fulfillmentRows.map(f => (
                  <div
                    key={f.type}
                    className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 space-y-1"
                  >
                    <div className="flex justify-between font-bold text-neutral-900 dark:text-white">
                      <span>{f.label}</span>
                      <span>
                        {f.count} ({f.sharePercent}%)
                      </span>
                    </div>
                    <p className="text-[11px] text-neutral-500">
                      Net Revenue: <strong>{formatCurrency(f.netRevenue)}</strong>
                      {f.type === 'delivery'
                        ? ` · Fees: ${formatCurrency(f.deliveryFeesCollected)}`
                        : ''}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Section 4: Product Performance Analytics */}
      <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-500" />
              Product &amp; Variant Performance
            </h2>
            <p className="text-[11px] text-neutral-500">
              Historical order-item snapshots · {productsData?.hasAnyTrackedProductViews ? 'Product view conversion tracked' : 'Conversion shows N/A where product view telemetry has not been recorded'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={prodSearchInput}
                onChange={e => setProdSearchInput(e.target.value)}
                placeholder="Search product or SKU..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>

            <select
              value={prodCategory}
              onChange={e => {
                setProdCategory(e.target.value);
                setProdPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Categories</option>
              {(productsData?.categories || []).map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={`${prodSortBy}:${prodSortOrder}`}
              onChange={e => {
                const [by, ord] = e.target.value.split(':') as any;
                setProdSortBy(by);
                setProdSortOrder(ord);
                setProdPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="unitsSold:desc">Units Sold (High → Low)</option>
              <option value="unitsSold:asc">Units Sold (Low → High)</option>
              <option value="netRevenue:desc">Net Revenue (High → Low)</option>
              <option value="grossRevenue:desc">Gross Sales (High → Low)</option>
              <option value="stock:asc">Stock Level (Low → High)</option>
            </select>
          </div>
        </div>

        {/* Product Bar Chart + Best/Lowest Highlights */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-64">
            {productChartData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-neutral-400 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
                No paid product sales in this period yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={productChartData} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#737373' }} />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={120}
                    tick={{ fontSize: 11, fill: '#737373' }}
                  />
                  <Tooltip
                    formatter={(value: any, name: any) =>
                      String(name).includes('Revenue')
                        ? [formatCurrency(value), String(name)]
                        : [value, String(name)]
                    }
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="unitsSold" name="Units Sold" fill="#f59e0b" radius={[0, 4, 4, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-3 text-xs">
            <div className="p-4 rounded-2xl bg-emerald-50/50 dark:bg-emerald-950/15 border border-emerald-200/70 dark:border-emerald-900/40 space-y-2">
              <span className="font-bold text-emerald-800 dark:text-emerald-300 block">
                Top Best-Sellers
              </span>
              {(productsData?.bestSelling || []).length === 0 ? (
                <p className="text-[11px] text-neutral-500">No completed paid sales yet.</p>
              ) : (
                productsData!.bestSelling.slice(0, 3).map(b => (
                  <div key={b.productId} className="flex justify-between text-[11px]">
                    <span className="truncate font-semibold text-neutral-800 dark:text-neutral-200">{b.name}</span>
                    <span className="text-neutral-600 dark:text-neutral-400 shrink-0">
                      {b.unitsSold}u · {formatCurrency(b.netRevenue)}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/70 dark:border-neutral-800 space-y-2">
              <span className="font-bold text-neutral-800 dark:text-neutral-200 block">
                Lowest-Selling Active Items
              </span>
              {(productsData?.lowestSelling || []).length === 0 ? (
                <p className="text-[11px] text-neutral-500">No catalog items found.</p>
              ) : (
                productsData!.lowestSelling.slice(0, 3).map(l => (
                  <div key={l.productId} className="flex justify-between text-[11px]">
                    <span className="truncate font-semibold text-neutral-800 dark:text-neutral-200">{l.name}</span>
                    <span className="text-neutral-500 shrink-0">{l.unitsSold} sold</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Detailed Paginated Product Table with Variant Drill-Down */}
        <div className="overflow-x-auto border border-neutral-200/80 dark:border-neutral-800 rounded-2xl">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500 uppercase text-[10px]">
              <tr>
                <th className="px-4 py-3">Product / Variant</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3 text-right">Units Sold</th>
                <th className="px-4 py-3 text-right">Net Revenue</th>
                <th className="px-4 py-3 text-right">Stock</th>
                <th className="px-4 py-3 text-right">Conversion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {productsLoading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-neutral-400">
                    Updating product table...
                  </td>
                </tr>
              ) : (productsData?.items || []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-neutral-400">
                    No matching products found.
                  </td>
                </tr>
              ) : (
                productsData!.items.map(prod => {
                  const expanded = expandedVariantsProdId === prod.productId;
                  return (
                    <React.Fragment key={prod.productId}>
                      <tr className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            {prod.variants.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedVariantsProdId(expanded ? null : prod.productId)
                                }
                                className="p-0.5 rounded hover:bg-neutral-200 dark:hover:bg-neutral-700"
                              >
                                {expanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            <div>
                              <span className="font-bold text-neutral-900 dark:text-white block">
                                {prod.name}
                              </span>
                              {prod.sku && (
                                <span className="text-[10px] font-mono text-neutral-400">
                                  SKU: {prod.sku}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-neutral-500">{prod.category}</td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">
                          {prod.unitsSold}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-neutral-900 dark:text-white tabular-nums">
                          {formatCurrency(prod.netRevenue)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              prod.stockStatus === 'out_of_stock'
                                ? 'bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                                : prod.stockStatus === 'low_stock'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            }`}
                          >
                            {prod.currentStock === null ? 'Untracked' : prod.currentStock}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right text-neutral-500">
                          {prod.conversionRate !== null
                            ? `${prod.conversionRate}% (${prod.trackedViews}v)`
                            : 'N/A'}
                        </td>
                      </tr>
                      {expanded &&
                        prod.variants.map(v => (
                          <tr
                            key={`${prod.productId}-${v.variantId}`}
                            className="bg-amber-50/30 dark:bg-amber-950/10 text-[11px]"
                          >
                            <td className="pl-11 pr-4 py-2 text-neutral-700 dark:text-neutral-300">
                              ↳ {v.variantName}{' '}
                              {v.sku ? (
                                <span className="font-mono text-neutral-400 ml-1">({v.sku})</span>
                              ) : null}
                            </td>
                            <td className="px-4 py-2 text-neutral-400">Variant</td>
                            <td className="px-4 py-2 text-right font-semibold">{v.unitsSold}</td>
                            <td className="px-4 py-2 text-right font-semibold">
                              {formatCurrency(v.netRevenue)}
                            </td>
                            <td className="px-4 py-2 text-right">
                              {v.currentStock === null ? '—' : v.currentStock}
                            </td>
                            <td className="px-4 py-2 text-right text-neutral-400">—</td>
                          </tr>
                        ))}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {productsData && productsData.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between text-xs text-neutral-500">
            <span>
              Page {productsData.pagination.page} of {productsData.pagination.totalPages} ({productsData.pagination.total} items)
            </span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={!productsData.pagination.hasPrevPage}
                onClick={() => setProdPage(p => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!productsData.pagination.hasNextPage}
                onClick={() => setProdPage(p => p + 1)}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Section 6 & 7: Customer Analytics + Inventory Velocity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Customer Insights */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-500" />
                Customer Analytics
              </h3>
              <p className="text-[11px] text-neutral-500">
                Repeat rate: <strong>{customersData?.summary.repeatPurchaseRatePercent ?? 0}%</strong> · Avg frequency:{' '}
                <strong>{customersData?.summary.avgOrderFrequency ?? 0} orders/buyer</strong>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
            <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50">
              <span className="text-[10px] text-neutral-400 block">Period Unique</span>
              <strong className="text-lg font-black text-neutral-900 dark:text-white">
                {customersData?.summary.totalUniqueCustomers ?? 0}
              </strong>
            </div>
            <div className="p-3 rounded-2xl bg-sky-50/60 dark:bg-sky-950/20">
              <span className="text-[10px] text-sky-600 dark:text-sky-400 block">New Buyers</span>
              <strong className="text-lg font-black text-sky-700 dark:text-sky-300">
                {customersData?.summary.newCustomers ?? 0}
              </strong>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/20">
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 block">Returning</span>
              <strong className="text-lg font-black text-emerald-700 dark:text-emerald-300">
                {customersData?.summary.returningCustomers ?? 0}
              </strong>
            </div>
          </div>

          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={customersData?.activityChart || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#737373' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="newCustomers" name="New Customers" stackId="a" fill="#0ea5e9" />
                <Bar
                  dataKey="returningCustomers"
                  name="Returning Customers"
                  stackId="a"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
              Top Customers by Paid Spend (Privacy Protected)
            </h4>
            {(customersData?.topCustomers || []).length === 0 ? (
              <p className="text-xs text-neutral-400 py-4 text-center">
                No customer purchase activity in this period.
              </p>
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl overflow-hidden text-xs">
                {customersData!.topCustomers.slice(0, 5).map(c => (
                  <div key={c.customerRef} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-neutral-900 dark:text-white">
                        {c.customerName}
                      </span>
                      <span className="text-[10px] font-mono text-neutral-400 ml-1.5">
                        {c.customerRef}
                      </span>
                      <span
                        className={`ml-2 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                          c.customerType === 'New'
                            ? 'bg-sky-100 text-sky-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {c.customerType}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-neutral-900 dark:text-white tabular-nums block">
                        {formatCurrency(c.totalSpend)}
                      </span>
                      <span className="text-[10px] text-neutral-400">
                        {c.ordersCount} order(s)
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Inventory & Movement Velocity */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
                <Package className="w-4 h-4 text-amber-500" />
                Inventory Health &amp; Velocity
              </h3>
              <p className="text-[11px] text-neutral-500">
                Single source of truth across standalone and variant-tracked SKUs
              </p>
            </div>
            <Link
              to="/business/inventory"
              className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline"
            >
              Open Inventory
            </Link>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center text-xs">
            <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <span className="text-[10px] text-neutral-400 block">In Stock</span>
              <strong className="text-base font-black text-emerald-600">
                {inventoryData?.summary.inStockProducts ?? 0}
              </strong>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20">
              <span className="text-[10px] text-amber-700 dark:text-amber-400 block">Low Stock</span>
              <strong className="text-base font-black text-amber-600">
                {inventoryData?.summary.lowStockProducts ?? 0}
              </strong>
            </div>
            <div className="p-2.5 rounded-xl bg-red-50/70 dark:bg-red-950/20">
              <span className="text-[10px] text-red-600 dark:text-red-400 block">Out Stock</span>
              <strong className="text-base font-black text-red-600">
                {inventoryData?.summary.outOfStockProducts ?? 0}
              </strong>
            </div>
            <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50">
              <span className="text-[10px] text-neutral-400 block">Total Units</span>
              <strong className="text-base font-black text-neutral-900 dark:text-white">
                {inventoryData?.summary.totalStockUnits ?? 0}
              </strong>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 space-y-2">
              <span className="font-bold text-neutral-900 dark:text-white block">
                Fast-Moving Items
              </span>
              {(inventoryData?.fastMovingProducts || []).length === 0 ? (
                <p className="text-[11px] text-neutral-400">No fast movers recorded yet.</p>
              ) : (
                inventoryData!.fastMovingProducts.slice(0, 4).map(fp => (
                  <div key={fp.productId} className="flex justify-between text-[11px]">
                    <span className="truncate font-medium">{fp.name}</span>
                    <span className="font-bold text-emerald-600 shrink-0">{fp.unitsSold} sold</span>
                  </div>
                ))
              )}
            </div>

            <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 space-y-2">
              <span className="font-bold text-neutral-900 dark:text-white block">
                Slow-Moving Stock
              </span>
              {(inventoryData?.slowMovingProducts || []).length === 0 ? (
                <p className="text-[11px] text-neutral-400">No slow-moving stock in this window.</p>
              ) : (
                inventoryData!.slowMovingProducts.slice(0, 4).map(sp => (
                  <div key={sp.productId} className="flex justify-between text-[11px]">
                    <span className="truncate font-medium">{sp.name}</span>
                    <span className="text-neutral-500 shrink-0">
                      {sp.unitsSold} sold ({sp.currentStock ?? 0} left)
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
              Stock Movement Audit Summary (Period)
            </h4>
            {(inventoryData?.movementSummary || []).length === 0 ? (
              <p className="text-xs text-neutral-400">No inventory adjustments recorded in period.</p>
            ) : (
              <div className="flex flex-wrap gap-2 text-[11px]">
                {inventoryData!.movementSummary.map(mv => (
                  <span
                    key={mv.movementType}
                    className="px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold"
                  >
                    {MOVEMENT_LABELS[mv.movementType] || mv.movementType}: {mv.count} ({mv.totalQuantityDelta >= 0 ? '+' : ''}
                    {mv.totalQuantityDelta})
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Section 8: Offer & Coupon Performance */}
      <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white flex items-center gap-2">
              <Tag className="w-4 h-4 text-amber-500" />
              Offers &amp; Discounts Performance
            </h3>
            <p className="text-[11px] text-neutral-500">
              Counts only verified paid non-cancelled checkouts (abandoned or failed payments excluded)
            </p>
          </div>
          <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4" />
            Promo Share: {offersData?.summary.promotionalSharePercent ?? 0}% of Net Sales
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50">
            <span className="text-[10px] text-neutral-400 block">Offers Created</span>
            <strong className="text-lg font-black text-neutral-900 dark:text-white">
              {offersData?.summary.totalOffersCreated ?? 0}
            </strong>
          </div>
          <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50">
            <span className="text-[10px] text-neutral-400 block">Currently Active</span>
            <strong className="text-lg font-black text-emerald-600">
              {offersData?.summary.activeOffersCount ?? 0}
            </strong>
          </div>
          <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50">
            <span className="text-[10px] text-neutral-400 block">Successful Uses</span>
            <strong className="text-lg font-black text-neutral-900 dark:text-white">
              {offersData?.summary.successfulRedemptions ?? 0}
            </strong>
          </div>
          <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50">
            <span className="text-[10px] text-neutral-400 block">Discounts Given</span>
            <strong className="text-lg font-black text-amber-600 tabular-nums">
              {formatCurrency(offersData?.summary.totalDiscountApplied ?? 0)}
            </strong>
          </div>
          <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50">
            <span className="text-[10px] text-neutral-400 block">Promo Net Sales</span>
            <strong className="text-lg font-black text-neutral-900 dark:text-white tabular-nums">
              {formatCurrency(offersData?.summary.promotionalSales ?? 0)}
            </strong>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={offersData?.usageTrends || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#737373' }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#737373' }} />
                <Tooltip
                  formatter={(value: any, name: any) =>
                    String(name).includes('Amount')
                      ? [formatCurrency(value), String(name)]
                      : [value, String(name)]
                  }
                />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="redemptions" name="Coupon Uses" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="lg:col-span-6">
            {(offersData?.offerBreakdown || []).length === 0 ? (
              <div className="py-12 text-center text-xs text-neutral-400">
                No promotional campaigns created yet.
              </div>
            ) : (
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl overflow-hidden text-xs max-h-56 overflow-y-auto">
                {offersData!.offerBreakdown.map(o => (
                  <div key={o.offerId} className="p-3 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-neutral-900 dark:text-white">{o.title}</span>
                      {o.couponCode && (
                        <span className="ml-2 px-1.5 py-0.5 rounded font-mono text-[10px] bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300">
                          {o.couponCode}
                        </span>
                      )}
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-neutral-900 dark:text-white tabular-nums block">
                        {formatCurrency(o.promotionalSales)}
                      </span>
                      <span className="text-[10px] text-neutral-500">
                        {o.redemptions} use(s) · -{formatCurrency(o.discountAmount)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
