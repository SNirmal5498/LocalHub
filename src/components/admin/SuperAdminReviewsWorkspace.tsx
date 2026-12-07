import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  History,
  MessageSquare,
  Package,
  RefreshCw,
  Search,
  ShieldCheck,
  Star,
  Store,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import {
  SuperAdminReviewDetailResponse,
  SuperAdminReviewItem,
  SuperAdminReviewsListResponse,
} from '../../types/index.js';
import { RatingStars } from '../common/RatingStars.js';

const STATUS_BADGE_MAP: Record<string, string> = {
  published: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  flagged: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  hidden: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-neutral-800 dark:text-neutral-300 dark:border-neutral-700',
  rejected: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
  pending: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
};

function formatDate(val?: string | null) {
  if (!val) return '—';
  return new Date(val).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export const SuperAdminReviewsWorkspace: React.FC = () => {
  const [data, setData] = useState<SuperAdminReviewsListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [q, setQ] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [rating, setRating] = useState('all');
  const [businessId, setBusinessId] = useState('all');
  const [status, setStatus] = useState('all');
  const [reviewType, setReviewType] = useState('all');
  const [verifiedPurchase, setVerifiedPurchase] = useState('all');
  const [range, setRange] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);

  // Detail & Moderation Modal
  const [selectedDetail, setSelectedDetail] = useState<SuperAdminReviewDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [moderationTarget, setModerationTarget] = useState<
    'published' | 'hidden' | 'rejected' | 'flagged' | null
  >(null);
  const [moderationCategory, setModerationCategory] = useState('');
  const [moderationReason, setModerationReason] = useState('');
  const [moderationSubmitting, setModerationSubmitting] = useState(false);
  const [moderationError, setModerationError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const fetchReviews = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.getSuperAdminReviews({
      q: q || undefined,
      rating,
      businessId,
      status,
      reviewType,
      verifiedPurchase,
      range,
      startDate: range === 'custom' ? startDate || undefined : undefined,
      endDate: range === 'custom' ? endDate || undefined : undefined,
      sort,
      page,
      limit: 15,
    });
    if (res.success && res.data) {
      setData(res.data);
    } else {
      setError(res.message || 'Failed to load reviews.');
    }
    setLoading(false);
  }, [q, rating, businessId, status, reviewType, verifiedPurchase, range, startDate, endDate, sort, page]);

  useEffect(() => {
    void fetchReviews();
  }, [fetchReviews]);

  const openDetailModal = async (reviewId: string) => {
    setDetailLoading(true);
    setDetailError(null);
    setModerationTarget(null);
    setModerationReason('');
    setModerationError(null);
    setActionSuccess(null);
    const res = await api.getSuperAdminReviewDetail(reviewId);
    if (res.success && res.data) {
      setSelectedDetail(res.data);
      const cats: string[] = res.data.moderationCategories || [];
      setModerationCategory(cats[0] || 'other');
    } else {
      setDetailError(res.message || 'Failed to load review details.');
    }
    setDetailLoading(false);
  };

  const handleConfirmModeration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDetail?.review?._id || !moderationTarget) return;
    if (moderationReason.trim().length < 5) {
      setModerationError('Please enter a clear moderation reason (at least 5 characters).');
      return;
    }

    setModerationSubmitting(true);
    setModerationError(null);
    const res = await api.moderateSuperAdminReview(selectedDetail.review._id, {
      status: moderationTarget,
      moderationCategory: moderationTarget === 'published' ? undefined : moderationCategory,
      reason: moderationReason.trim(),
    });

    setModerationSubmitting(false);
    if (!res.success) {
      setModerationError(res.message || 'Moderation action failed.');
      return;
    }

    setSelectedDetail(res.data);
    setActionSuccess(`Review status safely updated to "${moderationTarget}" and ratings recalculated.`);
    setModerationTarget(null);
    setModerationReason('');
    void fetchReviews();
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQ(searchInput.trim());
  };

  const resetFilters = () => {
    setSearchInput('');
    setQ('');
    setRating('all');
    setBusinessId('all');
    setStatus('all');
    setReviewType('all');
    setVerifiedPurchase('all');
    setRange('all');
    setStartDate('');
    setEndDate('');
    setSort('newest');
    setPage(1);
  };

  const summary = data?.summary;
  const items: SuperAdminReviewItem[] = data?.items || [];
  const pagination = data?.pagination;
  const businessOptions = data?.filterOptions?.businesses || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            SuperAdmin Reviews Moderation
          </h1>
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
            Audit customer reviews, investigate reported feedback, hide policy violations, and restore approved ratings safely.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchReviews()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-50 dark:hover:bg-neutral-800"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500 dark:text-neutral-400">Total Reviews</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summary?.totalReviews ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">Published</p>
          <p className="text-2xl font-bold text-emerald-800 dark:text-emerald-200 mt-1 tabular-nums">
            {summary?.publishedReviews ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/50 bg-amber-50/40 dark:bg-amber-950/20 p-4">
          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Flagged / Reported</p>
          <p className="text-2xl font-bold text-amber-800 dark:text-amber-200 mt-1 tabular-nums">
            {summary?.flaggedOrReportedReviews ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 p-4">
          <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">Hidden / Rejected</p>
          <p className="text-2xl font-bold text-rose-800 dark:text-rose-200 mt-1 tabular-nums">
            {summary?.hiddenOrRejectedReviews ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-blue-200/80 dark:border-blue-900/50 bg-blue-50/40 dark:bg-blue-950/20 p-4">
          <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Verified Purchases</p>
          <p className="text-2xl font-bold text-blue-800 dark:text-blue-200 mt-1 tabular-nums">
            {summary?.verifiedPurchaseReviews ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500 dark:text-neutral-400">Avg Published Rating</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums flex items-center gap-1.5">
            <span>{summary?.averagePublishedRating ?? 0}</span>
            <Star className="w-4 h-4 text-amber-500 fill-amber-500" />
          </p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 space-y-4">
        <form onSubmit={handleSearchSubmit} className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search review ID, customer, product, business, merchant, or text..."
              className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-sm font-semibold hover:opacity-90"
          >
            Search Reviews
          </button>
          <button
            type="button"
            onClick={resetFilters}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 text-sm font-medium text-slate-600 dark:text-neutral-300 hover:bg-slate-50 dark:hover:bg-neutral-800"
          >
            Reset
          </button>
        </form>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium text-slate-700 dark:text-neutral-200"
          >
            <option value="all">All Moderation Statuses</option>
            <option value="reported">Reported / Flagged Queue</option>
            <option value="published">Published</option>
            <option value="flagged">Flagged Only</option>
            <option value="hidden">Hidden</option>
            <option value="rejected">Rejected</option>
            <option value="pending">Pending</option>
          </select>

          <select
            value={rating}
            onChange={(e) => {
              setRating(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium text-slate-700 dark:text-neutral-200"
          >
            <option value="all">All Star Ratings</option>
            <option value="5">5 Stars</option>
            <option value="4">4 Stars</option>
            <option value="3">3 Stars</option>
            <option value="2">2 Stars</option>
            <option value="1">1 Star</option>
          </select>

          <select
            value={businessId}
            onChange={(e) => {
              setBusinessId(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium text-slate-700 dark:text-neutral-200"
          >
            <option value="all">All Businesses</option>
            {businessOptions.map((b) => (
              <option key={b._id} value={b._id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={verifiedPurchase}
            onChange={(e) => {
              setVerifiedPurchase(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium text-slate-700 dark:text-neutral-200"
          >
            <option value="all">Verification: All</option>
            <option value="true">Verified Purchase Only</option>
            <option value="false">Unverified Only</option>
          </select>

          <select
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium text-slate-700 dark:text-neutral-200"
          >
            <option value="all">All Dates</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
            <option value="90d">Last 90 Days</option>
            <option value="custom">Custom Range</option>
          </select>

          <select
            value={sort}
            onChange={(e) => {
              setSort(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium text-slate-700 dark:text-neutral-200"
          >
            <option value="newest">Sort: Newest First</option>
            <option value="oldest">Sort: Oldest First</option>
            <option value="rating_desc">Sort: Highest Rating</option>
            <option value="rating_asc">Sort: Lowest Rating</option>
            <option value="reports_desc">Sort: Most Reported</option>
          </select>
        </div>

        {range === 'custom' && (
          <div className="flex flex-wrap gap-3 items-center pt-1">
            <label className="text-xs text-slate-500 flex items-center gap-2">
              From
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setPage(1);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
              />
            </label>
            <label className="text-xs text-slate-500 flex items-center gap-2">
              To
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setPage(1);
                }}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
              />
            </label>
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 text-rose-700 px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {/* Table (Desktop) & Cards (Mobile) */}
      <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden shadow-sm">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading reviews...</div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-2">
            <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-700 dark:text-neutral-300">
              No reviews matched your current filters.
            </p>
          </div>
        ) : (
          <>
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 dark:bg-neutral-800/70 border-b border-slate-200 dark:border-neutral-800 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Review ID & Customer</th>
                    <th className="py-3 px-4 font-semibold">Product & Business</th>
                    <th className="py-3 px-4 font-semibold">Rating & Content</th>
                    <th className="py-3 px-4 font-semibold">Status & Reports</th>
                    <th className="py-3 px-4 font-semibold">Date</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-neutral-800 text-sm">
                  {items.map((item) => (
                    <tr
                      key={item._id}
                      className="hover:bg-slate-50/70 dark:hover:bg-neutral-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-mono text-[11px] text-slate-400">#{item._id.slice(-8)}</p>
                        <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                          {item.customerName || 'Customer'}
                        </p>
                        {item.verifiedPurchase && (
                          <span className="inline-flex items-center gap-1 mt-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <ShieldCheck className="w-3 h-3" /> Verified Purchase
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <p className="font-medium text-slate-900 dark:text-white">
                          {item.productName || 'Storefront Review'}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-neutral-400 mt-0.5">
                          {item.businessName} • {item.merchantName}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top max-w-sm">
                        <div className="flex items-center gap-2">
                          <RatingStars rating={item.rating} size="sm" />
                          <span className="text-xs font-bold text-slate-700 dark:text-neutral-300">
                            {item.rating}/5
                          </span>
                        </div>
                        {item.title && (
                          <p className="font-medium text-slate-900 dark:text-white text-xs mt-1 truncate">
                            {item.title}
                          </p>
                        )}
                        <p className="text-xs text-slate-600 dark:text-neutral-300 mt-0.5 line-clamp-2">
                          {item.comment}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <span
                          className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
                            STATUS_BADGE_MAP[item.status] || STATUS_BADGE_MAP.published
                          }`}
                        >
                          {item.status}
                        </span>
                        {item.reportCount > 0 && (
                          <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-300 ml-2">
                            <Flag className="w-3 h-3" /> {item.reportCount} report{item.reportCount > 1 ? 's' : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 align-top text-xs text-slate-500 whitespace-nowrap">
                        {formatDate(item.createdAt)}
                      </td>
                      <td className="py-3.5 px-4 align-top text-right">
                        <button
                          type="button"
                          onClick={() => void openDetailModal(item._id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-neutral-800 text-white text-xs font-semibold hover:bg-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" /> Inspect & Moderate
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lg:hidden divide-y divide-slate-100 dark:divide-neutral-800">
              {items.map((item) => (
                <div key={item._id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white text-sm">
                        {item.customerName}{' '}
                        <span className="font-mono text-[11px] text-slate-400">#{item._id.slice(-8)}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {item.productName || 'Storefront'} • {item.businessName}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border capitalize ${
                        STATUS_BADGE_MAP[item.status] || STATUS_BADGE_MAP.published
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <RatingStars rating={item.rating} size="sm" />
                    {item.verifiedPurchase && (
                      <span className="text-[11px] text-emerald-700 font-medium">Verified</span>
                    )}
                    {item.reportCount > 0 && (
                      <span className="text-[11px] text-amber-700 font-semibold">
                        • {item.reportCount} reports
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-neutral-300 line-clamp-2">{item.comment}</p>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-slate-400">{formatDate(item.createdAt)}</span>
                    <button
                      type="button"
                      onClick={() => void openDetailModal(item._id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                    >
                      Inspect & Moderate
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {pagination && pagination.totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-between text-xs text-slate-600 dark:text-neutral-400">
                <span>
                  Page {pagination.page} of {pagination.totalPages} ({pagination.total} reviews)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!pagination.hasPrevPage}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!pagination.hasNextPage}
                    onClick={() => setPage((p) => p + 1)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Review Inspection & Moderation Modal */}
      {(selectedDetail || detailLoading || detailError) && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 z-10 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Review Details & Moderation
                </h2>
                {selectedDetail?.review?._id && (
                  <p className="text-xs font-mono text-slate-400 mt-0.5">
                    Review ID: {selectedDetail.review._id}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedDetail(null);
                  setDetailError(null);
                }}
                className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-neutral-800 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {detailLoading ? (
                <p className="text-sm text-slate-500 text-center py-8">Loading review record...</p>
              ) : detailError ? (
                <div className="p-4 rounded-xl bg-rose-50 text-rose-700 text-sm">{detailError}</div>
              ) : (
                selectedDetail && (
                  <>
                    {actionSuccess && (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        {actionSuccess}
                      </div>
                    )}

                    {/* Entity Links */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-3 space-y-1">
                        <p className="text-slate-400 font-semibold flex items-center gap-1">
                          <UserIcon className="w-3.5 h-3.5" /> Customer
                        </p>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {selectedDetail.customer?.name || selectedDetail.review.customerName}
                        </p>
                        <p className="text-slate-500 truncate">{selectedDetail.customer?.email || '—'}</p>
                        {selectedDetail.customer?._id && (
                          <Link
                            to={`/admin/users?q=${encodeURIComponent(selectedDetail.customer.email || selectedDetail.customer.name)}`}
                            className="inline-flex items-center gap-1 text-amber-600 font-semibold hover:underline"
                          >
                            View Customer Record <ExternalLink className="w-3 h-3" />
                          </Link>
                        )}
                      </div>

                      <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-3 space-y-1">
                        <p className="text-slate-400 font-semibold flex items-center gap-1">
                          <Store className="w-3.5 h-3.5" /> Business & Merchant
                        </p>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {selectedDetail.business?.name || 'Business'}
                        </p>
                        <p className="text-slate-500 truncate">
                          Owner: {selectedDetail.merchantOwner?.name || 'Merchant'} • ★{' '}
                          {selectedDetail.business?.rating ?? 0} ({selectedDetail.business?.reviewCount ?? 0})
                        </p>
                        {selectedDetail.business?._id && (
                          <Link
                            to={`/admin/businesses/${selectedDetail.business._id}`}
                            className="inline-flex items-center gap-1 text-amber-600 font-semibold hover:underline"
                          >
                            View Business <ExternalLink className="w-3 h-3" />
                          </Link>
                        )}
                      </div>

                      <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-3 space-y-1">
                        <p className="text-slate-400 font-semibold flex items-center gap-1">
                          <Package className="w-3.5 h-3.5" /> Product / Order
                        </p>
                        <p className="font-semibold text-slate-900 dark:text-white">
                          {selectedDetail.product?.name || 'Storefront Review'}
                        </p>
                        <p className="text-slate-500">
                          {selectedDetail.order
                            ? `Order #${selectedDetail.order.orderNumber} (${selectedDetail.order.orderStatus})`
                            : selectedDetail.review.verifiedPurchase
                              ? 'Verified Purchase'
                              : 'Unlinked to Order'}
                        </p>
                        {selectedDetail.product?._id && (
                          <Link
                            to={`/admin/products?q=${encodeURIComponent(selectedDetail.product.name)}`}
                            className="inline-flex items-center gap-1 text-amber-600 font-semibold hover:underline"
                          >
                            View Product <ExternalLink className="w-3 h-3" />
                          </Link>
                        )}
                      </div>
                    </div>

                    {/* Immutable Review Content */}
                    <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3 bg-slate-50/50 dark:bg-neutral-800/30">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <RatingStars rating={selectedDetail.review.rating} />
                          <span className="font-bold text-sm">{selectedDetail.review.rating}/5</span>
                          {selectedDetail.review.verifiedPurchase && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                              Verified Purchase
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border capitalize ${
                            STATUS_BADGE_MAP[selectedDetail.review.status] || STATUS_BADGE_MAP.published
                          }`}
                        >
                          {selectedDetail.review.status}
                        </span>
                      </div>

                      {selectedDetail.review.title && (
                        <h3 className="font-semibold text-slate-900 dark:text-white text-sm">
                          {selectedDetail.review.title}
                        </h3>
                      )}
                      <p className="text-sm text-slate-700 dark:text-neutral-200 whitespace-pre-wrap">
                        {selectedDetail.review.comment}
                      </p>

                      {selectedDetail.review.ownerResponse?.text && (
                        <div className="p-3 rounded-lg bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 text-xs">
                          <p className="font-semibold text-slate-700 dark:text-neutral-300">
                            Merchant Reply:
                          </p>
                          <p className="text-slate-600 dark:text-neutral-400 mt-1">
                            {selectedDetail.review.ownerResponse.text}
                          </p>
                        </div>
                      )}

                      <p className="text-[11px] text-slate-400 italic">
                        Integrity Protection: Original customer ratings and review copy cannot be edited or permanently deleted.
                      </p>
                    </div>

                    {/* Abuse Reports */}
                    {Array.isArray(selectedDetail.review.reports) &&
                      selectedDetail.review.reports.length > 0 && (
                        <div className="rounded-xl border border-amber-200 bg-amber-50/50 dark:bg-amber-950/20 p-4 space-y-2">
                          <h4 className="text-xs font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                            <AlertTriangle className="w-4 h-4" /> Submitted Reports (
                            {selectedDetail.review.reports.length})
                          </h4>
                          <div className="space-y-1.5">
                            {selectedDetail.review.reports.map((rep: any, idx: number) => (
                              <div
                                key={idx}
                                className="text-xs text-amber-900 dark:text-amber-200 flex justify-between gap-3"
                              >
                                <span>
                                  <strong>{rep.reporterRole || 'user'}:</strong>{' '}
                                  {rep.category ? `[${rep.category}] ` : ''}
                                  {rep.reason}
                                </span>
                                <span className="text-[11px] opacity-75 shrink-0">
                                  {formatDate(rep.reportedAt || rep.createdAt)}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                    {/* Safe Moderation Actions */}
                    <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        Moderation Actions
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {selectedDetail.review.status !== 'published' && (
                          <button
                            type="button"
                            onClick={() => {
                              setModerationTarget('published');
                              setModerationError(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Restore / Approve
                          </button>
                        )}
                        {selectedDetail.review.status !== 'hidden' && (
                          <button
                            type="button"
                            onClick={() => {
                              setModerationTarget('hidden');
                              setModerationError(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-semibold hover:bg-slate-900"
                          >
                            <EyeOff className="w-3.5 h-3.5" /> Hide Review
                          </button>
                        )}
                        {selectedDetail.review.status !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => {
                              setModerationTarget('rejected');
                              setModerationError(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                          >
                            <X className="w-3.5 h-3.5" /> Reject Review
                          </button>
                        )}
                        {selectedDetail.review.status !== 'flagged' && (
                          <button
                            type="button"
                            onClick={() => {
                              setModerationTarget('flagged');
                              setModerationError(null);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700"
                          >
                            <Flag className="w-3.5 h-3.5" /> Flag for Audit
                          </button>
                        )}
                      </div>

                      {moderationTarget && (
                        <form
                          onSubmit={handleConfirmModeration}
                          className="mt-3 p-4 rounded-xl bg-slate-50 dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 space-y-3"
                        >
                          <p className="text-xs font-bold text-slate-900 dark:text-white">
                            Confirm Moderation Action: Set status to{' '}
                            <span className="uppercase text-amber-600">{moderationTarget}</span>
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {moderationTarget === 'published'
                              ? 'This restores public visibility and includes this rating in storefront/product averages.'
                              : 'This removes the review from public visibility, preserves it in audit records, and immediately recalculates published star ratings.'}
                          </p>

                          {moderationTarget !== 'published' && (
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                                Policy Category
                              </label>
                              <select
                                value={moderationCategory}
                                onChange={(e) => setModerationCategory(e.target.value)}
                                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-xs"
                              >
                                {(selectedDetail.moderationCategories || []).map((cat) => (
                                  <option key={cat} value={cat}>
                                    {cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                              Mandatory Moderation Reason
                            </label>
                            <textarea
                              rows={3}
                              value={moderationReason}
                              onChange={(e) => setModerationReason(e.target.value)}
                              placeholder="Enter clear explanation (minimum 5 characters)..."
                              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-neutral-600 bg-white dark:bg-neutral-900 text-xs"
                            />
                          </div>

                          {moderationError && (
                            <p className="text-xs text-rose-600 font-medium">{moderationError}</p>
                          )}

                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setModerationTarget(null)}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-medium"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={moderationSubmitting}
                              className="px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold disabled:opacity-50"
                            >
                              {moderationSubmitting ? 'Saving...' : 'Confirm & Save'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>

                    {/* Moderation History & Audit Trail */}
                    <div className="rounded-xl border border-slate-200 dark:border-neutral-800 p-4 space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                        <History className="w-3.5 h-3.5" /> Moderation History
                      </h4>
                      {Array.isArray(selectedDetail.review.moderationHistory) &&
                      selectedDetail.review.moderationHistory.length > 0 ? (
                        <div className="space-y-2">
                          {selectedDetail.review.moderationHistory.map((h: any, idx: number) => (
                            <div
                              key={idx}
                              className="text-xs border-l-2 border-amber-400 pl-3 py-0.5 text-slate-700 dark:text-neutral-300"
                            >
                              <p className="font-semibold">
                                {h.previousStatus} → {h.newStatus} ({h.category})
                              </p>
                              <p className="text-slate-500">{h.reason}</p>
                              <p className="text-[11px] text-slate-400">
                                {h.moderatorRole} • {formatDate(h.timestamp)}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400">No prior moderation changes recorded.</p>
                      )}
                    </div>
                  </>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
