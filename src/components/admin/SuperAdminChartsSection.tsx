import React from 'react';
import { Link } from 'react-router-dom';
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
  ArrowRight,
  Award,
  BarChart2,
  CreditCard,
  Package,
  PieChart as PieChartIcon,
  ShoppingBag,
  Star,
  Store,
  Tag,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  SuperAdminOverviewData,
  SuperAdminTrendsData,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

interface SuperAdminChartsSectionProps {
  overview: SuperAdminOverviewData;
  trends: SuperAdminTrendsData | null;
  granularity: 'daily' | 'weekly' | 'monthly';
  onChangeGranularity: (g: 'daily' | 'weekly' | 'monthly') => void;
  trendsLoading: boolean;
}

const CHART_COLORS = [
  '#0284c7',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ef4444',
  '#ec4899',
  '#06b6d4',
  '#64748b',
];

const STATUS_COLORS: Record<string, string> = {
  Pending: '#0284c7',
  Accepted: '#38bdf8',
  Preparing: '#f59e0b',
  Ready: '#0ea5e9',
  'Out for Delivery': '#6366f1',
  Completed: '#10b981',
  Cancelled: '#ef4444',
  Rejected: '#991b1b',
};

const TOOLTIP_STYLE = {
  backgroundColor: '#171717',
  border: '1px solid #262626',
  borderRadius: '10px',
  color: '#fff',
  fontSize: '11px',
};

