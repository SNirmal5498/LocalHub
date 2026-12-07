import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Package,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { ReturnRequest } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { ReturnRequestDetailModal } from '../../components/returns/ReturnRequestDetailModal.js';
import {
  RETURN_PRIORITY_STYLES,
  RETURN_REASONS,
  RETURN_STATUS_STYLES,
  RETURN_STATUSES,
} from '../../components/returns/returnStatusConfig.js';

export const BusinessReturnsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRequestId = searchParams.get('requestId') || '';

  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [businesses, setBusinesses] = useState<Array<{ _id: string; name: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [businessId, setBusinessId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [reasonFilter, setReasonFilter] = useState('');
  const [range, setRange] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [selectedRequest, setSelectedRequest] = useState<ReturnRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadReturns = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getMerchantReturnRequests({
        businessId: businessId || undefined,
        status: statusFilter || undefined,
        reason: reasonFilter || undefined,
        range: range || undefined,
        q: q || undefined,
        page,
        limit: 15,
      });
      if (res.success && res.data) {
        setRequests(res.data.requests || []);
        setBusinesses(res.data.businesses || []);
        setTotal(res.data.total || 0);
        setTotalPages(res.data.totalPages || 1);
      } else {
        setError(res.message || 'Failed to load store return requests.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load store return requests.');
    } finally {
      setLoading(false);
    }
  }, [businessId, statusFilter, reasonFilter, range, q, page]);

  useEffect(() => {
    loadReturns();
  }, [loadReturns]);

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-neutral-900 dark:text-white flex items-center gap-2.5">
          <RotateCcw className="w-6 h-6 text-amber-500" /> Store Returns & Refunds
        </h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
          Inspect customer return requests for your store, request info, approve or reject returns, confirm returned receipt, and track verified refunds.
        </p>
      </div>

      {/* Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(searchInput.trim());
        }}
        className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 grid grid-cols-1 md:grid-cols-5 gap-3"
      >
        <div className="relative md:col-span-2">
          <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search RET ref, order #, customer..."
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
        <select
          value={range}
          onChange={(e) => {
            setRange(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
        >
          <option value="">Any Time</option>
          <option value="7d">Last 7 Days</option>
          <option value="30d">Last 30 Days</option>
          <option value="90d">Last 90 Days</option>
        </select>
        {businesses.length > 1 && (
          <select
            value={businessId}
            onChange={(e) => {
              setBusinessId(e.target.value);
              setPage(1);
            }}
            className="md:col-span-2 px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
          >
            <option value="">All My Stores</option>
            {businesses.map((b) => (
              <option key={b._id} value={b._id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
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
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-10 text-center space-y-2">
          <Package className="w-10 h-10 text-neutral-400 mx-auto" />
          <h3 className="font-bold text-neutral-900 dark:text-white">No store return requests</h3>
          <p className="text-sm text-neutral-500">
            Customer return requests matching your active filters will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((ret) => (
            <div
              key={ret._id}
              onClick={() => openDetail(ret._id)}
              className="cursor-pointer rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:border-amber-500/50 transition p-5 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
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
                  {ret.customerName} • Order #{ret.orderNumber} ({ret.businessName})
                </p>
                <p className="text-xs text-neutral-500">
                  {ret.reason} • {ret.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                </p>
              </div>
              <div className="text-right space-y-1">
                <p className="text-sm font-bold text-neutral-900 dark:text-white">
                  {ret.refundedAmount > 0
                    ? `Refunded ${formatCurrency(ret.refundedAmount)}`
                    : `Item Value ${formatCurrency(ret.eligibleRefundAmount)}`}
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
            Page {page} of {totalPages} ({total} total)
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

      {detailLoading && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <Loader2 className="w-8 h-8 animate-spin text-amber-500" />
        </div>
      )}

      {selectedRequest && (
        <ReturnRequestDetailModal
          request={selectedRequest}
          viewerRole="merchant"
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
            loadReturns();
          }}
        />
      )}
    </div>
  );
};
