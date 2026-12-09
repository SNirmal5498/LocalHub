import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  Eye,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Store,
  User,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { AdminRefundManagementItem, AdminRefundsSummary } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  getRefundStatusBadgeClasses,
  isRefundCompletedStatus,
} from '../../components/orders/CancellationRefundReviewPanel.js';

export const AdminRefundsPage: React.FC = () => {
  const [items, setItems] = useState<AdminRefundManagementItem[]>([]);
  const [summary, setSummary] = useState<AdminRefundsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('all');
  const [dateRange, setDateRange] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [selectedItem, setSelectedItem] = useState<AdminRefundManagementItem | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const [approvedAmountInput, setApprovedAmountInput] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [offlineConfirmed, setOfflineConfirmed] = useState(false);
  const [offlineRef, setOfflineRef] = useState('');

  const loadRefunds = async (preserveSelectedId?: string) => {
    setLoading(true);
    const res = await api.getAdminRefunds({
      status: statusFilter !== 'all' ? statusFilter : undefined,
      paymentMethod: paymentMethodFilter !== 'all' ? paymentMethodFilter : undefined,
      range: dateRange !== 'all' ? dateRange : undefined,
      q: searchTerm.trim() || undefined,
    });
    if (res.success && Array.isArray(res.data)) {
      setItems(res.data);
      if ((res as any).summary) {
        setSummary((res as any).summary);
      }
      if (preserveSelectedId) {
        const refreshed = (res.data as AdminRefundManagementItem[]).find(
          i => i.refund.refundId === preserveSelectedId
        );
        if (refreshed) {
          setSelectedItem(refreshed);
        }
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadRefunds();
  }, [statusFilter, paymentMethodFilter, dateRange]);

  const openManageModal = (item: AdminRefundManagementItem) => {
    setSelectedItem(item);
    setApprovedAmountInput(String(item.refund.approvedAmount ?? item.refund.requestedAmount ?? ''));
    setActionReason('');
    setOfflineConfirmed(false);
    setOfflineRef('');
    setActionFeedback(null);
  };

  const handleReviewAction = async (action: 'under_review' | 'approve' | 'reject' | 'cancel') => {
    if (!selectedItem?.refund.refundId || actionBusy) return;
    if (action === 'reject' && actionReason.trim().length < 3) {
      setActionFeedback({ text: 'Please enter a rejection reason (min 3 characters).', error: true });
      return;
    }

    let approvedAmountNum: number | undefined;
    if (action === 'approve' && approvedAmountInput.trim()) {
      const parsed = Number(approvedAmountInput);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setActionFeedback({ text: 'Approved amount must be a positive number.', error: true });
        return;
      }
      approvedAmountNum = Number(parsed.toFixed(2));
    }

    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.adminReviewRefund(selectedItem.refund.refundId, {
      orderId: selectedItem.order._id,
      action,
      ...(actionReason.trim() ? { reason: actionReason.trim() } : {}),
      ...(approvedAmountNum !== undefined ? { approvedAmount: approvedAmountNum } : {}),
    });
    setActionBusy(false);

    if (res.success) {
      setActionFeedback({ text: res.message || `Refund updated cleanly.`, error: false });
      await loadRefunds(selectedItem.refund.refundId || undefined);
    } else {
      setActionFeedback({ text: res.message || 'Unable to update refund status.', error: true });
    }
  };

  const handleInitiate = async (retry = false) => {
    if (!selectedItem?.refund.refundId || actionBusy) return;
    const isOffline = ['cod', 'pay_at_store'].includes(
      String(selectedItem.order.paymentMethod || '').toLowerCase()
    );

    if (isOffline) {
      if (!offlineConfirmed) {
        setActionFeedback({
          text: 'Confirm offline refund payout receipt before recording settlement.',
          error: true,
        });
        return;
      }
      if (offlineRef.trim().length < 4) {
        setActionFeedback({
          text: 'Enter a valid payout reference / receipt number (min 4 characters).',
          error: true,
        });
        return;
      }
    }

    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.adminInitiateRefund(selectedItem.refund.refundId, {
      orderId: selectedItem.order._id,
      retry,
      ...(actionReason.trim() ? { reason: actionReason.trim() } : {}),
      ...(isOffline
        ? {
            providerConfirmed: true,
            providerRefundReference: offlineRef.trim(),
          }
        : {}),
    });
    setActionBusy(false);

    if (res.success) {
      setActionFeedback({ text: res.message || 'Refund initiated with provider.', error: false });
      await loadRefunds(selectedItem.refund.refundId || undefined);
    } else {
      setActionFeedback({ text: res.message || 'Failed to initiate refund.', error: true });
    }
  };

  const handleSyncProvider = async () => {
    if (!selectedItem?.refund.refundId || actionBusy) return;
    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.adminSyncRefundStatus(selectedItem.refund.refundId, selectedItem.order._id);
    setActionBusy(false);
    if (res.success) {
      setActionFeedback({ text: res.message || 'Provider status refreshed.', error: false });
      await loadRefunds(selectedItem.refund.refundId || undefined);
    } else {
      setActionFeedback({ text: res.message || 'Failed to query provider refund status.', error: true });
    }
  };

  const handleMockSettle = async (outcome: 'processed' | 'failed') => {
    if (!selectedItem?.refund.refundId || actionBusy) return;
    setActionBusy(true);
    setActionFeedback(null);
    const res = await api.adminMockSettleRefund(selectedItem.refund.refundId, {
      outcome,
      ...(actionReason.trim() ? { reason: actionReason.trim() } : {}),
    });
    setActionBusy(false);
    if (res.success) {
      setActionFeedback({ text: res.message || 'Sandbox refund webhook applied.', error: false });
      await loadRefunds(selectedItem.refund.refundId || undefined);
    } else {
      setActionFeedback({ text: res.message || 'Failed to apply sandbox webhook.', error: true });
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <RotateCcw className="w-6 h-6 text-sky-600" />
            Refund Management
          </h1>
          <p className="text-xs text-neutral-500">
            Admin-authorized review, approval, gateway refund initiation, partial-balance auditing, and webhook verification
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadRefunds(selectedItem?.refund.refundId || undefined)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Queue
        </button>
      </div>

      {/* Summary Cards */}
      {summary && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-3.5">
            <span className="text-[10px] uppercase font-bold text-neutral-400 block">Pending Review</span>
            <span className="text-xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
              {summary.pendingReview}
            </span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-3.5">
            <span className="text-[10px] uppercase font-bold text-neutral-400 block">Approved / Queue</span>
            <span className="text-xl font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
              {summary.awaitingInitiation}
            </span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-3.5">
            <span className="text-[10px] uppercase font-bold text-neutral-400 block">Gateway Pending</span>
            <span className="text-xl font-black text-cyan-600 dark:text-cyan-400 tabular-nums">
              {summary.inProgress}
            </span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-3.5">
            <span className="text-[10px] uppercase font-bold text-neutral-400 block">Completed</span>
            <span className="text-xl font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
              {summary.completed}
            </span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-3.5">
            <span className="text-[10px] uppercase font-bold text-neutral-400 block">Failed / Rejected</span>
            <span className="text-xl font-black text-red-600 dark:text-red-400 tabular-nums">
              {summary.failedOrRejected}
            </span>
          </div>
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-3.5">
            <span className="text-[10px] uppercase font-bold text-neutral-400 block">Verified Refunded</span>
            <span className="text-xl font-black text-neutral-900 dark:text-white tabular-nums">
              {formatCurrency(summary.totalRefundedAmount)}
            </span>
          </div>
        </div>
      )}

      {/* Search and Filters */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <form
            onSubmit={e => {
              e.preventDefault();
              void loadRefunds();
            }}
            className="flex-1 relative"
          >
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search by Order #, Refund Ref, rfnd_..., customer, or store..."
              className="w-full pl-9 pr-20 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white"
            >
              Search
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={paymentMethodFilter}
              onChange={e => setPaymentMethodFilter(e.target.value)}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Methods</option>
              <option value="online">Online Gateway</option>
              <option value="pay_at_store">Pay at Store</option>
              <option value="cod">Cash on Delivery</option>
            </select>

            <select
              value={dateRange}
              onChange={e => setDateRange(e.target.value)}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {[
            { id: 'all', label: 'All Refunds' },
            { id: 'Requested', label: 'Requested' },
            { id: 'Under Review', label: 'Under Review' },
            { id: 'Approved', label: 'Approved' },
            { id: 'Pending', label: 'Pending Provider' },
            { id: 'Processing', label: 'Processing' },
            { id: 'Successful', label: 'Successful' },
            { id: 'Failed', label: 'Failed' },
            { id: 'Rejected', label: 'Rejected' },
            { id: 'Cancelled', label: 'Cancelled' },
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                statusFilter === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading platform refund ledger...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-2 bg-white dark:bg-neutral-900">
          <RotateCcw className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No refund requests found
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Customer refund requests and gateway reversals matching the current filters will appear here.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                <tr>
                  <th className="py-3 px-4">Refund Ref</th>
                  <th className="py-3 px-4">Order</th>
                  <th className="py-3 px-4">Customer / Store</th>
                  <th className="py-3 px-4">Payment Ref</th>
                  <th className="py-3 px-4">Requested / Captured</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {items.map(item => (
                  <tr
                    key={item.refund.refundId || `${item.order._id}-${item.refund.requestedAt}`}
                    className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30"
                  >
                    <td className="py-3 px-4">
                      <span className="font-mono font-bold text-neutral-900 dark:text-white block">
                        {item.refund.refundReference || 'Refund'}
                      </span>
                      <span className="text-[10px] uppercase font-semibold text-neutral-400">
                        {item.refund.refundType || 'full'}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-mono font-bold text-neutral-900 dark:text-white block">
                        #{item.order.orderNumber}
                      </span>
                      <span className="text-[10px] text-neutral-500">{item.order.orderStatus}</span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-semibold text-neutral-900 dark:text-white block">
                        {item.order.customerName}
                      </span>
                      <span className="text-[11px] text-neutral-500">{item.order.businessName}</span>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                      <span className="uppercase font-bold block text-neutral-800 dark:text-neutral-200">
                        {item.order.paymentMethod}
                      </span>
                      <span className="truncate max-w-[140px] block">
                        {item.refund.providerRefundReference ||
                          item.order.providerPaymentId ||
                          item.refund.paymentReference ||
                          '—'}
                      </span>
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      <span className="font-bold text-neutral-900 dark:text-white block">
                        {formatCurrency(item.refund.approvedAmount ?? item.refund.requestedAmount)}
                      </span>
                      <span className="text-[10px] text-neutral-500">
                        of {formatCurrency(item.order.capturedAmount)} (Rem:{' '}
                        {formatCurrency(item.order.remainingRefundableAmount)})
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getRefundStatusBadgeClasses(
                          item.refund.status
                        )}`}
                      >
                        {item.refund.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-neutral-500">
                      {item.refund.requestedAt
                        ? new Date(item.refund.requestedAt).toLocaleDateString()
                        : '—'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openManageModal(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-300 font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" /> Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Admin Refund Inspection & Control Modal */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white dark:bg-neutral-900 rounded-3xl max-w-2xl w-full p-6 border border-neutral-200 dark:border-neutral-800 shadow-2xl space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-neutral-100 dark:border-neutral-800 pb-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-black text-neutral-900 dark:text-white font-mono">
                    {selectedItem.refund.refundReference || 'Refund Request'}
                  </h3>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${getRefundStatusBadgeClasses(
                      selectedItem.refund.status
                    )}`}
                  >
                    {selectedItem.refund.status}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Order #{selectedItem.order.orderNumber} · {selectedItem.order.paymentMethod.toUpperCase()}
                  {selectedItem.order.isMockAdapter ? ' · Sandbox Mock Gateway' : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {actionFeedback && (
              <div
                className={`p-3 rounded-xl text-xs flex items-center gap-2 border ${
                  actionFeedback.error
                    ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                    : 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {actionFeedback.error ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{actionFeedback.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 space-y-1">
                <span className="font-bold text-neutral-400 text-[10px] uppercase flex items-center gap-1">
                  <User className="w-3 h-3" /> Customer &amp; Reason
                </span>
                <p className="font-bold text-neutral-900 dark:text-white">
                  {selectedItem.order.customerName}
                </p>
                <p className="text-neutral-700 dark:text-neutral-300">
                  <strong>Reason:</strong> {selectedItem.refund.reason}
                </p>
                {selectedItem.refund.explanation && (
                  <p className="text-neutral-500">Note: &quot;{selectedItem.refund.explanation}&quot;</p>
                )}
              </div>
              <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 space-y-1">
                <span className="font-bold text-neutral-400 text-[10px] uppercase flex items-center gap-1">
                  <Store className="w-3 h-3" /> Merchant &amp; Payment Refs
                </span>
                <p className="font-bold text-neutral-900 dark:text-white">
                  {selectedItem.order.businessName}
                </p>
                <p className="font-mono text-[11px] text-neutral-600 dark:text-neutral-300">
                  Payment Ref:{' '}
                  {selectedItem.order.providerPaymentId ||
                    selectedItem.refund.paymentReference ||
                    'Offline'}
                </p>
                {selectedItem.refund.providerRefundReference && (
                  <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                    Gateway Refund ID: {selectedItem.refund.providerRefundReference}
                  </p>
                )}
                {selectedItem.refund.merchantNote && (
                  <p className="text-sky-700 dark:text-sky-300 text-[11px]">
                    Merchant info: &quot;{selectedItem.refund.merchantNote}&quot;
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-neutral-400 block">
                  Requested
                </span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {formatCurrency(selectedItem.refund.requestedAmount)}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-neutral-400 block">
                  Captured Paid
                </span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {formatCurrency(selectedItem.order.capturedAmount)}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-neutral-400 block">
                  Refunded Total
                </span>
                <span className="font-bold text-neutral-900 dark:text-white">
                  {formatCurrency(selectedItem.order.refundedAmount)}
                </span>
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold text-neutral-400 block">
                  Remaining Balance
                </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(selectedItem.order.remainingRefundableAmount)}
                </span>
              </div>
            </div>

            {selectedItem.refund.rejectionReason && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                <strong>Rejection Reason:</strong> {selectedItem.refund.rejectionReason}
              </div>
            )}
            {selectedItem.refund.failureReason && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                <strong>Provider Failure:</strong> {selectedItem.refund.failureReason}
              </div>
            )}

            {/* Admin Actions Area */}
            {!isRefundCompletedStatus(selectedItem.refund.status) &&
              selectedItem.refund.status !== 'Rejected' &&
              selectedItem.refund.status !== 'Cancelled' && (
                <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200 dark:border-neutral-800 space-y-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-900 dark:text-white">
                    <ShieldCheck className="w-4 h-4 text-sky-600" />
                    Administrator Review &amp; Refund Execution
                  </div>

                  {['Requested', 'Under Review'].includes(selectedItem.refund.status) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                          Approved Refund Amount (INR)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={approvedAmountInput}
                          onChange={e => setApprovedAmountInput(e.target.value)}
                          className="w-full px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 mb-1">
                          Audit Note / Rejection Reason
                        </label>
                        <input
                          type="text"
                          value={actionReason}
                          onChange={e => setActionReason(e.target.value)}
                          placeholder="Reason (required for rejection)"
                          className="w-full px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                        />
                      </div>
                    </div>
                  )}

                  {['Requested', 'Under Review'].includes(selectedItem.refund.status) && (
                    <div className="flex flex-wrap gap-2">
                      {selectedItem.refund.status === 'Requested' && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleReviewAction('under_review')}
                          className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          Mark Under Review
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleReviewAction('approve')}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50"
                      >
                        Approve Request
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleReviewAction('reject')}
                        className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                      >
                        Reject Request
                      </button>
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleReviewAction('cancel')}
                        className="px-3 py-1.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 text-xs font-semibold disabled:opacity-50"
                      >
                        Cancel Request
                      </button>
                    </div>
                  )}

                  {['Approved', 'Failed'].includes(selectedItem.refund.status) &&
                    !['cod', 'pay_at_store'].includes(
                      String(selectedItem.order.paymentMethod || '').toLowerCase()
                    ) && (
                      <div className="space-y-2">
                        <p className="text-[11px] text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5 text-indigo-500" />
                          Initiates refund through active payment gateway adapter using idempotency protection.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleInitiate(selectedItem.refund.status === 'Failed')}
                            className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold disabled:opacity-50"
                          >
                            {selectedItem.refund.status === 'Failed'
                              ? 'Retry Provider Refund'
                              : 'Initiate Provider Refund'}
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleReviewAction('cancel')}
                            className="px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 text-xs font-semibold disabled:opacity-50"
                          >
                            Cancel Request
                          </button>
                        </div>
                      </div>
                    )}

                  {selectedItem.refund.status === 'Approved' &&
                    ['cod', 'pay_at_store'].includes(
                      String(selectedItem.order.paymentMethod || '').toLowerCase()
                    ) && (
                      <div className="space-y-2 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700">
                        <label className="flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={offlineConfirmed}
                            onChange={e => setOfflineConfirmed(e.target.checked)}
                            className="mt-0.5 rounded border-neutral-300 text-emerald-600"
                          />
                          <span>
                            Verified offline refund settlement for{' '}
                            <strong>
                              {formatCurrency(
                                selectedItem.refund.approvedAmount ??
                                  selectedItem.refund.requestedAmount
                              )}
                            </strong>
                            .
                          </span>
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={offlineRef}
                            onChange={e => setOfflineRef(e.target.value)}
                            placeholder="Verified receipt / UTR reference *"
                            className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                          />
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => void handleInitiate(false)}
                            className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                          >
                            Record Offline Payout
                          </button>
                        </div>
                      </div>
                    )}

                  {['Processing', 'Pending'].includes(selectedItem.refund.status) && (
                    <div className="space-y-2">
                      <p className="text-[11px] text-cyan-800 dark:text-cyan-300">
                        Refund accepted with provider ({selectedItem.refund.providerRefundReference || 'pending ref'}). Final completion waits for verified webhook or provider sync.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleSyncProvider()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${actionBusy ? 'animate-spin' : ''}`} />
                          Sync Provider Status
                        </button>
                        {selectedItem.order.isMockAdapter && (
                          <>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleMockSettle('processed')}
                              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50"
                            >
                              Sandbox: Confirm Processed
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => void handleMockSettle('failed')}
                              className="px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-50"
                            >
                              Sandbox: Simulate Failure
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

            {/* Refund History */}
            {Array.isArray(selectedItem.refund.history) && selectedItem.refund.history.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-bold uppercase text-neutral-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Refund Status Audit History
                </h4>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {selectedItem.refund.history.map((h, i) => (
                    <div
                      key={`${h.newStatus}-${i}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-[11px] p-2 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-100 dark:border-neutral-800"
                    >
                      <span className="text-neutral-700 dark:text-neutral-300">
                        <strong className="text-neutral-900 dark:text-white">{h.newStatus}</strong>{' '}
                        ({h.actorRole}) — {h.reason || 'Status updated'}
                        {h.reference ? ` · Ref: ${h.reference}` : ''}
                      </span>
                      <span className="text-neutral-400">
                        {new Date(h.timestamp).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
