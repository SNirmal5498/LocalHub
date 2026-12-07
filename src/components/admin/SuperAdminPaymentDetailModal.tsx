import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  Landmark,
  Loader2,
  Percent,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  User,
  Webhook,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { SuperAdminPaymentDetailResponse } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

interface SuperAdminPaymentDetailModalProps {
  orderId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

export function getPaymentStatusBadgeStyle(status?: string): string {
  switch (status) {
    case 'paid':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50';
    case 'partially_refunded':
      return 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/50';
    case 'refunded':
      return 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/50';
    case 'failed':
      return 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/50';
    default:
      return 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/50';
  }
}

export function formatPaymentStatusLabel(status?: string): string {
  switch (status) {
    case 'partially_refunded':
      return 'Partially Refunded';
    case 'paid':
      return 'Paid';
    case 'refunded':
      return 'Refunded';
    case 'failed':
      return 'Failed';
    default:
      return 'Pending';
  }
}

export function formatPaymentMethodName(method?: string): string {
  if (method === 'cod') return 'Cash on Delivery (COD)';
  if (method === 'pay_at_store') return 'Pay at Store';
  return 'Online Payment';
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

export const SuperAdminPaymentDetailModal: React.FC<SuperAdminPaymentDetailModalProps> = ({
  orderId,
  isOpen,
  onClose,
  onUpdated,
}) => {
  const [detail, setDetail] = useState<SuperAdminPaymentDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Discrepancy / verification actions
  const [providerPaymentIdInput, setProviderPaymentIdInput] = useState('');
  const [resolveReason, setResolveReason] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    type: 'reconcile' | 'resolve';
    resolveAction?:
      | 'mark_verification_required'
      | 'mark_failed_release_stock'
      | 'acknowledge_refund_reconciliation';
    title: string;
    description: string;
  } | null>(null);

  const loadDetail = useCallback(async () => {
    if (!orderId || !isOpen) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.getSuperAdminPaymentDetail(orderId);
      if (res?.success && res.data) {
        setDetail(res.data as SuperAdminPaymentDetailResponse);
      } else {
        setError(res?.message || 'Unable to load transaction details.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load transaction details.');
    } finally {
      setLoading(false);
    }
  }, [orderId, isOpen]);

  useEffect(() => {
    if (isOpen && orderId) {
      setFeedback(null);
      setProviderPaymentIdInput('');
      setResolveReason('');
      setPendingConfirm(null);
      void loadDetail();
    } else {
      setDetail(null);
    }
  }, [isOpen, orderId, loadDetail]);

  const executeConfirmedAction = async () => {
    if (!pendingConfirm || !orderId) return;
    setBusy(true);
    setFeedback(null);
    try {
      if (pendingConfirm.type === 'reconcile') {
        const res = await api.reconcileSuperAdminPayment(
          orderId,
          providerPaymentIdInput.trim() || undefined
        );
        if (res?.success && res.data) {
          setDetail(res.data as SuperAdminPaymentDetailResponse);
          setFeedback({ type: 'success', message: res.message || 'Gateway verification completed.' });
          onUpdated?.();
        } else {
          setFeedback({ type: 'error', message: res?.message || 'Gateway reconciliation failed.' });
        }
      } else if (pendingConfirm.type === 'resolve' && pendingConfirm.resolveAction) {
        const res = await api.resolveSuperAdminPayment(orderId, {
          action: pendingConfirm.resolveAction,
          reason: resolveReason.trim(),
        });
        if (res?.success && res.data) {
          setDetail(res.data as SuperAdminPaymentDetailResponse);
          setResolveReason('');
          setFeedback({ type: 'success', message: res.message || 'Discrepancy status updated.' });
          onUpdated?.();
        } else {
          setFeedback({ type: 'error', message: res?.message || 'Unable to update discrepancy state.' });
        }
      }
    } finally {
      setBusy(false);
      setPendingConfirm(null);
    }
  };

  if (!isOpen) return null;

  const tx = detail?.transaction;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Transaction Financial Inspector"
    >
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Sticky Header */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/90 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-neutral-900 dark:text-white truncate">
                {tx ? `Transaction ${tx.transactionId}` : 'Transaction Inspector'}
              </h2>
              {tx && (
                <>
                  <span
                    className={`px-2.5 py-0.5 text-xs font-semibold rounded-full border ${getPaymentStatusBadgeStyle(
                      tx.paymentStatus
                    )}`}
                  >
                    {formatPaymentStatusLabel(tx.paymentStatus)}
                  </span>
                  <span className="px-2.5 py-0.5 text-xs font-medium rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
                    {formatPaymentMethodName(tx.paymentMethod)}
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-neutral-500 mt-0.5 truncate">
              {tx
                ? `Order #${tx.orderNumber} (${tx.orderStatus}) • Txn Date: ${formatDateTime(
                    tx.transactionDate
                  )}`
                : 'Loading payment, commission, refund, and settlement records...'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadDetail()}
              disabled={loading || busy}
              className="p-2 rounded-lg border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
              title="Refresh transaction details"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {feedback && (
            <div
              className={`rounded-xl px-4 py-3 text-xs border flex items-start gap-2 ${
                feedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800/50 dark:text-emerald-300'
                  : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:border-rose-800/50 dark:text-rose-300'
              }`}
            >
              {feedback.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              )}
              <span>{feedback.message}</span>
            </div>
          )}

          {loading && !detail ? (
            <div className="py-16 flex flex-col items-center justify-center text-neutral-500 gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-sky-600" />
              <p className="text-sm">Loading verified financial records...</p>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-5 text-center space-y-3">
              <AlertTriangle className="w-6 h-6 text-rose-600 mx-auto" />
              <p className="text-sm text-rose-700 dark:text-rose-300">{error}</p>
              <button
                type="button"
                onClick={() => void loadDetail()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white"
              >
                Retry
              </button>
            </div>
          ) : (
            detail &&
            tx && (
              <>
                {/* Parties & Monetary Summary */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50/50 dark:bg-neutral-950/40 space-y-1.5 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-neutral-500">
                      <User className="w-3.5 h-3.5 text-sky-600" />
                      Customer
                    </div>
                    <p className="text-sm font-bold text-neutral-900 dark:text-white">{detail.customer.name}</p>
                    {detail.customer.email && (
                      <p className="text-neutral-500 break-all">{detail.customer.email}</p>
                    )}
                    <p className="text-neutral-500">Phone: {detail.customer.phone || '—'}</p>
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50/50 dark:bg-neutral-950/40 space-y-1.5 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-neutral-500">
                      <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                      Merchant & Store
                    </div>
                    <p className="text-sm font-bold text-neutral-900 dark:text-white">{detail.business.name}</p>
                    <p className="text-neutral-500">
                      {detail.merchant ? `${detail.merchant.name} (${detail.merchant.email})` : 'Merchant unavailable'}
                    </p>
                    <p className="text-neutral-500 capitalize">Store Status: {detail.business.status}</p>
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 bg-neutral-50/50 dark:bg-neutral-950/40 space-y-1.5 text-xs">
                    <div className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-neutral-500">
                      <Landmark className="w-3.5 h-3.5 text-emerald-600" />
                      Settlement Linkage
                    </div>
                    {detail.settlement ? (
                      <>
                        <p className="font-mono font-bold text-sm text-neutral-900 dark:text-white">
                          {detail.settlement.settlementNumber}
                        </p>
                        <p className="text-neutral-600 dark:text-neutral-300">
                          Status:{' '}
                          <span className="font-semibold uppercase">{detail.settlement.status}</span> ·{' '}
                          {formatCurrency(detail.settlement.netSettlementAmount)}
                        </p>
                        <p className="text-[11px] text-neutral-500">
                          Recon: {detail.settlement.reconciliationStatus.replace(/_/g, ' ')}
                        </p>
                      </>
                    ) : (
                      <p className="text-neutral-500 pt-1">
                        Order is currently <span className="font-semibold">Unsettled</span>.
                      </p>
                    )}
                    <Link
                      to="/admin/settlements"
                      className="inline-block text-[11px] font-semibold text-sky-600 hover:underline pt-0.5"
                    >
                      Open Settlements Console →
                    </Link>
                  </div>
                </div>

                {/* Amount Breakdown Grid */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 mb-3">
                    Verified Financial Breakdown (INR)
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                    <div className="p-2.5 rounded-lg bg-neutral-50 dark:bg-neutral-800/50">
                      <span className="text-neutral-500 block">Order Total</span>
                      <span className="text-sm font-bold text-neutral-900 dark:text-white">
                        {formatCurrency(detail.financials.totalAmount)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30">
                      <span className="text-emerald-700 dark:text-emerald-300 block">Captured / Collected</span>
                      <span className="text-sm font-bold text-emerald-700 dark:text-emerald-300">
                        {formatCurrency(detail.financials.capturedAmount)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-rose-50/70 dark:bg-rose-950/30">
                      <span className="text-rose-700 dark:text-rose-300 block">Refunded</span>
                      <span className="text-sm font-bold text-rose-700 dark:text-rose-300">
                        {formatCurrency(detail.financials.refundedAmount)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-sky-50/70 dark:bg-sky-950/30">
                      <span className="text-sky-700 dark:text-sky-300 block">Remaining Refundable</span>
                      <span className="text-sm font-bold text-sky-700 dark:text-sky-300">
                        {formatCurrency(detail.financials.remainingRefundableAmount)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30">
                      <span className="text-indigo-700 dark:text-indigo-300 block">Platform Commission</span>
                      <span className="text-sm font-bold text-indigo-700 dark:text-indigo-300">
                        {formatCurrency(detail.commissionBreakdown.platformCommission)}
                      </span>
                    </div>
                    <div className="p-2.5 rounded-lg bg-amber-50/70 dark:bg-amber-950/30">
                      <span className="text-amber-800 dark:text-amber-300 block">Merchant Net</span>
                      <span className="text-sm font-bold text-amber-800 dark:text-amber-300">
                        {formatCurrency(detail.commissionBreakdown.netMerchantEarnings)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Gateway Verification / COD Collection + Commission Split */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Gateway / Offline Collection Panel */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                        {tx.paymentMethod === 'online' ? (
                          <CreditCard className="w-4 h-4 text-sky-600" />
                        ) : (
                          <Banknote className="w-4 h-4 text-emerald-600" />
                        )}
                        {tx.paymentMethod === 'online'
                          ? 'Gateway Verification Metadata'
                          : 'COD / Pay-at-Store Collection Record'}
                      </span>
                    </div>

                    {tx.paymentMethod === 'online' && detail.paymentGateway ? (
                      <div className="space-y-1 text-neutral-600 dark:text-neutral-300">
                        <p>
                          Provider:{' '}
                          <strong>{detail.paymentGateway.providerLabel || detail.paymentGateway.providerKey}</strong>{' '}
                          {detail.paymentGateway.isMockAdapter ? '(Sandbox Adapter)' : ''}
                        </p>
                        <p>
                          Gateway Status:{' '}
                          <span className="font-semibold uppercase">{detail.paymentGateway.status}</span> · Recon:{' '}
                          <span className="font-semibold">
                            {(detail.paymentGateway.reconciliationState || 'none').replace(/_/g, ' ')}
                          </span>
                        </p>
                        {detail.paymentGateway.providerOrderId && (
                          <p className="break-all">
                            Provider Order ID: <code>{detail.paymentGateway.providerOrderId}</code>
                          </p>
                        )}
                        {detail.paymentGateway.providerPaymentId && (
                          <p className="break-all">
                            Provider Payment ID: <code>{detail.paymentGateway.providerPaymentId}</code>
                          </p>
                        )}
                        {detail.paymentGateway.verifiedAt && (
                          <p>
                            Verified At: {formatDateTime(detail.paymentGateway.verifiedAt)} (
                            {detail.paymentGateway.verifiedSource || 'server'})
                          </p>
                        )}
                        {detail.paymentGateway.reconciliationNote && (
                          <p className="text-amber-700 dark:text-amber-300">
                            Note: {detail.paymentGateway.reconciliationNote}
                          </p>
                        )}
                      </div>
                    ) : detail.offlinePayment ? (
                      <div className="space-y-1 text-neutral-600 dark:text-neutral-300">
                        <p>
                          Collection Status:{' '}
                          <strong className="uppercase">
                            {detail.offlinePayment.collectionStatus.replace(/_/g, ' ')}
                          </strong>
                        </p>
                        <p>
                          Collected: <strong>{formatCurrency(detail.offlinePayment.collectedAmount)}</strong> ·
                          Outstanding: <strong>{formatCurrency(detail.offlinePayment.outstandingAmount)}</strong>
                        </p>
                        {detail.offlinePayment.collectorName && (
                          <p>
                            Collector: {detail.offlinePayment.collectorName} ({detail.offlinePayment.collectorRole})
                          </p>
                        )}
                        {detail.offlinePayment.collectionReference && (
                          <p>
                            Collection Ref: <code>{detail.offlinePayment.collectionReference}</code>
                          </p>
                        )}
                        {detail.offlinePayment.collectedAt && (
                          <p>Collected At: {formatDateTime(detail.offlinePayment.collectedAt)}</p>
                        )}
                        {detail.offlinePayment.issueReported && (
                          <p className="text-rose-600 font-semibold">
                            Issue: {detail.offlinePayment.issueReason || detail.offlinePayment.issueCode}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="text-neutral-500">
                        Awaiting payment initiation or cash collection confirmation.
                      </p>
                    )}
                  </div>

                  {/* Commission Rule & Ledger Panel */}
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                        <Percent className="w-4 h-4 text-indigo-600" />
                        Commission Accounting Breakdown
                      </span>
                      <span className="uppercase font-semibold px-2 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px]">
                        {(detail.commissionBreakdown.commissionStatus || 'pending_payment').replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="space-y-1 text-neutral-600 dark:text-neutral-300">
                      <p>
                        Applied Rate:{' '}
                        <strong>
                          {detail.commissionBreakdown.commissionRatePercent !== null
                            ? `${detail.commissionBreakdown.commissionRatePercent}%`
                            : 'Unconfigured'}
                        </strong>{' '}
                        (Source: {detail.commissionBreakdown.commissionSource.replace(/_/g, ' ')})
                      </p>
                      <p>Basis: {(detail.commissionBreakdown.commissionBasis || 'order_total').replace(/_/g, ' ')}</p>
                      <p>
                        Eligible Base: {formatCurrency(detail.commissionBreakdown.eligibleCommissionBase)} · Gross
                        Commission: {formatCurrency(detail.commissionBreakdown.grossPlatformCommission)}
                      </p>
                      {(detail.commissionBreakdown.commissionAdjustment || 0) > 0 && (
                        <p className="text-rose-600">
                          Refund Commission Adjustment: −
                          {formatCurrency(detail.commissionBreakdown.commissionAdjustment || 0)}
                        </p>
                      )}
                    </div>
                    {detail.commissionRecords.length > 0 && (
                      <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 space-y-1">
                        <span className="text-[11px] font-semibold text-neutral-500">Recorded Ledger Entries</span>
                        {detail.commissionRecords.map((lr) => (
                          <div key={lr._id} className="flex items-center justify-between text-[11px]">
                            <span className="font-mono">{lr.ledgerNumber} ({lr.entryType})</span>
                            <span className="font-semibold">
                              {lr.platformCommissionAmount < 0 ? '−' : '+'}
                              {formatCurrency(Math.abs(lr.platformCommissionAmount))}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Linked Refunds */}
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                  <div className="px-4 py-3 bg-neutral-50 dark:bg-neutral-800/50 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-neutral-600 dark:text-neutral-300 flex items-center gap-1.5">
                      <RotateCcw className="w-3.5 h-3.5 text-rose-500" />
                      Linked Refunds ({detail.refunds.length})
                    </span>
                    <Link to="/admin/refunds" className="text-xs font-semibold text-sky-600 hover:underline">
                      Manage in Refunds Console →
                    </Link>
                  </div>
                  {detail.refunds.length === 0 ? (
                    <p className="p-4 text-xs text-neutral-500">
                      No refund requests or completed refunds associated with this payment.
                    </p>
                  ) : (
                    <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
                      {detail.refunds.map((ref, idx) => (
                        <div key={ref.refundId || idx} className="p-3.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-neutral-900 dark:text-white">
                              {ref.refundReference || ref.refundId} · {ref.status} ({ref.refundType || 'full'})
                            </p>
                            <p className="text-neutral-500 mt-0.5">{ref.reason}</p>
                            <p className="text-[11px] text-neutral-400">
                              Requested {formatDateTime(ref.requestedAt)}
                              {ref.processedAt ? ` · Processed ${formatDateTime(ref.processedAt)}` : ''}
                              {ref.providerRefundReference ? ` · Ref: ${ref.providerRefundReference}` : ''}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-rose-600">
                              {formatCurrency(ref.refundedAmount || ref.approvedAmount || ref.requestedAmount)}
                            </p>
                            <p className="text-[11px] text-neutral-400">
                              Requested: {formatCurrency(ref.requestedAmount)}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Safe Gateway Verification & Discrepancy Controls (Never fabricates Paid status!) */}
                {tx.paymentMethod === 'online' && (
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-4 space-y-3 bg-neutral-50/40 dark:bg-neutral-950/30 text-xs">
                    <div>
                      <h4 className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-sky-600" />
                        Server-Side Provider Verification &amp; Discrepancy Resolution
                      </h4>
                      <p className="text-neutral-500 mt-0.5">
                        Queries the active payment gateway server-side or records audit-logged discrepancy flags. Manual
                        payment fabrication is strictly disabled.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={providerPaymentIdInput}
                        onChange={(e) => setProviderPaymentIdInput(e.target.value)}
                        placeholder="Optional Provider Payment ID (e.g. pay_...)"
                        className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                      />
                      <input
                        type="text"
                        value={resolveReason}
                        onChange={(e) => setResolveReason(e.target.value)}
                        placeholder="Audit reason for discrepancy action (>= 3 chars)..."
                        className="px-3 py-2 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPendingConfirm({
                            type: 'reconcile',
                            title: 'Verify Payment With Gateway Provider',
                            description:
                              'This queries the configured payment provider server-side for authoritative status. No payment is ever marked paid without verified gateway confirmation.',
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-semibold hover:bg-sky-700 disabled:opacity-50"
                      >
                        Verify With Gateway
                      </button>

                      {tx.rawPaymentStatus === 'pending' && (
                        <>
                          <button
                            type="button"
                            disabled={busy || resolveReason.trim().length < 3}
                            onClick={() =>
                              setPendingConfirm({
                                type: 'resolve',
                                resolveAction: 'mark_verification_required',
                                title: 'Flag Verification Required',
                                description:
                                  'Marks this pending payment as requiring gateway verification before any fulfillment or settlement proceeds.',
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-40"
                          >
                            Flag Verification Required
                          </button>
                          <button
                            type="button"
                            disabled={busy || resolveReason.trim().length < 3}
                            onClick={() =>
                              setPendingConfirm({
                                type: 'resolve',
                                resolveAction: 'mark_failed_release_stock',
                                title: 'Mark Failed & Release Reserved Stock',
                                description:
                                  'Confirms this pending unpaid online attempt failed, releases any reserved stock once, and cancels unfulfilled order holds.',
                              })
                            }
                            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-700 disabled:opacity-40"
                          >
                            Mark Failed &amp; Release Stock
                          </button>
                        </>
                      )}

                      {tx.reconciliationState && tx.reconciliationState !== 'none' && (
                        <button
                          type="button"
                          disabled={busy || resolveReason.trim().length < 3}
                          onClick={() =>
                            setPendingConfirm({
                              type: 'resolve',
                              resolveAction: 'acknowledge_refund_reconciliation',
                              title: 'Acknowledge Discrepancy Reconciliation',
                              description:
                                'Clears the discrepancy alert after verified review/refund accounting and records an immutable AuditLog entry.',
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-40"
                        >
                          Acknowledge Discrepancy
                        </button>
                      )}
                    </div>

                    {pendingConfirm && (
                      <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3.5 space-y-2">
                        <p className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                          <ShieldAlert className="w-4 h-4" />
                          Confirm Action: {pendingConfirm.title}
                        </p>
                        <p className="text-amber-800 dark:text-amber-300">{pendingConfirm.description}</p>
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setPendingConfirm(null)}
                            className="px-3 py-1 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void executeConfirmedAction()}
                            className="px-3 py-1 rounded-lg bg-neutral-900 dark:bg-sky-600 text-white font-semibold"
                          >
                            {busy ? 'Processing...' : 'Confirm & Execute'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Webhooks, Payment History & Audit Logs */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2">
                    <h4 className="font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <Webhook className="w-3.5 h-3.5 text-sky-600" />
                      Webhooks ({detail.webhookEvents.length})
                    </h4>
                    <div className="space-y-2 max-h-44 overflow-y-auto">
                      {detail.webhookEvents.length === 0 ? (
                        <p className="text-neutral-400">No gateway webhook events recorded for this order.</p>
                      ) : (
                        detail.webhookEvents.map((w) => (
                          <div
                            key={w._id}
                            className="p-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800"
                          >
                            <p className="font-semibold text-neutral-900 dark:text-white">{w.eventType}</p>
                            <p className="text-[11px] text-neutral-500">
                              Status: {w.processingStatus} · Sig: {w.signatureVerified ? 'Verified' : 'Unverified'} ·
                              Deliveries: {w.deliveryCount}
                            </p>
                            <p className="text-[10px] text-neutral-400 font-mono truncate">{w.eventId}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2">
                    <h4 className="font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" />
                      Payment History ({detail.paymentHistory.length})
                    </h4>
                    <div className="space-y-2 max-h-44 overflow-y-auto">
                      {detail.paymentHistory.length === 0 ? (
                        <p className="text-neutral-400">No state transition history recorded yet.</p>
                      ) : (
                        detail.paymentHistory
                          .slice()
                          .reverse()
                          .map((h, i) => (
                            <div key={i} className="border-l-2 border-emerald-500 pl-2.5 py-0.5">
                              <p className="font-semibold text-neutral-900 dark:text-white">
                                {h.previousStatus ? `${h.previousStatus} → ${h.newStatus}` : h.newStatus} (
                                {formatCurrency(h.amount)})
                              </p>
                              {h.reason && <p className="text-neutral-500">{h.reason}</p>}
                              <p className="text-[10px] text-neutral-400">
                                {h.actorRole} · {formatDateTime(h.timestamp)}
                              </p>
                            </div>
                          ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 p-3.5 space-y-2">
                    <h4 className="font-bold uppercase tracking-wider text-neutral-500 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5" />
                      Audit Logs ({detail.auditLogs.length})
                    </h4>
                    <div className="space-y-2 max-h-44 overflow-y-auto">
                      {detail.auditLogs.length === 0 ? (
                        <p className="text-neutral-400">No audit actions recorded for this transaction.</p>
                      ) : (
                        detail.auditLogs.map((l) => (
                          <div
                            key={l._id}
                            className="p-2 rounded-lg bg-neutral-50 dark:bg-neutral-950 border border-neutral-200/70 dark:border-neutral-800"
                          >
                            <p className="font-semibold text-neutral-900 dark:text-white">{l.action}</p>
                            <p className="text-[10px] text-neutral-500">
                              {l.actorEmail || l.actorRole} · {formatDateTime(l.createdAt)}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </>
            )
          )}
        </div>
      </div>
    </div>
  );
};
