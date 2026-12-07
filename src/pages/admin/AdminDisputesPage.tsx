import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Eye,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  DisputeDetailResponse,
  DisputeRecord,
  DisputeStatus,
  SuperAdminDisputesListResponse,
} from '../../types/index.js';
import { SuperAdminDisputeDetailModal } from '../../components/admin/SuperAdminDisputeDetailModal.js';

const STATUS_BADGE: Record<DisputeStatus, string> = {
  open: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300',
  under_review: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300',
  awaiting_customer: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300',
  awaiting_merchant: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300',
  resolved: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300',
  rejected: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-neutral-800 dark:text-neutral-300',
  closed: 'bg-slate-200 text-slate-800 border-slate-300 dark:bg-neutral-800 dark:text-neutral-300',
};

function formatDate(val?: string | null) {
  if (!val) return '—';
  return new Date(val).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const AdminDisputesPage: React.FC = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [data, setData] = useState<SuperAdminDisputesListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [q, setQ] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('all');
  const [priority, setPriority] = useState('all');
  const [assignedAdmin, setAssignedAdmin] = useState('all');
  const [businessId, setBusinessId] = useState('all');
  const [range, setRange] = useState('all');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  const [selectedDetail, setSelectedDetail] = useState<DisputeDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const isSuperAdmin = user?.role === 'superadmin';

  const loadDisputes = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setError(null);
    const res = await api.getSuperAdminDisputes({
      q: q || undefined,
      status,
      category,
      priority,
      assignedAdmin,
      businessId,
      range,
      sort,
      page,
      limit: 15,
    });
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.message || 'Failed to load marketplace disputes.');
    }
    setLoading(false);
  }, [isSuperAdmin, q, status, category, priority, assignedAdmin, businessId, range, sort, page]);

  useEffect(() => {
    void loadDisputes();
  }, [loadDisputes]);

  const openDetail = useCallback(async (disputeId: string) => {
    setDetailLoading(true);
    const res = await api.getSuperAdminDisputeDetail(disputeId);
    setDetailLoading(false);
    if (res.success && res.data) {
      setSelectedDetail(res.data);
    } else {
      setError(res.message || 'Unable to load dispute details.');
    }
  }, []);

  useEffect(() => {
    const deepId = searchParams.get('disputeId');
    if (deepId && isSuperAdmin) {
      void openDetail(deepId);
      searchParams.delete('disputeId');
      setSearchParams(searchParams, { replace: true });
    }
  }, [searchParams, setSearchParams, openDetail, isSuperAdmin]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h2 className="font-bold text-base">SuperAdmin Access Required</h2>
        <p className="text-sm mt-1">
          Order disputes and private investigation records are restricted to platform SuperAdmins.
        </p>
      </div>
    );
  }

  const summary = data?.summary;
  const items: DisputeRecord[] = data?.items || [];
  const pagination = data?.pagination;
  const adminOptions = data?.filterOptions?.admins || [];
  const businessOptions = data?.filterOptions?.businesses || [];

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQ(searchInput.trim());
  };

  const resetFilters = () => {
    setSearchInput('');
    setQ('');
    setStatus('all');
    setCategory('all');
    setPriority('all');
    setAssignedAdmin('all');
    setBusinessId('all');
    setRange('all');
    setSort('newest');
    setPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            Disputes & Escalations Management
          </h1>
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
            Investigate customer and merchant order complaints, request supporting evidence, document findings, and coordinate verified resolutions.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDisputes()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500">Total Disputes</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summary?.totalDisputes ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-rose-200/80 bg-rose-50/40 dark:bg-rose-950/20 p-4">
          <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">Open</p>
          <p className="text-2xl font-bold text-rose-800 dark:text-rose-200 mt-1 tabular-nums">
            {summary?.openDisputes ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-blue-200/80 bg-blue-50/40 dark:bg-blue-950/20 p-4">
          <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Under Review</p>
          <p className="text-2xl font-bold text-blue-800 dark:text-blue-200 mt-1 tabular-nums">
            {summary?.underReviewDisputes ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 dark:bg-amber-950/20 p-4">
          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Awaiting Info</p>
          <p className="text-2xl font-bold text-amber-800 dark:text-amber-200 mt-1 tabular-nums">
            {summary?.awaitingParticipantDisputes ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Resolved</p>
          <p className="text-2xl font-bold text-emerald-800 dark:text-emerald-200 mt-1 tabular-nums">
            {summary?.resolvedDisputes ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500">Unassigned Active</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summary?.unassignedActiveDisputes ?? 0}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-4">
        <form onSubmit={handleSearch} className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search dispute #, order #, customer, merchant, business, or subject..."
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-800 text-sm"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:opacity-90"
          >
            Search
          </button>
          <button
            type="button"
            onClick={resetFilters}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 text-sm font-medium"
          >
            Reset
          </button>
        </form>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Statuses</option>
            <option value="active">All Active</option>
            <option value="open">Open</option>
            <option value="under_review">Under Review</option>
            <option value="awaiting_customer">Awaiting Customer</option>
            <option value="awaiting_merchant">Awaiting Merchant</option>
            <option value="resolved">Resolved</option>
            <option value="rejected">Rejected</option>
            <option value="closed">Closed</option>
          </select>

          <select
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Categories</option>
            <option value="product_not_received">Product Not Received</option>
            <option value="incorrect_or_damaged">Incorrect or Damaged</option>
            <option value="order_cancellation_issue">Order Cancellation Issue</option>
            <option value="refund_not_received">Refund Not Received</option>
            <option value="payment_issue">Payment Issue</option>
            <option value="merchant_customer_complaint">Merchant / Customer Complaint</option>
            <option value="other">Other</option>
          </select>

          <select
            value={priority}
            onChange={(e) => {
              setPriority(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={assignedAdmin}
            onChange={(e) => {
              setAssignedAdmin(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Assignees</option>
            <option value="mine">Assigned to Me</option>
            <option value="unassigned">Unassigned Only</option>
            {adminOptions.map((a) => (
              <option key={a._id} value={a._id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            value={businessId}
            onChange={(e) => {
              setBusinessId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="all">All Businesses</option>
            {businessOptions.map((b) => (
              <option key={b._id} value={b._id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
          >
            <option value="newest">Sort: Newest</option>
            <option value="last_activity">Sort: Recent Activity</option>
            <option value="oldest">Sort: Oldest</option>
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {/* Disputes Table & Mobile Cards */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading disputes...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <ShieldAlert className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-600 dark:text-neutral-300">
              No disputes match your current filters.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-neutral-800/70 border-b border-slate-200 dark:border-neutral-800 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Dispute & Order</th>
                    <th className="py-3 px-4 font-semibold">Parties</th>
                    <th className="py-3 px-4 font-semibold">Category & Issue</th>
                    <th className="py-3 px-4 font-semibold">Assignee & Status</th>
                    <th className="py-3 px-4 font-semibold">Updated</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-neutral-800 text-sm">
                  {items.map((item) => (
                    <tr
                      key={item._id}
                      className="hover:bg-slate-50/70 dark:hover:bg-neutral-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                          {item.disputeNumber}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">Order #{item.orderNumber}</p>
                        <p className="text-[11px] text-slate-400">
                          ₹{Number(item.orderTotalAtFiling || 0).toFixed(2)} •{' '}
                          {item.paymentMethod || '—'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-xs">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {item.customerName}
                        </p>
                        <p className="text-slate-500 mt-0.5">
                          vs {item.businessName} ({item.merchantName})
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top max-w-xs">
                        <span className="text-[11px] font-semibold uppercase text-slate-500">
                          {item.category.replace(/_/g, ' ')}
                        </span>
                        <p className="font-medium text-slate-900 dark:text-white text-xs mt-0.5 truncate">
                          {item.subject}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top space-y-1">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
                            STATUS_BADGE[item.status]
                          }`}
                        >
                          {item.status.replace(/_/g, ' ')}
                        </span>
                        <p className="text-[11px] text-slate-500">
                          {item.assignedAdminName || 'Unassigned'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top text-xs text-slate-500 whitespace-nowrap">
                        {formatDate(item.lastActivityAt || item.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right">
                        <button
                          type="button"
                          disabled={detailLoading}
                          onClick={() => void openDetail(item._id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" /> Investigate
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:hidden divide-y divide-slate-100 dark:divide-neutral-800">
              {items.map((item) => (
                <div key={item._id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-bold text-slate-900 dark:text-white">
                        {item.disputeNumber}
                      </p>
                      <p className="text-xs text-slate-500">
                        Order #{item.orderNumber} • {item.customerName} vs {item.businessName}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${
                        STATUS_BADGE[item.status]
                      }`}
                    >
                      {item.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <p className="text-xs font-medium text-slate-800 dark:text-neutral-200">{item.subject}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-400">
                      {formatDate(item.lastActivityAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void openDetail(item._id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                    >
                      Investigate
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {pagination && pagination.totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-between text-xs text-slate-600">
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} disputes)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!pagination.hasPrevPage}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!pagination.hasNextPage}
                    onClick={() => setPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {selectedDetail && (
        <SuperAdminDisputeDetailModal
          detail={selectedDetail}
          admins={adminOptions}
          onClose={() => setSelectedDetail(null)}
          onUpdated={(nextDetail) => {
            setSelectedDetail(nextDetail);
            void loadDisputes();
          }}
        />
      )}
    </div>
  );
};
