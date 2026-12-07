import React, { useCallback, useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Download,
  IndianRupee,
  Package,
  Printer,
  RefreshCw,
  ShoppingBag,
  Store,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  SuperAdminFinancialReportResponse,
  SuperAdminMerchantPerformanceReportResponse,
  SuperAdminProductsReportResponse,
  SuperAdminReportsOverviewResponse,
  SuperAdminSalesReportResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

type ReportTab = 'overview' | 'sales' | 'financial' | 'products' | 'merchants';

const CHART_COLORS = ['#0284c7', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#ec4899', '#06b6d4', '#64748b'];

const TOOLTIP_STYLE = {
  backgroundColor: '#171717',
  border: '1px solid #262626',
  borderRadius: '10px',
  color: '#fff',
  fontSize: '11px',
};

function formatDate(val?: string | null) {
  if (!val) return '—';
  return new Date(val).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const AdminReportsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [tab, setTab] = useState<ReportTab>('overview');
  const [range, setRange] = useState('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [businessId, setBusinessId] = useState('all');
  const [category, setCategory] = useState('all');
  const [orderStatus, setOrderStatus] = useState('all');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [granularity, setGranularity] = useState<'auto' | 'daily' | 'weekly' | 'monthly'>('auto');

  const [overview, setOverview] = useState<SuperAdminReportsOverviewResponse | null>(null);
  const [salesReport, setSalesReport] = useState<SuperAdminSalesReportResponse | null>(null);
  const [financialReport, setFinancialReport] = useState<SuperAdminFinancialReportResponse | null>(null);
  const [productsReport, setProductsReport] = useState<SuperAdminProductsReportResponse | null>(null);
  const [merchantsReport, setMerchantsReport] = useState<SuperAdminMerchantPerformanceReportResponse | null>(null);

  const [salesPage, setSalesPage] = useState(1);
  const [merchPage, setMerchPage] = useState(1);
  const [merchSort, setMerchSort] = useState('revenue_desc');

  const [loading, setLoading] = useState(true);
  const [tabLoading, setTabLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const buildFilterParams = useCallback(
    (extra?: Record<string, any>) => ({
      range,
      startDate: range === 'custom' ? startDate || undefined : undefined,
      endDate: range === 'custom' ? endDate || undefined : undefined,
      businessId,
      category,
      orderStatus,
      paymentStatus,
      granularity,
      ...(extra || {}),
    }),
    [range, startDate, endDate, businessId, category, orderStatus, paymentStatus, granularity]
  );

  const loadOverview = useCallback(async () => {
    if (!isSuperAdmin) return;
    if (range === 'custom' && (!startDate || !endDate)) return;
    setLoading(true);
    setError(null);
    const res = await api.getSuperAdminReportsOverview(buildFilterParams());
    if (res.success && res.data) {
      setOverview(res.data);
    } else {
      setError(res.message || 'Failed to load reports overview.');
    }
    setLoading(false);
  }, [isSuperAdmin, range, startDate, endDate, buildFilterParams]);

  const loadActiveTabDetail = useCallback(async () => {
    if (!isSuperAdmin) return;
    if (range === 'custom' && (!startDate || !endDate)) return;
    if (tab === 'overview') return;
    setTabLoading(true);
    setError(null);
    if (tab === 'sales') {
      const res = await api.getSuperAdminSalesReport(buildFilterParams({ page: salesPage, limit: 15 }));
      if (res.success && res.data) setSalesReport(res.data);
      else setError(res.message || 'Failed to load sales report.');
    } else if (tab === 'financial') {
      const res = await api.getSuperAdminFinancialReport(buildFilterParams());
      if (res.success && res.data) setFinancialReport(res.data);
      else setError(res.message || 'Failed to load financial report.');
    } else if (tab === 'products') {
      const res = await api.getSuperAdminProductsReport(buildFilterParams());
      if (res.success && res.data) setProductsReport(res.data);
      else setError(res.message || 'Failed to load products report.');
    } else if (tab === 'merchants') {
      const res = await api.getSuperAdminMerchantsReport(
        buildFilterParams({ page: merchPage, limit: 15, sort: merchSort })
      );
      if (res.success && res.data) setMerchantsReport(res.data);
      else setError(res.message || 'Failed to load merchant performance report.');
    }
    setTabLoading(false);
  }, [isSuperAdmin, tab, range, startDate, endDate, salesPage, merchPage, merchSort, buildFilterParams]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadActiveTabDetail();
  }, [loadActiveTabDetail]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h2 className="font-bold text-base">SuperAdmin Authorization Required</h2>
        <p className="text-sm mt-1">
          Marketplace analytics reports and financial exports are restricted to platform SuperAdmins.
        </p>
      </div>
    );
  }

  const handleExportCsv = async (sectionOverride?: ReportTab) => {
    setExporting(true);
    setError(null);
    const targetSection = sectionOverride || (tab === 'overview' ? 'sales' : tab);
    const res = await api.exportSuperAdminReportCsv(buildFilterParams({ section: targetSection }));
    setExporting(false);
    if (!res.success) {
      setError(res.message || 'Report CSV export failed.');
    }
  };

  const resetFilters = () => {
    setRange('30d');
    setStartDate('');
    setEndDate('');
    setBusinessId('all');
    setCategory('all');
    setOrderStatus('all');
    setPaymentStatus('all');
    setGranularity('auto');
    setSalesPage(1);
    setMerchPage(1);
  };

  const salesTrends = overview?.charts.salesTrends || [];
  const userGrowth = overview?.charts.userGrowth || [];
  const orderStatuses = overview?.charts.orderStatusDistribution || [];
  const paymentStatuses = overview?.charts.paymentStatusDistribution || [];
  const categoryBreakdown = overview?.charts.categorySalesBreakdown || [];
  const merchantCompare = overview?.charts.merchantComparison || [];
  const paymentRecon = overview?.charts.paymentMethodReconciliation || [];

  return (
    <div className="space-y-6">
      {/* Header + Export Controls */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <BarChart3 className="w-6 h-6 text-amber-500" />
            SuperAdmin Analytics & Reports
          </h1>
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
            Verified marketplace sales, financial reconciliation, inventory health, and merchant performance reports ({overview?.dateWindow.timezone || 'Asia/Kolkata'}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            disabled={loading || exporting}
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-bold hover:opacity-90 disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            {exporting ? 'Exporting...' : `Export ${tab === 'overview' ? 'Sales' : tab} CSV`}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-slate-700 dark:text-neutral-200"
          >
            <Printer className="w-4 h-4" /> Print View
          </button>
          <button
            type="button"
            onClick={() => {
              void loadOverview();
              void loadActiveTabDetail();
            }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3 print:hidden">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setSalesPage(1);
              setMerchPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="today">Today</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="previous_month">Previous Month</option>
            <option value="this_year">This Year</option>
            <option value="all">All Time</option>
            <option value="custom">Custom Date Range</option>
          </select>

          <select
            value={businessId}
            onChange={(e) => {
              setBusinessId(e.target.value);
              setSalesPage(1);
              setMerchPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Businesses</option>
            {(overview?.filterOptions.businesses || []).map((b) => (
              <option key={b._id} value={b._id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setSalesPage(1);
              setMerchPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Categories</option>
            {(overview?.filterOptions.categories || []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={orderStatus}
            onChange={(e) => {
              setOrderStatus(e.target.value);
              setSalesPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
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
          </select>

          <select
            value={paymentStatus}
            onChange={(e) => {
              setPaymentStatus(e.target.value);
              setSalesPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Payment Statuses</option>
            <option value="paid">Paid</option>
            <option value="pending">Pending Collection</option>
            <option value="failed">Failed</option>
            <option value="refunded">Refunded</option>
          </select>

          <select
            value={granularity}
            onChange={(e) => setGranularity(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="auto">Granularity: Auto</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
          </select>
        </div>

        {range === 'custom' && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <label className="text-xs text-slate-500 flex items-center gap-2">
              Start
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-2">
              End
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium"
            >
              Reset
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-xs font-medium flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {error}
        </div>
      )}

      {/* Financial Disambiguation Note */}
      <div className="rounded-xl border border-sky-200/80 bg-sky-50/50 dark:bg-sky-950/20 px-4 py-3 text-xs text-sky-900 dark:text-sky-200">
        <strong>Accounting Transparency:</strong> Unpaid/pending COD and Pay-at-Store orders are tracked strictly under <strong>Pending Collection</strong> and are never counted in <strong>Collected Revenue</strong> until payment verification completes.
      </div>

      {/* Category Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-neutral-800 pb-2 print:hidden">
        {[
          { key: 'overview', label: 'Marketplace Overview', icon: TrendingUp },
          { key: 'sales', label: 'Sales & Orders', icon: ShoppingBag },
          { key: 'financial', label: 'Financial & Settlements', icon: IndianRupee },
          { key: 'products', label: 'Products & Inventory', icon: Package },
          { key: 'merchants', label: 'Merchant Performance', icon: Store },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key as ReportTab)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold ${
                active
                  ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-neutral-950'
                  : 'bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 text-slate-600'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Top KPI Cards (Always live-synced to active filters) */}
      {overview && (
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Customers / Merchants</p>
            <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {overview.marketplace.totalCustomersAllTime} / {overview.marketplace.totalMerchantsAllTime}
            </p>
            <p className="text-[11px] text-emerald-600 mt-0.5">
              +{overview.marketplace.newCustomersInRange} cust / +{overview.marketplace.newMerchantsInRange} merch
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Approved Businesses & Products</p>
            <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {overview.marketplace.approvedBusinesses} / {overview.marketplace.totalProducts}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">Active verified catalog</p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
            <p className="text-[11px] font-semibold text-slate-500">Filtered Orders (Done/Pend/Canc)</p>
            <p className="text-lg font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
              {overview.sales.totalOrders}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {overview.sales.completedOrders} / {overview.sales.pendingOrders} / {overview.sales.cancelledOrders}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
            <p className="text-[11px] font-semibold text-emerald-700">Collected Net Revenue</p>
            <p className="text-lg font-bold text-emerald-800 dark:text-emerald-200 mt-1 tabular-nums">
              {formatCurrency(overview.financial.collectedRevenueNet)}
            </p>
            <p className="text-[11px] text-emerald-700 mt-0.5">
              AOV: {formatCurrency(overview.sales.averageOrderValue)}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 dark:bg-amber-950/20 p-4">
            <p className="text-[11px] font-semibold text-amber-700">Pending / Refunds</p>
            <p className="text-lg font-bold text-amber-800 dark:text-amber-200 mt-1 tabular-nums">
              {formatCurrency(overview.financial.pendingPaymentsAmount)}
            </p>
            <p className="text-[11px] text-rose-600 mt-0.5">
              Refunds: {formatCurrency(overview.financial.refundedAmount)}
            </p>
          </div>
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 dark:bg-indigo-950/20 p-4">
            <p className="text-[11px] font-semibold text-indigo-700">Commission / Settled</p>
            <p className="text-lg font-bold text-indigo-800 dark:text-indigo-200 mt-1 tabular-nums">
              {formatCurrency(overview.financial.platformCommissionNet)}
            </p>
            <p className="text-[11px] text-indigo-700 mt-0.5">
              Settled: {formatCurrency(overview.financial.completedSettlementsAmount)}
            </p>
          </div>
        </div>
      )}

      {/* TAB: OVERVIEW CHARTS */}
      {tab === 'overview' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Revenue Trends */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Revenue & Order Value Trends ({overview.dateWindow.granularity})
            </h3>
            {salesTrends.length === 0 ? (
              <p className="text-xs text-slate-400 py-14 text-center">No order trend data for selected filters.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={salesTrends}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="dateKey" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area
                      type="monotone"
                      dataKey="grossOrderValue"
                      name="Gross Order Value (₹)"
                      stroke="#64748b"
                      fill="#94a3b8"
                      fillOpacity={0.15}
                    />
                    <Area
                      type="monotone"
                      dataKey="collectedRevenue"
                      name="Collected Revenue (₹)"
                      stroke="#10b981"
                      fill="#10b981"
                      fillOpacity={0.25}
                    />
                    <Area
                      type="monotone"
                      dataKey="refundedAmount"
                      name="Refunded (₹)"
                      stroke="#ef4444"
                      fill="#ef4444"
                      fillOpacity={0.15}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Order Volume Trends */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Order Volume Trends
            </h3>
            {salesTrends.length === 0 ? (
              <p className="text-xs text-slate-400 py-14 text-center">No order volume data available.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={salesTrends}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="dateKey" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="completedOrders" name="Completed" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="cancelledOrders" name="Cancelled" fill="#ef4444" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Payment Status & Order Status Pies */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Order Status Mix</h3>
              {orderStatuses.length === 0 ? (
                <p className="text-xs text-slate-400 py-12 text-center">No orders</p>
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={orderStatuses} dataKey="count" nameKey="status" innerRadius={40} outerRadius={70}>
                        {orderStatuses.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Payment Status Mix</h3>
              {paymentStatuses.length === 0 ? (
                <p className="text-xs text-slate-400 py-12 text-center">No payments</p>
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={paymentStatuses} dataKey="count" nameKey="status" innerRadius={40} outerRadius={70}>
                        {paymentStatuses.map((_, i) => (
                          <Cell key={i} fill={CHART_COLORS[(i + 2) % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Customer & Merchant Growth */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Customer & Merchant Growth
            </h3>
            {userGrowth.length === 0 ? (
              <p className="text-xs text-slate-400 py-14 text-center">No new registrations in range.</p>
            ) : (
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={userGrowth}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="dateKey" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="newCustomers" name="Customers" stroke="#0284c7" strokeWidth={2} />
                    <Line type="monotone" dataKey="newMerchants" name="Merchants" stroke="#f59e0b" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Category Sales Breakdown */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Category Sales Breakdown
            </h3>
            {categoryBreakdown.length === 0 ? (
              <p className="text-xs text-slate-400 py-12 text-center">No category sales recorded.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={categoryBreakdown} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis type="number" tick={{ fontSize: 10 }} />
                    <YAxis dataKey="category" type="category" width={110} tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="collectedSales" name="Collected Sales (₹)" fill="#f59e0b" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Merchant Performance Comparison */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
              Top Merchants Revenue Comparison
            </h3>
            {merchantCompare.length === 0 ? (
              <p className="text-xs text-slate-400 py-12 text-center">No merchant order activity in range.</p>
            ) : (
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={merchantCompare}>
                    <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                    <XAxis dataKey="businessName" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Bar dataKey="collectedRevenue" name="Collected Revenue (₹)" fill="#0284c7" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: SALES & ORDERS */}
      {tab === 'sales' && (
        <div className="space-y-4">
          {tabLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading sales breakdown...</div>
          ) : !salesReport || salesReport.items.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500 rounded-2xl border bg-white">
              No matching orders found for current filters.
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 dark:bg-neutral-800/70 border-b border-slate-200 text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="py-3 px-4">Order # & Date</th>
                      <th className="py-3 px-4">Business</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Status / Method</th>
                      <th className="py-3 px-4">Total (₹)</th>
                      <th className="py-3 px-4">Commission (₹)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-neutral-800">
                    {salesReport.items.map((o) => (
                      <tr key={o._id}>
                        <td className="py-3 px-4">
                          <p className="font-mono font-bold text-slate-900 dark:text-white">{o.orderNumber}</p>
                          <p className="text-[11px] text-slate-400">{formatDate(o.createdAt)}</p>
                        </td>
                        <td className="py-3 px-4 font-medium">{o.businessName}</td>
                        <td className="py-3 px-4 text-slate-500">{o.customerDisplay}</td>
                        <td className="py-3 px-4">
                          <span className="font-semibold">{o.orderStatus}</span> • {o.paymentMethod} ({o.paymentStatus})
                        </td>
                        <td className="py-3 px-4 font-bold tabular-nums">{formatCurrency(o.totalAmount)}</td>
                        <td className="py-3 px-4 tabular-nums">{formatCurrency(o.platformCommission)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {salesReport.pagination.totalPages > 1 && (
                <div className="px-4 py-3 border-t flex items-center justify-between text-xs">
                  <span>
                    Page {salesReport.pagination.page} of {salesReport.pagination.totalPages} ({salesReport.pagination.total} orders)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!salesReport.pagination.hasPrevPage}
                      onClick={() => setSalesPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!salesReport.pagination.hasNextPage}
                      onClick={() => setSalesPage((p) => p + 1)}
                      className="p-1.5 rounded-lg border disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB: FINANCIAL & SETTLEMENTS */}
      {tab === 'financial' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Payment Method & COD / Pay-at-Store Reconciliation
              </h3>
              <button
                type="button"
                onClick={() => void handleExportCsv('financial')}
                className="text-xs font-semibold text-amber-600 hover:underline"
              >
                Export Financial CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-neutral-800 text-[11px] uppercase text-slate-500 border-b">
                  <tr>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Total / Paid</th>
                    <th className="py-3 px-4">Collected Net (₹)</th>
                    <th className="py-3 px-4">Pending Collection (₹)</th>
                    <th className="py-3 px-4">Failed (₹)</th>
                    <th className="py-3 px-4">Refunded (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-neutral-800">
                  {(financialReport?.paymentReconciliation || paymentRecon).map((r) => (
                    <tr key={r.paymentMethod}>
                      <td className="py-3 px-4 font-bold uppercase">{r.paymentMethod}</td>
                      <td className="py-3 px-4">
                        {r.totalOrders} orders ({'paidOrdersCount' in r ? r.paidOrdersCount : r.paidOrders} paid)
                      </td>
                      <td className="py-3 px-4 font-bold text-emerald-700 tabular-nums">
                        {formatCurrency(r.collectedAmount)}
                      </td>
                      <td className="py-3 px-4 text-amber-700 tabular-nums">
                        {formatCurrency('pendingCollectionAmount' in r ? r.pendingCollectionAmount : r.pendingAmount)}
                      </td>
                      <td className="py-3 px-4 text-rose-600 tabular-nums">
                        {formatCurrency(r.failedAmount)}
                      </td>
                      <td className="py-3 px-4 tabular-nums">{formatCurrency(r.refundedAmount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {financialReport && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-3">
                <h3 className="text-sm font-bold">Commission Ledger by Business</h3>
                {financialReport.commissionByBusiness.length === 0 ? (
                  <p className="text-xs text-slate-400">No commission records in range.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {financialReport.commissionByBusiness.map((c) => (
                      <div key={c.businessId} className="flex justify-between text-xs py-1.5 border-b border-slate-100">
                        <div>
                          <p className="font-semibold">{c.businessName}</p>
                          <p className="text-[11px] text-slate-400">{c.entriesCount} ledger entries</p>
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="font-bold">{formatCurrency(c.netCommission)}</p>
                          {c.reversals > 0 && (
                            <p className="text-[11px] text-rose-500">Reversed: -{formatCurrency(c.reversals)}</p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-5 space-y-3">
                <h3 className="text-sm font-bold">Settlement Batches</h3>
                {financialReport.settlements.length === 0 ? (
                  <p className="text-xs text-slate-400">No settlements created in selected range.</p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {financialReport.settlements.map((s) => (
                      <div key={s._id} className="flex justify-between text-xs py-1.5 border-b border-slate-100">
                        <div>
                          <p className="font-mono font-bold">{s.settlementNumber}</p>
                          <p className="text-[11px] text-slate-500">{s.businessName} • {s.status}</p>
                        </div>
                        <div className="text-right tabular-nums">
                          <p className="font-bold">{formatCurrency(s.netSettlementAmount)}</p>
                          <p className="text-[11px] text-slate-400">{formatDate(s.createdAt)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: PRODUCTS & INVENTORY */}
      {tab === 'products' && (
        <div className="space-y-6">
          {tabLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading product report...</div>
          ) : productsReport && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-xl border bg-white p-4">
                  <p className="text-xs text-slate-500">Newly Listed (Period)</p>
                  <p className="text-xl font-bold mt-1">{productsReport.listingActivity.newlyListedCount}</p>
                </div>
                <div className="rounded-xl border bg-white p-4">
                  <p className="text-xs text-slate-500">Low Stock (&le;5)</p>
                  <p className="text-xl font-bold text-amber-600 mt-1">{productsReport.lowStockProducts.length}</p>
                </div>
                <div className="rounded-xl border bg-white p-4">
                  <p className="text-xs text-slate-500">Out of Stock (0)</p>
                  <p className="text-xl font-bold text-rose-600 mt-1">{productsReport.outOfStockProducts.length}</p>
                </div>
                <div className="rounded-xl border bg-white p-4">
                  <p className="text-xs text-slate-500">Categories Tracked</p>
                  <p className="text-xl font-bold mt-1">{productsReport.categoryInventorySummary.length}</p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
                <div className="px-5 py-3 border-b flex items-center justify-between">
                  <h3 className="text-sm font-bold">Best-Selling Products</h3>
                  <button
                    type="button"
                    onClick={() => void handleExportCsv('products')}
                    className="text-xs font-semibold text-amber-600 hover:underline"
                  >
                    Export Products CSV
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 dark:bg-neutral-800 text-[11px] uppercase text-slate-500 border-b">
                      <tr>
                        <th className="py-3 px-4">Product & SKU</th>
                        <th className="py-3 px-4">Category / Business</th>
                        <th className="py-3 px-4">Units Sold</th>
                        <th className="py-3 px-4">Collected Sales (₹)</th>
                        <th className="py-3 px-4">Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {productsReport.bestSellingProducts.map((p) => (
                        <tr key={p.productId}>
                          <td className="py-3 px-4">
                            <p className="font-semibold">{p.productName}</p>
                            <p className="text-[11px] text-slate-400">{p.sku || 'No SKU'}</p>
                          </td>
                          <td className="py-3 px-4">{p.category} • {p.businessName}</td>
                          <td className="py-3 px-4 font-bold">{p.unitsSold}</td>
                          <td className="py-3 px-4 font-bold tabular-nums">{formatCurrency(p.collectedSales)}</td>
                          <td className="py-3 px-4">{p.currentStock ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB: MERCHANT PERFORMANCE */}
      {tab === 'merchants' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <select
              value={merchSort}
              onChange={(e) => {
                setMerchSort(e.target.value);
                setMerchPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium bg-white"
            >
              <option value="revenue_desc">Sort: Highest Revenue</option>
              <option value="orders_desc">Sort: Most Orders</option>
              <option value="aov_desc">Sort: Highest AOV</option>
              <option value="rating_desc">Sort: Highest Rating</option>
              <option value="name_asc">Sort: Business Name</option>
            </select>
            <button
              type="button"
              onClick={() => void handleExportCsv('merchants')}
              className="text-xs font-semibold text-amber-600 hover:underline"
            >
              Export Merchants CSV
            </button>
          </div>

          {tabLoading ? (
            <div className="p-8 text-center text-sm text-slate-500">Loading merchant performance...</div>
          ) : merchantsReport && (
            <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-neutral-800 text-[11px] uppercase text-slate-500 border-b">
                    <tr>
                      <th className="py-3 px-4">Business & Owner</th>
                      <th className="py-3 px-4">Orders (Done/Canc)</th>
                      <th className="py-3 px-4">Collected Revenue (₹)</th>
                      <th className="py-3 px-4">AOV (₹)</th>
                      <th className="py-3 px-4">Rating</th>
                      <th className="py-3 px-4">Fulfilment Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {merchantsReport.items.map((m) => (
                      <tr key={m._id}>
                        <td className="py-3 px-4">
                          <p className="font-bold">{m.businessName}</p>
                          <p className="text-[11px] text-slate-400">{m.ownerName} • {m.city || '—'}</p>
                        </td>
                        <td className="py-3 px-4">
                          {m.totalOrders} ({m.completedOrders} / {m.cancelledOrders})
                        </td>
                        <td className="py-3 px-4 font-bold tabular-nums">{formatCurrency(m.collectedRevenue)}</td>
                        <td className="py-3 px-4 tabular-nums">{formatCurrency(m.averageOrderValue)}</td>
                        <td className="py-3 px-4">{m.rating ? `${m.rating} ★ (${m.reviewCount})` : 'No ratings'}</td>
                        <td className="py-3 px-4">
                          {m.fulfilmentRatePercent !== null ? `${m.fulfilmentRatePercent}%` : 'N/A'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {merchantsReport.pagination.totalPages > 1 && (
                <div className="px-4 py-3 border-t flex items-center justify-between text-xs">
                  <span>
                    Page {merchantsReport.pagination.page} of {merchantsReport.pagination.totalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={!merchantsReport.pagination.hasPrevPage}
                      onClick={() => setMerchPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border disabled:opacity-40"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!merchantsReport.pagination.hasNextPage}
                      onClick={() => setMerchPage((p) => p + 1)}
                      className="p-1.5 rounded-lg border disabled:opacity-40"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
