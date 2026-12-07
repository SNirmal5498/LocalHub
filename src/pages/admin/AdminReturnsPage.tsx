import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { ReturnRequest, SuperAdminReturnsListResponse } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { SuperAdminReturnDetailModal } from '../../components/admin/SuperAdminReturnDetailModal.js';
import {
  RETURN_PRIORITY_STYLES,
  RETURN_REASONS,
  RETURN_STATUS_STYLES,
  RETURN_STATUSES,
} from '../../components/returns/returnStatusConfig.js';

export const AdminReturnsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialRequestId = searchParams.get('requestId') || '';

  const [requests, setRequests] = useState<ReturnRequest[]>([]);
  const [stats, setStats] = useState<SuperAdminReturnsListResponse['stats'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [reasonFilter, setReasonFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [range, setRange] = useState('');
  const [disputeOnly, setDisputeOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  const [selectedRequest, setSelectedRequest] = useState<ReturnRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getSuperAdminReturnRequests({
        q: q || undefined,
        status: statusFilter || undefined,
        reason: reasonFilter || undefined,
        priority: priorityFilter || undefined,
        range: range || undefined,
        disputeOnly: disputeOnly || undefined,
        page,
        limit: 20,
      });
      if (res.success && res.data) {
        setRequests(res.data.requests || []);
        setStats(res.data.stats || null);
        setTotal(res.data.total || 0);
        setTotalPages(res.data.totalPages || 1);
      } else {
        setError(res.message || 'Failed to load returns & disputes.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load returns & disputes.');
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter, reasonFilter, priorityFilter, range, disputeOnly, page]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  const openDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const res = await api.getSuperAdminReturnDetail(id);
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
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-neutral-900 dark:text-white flex items-center gap-2.5">
            <RotateCcw className="w-6 h-6 text-amber-500" /> Returns & Disputes Management
          </h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400 mt-1">
            Platform-wide oversight of customer returns, escalated disputes, inspection evidence, and verified refund settlement.
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Requests', value: stats.total, accent: 'text-neutral-900 dark:text-white' },
            { label: 'Under Dispute', value: stats.underDispute, accent: 'text-orange-600' },
            { label: 'Returned to Store', value: stats.returnedToMerchant, accent: 'text-teal-600' },
            { label: 'Refund Processing', value: stats.refundProcessing, accent: 'text-violet-600' },
            { label: 'Refunded', value: stats.refunded, accent: 'text-emerald-600' },
            { label: 'Rejected / Closed', value: stats.rejected + stats.closed, accent: 'text-neutral-500' },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800"
            >
              <p className="text-[11px] font-semibold uppercase text-neutral-500">{kpi.label}</p>
              <p className={`text-2xl font-extrabold mt-1 ${kpi.accent}`}>{kpi.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Search & Filters */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(searchInput.trim());
        }}
        className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="relative md:col-span-2">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search RET ref, order #, customer, store, or dispute..."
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
            <option value="">All Categories / Reasons</option>
            {RETURN_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select
            value={priorityFilter}
            onChange={(e) => {
              setPriorityFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl text-sm bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
          >
            <option value="">All Priorities</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={range}
              onChange={(e) => {
                setRange(e.target.value);
                setPage(1);
              }}
              className="px-3 py-1.5 rounded-xl text-xs bg-neutral-50 dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700"
            >
              <option value="">All Time</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={disputeOnly}
                onChange={(e) => {
                  setDisputeOnly(e.target.checked);
                  setPage(1);
                }}
                className="rounded"
              />
              Escalated Disputes Only
            </label>
          </div>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-neutral-900 dark:bg-white text-white dark:text-neutral-900"
          >
            Apply Filters
          </button>
        </div>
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
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-10 text-center">
          <p className="text-sm text-neutral-500">No returns or disputes match the current filters.</p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-neutral-800/70 text-neutral-500 uppercase border-b border-neutral-200 dark:border-neutral-800">
              <tr>
                <th className="px-4 py-3">Return Ref / Order</th>
                <th className="px-4 py-3">Customer / Merchant</th>
                <th className="px-4 py-3">Reason & Items</th>
                <th className="px-4 py-3">Financials</th>
                <th className="px-4 py-3">Status & Priority</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {requests.map((ret) => (
                <tr
                  key={ret._id}
                  className="hover:bg-neutral-50/70 dark:hover:bg-neutral-800/40 cursor-pointer"
                  onClick={() => openDetail(ret._id)}
                >
                  <td className="px-4 py-3">
                    <div className="font-mono font-bold text-neutral-900 dark:text-white">
                      {ret.requestRef}
                    </div>
                    <div className="text-neutral-500">Order #{ret.orderNumber}</div>
                    {ret.linkedDisputeNumber && (
                      <div className="text-orange-600 font-mono text-[11px]">
                        {ret.linkedDisputeNumber}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-neutral-900 dark:text-white">
                      {ret.customerName}
                    </div>
                    <div className="text-neutral-500">
                      Store: {ret.businessName} ({ret.merchantName})
                    </div>
                  </td>
                  <td className="px-4 py-3 max-w-xs">
                    <div className="font-medium text-neutral-900 dark:text-white">{ret.reason}</div>
                    <div className="text-neutral-500 truncate">
                      {ret.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-neutral-900 dark:text-white">
                      Elig: {formatCurrency(ret.eligibleRefundAmount)}
                    </div>
                    <div className="text-emerald-600 dark:text-emerald-400">
                      Settled: {formatCurrency(ret.refundedAmount)}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5 items-center">
                      <span
                        className={`px-2 py-0.5 rounded-full font-semibold border ${
                          RETURN_STATUS_STYLES[ret.status] || RETURN_STATUS_STYLES.Requested
                        }`}
                      >
                        {ret.status}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full uppercase font-semibold text-[10px] ${
                          RETURN_PRIORITY_STYLES[ret.priority || 'medium']
                        }`}
                      >
                        {ret.priority}
                      </span>
                      {ret.disputeRaised && (
                        <ShieldAlert className="w-3.5 h-3.5 text-orange-500" />
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetail(ret._id);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-500/25"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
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
        <SuperAdminReturnDetailModal
          request={selectedRequest}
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
            loadList();
          }}
        />
      )}
    </div>
  );
};
