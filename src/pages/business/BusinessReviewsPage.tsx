import React, { useState, useEffect } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import { Business, Review } from '../../types/index.js';
import { RatingStars } from '../../components/common/RatingStars.js';
import {
  MessageSquare,
  CornerDownRight,
  CheckCircle2,
  Star,
  Trash2,
  AlertCircle,
  Package,
  Store,
} from 'lucide-react';

export const BusinessReviewsPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business }>();

  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewScope, setReviewScope] = useState<'all' | 'business' | 'product'>('all');
  const [loading, setLoading] = useState(true);
  const [respondingTo, setRespondingTo] = useState<string | null>(null);
  const [isEditingResponse, setIsEditingResponse] = useState(false);
  const [responseText, setResponseText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReviews = async () => {
    if (!business) return;
    setLoading(true);
    setError(null);
    const res = await api.getReviewsByBusiness(business._id, { type: reviewScope });
    if (res.success && Array.isArray(res.data)) {
      setReviews(res.data);
    } else {
      setError(res.message || 'Unable to load store and product reviews.');
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadReviews();
  }, [business?._id, reviewScope]);

  const handleSaveResponse = async (reviewId: string) => {
    if (!responseText.trim()) return;
    setSubmitting(true);
    setError(null);
    const res = isEditingResponse
      ? await api.updateReviewResponse(reviewId, responseText.trim())
      : await api.respondToReview(reviewId, responseText.trim());
    setSubmitting(false);

    if (res.success && res.data) {
      setReviews(prev =>
        prev.map(r => (r._id === reviewId ? { ...r, ...res.data } : r))
      );
      setRespondingTo(null);
      setIsEditingResponse(false);
      setResponseText('');
    } else {
      setError(res.message || 'Unable to save response.');
    }
  };

  const handleDeleteResponse = async (reviewId: string) => {
    if (!confirm('Remove your response to this review?')) return;
    setError(null);
    const res = await api.deleteReviewResponse(reviewId);
    if (res.success && res.data) {
      setReviews(prev =>
        prev.map(r => (r._id === reviewId ? { ...r, ...res.data, ownerResponse: null } : r))
      );
    } else {
      setError(res.message || 'Unable to delete response.');
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Customer Reviews &amp; Ratings
          </h1>
          <p className="text-xs text-neutral-500">
            Respond transparently to store and product feedback without altering customer ratings
          </p>
        </div>

        <div className="flex items-center gap-2 bg-white dark:bg-neutral-900 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs self-start sm:self-auto">
          <Star className="w-4 h-4 text-amber-400 fill-amber-400" />
          <span className="font-bold text-neutral-900 dark:text-white">
            {(business.rating || 0).toFixed(1)}
          </span>
          <span className="text-neutral-400">
            Store Avg ({business.reviewCount || 0} {business.reviewCount === 1 ? 'review' : 'reviews'})
          </span>
        </div>
      </div>

      {/* Scope Tabs */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          { id: 'all', label: 'All Feedback' },
          { id: 'business', label: 'Store Reviews' },
          { id: 'product', label: 'Product Reviews' },
        ].map(tab => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setReviewScope(tab.id as any)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              reviewScope === tab.id
                ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-amber-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading reviews...</p>
        </div>
      ) : reviews.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3">
          <Star className="w-8 h-8 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No reviews yet.
          </h3>
          <p className="text-xs text-neutral-500">
            Published customer reviews for your store and products will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {reviews.map(review => {
            const ownerReply =
              typeof review.ownerResponse === 'object' && review.ownerResponse !== null
                ? (review.ownerResponse as any).text || ''
                : review.ownerResponse || '';
            const isProduct = review.reviewType === 'product';

            return (
              <div
                key={review._id}
                className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3 shadow-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-neutral-900 dark:text-white">
                        {review.customerName}
                      </span>
                      {review.verifiedPurchase && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3 h-3" /> Verified Purchase
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${
                          isProduct
                            ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300'
                            : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                        }`}
                      >
                        {isProduct ? <Package className="w-2.5 h-2.5" /> : <Store className="w-2.5 h-2.5" />}
                        {isProduct ? `Product: ${review.productName || 'Item'}` : 'Store Experience'}
                      </span>
                      {review.variantName && (
                        <span className="text-[11px] text-neutral-500">
                          Variant: {review.variantName}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-neutral-400">
                      {new Date(review.createdAt).toLocaleDateString()}
                    </span>
                  </div>

                  <RatingStars rating={review.rating} size="sm" showText={false} />
                </div>

                {review.title && (
                  <h4 className="text-xs font-bold text-neutral-900 dark:text-white">
                    {review.title}
                  </h4>
                )}

                <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                  {review.comment}
                </p>

                {/* Owner Response or Editor */}
                {respondingTo === review._id ? (
                  <div className="pt-2 space-y-2">
                    <textarea
                      rows={2}
                      value={responseText}
                      onChange={e => setResponseText(e.target.value)}
                      placeholder="Write a respectful response to this customer..."
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRespondingTo(null);
                          setIsEditingResponse(false);
                        }}
                        className="px-3 py-1.5 text-xs text-neutral-500 hover:text-neutral-900"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveResponse(review._id)}
                        disabled={submitting}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-black text-xs font-bold hover:bg-amber-600 cursor-pointer"
                      >
                        {submitting ? 'Saving...' : isEditingResponse ? 'Update Response' : 'Post Response'}
                      </button>
                    </div>
                  </div>
                ) : ownerReply ? (
                  <div className="p-3 pl-4 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border-l-2 border-amber-500 space-y-1">
                    <div className="flex items-center justify-between text-xs font-semibold text-neutral-900 dark:text-white">
                      <span className="flex items-center gap-1.5">
                        <CornerDownRight className="w-3.5 h-3.5 text-amber-500" /> Your Response:
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setRespondingTo(review._id);
                            setIsEditingResponse(true);
                            setResponseText(ownerReply);
                          }}
                          className="text-[11px] text-neutral-500 hover:text-amber-500 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteResponse(review._id)}
                          className="text-[11px] text-neutral-400 hover:text-red-500 inline-flex items-center gap-0.5 cursor-pointer"
                          title="Delete response"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed pl-5 whitespace-pre-line">
                      {ownerReply}
                    </p>
                  </div>
                ) : (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setRespondingTo(review._id);
                        setIsEditingResponse(false);
                        setResponseText('');
                      }}
                      className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" /> Respond to Customer
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
