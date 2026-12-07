import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileClock,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  SuperAdminAuditLogDetailResponse,
  SuperAdminAuditLogRecord,
  SuperAdminAuditLogsListResponse,
} from '../../types/index.js';

function formatDate(val?: string | null) {
  if (!val) return '—';
  return new Date(val).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'medium' });
}

export const AdminAuditLogsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [data, setData] = useState<SuperAdminAuditLogsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [targetType, setTargetType] = useState('all');
  const [action, setAction] = useState('all');
  const [actorId, setActorId] = useState('all');
  const [range, setRange] = useState('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [page, setPage] = useState(1);

  const [selectedDetail, setSelectedDetail] = useState<SuperAdminAuditLogDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadLogs = useCallback(async () => {
    if (!isSuperAdmin) return;
    if (range === 'custom' && (!startDate || !endDate)) return;
    setLoading(true);
    setError(null);
    const res = await api.getSuperAdminAuditLogs({
      q: q || undefined,
      targetType,
      action,
      actorId,
      range,
      startDate: range === 'custom' ? startDate || undefined : undefined,
      endDate: range === 'custom' ? endDate || undefined : undefined,
      sort,
      page,
      limit: 25,
    });
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.message || 'Failed to load audit logs.');
    }
    setLoading(false);
  }, [isSuperAdmin, q, targetType, action, actorId, range, startDate, endDate, sort, page]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h2 className="font-bold text-base">SuperAdmin Authorization Required</h2>
        <p className="text-sm mt-1">
          Platform security and administrative audit trails are strictly limited to SuperAdmins.
        </p>
      </div>
    );
  }

  const openDetail = async (id: string) => {
    setDetailLoading(true);
    const res = await api.getSuperAdminAuditLogDetail(id);
    setDetailLoading(false);
    if (res.success && res.data) {
      setSelectedDetail(res.data);
    } else {
      setError(res.message || 'Unable to inspect audit event.');
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    setError(null);
    const res = await api.exportSuperAdminAuditLogsCsv({
      q: q || undefined,
      targetType,
      action,
      actorId,
      range,
      startDate: range === 'custom' ? startDate || undefined : undefined,
      endDate: range === 'custom' ? endDate || undefined : undefined,
      sort,
    });
    setExporting(false);
    if (!res.success) {
      setError(res.message || 'Failed to export audit logs CSV.');
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQ(searchInput.trim());
  };

  const resetFilters = () => {
    setSearchInput('');
    setQ('');
    setTargetType('all');
    setAction('all');
    setActorId('all');
    setRange('30d');
    setStartDate('');
    setEndDate('');
    setSort('newest');
    setPage(1);
  };

  const items: SuperAdminAuditLogRecord[] = data?.items || [];
  const pagination = data?.pagination;

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <FileClock className="w-6 h-6 text-sky-500" />
            Platform Audit Logs
          </h1>
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
            Append-only trail of administrative actions, financial mutations, moderation decisions, and platform configuration updates.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-neutral-800 text-xs font-semibold text-slate-700 dark:text-neutral-300">
            <Lock className="w-3.5 h-3.5 text-emerald-600" /> Read-Only Append Trail
          </span>
          <button
            type="button"
            disabled={loading || exporting}
            onClick={() => void handleExportCsv()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" /> {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="p-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-3">
        <form onSubmit={handleSearchSubmit} className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search event ID, administrator, entity ID, action, reason, or correlation ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-800 text-xs"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            Search
          </button>
          <button
            type="button"
            onClick={resetFilters}
            className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium"
          >
            Reset
          </button>
        </form>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
          <select
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
          >
            <option value="all">All Entity Types</option>
            {(data?.filterOptions.targetTypes || []).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
          >
            <option value="all">All Actions</option>
            {(data?.filterOptions.actions || []).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            value={actorId}
            onChange={(e) => {
              setActorId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
          >
            <option value="all">All Administrators</option>
            {(data?.filterOptions.admins || []).map((a) => (
              <option key={a._id} value={a._id}>
                {a.name} ({a.role})
              </option>
            ))}
          </select>

          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
          >
            <option value="today">Today</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="this_month">This Month</option>
            <option value="previous_month">Previous Month</option>
            <option value="all">All Time</option>
            <option value="custom">Custom Range</option>
          </select>

          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as 'newest' | 'oldest');
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="oldest">Sort: Oldest First</option>
          </select>
        </div>

        {range === 'custom' && (
          <div className="flex flex-wrap gap-3 pt-1">
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border text-xs"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border text-xs"
            />
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-xs">
          {error}
        </div>
      )}

      {/* Audit Events Table & Mobile Cards */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading audit events...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm text-slate-500">No audit log events match your current filters.</p>
          </div>
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 dark:bg-neutral-800/70 border-b text-[11px] uppercase text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Timestamp & Event ID</th>
                    <th className="py-3 px-4">Actor</th>
                    <th className="py-3 px-4">Action & Entity</th>
                    <th className="py-3 px-4">Reason / Summary</th>
                    <th className="py-3 px-4 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-neutral-800">
                  {items.map((log) => (
                    <tr key={log._id} className="hover:bg-slate-50/70 dark:hover:bg-neutral-800/40">
                      <td className="py-3 px-4 align-top">
                        <p className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {formatDate(log.createdAt)}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400 mt-0.5">{log.eventId}</p>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {log.actorName || log.actor}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {log.actorRole} {log.actorEmail ? `• ${log.actorEmail}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 align-top">
                        <span className="inline-block px-2 py-0.5 rounded bg-slate-100 dark:bg-neutral-800 font-mono font-bold text-slate-800 dark:text-neutral-200">
                          {log.action}
                        </span>
                        <p className="text-[11px] text-slate-500 mt-1">
                          {log.targetType} {log.targetId ? `• #${log.targetId}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 align-top max-w-sm">
                        <p className="text-slate-700 dark:text-neutral-300 line-clamp-2">
                          {log.reason || 'Recorded state mutation'}
                        </p>
                        {log.correlationId && (
                          <p className="font-mono text-[10px] text-slate-400 mt-0.5">
                            Corr: {log.correlationId.slice(0, 18)}...
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 align-top text-right">
                        <button
                          type="button"
                          disabled={detailLoading}
                          onClick={() => void openDetail(log._id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
                        >
                          <Eye className="w-3.5 h-3.5" /> Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:hidden divide-y divide-slate-100">
              {items.map((log) => (
                <div key={log._id} className="p-4 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-mono font-bold">{log.action}</span>
                    <span className="text-[11px] text-slate-400">{formatDate(log.createdAt)}</span>
                  </div>
                  <p className="text-slate-600">
                    {log.actorName || log.actor} ({log.actorRole}) &rarr; {log.targetType} {log.targetId}
                  </p>
                  {log.reason && <p className="text-slate-500">{log.reason}</p>}
                  <button
                    type="button"
                    onClick={() => void openDetail(log._id)}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold"
                  >
                    Inspect Event
                  </button>
                </div>
              ))}
            </div>

            {pagination && pagination.totalPages > 1 && (
              <div className="px-4 py-3 border-t flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={!pagination.hasPrevPage}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!pagination.hasNextPage}
                    onClick={() => setPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Audit Event Detail Modal */}
      {selectedDetail && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 bg-white dark:bg-neutral-900 border-b px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Audit Event: {selectedDetail.event.action}
                </h2>
                <p className="text-[11px] font-mono text-slate-400">
                  {selectedDetail.event.eventId} • {formatDate(selectedDetail.event.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <p className="text-slate-400">Administrator</p>
                  <p className="font-semibold">{selectedDetail.event.actorName || selectedDetail.event.actor}</p>
                  <p className="text-[11px] text-slate-500">{selectedDetail.event.actorEmail || '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400">Actor Role</p>
                  <p className="font-semibold uppercase">{selectedDetail.event.actorRole}</p>
                </div>
                <div>
                  <p className="text-slate-400">Target Entity</p>
                  <p className="font-semibold">{selectedDetail.event.targetType}</p>
                  <p className="font-mono text-[11px] text-slate-500 break-all">
                    {selectedDetail.event.targetId || '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Correlation ID</p>
                  <p className="font-mono text-[11px] break-all">
                    {selectedDetail.event.correlationId || '—'}
                  </p>
                </div>
              </div>

              {selectedDetail.event.reason && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-neutral-800 border border-slate-200">
                  <p className="font-semibold text-slate-500 mb-0.5">Reason / Note</p>
                  <p className="text-slate-900 dark:text-white">{selectedDetail.event.reason}</p>
                </div>
              )}

              {(selectedDetail.event.previousValue !== undefined ||
                selectedDetail.event.newValue !== undefined) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="p-3 rounded-xl border border-rose-200/70 bg-rose-50/40 dark:bg-rose-950/20">
                    <p className="font-bold text-rose-800 dark:text-rose-300 mb-1">Previous Value</p>
                    <pre className="text-[11px] overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(selectedDetail.event.previousValue ?? null, null, 2)}
                    </pre>
                  </div>
                  <div className="p-3 rounded-xl border border-emerald-200/70 bg-emerald-50/40 dark:bg-emerald-950/20">
                    <p className="font-bold text-emerald-800 dark:text-emerald-300 mb-1">New Value</p>
                    <pre className="text-[11px] overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(selectedDetail.event.newValue ?? null, null, 2)}
                    </pre>
                  </div>
                </div>
              )}

              <div className="p-3 rounded-xl border border-slate-200 dark:border-neutral-800 bg-slate-50/50 dark:bg-neutral-800/40">
                <p className="font-bold text-slate-600 mb-1">Sanitized Metadata Payload</p>
                <pre className="text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(selectedDetail.event.details || {}, null, 2)}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
