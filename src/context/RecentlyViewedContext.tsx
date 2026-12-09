import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api } from '../services/api.js';
import { Product, RecentlyViewedEntry } from '../types/index.js';
import { useAuth } from './AuthContext.js';

export const MAX_RECENTLY_VIEWED = 30;
const GUEST_RECENT_STORAGE_KEY = 'localhub_guest_recently_viewed';
const VIEW_DEDUPE_COOLDOWN_MS = 4000;

interface GuestRecentRecord {
  productId: string;
  viewedAt: string;
}

interface RecentlyViewedContextType {
  items: RecentlyViewedEntry[];
  count: number;
  loading: boolean;
  error: string | null;
  refreshHistory: () => Promise<void>;
  recordProductView: (product: Product) => Promise<void>;
  removeFromHistory: (productId: string) => Promise<{ success: boolean; message?: string }>;
  clearHistory: () => Promise<{ success: boolean; message?: string }>;
}

const RecentlyViewedContext = createContext<RecentlyViewedContextType | undefined>(undefined);

function readGuestStorage(): GuestRecentRecord[] {
  try {
    const raw = localStorage.getItem(GUEST_RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const deduped = new Map<string, string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const pid = typeof item.productId === 'string' ? item.productId.trim() : '';
      const ts = typeof item.viewedAt === 'string' ? item.viewedAt : new Date().toISOString();
      if (!pid) continue;
      if (!deduped.has(pid)) {
        deduped.set(pid, ts);
      }
    }
    return Array.from(deduped.entries())
      .map(([productId, viewedAt]) => ({ productId, viewedAt }))
      .sort((a, b) => new Date(b.viewedAt).getTime() - new Date(a.viewedAt).getTime())
      .slice(0, MAX_RECENTLY_VIEWED);
  } catch {
    return [];
  }
}

function writeGuestStorage(records: GuestRecentRecord[]) {
  try {
    const sliced = records.slice(0, MAX_RECENTLY_VIEWED);
    if (sliced.length === 0) {
      localStorage.removeItem(GUEST_RECENT_STORAGE_KEY);
    } else {
      localStorage.setItem(GUEST_RECENT_STORAGE_KEY, JSON.stringify(sliced));
    }
  } catch {
    // Ignore storage quota errors silently
  }
}

export const RecentlyViewedProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, token } = useAuth();
  const [items, setItems] = useState<RecentlyViewedEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const prevUserIdRef = useRef<string | null>(null);
  const lastRecordedRef = useRef<{ key: string; at: number } | null>(null);
  const itemsRef = useRef<RecentlyViewedEntry[]>([]);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const refreshHistory = useCallback(async () => {
    setError(null);
    if (user && token) {
      setLoading(true);
      try {
        const guestPending = readGuestStorage();
        const res =
          guestPending.length > 0
            ? await api.mergeRecentlyViewed(guestPending)
            : await api.getRecentlyViewed();

        if (res.success && res.data) {
          if (guestPending.length > 0) {
            localStorage.removeItem(GUEST_RECENT_STORAGE_KEY);
          }
          setItems(Array.isArray(res.data.items) ? res.data.items : []);
        } else {
          setError(res.message || 'Unable to load recently viewed products.');
        }
      } catch (err: any) {
        setError(err?.message || 'Unable to load recently viewed products.');
      } finally {
        setLoading(false);
      }
      return;
    }

    // Guest localStorage mode: only hydrate current public catalog state if guest items exist locally
    const guestRecords = readGuestStorage();
    if (guestRecords.length === 0) {
      setItems([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const res = await api.lookupProductsByIds(guestRecords.map(g => g.productId));
      if (res.success && Array.isArray(res.data)) {
        const prodMap = new Map<string, Product>(
          (res.data as Product[]).map(p => [String(p._id), p])
        );
        const hydrated: RecentlyViewedEntry[] = [];
        for (const rec of guestRecords) {
          const prod = prodMap.get(rec.productId);
          if (prod) {
            hydrated.push({
              _id: rec.productId,
              productId: rec.productId,
              viewedAt: rec.viewedAt,
              product: prod,
            });
          }
        }
        setItems(hydrated);
      } else {
        setError(res.message || 'Unable to refresh recently viewed items.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to refresh recently viewed items.');
    } finally {
      setLoading(false);
    }
  }, [user, token]);

  useEffect(() => {
    const currentUserId = user?._id ? String(user._id) : null;
    if (prevUserIdRef.current && !currentUserId) {
      // Signed out: immediately clear private user view history state
      setItems([]);
    }
    prevUserIdRef.current = currentUserId;
    void refreshHistory();
  }, [user?._id, token, refreshHistory]);

  const recordProductView = useCallback(
    async (product: Product) => {
      const pid = String(product?._id || '').trim();
      if (!pid || !product.isAvailable) return;

      const scopeKey = `${user?._id || 'guest'}::${pid}`;
      const nowMs = Date.now();
      if (
        lastRecordedRef.current &&
        lastRecordedRef.current.key === scopeKey &&
        nowMs - lastRecordedRef.current.at < VIEW_DEDUPE_COOLDOWN_MS
      ) {
        return;
      }
      lastRecordedRef.current = { key: scopeKey, at: nowMs };

      const viewedAt = new Date(nowMs).toISOString();

      // Optimistically move to the front (deduplicated)
      setItems(prev => {
        const filtered = prev.filter(entry => String(entry.productId) !== pid);
        return [{ _id: pid, productId: pid, viewedAt, product }, ...filtered].slice(
          0,
          MAX_RECENTLY_VIEWED
        );
      });

      if (user && token) {
        try {
          await api.recordRecentlyViewed(pid);
        } catch {
          // Do not block UI if background view logging fails
        }
      } else {
        const existing = readGuestStorage().filter(r => r.productId !== pid);
        writeGuestStorage([{ productId: pid, viewedAt }, ...existing]);
      }
    },
    [user, token]
  );

  const removeFromHistory = useCallback(
    async (productId: string) => {
      const pid = String(productId || '').trim();
      if (!pid) return { success: false, message: 'Invalid product ID.' };

      const prevItems = [...itemsRef.current];
      setItems(prev => prev.filter(e => String(e.productId) !== pid));

      if (user && token) {
        const res = await api.removeRecentlyViewed(pid);
        if (!res.success) {
          setItems(prevItems);
          return { success: false, message: res.message || 'Unable to remove entry.' };
        }
        return { success: true };
      }

      const nextGuest = readGuestStorage().filter(r => r.productId !== pid);
      writeGuestStorage(nextGuest);
      return { success: true };
    },
    [user, token]
  );

  const clearHistory = useCallback(async () => {
    const prevItems = [...itemsRef.current];
    setItems([]);

    if (user && token) {
      const res = await api.clearRecentlyViewed();
      if (!res.success) {
        setItems(prevItems);
        return { success: false, message: res.message || 'Unable to clear browsing history.' };
      }
      return { success: true };
    }

    writeGuestStorage([]);
    return { success: true };
  }, [user, token]);

  return (
    <RecentlyViewedContext.Provider
      value={{
        items,
        count: items.length,
        loading,
        error,
        refreshHistory,
        recordProductView,
        removeFromHistory,
        clearHistory,
      }}
    >
      {children}
    </RecentlyViewedContext.Provider>
  );
};

export const useRecentlyViewed = () => {
  const ctx = useContext(RecentlyViewedContext);
  if (!ctx) {
    throw new Error('useRecentlyViewed must be used within RecentlyViewedProvider');
  }
  return ctx;
};
