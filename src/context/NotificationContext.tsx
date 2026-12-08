import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { Notification } from '../types/index.js';
import { api, API_BASE } from '../services/api.js';
import { useAuth } from './AuthContext.js';

interface NotificationContextType {
  notifications: Notification[];
  unreadCount: number;
  loading: boolean;
  error: string | null;
  realtimeConnected: boolean;
  refreshNotifications: () => Promise<void>;
  markAsRead: (id: string) => Promise<void>;
  markAllAsRead: () => Promise<void>;
  deleteNotification: (id: string) => Promise<void>;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [realtimeConnected, setRealtimeConnected] = useState<boolean>(false);
  const loadedOnceRef = useRef(false);

  const refreshNotifications = useCallback(async () => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      setError(null);
      setLoading(false);
      loadedOnceRef.current = false;
      return;
    }

    if (!loadedOnceRef.current) {
      setLoading(true);
    }

    try {
      const res = await api.getNotifications({ page: 1, limit: 25 });
      if (res.success && Array.isArray(res.data)) {
        setNotifications(res.data);
        setUnreadCount(
          typeof res.unreadCount === 'number'
            ? res.unreadCount
            : res.data.filter((n: Notification) => !n.isRead).length
        );
        setError(null);
      } else {
        setError(res.message || 'Unable to load notifications.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load notifications.');
    } finally {
      loadedOnceRef.current = true;
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void refreshNotifications();

    if (!user) {
      setRealtimeConnected(false);
      return;
    }

    const abortController = new AbortController();
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    let backoffMs = 2000;

    const handleSsePayload = (eventType: string, rawData: string) => {
      try {
        const parsed = JSON.parse(rawData);
        if (typeof parsed?.unreadCount === 'number') {
          setUnreadCount(parsed.unreadCount);
        }

        if (eventType === 'notification:created' && parsed?.notification?._id) {
          setNotifications(prev => {
            const exists = prev.some(item => item._id === parsed.notification._id);
            if (exists) {
              return prev.map(item =>
                item._id === parsed.notification._id ? parsed.notification : item
              );
            }
            return [parsed.notification, ...prev].slice(0, 30);
          });
        } else if (eventType === 'notification:read' && parsed?.notificationId) {
          setNotifications(prev =>
            prev.map(item =>
              item._id === parsed.notificationId ? { ...item, isRead: true } : item
            )
          );
        } else if (eventType === 'notification:read_all') {
          setNotifications(prev => prev.map(item => ({ ...item, isRead: true })));
          setUnreadCount(0);
        } else if (eventType === 'notification:deleted' && parsed?.notificationId) {
          setNotifications(prev => prev.filter(item => item._id !== parsed.notificationId));
        }
      } catch {
        // Ignore malformed SSE keepalive frames safely
      }
    };

    const connectStream = async () => {
      if (cancelled) return;
      const token = api.getAuthTokenForStream();
      if (!token) {
        setRealtimeConnected(false);
        return;
      }

      try {
        const res = await fetch(`${API_BASE}/notifications/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: abortController.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`SSE status ${res.status}`);
        }

        setRealtimeConnected(true);
        backoffMs = 2000;

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          let sepIndex: number;
          while ((sepIndex = buffer.indexOf('\n\n')) !== -1) {
            const rawBlock = buffer.slice(0, sepIndex);
            buffer = buffer.slice(sepIndex + 2);
            if (!rawBlock.trim() || rawBlock.startsWith(':')) continue;

            let evName = 'message';
            const dataLines: string[] = [];
            for (const line of rawBlock.split(/\r?\n/)) {
              if (line.startsWith('event:')) {
                evName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length > 0) {
              handleSsePayload(evName, dataLines.join('\n'));
            }
          }
        }
      } catch {
        // Silent downgrade to periodic polling fallback
      }

      setRealtimeConnected(false);
      if (!cancelled && !abortController.signal.aborted) {
        const waitMs = backoffMs;
        backoffMs = Math.min(30000, backoffMs * 2);
        reconnectTimer = setTimeout(() => {
          void connectStream();
        }, waitMs);
      }
    };

    void connectStream();

    // Reliable polling fallback when real-time connection is unavailable or interrupted
    const pollInterval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void refreshNotifications();
      }
    }, 15000);

    return () => {
      cancelled = true;
      abortController.abort();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(pollInterval);
      setRealtimeConnected(false);
    };
  }, [user, refreshNotifications]);

  const markAsRead = async (id: string) => {
    const res = await api.markNotificationRead(id);
    if (res.success) {
      setNotifications(prev => prev.map(n => (n._id === id ? { ...n, isRead: true } : n)));
      if (typeof res.unreadCount === 'number') {
        setUnreadCount(res.unreadCount);
      } else {
        setUnreadCount(prev => Math.max(0, prev - 1));
      }
    }
  };

  const markAllAsRead = async () => {
    const res = await api.markAllNotificationsRead();
    if (res.success) {
      setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      setUnreadCount(0);
    }
  };

  const deleteNotification = async (id: string) => {
    const target = notifications.find(n => n._id === id);
    const res = await api.deleteNotification(id);
    if (res.success) {
      setNotifications(prev => prev.filter(n => n._id !== id));
      if (typeof res.unreadCount === 'number') {
        setUnreadCount(res.unreadCount);
      } else if (target && !target.isRead) {
        setUnreadCount(prev => Math.max(0, prev - 1));
      }
    }
  };

  return (
    <NotificationContext.Provider
      value={{
        notifications,
        unreadCount,
        loading,
        error,
        realtimeConnected,
        refreshNotifications,
        markAsRead,
        markAllAsRead,
        deleteNotification,
      }}
    >
      {children}
    </NotificationContext.Provider>
  );
};

export const useNotifications = () => {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotifications must be used within NotificationProvider');
  return context;
};
