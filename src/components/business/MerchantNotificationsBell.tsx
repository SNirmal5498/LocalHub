import React, { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  Loader2,
  MessageSquare,
  PackageCheck,
  ShieldCheck,
  ShoppingBag,
  Star,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { useNotifications } from '../../context/NotificationContext.js';
import { Notification } from '../../types/index.js';
import {
  resolveNotificationsCenterPath,
  resolveNotificationTargetRoute,
} from '../../utils/notificationLinks.js';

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

export const MerchantNotificationsBell: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const {
    notifications,
    unreadCount,
    loading,
    error,
    refreshNotifications,
    markAsRead,
    markAllAsRead,
    deleteNotification,
  } = useNotifications();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const recentNotifications = notifications.slice(0, 8);
  const centerPath = resolveNotificationsCenterPath(user?.role);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen(prev => !prev)}
        className="relative p-2 rounded-lg text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
        aria-label="Merchant Notifications"
        title="Notifications"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-neutral-950 font-black text-[10px] flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-neutral-900 dark:text-white">
                Merchant Alerts
              </p>
              <p className="text-[11px] text-neutral-500">
                {unreadCount > 0 ? `${unreadCount} unread notification(s)` : 'All caught up'}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllAsRead()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800">
            {loading && recentNotifications.length === 0 ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-neutral-500">
                <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                Loading alerts...
              </div>
            ) : error && recentNotifications.length === 0 ? (
              <div className="py-6 px-4 text-center space-y-2">
                <AlertCircle className="w-5 h-5 text-rose-500 mx-auto" />
                <p className="text-xs text-neutral-500">{error}</p>
                <button
                  type="button"
                  onClick={() => void refreshNotifications()}
                  className="text-xs font-semibold text-amber-500 hover:underline"
                >
                  Retry
                </button>
              </div>
            ) : recentNotifications.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-neutral-500">
                No notifications yet. Order, low-stock, and verification updates will appear here.
              </div>
            ) : (
              recentNotifications.map((notif: Notification) => {
                const target = resolveNotificationTargetRoute(notif, user?.role);
                return (
                  <div
                    key={notif._id}
                    className={`px-4 py-3 flex items-start gap-2.5 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50 ${
                      !notif.isRead ? 'bg-amber-50/40 dark:bg-amber-950/10' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        if (!notif.isRead) await markAsRead(notif._id);
                        setOpen(false);
                        if (target) navigate(target);
                      }}
                      className="flex-1 text-left flex items-start gap-3 min-w-0 cursor-pointer"
                    >
                      <div className="mt-0.5 shrink-0">{getNotificationIcon(notif.type)}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-neutral-900 dark:text-white truncate">
                            {notif.title}
                          </p>
                          {!notif.isRead && (
                            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-neutral-600 dark:text-neutral-400 line-clamp-2 mt-0.5">
                          {notif.message}
                        </p>
                        <p className="text-[10px] text-neutral-400 mt-1">
                          {new Date(notif.createdAt).toLocaleString('en-IN')}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteNotification(notif._id)}
                      title="Delete notification"
                      aria-label="Delete notification"
                      className="p-1 rounded-lg text-neutral-400 hover:text-rose-500 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-neutral-100 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-950/60 text-center">
            <Link
              to={centerPath}
              onClick={() => setOpen(false)}
              className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline"
            >
              View all notifications →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};
