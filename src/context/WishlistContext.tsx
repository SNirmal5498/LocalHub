import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Heart, X } from 'lucide-react';
import { api } from '../services/api.js';
import { WishlistEntry } from '../types/index.js';
import { useAuth } from './AuthContext.js';

interface WishlistToastState {
  message: string;
  tone: 'success' | 'error' | 'auth';
  actionLabel?: string;
  actionTo?: string;
}

interface ToggleWishlistResult {
  success: boolean;
  requiresAuth?: boolean;
  wishlisted?: boolean;
  message?: string;
}

interface WishlistContextType {
  items: WishlistEntry[];
  productIds: Set<string>;
  count: number;
  loading: boolean;
  error: string | null;
  pendingIds: Set<string>;
  isWishlisted: (productId?: string | null) => boolean;
  isPending: (productId?: string | null) => boolean;
  refreshWishlist: () => Promise<void>;
  toggleWishlist: (productId: string, redirectPath?: string) => Promise<ToggleWishlistResult>;
  removeFromWishlist: (productId: string) => Promise<{ success: boolean; message?: string }>;
}

const WishlistContext = createContext<WishlistContextType | undefined>(undefined);

export const WishlistProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, token } = useAuth();
  const location = useLocation();

  const [items, setItems] = useState<WishlistEntry[]>([]);
  const [productIds, setProductIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<WishlistToastState | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((nextToast: WishlistToastState, durationMs = 3500) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(nextToast);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const applyServerWishlistData = useCallback((data: any) => {
    const nextItems = Array.isArray(data?.items) ? (data.items as WishlistEntry[]) : [];
    const nextIds = Array.isArray(data?.productIds)
      ? new Set<string>(data.productIds.map((id: any) => String(id)))
      : new Set<string>(nextItems.map(entry => String(entry.productId)));
    setItems(nextItems);
    setProductIds(nextIds);
  }, []);

  const refreshWishlist = useCallback(async () => {
    if (!user || !token) {
      setItems([]);
      setProductIds(new Set());
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.getWishlist();
      if (res.success && res.data) {
        applyServerWishlistData(res.data);
      } else {
        setError(res.message || 'Unable to load your wishlist.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load your wishlist.');
    } finally {
      setLoading(false);
    }
  }, [user, token, applyServerWishlistData]);

  useEffect(() => {
    if (user && token) {
      void refreshWishlist();
    } else {
      setItems([]);
      setProductIds(new Set());
      setError(null);
      setLoading(false);
    }
  }, [user?._id, token, refreshWishlist]);

  const isWishlisted = useCallback(
    (productId?: string | null) => {
      if (!productId || !user) return false;
      return productIds.has(String(productId));
    },
    [productIds, user]
  );

  const isPending = useCallback(
    (productId?: string | null) => {
      if (!productId) return false;
      return pendingIds.has(String(productId));
    },
    [pendingIds]
  );

  const setPendingFlag = (id: string, busy: boolean) => {
    setPendingIds(prev => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const toggleWishlist = useCallback(
    async (productId: string, redirectPath?: string): Promise<ToggleWishlistResult> => {
      const cleanId = String(productId || '').trim();
      if (!cleanId) {
        return { success: false, message: 'Invalid product.' };
      }

      if (!user || !token) {
        const target = encodeURIComponent(redirectPath || location.pathname + location.search);
        showToast(
          {
            message: 'Sign in to save products to your wishlist.',
            tone: 'auth',
            actionLabel: 'Sign In',
            actionTo: `/login?redirect=${target}`,
          },
          4500
        );
        return {
          success: false,
          requiresAuth: true,
          message: 'Please sign in to save items to your wishlist.',
        };
      }

      if (pendingIds.has(cleanId)) {
        return { success: false, message: 'Update already in progress.' };
      }

      const wasSaved = productIds.has(cleanId);
      const prevIds = new Set(productIds);
      const prevItems = [...items];

      // Optimistic UI update across navbar, cards, and wishlist views
      setPendingFlag(cleanId, true);
      setProductIds(prev => {
        const next = new Set(prev);
        if (wasSaved) next.delete(cleanId);
        else next.add(cleanId);
        return next;
      });
      if (wasSaved) {
        setItems(prev => prev.filter(entry => String(entry.productId) !== cleanId));
      }

      try {
        const res = wasSaved
          ? await api.removeFromWishlist(cleanId)
          : await api.addToWishlist(cleanId);

        if (res.success && res.data) {
          applyServerWishlistData(res.data);
          showToast(
            wasSaved
              ? { message: 'Removed from your wishlist.', tone: 'success' }
              : {
                  message: 'Saved to your wishlist.',
                  tone: 'success',
                  actionLabel: 'View Wishlist',
                  actionTo: '/customer/wishlist',
                }
          );
          return {
            success: true,
            wishlisted: !wasSaved,
            message: res.message,
          };
        }

        // Rollback optimistic change on API rejection
        setProductIds(prevIds);
        setItems(prevItems);
        const msg = res.message || 'Could not update wishlist.';
        showToast({ message: msg, tone: 'error' });
        return { success: false, wishlisted: wasSaved, message: msg };
      } catch (err: any) {
        setProductIds(prevIds);
        setItems(prevItems);
        const msg = err?.message || 'Network error while updating wishlist.';
        showToast({ message: msg, tone: 'error' });
        return { success: false, wishlisted: wasSaved, message: msg };
      } finally {
        setPendingFlag(cleanId, false);
      }
    },
    [user, token, location.pathname, location.search, pendingIds, productIds, items, applyServerWishlistData, showToast]
  );

  const removeFromWishlist = useCallback(
    async (productId: string) => {
      const cleanId = String(productId || '').trim();
      if (!user || !token || !cleanId) {
        return { success: false, message: 'Sign in required.' };
      }
      if (pendingIds.has(cleanId)) {
        return { success: false, message: 'Removal in progress.' };
      }

      const prevIds = new Set(productIds);
      const prevItems = [...items];

      setPendingFlag(cleanId, true);
      setProductIds(prev => {
        const next = new Set(prev);
        next.delete(cleanId);
        return next;
      });
      setItems(prev => prev.filter(entry => String(entry.productId) !== cleanId));

      try {
        const res = await api.removeFromWishlist(cleanId);
        if (res.success && res.data) {
          applyServerWishlistData(res.data);
          showToast({ message: 'Removed from your wishlist.', tone: 'success' });
          return { success: true, message: res.message };
        }
        setProductIds(prevIds);
        setItems(prevItems);
        const msg = res.message || 'Unable to remove wishlist item.';
        showToast({ message: msg, tone: 'error' });
        return { success: false, message: msg };
      } catch (err: any) {
        setProductIds(prevIds);
        setItems(prevItems);
        const msg = err?.message || 'Unable to remove wishlist item.';
        showToast({ message: msg, tone: 'error' });
        return { success: false, message: msg };
      } finally {
        setPendingFlag(cleanId, false);
      }
    },
    [user, token, pendingIds, productIds, items, applyServerWishlistData, showToast]
  );

  return (
    <WishlistContext.Provider
      value={{
        items,
        productIds,
        count: productIds.size,
        loading,
        error,
        pendingIds,
        isWishlisted,
        isPending,
        refreshWishlist,
        toggleWishlist,
        removeFromWishlist,
      }}
    >
      {children}

      {/* Non-blocking wishlist action feedback & guest sign-in prompt */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 max-w-sm rounded-2xl bg-neutral-900 dark:bg-neutral-800 text-white border border-neutral-700 shadow-2xl px-4 py-3 flex items-center gap-3 text-xs"
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : toast.tone === 'auth' ? (
            <Heart className="w-4 h-4 text-amber-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span className="flex-1 font-medium leading-snug">{toast.message}</span>
          {toast.actionLabel && toast.actionTo && (
            <Link
              to={toast.actionTo}
              onClick={() => setToast(null)}
              className="px-2.5 py-1 rounded-lg bg-amber-500 text-neutral-950 font-bold shrink-0 hover:bg-amber-400 transition-colors"
            >
              {toast.actionLabel}
            </Link>
          )}
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-0.5 text-neutral-400 hover:text-white shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </WishlistContext.Provider>
  );
};

export const useWishlist = () => {
  const ctx = useContext(WishlistContext);
  if (!ctx) {
    throw new Error('useWishlist must be used within WishlistProvider');
  }
  return ctx;
};
