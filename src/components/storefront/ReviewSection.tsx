import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { Review, ReviewEligibility, ReviewSummary } from '../../types/index.js';
import { RatingStars } from '../common/RatingStars.js';
import { ReviewItem } from './ReviewItem.js';
import { WriteReviewModal } from './WriteReviewModal.js';
import {
  Star,
  Search,
  CheckCircle2,
  Camera,
  RefreshCw,
  AlertCircle,
  MessageSquare,
  Edit2,
} from 'lucide-react';

interface ReviewSectionProps {
  mode: 'product' | 'business';
  businessId: string;
  businessName: string;
  productId?: string;
  productName?: string;
  onSummaryUpdated?: (summary: ReviewSummary) => void;
}

const DEFAULT_DISTRIBUTION = [5, 4, 3, 2, 1].map(stars => ({
  stars,
  count: 0,
  percentage: 0,
}));

export const ReviewSection: React.FC<ReviewSectionProps> = ({
  mode,
  businessId,
  businessName,
  productId,
  productName,
  onSummaryUpdated,
}) => {
  const { user } = useAuth();
  const location = useLocation();

  const [reviews, setReviews] = useState<Review[]>([]);
  const [summary, setSummary] = useState<ReviewSummary>({
    averageRating: 0,
    totalReviews: 0,
    verifiedCount: 0,
    distribution: DEFAULT_DISTRIBUTION,
  });
  const [eligibility, setEligibility] = useState<ReviewEligibility | null>(null);
  const [myReview, setMyReview] = useState<Review | null>(null);

  // Query state
  const [sort, setSort] = useState<'recent' | 'highest' | 'lowest' | 'helpful'>('recent');
  const [ratingFilter, setRatingFilter] = useState<string>('all');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [withPhotos, setWithPhotos] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [filteredTotal, setFilteredTotal] = useState(0);

  // Loading & Error
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingReview, setEditingReview] = useState<Review | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchInput.trim() !== appliedSearch) {
        setAppliedSearch(searchInput.trim());
        setPage(1);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, appliedSearch]);

  const loadEligibility = useCallback(async () => {
    if (!user) {
      setEligibility(null);
      return;
    }
    const res = await api.getReviewEligibility(
      mode === 'product' ? { productId } : { businessId }
    );
    if (res.success && res.data) {
      setEligibility(res.data as ReviewEligibility);
    }
  }, [user, mode, productId, businessId]);

  const loadReviews = useCallback(
    async (targetPage = 1, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);

      try {
        const res =
          mode === 'product' && productId
            ? await api.getReviewsByProduct(productId, {
                page: targetPage,
                limit: 8,
                sort,
                rating: ratingFilter,
                verifiedOnly,
                withPhotos,
                q: appliedSearch || undefined,
              })
            : await api.getReviewsByBusiness(businessId, {
                page: targetPage,
                limit: 8,
                sort,
                rating: ratingFilter,
                verifiedOnly,
                q: appliedSearch || undefined,
              });

        if (res.success && Array.isArray(res.data)) {
          setReviews(prev => (append ? [...prev, ...res.data] : res.data));
          setFilteredTotal(Number(res.total ?? res.data.length));
          setTotalPages(Number(res.totalPages ?? 1));
          setPage(targetPage);
          setMyReview(res.myReview || null);
          if (res.summary) {
            setSummary(res.summary);
            onSummaryUpdated?.(res.summary);
          }
        } else {
          setError(res.message || 'Unable to load reviews.');
        }
      } catch (err: any) {
        setError(err?.message || 'Unable to load reviews.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [mode, productId, businessId, sort, ratingFilter, verifiedOnly, withPhotos, appliedSearch, onSummaryUpdated]
  );

  useEffect(() => {
    void loadReviews(1, false);
  }, [loadReviews]);

  useEffect(() => {
    void loadEligibility();
  }, [loadEligibility]);

  const refreshAll = async () => {
    await Promise.all([loadReviews(1, false), loadEligibility()]);
  };

  const handleToggleHelpful = async (reviewId: string) => {
    if (!user) return;
    const res = await api.toggleReviewHelpful(reviewId);
    if (res.success && res.data) {
      setReviews(prev =>
        prev.map(r =>
          r._id === reviewId
            ? {
                ...r,
                helpfulCount: res.data.helpfulCount,
                helpfulVotedByMe: res.data.helpfulVotedByMe,
              }
            : r
        )
      );
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    if (!confirm('Remove your review permanently?')) return;
    const res = await api.deleteReview(reviewId);
    if (res.success) {
      await refreshAll();
    } else {
      setError(res.message || 'Unable to delete review.');
    }
  };

  const handleReportReview = async (reviewId: string, category: string, reason: string) => {
    return api.reportReview(reviewId, { category, reason });
  };

  const hasFiltersActive =
    ratingFilter !== 'all' || verifiedOnly || withPhotos || appliedSearch !== '';
  const loginRedirect = encodeURIComponent(location.pathname + location.search);

  return (
    <section className="space-y-6">
      {/* Summary & Distribution Card */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <div className="text-center min-w-[130px]">
            {summary.totalReviews > 0 ? (
              <>
                <span className="text-5xl font-black text-neutral-900 dark:text-white tabular-nums">
                  {summary.averageRating.toFixed(1)}
                </span>
                <div className="mt-1 flex justify-center">
                  <RatingStars rating={summary.averageRating} size="md" showText={false} />
                </div>
                <span className="text-xs text-neutral-500 mt-1 block">
                  {summary.totalReviews} {summary.totalReviews === 1 ? 'review' : 'reviews'}
                </span>
                {summary.verifiedCount > 0 && (
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold block mt-0.5">
                    {summary.verifiedCount} verified purchase{summary.verifiedCount === 1 ? '' : 's'}
                  </span>
                )}
              </>
            ) : (
              <div className="space-y-1">
                <span className="text-sm font-bold text-neutral-800 dark:text-neutral-200 block">
                  No ratings yet
                </span>
                <span className="text-xs text-neutral-500 block max-w-[160px]">
                  Genuine customer reviews will appear once submitted
                </span>
              </div>
            )}
          </div>

          {summary.totalReviews > 0 && (
            <div className="space-y-1.5 w-52 sm:w-64">
              {summary.distribution.map(rc => {
                const selected = ratingFilter === String(rc.stars);
                return (
                  <button
                    key={rc.stars}
                    type="button"
                    onClick={() => setRatingFilter(selected ? 'all' : String(rc.stars))}
                    className={`w-full flex items-center gap-2 text-xs rounded-md px-1.5 py-0.5 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold'
                        : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <span className="w-6 text-left tabular-nums">{rc.stars}★</span>
                    <div className="flex-1 h-2 rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                      <div
                        className="h-full bg-amber-400 rounded-full transition-all"
                        style={{ width: `${rc.percentage}%` }}
                      />
                    </div>
                    <span className="w-7 text-right tabular-nums">{rc.count}</span>
                  </button>
                );
              })}
            </div>
          )}

          {mode === 'business' &&
            summary.totalReviews > 0 &&
            ((summary.serviceAverageRating || 0) > 0 || (summary.deliveryAverageRating || 0) > 0) && (
              <div className="flex sm:flex-col gap-3 text-xs border-t sm:border-t-0 sm:border-l border-neutral-100 dark:border-neutral-800 pt-3 sm:pt-0 sm:pl-5">
                {(summary.serviceAverageRating || 0) > 0 && (
                  <div>
                    <span className="text-[11px] text-neutral-500 block">Customer Service</span>
                    <span className="font-bold text-neutral-900 dark:text-white">
                      {summary.serviceAverageRating!.toFixed(1)} / 5 ★
                    </span>
                  </div>
                )}
                {(summary.deliveryAverageRating || 0) > 0 && (
                  <div>
                    <span className="text-[11px] text-neutral-500 block">Delivery &amp; Fulfilment</span>
                    <span className="font-bold text-neutral-900 dark:text-white">
                      {summary.deliveryAverageRating!.toFixed(1)} / 5 ★
                    </span>
                  </div>
                )}
              </div>
            )}
        </div>

        {/* Review CTA Area */}
        <div className="flex flex-col items-start lg:items-end gap-2 shrink-0">
          {!user ? (
            <Link
              to={`/login?redirect=${loginRedirect}`}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm inline-flex items-center gap-2"
            >
              <Star className="w-4 h-4 fill-neutral-950" /> Sign In to Review
            </Link>
          ) : eligibility?.isOwner ? (
            <span className="px-3.5 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold text-neutral-500">
              Store owners respond via Merchant Reviews Portal
            </span>
          ) : myReview || eligibility?.existingReview ? (
            <button
              type="button"
              onClick={() => {
                setEditingReview(myReview || eligibility?.existingReview || null);
                setModalOpen(true);
              }}
              className="px-5 py-2.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs hover:bg-amber-500 hover:text-black transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <Edit2 className="w-3.5 h-3.5" /> Edit Your Review
            </button>
          ) : eligibility && !eligibility.canReview ? (
            <div className="text-left lg:text-right space-y-1 max-w-xs">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                <MessageSquare className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                {mode === 'product'
                  ? 'Delivered buyers only'
                  : 'Review unavailable'}
              </span>
              {eligibility.reason && (
                <p className="text-[11px] text-neutral-500 leading-snug">{eligibility.reason}</p>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setEditingReview(null);
                setModalOpen(true);
              }}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm transition-colors inline-flex items-center gap-2 cursor-pointer"
            >
              <Star className="w-4 h-4 fill-neutral-950" />
              {mode === 'product' ? 'Write Product Review' : 'Write Store Review'}
            </button>
          )}
        </div>
      </div>

      {/* Filters & Sorting Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search reviews..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 w-44 sm:w-52"
            />
          </div>

          <select
            value={ratingFilter}
            onChange={e => {
              setRatingFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter reviews by rating"
            className="py-1.5 px-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200"
          >
            <option value="all">All Stars</option>
            <option value="5">5 Stars</option>
            <option value="4">4 Stars</option>
            <option value="3">3 Stars</option>
            <option value="2">2 Stars</option>
            <option value="1">1 Star</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setVerifiedOnly(v => !v);
              setPage(1);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
              verifiedOnly
                ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Verified Purchase
          </button>

          {mode === 'product' && (
            <button
              type="button"
              onClick={() => {
                setWithPhotos(v => !v);
                setPage(1);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                withPhotos
                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400'
              }`}
            >
              <Camera className="w-3.5 h-3.5" /> With Photos
            </button>
          )}
        </div>

        <div className="flex items-center justify-between md:justify-end gap-2">
          {hasFiltersActive && (
            <button
              type="button"
              onClick={() => {
                setRatingFilter('all');
                setVerifiedOnly(false);
                setWithPhotos(false);
                setSearchInput('');
                setAppliedSearch('');
                setPage(1);
              }}
              className="text-xs font-semibold text-amber-600 hover:underline cursor-pointer"
            >
              Clear Filters
            </button>
          )}
          <select
            value={sort}
            onChange={e => {
              setSort(e.target.value as any);
              setPage(1);
            }}
            aria-label="Sort reviews"
            className="py-1.5 px-2.5 text-xs font-semibold rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200"
          >
            <option value="recent">Most Recent</option>
            <option value="highest">Highest Rating</option>
            <option value="lowest">Lowest Rating</option>
            <option value="helpful">Most Helpful</option>
          </select>
        </div>
      </div>

      {/* Review List / States */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div
              key={i}
              className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 animate-pulse space-y-2.5"
            >
              <div className="h-4 w-40 bg-neutral-200 dark:bg-neutral-800 rounded" />
              <div className="h-3 w-full bg-neutral-200 dark:bg-neutral-800 rounded" />
              <div className="h-3 w-2/3 bg-neutral-200 dark:bg-neutral-800 rounded" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-6 rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 text-center space-y-3">
          <AlertCircle className="w-7 h-7 text-red-500 mx-auto" />
          <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
          <button
            type="button"
            onClick={() => void loadReviews(1, false)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : reviews.length === 0 ? (
        <div className="py-14 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 text-xs text-neutral-500 space-y-2">
          <p className="font-semibold text-neutral-700 dark:text-neutral-300">
            {hasFiltersActive
              ? 'No reviews match your selected filters.'
              : `No reviews yet for ${mode === 'product' ? productName || 'this product' : businessName}.`}
          </p>
          {hasFiltersActive && (
            <button
              type="button"
              onClick={() => {
                setRatingFilter('all');
                setVerifiedOnly(false);
                setWithPhotos(false);
                setSearchInput('');
                setAppliedSearch('');
              }}
              className="text-amber-600 font-bold hover:underline cursor-pointer"
            >
              Show all reviews ({summary.totalReviews})
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-[11px] text-neutral-500">
            Showing {reviews.length} of {filteredTotal} review{filteredTotal === 1 ? '' : 's'}
          </p>
          {reviews.map(rev => (
            <ReviewItem
              key={rev._id}
              review={rev}
              storeName={businessName}
              canInteract={Boolean(user)}
              onToggleHelpful={handleToggleHelpful}
              onEdit={r => {
                setEditingReview(r);
                setModalOpen(true);
              }}
              onDelete={handleDeleteReview}
              onReport={handleReportReview}
            />
          ))}

          {page < totalPages && (
            <div className="text-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadReviews(page + 1, true)}
                className="px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-bold text-neutral-700 dark:text-neutral-200 hover:border-amber-500 cursor-pointer disabled:opacity-50"
              >
                {loadingMore ? 'Loading reviews...' : 'Load More Reviews'}
              </button>
            </div>
          )}
        </div>
      )}

      <WriteReviewModal
        isOpen={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setEditingReview(null);
        }}
        businessId={businessId}
        businessName={businessName}
        productId={mode === 'product' ? productId : undefined}
        productName={mode === 'product' ? productName : undefined}
        purchasedVariantLabel={eligibility?.purchasedVariant?.variantName}
        orderId={eligibility?.qualifyingOrderId || undefined}
        editingReview={editingReview}
        onReviewSubmitted={() => {
          void refreshAll();
        }}
      />
    </section>
  );
};
