import React, { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.js';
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
  Landmark,
  Percent,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Wallet,
  Webhook,
  XCircle,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  SuperAdminCodReconciliationResponse,
  SuperAdminPaymentListResponse,
  SuperAdminWebhookListResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  SuperAdminPaymentDetailModal,
  formatPaymentMethodName,
  formatPaymentStatusLabel,
  getPaymentStatusBadgeStyle,
} from '../../components/admin/SuperAdminPaymentDetailModal.js';

function formatShortDate(value?: string | null): string {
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

const SuperAdminPaymentsContent: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'transactions' | 'cod' | 'webhooks'>('transactions');

  // Transactions state
  const [txData, setTxData] = useState<SuperAdminPaymentListResponse | null>(null);
  const [txLoading, setTxLoading] = useState(true);
  const [txError, setTxError] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [filters, setFilters] = useState({
    q: '',
    paymentStatus: 'all',
    paymentMethod: 'all',
    businessId: 'all',
    range: 'all',
    startDate: '',
    endDate: '',
    sort: 'newest',
    page: 1,
    limit: 20,
  });

  // COD & Pay-at-Store state
  const [codData, setCodData] = useState<SuperAdminCodReconciliationResponse | null>(null);
  const [codLoading, setCodLoading] = useState(false);
  const [codError, setCodError] = useState('');
  const [codFilters, setCodFilters] = useState({
    q: '',
    paymentMethod: 'all',
    collectionStatus: 'all',
    page: 1,
  });

  // Webhooks state
  const [whData, setWhData] = useState<SuperAdminWebhookListResponse | null>(null);
  const [whLoading, setWhLoading] = useState(false);
  const [whError, setWhError] = useState('');
  const [whFilters, setWhFilters] = useState({
    q: '',
    processingStatus: 'all',
    signatureVerified: 'all',
    page: 1,
  });

  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  // Debounce search query
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((p) => {
        if (p.q === searchDraft.trim()) return p;
        return { ...p, q: searchDraft.trim(), page: 1 };
      });
    }, 280);
    return () => clearTimeout(t);
  }, [searchDraft]);

  const loadTransactions = useCallback(async () => {
    setTxLoading(true);
    setTxError('');
    try {
      const effectiveRange =
        filters.range === 'custom' || filters.startDate || filters.endDate ? 'custom' : filters.range;
      const res = await api.getSuperAdminPayments({
        q: filters.q || undefined,
        paymentStatus: filters.paymentStatus,
        paymentMethod: filters.paymentMethod,
        businessId: filters.businessId,
        range: effectiveRange,
        startDate: effectiveRange === 'custom' ? filters.startDate || undefined : undefined,
        endDate: effectiveRange === 'custom' ? filters.endDate || undefined : undefined,
        sort: filters.sort,
        page: filters.page,
        limit: filters.limit,
      });
      if (res?.success && res.data) {
        setTxData(res.data as SuperAdminPaymentListResponse);
      } else {
        setTxError(res?.message || 'Failed to load payment transactions.');
      }
    } catch (err: any) {
      setTxError(err?.message || 'Unable to load payment transactions.');
    } finally {
      setTxLoading(false);
    }
  }, [filters]);

  const loadCodReconciliation = useCallback(async () => {
    setCodLoading(true);
    setCodError('');
    try {
      const res = await api.getSuperAdminCodReconciliation({
        q: codFilters.q || undefined,
        paymentMethod: codFilters.paymentMethod,
        collectionStatus: codFilters.collectionStatus,
        page: codFilters.page,
        limit: 20,
      });
      if (res?.success && res.data) {
        setCodData(res.data as SuperAdminCodReconciliationResponse);
      } else {
        setCodError(res?.message || 'Failed to load COD & pay-at-store records.');
      }
    } catch (err: any) {
      setCodError(err?.message || 'Unable to load COD & pay-at-store reconciliation.');
    } finally {
      setCodLoading(false);
    }
  }, [codFilters]);

  const loadWebhookEvents = useCallback(async () => {
    setWhLoading(true);
    setWhError('');
    try {
      const res = await api.getSuperAdminWebhookEvents({
        q: whFilters.q || undefined,
        processingStatus: whFilters.processingStatus,
        signatureVerified: whFilters.signatureVerified,
        page: whFilters.page,
        limit: 20,
      });
      if (res?.success && res.data) {
        setWhData(res.data as SuperAdminWebhookListResponse);
      } else {
        setWhError(res?.message || 'Failed to load webhook verification events.');
      }
    } catch (err: any) {
      setWhError(err?.message || 'Unable to load webhook verification events.');
    } finally {
      setWhLoading(false);
    }
  }, [whFilters]);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions]);

  useEffect(() => {
    if (activeTab === 'cod') void loadCodReconciliation();
  }, [activeTab, loadCodReconciliation]);

  useEffect(() => {
    if (activeTab === 'webhooks') void loadWebhookEvents();
  }, [activeTab, loadWebhookEvents]);

  const summary = txData?.summary;
  const txList = txData?.transactions || [];
  const txPagination = txData?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 };

  const hasTxFilters =
    filters.q !== '' ||
    filters.paymentStatus !== 'all' ||
    filters.paymentMethod !== 'all' ||
    filters.businessId !== 'all' ||
    filters.range !== 'all' ||
    filters.startDate !== '' ||
    filters.endDate !== '' ||
    filters.sort !== 'newest';

  const handleRefreshActive = () => {
    void loadTransactions();
    if (activeTab === 'cod') void loadCodReconciliation();
    if (activeTab === 'webhooks') void loadWebhookEvents();
  };

  return (
    <div className="space-y-6">
      {/* Header & Cross-Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <CreditCard className="w-6 h-6 text-sky-600" />
            SuperAdmin Payments &amp; Financial Ledger
          </h1>
          <p className="text-sm text-neutral-500 mt-1">
            Audit verified online gateway transactions, COD/pay-at-store collections, refunds, commission
            accounting, and settlement balances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/commissions"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
          >
            <Percent className="w-3.5 h-3.5 text-sky-600" />
            Commissions
          </Link>
          <Link
            to="/admin/settlements"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
          >
            <Landmark className="w-3.5 h-3.5 text-emerald-600" />
            Settlements
          </Link>
          <Link
            to="/admin/refunds"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
          >
            <RotateCcw className="w-3.5 h-3.5 text-rose-600" />
            Refunds
          </Link>
          <button
            type="button"
            onClick={handleRefreshActive}
            disabled={txLoading || codLoading || whLoading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-sky-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${txLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Honest Gateway & Payout Mode Status Banner */}
      {summary?.providerStatus && (
        <div className="p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold text-neutral-900 dark:text-white">
                Gateway: {summary.providerStatus.paymentGateway.providerLabel} (
                {summary.providerStatus.paymentGateway.mode.toUpperCase()}) · Payouts:{' '}
                {summary.providerStatus.payoutProvider.mode.replace(/_/g, ' ').toUpperCase()}
              </p>
              <p className="text-neutral-500">
                {summary.providerStatus.payoutProvider.message}
              </p>
            </div>
          </div>
          {summary.counts.discrepancyCount > 0 && (
            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 font-semibold">
              {summary.counts.discrepancyCount} payment discrepancy alert(s)
            </span>
          )}
        </div>
      )}

      {/* 8 Financial KPI Cards (Strict separation of collected, unpaid, refunded, commission, payable, settled) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Collected Payments (Verified)</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1.5">
            {formatCurrency(summary?.totalCollectedPayments || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            {summary?.counts.collectedTransactions || 0} confirmed transaction(s) · Net after refunds{' '}
            {formatCurrency(summary?.netCollectedRevenue || 0)}
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Pending Payments (Unpaid)</span>
            <Clock className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1.5">
            {formatCurrency(summary?.pendingPayments || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            {summary?.counts.pendingPayments || 0} awaiting verification/collection (not revenue)
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Failed Payments</span>
            <XCircle className="w-4 h-4 text-rose-600" />
          </div>
          <p className="text-2xl font-black text-rose-600 dark:text-rose-400 mt-1.5">
            {formatCurrency(summary?.failedPayments || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            {summary?.counts.failedPayments || 0} failed gateway/collection attempt(s)
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Refunded Amount</span>
            <RotateCcw className="w-4 h-4 text-violet-600" />
          </div>
          <p className="text-2xl font-black text-violet-600 dark:text-violet-400 mt-1.5">
            {formatCurrency(summary?.refundedAmount || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            Across {summary?.counts.refundedOrders || 0} verified refunded/partial-refund order(s)
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Total Platform Commission</span>
            <Percent className="w-4 h-4 text-sky-600" />
          </div>
          <p className="text-2xl font-black text-sky-600 dark:text-sky-400 mt-1.5">
            {formatCurrency(summary?.totalPlatformCommission || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            Net earned after refund commission adjustments
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Merchant Payable Balance</span>
            <Wallet className="w-4 h-4 text-orange-600" />
          </div>
          <p className="text-2xl font-black text-orange-600 dark:text-orange-400 mt-1.5">
            {formatCurrency(summary?.merchantPayableBalance || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            Unsettled balance owed from {formatCurrency(summary?.totalMerchantEarnings || 0)} net earnings
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Settlements Completed</span>
            <Landmark className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1.5">
            {formatCurrency(summary?.totalSettlementsCompleted || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            {summary?.counts.completedSettlements || 0} completed settlement batch(es)
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-neutral-500">
            <span>Settlements Awaiting Processing</span>
            <Clock className="w-4 h-4 text-indigo-600" />
          </div>
          <p className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1.5">
            {formatCurrency(summary?.settlementsAwaitingProcessing || 0)}
          </p>
          <p className="text-[11px] text-neutral-400 mt-1">
            {summary?.counts.awaitingSettlements || 0} batch(es) in review/approved/processing
          </p>
        </div>
      </div>

      {/* Workspace Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-1 gap-1">
        {[
          { id: 'transactions', label: 'Payment Transactions', icon: CreditCard },
          { id: 'cod', label: 'COD & Pay-at-Store Reconciliation', icon: Banknote },
          { id: 'webhooks', label: 'Webhook & Verification Logs', icon: Webhook },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as any)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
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

      {/* TAB 1: Payment Transactions */}
      {activeTab === 'transactions' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-4 relative">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  placeholder="Search Transaction ID, Order #, Customer, Merchant, Gateway Ref..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-neutral-900 dark:text-white"
                />
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Filter by payment status"
                  value={filters.paymentStatus}
                  onChange={(e) => setFilters((p) => ({ ...p, paymentStatus: e.target.value, page: 1 }))}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                >
                  <option value="all">All Payment Statuses</option>
                  <option value="paid">Paid / Successful</option>
                  <option value="partially_refunded">Partially Refunded</option>
                  <option value="refunded">Refunded</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Filter by payment method"
                  value={filters.paymentMethod}
                  onChange={(e) => setFilters((p) => ({ ...p, paymentMethod: e.target.value, page: 1 }))}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                >
                  <option value="all">All Methods</option>
                  <option value="online">Online Payment</option>
                  <option value="cod">Cash on Delivery</option>
                  <option value="pay_at_store">Pay at Store</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Filter by store"
                  value={filters.businessId}
                  onChange={(e) => setFilters((p) => ({ ...p, businessId: e.target.value, page: 1 }))}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                >
                  <option value="all">All Businesses</option>
                  {(txData?.filterOptions?.businesses || []).map((b) => (
                    <option key={b._id} value={b._id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <select
                  aria-label="Sort transactions"
                  value={filters.sort}
                  onChange={(e) => setFilters((p) => ({ ...p, sort: e.target.value, page: 1 }))}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                >
                  <option value="newest">Date: Newest First</option>
                  <option value="oldest">Date: Oldest First</option>
                  <option value="amount_desc">Amount: High to Low</option>
                  <option value="amount_asc">Amount: Low to High</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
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
                  className="px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                >
                  <option value="all">All Dates</option>
                  <option value="today">Today</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="custom">Custom Dates</option>
                </select>
                {filters.range === 'custom' && (
                  <>
                    <input
                      type="date"
                      value={filters.startDate}
                      onChange={(e) => setFilters((p) => ({ ...p, startDate: e.target.value, page: 1 }))}
                      className="px-2.5 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                    />
                    <input
                      type="date"
                      value={filters.endDate}
                      onChange={(e) => setFilters((p) => ({ ...p, endDate: e.target.value, page: 1 }))}
                      className="px-2.5 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
                    />
                  </>
                )}
              </div>
              {hasTxFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchDraft('');
                    setFilters({
                      q: '',
                      paymentStatus: 'all',
                      paymentMethod: 'all',
                      businessId: 'all',
                      range: 'all',
                      startDate: '',
                      endDate: '',
                      sort: 'newest',
                      page: 1,
                      limit: 20,
                    });
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-xl border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-50 dark:hover:bg-neutral-800"
                >
                  <FilterX className="w-3.5 h-3.5" />
                  Clear Filters
                </button>
              )}
            </div>
          </div>

          {txError && (
            <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between">
              <span>{txError}</span>
              <button
                type="button"
                onClick={() => void loadTransactions()}
                className="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold"
              >
                Retry
              </button>
            </div>
          )}

          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
            {txLoading && txList.length === 0 ? (
              <div className="p-6 space-y-3">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="h-12 rounded-xl bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
                ))}
              </div>
            ) : txList.length === 0 ? (
              <div className="py-14 text-center space-y-2">
                <CreditCard className="w-9 h-9 text-neutral-300 dark:text-neutral-700 mx-auto" />
                <p className="text-sm font-semibold text-neutral-900 dark:text-white">No payment transactions match</p>
                <p className="text-xs text-neutral-500">Adjust your search or payment filters.</p>
              </div>
            ) : (
              <>
                <div className="hidden lg:block overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-neutral-50 dark:bg-neutral-950/60 border-b border-neutral-200 dark:border-neutral-800 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                      <tr>
                        <th className="py-3 px-4">Transaction ID</th>
                        <th className="py-3 px-3">Order</th>
                        <th className="py-3 px-3">Customer</th>
                        <th className="py-3 px-3">Merchant &amp; Business</th>
                        <th className="py-3 px-3">Method</th>
                        <th className="py-3 px-3 text-right">Amount (₹)</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3">Gateway / Ref</th>
                        <th className="py-3 px-3">Txn Date</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                      {txList.map((tx) => (
                        <tr key={tx._id} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30">
                          <td className="py-3 px-4 font-mono font-bold text-neutral-900 dark:text-white max-w-[160px] truncate">
                            {tx.transactionId}
                          </td>
                          <td className="py-3 px-3">
                            <span className="font-semibold block">#{tx.orderNumber}</span>
                            <span className="text-[10px] text-neutral-400">{tx.orderStatus}</span>
                          </td>
                          <td className="py-3 px-3">
                            <span className="font-medium block text-neutral-900 dark:text-white">{tx.customerName}</span>
                            <span className="text-[10px] text-neutral-400">{tx.customerEmail || tx.customerPhone}</span>
                          </td>
                          <td className="py-3 px-3">
                            <span className="font-medium block text-neutral-900 dark:text-white">{tx.businessName}</span>
                            <span className="text-[10px] text-neutral-400">{tx.merchantName}</span>
                          </td>
                          <td className="py-3 px-3">{formatPaymentMethodName(tx.paymentMethod)}</td>
                          <td className="py-3 px-3 text-right font-bold text-neutral-900 dark:text-white whitespace-nowrap">
                            {formatCurrency(tx.amount)}
                            {tx.refundedAmount > 0 && (
                              <span className="block text-[10px] font-normal text-violet-600">
                                −{formatCurrency(tx.refundedAmount)} ref
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-block px-2 py-0.5 text-[11px] font-semibold rounded-full border ${getPaymentStatusBadgeStyle(
                                tx.paymentStatus
                              )}`}
                            >
                              {formatPaymentStatusLabel(tx.paymentStatus)}
                            </span>
                            {tx.reconciliationState !== 'none' && (
                              <span className="block text-[10px] font-semibold text-amber-600 mt-0.5">
                                Alert: {tx.reconciliationState.replace(/_/g, ' ')}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-[11px] text-neutral-500 max-w-[140px] truncate">
                            {tx.gatewayReference || '—'}
                          </td>
                          <td className="py-3 px-3 text-neutral-500 whitespace-nowrap">
                            {formatShortDate(tx.transactionDate)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedOrderId(tx.orderId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800"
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

                {/* Mobile Cards */}
                <div className="lg:hidden divide-y divide-neutral-200 dark:divide-neutral-800">
                  {txList.map((tx) => (
                    <div key={tx._id} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono font-bold text-neutral-900 dark:text-white">{tx.transactionId}</p>
                          <p className="text-neutral-500">Order #{tx.orderNumber} · {formatShortDate(tx.transactionDate)}</p>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${getPaymentStatusBadgeStyle(
                            tx.paymentStatus
                          )}`}
                        >
                          {formatPaymentStatusLabel(tx.paymentStatus)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        <div>
                          <p className="font-medium">{tx.customerName} → {tx.businessName}</p>
                          <p className="text-neutral-500">{formatPaymentMethodName(tx.paymentMethod)}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-black">{formatCurrency(tx.amount)}</p>
                          <button
                            type="button"
                            onClick={() => setSelectedOrderId(tx.orderId)}
                            className="mt-1 px-2.5 py-1 rounded-lg bg-neutral-900 dark:bg-sky-600 text-white font-semibold"
                          >
                            Inspect
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Pagination */}
                <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/50 flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-500">
                  <span>
                    Page {txPagination.page} of {txPagination.totalPages} ({txPagination.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={txPagination.page <= 1}
                      onClick={() => setFilters((p) => ({ ...p, page: Math.max(1, p.page - 1) }))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" /> Previous
                    </button>
                    <button
                      type="button"
                      disabled={txPagination.page >= txPagination.totalPages}
                      onClick={() => setFilters((p) => ({ ...p, page: Math.min(txPagination.totalPages, p.page + 1) }))}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 disabled:opacity-40"
                    >
                      Next <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: COD & Pay-at-Store Reconciliation */}
      {activeTab === 'cod' && (
        <div className="space-y-4">
          {codData?.summary && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500 font-semibold">Confirmed Cash Collected</span>
                <p className="text-xl font-black text-emerald-600 mt-1">
                  {formatCurrency(codData.summary.collectedCashTotal)}
                </p>
                <p className="text-[11px] text-neutral-400">
                  {codData.summary.collectedCount} confirmed · {codData.summary.settledCashCount} settled
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500 font-semibold">Awaiting Cash Collection</span>
                <p className="text-xl font-black text-amber-600 mt-1">
                  {formatCurrency(codData.summary.pendingCollectionTotal)}
                </p>
                <p className="text-[11px] text-neutral-400">
                  {codData.summary.pendingCount} uncollected order(s) (excluded from revenue)
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500 font-semibold">Failed / Cancelled Cash Orders</span>
                <p className="text-xl font-black text-rose-600 mt-1">
                  {formatCurrency(codData.summary.failedOrCancelledTotal)}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800">
                <span className="text-neutral-500 font-semibold">Collection Issues Flagged</span>
                <p className="text-xl font-black text-orange-600 mt-1">{codData.summary.issueReportedCount}</p>
              </div>
            </div>
          )}

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <input
              type="text"
              value={codFilters.q}
              onChange={(e) => setCodFilters((p) => ({ ...p, q: e.target.value, page: 1 }))}
              placeholder="Search order #, collector, customer, store, collection ref..."
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
            />
            <select
              value={codFilters.paymentMethod}
              onChange={(e) => setCodFilters((p) => ({ ...p, paymentMethod: e.target.value, page: 1 }))}
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
            >
              <option value="all">COD &amp; Pay at Store</option>
              <option value="cod">Cash on Delivery (COD)</option>
              <option value="pay_at_store">Pay at Store</option>
            </select>
            <select
              value={codFilters.collectionStatus}
              onChange={(e) => setCodFilters((p) => ({ ...p, collectionStatus: e.target.value, page: 1 }))}
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
            >
              <option value="all">All Collection Statuses</option>
              <option value="pending_collection">Pending Collection</option>
              <option value="collection_confirmed">Collection Confirmed</option>
              <option value="failed">Collection Failed</option>
              <option value="cancelled">Cancelled</option>
              <option value="issue_reported">Issue Flagged</option>
            </select>
          </div>

          {codError && (
            <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs">{codError}</div>
          )}

          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-neutral-50 dark:bg-neutral-950/60 border-b border-neutral-200 dark:border-neutral-800 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                <tr>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-3">Customer / Store</th>
                  <th className="py-3 px-3">Method</th>
                  <th className="py-3 px-3">Collection Status</th>
                  <th className="py-3 px-3 text-right">Collected / Outstanding</th>
                  <th className="py-3 px-3">Collector</th>
                  <th className="py-3 px-3">Collected At</th>
                  <th className="py-3 px-3">Reconciliation</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {codLoading ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-neutral-400">
                      Loading COD &amp; Pay-at-Store records...
                    </td>
                  </tr>
                ) : !codData || codData.records.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center text-neutral-400">
                      No COD or Pay-at-Store records match the active filter.
                    </td>
                  </tr>
                ) : (
                  codData.records.map((rec) => (
                    <tr key={rec.orderId}>
                      <td className="py-3 px-4">
                        <span className="font-bold block">#{rec.orderNumber}</span>
                        <span className="text-[10px] text-neutral-400">{rec.orderStatus}</span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-medium block">{rec.customerName}</span>
                        <span className="text-[10px] text-neutral-400">{rec.businessName}</span>
                      </td>
                      <td className="py-3 px-3">{formatPaymentMethodName(rec.paymentMethod)}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 font-semibold uppercase text-[10px]">
                          {rec.collectionStatus.replace(/_/g, ' ')}
                        </span>
                        {rec.issueReported && (
                          <span className="block text-[10px] text-rose-600 mt-0.5">{rec.issueReason}</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <span className="font-bold text-emerald-600 block">
                          {formatCurrency(rec.collectedAmount)}
                        </span>
                        {rec.outstandingAmount > 0 && (
                          <span className="text-[10px] text-amber-600 block">
                            Due: {formatCurrency(rec.outstandingAmount)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {rec.collectorName ? `${rec.collectorName} (${rec.collectorRole})` : '—'}
                      </td>
                      <td className="py-3 px-3 text-neutral-500">{formatShortDate(rec.collectedAt)}</td>
                      <td className="py-3 px-3">
                        <span className="capitalize">{rec.reconciliationState.replace(/_/g, ' ')}</span>
                        <span className="block text-[10px] text-neutral-400">
                          Settlement: {rec.settlementStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(rec.orderId)}
                          className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-neutral-700 font-semibold"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: Webhook Verification Logs */}
      {activeTab === 'webhooks' && (
        <div className="space-y-4">
          {whData?.summary && (
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="px-3 py-1.5 rounded-full bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-semibold">
                Total Events: {whData.summary.total}
              </span>
              <span className="px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                Processed: {whData.summary.processed}
              </span>
              <span className="px-3 py-1.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200 font-semibold">
                Duplicates Blocked: {whData.summary.duplicate}
              </span>
              <span className="px-3 py-1.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold">
                Failed / Rejected: {whData.summary.failed}
              </span>
            </div>
          )}

          <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <input
              type="text"
              value={whFilters.q}
              onChange={(e) => setWhFilters((p) => ({ ...p, q: e.target.value, page: 1 }))}
              placeholder="Search Event ID, Event Type, Order #, Payment ID..."
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
            />
            <select
              value={whFilters.processingStatus}
              onChange={(e) => setWhFilters((p) => ({ ...p, processingStatus: e.target.value, page: 1 }))}
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
            >
              <option value="all">All Processing States</option>
              <option value="processed">Processed</option>
              <option value="duplicate">Duplicate</option>
              <option value="failed">Failed</option>
              <option value="unmatched">Unmatched</option>
              <option value="ignored_out_of_order">Ignored Out-of-Order</option>
            </select>
            <select
              value={whFilters.signatureVerified}
              onChange={(e) => setWhFilters((p) => ({ ...p, signatureVerified: e.target.value, page: 1 }))}
              className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
            >
              <option value="all">All Signatures</option>
              <option value="true">HMAC Verified Only</option>
              <option value="false">Unverified / Rejected</option>
            </select>
          </div>

          {whError && <div className="p-4 rounded-2xl bg-rose-50 text-rose-700 text-xs">{whError}</div>}

          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-neutral-50 dark:bg-neutral-950/60 border-b border-neutral-200 dark:border-neutral-800 text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                <tr>
                  <th className="py-3 px-4">Event ID / Type</th>
                  <th className="py-3 px-3">Order / Provider Ref</th>
                  <th className="py-3 px-3 text-right">Amount</th>
                  <th className="py-3 px-3">HMAC Sig</th>
                  <th className="py-3 px-3">Status / Deliveries</th>
                  <th className="py-3 px-4">Received At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {whLoading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-neutral-400">
                      Loading webhook audit logs...
                    </td>
                  </tr>
                ) : !whData || whData.events.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-neutral-400">
                      No payment webhook deliveries recorded yet.
                    </td>
                  </tr>
                ) : (
                  whData.events.map((ev) => (
                    <tr key={ev._id}>
                      <td className="py-3 px-4">
                        <span className="font-mono font-bold block">{ev.eventId}</span>
                        <span className="text-[11px] text-neutral-500">{ev.eventType} ({ev.providerKey})</span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-semibold block">{ev.orderNumber ? `#${ev.orderNumber}` : ev.orderId || '—'}</span>
                        <span className="font-mono text-[10px] text-neutral-400">
                          {ev.providerPaymentId || ev.providerOrderId || '—'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-semibold">
                        {ev.amountPaise ? formatCurrency(ev.amountPaise / 100) : '—'}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            ev.signatureVerified
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-rose-100 text-rose-700'
                          }`}
                        >
                          {ev.signatureVerified ? 'VERIFIED' : 'INVALID'}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className="font-semibold uppercase block text-[11px]">
                          {ev.processingStatus.replace(/_/g, ' ')}
                        </span>
                        <span className="text-[10px] text-neutral-400">Deliveries: {ev.deliveryCount}</span>
                        {ev.errorMessage && (
                          <span className="block text-[10px] text-rose-600">{ev.errorMessage}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-neutral-500">{formatShortDate(ev.lastReceivedAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Detail Inspector Modal */}
      <SuperAdminPaymentDetailModal
        orderId={selectedOrderId}
        isOpen={Boolean(selectedOrderId)}
        onClose={() => setSelectedOrderId(null)}
        onUpdated={handleRefreshActive}
      />
    </div>
  );
};

export const AdminPaymentsPage: React.FC = () => {
  const { user } = useAuth();
  if (user && user.role !== 'superadmin') {
    return <Navigate to="/admin/dashboard" replace />;
  }
  return <SuperAdminPaymentsContent />;
};
