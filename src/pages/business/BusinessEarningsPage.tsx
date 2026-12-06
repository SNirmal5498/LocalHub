import React, { useCallback, useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownRight,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Info,
  Landmark,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  Business,
  EarningsDateRange,
  MerchantEarningsSummaryData,
  MerchantEarningsTrendsData,
  MerchantOrderEarningsData,
  MerchantSettlementsData,
  SettlementRecord,
  SettlementStatus,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

const RANGE_PRESETS: Array<{ value: EarningsDateRange; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 Days' },
  { value: '30d', label: 'Last 30 Days' },
  { value: '90d', label: 'Last 90 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'previous_month', label: 'Previous Month' },
  { value: 'all', label: 'All Time' },
  { value: 'custom', label: 'Custom' },
];

const SETTLEMENT_BADGE: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  under_review: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/30 dark:text-cyan-300',
  eligible: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
  approved: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  on_hold: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  processing: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  failed: 'bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300',
  rejected: 'bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300',
  reversed: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  unsettled: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
  ineligible: 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400',
};

function formatSettlementStatusLabel(status: string): string {
  if (status === 'completed') return 'Successful';
  return status.replace(/_/g, ' ');
}

const PAYMENT_BADGE: Record<string, string> = {
  paid: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  failed: 'bg-rose-100 text-rose-800 dark:bg-rose-900/30 dark:text-rose-300',
  refunded: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
};

function formatShortDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const BusinessEarningsPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business | null }>();
  const isStoreActive = business?.status === 'active';

  // Period filter state
  const [range, setRange] = useState<EarningsDateRange>('30d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  // Overview & Trends
  const [summaryData, setSummaryData] = useState<MerchantEarningsSummaryData | null>(null);
  const [trendsData, setTrendsData] = useState<MerchantEarningsTrendsData | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Order breakdown filters & data
  const [orderSearch, setOrderSearch] = useState('');
  const [orderPaymentFilter, setOrderPaymentFilter] = useState('all');
  const [orderSettlementFilter, setOrderSettlementFilter] = useState('all');
  const [orderPage, setOrderPage] = useState(1);
  const [ordersData, setOrdersData] = useState<MerchantOrderEarningsData | null>(null);
  const [loadingOrders, setLoadingOrders] = useState(false);

  // Settlement filters & data
  const [settlementSearch, setSettlementSearch] = useState('');
  const [settlementStatusFilter, setSettlementStatusFilter] = useState<'all' | SettlementStatus>('all');
  const [settlementPage, setSettlementPage] = useState(1);
  const [settlementsData, setSettlementsData] = useState<MerchantSettlementsData | null>(null);
  const [loadingSettlements, setLoadingSettlements] = useState(false);

  // Detail modal & UI feedback
  const [selectedSettlement, setSelectedSettlement] = useState<SettlementRecord | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [exportingType, setExportingType] = useState<'earnings' | 'settlements' | 'orders' | null>(null);
  const [actionMsg, setActionMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const customIncomplete = range === 'custom' && (!customStart || !customEnd);

  const getWindowParams = useCallback(() => {
    if (range === 'custom') {
      return { range: 'custom', startDate: customStart, endDate: customEnd };
    }
    return { range };
  }, [range, customStart, customEnd]);

  const loadOverviewAndTrends = useCallback(async () => {
    if (!business?._id || !isStoreActive || customIncomplete) {
      setLoadingOverview(false);
      return;
    }
    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const win = getWindowParams();
      const trendRange = win.range === 'all' ? '90d' : win.range;
      const [sumRes, trendRes] = await Promise.all([
        api.getMerchantEarningsSummary(business._id, win),
        api.getMerchantEarningsTrends(business._id, {
          ...win,
          range: trendRange,
        }),
      ]);
      if (sumRes.success && sumRes.data) {
        setSummaryData(sumRes.data);
      } else {
        setOverviewError(sumRes.message || 'Failed to load earnings summary.');
      }
      if (trendRes.success && trendRes.data) {
        setTrendsData(trendRes.data);
      }
    } catch (err: any) {
      setOverviewError(err?.message || 'Failed to load earnings data.');
    } finally {
      setLoadingOverview(false);
    }
  }, [business?._id, isStoreActive, customIncomplete, getWindowParams]);

  const loadOrderBreakdown = useCallback(async () => {
    if (!business?._id || !isStoreActive || customIncomplete) return;
    setLoadingOrders(true);
    try {
      const win = getWindowParams();
      const res = await api.getMerchantOrderEarnings(business._id, {
        ...win,
        paymentStatus: orderPaymentFilter !== 'all' ? orderPaymentFilter : undefined,
        settlementStatus: orderSettlementFilter !== 'all' ? orderSettlementFilter : undefined,
        q: orderSearch.trim() || undefined,
        page: orderPage,
        limit: 12,
      });
      if (res.success && res.data) {
        setOrdersData(res.data);
      }
    } finally {
      setLoadingOrders(false);
    }
  }, [
    business?._id,
    isStoreActive,
    customIncomplete,
    getWindowParams,
    orderPaymentFilter,
    orderSettlementFilter,
    orderSearch,
    orderPage,
  ]);

  const loadSettlements = useCallback(async () => {
    if (!business?._id || !isStoreActive || customIncomplete) return;
    setLoadingSettlements(true);
    try {
      const win = getWindowParams();
      const res = await api.getMerchantSettlements(business._id, {
        ...win,
        status: settlementStatusFilter !== 'all' ? settlementStatusFilter : undefined,
        q: settlementSearch.trim() || undefined,
        page: settlementPage,
        limit: 10,
      });
      if (res.success && res.data) {
        setSettlementsData(res.data);
      }
    } finally {
      setLoadingSettlements(false);
    }
  }, [
    business?._id,
    isStoreActive,
    customIncomplete,
    getWindowParams,
    settlementStatusFilter,
    settlementSearch,
    settlementPage,
  ]);

  useEffect(() => {
    setOrderPage(1);
    setSettlementPage(1);
  }, [business?._id, range, customStart, customEnd]);

  useEffect(() => {
    loadOverviewAndTrends();
  }, [loadOverviewAndTrends]);

  useEffect(() => {
    loadOrderBreakdown();
  }, [loadOrderBreakdown]);

  useEffect(() => {
    loadSettlements();
  }, [loadSettlements]);

  const handleOpenSettlementDetail = async (settlementId: string) => {
    if (!business?._id) return;
    setLoadingDetail(true);
    setActionMsg(null);
    const res = await api.getMerchantSettlementDetail(business._id, settlementId);
    setLoadingDetail(false);
    if (res.success && res.data) {
      setSelectedSettlement(res.data);
    } else {
      setActionMsg({ text: res.message || 'Unable to load settlement record.', isError: true });
    }
  };

  const handleExportCsv = async (type: 'earnings' | 'settlements' | 'orders') => {
    if (!business?._id || customIncomplete) return;
    setExportingType(type);
    setActionMsg(null);
    const win = getWindowParams();
    const res = await api.downloadMerchantEarningsCsv(business._id, {
      type,
      ...win,
      status: type === 'settlements' && settlementStatusFilter !== 'all' ? settlementStatusFilter : undefined,
      paymentStatus: type === 'orders' && orderPaymentFilter !== 'all' ? orderPaymentFilter : undefined,
      settlementStatus: type === 'orders' && orderSettlementFilter !== 'all' ? orderSettlementFilter : undefined,
      q: type === 'settlements' ? settlementSearch.trim() || undefined : type === 'orders' ? orderSearch.trim() || undefined : undefined,
    });
    setExportingType(null);
    if (!res.success) {
      setActionMsg({ text: res.message || 'CSV export failed.', isError: true });
    } else {
      setActionMsg({ text: `Downloaded ${type} CSV report successfully.`, isError: false });
    }
  };

  if (!isStoreActive) {
    return (
      <div className="p-8 rounded-3xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 max-w-2xl">
        <h2 className="font-bold text-amber-900 dark:text-amber-200 text-lg">
          Merchant Earnings Locked Until Storefront Approval
        </h2>
        <p className="text-sm text-amber-800 dark:text-amber-300 mt-1">
          Only active approved merchant storefronts can access financial ledgers and settlements.
        </p>
        <Link
          to="/business/status"
          className="inline-flex items-center gap-1.5 mt-4 px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
        >
          View Application Status
        </Link>
      </div>
    );
  }

  const summary = summaryData?.summary;
  const balances = summaryData?.balances;
  const commissionConfig = summaryData?.commissionConfig;
  const payoutConfig = summaryData?.payoutConfig;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2.5">
            <Wallet className="w-6 h-6 text-amber-500" />
            Earnings &amp; Settlements
          </h1>
          <p className="text-xs text-neutral-500 mt-1">
            Verified ledger of collected orders, refunds, platform commissions, net merchant earnings, and settlement payouts
            {summaryData?.dateRange?.startDate && (
              <> · <strong>{summaryData.dateRange.startDate}</strong> to <strong>{summaryData.dateRange.endDate}</strong> ({summaryData.timezone})</>
            )}
            {' · '}
            <Link to="/business/orders" className="text-sky-600 dark:text-sky-400 font-semibold hover:underline">
              Customer order invoices &amp; payment receipts are available in Store Orders
            </Link>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-neutral-800">
            {RANGE_PRESETS.map(p => (
              <button
                key={p.value}
                type="button"
                onClick={() => setRange(p.value)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                  range === p.value
                    ? 'bg-amber-500 text-neutral-950 shadow-xs'
                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-neutral-200/70 dark:hover:bg-neutral-700/60'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              loadOverviewAndTrends();
              loadOrderBreakdown();
              loadSettlements();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Custom Date Range Picker */}
      {range === 'custom' && (
        <div className="flex flex-wrap items-end gap-3 p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
              Start Date
            </label>
            <input
              type="date"
              value={customStart}
              onChange={e => setCustomStart(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">
              End Date
            </label>
            <input
              type="date"
              value={customEnd}
              onChange={e => setCustomEnd(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
            />
          </div>
          {customIncomplete && (
            <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1 pb-1">
              <Calendar className="w-3.5 h-3.5" /> Select both start and end dates to load report.
            </p>
          )}
        </div>
      )}

      {/* Alerts & Governance Configuration Notices */}
      {actionMsg && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2 ${
            actionMsg.isError
              ? 'bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          {actionMsg.isError ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{actionMsg.text}</span>
        </div>
      )}

      {overviewError && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{overviewError}</span>
        </div>
      )}

      {summaryData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Commission Rule Status */}
          <div
            className={`p-4 rounded-2xl border text-xs flex items-start gap-3 ${
              commissionConfig?.enabled === false
                ? 'bg-neutral-50 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                : commissionConfig?.configured
                  ? 'bg-emerald-50/60 dark:bg-emerald-900/15 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200'
                  : 'bg-amber-50/70 dark:bg-amber-900/15 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Commission Policy:{' '}
                {commissionConfig?.enabled === false
                  ? 'Platform Commission Disabled (0%)'
                  : commissionConfig?.configured
                    ? `${commissionConfig.ratePercent}% (${commissionConfig.source.replace(/_/g, ' ')})`
                    : 'Pending Configuration'}
              </p>
              <p className="text-[11px] opacity-85 mt-0.5">
                {commissionConfig?.statusMessage} · Basis:{' '}
                {commissionConfig?.basis === 'product_subtotal_after_discount'
                  ? 'Product subtotal after discounts'
                  : commissionConfig?.basis === 'subtotal_minus_discount_plus_tax'
                    ? 'Subtotal − discounts + taxes'
                    : 'Full eligible order total'}
                {commissionConfig?.refundPolicy
                  ? ` · Refund Policy: ${commissionConfig.refundPolicy.replace(/_/g, ' ')}`
                  : ''}
                . Past orders retain their historical commission snapshot.
              </p>
            </div>
          </div>

          {/* Payout Provider Status */}
          <div
            className={`p-4 rounded-2xl border text-xs flex items-start gap-3 ${
              payoutConfig?.providerConfigured
                ? 'bg-sky-50/70 dark:bg-sky-900/15 border-sky-200 dark:border-sky-800/60 text-sky-900 dark:text-sky-200'
                : 'bg-neutral-50 dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
            }`}
          >
            <Landmark className="w-4 h-4 shrink-0 mt-0.5 text-sky-500" />
            <div>
              <p className="font-bold">
                Payout Gateway:{' '}
                {payoutConfig?.providerConfigured
                  ? `Connected (${payoutConfig.providerName || 'Verified Provider'})`
                  : 'Automated Payouts Not Configured'}
              </p>
              <p className="text-[11px] opacity-85 mt-0.5">
                {payoutConfig?.statusMessage} · Cycle:{' '}
                <strong>
                  {summaryData.settlementEligibility?.settlementFrequency
                    ? summaryData.settlementEligibility.settlementFrequency
                    : payoutConfig?.scheduleLabel}
                </strong>
                {summaryData.settlementEligibility?.expectedSettlementDate
                  ? ` · Next Expected Date: ${formatShortDate(summaryData.settlementEligibility.expectedSettlementDate)}`
                  : ' · Expected payout date shown only when automated schedule is configured'}
              </p>
              {summaryData.settlementEligibility && (
                <p className="text-[11px] opacity-80 mt-1">
                  Eligibility:{' '}
                  {summaryData.settlementEligibility.configurationRequired
                    ? 'Platform policy configuration pending'
                    : summaryData.settlementEligibility.isEligibleNow
                      ? `${summaryData.settlementEligibility.eligibleOrdersCount} eligible order(s) totaling ${formatCurrency(summaryData.settlementEligibility.eligibleAmount)} ready`
                      : summaryData.settlementEligibility.blockingReasons[0] || 'Awaiting threshold/verification'}
                  {summaryData.settlementEligibility.accountSummary?.maskedAccountNumber &&
                    ` · Account ${summaryData.settlementEligibility.accountSummary.maskedAccountNumber}`}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {loadingOverview && !summary ? (
        <div className="py-16 text-center rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
          <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Computing financial ledger &amp; settlements...</p>
        </div>
      ) : (
        summary &&
        balances && (
          <>
            {/* Formula Transparency Bar */}
            <div className="px-4 py-2.5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
                <Info className="w-4 h-4 text-amber-500 shrink-0" />
                <span>{summaryData.formulaDescription}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(exportingType)}
                  onClick={() => handleExportCsv('earnings')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[11px] font-bold"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exportingType === 'earnings' ? 'Exporting...' : 'Earnings CSV'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingType)}
                  onClick={() => handleExportCsv('orders')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[11px] font-bold"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  {exportingType === 'orders' ? 'Exporting...' : 'Orders Financial CSV'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingType)}
                  onClick={() => handleExportCsv('settlements')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-[11px] font-bold"
                >
                  <Landmark className="w-3.5 h-3.5" />
                  {exportingType === 'settlements' ? 'Exporting...' : 'Settlements CSV'}
                </button>
              </div>
            </div>

            {/* Row 1: Period Earnings Breakdown */}
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2.5 px-1">
                Selected Period Earnings Breakdown
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <p className="text-[11px] font-semibold text-neutral-500">Gross Eligible Sales</p>
                  <p className="text-xl font-black text-neutral-900 dark:text-white mt-1">
                    {formatCurrency(summary.grossEligibleSales)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    {summary.eligibleOrdersCount} paid / refunded order(s)
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <p className="text-[11px] font-semibold text-neutral-500">Refunds &amp; Reversals</p>
                  <p className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1">
                    −{formatCurrency(summary.refundAmount)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    Collected net: {formatCurrency(summary.collectedPayments)}
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <p className="text-[11px] font-semibold text-neutral-500">Platform Commission</p>
                  <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                    −{formatCurrency(summary.totalPlatformCommission)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    {commissionConfig?.configured
                      ? `Rate: ${commissionConfig.ratePercent}%`
                      : 'Pending configuration'}
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <p className="text-[11px] font-semibold text-neutral-500">Other Deductions</p>
                  <p className="text-xl font-black text-neutral-800 dark:text-neutral-200 mt-1">
                    −{formatCurrency(summary.otherDeductions)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    Adjustments &amp; settlement fees
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-emerald-500/10 dark:bg-emerald-900/20 border border-emerald-500/30">
                  <p className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                    Net Merchant Earnings
                  </p>
                  <p className="text-2xl font-black text-emerald-700 dark:text-emerald-300 mt-1">
                    {formatCurrency(summary.netMerchantEarnings)}
                  </p>
                  <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80 mt-1">
                    After refunds, commission &amp; deductions
                  </p>
                </div>
              </div>
            </div>

            {/* Exclusion Transparency Strip (Placed Value vs Unpaid/Cancelled/Failed) */}
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/60 border border-neutral-200/80 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-neutral-500 block text-[11px]">Placed Order Value ({summary.totalOrdersCount} orders)</span>
                <span className="font-bold text-neutral-900 dark:text-white">{formatCurrency(summary.placedOrderValue)}</span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[11px]">Excluded Unpaid / Pending ({summary.unpaidPendingOrdersCount})</span>
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  {formatCurrency(summary.unpaidPendingAmount)}
                </span>
                {summary.unpaidCompletedOrdersCount > 0 && (
                  <span className="block text-[10px] text-amber-700 dark:text-amber-300">
                    Includes {summary.unpaidCompletedOrdersCount} completed unpaid COD order(s)
                  </span>
                )}
              </div>
              <div>
                <span className="text-neutral-500 block text-[11px]">Excluded Failed Payments ({summary.failedOrdersCount})</span>
                <span className="font-bold text-rose-600 dark:text-rose-400">{formatCurrency(summary.failedOrdersAmount)}</span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[11px]">Excluded Cancelled / Rejected ({summary.cancelledOrdersCount})</span>
                <span className="font-bold text-neutral-600 dark:text-neutral-300">{formatCurrency(summary.cancelledOrdersAmount)}</span>
              </div>
            </div>

            {/* Row 2: Settlement & Payable Balance Ledger (Lifetime Reconciliation) */}
            <div>
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2.5 px-1">
                Settlement &amp; Payout Balance Ledger (Cumulative)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border-2 border-amber-400/50 dark:border-amber-500/30">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                      Available Payable Balance
                    </span>
                    <Wallet className="w-4 h-4 text-amber-500" />
                  </div>
                  <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1.5">
                    {formatCurrency(balances.availablePayableBalance)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    {balances.unsettledOrdersCount} unsettled paid order(s) ready for batching
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-neutral-500">
                      Pending / Eligible Settlement
                    </span>
                    <Clock className="w-4 h-4 text-sky-500" />
                  </div>
                  <p className="text-2xl font-black text-neutral-900 dark:text-white mt-1.5">
                    {formatCurrency(balances.pendingSettlementAmount)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    Batched and awaiting payout initiation
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-neutral-500">
                      Processing Payouts
                    </span>
                    <ArrowDownRight className="w-4 h-4 text-indigo-500" />
                  </div>
                  <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1.5">
                    {formatCurrency(balances.processingSettlementAmount)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    Awaiting final settlement confirmation
                  </p>
                </div>

                <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-neutral-500">
                      Settled / Paid Out
                    </span>
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  </div>
                  <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1.5">
                    {formatCurrency(balances.settledAmount)}
                  </p>
                  <p className="text-[11px] text-neutral-500 mt-1">
                    Lifetime Net Earned: {formatCurrency(balances.lifetimeNetMerchantEarnings)}
                    {balances.failedSettlementAmount > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 block font-semibold">
                        Failed attempts: {formatCurrency(balances.failedSettlementAmount)} (orders released)
                      </span>
                    )}
                  </p>
                </div>
              </div>
            </div>

            {/* Earnings Trend Chart */}
            <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                    Daily Earnings vs Commission &amp; Refunds
                  </h3>
                  <p className="text-xs text-neutral-500">
                    {range === 'all'
                      ? 'Showing last 90 days trend for cumulative readability'
                      : `Showing ${trendsData?.dateRange.startDate || ''} to ${trendsData?.dateRange.endDate || ''}`}
                  </p>
                </div>
              </div>
              <div className="h-72 w-full">
                {trendsData && trendsData.series.some(p => p.grossEligibleSales > 0) ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={trendsData.series}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e5e5" vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip
                        formatter={(value: any) => formatCurrency(Number(value || 0))}
                        contentStyle={{
                          borderRadius: '12px',
                          border: '1px solid #e5e5e5',
                          fontSize: '12px',
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                      <Bar
                        dataKey="grossEligibleSales"
                        name="Gross Eligible"
                        fill="#f59e0b"
                        radius={[6, 6, 0, 0]}
                      />
                      <Bar
                        dataKey="platformCommission"
                        name="Commission"
                        fill="#6366f1"
                        radius={[6, 6, 0, 0]}
                      />
                      <Bar
                        dataKey="refundAmount"
                        name="Refunds"
                        fill="#f43f5e"
                        radius={[6, 6, 0, 0]}
                      />
                      <Line
                        type="monotone"
                        dataKey="netMerchantEarnings"
                        name="Net Earnings"
                        stroke="#10b981"
                        strokeWidth={2.5}
                        dot={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center text-neutral-400 text-xs">
                    <Receipt className="w-8 h-8 mb-2 opacity-40" />
                    No eligible paid order earnings recorded in this period.
                  </div>
                )}
              </div>
            </div>
          </>
        )
      )}

      {/* Order-Level Financial Breakdown */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-500" />
              Order-Level Financial Breakdown
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Every order showing item subtotal, discounts, delivery, refunds, commission snapshot, and settlement state
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={e => {
                  setOrderSearch(e.target.value);
                  setOrderPage(1);
                }}
                placeholder="Order # or payment ref..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs w-48"
              />
            </div>
            <select
              value={orderPaymentFilter}
              onChange={e => {
                setOrderPaymentFilter(e.target.value);
                setOrderPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
            >
              <option value="all">All Payment Statuses</option>
              <option value="paid">Paid</option>
              <option value="refunded">Refunded</option>
              <option value="pending">Pending (Excluded)</option>
              <option value="failed">Failed (Excluded)</option>
            </select>
            <select
              value={orderSettlementFilter}
              onChange={e => {
                setOrderSettlementFilter(e.target.value);
                setOrderPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
            >
              <option value="all">All Settlement States</option>
              <option value="unsettled">Unsettled (Payable)</option>
              <option value="pending">Pending Settlement</option>
              <option value="eligible">Eligible</option>
              <option value="processing">Processing</option>
              <option value="completed">Completed</option>
              <option value="failed">Failed</option>
              <option value="reversed">Reversed</option>
              <option value="ineligible">Ineligible</option>
            </select>
          </div>
        </div>

        {/* Reconciled Order Filter Totals Strip */}
        {ordersData && (
          <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <span className="font-semibold text-neutral-500">
              Matched Totals ({ordersData.pagination.total} orders):
            </span>
            <span>
              Gross Eligible: <strong>{formatCurrency(ordersData.totals.grossEligibleSales)}</strong>
            </span>
            <span className="text-rose-600 dark:text-rose-400">
              Refunds: <strong>−{formatCurrency(ordersData.totals.refundAmount)}</strong>
            </span>
            <span className="text-amber-600 dark:text-amber-400">
              Commission: <strong>−{formatCurrency(ordersData.totals.platformCommission)}</strong>
            </span>
            <span className="text-emerald-600 dark:text-emerald-400 font-bold">
              Net Earnings: {formatCurrency(ordersData.totals.netMerchantEarnings)}
            </span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-100 dark:border-neutral-800 text-neutral-500">
              <tr>
                <th className="py-2.5 px-2 font-semibold">Order</th>
                <th className="py-2.5 px-2 font-semibold">Payment / Order</th>
                <th className="py-2.5 px-2 font-semibold text-right">Order Total</th>
                <th className="py-2.5 px-2 font-semibold text-right">Gross Eligible</th>
                <th className="py-2.5 px-2 font-semibold text-right">Refunds</th>
                <th className="py-2.5 px-2 font-semibold text-right">Commission</th>
                <th className="py-2.5 px-2 font-semibold text-right">Net Earnings</th>
                <th className="py-2.5 px-2 font-semibold text-right">Settlement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {loadingOrders ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-neutral-400">
                    Loading order financial breakdown...
                  </td>
                </tr>
              ) : !ordersData || ordersData.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-neutral-400">
                    No orders match the current financial filters.
                  </td>
                </tr>
              ) : (
                ordersData.items.map(row => (
                  <tr key={row.orderId} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/40">
                    <td className="py-2.5 px-2">
                      <span className="font-bold text-neutral-900 dark:text-white block">
                        {row.orderNumber}
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        {formatShortDate(row.orderDate)} · {row.paymentMethod.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2.5 px-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          PAYMENT_BADGE[row.paymentStatus] || PAYMENT_BADGE.pending
                        }`}
                      >
                        {row.paymentStatus}
                      </span>
                      <span className="block text-[11px] text-neutral-500 mt-0.5">
                        {row.orderStatus}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      <span className="font-semibold text-neutral-900 dark:text-white block">
                        {formatCurrency(row.orderTotal)}
                      </span>
                      <span className="text-[10px] text-neutral-400">
                        Sub {formatCurrency(row.itemSubtotal)}
                        {row.discounts > 0 ? ` − Disc ${formatCurrency(row.discounts)}` : ''}
                        {row.deliveryCharges > 0 ? ` + Del ${formatCurrency(row.deliveryCharges)}` : ''}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold">
                      {row.isCollected ? (
                        formatCurrency(row.grossEligibleSales)
                      ) : (
                        <span className="text-neutral-400">Excluded</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {row.refundAmount > 0 ? (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">
                          −{formatCurrency(row.refundAmount)}
                          <span className="block text-[10px] uppercase">{row.refundType}</span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {row.isCollected || row.refundAmount > 0 ? (
                        row.commissionStatus === 'disabled' ? (
                          <span className="text-[11px] font-semibold text-neutral-400">
                            Disabled (0%)
                          </span>
                        ) : row.commissionStatus === 'external_route' ? (
                          <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                            Route Split ({row.commissionRatePercent ?? 0}%)
                          </span>
                        ) : row.commissionConfigured ? (
                          <div className="text-right">
                            <span className="text-amber-600 dark:text-amber-400 font-semibold block">
                              −{formatCurrency(row.platformCommission)}
                            </span>
                            <span className="block text-[10px] text-neutral-400">
                              {row.commissionRatePercent}% · {row.commissionSource?.replace(/_/g, ' ')}
                            </span>
                            {Number(row.commissionAdjustment || 0) > 0 && (
                              <span className="block text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                                Reversed +{formatCurrency(row.commissionAdjustment || 0)}
                              </span>
                            )}
                            {row.commissionStatus && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold uppercase bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                                {row.commissionStatus.replace(/_/g, ' ')}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-neutral-400">Unconfigured</span>
                        )
                      ) : (
                        <span className="text-[11px] text-neutral-400">
                          {row.isUnpaidPending ? 'Pending Payment' : '—'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-black text-emerald-600 dark:text-emerald-400">
                      {row.isCollected || row.refundAmount > 0 ? formatCurrency(row.netMerchantEarnings) : formatCurrency(0)}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          SETTLEMENT_BADGE[row.settlementStatus] || SETTLEMENT_BADGE.unsettled
                        }`}
                      >
                        {row.settlementStatus}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {ordersData && ordersData.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-neutral-500">
            <span>
              Page {ordersData.pagination.page} of {ordersData.pagination.totalPages} ({ordersData.pagination.total} rows)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!ordersData.pagination.hasPrevPage}
                onClick={() => setOrderPage(p => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!ordersData.pagination.hasNextPage}
                onClick={() => setOrderPage(p => p + 1)}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Settlement History Table */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <Landmark className="w-4 h-4 text-emerald-500" />
              Settlement &amp; Payout History
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Immutable batch settlement records verified by LocalHub administration. Settlement status changes are read-only for merchant accounts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={settlementSearch}
                onChange={e => {
                  setSettlementSearch(e.target.value);
                  setSettlementPage(1);
                }}
                placeholder="Settlement #, payout ref, order #..."
                className="pl-8 pr-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs w-56"
              />
            </div>
            <select
              value={settlementStatusFilter}
              onChange={e => {
                setSettlementStatusFilter(e.target.value as 'all' | SettlementStatus);
                setSettlementPage(1);
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="under_review">Under Review</option>
              <option value="eligible">Eligible</option>
              <option value="approved">Approved</option>
              <option value="on_hold">On Hold</option>
              <option value="processing">Processing</option>
              <option value="completed">Successful</option>
              <option value="failed">Failed</option>
              <option value="rejected">Rejected</option>
              <option value="reversed">Reversed</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-neutral-100 dark:border-neutral-800 text-neutral-500">
              <tr>
                <th className="py-2.5 px-2 font-semibold">Settlement ID</th>
                <th className="py-2.5 px-2 font-semibold">Orders</th>
                <th className="py-2.5 px-2 font-semibold text-right">Gross Eligible</th>
                <th className="py-2.5 px-2 font-semibold text-right">Commission &amp; Deductions</th>
                <th className="py-2.5 px-2 font-semibold text-right">Net Settlement</th>
                <th className="py-2.5 px-2 font-semibold">Payout Reference</th>
                <th className="py-2.5 px-2 font-semibold">Status</th>
                <th className="py-2.5 px-2 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
              {loadingSettlements ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-neutral-400">
                    Loading settlement history...
                  </td>
                </tr>
              ) : !settlementsData || settlementsData.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-neutral-400">
                    No settlement batches created for this business in the selected filter window yet.
                  </td>
                </tr>
              ) : (
                settlementsData.items.map(st => (
                  <tr key={st._id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/40">
                    <td className="py-2.5 px-2">
                      <span className="font-bold text-neutral-900 dark:text-white block">
                        {st.settlementNumber}
                      </span>
                      <span className="text-[11px] text-neutral-500">
                        Initiated {formatShortDate(st.initiatedAt)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2">
                      <span className="font-semibold">{st.orderIds.length} order(s)</span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold">
                      {formatCurrency(st.grossEligibleSales)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-amber-600 dark:text-amber-400">
                      −{formatCurrency(st.platformCommission + st.otherDeductions + st.refundsAndReversals)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-black text-neutral-900 dark:text-white">
                      {formatCurrency(st.netSettlementAmount)}
                    </td>
                    <td className="py-2.5 px-2">
                      <span className="font-mono text-[11px] block">
                        {st.payoutReference || 'Pending confirmation'}
                      </span>
                      <span className="text-[10px] text-neutral-400 uppercase">
                        {st.payoutProviderStatus.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-2">
                      <span
                        className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          SETTLEMENT_BADGE[st.status] || SETTLEMENT_BADGE.pending
                        }`}
                      >
                        {formatSettlementStatusLabel(st.status)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      <button
                        type="button"
                        disabled={loadingDetail}
                        onClick={() => handleOpenSettlementDetail(st._id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 font-semibold text-[11px]"
                      >
                        Details <ExternalLink className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {settlementsData && settlementsData.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between pt-2 text-xs text-neutral-500">
            <span>
              Page {settlementsData.pagination.page} of {settlementsData.pagination.totalPages} ({settlementsData.pagination.total} batches)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!settlementsData.pagination.hasPrevPage}
                onClick={() => setSettlementPage(p => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!settlementsData.pagination.hasNextPage}
                onClick={() => setSettlementPage(p => p + 1)}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Settlement Detail Modal */}
      {selectedSettlement && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-3xl max-w-3xl w-full max-h-[88vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-neutral-900 dark:text-white">
                    {selectedSettlement.settlementNumber}
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      SETTLEMENT_BADGE[selectedSettlement.status] || SETTLEMENT_BADGE.pending
                    }`}
                  >
                    {formatSettlementStatusLabel(selectedSettlement.status)}
                  </span>
                  {selectedSettlement.reconciliation?.status &&
                    selectedSettlement.reconciliation.status !== 'not_applicable' && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 uppercase">
                        Recon: {selectedSettlement.reconciliation.status.replace(/_/g, ' ')}
                      </span>
                    )}
                </div>
                <p className="text-xs text-neutral-500 mt-1">
                  Initiated {formatDateTime(selectedSettlement.initiatedAt)}
                  {selectedSettlement.completedAt && ` · Completed ${formatDateTime(selectedSettlement.completedAt)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSettlement(null)}
                className="p-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(selectedSettlement.failureReason || selectedSettlement.reversalReason) && (
              <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block">
                    {selectedSettlement.failureReason ? 'Failure Reason' : 'Reversal Reason'}
                  </span>
                  <span>{selectedSettlement.failureReason || selectedSettlement.reversalReason}</span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-500 block text-[11px]">Gross Eligible</span>
                <span className="font-bold">{formatCurrency(selectedSettlement.grossEligibleSales)}</span>
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-500 block text-[11px]">Refunds</span>
                <span className="font-bold text-rose-600">−{formatCurrency(selectedSettlement.refundsAndReversals)}</span>
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-500 block text-[11px]">Commission</span>
                <span className="font-bold text-amber-600">−{formatCurrency(selectedSettlement.platformCommission)}</span>
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-500 block text-[11px]">Other Deductions</span>
                <span className="font-bold">−{formatCurrency(selectedSettlement.otherDeductions)}</span>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                <span className="text-emerald-700 dark:text-emerald-300 block text-[11px] font-bold">Net Settlement</span>
                <span className="font-black text-emerald-700 dark:text-emerald-300">
                  {formatCurrency(selectedSettlement.netSettlementAmount)}
                </span>
              </div>
            </div>

            {selectedSettlement.deductionDetails && selectedSettlement.deductionDetails.length > 0 && (
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">
                  Itemized Deductions
                </h4>
                <div className="space-y-1.5 text-xs">
                  {selectedSettlement.deductionDetails.map((d, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60"
                    >
                      <div>
                        <span className="font-semibold">{d.label}</span>
                        {d.reason && <span className="text-neutral-500 ml-2">({d.reason})</span>}
                      </div>
                      <span className="font-bold text-rose-600">−{formatCurrency(d.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">
                Included Orders ({selectedSettlement.orderReferences.length})
              </h4>
              <div className="overflow-x-auto border border-neutral-200 dark:border-neutral-800 rounded-2xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                    <tr>
                      <th className="py-2 px-3">Order #</th>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3 text-right">Gross</th>
                      <th className="py-2 px-3 text-right">Refund</th>
                      <th className="py-2 px-3 text-right">Commission</th>
                      <th className="py-2 px-3 text-right">Net</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {selectedSettlement.orderReferences.map(o => (
                      <tr key={o.orderId}>
                        <td className="py-2 px-3 font-bold">{o.orderNumber}</td>
                        <td className="py-2 px-3 text-neutral-500">{formatShortDate(o.orderDate)}</td>
                        <td className="py-2 px-3 text-right">{formatCurrency(o.grossEligibleAmount)}</td>
                        <td className="py-2 px-3 text-right text-rose-600">
                          {o.refundAmount > 0 ? `−${formatCurrency(o.refundAmount)}` : '—'}
                        </td>
                        <td className="py-2 px-3 text-right text-amber-600">
                          −{formatCurrency(o.commissionAmount)}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-600">
                          {formatCurrency(o.netMerchantEarnings)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">
                Settlement Audit Timeline
              </h4>
              <div className="space-y-2">
                {selectedSettlement.statusHistory.map((h, i) => (
                  <div
                    key={i}
                    className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                  >
                    <div>
                      <span className="font-bold uppercase">{h.newStatus}</span>
                      {h.previousStatus && (
                        <span className="text-neutral-500"> (from {h.previousStatus})</span>
                      )}
                      {h.reason && <p className="text-neutral-600 dark:text-neutral-300 mt-0.5">{h.reason}</p>}
                      {h.reference && (
                        <p className="font-mono text-[11px] text-neutral-500 mt-0.5">Ref: {h.reference}</p>
                      )}
                    </div>
                    <div className="text-[11px] text-neutral-500 shrink-0">
                      {formatDateTime(h.timestamp)} · {h.actorRole}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
