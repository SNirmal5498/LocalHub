import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Loader2,
  Package,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../services/api.js';
import { ReturnEligibleOrder, ReturnRequest } from '../types/index.js';
import { formatCurrency } from '../utils/currency.js';
import { ReturnRequestDetailModal } from '../components/returns/ReturnRequestDetailModal.js';
import {
  PendingReturnUpload,
  readReturnEvidenceFiles,
  RETURN_PRIORITY_STYLES,
  RETURN_REASONS,
  RETURN_STATUS_STYLES,
  RETURN_STATUSES,
} from '../components/returns/returnStatusConfig.js';

const INELIGIBLE_LABELS: Record<string, string> = {
  ORDER_NOT_COMPLETED: 'Order not yet delivered / completed',
  RETURNS_DISABLED_PLATFORM: 'Returns currently disabled platform-wide',
  RETURNS_DISABLED_BUSINESS: 'Store policy does not allow returns',
  ITEM_NOT_RETURNABLE: 'Non-returnable item by product policy',
  RETURN_WINDOW_EXPIRED: 'Return window expired',
  ALREADY_ACTIVE_RETURN: 'Active return request already open',
  FULLY_RETURNED: 'Full quantity already returned / refunded',
};

export const CustomerReturnsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRequestId = searchParams.get('requestId') || '';
  const initialOrderId = searchParams.get('orderId') || '';

  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [reasonFilter, setReasonFilter] = useState('');

  // Selected request detail
  const [selectedRequest, setSelectedRequest] = useState<ReturnRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // New return modal / wizard
  const [showCreateModal, setShowCreateModal] = useState(Boolean(initialOrderId));
  const [eligibleOrders, setEligibleOrders] = useState<ReturnEligibleOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState(initialOrderId);
  const [selectedQuantities, setSelectedQuantities] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<string>(RETURN_REASONS[0]);
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [pendingFiles, setPendingFiles] = useState<PendingReturnUpload[]>([]);
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getMyReturnRequests({
        q: q || undefined,
        status: statusFilter || undefined,
        reason: reasonFilter || undefined,
        page,
        limit: 12,
      });
      if (res.success && res.data) {
        setRequests(res.data.requests || []);
        setTotal(res.data.total || 0);
        setTotalPages(res.data.totalPages || 1);
      } else {
        setError(res.message || 'Failed to load your return requests.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load return requests.');
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, reasonFilter, page]);

  const loadEligibleOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const res = await api.getReturnEligibleOrders();
      if (res.success && res.data) {
        const list: ReturnEligibleOrder[] = res.data.orders || [];
        setEligibleOrders(list);
        if (!selectedOrderId && list.length > 0) {
          const firstEligible = list.find((o) => o.hasAnyEligibleItem) || list[0];
          setSelectedOrderId(firstEligible._id);
        }
      }
    } catch {
      // ignore cleanly
    } finally {
      setLoadingOrders(false);
    }
  }, [selectedOrderId]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useEffect(() => {
    if (showCreateModal) {
      loadEligibleOrders();
    }
  }, [showCreateModal, loadEligibleOrders]);

  const openDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await api.getReturnRequestDetail(id);
      if (res.success && res.data) {
        setSelectedRequest(res.data);
      }
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialRequestId) {
      openDetail(initialRequestId);
    }
  }, [initialRequestId, openDetail]);

  const activeOrder = eligibleOrders.find((o) => o._id === selectedOrderId) || null;

  const estimatedTotal = activeOrder
    ? activeOrder.items.reduce((sum, item) => {
        const key = `${item.product}::${item.variantId || ''}`;
        const qty = selectedQuantities[key] || 0;
        return sum + qty * item.unitNetRefundEstimate;
      }, 0)
    : 0;

  const handleToggleItem = (product: string, variantId: string | null | undefined, maxQty: number) => {
    const key = `${product}::${variantId || ''}`;
    setSelectedQuantities((prev) => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = Math.min(1, maxQty);
      }
      return next;
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const res = await readReturnEvidenceFiles(e.target.files, pendingFiles.length);
    if (res.errors.length > 0) setCreateError(res.errors.join(' '));
    if (res.files.length > 0) setPendingFiles((prev) => [...prev, ...res.files].slice(0, 5));
    e.target.value = '';
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOrder) return;

    const chosenItems = activeOrder.items
      .filter((item) => {
        const key = `${item.product}::${item.variantId || ''}`;
        return item.eligible && (selectedQuantities[key] || 0) > 0;
      })
      .map((item) => ({
        product: item.product,
        variantId: item.variantId || null,
        quantity: selectedQuantities[`${item.product}::${item.variantId || ''}`],
      }));

    if (chosenItems.length === 0) {
      setCreateError('Please select at least one eligible item to return.');
      return;
    }
    if (description.trim().length < 10) {
      setCreateError('Please enter a detailed description (at least 10 characters).');
      return;
    }

    setCreating(true);
    setCreateError('');
    try {
      const res = await api.createReturnRequest({
        orderId: activeOrder._id,
        items: chosenItems,
        reason,
        description: description.trim(),
        priority,
        attachments: pendingFiles.map((f) => ({
          fileName: f.fileName,
          mimeType: f.mimeType,
          dataUrl: f.dataUrl,
        })),
      });
      if (res.success && res.data) {
        setShowCreateModal(false);
        setSelectedQuantities({});
        setDescription('');
        setPendingFiles([]);
        if (searchParams.has('orderId')) {
          const next = new URLSearchParams(searchParams);
          next.delete('orderId');
          setSearchParams(next, { replace: true });
        }
        setSelectedRequest(res.data);
        await loadRequests();
      } else {
        setCreateError(res.message || 'Failed to submit return request.');
      }
    } catch (err: any) {
      setCreateError(err?.message || 'Failed to submit return request.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-neutral-900 dark:text-white flex items-center gap-2.5">
            <RotateCcw className="w-6 h-6 text-amber-500" /> My Returns & Refunds
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Submit item returns for completed/delivered orders, respond to store reviews, and track verified refunds.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setCreateError('');
            setShowCreateModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold shadow-sm"
        >
          <Plus className="w-4 h-4" /> Request Return / Refund
        </button>
      </div>

      {/* Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(searchInput.trim());
        }}
        className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 md:grid-cols-4 gap-3"
      >
        <div className="relative md:col-span-2">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by RET ref, order #, or store..."
            className="w-full pl-9 pr-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
        >
          <option value="">All Statuses</option>
          {RETURN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={reasonFilter}
          onChange={(e) => {
            setReasonFilter(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
        >
          <option value="">All Reasons</option>
          {RETURN_REASONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </form>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-sm flex items-center gap-2">
          <AlertCircle className="w-4 h-4" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="p-12 flex justify-center">
          <Loader2 className="w-7 h-7 animate-spin text-amber-500" />
        </div>
      ) : requests.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-10 text-center space-y-3">
          <Package className="w-10 h-10 text-neutral-400 mx-auto" />
          <h3 className="font-bold text-neutral-900 dark:text-white">No return requests found</h3>
          <p className="text-sm text-neutral-500 max-w-md mx-auto">
            Need to return an item or report a missing/damaged delivery from a completed order? Start a request anytime within your store return window.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((ret) => (
            <div
              key={ret._id}
              onClick={() => openDetail(ret._id)}
              className="cursor-pointer rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-amber-500/50 transition p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-800">
                    {ret.requestRef}
                  </span>
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border ${
                      RETURN_STATUS_STYLES[ret.status] || RETURN_STATUS_STYLES.Requested
                    }`}
                  >
                    {ret.status}
                  </span>
                  <span
                    className={`text-[11px] font-semibold uppercase px-2 py-0.5 rounded-full ${
                      RETURN_PRIORITY_STYLES[ret.priority || 'medium']
                    }`}
                  >
                    {ret.priority}
                  </span>
                  {ret.disputeRaised && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-500/15 text-orange-700 dark:text-orange-300">
                      <ShieldAlert className="w-3 h-3" /> Disputed
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                  {ret.businessName} • Order #{ret.orderNumber}
                </p>
                <p className="text-xs text-neutral-500">
                  {ret.reason} • {ret.items.length} item(s):{' '}
                  {ret.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                </p>
              </div>
              <div className="text-right space-y-1">
                <p className="text-sm font-bold text-neutral-900 dark:text-white">
                  {ret.refundedAmount > 0
                    ? `Refunded ${formatCurrency(ret.refundedAmount)}`
                    : `Est. Value ${formatCurrency(ret.eligibleRefundAmount)}`}
                </p>
                <p className="text-xs text-neutral-500">
                  Updated {new Date(ret.lastActivityAt || ret.updatedAt).toLocaleDateString()}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-neutral-500">
            Showing page {page} of {totalPages} ({total} total requests)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Create Return Request Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleSubmitReturn}
            className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 space-y-5"
          >
            <div className="flex items-center justify-between border-b border-neutral-200 dark:border-neutral-800 pb-3">
              <div>
                <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
                  Request Return or Refund
                </h2>
                <p className="text-xs text-neutral-500">
                  Select a completed/delivered order and choose eligible products within return policy windows.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 rounded-xl text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs">
                {createError}
              </div>
            )}

            {loadingOrders ? (
              <div className="p-8 flex justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
              </div>
            ) : eligibleOrders.length === 0 ? (
              <div className="p-6 rounded-xl bg-neutral-50 dark:bg-neutral-800 text-center space-y-2">
                <Clock className="w-8 h-8 text-neutral-400 mx-auto" />
                <p className="text-sm font-semibold">No Completed Orders Eligible Yet</p>
                <p className="text-xs text-neutral-500">
                  Only orders marked Completed / Delivered can be returned. Visit{' '}
                  <Link to="/customer/orders" className="text-amber-600 underline">
                    My Orders
                  </Link>{' '}
                  to check order statuses.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase text-neutral-600 dark:text-neutral-300">
                    1. Select Completed Order
                  </label>
                  <select
                    value={selectedOrderId}
                    onChange={(e) => {
                      setSelectedOrderId(e.target.value);
                      setSelectedQuantities({});
                    }}
                    className="w-full px-3 py-2.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                  >
                    {eligibleOrders.map((o) => (
                      <option key={o._id} value={o._id}>
                        Order #{o.orderNumber} — {o.businessName} ({formatCurrency(o.totalAmount)}){' '}
                        {o.hasAnyEligibleItem ? '• Eligible' : '• Policy/Window Ineligible'}
                      </option>
                    ))}
                  </select>
                </div>

                {activeOrder && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold uppercase text-neutral-600 dark:text-neutral-300">
                        2. Select Products & Quantities
                      </label>
                      <span className="text-xs text-neutral-500">
                        Verified Order Refund Balance:{' '}
                        <strong className="text-neutral-900 dark:text-white">
                          {formatCurrency(activeOrder.availableRefundBalance)}
                        </strong>
                      </span>
                    </div>
                    {activeOrder.businessReturnPolicyText && (
                      <p className="text-xs text-neutral-500 bg-neutral-50 dark:bg-neutral-800/50 p-2.5 rounded-lg">
                        Store Policy: {activeOrder.businessReturnPolicyText}
                      </p>
                    )}
                    <div className="space-y-2">
                      {activeOrder.items.map((item) => {
                        const key = `${item.product}::${item.variantId || ''}`;
                        const qty = selectedQuantities[key] || 0;
                        return (
                          <div
                            key={key}
                            className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-3 ${
                              qty > 0
                                ? 'border-amber-500 bg-amber-500/5'
                                : 'border-neutral-200 dark:border-neutral-800'
                            }`}
                          >
                            <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-[200px]">
                              <input
                                type="checkbox"
                                disabled={!item.eligible}
                                checked={qty > 0}
                                onChange={() =>
                                  handleToggleItem(
                                    item.product,
                                    item.variantId,
                                    item.remainingReturnableQty
                                  )
                                }
                                className="mt-1 rounded"
                              />
                              <div>
                                <p className="text-sm font-semibold text-neutral-900 dark:text-white">
                                  {item.name}
                                  {item.variantName ? ` (${item.variantName})` : ''}
                                </p>
                                <p className="text-xs text-neutral-500">
                                  Ordered: {item.orderedQty} • Net item value:{' '}
                                  {formatCurrency(item.unitNetRefundEstimate)} / unit
                                  {item.returnDeadline
                                    ? ` • Return window: ${item.returnWindowDays}d`
                                    : ''}
                                </p>
                                {!item.eligible && item.ineligibleReason && (
                                  <p className="text-xs text-rose-600 dark:text-rose-400 mt-0.5">
                                    {INELIGIBLE_LABELS[item.ineligibleReason] ||
                                      item.ineligibleReason}
                                    {item.activeRequestRef ? ` (${item.activeRequestRef})` : ''}
                                  </p>
                                )}
                              </div>
                            </label>
                            {item.eligible && qty > 0 && (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-neutral-500">Qty:</span>
                                <select
                                  value={qty}
                                  onChange={(e) =>
                                    setSelectedQuantities((prev) => ({
                                      ...prev,
                                      [key]: Number(e.target.value),
                                    }))
                                  }
                                  className="px-2 py-1 rounded-lg text-xs bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                                >
                                  {Array.from(
                                    { length: item.remainingReturnableQty },
                                    (_, i) => i + 1
                                  ).map((n) => (
                                    <option key={n} value={n}>
                                      {n}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase text-neutral-600 dark:text-neutral-300">
                      3. Reason
                    </label>
                    <select
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                    >
                      {RETURN_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold uppercase text-neutral-600 dark:text-neutral-300">
                      Priority
                    </label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as any)}
                      className="w-full px-3 py-2.5 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold uppercase text-neutral-600 dark:text-neutral-300">
                    4. Detailed Description (min 10 chars)
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe the defect, missing item, mismatch, or quality concern clearly..."
                    className="w-full px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700"
                  />
                </div>

                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase text-neutral-600 dark:text-neutral-300 block">
                    5. Supporting Photos / Evidence (Optional, PNG/JPG/WEBP/PDF up to 10 MB)
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 cursor-pointer">
                      <Paperclip className="w-3.5 h-3.5" /> Upload Photos / Invoice
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,application/pdf"
                        multiple
                        className="hidden"
                        onChange={handleFileChange}
                      />
                    </label>
                    {pendingFiles.map((f, idx) => (
                      <span
                        key={`${f.fileName}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/10 text-amber-700 dark:text-amber-300 text-xs"
                      >
                        <FileText className="w-3 h-3" /> {f.fileName}
                        <button
                          type="button"
                          onClick={() =>
                            setPendingFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-neutral-200 dark:border-neutral-800">
                  <p className="text-xs text-neutral-600 dark:text-neutral-400">
                    Estimated Item Value:{' '}
                    <strong className="text-neutral-900 dark:text-white">
                      {formatCurrency(estimatedTotal)}
                    </strong>{' '}
                    (Refund requires merchant/admin verification)
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(false)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={creating}
                      className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-white hover:bg-amber-600 disabled:opacity-50"
                    >
                      {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      Submit Return Request
                    </button>
                  </div>
                </div>
              </>
            )}
          </form>
        </div>
      )}

      {detailLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
        </div>
      )}

      {selectedRequest && (
        <ReturnRequestDetailModal
          request={selectedRequest}
          viewerRole="customer"
          onClose={() => {
            setSelectedRequest(null);
            if (searchParams.has('requestId')) {
              const next = new URLSearchParams(searchParams);
              next.delete('requestId');
              setSearchParams(next, { replace: true });
            }
          }}
          onUpdated={(updated) => {
            setSelectedRequest(updated);
            loadRequests();
          }}
        />
      )}
    </div>
  );
};