export const SuperAdminChartsSection: React.FC<SuperAdminChartsSectionProps> = ({
  overview,
  trends,
  granularity,
  onChangeGranularity,
  trendsLoading,
}) => {
  const series = trends?.ordersAndRevenue || [];
  const userGrowth = trends?.userGrowth || [];
  const hasOrderSeries = series.some(
    (s) => s.totalOrders > 0 || s.collectedRevenue > 0 || s.platformCommission > 0
  );
  const hasUserGrowth = userGrowth.some((u) => u.newCustomers > 0 || u.newMerchants > 0);
  const hasOrderStatuses = overview.charts.orderStatusDistribution.some((d) => d.count > 0);
  const hasPaymentMethods = overview.charts.paymentMethodBreakdown.length > 0;
  const hasCategories = overview.charts.categoriesDistribution.length > 0;

  const maxBusinessRevenue = Math.max(
    1,
    ...overview.topBusinesses.map((b) => Number(b.collectedRevenue || 0))
  );
  const maxProductUnits = Math.max(
    1,
    ...overview.bestSellingProducts.map((p) => Number(p.paidUnitsSold || p.totalUnitsOrdered || 0))
  );

  return (
    <div className="space-y-6">
      {/* Section Header + Granularity Control */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <div>
          <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-sky-500" />
            Marketplace Analytics & Performance
          </h2>
          <p className="text-xs text-neutral-500">
            Real-time MongoDB aggregations across orders, verified revenue, commission ledger, growth, and vendors
          </p>
        </div>

        <div className="flex items-center gap-1 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-xl p-1 self-start sm:self-auto shadow-2xs">
          <span className="text-[11px] font-medium text-neutral-400 px-2">Interval:</span>
          {(['daily', 'weekly', 'monthly'] as const).map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onChangeGranularity(g)}
              className={`px-2.5 py-1 text-xs rounded-lg font-medium capitalize transition-colors ${
                granularity === g
                  ? 'bg-sky-600 text-white font-bold shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {/* Primary Time-Series Grid: Orders Overview + Revenue Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Orders Overview */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 text-sky-500" />
                Orders Overview ({granularity})
              </h3>
              <p className="text-[11px] text-neutral-500">
                Total placed vs completed and cancelled orders over time
              </p>
            </div>
            <Link
              to="/admin/orders"
              className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1 shrink-0"
            >
              All Orders <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {trendsLoading ? (
            <div className="h-64 flex items-center justify-center text-xs text-neutral-400">
              Loading orders time-series...
            </div>
          ) : hasOrderSeries ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="totalOrders" name="Total Orders" fill="#0284c7" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="completedOrders" name="Completed" fill="#10b981" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="cancelledOrders" name="Cancelled" fill="#ef4444" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center p-6 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <ShoppingBag className="w-7 h-7 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No order volume in this window
              </p>
              <p className="text-[11px] text-neutral-400 max-w-xs mt-1">
                Try switching the date range or interval once orders arrive on the marketplace.
              </p>
            </div>
          )}
        </div>

        {/* Revenue & Commission Trends */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-500" />
                Revenue & Commission Trends ({granularity})
              </h3>
              <p className="text-[11px] text-neutral-500">
                Net verified collected revenue vs earned platform commission
              </p>
            </div>
            <Link
              to="/admin/commissions"
              className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1 shrink-0"
            >
              Ledger <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {trendsLoading ? (
            <div className="h-64 flex items-center justify-center text-xs text-neutral-400">
              Loading financial trends...
            </div>
          ) : hasOrderSeries ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series}>
                  <defs>
                    <linearGradient id="saRevenueGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="saCommGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284c7" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#0284c7" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(val: any, name: any) => [formatCurrency(Number(val || 0)), name]}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="collectedRevenue"
                    name="Collected Revenue"
                    stroke="#10b981"
                    fill="url(#saRevenueGrad)"
                    strokeWidth={2}
                  />
                  <Area
                    type="monotone"
                    dataKey="platformCommission"
                    name="Platform Commission"
                    stroke="#0284c7"
                    fill="url(#saCommGrad)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center p-6 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <TrendingUp className="w-7 h-7 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No verified revenue trend data yet
              </p>
              <p className="text-[11px] text-neutral-400 max-w-xs mt-1">
                Collected online and verified offline payments populate this timeline automatically.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Secondary Analytics Grid: Customer/Merchant Growth + Order Status Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Customer & Merchant Growth */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <Users className="w-4 h-4 text-purple-500" />
                Customer & Merchant Growth ({granularity})
              </h3>
              <p className="text-[11px] text-neutral-500">
                New customer registrations vs newly onboarded merchant accounts
              </p>
            </div>
            <Link
              to="/admin/users"
              className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1 shrink-0"
            >
              Directory <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {trendsLoading ? (
            <div className="h-64 flex items-center justify-center text-xs text-neutral-400">
              Loading account growth metrics...
            </div>
          ) : hasUserGrowth ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={userGrowth}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Line
                    type="monotone"
                    dataKey="newCustomers"
                    name="New Customers"
                    stroke="#8b5cf6"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="newMerchants"
                    name="New Merchants"
                    stroke="#f59e0b"
                    strokeWidth={2}
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center p-6 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <Users className="w-7 h-7 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No new registrations in selected window
              </p>
              <p className="text-[11px] text-neutral-400 max-w-xs mt-1">
                Customer and vendor signups will appear here once created in this period.
              </p>
            </div>
          )}
        </div>

        {/* Order Status Distribution */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-emerald-500" />
                Order Status Distribution
              </h3>
              <p className="text-[11px] text-neutral-500">
                Live breakdown of order stages across selected period
              </p>
            </div>
            <Link
              to="/admin/orders"
              className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1 shrink-0"
            >
              Inspect <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {hasOrderStatuses ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={overview.charts.orderStatusDistribution.filter((d) => d.count > 0)}
                >
                  <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                  <XAxis dataKey="status" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(val: any, _name: any, props: any) => [
                      `${val} orders (${props?.payload?.sharePercent || 0}%)`,
                      'Count',
                    ]}
                  />
                  <Bar dataKey="count" name="Orders" radius={[6, 6, 0, 0]}>
                    {overview.charts.orderStatusDistribution
                      .filter((d) => d.count > 0)
                      .map((entry) => (
                        <Cell
                          key={entry.status}
                          fill={STATUS_COLORS[entry.status] || '#0284c7'}
                        />
                      ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-64 flex flex-col items-center justify-center text-center p-6 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <ShoppingBag className="w-7 h-7 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No transactions recorded for this period
              </p>
              <p className="text-[11px] text-neutral-400 max-w-xs mt-1">
                Fulfillment status counts will appear automatically as orders progress.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Tertiary Grid: Payment Method Breakdown + Store Categories */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Payment Method Breakdown */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-sky-500" />
                Payment Method Breakdown
              </h3>
              <p className="text-[11px] text-neutral-500">
                Verified collected revenue vs pending offline collections per payment mode
              </p>
            </div>
          </div>

          {hasPaymentMethods ? (
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-center">
              <div className="sm:col-span-2 h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={overview.charts.paymentMethodBreakdown}
                      dataKey="orderCount"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={38}
                      outerRadius={68}
                      paddingAngle={3}
                    >
                      {overview.charts.paymentMethodBreakdown.map((entry, idx) => (
                        <Cell
                          key={entry.paymentMethod}
                          fill={CHART_COLORS[idx % CHART_COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={TOOLTIP_STYLE}
                      formatter={(val: any, _n: any, props: any) => [
                        `${val} orders (${props?.payload?.sharePercent || 0}%)`,
                        props?.payload?.label || 'Method',
                      ]}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="sm:col-span-3 space-y-2.5">
                {overview.charts.paymentMethodBreakdown.map((pm, idx) => (
                  <div
                    key={pm.paymentMethod}
                    className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                        />
                        <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {pm.label}
                        </span>
                        <span className="text-[10px] font-semibold text-neutral-400">
                          {pm.sharePercent}%
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {pm.orderCount} orders · {pm.pendingCollectionCount} pending (
                        {formatCurrency(pm.pendingCollectionAmount)})
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 tabular-nums block">
                        {formatCurrency(pm.collectedRevenue)}
                      </span>
                      <span className="text-[10px] text-neutral-400">collected</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="h-48 flex flex-col items-center justify-center text-center p-6 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <CreditCard className="w-7 h-7 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No payment method records in this window
              </p>
            </div>
          )}
        </div>

        {/* Storefronts by Category */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-amber-500" />
                Storefronts by Category
              </h3>
              <p className="text-[11px] text-neutral-500">
                Marketplace merchant specialty distribution across platform stores
              </p>
            </div>
            <Link
              to="/admin/categories"
              className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1 shrink-0"
            >
              Categories <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {hasCategories ? (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={overview.charts.categoriesDistribution}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={42}
                    outerRadius={76}
                    paddingAngle={3}
                    label={({ name, value }) => `${name} (${value})`}
                    labelLine={false}
                  >
                    {overview.charts.categoriesDistribution.map((entry, index) => (
                      <Cell
                        key={entry.name}
                        fill={CHART_COLORS[index % CHART_COLORS.length]}
                      />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-52 flex flex-col items-center justify-center text-center p-6 border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <Tag className="w-7 h-7 text-neutral-400 mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No category distribution available
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Leaderboards: Top-Performing Businesses & Best-Selling Products */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top-Performing Businesses */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <Award className="w-4 h-4 text-amber-500" />
                Top-Performing Businesses
              </h3>
              <p className="text-[11px] text-neutral-500">
                Ranked by verified collected marketplace revenue
              </p>
            </div>
            <Link
              to="/admin/businesses"
              className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1 shrink-0"
            >
              All Stores <ArrowRight className="w-3 h-3" />
            </Link>
          </div>

          {overview.topBusinesses.length > 0 ? (
            <div className="space-y-3">
              {overview.topBusinesses.map((biz, idx) => {
                const barWidth = Math.max(
                  4,
                  Math.round((Number(biz.collectedRevenue || 0) / maxBusinessRevenue) * 100)
                );
                return (
                  <div
                    key={biz.businessId}
                    className="p-3 rounded-2xl border border-neutral-100 dark:border-neutral-800 hover:border-sky-500/50 transition-colors space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-black text-neutral-700 dark:text-neutral-300 flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <Link
                            to={`/admin/businesses/${biz.businessId}`}
                            className="text-xs font-bold text-neutral-900 dark:text-white hover:text-sky-600 truncate block"
                          >
                            {biz.businessName}
                          </Link>
                          <p className="text-[10px] text-neutral-500 truncate">
                            {biz.category} {biz.city ? `· ${biz.city}` : ''} · {biz.paidOrders} paid /{' '}
                            {biz.totalOrders} orders
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                          {formatCurrency(biz.collectedRevenue)}
                        </div>
                        <div className="text-[10px] text-neutral-400 flex items-center justify-end gap-1">
                          <span>Comm: {formatCurrency(biz.commissionGenerated)}</span>
                          {biz.rating > 0 && (
                            <span className="inline-flex items-center gap-0.5 text-amber-500">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              {biz.rating.toFixed(1)}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-12 text-center border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <Store className="w-7 h-7 text-neutral-400 mx-auto mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No business order performance in this period
              </p>
            </div>
          )}
        </div>

        {/* Best-Selling Products */}
        <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <Package className="w-4 h-4 text-purple-500" />
                Best-Selling Products
              </h3>
              <p className="text-[11px] text-neutral-500">
                Ranked by verified paid units sold (and non-cancelled order quantity)
              </p>
            </div>
          </div>

          {overview.bestSellingProducts.length > 0 ? (
            <div className="space-y-3">
              {overview.bestSellingProducts.map((prod, idx) => {
                const metricUnits = prod.paidUnitsSold > 0 ? prod.paidUnitsSold : prod.totalUnitsOrdered;
                const barWidth = Math.max(4, Math.round((metricUnits / maxProductUnits) * 100));
                return (
                  <div
                    key={`${prod.productId}-${idx}`}
                    className="p-3 rounded-2xl border border-neutral-100 dark:border-neutral-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-[11px] font-black text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                            {prod.productName}
                          </p>
                          <p className="text-[10px] text-neutral-500 truncate">
                            {prod.businessName} · {prod.category}
                            {prod.sku ? ` · ${prod.sku}` : ''}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-black text-neutral-900 dark:text-white tabular-nums">
                          {prod.paidUnitsSold} paid units{' '}
                          {prod.totalUnitsOrdered !== prod.paidUnitsSold && (
                            <span className="text-[10px] font-normal text-neutral-400">
                              ({prod.totalUnitsOrdered} ordered)
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold tabular-nums">
                          {formatCurrency(prod.collectedRevenue)}
                        </div>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-purple-500 transition-all"
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-12 text-center border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
              <Package className="w-7 h-7 text-neutral-400 mx-auto mb-2" />
              <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                No product sales recorded in this period
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
