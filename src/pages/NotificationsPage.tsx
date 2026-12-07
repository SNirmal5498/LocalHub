import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  MessageSquare,
  PackageCheck,
  Radio,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Star,
  Trash2,
} from 'lucide-react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.js';
import { useNotifications } from '../context/NotificationContext.js';
import { Notification, PaginationMeta } from '../types/index.js';
import {
  resolveNotificationOrderId,
  resolveNotificationTargetRoute,
} from '../utils/notificationLinks.js';

function getNotificationIcon(type: string) {
  switch (type) {
    case 'order':
      return <ShoppingBag className="w-4 h-4 text-amber-500" />;
    case 'inventory':
      return <AlertTriangle className="w-4 h-4 text-orange-500" />;
    case 'review':
      return <Star className="w-4 h-4 text-yellow-500" />;
    case 'message':
      return <MessageSquare className="w-4 h-4 text-sky-500" />;
    case 'account':
      return <ShieldCheck className="w-4 h-4 text-emerald-500" />;
    default:
      return <PackageCheck className="w-4 h-4 text-neutral-500" />;
  }
}

export const NotificationsPage: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const {
    unreadCount: contextUnreadCount,
    realtimeConnected,
    markAsRead,
    markAllAsRead,
    deleteNotification,
  } = useNotifications();

  const [filter, setFilter] = useState<'all' | 'unread' | 'order'>('all');
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getNotifications({ page, limit: 15, filter });
      if (res.success && Array.isArray(res.data)) {
        setItems(res.data);
        setUnreadCount(
          typeof res.unreadCount === 'number' ? res.unreadCount : contextUnreadCount
        );
        setPagination(res.pagination || null);
      } else {
        setError(res.message || 'Unable to load notifications.');
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [page, filter, contextUnreadCount]);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const handleOpenNotification = async (notif: Notification) => {
    if (!notif.isRead) {
      setBusyId(notif._id);
      try {
        await markAsRead(notif._id);
        setItems(prev => prev.map(n => (n._id === notif._id ? { ...n, isRead: true } : n)));
        setUnreadCount(prev => Math.max(0, prev - 1));
      } finally {
        setBusyId(null);
      }
    }
    const target = resolveNotificationTargetRoute(notif, user?.role);
    if (target) {
      navigate(target);
    }
  };

  const handleMarkSingleRead = async (notif: Notification) => {
    if (notif.isRead) return;
    setBusyId(notif._id);
    try {
      await markAsRead(notif._id);
      setItems(prev => prev.map(n => (n._id === notif._id ? { ...n, isRead: true } : n)));
      setUnreadCount(prev => Math.max(0, prev - 1));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (notif: Notification) => {
    setBusyId(notif._id);
    try {
      await deleteNotification(notif._id);
      setItems(prev => prev.filter(n => n._id !== notif._id));
      if (!notif.isRead) {
        setUnreadCount(prev => Math.max(0, prev - 1));
      }
      if (items.length === 1 && page > 1) {
        setPage(p => Math.max(1, p - 1));
      } else {
        void loadPage();
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAll = async () => {
    await markAllAsRead();
    setItems(prev => prev.map(n => ({ ...n, isRead: true })));
    setUnreadCount(0);
    if (filter === 'unread') {
      void loadPage();
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Bell className="w-6 h-6 text-amber-500" />
            Notifications
          </h1>
          <div className="flex flex-wrap items-center gap-2.5 mt-1 text-xs text-neutral-500">
            <span>
              {unreadCount > 0 ? `${unreadCount} unread notification(s)` : 'All notifications read'}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
              <Radio
                className={`w-3 h-3 ${realtimeConnected ? 'text-emerald-500' : 'text-amber-500'}`}
              />
              {realtimeConnected ? 'Live stream active' : 'Auto-sync fallback (15s)'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void handleMarkAll()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-bold transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              Mark all read
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadPage()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold hover:bg-neutral-50 dark:hover:bg-neutral-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: 'all' as const, label: 'All Alerts' },
          { key: 'unread' as const, label: 'Unread Only' },
          { key: 'order' as const, label: 'Order Notifications' },
        ].map(tab => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setFilter(tab.key);
              setPage(1);
            }}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
              filter === tab.key
                ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-amber-500/50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* List Card */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden shadow-xs">
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-neutral-500">
            <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
            <p className="text-xs font-medium">Loading notifications...</p>
          </div>
        ) : error ? (
          <div className="py-14 px-6 flex flex-col items-center justify-center gap-3 text-center">
            <AlertCircle className="w-7 h-7 text-rose-500" />
            <p className="text-sm font-semibold text-neutral-900 dark:text-white">{error}</p>
            <button
              type="button"
              onClick={() => void loadPage()}
              className="px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 text-xs font-bold"
            >
              Try Again
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-2">
            <Bell className="w-8 h-8 text-neutral-300 dark:text-neutral-700 mx-auto" />
            <p className="text-sm font-bold text-neutral-800 dark:text-neutral-200">
              {filter === 'unread' ? 'No unread notifications' : 'No notifications found'}
            </p>
            <p className="text-xs text-neutral-500">
              Verified order status transitions, cancellations, and payment updates will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {items.map(notif => {
              const targetRoute = resolveNotificationTargetRoute(notif, user?.role);
              const hasOrder = Boolean(resolveNotificationOrderId(notif));
              return (
                <div
                  key={notif._id}
                  className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 transition-colors ${
                    !notif.isRead ? 'bg-amber-50/50 dark:bg-amber-950/15' : ''
                  }`}
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="mt-0.5 p-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 shrink-0">
                      {getNotificationIcon(notif.type)}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {!notif.isRead && (
                          <span
                            className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                            title="Unread"
                          />
                        )}
                        <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                          {notif.title}
                        </h3>
                        {notif.recipientRole && notif.recipientRole !== 'general' && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-neutral-100 dark:bg-neutral-800 text-neutral-500">
                            {notif.recipientRole}
                          </span>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                        {notif.message}
                      </p>
                      <p className="text-[11px] text-neutral-400">
                        {new Date(notif.createdAt).toLocaleString('en-IN', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 sm:pt-1">
                    {targetRoute && (
                      <button
                        type="button"
                        onClick={() => void handleOpenNotification(notif)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-900 dark:bg-neutral-800 text-white text-xs font-semibold hover:bg-neutral-800 dark:hover:bg-neutral-700"
                      >
                        {hasOrder ? 'View Order' : 'Open'} <ExternalLink className="w-3 h-3" />
                      </button>
                    )}
                    {!notif.isRead && (
                      <button
                        type="button"
                        disabled={busyId === notif._id}
                        onClick={() => void handleMarkSingleRead(notif)}
                        className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-50"
                      >
                        Mark read
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === notif._id}
                      onClick={() => void handleDelete(notif)}
                      title="Delete notification"
                      aria-label="Delete notification"
                      className="p-2 rounded-xl text-neutral-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors disabled:opacity-50"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {pagination && pagination.totalPages > 1 && (
          <div className="px-4 py-3 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 flex items-center justify-between text-xs">
            <span className="text-neutral-500">
              Page <strong className="text-neutral-900 dark:text-white">{pagination.page}</strong> of{' '}
              <strong className="text-neutral-900 dark:text-white">{pagination.totalPages}</strong> ({pagination.total} total)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!pagination.hasPrevPage || loading}
                onClick={() => setPage(p => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Prev
              </button>
              <button
                type="button"
                disabled={!pagination.hasNextPage || loading}
                onClick={() => setPage(p => p + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold disabled:opacity-40"
              >
                Next <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="text-center">
        <Link
          to={
            user?.role === 'owner' || user?.role === 'business_owner'
              ? '/business/orders'
              : user?.role === 'admin' || user?.role === 'superadmin'
                ? '/admin/orders'
                : '/customer/orders'
          }
          className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline"
        >
          Go to Orders Management →
        </Link>
      </div>
    </div>
  );
};
