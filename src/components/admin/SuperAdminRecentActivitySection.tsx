import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  ShieldAlert,
  ShoppingBag,
  Store,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  SuperAdminActivityData,
  SuperAdminActivitySection,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';

interface SuperAdminRecentActivitySectionProps {
  activity: SuperAdminActivityData | null;
  loading: boolean;
  activeSection: SuperAdminActivitySection;
  page: number;
  onChangeSection: (section: SuperAdminActivitySection) => void;
  onChangePage: (page: number) => void;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusPillClass(status: string): string {
  const s = String(status || '').toLowerCase();
  if (['completed', 'active', 'paid', 'collection_confirmed'].includes(s)) {
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300';
  }
  if (['pending', 'under_review', 'pending_collection', 'accepted', 'preparing', 'ready'].includes(s)) {
    return 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300';
  }
  if (['cancelled', 'rejected', 'failed', 'suspended', 'disabled'].includes(s)) {
    return 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300';
  }
  return 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300';
}

export const SuperAdminRecentActivitySection: React.FC<
  SuperAdminRecentActivitySectionProps
> = ({ activity, loading, activeSection, page, onChangeSection, onChangePage }) => {
  const tabs: Array<{ id: SuperAdminActivitySection; label: string }> = [
    { id: 'all', label: 'Overview (All)' },
    { id: 'orders', label: 'Recent Orders' },
    { id: 'approvals', label: 'Pending Approvals' },
    { id: 'payments', label: 'Payment Activity' },
    { id: 'customers', label: 'New Customers' },
    { id: 'merchants', label: 'New Merchants' },
    { id: 'audit', label: 'Platform Audit Log' },
  ];

  const activePagination =
    activeSection === 'orders'
      ? activity?.recentOrders.pagination
      : activeSection === 'approvals'
        ? activity?.pendingApprovals.pagination
        : activeSection === 'payments'
          ? activity?.recentPayments.pagination
          : activeSection === 'customers'
            ? activity?.recentCustomers.pagination
            : activeSection === 'merchants'
              ? activity?.recentMerchants.pagination
              : activeSection === 'audit'
                ? activity?.recentPlatformActivity.pagination
                : null;

  const showSection = (s: SuperAdminActivitySection) =>
    activeSection === 'all' || activeSection === s;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-sky-500" />
            Recent Platform Activity & Moderation Queues
          </h2>
          <p className="text-xs text-neutral-500">
            Privacy-sanitized recent orders, signups, vendor approvals, payment events, and SuperAdmin audit entries
          </p>
        </div>

        {activeSection !== 'all' && activePagination && (
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              disabled={!activePagination.hasPrevPage || loading}
              onClick={() => onChangePage(Math.max(1, page - 1))}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-40 flex items-center gap-1 font-semibold"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <span className="text-neutral-500 tabular-nums">
              Page {activePagination.page} of {activePagination.totalPages} ({activePagination.total})
            </span>
            <button
              type="button"
              disabled={!activePagination.hasNextPage || loading}
              onClick={() => onChangePage(page + 1)}
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 disabled:opacity-40 flex items-center gap-1 font-semibold"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Section Filter Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 rounded-2xl p-1.5 shadow-2xs">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChangeSection(tab.id)}
            className={`px-3 py-1.5 text-xs rounded-xl font-medium transition-colors ${
              activeSection === tab.id
                ? 'bg-sky-600 text-white font-bold shadow-xs'
                : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && !activity ? (
        <div className="py-12 text-center text-xs text-neutral-400 bg-white dark:bg-neutral-900 rounded-3xl border border-neutral-200/80 dark:border-neutral-800">
          Loading platform activity feeds...
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 ${
            activeSection === 'all' ? 'lg:grid-cols-2' : ''
          } gap-6`}
        >
          {/* 1. Recent Orders */}
          {showSection('orders') && (
            <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-sky-500" />
                  Recent Orders
                  <span className="text-[11px] font-medium text-neutral-400">
                    ({activity?.recentOrders.pagination.total || 0})
                  </span>
                </h3>
                <Link
                  to="/admin/orders"
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1"
                >
                  Manage Orders <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {activity && activity.recentOrders.items.length > 0 ? (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {activity.recentOrders.items.map((ord) => (
                    <div key={ord._id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          #{ord.orderNumber} · {ord.businessName}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          {ord.customerLabel} · {ord.paymentMethod.toUpperCase()} ·{' '}
                          {formatShortDate(ord.createdAt)}
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums">
                          {formatCurrency(ord.totalAmount)}
                        </div>
                        <div className="flex items-center justify-end gap-1">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusPillClass(
                              ord.orderStatus
                            )}`}
                          >
                            {ord.orderStatus}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusPillClass(
                              ord.paymentStatus
                            )}`}
                          >
                            {ord.paymentStatus}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400 py-6 text-center">No recent orders found.</p>
              )}
            </div>
          )}

          {/* 2. Pending Merchant Approval Requests */}
          {showSection('approvals') && (
            <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-500" />
                  Pending Merchant Approvals
                  <span className="text-[11px] font-medium text-neutral-400">
                    ({activity?.pendingApprovals.pagination.total || 0})
                  </span>
                </h3>
                <Link
                  to="/admin/businesses?status=pending"
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1"
                >
                  Approval Queue <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {activity && activity.pendingApprovals.items.length > 0 ? (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {activity.pendingApprovals.items.map((biz) => (
                    <div key={biz._id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {biz.name}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          {biz.category} {biz.city ? `· ${biz.city}` : ''} ·{' '}
                          {formatShortDate(biz.submittedAt || biz.createdAt)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${statusPillClass(
                            biz.status
                          )}`}
                        >
                          {biz.status.replace('_', ' ')}
                        </span>
                        <Link
                          to={`/admin/businesses/${biz._id}`}
                          className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-bold transition-colors"
                        >
                          Review
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400 py-6 text-center">
                  No pending business approvals awaiting moderation.
                </p>
              )}
            </div>
          )}

          {/* 3. Recent Payment Activity */}
          {showSection('payments') && (
            <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-emerald-500" />
                  Recent Payment Activity
                  <span className="text-[11px] font-medium text-neutral-400">
                    ({activity?.recentPayments.pagination.total || 0})
                  </span>
                </h3>
                <Link
                  to="/admin/refunds"
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1"
                >
                  Refunds & Pay <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {activity && activity.recentPayments.items.length > 0 ? (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {activity.recentPayments.items.map((p) => (
                    <div key={p._id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          #{p.orderNumber} · {p.businessName}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          Method: {p.paymentMethod.toUpperCase()} · {formatShortDate(p.activityAt)}
                        </p>
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums">
                          {formatCurrency(p.totalAmount)}
                          {p.refundedAmount > 0 && (
                            <span className="text-[10px] text-rose-500 ml-1">
                              (-{formatCurrency(p.refundedAmount)})
                            </span>
                          )}
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusPillClass(
                            p.paymentStatus
                          )}`}
                        >
                          {p.paymentStatus}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400 py-6 text-center">
                  No verified payment activity in selected range.
                </p>
              )}
            </div>
          )}

          {/* 4. Recently Registered Customers */}
          {showSection('customers') && (
            <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-purple-500" />
                  Recently Registered Customers
                  <span className="text-[11px] font-medium text-neutral-400">
                    ({activity?.recentCustomers.pagination.total || 0})
                  </span>
                </h3>
                <Link
                  to="/admin/users?role=customer"
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1"
                >
                  Customers <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {activity && activity.recentCustomers.items.length > 0 ? (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {activity.recentCustomers.items.map((cust) => (
                    <div key={cust._id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {cust.name}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          {cust.maskedEmail} · Joined {formatShortDate(cust.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize shrink-0 ${statusPillClass(
                          cust.status
                        )}`}
                      >
                        {cust.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400 py-6 text-center">
                  No new customer registrations found.
                </p>
              )}
            </div>
          )}

          {/* 5. Recently Registered Merchants */}
          {showSection('merchants') && (
            <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-indigo-500" />
                  Recently Registered Merchants
                  <span className="text-[11px] font-medium text-neutral-400">
                    ({activity?.recentMerchants.pagination.total || 0})
                  </span>
                </h3>
                <Link
                  to="/admin/users?role=owner"
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1"
                >
                  Merchants <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {activity && activity.recentMerchants.items.length > 0 ? (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {activity.recentMerchants.items.map((m) => (
                    <div key={m._id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {m.name}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          {m.maskedEmail} · {m.storeCount} store{m.storeCount === 1 ? '' : 's'} ·{' '}
                          {formatShortDate(m.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize shrink-0 ${statusPillClass(
                          m.status
                        )}`}
                      >
                        {m.status}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400 py-6 text-center">
                  No new merchant registrations found.
                </p>
              )}
            </div>
          )}

          {/* 6. Recent Platform Activity (AuditLog) */}
          {showSection('audit') && (
            <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Store className="w-4 h-4 text-rose-500" />
                  Recent Platform Audit Activity
                  <span className="text-[11px] font-medium text-neutral-400">
                    ({activity?.recentPlatformActivity.pagination.total || 0})
                  </span>
                </h3>
                <Link
                  to="/admin/settings"
                  className="text-xs font-semibold text-sky-600 hover:text-sky-700 dark:text-sky-400 flex items-center gap-1"
                >
                  Full Audit Logs <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
              {activity && activity.recentPlatformActivity.items.length > 0 ? (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {activity.recentPlatformActivity.items.map((log) => (
                    <div key={log._id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                          {log.action}
                        </p>
                        <p className="text-[11px] text-neutral-500 truncate">
                          Target: {log.targetType} ({log.targetId || 'global'}) · By{' '}
                          {log.actorRole} {log.actorEmailMasked ? `(${log.actorEmailMasked})` : ''}
                        </p>
                      </div>
                      <span className="text-[11px] text-neutral-400 shrink-0 tabular-nums">
                        {formatShortDate(log.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400 py-6 text-center">
                  No platform audit events recorded in selected window.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
