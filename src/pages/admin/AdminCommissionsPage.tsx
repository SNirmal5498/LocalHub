import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  History,
  IndianRupee,
  Layers,
  Percent,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Store,
  TrendingUp,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  AdminCommissionDashboardData,
  CommissionBasisType,
  CommissionRefundPolicyType,
  CommissionRoundingType,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

const LEDGER_STATUS_STYLE: Record<string, string> = {
  recorded: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  adjusted: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  reversed: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  pending_config: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200',
  pending_decision: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  disabled: 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300',
  external_route: 'bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300',
};

const BASIS_LABELS: Record<CommissionBasisType, string> = {
  order_total: 'Full Eligible Order Total',
  product_subtotal_after_discount: 'Product Subtotal − Discounts',
  subtotal_minus_discount_plus_tax: 'Subtotal − Discounts + Tax',
};

const POLICY_LABELS: Record<CommissionRefundPolicyType, string> = {
  proportional_reversal: 'Proportional Reversal on Refunds',
  full_refund_only: 'Reverse Commission Only on Full Refund',
  no_reversal: 'Retain Commission on Refunds (No Reversal)',
  pending_decision: 'Hold Adjustment Pending Admin Review',
};

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminCommissionsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';
  const [activeTab, setActiveTab] = useState<'overview' | 'ledger' | 'config'>('overview');
  const [dashboard, setDashboard] = useState<AdminCommissionDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Dashboard Filters
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  // Config Editor Form State
  const [commissionEnabled, setCommissionEnabled] = useState(true);
  const [defaultRateInput, setDefaultRateInput] = useState<string>('');
  const [commissionBasis, setCommissionBasis] = useState<CommissionBasisType>('order_total');
  const [roundingMode, setRoundingMode] = useState<CommissionRoundingType>('half_up');
  const [refundPolicy, setRefundPolicy] = useState<CommissionRefundPolicyType>('proportional_reversal');
  const [razorpayRouteEnabled, setRazorpayRouteEnabled] = useState(false);
  const [effectiveFromInput, setEffectiveFromInput] = useState('');
  const [configReason, setConfigReason] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  // Category & Merchant inline override drafts
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({});
  const [savingCategoryId, setSavingCategoryId] = useState<string | null>(null);
  const [merchantDrafts, setMerchantDrafts] = useState<Record<string, string>>({});
  const [savingMerchantId, setSavingMerchantId] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getAdminCommissionDashboard({
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        businessId: businessId || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        search: search.trim() || undefined,
        superAdmin: isSuperAdmin,
      });

      if (!res?.success || !res?.data) {
        setError(res?.message || 'Unable to load commission analytics.');
        return;
      }

      const data: AdminCommissionDashboardData = res.data;
      setDashboard(data);

      setCommissionEnabled(data.config.commissionEnabled);
      setDefaultRateInput(
        data.config.defaultCommissionRate === null || data.config.defaultCommissionRate === undefined
          ? ''
          : String(data.config.defaultCommissionRate)
      );
      setCommissionBasis(data.config.commissionBasis);
      setRoundingMode(data.config.commissionRoundingMode);
      setRefundPolicy(data.config.commissionRefundPolicy);
      setRazorpayRouteEnabled(Boolean(data.config.razorpayRouteEnabled));

      const catMap: Record<string, string> = {};
      for (const c of data.categories) {
        catMap[c._id] =
          c.commissionRate === null || c.commissionRate === undefined ? '' : String(c.commissionRate);
      }
      setCategoryDrafts(catMap);

      const bizMap: Record<string, string> = {};
      for (const b of data.businesses) {
        bizMap[b._id] =
          b.commissionRate === null || b.commissionRate === undefined ? '' : String(b.commissionRate);
      }
      setMerchantDrafts(bizMap);
    } catch (err: any) {
      setError(err?.message || 'Failed to load commission dashboard.');
    } finally {
      setLoading(false);
    }
  }, [businessId, endDate, isSuperAdmin, search, startDate, statusFilter]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleSaveGlobalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBannerMsg(null);
    const trimmed = defaultRateInput.trim();
    const parsedRate = trimmed === '' ? null : Number(trimmed);
    if (parsedRate !== null && (!Number.isFinite(parsedRate) || parsedRate < 0 || parsedRate > 100)) {
      setBannerMsg({ type: 'error', text: 'Default commission percentage must be between 0 and 100.' });
      return;
    }

    setSavingConfig(true);
    try {
      const res = await api.updateAdminCommissionConfig({
        commissionEnabled,
        defaultCommissionRate: parsedRate,
        commissionBasis,
        commissionRoundingMode: roundingMode,
        commissionRefundPolicy: refundPolicy,
        razorpayRouteEnabled,
        effectiveFrom: effectiveFromInput ? new Date(effectiveFromInput).toISOString() : null,
        reason: configReason.trim() || undefined,
      }, isSuperAdmin);
      if (!res?.success) {
        setBannerMsg({ type: 'error', text: res?.message || 'Failed to update commission configuration.' });
        return;
      }
      setBannerMsg({ type: 'success', text: res.message || 'Commission configuration saved.' });
      setEffectiveFromInput('');
      setConfigReason('');
      await loadDashboard();
    } catch (err: any) {
      setBannerMsg({ type: 'error', text: err?.message || 'Unable to save commission settings.' });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCancelScheduled = async () => {
    setBannerMsg(null);
    setSavingConfig(true);
    try {
      const res = await api.updateAdminCommissionConfig({
        clearScheduled: true,
        reason: 'Cancelled scheduled commission rule change',
      }, isSuperAdmin);
      if (res?.success) {
        setBannerMsg({ type: 'success', text: 'Scheduled rule update cancelled.' });
        await loadDashboard();
      } else {
        setBannerMsg({ type: 'error', text: res?.message || 'Failed to clear scheduled rule.' });
      }
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveCategoryRate = async (categoryId: string) => {
    setBannerMsg(null);
    const raw = (categoryDrafts[categoryId] || '').trim();
    const parsed = raw === '' ? null : Number(raw);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 100)) {
      setBannerMsg({ type: 'error', text: 'Category commission rate must be between 0 and 100.' });
      return;
    }
    setSavingCategoryId(categoryId);
    try {
      const res = await api.updateAdminCategoryCommission(categoryId, {
        commissionRate: parsed,
        reason: 'Updated from Admin Commission Management',
      }, isSuperAdmin);
      if (!res?.success) {
        setBannerMsg({ type: 'error', text: res?.message || 'Failed to save category rate.' });
        return;
      }
      setBannerMsg({ type: 'success', text: res.message || 'Category override updated.' });
      await loadDashboard();
    } finally {
      setSavingCategoryId(null);
    }
  };

  const handleSaveMerchantRate = async (bizId: string) => {
    setBannerMsg(null);
    const raw = (merchantDrafts[bizId] || '').trim();
    const parsed = raw === '' ? null : Number(raw);
    if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 100)) {
      setBannerMsg({ type: 'error', text: 'Merchant commission rate must be between 0 and 100.' });
      return;
    }
    setSavingMerchantId(bizId);
    try {
      const res = await api.updateAdminBusinessFinancialConfig(bizId, {
        commissionRate: parsed,
        reason: 'Updated from Admin Commission Management',
      }, isSuperAdmin);
      if (!res?.success) {
        setBannerMsg({ type: 'error', text: res?.message || 'Failed to save merchant override.' });
        return;
      }
      setBannerMsg({ type: 'success', text: res.message || 'Merchant override updated.' });
      await loadDashboard();
    } finally {
      setSavingMerchantId(null);
    }
  };

  const summary = dashboard?.summary;
  const config = dashboard?.config;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Percent className="w-6 h-6 text-sky-500" />
            Platform Commission Management
          </h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Configure platform, category, and merchant commission rules and audit verified earnings ledger entries.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-1">
            {[
              { id: 'overview', label: 'Overview & Merchants', icon: TrendingUp },
              { id: 'ledger', label: 'Orders & Ledger', icon: FileText },
              { id: 'config', label: 'Configuration & Rules', icon: Settings2 },
            ].map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    activeTab === tab.id
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
          <button
            onClick={loadDashboard}
            disabled={loading}
            className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {bannerMsg && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2 ${
            bannerMsg.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          }`}
        >
          {bannerMsg.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{bannerMsg.text}</span>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Active Policy / Unconfigured Warning Banner */}
      {config && (
        <div className="space-y-2">
          {!config.commissionEnabled ? (
            <div className="p-4 rounded-2xl bg-neutral-100 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-neutral-500 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Platform Commission is Currently Disabled (0%)</p>
                <p className="text-[11px] opacity-80 mt-0.5">
                  New orders will record 0% commission with status &quot;disabled&quot;. Enable commission in Configuration &amp; Rules to resume collection.
                </p>
              </div>
            </div>
          ) : !config.isConfigured ? (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <p className="font-bold">Default Platform Commission Rate is Unconfigured</p>
                <p className="text-[11px] opacity-90 mt-0.5">
                  LocalHub never invents a fallback percentage. Orders without a category or merchant override remain marked pending configuration (0% charged) until you set a default rate.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-900/15 border border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-200 text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <div>
                  <p className="font-bold">
                    Active Rule: {config.defaultCommissionRate}% Default · Basis: {BASIS_LABELS[config.commissionBasis]} · Currency: {config.commissionCurrency} ({config.commissionRoundingMode})
                  </p>
                  <p className="text-[11px] opacity-85 mt-0.5">
                    Precedence: Merchant Override &gt; Category Override &gt; Platform Default · Refund Policy:{' '}
                    <strong>{POLICY_LABELS[config.commissionRefundPolicy]}</strong>
                    {config.razorpayRouteEnabled && ' · Razorpay Route Flag Active (External Split Safeguard)'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setActiveTab('config')}
                className="text-xs font-bold px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-emerald-300 dark:border-emerald-700 hover:bg-emerald-50"
              >
                Edit Rules
              </button>
            </div>
          )}

          {config.scheduledCommissionConfig && (
            <div className="p-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 text-indigo-900 dark:text-indigo-200 text-xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 shrink-0 text-indigo-600" />
                <span>
                  <strong>Scheduled Rule Change:</strong>{' '}
                  {config.scheduledCommissionConfig.commissionEnabled
                    ? `${config.scheduledCommissionConfig.defaultCommissionRate ?? 'Unconfigured'}% (${BASIS_LABELS[config.scheduledCommissionConfig.commissionBasis]})`
                    : 'Commission Disabled'}{' '}
                  effective <strong>{formatDateTime(config.scheduledCommissionConfig.effectiveFrom)}</strong>
                </span>
              </div>
              <button
                onClick={handleCancelScheduled}
                disabled={savingConfig}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-indigo-300 dark:border-indigo-700 font-semibold text-xs hover:bg-indigo-100"
              >
                Cancel Schedule
              </button>
            </div>
          )}
        </div>
      )}

      {/* Filter Bar (for Overview & Ledger) */}
      {activeTab !== 'config' && (
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">End Date</label>
            <input
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Merchant</label>
            <select
              value={businessId}
              onChange={e => setBusinessId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
            >
              <option value="">All Merchants</option>
              {(dashboard?.businesses || []).map(b => (
                <option key={b._id} value={b._id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Commission Status</label>
            <select
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
            >
              <option value="all">All Statuses</option>
              <option value="recorded">Recorded</option>
              <option value="adjusted">Partially Reversed / Adjusted</option>
              <option value="reversed">Reversed (Refunded)</option>
              <option value="pending_config">Pending Configuration</option>
              <option value="pending_decision">Pending Decision</option>
              <option value="disabled">Disabled (0%)</option>
              <option value="external_route">External Route Split</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Search Order / Store</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Order # or Merchant..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 1: Overview & Merchants */}
      {activeTab === 'overview' && summary && (
        <div className="space-y-6">
          {/* KPI Cards from Real DB Records */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500 flex items-center gap-1">
                <IndianRupee className="w-3.5 h-3.5 text-sky-500" />
                Eligible Volume
              </p>
              <p className="text-xl font-black text-neutral-900 dark:text-white mt-1">
                {formatCurrency(summary.totalEligibleTransactionValue)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">
                {summary.orderCount} verified paid orders · Gross {formatCurrency(summary.grossOrderVolume)}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500">Gross Commission</p>
              <p className="text-xl font-black text-sky-600 dark:text-sky-400 mt-1">
                {formatCurrency(summary.grossPlatformCommission)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">Before verified refund adjustments</p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500">Refund Reversals</p>
              <p className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1">
                −{formatCurrency(summary.commissionAdjustmentsReversals)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">
                On {formatCurrency(summary.totalRefundedAmount)} refunded orders
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500">Net Commission Earned</p>
              <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
                {formatCurrency(summary.netPlatformCommissionEarned)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">Total confirmed platform fee</p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500">Commission Settled</p>
              <p className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
                {formatCurrency(summary.commissionSettled || 0)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">Accounted in completed batches</p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500">Commission Pending Settlement</p>
              <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
                {formatCurrency(summary.commissionPendingSettlement || 0)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">Awaiting batch completion</p>
            </div>

            <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
              <p className="text-[11px] font-semibold text-neutral-500">Merchant Payable</p>
              <p className="text-xl font-black text-orange-600 dark:text-orange-400 mt-1">
                {formatCurrency(summary.unsettledMerchantPayable)}
              </p>
              <p className="text-[10px] text-neutral-400 mt-0.5">
                Net earned: {formatCurrency(summary.totalMerchantNetEarnings)}
              </p>
            </div>
          </div>

          {/* Commission Breakdown by Merchant */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Store className="w-4 h-4 text-sky-500" />
                Commission Breakdown by Merchant
              </h2>
              <span className="text-xs text-neutral-500">{dashboard?.byMerchant.length || 0} merchants with activity</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-semibold">Merchant / Category</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Override</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Orders</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Eligible Base</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Gross Comm.</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Reversals</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Net Comm.</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Merchant Net</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Unsettled / Settled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {(!dashboard?.byMerchant || dashboard.byMerchant.length === 0) ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-neutral-400">
                        No verified paid order commission activity found for the selected filters.
                      </td>
                    </tr>
                  ) : (
                    dashboard.byMerchant.map(m => (
                      <tr key={m.businessId} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <p className="font-bold text-neutral-900 dark:text-white">{m.businessName}</p>
                          <p className="text-[11px] text-neutral-500">{m.category || 'Uncategorized'}</p>
                        </td>
                        <td className="py-3 px-3 text-right">
                          {m.configuredRate !== null ? (
                            <span className="px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 font-semibold">
                              {m.configuredRate}%
                            </span>
                          ) : (
                            <span className="text-neutral-400">Inherited</span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold">{m.orderCount}</td>
                        <td className="py-3 px-3 text-right">{formatCurrency(m.eligibleBase)}</td>
                        <td className="py-3 px-3 text-right text-sky-600 dark:text-sky-400 font-semibold">
                          {formatCurrency(m.grossCommission)}
                        </td>
                        <td className="py-3 px-3 text-right text-rose-600 dark:text-rose-400">
                          {m.commissionReversals > 0 ? `−${formatCurrency(m.commissionReversals)}` : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(m.netCommission)}
                          {(m.commissionSettled !== undefined || m.commissionPendingSettlement !== undefined) && (
                            <span className="block text-[10px] font-normal text-neutral-400">
                              Settled: {formatCurrency(m.commissionSettled || 0)} · Pending:{' '}
                              {formatCurrency(m.commissionPendingSettlement || 0)}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold">{formatCurrency(m.merchantNetEarnings)}</td>
                        <td className="py-3 px-4 text-right">
                          <span className="font-bold text-amber-600 dark:text-amber-400 block">
                            {formatCurrency(m.unsettledPayableBalance)} payable
                          </span>
                          <span className="text-[10px] text-neutral-400">
                            {formatCurrency(m.settledPaidAmount)} settled
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Orders & Immutable Commission Ledger */}
      {activeTab === 'ledger' && dashboard && (
        <div className="space-y-6">
          {/* Immutable Commission & Adjustment Ledger */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <FileText className="w-4 h-4 text-sky-500" />
                Immutable Commission Ledger & Refund Adjustments
              </h2>
              <span className="text-xs text-neutral-500">
                {dashboard.ledgerEntries.length} recorded ledger entries (1 per verified payment / refund)
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-semibold">Ledger / Date</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Order / Merchant</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Entry Type / Key</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Rule / Basis</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Base / Refund</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Commission Delta</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Merchant Delta</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {dashboard.ledgerEntries.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-neutral-400">
                        No commission ledger entries recorded yet for these filters.
                      </td>
                    </tr>
                  ) : (
                    dashboard.ledgerEntries.map(entry => (
                      <tr key={entry._id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <span className="font-mono font-bold text-neutral-900 dark:text-white block">
                            {entry.ledgerNumber}
                          </span>
                          <span className="text-[10px] text-neutral-400">{formatDateTime(entry.createdAt)}</span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-bold block">#{entry.orderNumber}</span>
                          <span className="text-[11px] text-neutral-500">{entry.businessName}</span>
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-semibold uppercase text-[10px] block">
                            {entry.entryType.replace(/_/g, ' ')}
                          </span>
                          <span className="font-mono text-[10px] text-neutral-400 block">
                            {entry.idempotencyKey}
                          </span>
                          {entry.refundReference && (
                            <span className="text-[10px] text-rose-500 block">Ref: {entry.refundReference}</span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-semibold block">
                            {entry.commissionRatePercent !== null ? `${entry.commissionRatePercent}%` : 'Unconfigured'} ·{' '}
                            {entry.commissionSource.replace(/_/g, ' ')}
                          </span>
                          <span className="text-[10px] text-neutral-400">
                            {BASIS_LABELS[entry.commissionBasis]} ({entry.roundingMode})
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          {entry.entryType === 'commission'
                            ? formatCurrency(entry.eligibleCommissionBaseAmount)
                            : `−${formatCurrency(entry.refundAmountAdjusted)}`}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-bold ${
                            entry.platformCommissionAmount < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {entry.platformCommissionAmount < 0
                            ? `−${formatCurrency(Math.abs(entry.platformCommissionAmount))}`
                            : `+${formatCurrency(entry.platformCommissionAmount)}`}
                        </td>
                        <td className="py-3 px-3 text-right font-semibold">
                          {entry.merchantNetAmount < 0
                            ? `−${formatCurrency(Math.abs(entry.merchantNetAmount))}`
                            : formatCurrency(entry.merchantNetAmount)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              LEDGER_STATUS_STYLE[entry.status] || LEDGER_STATUS_STYLE.recorded
                            }`}
                          >
                            {entry.status.replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Order-Level Financial Snapshots */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-sky-500" />
                Order-by-Order Commission Snapshots
              </h2>
              <span className="text-xs text-neutral-500">{dashboard.orders.length} orders</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-semibold">Order</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Merchant</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Snapshot Rule</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Eligible Base</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Refund</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Net Commission</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Merchant Net</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {dashboard.orders.map(o => (
                    <tr key={o.orderId} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/30">
                      <td className="py-3 px-4">
                        <span className="font-bold block">#{o.orderNumber}</span>
                        <span className="text-[10px] text-neutral-400">{formatDateTime(o.orderDate)}</span>
                      </td>
                      <td className="py-3 px-3">{o.businessName}</td>
                      <td className="py-3 px-3">
                        <span className="font-semibold block">
                          {o.commissionRatePercent !== null ? `${o.commissionRatePercent}%` : 'Unconfigured'} (
                          {o.commissionSource.replace(/_/g, ' ')})
                        </span>
                        <span className="text-[10px] text-neutral-400">
                          {o.commissionBasis ? BASIS_LABELS[o.commissionBasis] : ''}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">{formatCurrency(o.eligibleCommissionBase || o.grossEligibleSales)}</td>
                      <td className="py-3 px-3 text-right text-rose-600 dark:text-rose-400">
                        {o.refundAmount > 0 ? `−${formatCurrency(o.refundAmount)}` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(o.platformCommission)}
                        {Number(o.commissionAdjustment || 0) > 0 && (
                          <span className="block text-[10px] text-amber-600">
                            (−{formatCurrency(o.commissionAdjustment || 0)} adj)
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold">{formatCurrency(o.netMerchantEarnings)}</td>
                      <td className="py-3 px-4 text-right">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            LEDGER_STATUS_STYLE[o.commissionStatus || 'recorded'] || LEDGER_STATUS_STYLE.recorded
                          }`}
                        >
                          {(o.commissionStatus || 'recorded').replace(/_/g, ' ')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: Configuration, Category/Merchant Overrides & Audit History */}
      {activeTab === 'config' && dashboard && (
        <div className="space-y-6">
          {/* Global Rule Form */}
          <form
            onSubmit={handleSaveGlobalConfig}
            className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Settings2 className="w-4 h-4 text-sky-500" />
                  Global Platform Commission Rules
                </h2>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Updates apply only to new orders from their effective timestamp. Historical orders stay immutable.
                </p>
              </div>
              <label className="flex items-center gap-2 cursor-pointer px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800">
                <input
                  type="checkbox"
                  checked={commissionEnabled}
                  onChange={e => setCommissionEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-sky-600"
                />
                <span className="text-xs font-bold">Commission Enabled</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Default Platform Rate (%)
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={defaultRateInput}
                  onChange={e => setDefaultRateInput(e.target.value)}
                  placeholder="Leave blank if unconfigured"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Calculation Basis
                </label>
                <select
                  value={commissionBasis}
                  onChange={e => setCommissionBasis(e.target.value as CommissionBasisType)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                >
                  <option value="order_total">Full Eligible Order Total</option>
                  <option value="product_subtotal_after_discount">Product Subtotal − Discounts</option>
                  <option value="subtotal_minus_discount_plus_tax">Subtotal − Discounts + Taxes</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Rounding Mode (INR Paise)
                </label>
                <select
                  value={roundingMode}
                  onChange={e => setRoundingMode(e.target.value as CommissionRoundingType)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                >
                  <option value="half_up">Half Up (Standard Nearest Paisa)</option>
                  <option value="floor">Floor (Round Down)</option>
                  <option value="ceil">Ceil (Round Up)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Refund & Cancellation Policy
                </label>
                <select
                  value={refundPolicy}
                  onChange={e => setRefundPolicy(e.target.value as CommissionRefundPolicyType)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                >
                  <option value="proportional_reversal">Proportional Commission Reversal</option>
                  <option value="full_refund_only">Reverse Only on Full Refund</option>
                  <option value="no_reversal">No Reversal (Retain Commission)</option>
                  <option value="pending_decision">Hold Pending Admin Review</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Schedule Future Effective Date (Optional)
                </label>
                <input
                  type="datetime-local"
                  value={effectiveFromInput}
                  onChange={e => setEffectiveFromInput(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Change Reason / Audit Note
                </label>
                <input
                  type="text"
                  value={configReason}
                  onChange={e => setConfigReason(e.target.value)}
                  placeholder="e.g., Q4 marketplace pricing adjustment"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <label className="flex items-center gap-2 cursor-pointer text-xs">
                <input
                  type="checkbox"
                  checked={razorpayRouteEnabled}
                  onChange={e => setRazorpayRouteEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-sky-600"
                />
                <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                  Razorpay Route External Split Flag
                </span>
                <span className="text-[11px] text-neutral-400">
                  (Active only when payout provider is Razorpay Route; avoids double-deduction)
                </span>
              </label>

              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                {effectiveFromInput ? 'Schedule Rule Update' : 'Save Platform Rule'}
              </button>
            </div>
          </form>

          {/* Category Overrides + Merchant Overrides Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Category Commission Overrides */}
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-sky-500" />
                  Category Commission Overrides
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Overrides the platform default unless the merchant has an individual override. Leave blank to inherit.
                </p>
              </div>
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-96 overflow-y-auto">
                {dashboard.categories.length === 0 ? (
                  <p className="p-6 text-xs text-neutral-400 text-center">No categories created yet.</p>
                ) : (
                  dashboard.categories.map(cat => (
                    <div key={cat._id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-neutral-900 dark:text-white">{cat.name}</p>
                        <p className="text-[10px] text-neutral-400">/{cat.slug}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={categoryDrafts[cat._id] ?? ''}
                          onChange={e =>
                            setCategoryDrafts(prev => ({ ...prev, [cat._id]: e.target.value }))
                          }
                          placeholder="Inherit"
                          className="w-24 px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-right"
                        />
                        <button
                          onClick={() => handleSaveCategoryRate(cat._id)}
                          disabled={savingCategoryId === cat._id}
                          className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-[11px] font-bold disabled:opacity-50"
                        >
                          {savingCategoryId === cat._id ? '...' : 'Save'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Merchant Commission Overrides */}
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Store className="w-4 h-4 text-sky-500" />
                  Merchant Commission Overrides
                </h3>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Highest precedence override for individual stores. Leave blank to inherit Category / Platform rate.
                </p>
              </div>
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-96 overflow-y-auto">
                {dashboard.businesses.length === 0 ? (
                  <p className="p-6 text-xs text-neutral-400 text-center">No registered businesses found.</p>
                ) : (
                  dashboard.businesses.map(biz => (
                    <div key={biz._id} className="px-5 py-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold text-neutral-900 dark:text-white">{biz.name}</p>
                        <p className="text-[10px] text-neutral-400">
                          {biz.category || 'General'} · {biz.approvalStatus}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={merchantDrafts[biz._id] ?? ''}
                          onChange={e =>
                            setMerchantDrafts(prev => ({ ...prev, [biz._id]: e.target.value }))
                          }
                          placeholder="Inherit"
                          className="w-24 px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-right"
                        />
                        <button
                          onClick={() => handleSaveMerchantRate(biz._id)}
                          disabled={savingMerchantId === biz._id}
                          className="px-3 py-1.5 rounded-lg bg-neutral-900 dark:bg-neutral-100 text-white dark:text-neutral-900 text-[11px] font-bold disabled:opacity-50"
                        >
                          {savingMerchantId === biz._id ? '...' : 'Save'}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Commission Configuration History */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <History className="w-4 h-4 text-sky-500" />
                Commission Rule Change Audit History
              </h3>
            </div>
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 max-h-80 overflow-y-auto">
              {dashboard.config.history.length === 0 ? (
                <p className="p-6 text-xs text-neutral-400 text-center">No configuration changes recorded yet.</p>
              ) : (
                dashboard.config.history.map((h, i) => (
                  <div key={`${h.timestamp}-${i}`} className="px-5 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-neutral-900 dark:text-white">
                        [{h.scope.replace(/_/g, ' ').toUpperCase()}] {h.targetName || 'Platform'}
                      </p>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {h.reason || 'Updated rule'} · Changed by {h.changedByEmail || h.changedBy} ({h.changedByRole})
                      </p>
                    </div>
                    <div className="text-right text-[11px] font-mono">
                      <span className="text-neutral-400">
                        {h.previousConfig?.defaultCommissionRate ?? h.previousConfig?.commissionRate ?? 'Unconfigured'}%
                      </span>
                      <span className="mx-1.5">→</span>
                      <span className="font-bold text-sky-600 dark:text-sky-400">
                        {h.newConfig?.defaultCommissionRate ?? h.newConfig?.commissionRate ?? 'Unconfigured'}%
                      </span>
                      <span className="block text-[10px] text-neutral-400 font-sans">
                        {formatDateTime(h.timestamp)}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
