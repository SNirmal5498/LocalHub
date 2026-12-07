import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  LifeBuoy,
  RefreshCw,
  Search,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import type {
  SuperAdminSupportTicketsListResponse,
  SupportTicket,
} from '../../types/index.js';
import { SuperAdminSupportTicketDetailModal } from '../../components/admin/SuperAdminSupportTicketDetailModal.js';
import {
  SUPPORT_CATEGORY_LABELS,
  SUPPORT_PRIORITY_STYLE,
  SUPPORT_STATUS_STYLE,
} from '../../components/support/SupportTicketsWorkspace.js';

export const AdminSupportTicketsPage: React.FC = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const isSuperAdmin = user?.role === 'superadmin';

  const [data, setData] = useState<SuperAdminSupportTicketsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [category, setCategory] = useState('all');
  const [priority, setPriority] = useState('all');
  const [assignedAdmin, setAssignedAdmin] = useState('all');
  const [createdByRole, setCreatedByRole] = useState('all');
  const [range, setRange] = useState('all');
  const [page, setPage] = useState(1);

  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);

  const loadTickets = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setError(null);
    const res = await api.getSuperAdminSupportTickets({
      q: q || undefined,
      status,
      category,
      priority,
      assignedAdmin,
      createdByRole,
      range,
      page,
      limit: 15,
    });
    if (res?.success && res.data) {
      setData(res.data);
    } else {
      setError(res?.message || 'Failed to load support tickets.');
    }
    setLoading(false);
  }, [assignedAdmin, category, createdByRole, isSuperAdmin, page, priority, q, range, status]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    const deepId = searchParams.get('ticketId');
    if (deepId && isSuperAdmin) {
      void (async () => {
        const res = await api.getSuperAdminSupportTicketDetail(deepId);
        if (res?.success && res.data?.ticket) {
          setSelectedTicket(res.data.ticket);
        }
        searchParams.delete('ticketId');
        setSearchParams(searchParams, { replace: true });
      })();
    }
  }, [isSuperAdmin, searchParams, setSearchParams]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h2 className="font-bold text-base">SuperAdmin Access Required</h2>
        <p className="text-sm mt-1">
          Marketplace support ticket administration is restricted to verified SuperAdmins.
        </p>
      </div>
    );
  }

  const summary = data?.summary;
  const items = data?.items || [];
  const pagination = data?.pagination;
  const adminOptions = data?.filterOptions?.admins || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-white tracking-tight flex items-center gap-2">
            <LifeBuoy className="w-6 h-6 text-sky-500" />
            Support Tickets Management
          </h1>
          <p className="text-sm text-neutral-500 mt-1">
            Triage customer and merchant support tickets, assign administrators, track SLAs, and record audited resolutions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadTickets()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-bold hover:bg-neutral-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        {[
          { label: 'Total Tickets', val: summary?.totalTickets ?? 0, tone: '' },
          { label: 'Open', val: summary?.openTickets ?? 0, tone: 'border-rose-200 bg-rose-50/40 text-rose-800 dark:bg-rose-950/20 dark:text-rose-300' },
          { label: 'In Progress', val: summary?.inProgressTickets ?? 0, tone: 'border-blue-200 bg-blue-50/40 text-blue-800 dark:bg-blue-950/20 dark:text-blue-300' },
          { label: 'Waiting User', val: summary?.waitingCustomerTickets ?? 0, tone: 'border-amber-200 bg-amber-50/40 text-amber-800 dark:bg-amber-950/20 dark:text-amber-300' },
          { label: 'Resolved', val: summary?.resolvedTickets ?? 0, tone: 'border-emerald-200 bg-emerald-50/40 text-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-300' },
          { label: 'Closed', val: summary?.closedTickets ?? 0, tone: '' },
        ].map(kpi => (
          <div
            key={kpi.label}
            className={`rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 ${kpi.tone}`}
          >
            <p className="text-xs font-semibold opacity-75">{kpi.label}</p>
            <p className="text-2xl font-bold mt-1 tabular-nums">{kpi.val}</p>
          </div>
        ))}
      </div>

      {/* Filters */}
      <form
        onSubmit={e => {
          e.preventDefault();
          setPage(1);
          setQ(searchInput.trim());
        }}
        className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3"
      >
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search ticket ref (SUP-...), subject, user name/email, or order #..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950 text-xs"
            />
          </div>

          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-neutral-900 text-white text-xs font-bold"
          >
            Search
          </button>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-6 gap-2.5 text-xs">
          <select
            value={status}
            onChange={e => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">All Statuses</option>
            <option value="Open">Open</option>
            <option value="In Progress">In Progress</option>
            <option value="Waiting for Customer">Waiting for Customer</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>

          <select
            value={priority}
            onChange={e => {
              setPriority(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">All Priorities</option>
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={category}
            onChange={e => {
              setCategory(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">All Categories</option>
            {Object.entries(SUPPORT_CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>

          <select
            value={createdByRole}
            onChange={e => {
              setCreatedByRole(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">Customer &amp; Merchant</option>
            <option value="customer">Customer Only</option>
            <option value="merchant">Merchant Only</option>
          </select>

          <select
            value={assignedAdmin}
            onChange={e => {
              setAssignedAdmin(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">Any Assignee</option>
            <option value="mine">Assigned to Me</option>
            <option value="unassigned">Unassigned</option>
            {adminOptions.map(a => (
              <option key={a._id} value={a._id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            value={range}
            onChange={e => {
              setRange(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-950"
          >
            <option value="all">All Time</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
          </select>
        </div>
      </form>

      {/* Tickets Table */}
      <div className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
        {error ? (
          <div className="p-8 text-center text-sm text-rose-600">{error}</div>
        ) : loading ? (
          <div className="p-12 text-center text-sm text-neutral-500">
            Loading support tickets...
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center text-sm text-neutral-500">
            No support tickets matched the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-neutral-50 dark:bg-neutral-950/60 border-b border-neutral-200 dark:border-neutral-800 text-neutral-500 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4">Ticket</th>
                  <th className="py-3 px-4">Requester</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Assigned</th>
                  <th className="py-3 px-4">Updated</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {items.map(t => (
                  <tr
                    key={t._id}
                    className="hover:bg-neutral-50 dark:hover:bg-neutral-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <span className="font-mono font-bold text-amber-600 block">
                        {t.ticketRef}
                      </span>
                      <span className="font-semibold text-neutral-900 dark:text-white line-clamp-1">
                        {t.subject}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span className="font-medium text-neutral-800 dark:text-neutral-200 block">
                        {t.creatorDisplayName}
                      </span>
                      <span className="text-[10px] uppercase text-neutral-400">
                        {t.createdByRole}
                        {t.relatedOrderNumber ? ` · #${t.relatedOrderNumber}` : ''}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-neutral-600 dark:text-neutral-300">
                      {SUPPORT_CATEGORY_LABELS[t.category]}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          SUPPORT_PRIORITY_STYLE[t.priority]
                        }`}
                      >
                        {t.priority}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          SUPPORT_STATUS_STYLE[t.status]
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-neutral-600 dark:text-neutral-300">
                      {t.assignedAdminName || 'Unassigned'}
                    </td>
                    <td className="py-3 px-4 text-neutral-500">
                      {new Date(t.lastActivityAt || t.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedTicket(t)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-neutral-900 hover:bg-neutral-800 text-white text-[11px] font-bold"
                      >
                        <Eye className="w-3.5 h-3.5" /> Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {pagination && pagination.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs">
            <span className="text-neutral-500">
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} tickets)
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!pagination.hasPrevPage}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage}
                onClick={() => setPage(p => p + 1)}
                className="p-1.5 rounded-lg border disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {selectedTicket && (
        <SuperAdminSupportTicketDetailModal
          ticket={selectedTicket}
          admins={adminOptions}
          onClose={() => setSelectedTicket(null)}
          onUpdated={updated => {
            setSelectedTicket(updated);
            void loadTickets();
          }}
        />
      )}
    </div>
  );
};
