import React, { useState, useEffect } from 'react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { SuperAdminReviewsWorkspace } from '../../components/admin/SuperAdminReviewsWorkspace.js';
import { Review } from '../../types/index.js';
import { RatingStars } from '../../components/common/RatingStars.js';
import {
  Trash2,
  AlertTriangle,
  ShieldCheck,
  EyeOff,
  Eye,
  Flag,
  Search,
  X,
  Store,
  Package,
  CheckCircle2,
  Clock,
} from 'lucide-react';

interface ModerationModalState {
  isOpen: boolean;
  review: Review | null;
  action: 'reject' | 'hide' | 'flag' | 'delete' | null;
  category: string;
  reason: string;
  loading: boolean;
  error?: string | null;
}

const MODERATION_CRITERIA = [
  { id: 'spam', label: 'Spam / Promotional Links' },
  { id: 'abuse', label: 'Abusive Language / Harassment' },
  { id: 'threats', label: 'Threats / Hate Speech' },
  { id: 'personal_info', label: 'Personal Information (Phone/Address)' },
  { id: 'irrelevant', label: 'Off-Topic / Irrelevant Content' },
  { id: 'other', label: 'Other Policy Violation' },
];

const LegacyAdminReviewsView: React.FC = () => {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [ratingFilter, setRatingFilter] = useState('all');

  // Moderation Modal
  const [modalState, setModalState] = useState<ModerationModalState>({
    isOpen: false,
    review: null,
    action: null,
    category: 'spam',
    reason: '',
    loading: false,
    error: null,
  });

  const loadReviews = async () => {
    setLoading(true);
    const res = await api.getAdminReviews({
      q: searchTerm || undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
      reviewType: typeFilter !== 'all' ? typeFilter : undefined,
      rating: ratingFilter !== 'all' ? ratingFilter : undefined,
    });
    if (res.success && Array.isArray(res.data)) {
      setReviews(res.data);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadReviews();
  }, [statusFilter, typeFilter, ratingFilter]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void loadReviews();
  };

  const openModal = (review: Review, action: 'reject' | 'hide' | 'flag' | 'delete') => {
    setModalState({
      isOpen: true,
      review,
      action,
      category: 'spam',
      reason: '',
      loading: false,
      error: null,
    });
  };

  const closeModal = () => {
    setModalState({
      isOpen: false,
      review: null,
      action: null,
      category: 'spam',
      reason: '',
      loading: false,
      error: null,
    });
  };

  const handleConfirmAction = async () => {
    if (!modalState.review || !modalState.action) return;

    if (modalState.action !== 'delete' && modalState.reason.trim().length < 5) {
      setModalState(prev => ({
        ...prev,
        error: 'Please enter a specific policy reason (at least 5 characters).',
      }));
      return;
    }

    setModalState(prev => ({ ...prev, loading: true, error: null }));

    if (modalState.action === 'delete') {
      const res = await api.deleteAdminReview(modalState.review._id);
      if (res.success) {
        setReviews(prev => prev.filter(r => r._id !== modalState.review!._id));
        closeModal();
      } else {
        setModalState(prev => ({
          ...prev,
          loading: false,
          error: res.message || 'Failed to delete review.',
        }));
      }
    } else {
      const nextStatus =
        modalState.action === 'reject'
          ? 'rejected'
          : modalState.action === 'hide'
            ? 'hidden'
            : 'flagged';
      const res = await api.moderateAdminReview(
        modalState.review._id,
        nextStatus,
        modalState.reason.trim(),
        modalState.category
      );
      if (res.success && res.data) {
        setReviews(prev =>
          prev.map(r => (r._id === modalState.review!._id ? { ...r, ...res.data } : r))
        );
        closeModal();
      } else {
        setModalState(prev => ({
          ...prev,
          loading: false,
          error: res.message || 'Failed to moderate review.',
        }));
      }
    }
  };

  const handleApproveReview = async (review: Review) => {
    const res = await api.moderateAdminReview(
      review._id,
      'published',
      'Meets LocalHub community & review authenticity guidelines.',
      'policy_compliant'
    );
    if (res.success && res.data) {
      setReviews(prev => prev.map(r => (r._id === review._id ? { ...r, ...res.data } : r)));
    }
  };

  const getStatusBadge = (status?: string) => {
    switch (status) {
      case 'rejected':
      case 'hidden':
        return 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-400 border border-red-200 dark:border-red-800';
      case 'pending':
      case 'flagged':
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400 border border-amber-200 dark:border-amber-800';
      case 'published':
      default:
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800';
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header & Impartiality Policy Banner */}
      <div className="space-y-2">
        <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
          Review Moderation &amp; Trust Governance
        </h1>
        <p className="text-xs text-neutral-500">
          Review reported/pending feedback impartially using objective policy criteria and maintain auditable moderation history.
        </p>
        <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/25 border border-sky-200/70 dark:border-sky-900/50 text-[11px] text-sky-900 dark:text-sky-200 flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
          <span>
            <strong>Moderation Neutrality Rule:</strong> Apply policy criteria equally to positive (4-5★) and negative (1-2★) reviews. Reject or hide only for objective violations (spam, abuse, threats, exposed personal info, or irrelevant content).
          </span>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
          <form onSubmit={handleSearchSubmit} className="flex-1 relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search customer, store, product, variant, or review text..."
              className="w-full pl-9 pr-20 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors"
            >
              Filter
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={typeFilter}
              onChange={e => setTypeFilter(e.target.value)}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Types</option>
              <option value="product">Product Reviews</option>
              <option value="business">Store Reviews</option>
            </select>

            <select
              value={ratingFilter}
              onChange={e => setRatingFilter(e.target.value)}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Stars</option>
              <option value="5">5 Stars</option>
              <option value="4">4 Stars</option>
              <option value="3">3 Stars</option>
              <option value="2">2 Stars</option>
              <option value="1">1 Star</option>
            </select>
          </div>
        </div>

        {/* Status Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {[
            { id: 'all', label: 'All Reviews' },
            { id: 'published', label: 'Published' },
            { id: 'reported', label: 'Reported' },
            { id: 'pending', label: 'Pending' },
            { id: 'flagged', label: 'Flagged' },
            { id: 'rejected', label: 'Rejected' },
            { id: 'hidden', label: 'Hidden' },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                statusFilter === tab.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Review List */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Querying customer reviews...</p>
        </div>
      ) : reviews.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3 bg-white dark:bg-neutral-900">
          <ShieldCheck className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No reviews match the criteria
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Try adjusting your search query, rating, or status filters.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {reviews.map(review => {
            const isSuppressed = review.status === 'hidden' || review.status === 'rejected';
            const isProduct = review.reviewType === 'product';

            return (
              <div
                key={review._id}
                className={`p-5 rounded-2xl bg-white dark:bg-neutral-900 border transition-all space-y-3 shadow-xs ${
                  isSuppressed
                    ? 'border-red-200 dark:border-red-950/60 bg-red-50/20'
                    : 'border-neutral-200/80 dark:border-neutral-800'
                }`}
              >
                {/* Header row */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-neutral-900 dark:text-white">
                      {review.customerName}
                    </span>
                    <span className="text-xs text-neutral-400">reviewed</span>
                    <span className="font-semibold text-xs text-neutral-800 dark:text-neutral-200 flex items-center gap-1">
                      {isProduct ? (
                        <>
                          <Package className="w-3.5 h-3.5 text-sky-500" />
                          {review.productName || 'Product'} · <span className="text-neutral-500">{review.businessName}</span>
                        </>
                      ) : (
                        <>
                          <Store className="w-3.5 h-3.5 text-amber-500" />
                          {review.businessName || 'Local Store'}
                        </>
                      )}
                    </span>
                    {review.verifiedPurchase && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                        <CheckCircle2 className="w-2.5 h-2.5" /> Verified
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${getStatusBadge(
                        review.status
                      )}`}
                    >
                      {review.status || 'published'}
                    </span>
                    {(review.reportCount || 0) > 0 && (
                      <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300 text-[10px] font-bold">
                        {review.reportCount} Report{review.reportCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 self-end sm:self-auto">
                    <RatingStars rating={review.rating} size="sm" showText={false} />
                    <span className="text-[11px] text-neutral-400">
                      {new Date(review.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                {/* Review Content */}
                <div className="bg-neutral-50/50 dark:bg-neutral-800/30 p-3 rounded-xl border border-neutral-100 dark:border-neutral-800 space-y-1">
                  {review.title && (
                    <h4 className="text-xs font-bold text-neutral-900 dark:text-white">
                      {review.title}
                    </h4>
                  )}
                  <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                    {review.comment}
                  </p>
                </div>

                {/* Reported Details if any */}
                {Array.isArray(review.reports) && review.reports.length > 0 && (
                  <div className="p-2.5 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-[11px] space-y-1">
                    <span className="font-bold text-amber-800 dark:text-amber-300 block">
                      User Reports ({review.reports.length}):
                    </span>
                    {review.reports.slice(0, 3).map((rep, idx) => (
                      <p key={idx} className="text-neutral-700 dark:text-neutral-300">
                        [{rep.category}] {rep.reason}
                      </p>
                    ))}
                  </div>
                )}

                {/* Moderation Reason Banner */}
                {isSuppressed && review.moderationReason && (
                  <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-red-500" />
                      <span>
                        <strong>{review.status?.toUpperCase()}:</strong>{' '}
                        {review.moderationCategory ? `[${review.moderationCategory}] ` : ''}
                        {review.moderationReason}
                      </span>
                    </div>
                    {review.moderatedBy && (
                      <span className="text-[10px] text-red-500 shrink-0">
                        by {review.moderatedBy}
                      </span>
                    )}
                  </div>
                )}

                {/* Merchant Response if any */}
                {review.ownerResponse && (
                  <div className="pl-3.5 border-l-2 border-amber-500 text-xs text-neutral-600 dark:text-neutral-400 italic">
                    <strong className="text-neutral-900 dark:text-white not-italic">
                      Merchant Response:
                    </strong>{' '}
                    "{String(review.ownerResponse)}"
                  </div>
                )}

                {/* Moderation History Audit */}
                {Array.isArray(review.moderationHistory) && review.moderationHistory.length > 0 && (
                  <details className="text-[11px] text-neutral-500">
                    <summary className="cursor-pointer font-semibold inline-flex items-center gap-1 hover:text-neutral-800 dark:hover:text-neutral-200">
                      <Clock className="w-3 h-3" />
                      Moderation History ({review.moderationHistory.length})
                    </summary>
                    <ul className="mt-1.5 pl-4 space-y-1 border-l border-neutral-200 dark:border-neutral-700">
                      {review.moderationHistory.map((h, idx) => (
                        <li key={idx}>
                          {h.previousStatus} → <strong>{h.newStatus}</strong>{' '}
                          {h.category ? `(${h.category})` : ''} by {h.moderator}: {h.reason || '—'}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {/* Moderation Controls */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  {review.status !== 'published' && (
                    <button
                      onClick={() => void handleApproveReview(review)}
                      className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Approve / Publish
                    </button>
                  )}

                  {review.status !== 'rejected' && (
                    <button
                      onClick={() => openModal(review, 'reject')}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-red-50 hover:bg-red-100 dark:bg-red-950/30 text-red-700 dark:text-red-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" /> Reject
                    </button>
                  )}

                  {review.status !== 'hidden' && (
                    <button
                      onClick={() => openModal(review, 'hide')}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <EyeOff className="w-3.5 h-3.5" /> Hide
                    </button>
                  )}

                  {review.status !== 'flagged' && (
                    <button
                      onClick={() => openModal(review, 'flag')}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <Flag className="w-3.5 h-3.5" /> Flag
                    </button>
                  )}

                  <button
                    onClick={() => openModal(review, 'delete')}
                    className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                    title="Permanently remove review from database"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Moderation Modal */}
      {modalState.isOpen && modalState.review && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white capitalize">
                {modalState.action === 'delete' ? 'Delete Review' : `${modalState.action} Review`}
              </h3>
              <button onClick={closeModal} className="text-neutral-400 hover:text-neutral-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {modalState.action === 'delete'
                ? 'Are you sure you want to permanently remove this review? Product or store rating will be recalculated immediately.'
                : `Record objective policy criteria for updating the review from ${modalState.review.customerName}:`}
            </p>

            {modalState.action !== 'delete' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Policy Criterion
                  </label>
                  <select
                    value={modalState.category}
                    onChange={e => setModalState(prev => ({ ...prev, category: e.target.value }))}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  >
                    {MODERATION_CRITERIA.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Moderation Reason (required, min 5 characters)
                  </label>
                  <textarea
                    rows={3}
                    value={modalState.reason}
                    onChange={e => setModalState(prev => ({ ...prev, reason: e.target.value }))}
                    placeholder="Specify objective policy breach (e.g., Contains unsolicited commercial spam links)..."
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
                  />
                </div>
              </div>
            )}

            {modalState.error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {modalState.error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={closeModal}
                disabled={modalState.loading}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmAction()}
                disabled={modalState.loading}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white shadow-xs transition-colors cursor-pointer ${
                  modalState.action === 'delete' || modalState.action === 'reject'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-sky-600 hover:bg-sky-700'
                }`}
              >
                {modalState.loading
                  ? 'Processing...'
                  : modalState.action === 'delete'
                    ? 'Permanently Delete'
                    : 'Apply Moderation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const AdminReviewsPage: React.FC = () => {
  const { user } = useAuth();
  if (user?.role === 'superadmin') {
    return <SuperAdminReviewsWorkspace />;
  }
  return <LegacyAdminReviewsView />;
};
