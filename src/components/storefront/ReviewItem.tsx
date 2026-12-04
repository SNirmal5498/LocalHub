import React, { useState } from 'react';
import { Review } from '../../types/index.js';
import { RatingStars } from '../common/RatingStars.js';
import {
  CheckCircle2,
  CornerDownRight,
  ThumbsUp,
  Edit2,
  Trash2,
  Flag,
  Layers,
  AlertCircle,
} from 'lucide-react';

interface ReviewItemProps {
  review: Review;
  storeName?: string;
  canInteract?: boolean;
  onToggleHelpful?: (reviewId: string) => void;
  onEdit?: (review: Review) => void;
  onDelete?: (reviewId: string) => void;
  onReport?: (reviewId: string, category: string, reason: string) => Promise<{ success: boolean; message?: string }>;
}

const REPORT_CATEGORIES = [
  { id: 'spam', label: 'Spam / Promotional' },
  { id: 'abuse', label: 'Abusive / Harassment' },
  { id: 'threats', label: 'Threats / Hate Speech' },
  { id: 'personal_info', label: 'Personal Information Exposed' },
  { id: 'irrelevant', label: 'Off-topic / Irrelevant' },
  { id: 'other', label: 'Other Policy Issue' },
];

export const ReviewItem: React.FC<ReviewItemProps> = ({
  review,
  storeName = 'Store Owner',
  canInteract = false,
  onToggleHelpful,
  onEdit,
  onDelete,
  onReport,
}) => {
  const [reportOpen, setReportOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState('spam');
  const [reportReason, setReportReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<{ text: string; error?: boolean } | null>(null);

  const formattedDate = new Date(review.createdAt).toLocaleDateString('en-IN', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const ownerResponseText =
    typeof review.ownerResponse === 'object' && review.ownerResponse !== null
      ? (review.ownerResponse as any).text || ''
      : review.ownerResponse || '';

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onReport) return;
    if (reportReason.trim().length < 5) {
      setReportFeedback({ text: 'Please describe the issue (at least 5 characters).', error: true });
      return;
    }
    setReporting(true);
    const res = await onReport(review._id, reportCategory, reportReason.trim());
    setReporting(false);
    if (res.success) {
      setReportFeedback({ text: res.message || 'Submitted for moderator review.' });
      setReportReason('');
      setReportOpen(false);
    } else {
      setReportFeedback({ text: res.message || 'Unable to submit report.', error: true });
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-sm text-neutral-900 dark:text-neutral-100">
              {review.customerName}
            </span>
            {review.verifiedPurchase === true && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-[10px] text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200/70 dark:border-emerald-800/60">
                <CheckCircle2 className="w-3 h-3" /> Verified Purchase
              </span>
            )}
            {review.isOwnReview && (
              <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                Your Review
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-400">
            <span>{formattedDate}</span>
            {review.editedAt && <span>· Edited</span>}
            {review.variantName && (
              <span className="inline-flex items-center gap-1 text-neutral-500 dark:text-neutral-400">
                · <Layers className="w-3 h-3 text-amber-500" /> {review.variantName}
              </span>
            )}
          </div>
        </div>

        <RatingStars rating={review.rating} size="sm" showText={false} />
      </div>

      {/* Review Title */}
      {review.title && (
        <h4 className="font-bold text-xs sm:text-sm text-neutral-900 dark:text-white">
          {review.title}
        </h4>
      )}

      {/* Business Sub-ratings */}
      {(review.customerServiceRating || review.deliveryRating) && (
        <div className="flex flex-wrap gap-2 text-[11px]">
          {review.customerServiceRating && (
            <span className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-medium">
              Customer Service: <strong className="text-amber-600 dark:text-amber-400">{review.customerServiceRating}/5 ★</strong>
            </span>
          )}
          {review.deliveryRating && (
            <span className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-medium">
              Delivery &amp; Fulfilment: <strong className="text-amber-600 dark:text-amber-400">{review.deliveryRating}/5 ★</strong>
            </span>
          )}
        </div>
      )}

      {/* Review Comment */}
      <p className="text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
        {review.comment}
      </p>

      {/* Customer Photos */}
      {Array.isArray(review.images) && review.images.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {review.images.map((img, idx) => (
            <a
              key={idx}
              href={img}
              target="_blank"
              rel="noopener noreferrer"
              className="w-16 h-16 rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-700 hover:opacity-90 transition-opacity"
            >
              <img src={img} alt={`Customer upload ${idx + 1}`} className="w-full h-full object-cover" />
            </a>
          ))}
        </div>
      )}

      {/* Merchant Response */}
      {ownerResponseText && (
        <div className="pt-2 pl-4 border-l-2 border-amber-500 bg-neutral-50 dark:bg-neutral-800/40 p-3 rounded-r-xl space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-neutral-900 dark:text-neutral-100">
            <span className="flex items-center gap-1.5">
              <CornerDownRight className="w-3.5 h-3.5 text-amber-500" />
              <span>Response from {storeName}</span>
            </span>
            {review.ownerRespondedAt && (
              <span className="text-[10px] font-normal text-neutral-400">
                {new Date(review.ownerRespondedAt).toLocaleDateString()}
                {review.ownerResponseEditedAt ? ' (edited)' : ''}
              </span>
            )}
          </div>
          <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed pl-5 whitespace-pre-line">
            {ownerResponseText}
          </p>
        </div>
      )}

      {reportFeedback && (
        <div
          className={`p-2 rounded-lg text-[11px] flex items-center gap-1.5 ${
            reportFeedback.error
              ? 'bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400'
              : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
          }`}
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{reportFeedback.text}</span>
        </div>
      )}

      {/* Interactive Footer */}
      <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2">
          {onToggleHelpful && (
            <button
              type="button"
              disabled={!canInteract}
              onClick={() => onToggleHelpful(review._id)}
              title={canInteract ? 'Mark review as helpful' : 'Sign in to vote'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors ${
                review.helpfulVotedByMe
                  ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 font-bold'
                  : 'border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-400 hover:border-amber-400'
              } ${canInteract ? 'cursor-pointer' : 'opacity-70 cursor-default'}`}
            >
              <ThumbsUp className="w-3 h-3" />
              <span>Helpful ({review.helpfulCount || 0})</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {review.isOwnReview && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(review)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 font-semibold cursor-pointer"
            >
              <Edit2 className="w-3 h-3" /> Edit
            </button>
          )}
          {review.isOwnReview && onDelete && (
            <button
              type="button"
              onClick={() => onDelete(review._id)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold cursor-pointer"
            >
              <Trash2 className="w-3 h-3" /> Delete
            </button>
          )}
          {!review.isOwnReview && canInteract && onReport && (
            <button
              type="button"
              onClick={() => setReportOpen(prev => !prev)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-neutral-400 hover:text-amber-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
            >
              <Flag className="w-3 h-3" /> Report
            </button>
          )}
        </div>
      </div>

      {reportOpen && (
        <form
          onSubmit={handleSubmitReport}
          className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-2"
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
              Reason:
            </label>
            <select
              value={reportCategory}
              onChange={e => setReportCategory(e.target.value)}
              className="px-2 py-1 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
            >
              {REPORT_CATEGORIES.map(c => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            value={reportReason}
            onChange={e => setReportReason(e.target.value)}
            placeholder="Describe why this violates review guidelines (e.g., spam, personal phone number)..."
            className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReportOpen(false)}
              className="px-2.5 py-1 text-[11px] text-neutral-500"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={reporting}
              className="px-3 py-1 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-[11px] cursor-pointer"
            >
              {reporting ? 'Submitting...' : 'Submit Report'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
