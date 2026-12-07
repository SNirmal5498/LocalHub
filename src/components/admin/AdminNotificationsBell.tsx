import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  Loader2,
  PackageCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.js';
import { useNotifications } from '../../context/NotificationContext.js';
import { Notification } from '../../types/index.js';
import {
  resolveNotificationsCenterPath,
  resolveNotificationTargetRoute,
} from '../../utils/notificationLinks.js';

export const AdminNotificationsBell: React.FC = () => {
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
        className="relative p-2 rounded-lg text-neutral-300 hover:text-white hover:bg-neutral-800 transition-colors cursor-pointer"
        aria-label="Admin Notifications"
        title="Platform Notifications"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-sky-500 text-white font-black text-[10px] flex items-center justify-center">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xl z-50 overflow-hidden text-neutral-900 dark:text-neutral-100">
          <div className="px-4 py-3 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
            <div>
              <p className="text-xs font-bold">Platform Order Alerts</p>
              <p className="text-[11px] text-neutral-500">
                {unreadCount > 0 ? `${unreadCount} unread alert(s)` : 'All platform alerts read'}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllAsRead()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Mark all read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800">
            {loading && recentNotifications.length === 0 ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-neutral-500">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                Loading alerts...
              </div>
            ) : error && recentNotifications.length === 0 ? (
              <div className="py-6 px-4 text-center space-y-2">
                <AlertCircle className="w-5 h-5 text-rose-500 mx-auto" />
                <p className="text-xs text-neutral-500">{error}</p>
                <button
                  type="button"
                  onClick={() => void refreshNotifications()}
                  className="text-xs font-semibold text-sky-500 hover:underline"
                >
                  Retry
                </button>
              </div>
            ) : recentNotifications.length === 0 ? (
              <div className="py-8 px-4 text-center text-xs text-neutral-500">
                No platform order alerts right now.
              </div>
            ) : (
              recentNotifications.map((notif: Notification) => {
                const target = resolveNotificationTargetRoute(notif, user?.role);
                return (
                  <div
                    key={notif._id}
                    className={`px-4 py-3 flex items-start gap-3 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/60 ${
                      !notif.isRead ? 'bg-sky-50/50 dark:bg-sky-950/20' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={async () => {
                        if (!notif.isRead) await markAsRead(notif._id);
                        setOpen(false);
                        if (target) navigate(target);
                      }}
                      className="flex-1 text-left flex items-start gap-2.5 min-w-0 cursor-pointer"
                    >
                      <div className="mt-0.5 shrink-0">
                        {notif.type === 'order' ? (
                          <ShoppingBag className="w-4 h-4 text-sky-500" />
                        ) : notif.eventType?.includes('alert') ? (
                          <AlertTriangle className="w-4 h-4 text-amber-500" />
                        ) : (
                          <PackageCheck className="w-4 h-4 text-neutral-500" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold truncate">{notif.title}</p>
                          {!notif.isRead && (
                            <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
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
                      title="Delete alert"
                      aria-label="Delete alert"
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
              className="text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline"
            >
              View all notifications →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};
