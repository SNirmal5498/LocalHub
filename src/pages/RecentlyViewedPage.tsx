import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useRecentlyViewed, MAX_RECENTLY_VIEWED } from '../context/RecentlyViewedContext.js';
import { useAuth } from '../context/AuthContext.js';
import { ProductCard } from '../components/storefront/ProductCard.js';
import {
  Clock,
  Trash2,
  RefreshCw,
  AlertCircle,
  Sparkles,
  LogIn,
} from 'lucide-react';

function formatViewedAgo(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Viewed just now';
  if (mins < 60) return `Viewed ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Viewed ${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `Viewed ${days}d ago`;
  return `Viewed ${new Date(isoDate).toLocaleDateString('en-IN', {
    month: 'short',
    day: 'numeric',
  })}`;
}

export const RecentlyViewedPage: React.FC = () => {
  const { user } = useAuth();
  const { items, count, loading, error, refreshHistory, removeFromHistory, clearHistory } =
    useRecentlyViewed();

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleConfirmClearAll = async () => {
    setClearing(true);
    setActionError(null);
    const res = await clearHistory();
    setClearing(false);
    setConfirmClearOpen(false);
    if (!res.success && res.message) {
      setActionError(res.message);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-neutral-200/80 dark:border-neutral-800 pb-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[11px] font-bold">
            <Clock className="w-3 h-3" />
            Browsing History ({count} / {MAX_RECENTLY_VIEWED})
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">
            Recently Viewed Products
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
            Quickly revisit products you explored recently with live pricing and availability
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshHistory()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:border-amber-500 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {items.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmClearOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/25 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/40 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear History</span>
            </button>
          )}
        </div>
      </div>

      {/* Guest Privacy Banner */}
      {!user && (
        <div className="p-3.5 rounded-2xl bg-neutral-100/80 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <span className="text-neutral-600 dark:text-neutral-400">
            Guest browsing history is stored locally on this device only. Sign in to sync recent views privately to your account.
          </span>
          <Link
            to="/login?redirect=%2Frecently-viewed"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-500 text-neutral-950 font-bold shrink-0 self-start sm:self-auto"
          >
            <LogIn className="w-3.5 h-3.5" /> Sign In to Sync
          </Link>
        </div>
      )}

      {actionError && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && items.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[1, 2, 3, 4].map(i => (
            <div
              key={i}
              className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden animate-pulse"
            >
              <div className="aspect-4/3 bg-neutral-200 dark:bg-neutral-800" />
              <div className="p-4 space-y-2.5">
                <div className="h-3 w-20 bg-neutral-200 dark:bg-neutral-800 rounded" />
                <div className="h-4 w-3/4 bg-neutral-200 dark:bg-neutral-800 rounded" />
                <div className="h-7 w-full bg-neutral-200 dark:bg-neutral-800 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 p-8 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
          <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
          <button
            type="button"
            onClick={() => void refreshHistory()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-4">
          <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <Clock className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h2 className="font-bold text-base text-neutral-900 dark:text-white">
              No recently viewed products yet
            </h2>
            <p className="text-xs text-neutral-500 max-w-sm mx-auto">
              Products you open from storefronts, categories, or search will automatically appear here for quick comparison.
            </p>
          </div>
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" /> Explore Products
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {items.map(entry => (
            <div key={entry.productId} className="flex flex-col space-y-1.5">
              <ProductCard product={entry.product} />
              <div className="flex items-center justify-between px-2 py-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                <span>{formatViewedAgo(entry.viewedAt)}</span>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await removeFromHistory(entry.productId);
                    if (!res.success && res.message) setActionError(res.message);
                  }}
                  className="inline-flex items-center gap-1 text-neutral-400 hover:text-rose-600 font-semibold transition-colors cursor-pointer"
                  aria-label={`Remove ${entry.product.name} from recently viewed`}
                >
                  <Trash2 className="w-3 h-3" /> Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Clear All Confirmation Dialog */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              Clear Browsing History?
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              This will permanently remove all {count} product{count === 1 ? '' : 's'} from your recently viewed list.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                disabled={clearing}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmClearAll()}
                disabled={clearing}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white cursor-pointer disabled:opacity-50"
              >
                {clearing ? 'Clearing...' : 'Clear History'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
