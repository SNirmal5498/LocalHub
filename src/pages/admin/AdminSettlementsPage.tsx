import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  History,
  Landmark,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Store,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  AdminMerchantBalanceRow,
  AdminSettlementsDashboardData,
  SettlementRecord,
  SettlementStatus,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

const STATUS_STYLE: Record<string, string> = {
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
};

const RECON_STYLE: Record<string, string> = {
  not_applicable: 'bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400',
  unreconciled: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  matched: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300',
  amount_mismatch: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  missing_provider_ref: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  duplicate_provider_ref: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  failed_at_provider: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
  reversed_at_provider: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
};

function statusLabel(s: SettlementStatus | string): string {
  if (s === 'completed') return 'Successful';
  return String(s).replace(/_/g, ' ');
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminSettlementsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';
  const [activeTab, setActiveTab] = useState<'batches' | 'merchants' | 'policy'>('batches');
  const [data, setData] = useState<AdminSettlementsDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Filters
  const [businessId, setBusinessId] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [reconFilter, setReconFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Detail modal
  const [selectedDetail, setSelectedDetail] = useState<{
    settlement: SettlementRecord;
    business: any;
    commissionRecords: any[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionNote, setActionNote] = useState('');
  const [reconcileRef, setReconcileRef] = useState('');
  const [reconcileAmount, setReconcileAmount] = useState('');

  // Account verification modal (masked fields only — never accepts or renders full secret bank info)
  const [verifyMerchant, setVerifyMerchant] = useState<AdminMerchantBalanceRow | null>(null);
  const [accountHolderInput, setAccountHolderInput] = useState('');
  const [maskedLast4Input, setMaskedLast4Input] = useState('');
  const [bankNameInput, setBankNameInput] = useState('');
  const [payoutMethodStatusInput, setPayoutMethodStatusInput] = useState<
    'not_configured' | 'pending_verification' | 'verified'
  >('not_configured');
  const [linkedAccountIdInput, setLinkedAccountIdInput] = useState('');
  const [linkedStatusInput, setLinkedStatusInput] = useState<
    'not_configured' | 'pending_verification' | 'verified' | 'rejected'
  >('not_configured');
  const [routeEligibleInput, setRouteEligibleInput] = useState(false);

  // Platform settlement policy form state
  const [minSettlementInput, setMinSettlementInput] = useState('');
  const [frequencyInput, setFrequencyInput] = useState('');
  const [holdDaysInput, setHoldDaysInput] = useState('');
  const [reqCompleted, setReqCompleted] = useState(false);
  const [reqMerchVerified, setReqMerchVerified] = useState(false);
  const [reqAccVerified, setReqAccVerified] = useState(false);
  const [providerMode, setProviderMode] = useState<'disabled' | 'mock' | 'razorpay_route'>('disabled');
  const [routeApproved, setRouteApproved] = useState(false);
  const [policyReason, setPolicyReason] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getAdminSettlements({
        businessId: businessId || undefined,
        status: statusFilter !== 'all' ? statusFilter : undefined,
        reconciliationStatus: reconFilter !== 'all' ? reconFilter : undefined,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        q: search.trim() || undefined,
        page,
        limit: 20,
        superAdmin: isSuperAdmin,
      });
      if (!res?.success || !res?.data) {
        setError(res?.message || 'Unable to load merchant settlement data.');
        return;
      }
      const d: AdminSettlementsDashboardData = res.data;
      setData(d);

      const pol = d.configOverview.policy;
      setMinSettlementInput(
        pol.minSettlementAmount === null || pol.minSettlementAmount === undefined
          ? ''
          : String(pol.minSettlementAmount)
      );
      setFrequencyInput(pol.settlementFrequency || '');
      setHoldDaysInput(
        pol.refundHoldDays === null || pol.refundHoldDays === undefined
          ? ''
          : String(pol.refundHoldDays)
      );
      setReqCompleted(Boolean(pol.requireOrderCompleted));
      setReqMerchVerified(Boolean(pol.requireMerchantVerified));
      setReqAccVerified(Boolean(pol.requireSettlementAccountVerified));
      setProviderMode(pol.settlementProviderMode || 'disabled');
      setRouteApproved(Boolean(pol.razorpayRouteApproved));
    } catch (err: any) {
      setError(err?.message || 'Failed to load settlements.');
    } finally {
      setLoading(false);
    }
  }, [businessId, endDate, isSuperAdmin, page, reconFilter, search, startDate, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openDetail = async (settlementId: string) => {
    setDetailLoading(true);
    try {
      const res = await api.getAdminSettlementDetail(settlementId, isSuperAdmin);
      if (res?.success && res?.data) {
        setSelectedDetail(res.data);
        setReconcileRef(
          res.data.settlement.providerPayoutId || res.data.settlement.payoutReference || ''
        );
        setReconcileAmount(String(res.data.settlement.netSettlementAmount || ''));
        setActionNote('');
      }
    } finally {
      setDetailLoading(false);
    }
  };

  const handleReview = async (
    settlementId: string,
    action: 'under_review' | 'approve' | 'reject' | 'on_hold' | 'eligible'
  ) => {
    setBanner(null);
    if ((action === 'reject' || action === 'on_hold') && actionNote.trim().length < 3) {
      setBanner({
        type: 'error',
        text: 'Please provide a reason (>= 3 chars) in the action note before rejecting or holding.',
      });
      return;
    }
    setActionBusy(true);
    try {
      const res = await api.reviewAdminSettlement(settlementId, {
        action,
        reason: actionNote.trim() || undefined,
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Review update failed.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || `Settlement updated (${action}).` });
      await loadData();
      if (selectedDetail?.settlement._id === settlementId) {
        await openDetail(settlementId);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleInitiatePayout = async (settlementId: string, simulatedOutcome?: string) => {
    setBanner(null);
    setActionBusy(true);
    try {
      const res = await api.initiateAdminSettlementPayout(settlementId, {
        idempotencyKey: `ui-payout-${settlementId}-${Date.now()}`,
        reason: actionNote.trim() || undefined,
        simulatedOutcome,
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Payout initiation failed.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || 'Payout initiated cleanly.' });
      await loadData();
      if (selectedDetail?.settlement._id === settlementId) {
        await openDetail(settlementId);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleSyncPayout = async (settlementId: string) => {
    setBanner(null);
    setActionBusy(true);
    try {
      const res = await api.syncAdminSettlement(settlementId, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Unable to sync payout.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || 'Settlement synchronized with provider.' });
      await loadData();
      if (selectedDetail?.settlement._id === settlementId) {
        await openDetail(settlementId);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleReconcile = async (settlementId: string) => {
    setBanner(null);
    setActionBusy(true);
    try {
      const res = await api.reconcileAdminSettlement(settlementId, {
        providerReference: reconcileRef.trim() || undefined,
        providerAmount: reconcileAmount !== '' ? Number(reconcileAmount) : undefined,
        note: actionNote.trim() || 'Admin reconciliation verification',
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Reconciliation failed.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || 'Reconciliation recorded.' });
      await loadData();
      await openDetail(settlementId);
    } finally {
      setActionBusy(false);
    }
  };

  const handleRetryFailed = async (settlementId: string) => {
    setBanner(null);
    setActionBusy(true);
    try {
      const res = await api.retryAdminSettlement(settlementId, {
        notes: actionNote.trim() || undefined,
        initialStatus: 'approved',
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Retry creation failed.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || 'Safe retry settlement created.' });
      await loadData();
      if (res.data?._id) {
        await openDetail(res.data._id);
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleMockSettle = async (
    settlementId: string,
    outcome: 'processed' | 'failed' | 'reversed' | 'amount_mismatch'
  ) => {
    setBanner(null);
    setActionBusy(true);
    try {
      const res = await api.mockSettleAdminSettlement(settlementId, {
        outcome,
        reason:
          outcome === 'failed'
            ? actionNote.trim() || 'Simulated bank transfer timeout'
            : actionNote.trim() || undefined,
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Mock simulation failed.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || `Simulated "${outcome}".` });
      await loadData();
      await openDetail(settlementId);
    } finally {
      setActionBusy(false);
    }
  };

  const handleCreateBatchForMerchant = async (row: AdminMerchantBalanceRow) => {
    setBanner(null);
    setActionBusy(true);
    try {
      const res = await api.createAdminSettlement({
        businessId: row.businessId,
        initialStatus: 'under_review',
        notes: 'Batch generated from Admin Settlement Payable Balances view',
        idempotencyKey: `admin-batch-${row.businessId}-${Date.now()}`,
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Could not create settlement batch.' });
        return;
      }
      setBanner({
        type: 'success',
        text: `Created settlement batch ${res.data?.settlementNumber || ''} for ${row.businessName}.`,
      });
      setActiveTab('batches');
      await loadData();
    } finally {
      setActionBusy(false);
    }
  };

  const openVerifyAccountModal = (row: AdminMerchantBalanceRow) => {
    const cfg = row.eligibility.accountSummary;
    setVerifyMerchant(row);
    setAccountHolderInput(cfg.accountHolderName || '');
    setMaskedLast4Input(cfg.maskedAccountNumber ? cfg.maskedAccountNumber.replace(/^X+/i, '') : '');
    setBankNameInput(cfg.bankName || '');
    setPayoutMethodStatusInput(cfg.payoutMethodStatus || 'not_configured');
    setLinkedAccountIdInput('');
    setLinkedStatusInput(cfg.linkedAccountStatus || 'not_configured');
    setRouteEligibleInput(cfg.routeEligible || false);
  };

  const handleSaveMerchantAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!verifyMerchant) return;
    setBanner(null);
    setActionBusy(true);
    try {
      const cleanLast4 = maskedLast4Input.replace(/\D/g, '').slice(-4);
      const summary = bankNameInput
        ? `${bankNameInput.trim()} (${cleanLast4 ? `XXXX${cleanLast4}` : 'Masked'})`
        : verifyMerchant.eligibility.accountSummary.payoutAccountSummary;

      const payload: Record<string, any> = {
        accountHolderName: accountHolderInput.trim(),
        bankName: bankNameInput.trim(),
        payoutMethodStatus: payoutMethodStatusInput,
        payoutAccountSummary: summary,
        linkedAccountStatus: linkedStatusInput,
        routeEligible: routeEligibleInput,
      };
      if (cleanLast4) payload.maskedAccountNumber = `XXXX${cleanLast4}`;
      if (linkedAccountIdInput.trim()) payload.linkedAccountId = linkedAccountIdInput.trim();

      const res = await api.updateAdminBusinessFinancialConfig(verifyMerchant.businessId, {
        settlementConfig: payload,
        reason: 'Settlement verification updated via Admin Settlements Console',
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Failed to save merchant payout setup.' });
        return;
      }
      setBanner({ type: 'success', text: `Updated settlement verification for ${verifyMerchant.businessName}.` });
      setVerifyMerchant(null);
      await loadData();
    } finally {
      setActionBusy(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);
    setSavingPolicy(true);
    try {
      const res = await api.updateAdminSettlementConfig({
        configured: true,
        minSettlementAmount: minSettlementInput.trim() === '' ? null : Number(minSettlementInput),
        settlementFrequency: frequencyInput.trim() === '' ? null : frequencyInput,
        refundHoldDays: holdDaysInput.trim() === '' ? null : Number(holdDaysInput),
        requireOrderCompleted: reqCompleted,
        requireMerchantVerified: reqMerchVerified,
        requireSettlementAccountVerified: reqAccVerified,
        settlementProviderMode: providerMode,
        razorpayRouteApproved: routeApproved,
        reason: policyReason.trim() || undefined,
      }, isSuperAdmin);
      if (!res?.success) {
        setBanner({ type: 'error', text: res?.message || 'Failed to update settlement policy.' });
        return;
      }
      setBanner({ type: 'success', text: res.message || 'Platform settlement policy saved.' });
      setPolicyReason('');
      await loadData();
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleExportCsv = async () => {
    const res = await api.downloadAdminSettlementsCsv({
      businessId: businessId || undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      q: search.trim() || undefined,
      superAdmin: isSuperAdmin,
    });
    if (!res.success) {
      setBanner({ type: 'error', text: res.message || 'Export failed.' });
    }
  };

  const summary = data?.summary;
  const providerStatus = data?.configOverview.providerStatus;
  const policy = data?.configOverview.policy;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Landmark className="w-6 h-6 text-emerald-500" />
            Merchant Settlements &amp; Payouts
          </h1>
          <p className="text-sm text-neutral-500 mt-0.5">
            Verify merchant payable balances from the commission ledger, approve batches, initiate payouts, and reconcile provider confirmations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-1">
            {[
              { id: 'batches', label: 'Settlement Batches', icon: History },
              { id: 'merchants', label: 'Payable Balances', icon: Wallet },
              { id: 'policy', label: 'Eligibility & Provider', icon: Settings2 },
            ].map(tab => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    activeTab === tab.id
                      ? 'bg-emerald-600 text-white shadow-xs'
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
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-bold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            onClick={loadData}
            disabled={loading}
            className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300"
            title="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-center gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Provider & Policy Honesty Banner */}
      {providerStatus && policy && (
        <div
          className={`p-4 rounded-2xl border text-xs flex flex-wrap items-start justify-between gap-3 ${
            !policy.configured || !providerStatus.configured
              ? 'bg-amber-50/80 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              : providerStatus.isMockAdapter
                ? 'bg-sky-50/80 dark:bg-sky-900/20 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
                : 'bg-emerald-50/70 dark:bg-emerald-900/15 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {providerStatus.configured ? (
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="font-bold">
                Payout Mode: {providerStatus.mode.replace(/_/g, ' ').toUpperCase()} ·{' '}
                {policy.configured
                  ? `Frequency: ${policy.settlementFrequency || 'Unset'} · Min: ${policy.minSettlementAmount !== null ? formatCurrency(policy.minSettlementAmount) : 'None'}`
                  : 'Eligibility Policy Configuration Pending'}
              </p>
              <p className="text-[11px] opacity-90 mt-0.5">{providerStatus.message}</p>
            </div>
          </div>
          <button
            onClick={() => setActiveTab('policy')}
            className="px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 font-bold text-xs"
          >
            Configure Policy &amp; Provider
          </button>
        </div>
      )}

      {/* 6 KPI Summary Cards */}
      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <p className="text-[11px] font-semibold text-neutral-500">Unsettled Payable</p>
            <p className="text-xl font-black text-amber-600 dark:text-amber-400 mt-1">
              {formatCurrency(summary.totalMerchantPayableBalance)}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">Available ledger net across stores</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <p className="text-[11px] font-semibold text-neutral-500">Pending / Review</p>
            <p className="text-xl font-black text-neutral-900 dark:text-white mt-1">
              {formatCurrency(summary.pendingOrReviewAmount)}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">Awaiting review / hold release</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <p className="text-[11px] font-semibold text-neutral-500">Approved (Not Transferred)</p>
            <p className="text-xl font-black text-blue-600 dark:text-blue-400 mt-1">
              {formatCurrency(summary.approvedReadyAmount)}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">Ready for payout initiation</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <p className="text-[11px] font-semibold text-neutral-500">Processing Payouts</p>
            <p className="text-xl font-black text-indigo-600 dark:text-indigo-400 mt-1">
              {formatCurrency(summary.processingAmount)}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">Awaiting provider confirmation</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <p className="text-[11px] font-semibold text-neutral-500">Successful Settled</p>
            <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-1">
              {formatCurrency(summary.successfulSettledAmount)}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">Verified payouts only</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
            <p className="text-[11px] font-semibold text-neutral-500">Failed / Discrepancies</p>
            <p className="text-xl font-black text-rose-600 dark:text-rose-400 mt-1">
              {formatCurrency(summary.failedAmount)}
            </p>
            <p className="text-[10px] text-neutral-400 mt-0.5">
              {summary.mismatchOrAlertCount} reconciliation alert(s)
            </p>
          </div>
        </div>
      )}

      {/* TAB 1: Settlement Batches */}
      {activeTab === 'batches' && data && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Merchant</label>
              <select
                value={businessId}
                onChange={e => {
                  setBusinessId(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="">All Merchants</option>
                {data.merchantBalances.map(m => (
                  <option key={m.businessId} value={m.businessId}>
                    {m.businessName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Status</label>
              <select
                value={statusFilter}
                onChange={e => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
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
            <div>
              <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Reconciliation</label>
              <select
                value={reconFilter}
                onChange={e => {
                  setReconFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="all">All</option>
                <option value="unreconciled">Unreconciled</option>
                <option value="matched">Matched</option>
                <option value="amount_mismatch">Amount Mismatch</option>
                <option value="missing_provider_ref">Missing Ref</option>
                <option value="duplicate_provider_ref">Duplicate Ref</option>
                <option value="failed_at_provider">Provider Failed</option>
              </select>
            </div>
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
              <label className="block text-[11px] font-semibold text-neutral-500 mb-1">Search</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="STL #, Store, Ref..."
                  className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>
            </div>
          </div>

          {/* Settlements Table */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-semibold">Settlement Ref</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Merchant / Orders</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Gross / Deductions</th>
                    <th className="py-2.5 px-3 text-right font-semibold">Payable (INR)</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Provider Ref / Mode</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Reconciliation</th>
                    <th className="py-2.5 px-3 text-left font-semibold">Status</th>
                    <th className="py-2.5 px-4 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {data.items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-neutral-400">
                        No settlement records match the current filters.
                      </td>
                    </tr>
                  ) : (
                    data.items.map(s => (
                      <tr key={s._id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <span className="font-mono font-bold block text-neutral-900 dark:text-white">
                            {s.settlementNumber}
                          </span>
                          <span className="text-[10px] text-neutral-400 block">
                            Created {formatDateTime(s.initiatedAt)}
                          </span>
                          {(s.periodStart || s.periodEnd) && (
                            <span className="text-[10px] text-sky-600 dark:text-sky-400 block">
                              Period: {s.periodStart ? new Date(s.periodStart).toLocaleDateString('en-IN') : '—'} –{' '}
                              {s.periodEnd ? new Date(s.periodEnd).toLocaleDateString('en-IN') : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-bold block">{s.businessName}</span>
                          <span className="text-[10px] text-neutral-400">{s.orderIds.length} order(s)</span>
                        </td>
                        <td className="py-3 px-3 text-right">
                          <span className="block">{formatCurrency(s.grossEligibleSales)}</span>
                          <span className="text-[10px] text-amber-600 block">
                            −{formatCurrency(s.platformCommission + s.refundsAndReversals + s.otherDeductions)}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-black text-emerald-600 dark:text-emerald-400">
                          {formatCurrency(s.netSettlementAmount)}
                        </td>
                        <td className="py-3 px-3">
                          <span className="font-mono text-[11px] block">
                            {s.providerPayoutId || s.payoutReference || '—'}
                          </span>
                          <span className="text-[10px] text-neutral-400 uppercase">
                            {(s.providerMode || 'internal_ledger').replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              RECON_STYLE[s.reconciliation?.status || 'not_applicable'] ||
                              RECON_STYLE.not_applicable
                            }`}
                          >
                            {(s.reconciliation?.status || 'not_applicable').replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              STATUS_STYLE[s.status] || STATUS_STYLE.pending
                            }`}
                          >
                            {statusLabel(s.status)}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right space-x-1.5">
                          <button
                            onClick={() => openDetail(s._id)}
                            disabled={detailLoading}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 font-semibold text-[11px]"
                          >
                            Inspect <ExternalLink className="w-3 h-3" />
                          </button>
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

      {/* TAB 2: Merchant Payable Balances & Eligibility */}
      {activeTab === 'merchants' && data && (
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden">
          <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Store className="w-4 h-4 text-emerald-500" />
              Authoritative Merchant Payable Balances (From Commission Ledger)
            </h2>
            <span className="text-xs text-neutral-500">{data.merchantBalances.length} merchant(s)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                <tr>
                  <th className="py-2.5 px-4 text-left font-semibold">Merchant / Status</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Gross</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Comm. / Refunds</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Settled Paid</th>
                  <th className="py-2.5 px-3 text-right font-semibold">Payable Balance</th>
                  <th className="py-2.5 px-3 text-left font-semibold">Payout Account &amp; Eligibility</th>
                  <th className="py-2.5 px-4 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {data.merchantBalances.map(m => (
                  <tr key={m.businessId} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-800/30">
                    <td className="py-3 px-4">
                      <span className="font-bold block">{m.businessName}</span>
                      <span className="text-[10px] text-neutral-400">
                        Store: {m.businessStatus} · {m.unsettledOrdersCount} unsettled order(s)
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right font-semibold">
                      {formatCurrency(m.grossTransactionAmount)}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <span className="text-amber-600 block">−{formatCurrency(m.platformCommission)} comm</span>
                      <span className="text-rose-600 block">−{formatCurrency(m.refundDeductions)} ref</span>
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-emerald-600">
                      {formatCurrency(m.previouslySettledAmount)}
                    </td>
                    <td className="py-3 px-3 text-right font-black text-amber-600 dark:text-amber-400">
                      {formatCurrency(m.currentPayableBalance)}
                      <span className="block text-[10px] font-normal text-neutral-400">
                        Eligible now: {formatCurrency(m.eligibility.eligibleAmount)}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="block font-semibold">
                        Account: {m.eligibility.accountSummary.payoutMethodStatus.replace(/_/g, ' ')}
                        {m.eligibility.accountSummary.maskedAccountNumber
                          ? ` (${m.eligibility.accountSummary.maskedAccountNumber})`
                          : ''}
                      </span>
                      {m.eligibility.accountSummary.hasLinkedAccount && (
                        <span className="block text-[10px] text-sky-600">
                          Route: {m.eligibility.accountSummary.linkedAccountMasked} ({m.eligibility.accountSummary.linkedAccountStatus})
                        </span>
                      )}
                      {!m.eligibility.isEligibleNow && m.eligibility.blockingReasons[0] && (
                        <span className="block text-[10px] text-rose-500 mt-0.5">
                          {m.eligibility.blockingReasons[0]}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        onClick={() => openVerifyAccountModal(m)}
                        className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold hover:bg-neutral-100"
                      >
                        Verify Account
                      </button>
                      <button
                        onClick={() =>
                          setPendingConfirmation({
                            title: `Create Settlement Batch for ${m.businessName}`,
                            message: `Lock ${m.eligibility.eligibleOrdersCount} eligible order(s) totalling ${formatCurrency(
                              m.eligibility.eligibleAmount
                            )} into an Under Review settlement batch? Orders cannot be included in another active settlement simultaneously.`,
                            onConfirm: () => handleCreateBatchForMerchant(m),
                          })
                        }
                        disabled={actionBusy || m.eligibility.eligibleOrdersCount === 0}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold disabled:opacity-40"
                      >
                        Create Batch
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Settlement Policy & Provider Config */}
      {activeTab === 'policy' && (
        <form
          onSubmit={handleSavePolicy}
          className="p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-5"
        >
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-emerald-500" />
              Configurable Settlement Eligibility &amp; Payout Provider Rules
            </h2>
            <p className="text-xs text-neutral-500 mt-0.5">
              Rules apply transparently without inventing thresholds or payout dates. Live electronic payouts activate only with approved provider credentials.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5">Minimum Settlement Threshold (INR)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={minSettlementInput}
                onChange={e => setMinSettlementInput(e.target.value)}
                placeholder="Blank = no minimum"
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Settlement Frequency</label>
              <select
                value={frequencyInput}
                onChange={e => setFrequencyInput(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="">Unconfigured</option>
                <option value="manual">Manual Admin Initiation</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Biweekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Refund / Dispute Hold Window (Days)</label>
              <input
                type="number"
                min="0"
                max="365"
                value={holdDaysInput}
                onChange={e => setHoldDaysInput(e.target.value)}
                placeholder="Blank = 0 days"
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Payout Provider Mode</label>
              <select
                value={providerMode}
                onChange={e => setProviderMode(e.target.value as any)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="disabled">Disabled (Internal Ledger Tracking Only)</option>
                <option value="mock">Sandbox Mock Payout Adapter (Test Mode)</option>
                <option value="razorpay_route">Razorpay Route (Requires Approval &amp; Creds)</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1.5">Policy Update Audit Reason</label>
              <input
                type="text"
                value={policyReason}
                onChange={e => setPolicyReason(e.target.value)}
                placeholder="Reason for settlement policy update..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2">
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <input
                type="checkbox"
                checked={reqCompleted}
                onChange={e => setReqCompleted(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600"
              />
              <span>Require Orders to reach Completed status before settlement</span>
            </label>
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <input
                type="checkbox"
                checked={reqMerchVerified}
                onChange={e => setReqMerchVerified(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600"
              />
              <span>Require Store KYC / Active verification status</span>
            </label>
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <input
                type="checkbox"
                checked={reqAccVerified}
                onChange={e => setReqAccVerified(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600"
              />
              <span>Require Verified Merchant Settlement Account</span>
            </label>
            <label className="flex items-center gap-2.5 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <input
                type="checkbox"
                checked={routeApproved}
                onChange={e => setRouteApproved(e.target.checked)}
                className="w-4 h-4 rounded text-emerald-600"
              />
              <span>Razorpay Route Marketplace Account Approved on Gateway</span>
            </label>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingPolicy}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              Save Settlement Policy
            </button>
          </div>
        </form>
      )}

      {/* Settlement Detail & Operations Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-black">{selectedDetail.settlement.settlementNumber}</h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      STATUS_STYLE[selectedDetail.settlement.status] || STATUS_STYLE.pending
                    }`}
                  >
                    {statusLabel(selectedDetail.settlement.status)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                      RECON_STYLE[selectedDetail.settlement.reconciliation?.status || 'not_applicable']
                    }`}
                  >
                    Recon: {(selectedDetail.settlement.reconciliation?.status || 'n/a').replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-1">
                  {selectedDetail.settlement.businessName} · Currency: INR · Mode:{' '}
                  {(selectedDetail.settlement.providerMode || 'internal_ledger').replace(/_/g, ' ')} · Created{' '}
                  {formatDateTime(selectedDetail.settlement.initiatedAt)}
                </p>
              </div>
              <button
                onClick={() => setSelectedDetail(null)}
                className="p-2 rounded-xl hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Financial Totals */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-400 block text-[11px]">Gross Eligible</span>
                <span className="font-bold">{formatCurrency(selectedDetail.settlement.grossEligibleSales)}</span>
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-400 block text-[11px]">Refunds</span>
                <span className="font-bold text-rose-600">
                  −{formatCurrency(selectedDetail.settlement.refundsAndReversals)}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-400 block text-[11px]">Platform Commission</span>
                <span className="font-bold text-amber-600">
                  −{formatCurrency(selectedDetail.settlement.platformCommission)}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60">
                <span className="text-neutral-400 block text-[11px]">Other Deductions</span>
                <span className="font-bold">
                  −{formatCurrency(selectedDetail.settlement.otherDeductions)}
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                <span className="text-emerald-700 dark:text-emerald-300 block text-[11px] font-bold">
                  Final Payable
                </span>
                <span className="font-black text-emerald-700 dark:text-emerald-300">
                  {formatCurrency(selectedDetail.settlement.netSettlementAmount)}
                </span>
              </div>
            </div>

            {/* Masked Merchant Payout Account Info (Zero full banking numbers) */}
            {selectedDetail.business?.settlementConfig && (
              <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 text-xs flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-bold block">Masked Payout Account Verification</span>
                  <span className="text-neutral-500">
                    Status: {selectedDetail.business.settlementConfig.payoutMethodStatus} ·{' '}
                    {selectedDetail.business.settlementConfig.bankName || 'Bank not set'}{' '}
                    {selectedDetail.business.settlementConfig.maskedAccountNumber || ''}
                    {selectedDetail.business.settlementConfig.hasLinkedAccount
                      ? ` · Linked Account ${selectedDetail.business.settlementConfig.linkedAccountMasked}`
                      : ''}
                  </span>
                </div>
                <span className="font-mono text-[11px]">
                  Provider Ref: {selectedDetail.settlement.providerPayoutId || selectedDetail.settlement.payoutReference || 'None'}
                </span>
              </div>
            )}

            {/* Admin Review, Payout & Reconciliation Action Panel */}
            <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  value={actionNote}
                  onChange={e => setActionNote(e.target.value)}
                  placeholder="Audit / review / rejection reason..."
                  className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
                <input
                  type="text"
                  value={reconcileRef}
                  onChange={e => setReconcileRef(e.target.value)}
                  placeholder="Provider ref for reconciliation..."
                  className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
                <input
                  type="number"
                  step="0.01"
                  value={reconcileAmount}
                  onChange={e => setReconcileAmount(e.target.value)}
                  placeholder="Provider reported amount (INR)"
                  className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {['pending', 'eligible', 'on_hold'].includes(selectedDetail.settlement.status) && (
                  <button
                    onClick={() => handleReview(selectedDetail.settlement._id, 'under_review')}
                    disabled={actionBusy}
                    className="px-3 py-1.5 rounded-xl bg-cyan-600 text-white font-bold"
                  >
                    Mark Under Review
                  </button>
                )}
                {['pending', 'under_review', 'eligible', 'on_hold'].includes(
                  selectedDetail.settlement.status
                ) && (
                  <button
                    onClick={() =>
                      setPendingConfirmation({
                        title: `Approve Settlement ${selectedDetail.settlement.settlementNumber}`,
                        message: `Approve payout batch of ${formatCurrency(
                          selectedDetail.settlement.netSettlementAmount
                        )} for ${selectedDetail.settlement.businessName}?`,
                        onConfirm: () => handleReview(selectedDetail.settlement._id, 'approve'),
                      })
                    }
                    disabled={actionBusy}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold"
                  >
                    Approve Batch
                  </button>
                )}
                {['pending', 'under_review', 'eligible', 'approved', 'processing'].includes(
                  selectedDetail.settlement.status
                ) && (
                  <button
                    onClick={() =>
                      setPendingConfirmation({
                        title: `Place Settlement ${selectedDetail.settlement.settlementNumber} On Hold`,
                        message: 'Holding blocks payout initiation until the issue is cleared.',
                        onConfirm: () => handleReview(selectedDetail.settlement._id, 'on_hold'),
                      })
                    }
                    disabled={actionBusy}
                    className="px-3 py-1.5 rounded-xl bg-orange-500 text-white font-bold"
                  >
                    Place On Hold
                  </button>
                )}
                {['pending', 'under_review', 'eligible', 'approved', 'on_hold'].includes(
                  selectedDetail.settlement.status
                ) && (
                  <button
                    onClick={() =>
                      setPendingConfirmation({
                        title: `Reject Settlement ${selectedDetail.settlement.settlementNumber}`,
                        message: 'Rejecting releases eligible orders back to the unsettled pool and records an AuditLog.',
                        onConfirm: () => handleReview(selectedDetail.settlement._id, 'reject'),
                      })
                    }
                    disabled={actionBusy}
                    className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold"
                  >
                    Reject
                  </button>
                )}
                {['approved', 'eligible'].includes(selectedDetail.settlement.status) && (
                  <button
                    onClick={() =>
                      setPendingConfirmation({
                        title: `Initiate Payout (${providerStatus?.mode})`,
                        message: `Initiate payout of ${formatCurrency(
                          selectedDetail.settlement.netSettlementAmount
                        )} for ${selectedDetail.settlement.settlementNumber} via ${providerStatus?.mode}?`,
                        onConfirm: () => handleInitiatePayout(selectedDetail.settlement._id),
                      })
                    }
                    disabled={actionBusy || !providerStatus?.configured}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" /> Initiate Payout ({providerStatus?.mode})
                  </button>
                )}
                {selectedDetail.settlement.status === 'processing' && (
                  <>
                    <button
                      onClick={() => handleSyncPayout(selectedDetail.settlement._id)}
                      disabled={actionBusy}
                      className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white font-bold"
                    >
                      Sync Provider Status
                    </button>
                    {providerStatus?.isMockAdapter && (
                      <>
                        <button
                          onClick={() =>
                            setPendingConfirmation({
                              title: 'Simulate Sandbox Payout Success',
                              message: 'Records simulated sandbox completion outcome (does not transfer real bank funds).',
                              onConfirm: () => handleMockSettle(selectedDetail.settlement._id, 'processed'),
                            })
                          }
                          disabled={actionBusy}
                          className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold"
                        >
                          Simulate Success (Sandbox)
                        </button>
                        <button
                          onClick={() =>
                            setPendingConfirmation({
                              title: 'Simulate Sandbox Payout Failure',
                              message: 'Simulates a failed payout and safely releases included orders back to payable pool.',
                              onConfirm: () => handleMockSettle(selectedDetail.settlement._id, 'failed'),
                            })
                          }
                          disabled={actionBusy}
                          className="px-3 py-1.5 rounded-xl bg-rose-600 text-white font-bold"
                        >
                          Simulate Failure
                        </button>
                      </>
                    )}
                  </>
                )}
                {selectedDetail.settlement.status === 'failed' && (
                  <button
                    onClick={() =>
                      setPendingConfirmation({
                        title: `Retry Failed Settlement ${selectedDetail.settlement.settlementNumber}`,
                        message: 'Creates a fresh idempotent retry settlement batch re-checking current refunds and eligibility.',
                        onConfirm: () => handleRetryFailed(selectedDetail.settlement._id),
                      })
                    }
                    disabled={actionBusy}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-sky-600 text-white font-bold"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Safe Retry Failed Settlement
                  </button>
                )}
                <button
                  onClick={() => handleReconcile(selectedDetail.settlement._id)}
                  disabled={actionBusy}
                  className="px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 font-bold"
                >
                  Run Reconciliation Check
                </button>
              </div>
            </div>

            {/* Included Orders */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-2">
                Included Orders ({selectedDetail.settlement.orderReferences.length})
              </h4>
              <div className="border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500">
                    <tr>
                      <th className="py-2 px-3 text-left">Order #</th>
                      <th className="py-2 px-3 text-right">Gross</th>
                      <th className="py-2 px-3 text-right">Refund</th>
                      <th className="py-2 px-3 text-right">Commission</th>
                      <th className="py-2 px-3 text-right">Net Merchant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                    {selectedDetail.settlement.orderReferences.map(o => (
                      <tr key={o.orderId}>
                        <td className="py-2 px-3 font-bold">{o.orderNumber}</td>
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

            {/* Status & Reconciliation Audit Trail */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <h4 className="font-bold uppercase tracking-wider text-neutral-500 mb-2">Status Timeline</h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {selectedDetail.settlement.statusHistory.map((h, i) => (
                    <div key={i} className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60">
                      <span className="font-bold uppercase block">{statusLabel(h.newStatus)}</span>
                      <span className="text-neutral-500 block">{h.reason}</span>
                      <span className="text-[10px] text-neutral-400">
                        {formatDateTime(h.timestamp)} {h.reference ? `· Ref ${h.reference}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div>
                <h4 className="font-bold uppercase tracking-wider text-neutral-500 mb-2">
                  Reconciliation History
                </h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {(!selectedDetail.settlement.reconciliation?.history ||
                    selectedDetail.settlement.reconciliation.history.length === 0) ? (
                    <p className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 text-neutral-400">
                      No reconciliation checks recorded yet.
                    </p>
                  ) : (
                    selectedDetail.settlement.reconciliation.history.map((r, i) => (
                      <div key={i} className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60">
                        <span className="font-bold uppercase block">{r.outcome.replace(/_/g, ' ')}</span>
                        <span className="text-neutral-500 block">{r.note}</span>
                        <span className="text-[10px] text-neutral-400">{formatDateTime(r.timestamp)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Masked Settlement Account Verification Modal */}
      {verifyMerchant && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveMerchantAccount}
            className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-3xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black">Verify Payout Account — {verifyMerchant.businessName}</h3>
              <button
                type="button"
                onClick={() => setVerifyMerchant(null)}
                className="p-1.5 rounded-lg hover:bg-neutral-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[11px] text-neutral-500">
              Only masked last-4 account digits and linked-account status are displayed. Raw bank details are never returned to client screens.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Account Holder Display Name</label>
                <input
                  type="text"
                  value={accountHolderInput}
                  onChange={e => setAccountHolderInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Bank / UPI Label</label>
                  <input
                    type="text"
                    value={bankNameInput}
                    onChange={e => setBankNameInput(e.target.value)}
                    placeholder="e.g., HDFC Bank"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Last 4 Account Digits</label>
                  <input
                    type="text"
                    maxLength={4}
                    value={maskedLast4Input}
                    onChange={e => setMaskedLast4Input(e.target.value)}
                    placeholder="1234"
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Payout Account KYC Status</label>
                  <select
                    value={payoutMethodStatusInput}
                    onChange={e => setPayoutMethodStatusInput(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                  >
                    <option value="not_configured">Not Configured</option>
                    <option value="pending_verification">Pending Verification</option>
                    <option value="verified">Verified</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Route Linked Account Status</label>
                  <select
                    value={linkedStatusInput}
                    onChange={e => setLinkedStatusInput(e.target.value as any)}
                    className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                  >
                    <option value="not_configured">Not Configured</option>
                    <option value="pending_verification">Pending Verification</option>
                    <option value="verified">Verified</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Set Server Razorpay Linked Account ID (Optional)</label>
                <input
                  type="text"
                  value={linkedAccountIdInput}
                  onChange={e => setLinkedAccountIdInput(e.target.value)}
                  placeholder="acc_... (leave blank to preserve)"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={routeEligibleInput}
                  onChange={e => setRouteEligibleInput(e.target.checked)}
                  className="w-4 h-4 rounded text-emerald-600"
                />
                <span className="font-semibold">Eligible for Razorpay Route Transfers</span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVerifyMerchant(null)}
                className="px-4 py-2 rounded-xl border border-neutral-200 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={actionBusy}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                Save Account Verification
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Sensitive Action Confirmation Dialog */}
      {pendingConfirmation && (
        <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-neutral-900 dark:text-white">
                  {pendingConfirmation.title}
                </h4>
                <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1">
                  {pendingConfirmation.message}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingConfirmation(null)}
                disabled={actionBusy}
                className="px-3.5 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  const fn = pendingConfirmation.onConfirm;
                  setPendingConfirmation(null);
                  await fn();
                }}
                className="px-4 py-1.5 rounded-xl bg-neutral-900 dark:bg-emerald-600 text-white text-xs font-bold"
              >
                Confirm &amp; Execute
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
