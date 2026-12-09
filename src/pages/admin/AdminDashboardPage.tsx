import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  BarChart2,
  Calendar,
  Clock,
  Filter,
  IndianRupee,
  Landmark,
  Lock,
  PieChart as PieChartIcon,
  RefreshCw,
  Shield,
  ShoppingBag,
  Star,
  Store,
  Tag,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../context/AuthContext.js';
import { api } from '../../services/api.js';
import {
  SuperAdminActivityData,
  SuperAdminActivitySection,
  SuperAdminOverviewData,
  SuperAdminRangePreset,
  SuperAdminTrendsData,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { isSuperAdminRole } from '../../utils/roleRouting.js';
import { SuperAdminKpiGrid } from '../../components/admin/SuperAdminKpiGrid.js';
import { SuperAdminChartsSection } from '../../components/admin/SuperAdminChartsSection.js';
import { SuperAdminRecentActivitySection } from '../../components/admin/SuperAdminRecentActivitySection.js';

const RANGE_OPTIONS: Array<{ id: SuperAdminRangePreset; label: string }> = [
  { id: 'all', label: 'All Time' },
  { id: 'today', label: 'Today' },
  { id: '7d', label: 'Last 7 Days' },
  { id: '30d', label: 'Last 30 Days' },
  { id: 'this_month', label: 'This Month' },
  { id: 'this_year', label: 'This Year' },
  { id: 'custom', label: 'Custom Range' },
];

const CATEGORY_COLORS = ['#0284c7', '#f59e0b', '#10b981', '#8b5cf6', '#ef4444', '#ec4899', '#06b6d4'];

function todayYmdLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function daysAgoYmdLocal(days: number): string {
  const d = new Date(Date.now() - days * 86400000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const AdminDashboardPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = isSuperAdminRole(user?.role);

  // Date Range & Chart Granularity State
  const [range, setRange] = useState<SuperAdminRangePreset>('all');
  const [customStart, setCustomStart] = useState<string>(() => daysAgoYmdLocal(29));
  const [customEnd, setCustomEnd] = useState<string>(() => todayYmdLocal());
  const [appliedCustom, setAppliedCustom] = useState<{ startDate: string; endDate: string } | null>(
    null
  );
  const [customValidationError, setCustomValidationError] = useState<string | null>(null);
  const [granularity, setGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  // SuperAdmin Data State
  const [overview, setOverview] = useState<SuperAdminOverviewData | null>(null);
  const [trends, setTrends] = useState<SuperAdminTrendsData | null>(null);
  const [activity, setActivity] = useState<SuperAdminActivityData | null>(null);

  // Activity Pagination State
  const [activitySection, setActivitySection] = useState<SuperAdminActivitySection>('all');
  const [activityPage, setActivityPage] = useState<number>(1);

  // Legacy Standard Admin View State
  const [legacyStats, setLegacyStats] = useState<any>(null);

  // UI Fetch States
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [trendsLoading, setTrendsLoading] = useState<boolean>(false);
  const [activityLoading, setActivityLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  const granularityRef = React.useRef(granularity);
  const activitySectionRef = React.useRef(activitySection);
  const activityPageRef = React.useRef(activityPage);
  useEffect(() => {
    granularityRef.current = granularity;
    activitySectionRef.current = activitySection;
    activityPageRef.current = activityPage;
  }, [granularity, activitySection, activityPage]);

  const queryParams = useMemo(() => {
    if (range === 'custom' && appliedCustom) {
      return {
        range: 'custom',
        startDate: appliedCustom.startDate,
        endDate: appliedCustom.endDate,
      };
    }
    return { range: range === 'custom' ? 'all' : range };
  }, [range, appliedCustom]);

  // Adjust suggested default granularity smoothly when changing range presets
  const handleSelectRange = (nextRange: SuperAdminRangePreset) => {
    setCustomValidationError(null);
    setRange(nextRange);
    setActivityPage(1);
    if (nextRange === 'all' || nextRange === 'this_year') {
      setGranularity('monthly');
    } else if (nextRange === '30d' || nextRange === 'this_month' || nextRange === 'today' || nextRange === '7d') {
      setGranularity('daily');
    }
  };

  const handleApplyCustomRange = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customStart || !customEnd) {
      setCustomValidationError('Please select both a start date and an end date.');
      return;
    }
    if (customStart > customEnd) {
      setCustomValidationError('Start date must be on or before end date.');
      return;
    }
    setCustomValidationError(null);
    setAppliedCustom({ startDate: customStart, endDate: customEnd });
    setActivityPage(1);
  };

  const loadDashboard = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        if (isSuperAdmin) {
          const [ovRes, trRes, actRes] = await Promise.all([
            api.getSuperAdminOverview(queryParams),
            api.getSuperAdminTrends({ ...queryParams, granularity: granularityRef.current }),
            api.getSuperAdminActivity({
              ...queryParams,
              section: activitySectionRef.current,
              page: activityPageRef.current,
              limit: 6,
            }),
          ]);

          if (!ovRes.success || !ovRes.data) {
            setError(ovRes.message || 'Failed to load SuperAdmin overview telemetry.');
          } else {
            setOverview(ovRes.data);
          }

          if (trRes.success && trRes.data) {
            setTrends(trRes.data);
          } else if (ovRes.success && !trRes.success) {
            setError(trRes.message || 'Failed to load SuperAdmin trends.');
          }

          if (actRes.success && actRes.data) {
            setActivity(actRes.data);
          }
          setLastRefreshedAt(new Date());
        } else {
          const legacyRange = ['all', 'today', '7d', '30d', 'this_month'].includes(
            queryParams.range
          )
            ? queryParams.range
            : 'all';
          const res = await api.getAdminAnalytics(legacyRange);
          if (!res.success || !res.data) {
            setError(res.message || 'Failed to load platform analytics.');
          } else {
            setLegacyStats(res.data);
          }
          setLastRefreshedAt(new Date());
        }
      } catch (err: any) {
        setError(err?.message || 'Unexpected error loading dashboard metrics.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [isSuperAdmin, queryParams]
  );

  // Initial + date filter load
  useEffect(() => {
    loadDashboard(false);
  }, [loadDashboard]);

  // Lightweight granularity switch (updates trends charts without reloading whole dashboard)
  const handleGranularityChange = async (nextGran: 'daily' | 'weekly' | 'monthly') => {
    setGranularity(nextGran);
    if (!isSuperAdmin) return;
    setTrendsLoading(true);
    try {
      const res = await api.getSuperAdminTrends({ ...queryParams, granularity: nextGran });
      if (res.success && res.data) {
        setTrends(res.data);
      }
    } finally {
      setTrendsLoading(false);
    }
  };

  // Activity section / page switch (reloads activity panel in place)
  const fetchActivityOnly = async (section: SuperAdminActivitySection, targetPage: number) => {
    if (!isSuperAdmin) return;
    setActivityLoading(true);
    try {
      const res = await api.getSuperAdminActivity({
        ...queryParams,
        section,
        page: targetPage,
        limit: 6,
      });
      if (res.success && res.data) {
        setActivity(res.data);
      }
    } finally {
      setActivityLoading(false);
    }
  };

  const handleActivitySectionChange = (section: SuperAdminActivitySection) => {
    setActivitySection(section);
    setActivityPage(1);
    fetchActivityOnly(section, 1);
  };

  const handleActivityPageChange = (nextPage: number) => {
    setActivityPage(nextPage);
    fetchActivityOnly(activitySection, nextPage);
  };

  const s = legacyStats || {
    totalUsers: 0,
    totalBusinesses: 0,
    activeBusinesses: 0,
    pendingBusinesses: 0,
    suspendedBusinesses: 0,
    rejectedBusinesses: 0,
    totalOrders: 0,
    completedOrders: 0,
    pendingOrders: 0,
    cancelledOrders: 0,
    totalGmv: 0,
    averageOrderValue: 0,
    totalReviews: 0,
    hiddenReviews: 0,
    flaggedReviews: 0,
    roleBreakdown: { customers: 0, owners: 0, admins: 0 },
    categoriesChart: [],
    orderStatusChart: [],
  };

  return (
    <div className="space-y-7 max-w-7xl mx-auto">
      {/* Header Row with Refresh & Timestamp */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2.5 flex-wrap">
            <Shield className="w-6 h-6 text-sky-500 shrink-0" />
            <span>
              {isSuperAdmin ? 'SuperAdmin Dashboard Overview' : 'Platform Admin Overview'}
            </span>
          </h1>
          <p className="text-xs text-neutral-500 mt-1">
            {isSuperAdmin
              ? 'Real-time multi-vendor telemetry, financial ledgers, merchant settlements, growth trends, and audit queues'
              : 'Platform order volume, store directory health, and review moderation overview'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {lastRefreshedAt && (
            <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-[11px] text-neutral-500 shadow-2xs">
              <Clock className="w-3.5 h-3.5 text-neutral-400" />
              <span>
                Last refreshed:{' '}
                <strong className="text-neutral-800 dark:text-neutral-200 tabular-nums">
                  {lastRefreshedAt.toLocaleTimeString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </strong>
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={() => loadDashboard(true)}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold transition-colors shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh Data'}</span>
          </button>
        </div>
      </div>

      {/* Date Range Filter Toolbar */}
      <div className="p-3 sm:p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-2xs space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-xs font-bold text-neutral-600 dark:text-neutral-300 mr-1">
              <Filter className="w-3.5 h-3.5 text-neutral-400" />
              Date Range:
            </span>
            {(isSuperAdmin
              ? RANGE_OPTIONS
              : RANGE_OPTIONS.filter((o) =>
                  ['all', 'today', '7d', '30d', 'this_month'].includes(o.id)
                )
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectRange(opt.id)}
                className={`px-3 py-1.5 text-xs rounded-xl font-medium transition-colors ${
                  range === opt.id
                    ? 'bg-sky-600 text-white font-bold shadow-xs'
                    : 'bg-neutral-100/80 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-700'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {isSuperAdmin && overview?.dateRange && (
            <div className="text-[11px] text-neutral-500 flex items-center gap-1.5 shrink-0">
              <Calendar className="w-3.5 h-3.5 text-neutral-400" />
              <span>
                {overview.dateRange.isAllTime
                  ? 'All available marketplace history'
                  : `${overview.dateRange.startDate} to ${overview.dateRange.endDate} (${overview.dateRange.timezone})`}
              </span>
            </div>
          )}
        </div>

        {/* Custom Range Picker */}
        {isSuperAdmin && range === 'custom' && (
          <form
            onSubmit={handleApplyCustomRange}
            className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-end gap-3"
          >
            <div>
              <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                Start Date
              </label>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
                End Date
              </label>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs text-neutral-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition-colors"
            >
              Apply Custom Range
            </button>
            {customValidationError && (
              <span className="text-xs text-rose-600 dark:text-rose-400 font-medium">
                {customValidationError}
              </span>
            )}
          </form>
        )}
      </div>

      {/* Role notice for non-SuperAdmin Admins */}
      {!isSuperAdmin && user && (
        <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200 text-xs flex items-center gap-2.5">
          <Lock className="w-4 h-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <span>
            Signed in as standard Admin. Full SuperAdmin financial KPI telemetry, settlement liabilities, and Audit Log feeds require <strong>SuperAdmin</strong> credentials.
          </span>
        </div>
      )}

      {/* Error State with Retry */}
      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-300 text-xs font-medium">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => loadDashboard(true)}
            className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold self-start sm:self-auto"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="py-24 text-center">
          <div className="w-9 h-9 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500 font-medium">
            Aggregating marketplace telemetry from database...
          </p>
        </div>
      ) : isSuperAdmin && overview ? (
        <>
          {/* Urgent Action Banners */}
          {(overview.kpis.allTimePendingBusinessApprovals > 0 ||
            overview.kpis.allTimePendingSettlementBatchesCount > 0) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {overview.kpis.allTimePendingBusinessApprovals > 0 && (
                <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                        {overview.kpis.allTimePendingBusinessApprovals} storefront application
                        {overview.kpis.allTimePendingBusinessApprovals > 1 ? 's' : ''} awaiting moderation
                      </p>
                      <p className="text-[11px] text-amber-700 dark:text-amber-400">
                        Review merchant registration documents before listing on storefront.
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/admin/businesses?status=pending"
                    className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition-colors shrink-0 flex items-center gap-1 shadow-xs"
                  >
                    Review <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}

              {overview.kpis.allTimePendingSettlementBatchesCount > 0 && (
                <div className="p-4 rounded-2xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-900/60 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <Landmark className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0" />
                    <div>
                      <p className="text-xs font-bold text-sky-900 dark:text-sky-200">
                        {overview.kpis.allTimePendingSettlementBatchesCount} pending merchant settlement batch
                        {overview.kpis.allTimePendingSettlementBatchesCount > 1 ? 'es' : ''} (
                        {formatCurrency(overview.kpis.allTimePendingSettlementBatchesAmount)})
                      </p>
                      <p className="text-[11px] text-sky-700 dark:text-sky-400">
                        Review and reconcile vendor payout queues.
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/admin/settlements"
                    className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs transition-colors shrink-0 flex items-center gap-1 shadow-xs"
                  >
                    Settlements <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              )}
            </div>
          )}

          {/* 12 Authoritative SuperAdmin KPI Cards */}
          <SuperAdminKpiGrid kpis={overview.kpis} isAllTime={overview.dateRange.isAllTime} />

          {/* Charts & Leaderboards */}
          <SuperAdminChartsSection
            overview={overview}
            trends={trends}
            granularity={granularity}
            onChangeGranularity={handleGranularityChange}
            trendsLoading={trendsLoading}
          />

          {/* Recent Activity Feeds */}
          <SuperAdminRecentActivitySection
            activity={activity}
            loading={activityLoading}
            activeSection={activitySection}
            page={activityPage}
            onChangeSection={handleActivitySectionChange}
            onChangePage={handleActivityPageChange}
          />

          {/* Quick Platform Governance Links */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
            {[
              {
                to: '/admin/businesses',
                title: 'Store Directory',
                subtitle: `${overview.kpis.totalBusinesses} Total · ${overview.kpis.allTimeApprovedBusinesses} Active`,
                icon: Store,
                tone: 'bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400',
              },
              {
                to: '/admin/users',
                title: 'User Accounts',
                subtitle: `${overview.kpis.totalUsers} Total Accounts`,
                icon: Users,
                tone: 'bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400',
              },
              {
                to: '/admin/commissions',
                title: 'Commission Ledger',
                subtitle: `${formatCurrency(overview.kpis.platformCommissionEarned)} Earned`,
                icon: IndianRupee,
                tone: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400',
              },
              {
                to: '/admin/settlements',
                title: 'Merchant Settlements',
                subtitle: `${formatCurrency(overview.kpis.pendingMerchantSettlements)} Pending`,
                icon: Landmark,
                tone: 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 hover:border-sky-500 transition-all flex items-center justify-between group shadow-2xs"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center ${item.tone}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-bold text-neutral-900 dark:text-white group-hover:text-sky-600 transition-colors">
                        {item.title}
                      </h4>
                      <p className="text-[11px] text-neutral-400">{item.subtitle}</p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-neutral-400 group-hover:translate-x-1 group-hover:text-sky-600 transition-all" />
                </Link>
              );
            })}
          </div>
        </>
      ) : (
        /* Preserved Standard Admin Overview View */
        <>
          {s.pendingBusinesses > 0 && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                <div>
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    {s.pendingBusinesses} storefront application{s.pendingBusinesses > 1 ? 's' : ''} awaiting moderation
                  </p>
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    Review merchant profiles and documentation before granting public marketplace listing.
                  </p>
                </div>
              </div>
              <Link
                to="/admin/businesses?status=pending"
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition-colors shrink-0 flex items-center gap-1 shadow-xs"
              >
                Review Applications <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-neutral-500">
                <span className="text-xs font-semibold">Collected Marketplace Value</span>
                <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <IndianRupee className="w-4 h-4" />
                </span>
              </div>
              <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
                {formatCurrency(s.totalGmv)}
              </div>
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-neutral-100 dark:border-neutral-800 text-neutral-500">
                <span>Avg Paid Order:</span>
                <span className="font-semibold text-neutral-900 dark:text-white tabular-nums">
                  {formatCurrency(s.averageOrderValue)}
                </span>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-neutral-500">
                <span className="text-xs font-semibold">Registered Stores</span>
                <span className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Store className="w-4 h-4" />
                </span>
              </div>
              <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
                {s.totalBusinesses}
              </div>
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-neutral-100 dark:border-neutral-800">
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">{s.activeBusinesses} Active</span>
                <span className="text-neutral-400">·</span>
                <span className="text-amber-600 dark:text-amber-400 font-medium">{s.pendingBusinesses} Pending</span>
                <span className="text-neutral-400">·</span>
                <span className="text-red-500 font-medium">{s.suspendedBusinesses} Suspended</span>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-neutral-500">
                <span className="text-xs font-semibold">Total Orders Placed</span>
                <span className="w-8 h-8 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                  <ShoppingBag className="w-4 h-4" />
                </span>
              </div>
              <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
                {s.totalOrders}
              </div>
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-neutral-100 dark:border-neutral-800 text-neutral-500">
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  {s.completedOrders} Fulfilled
                </span>
                <span className="text-neutral-400">{s.pendingOrders} Active</span>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-2 shadow-xs">
              <div className="flex items-center justify-between text-neutral-500">
                <span className="text-xs font-semibold">Community Accounts</span>
                <span className="w-8 h-8 rounded-lg bg-purple-50 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                  <Users className="w-4 h-4" />
                </span>
              </div>
              <div className="text-2xl font-black text-neutral-900 dark:text-white tabular-nums">
                {s.totalUsers}
              </div>
              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-neutral-100 dark:border-neutral-800 text-neutral-500">
                <span>{s.roleBreakdown?.customers || 0} Customers</span>
                <span>·</span>
                <span>{s.roleBreakdown?.owners || 0} Merchants</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-sky-500" />
                Storefronts by Category
              </h3>
              {s.categoriesChart && s.categoriesChart.length > 0 ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={s.categoriesChart}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        outerRadius={80}
                        innerRadius={45}
                        paddingAngle={3}
                        label={({ name, value }) => `${name} (${value})`}
                        labelLine={false}
                      >
                        {s.categoriesChart.map((_entry: any, index: number) => (
                          <Cell
                            key={`cell-${index}`}
                            fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex flex-col items-center justify-center border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
                  <Tag className="w-8 h-8 text-neutral-400 mb-2" />
                  <p className="text-xs text-neutral-500">No category distribution available</p>
                </div>
              )}
            </div>

            <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-4">
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <BarChart2 className="w-4 h-4 text-emerald-500" />
                Order Status Pipeline
              </h3>
              {s.orderStatusChart && s.orderStatusChart.some((d: any) => d.count > 0) ? (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={s.orderStatusChart}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                      <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#0284c7" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="h-64 flex flex-col items-center justify-center border border-dashed border-neutral-200 dark:border-neutral-800 rounded-2xl">
                  <Star className="w-8 h-8 text-neutral-400 mb-2" />
                  <p className="text-xs text-neutral-500">No orders in selected period</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
