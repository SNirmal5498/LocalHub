import React, { useEffect, useState } from 'react';
import { Star, X, AlertCircle, Image as ImageIcon, CheckCircle2 } from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { Review } from '../../types/index.js';

interface WriteReviewModalProps {
  businessId: string;
  businessName: string;
  productId?: string;
  productName?: string;
  purchasedVariantLabel?: string;
  orderId?: string;
  editingReview?: Review | null;
  isOpen: boolean;
  onClose: () => void;
  onReviewSubmitted: () => void;
}

const STAR_LABELS: Record<number, string> = {
  5: 'Outstanding!',
  4: 'Very Good',
  3: 'Average',
  2: 'Needs Improvement',
  1: 'Disappointing',
};

export const WriteReviewModal: React.FC<WriteReviewModalProps> = ({
  businessId,
  businessName,
  productId,
  productName,
  purchasedVariantLabel,
  orderId,
  editingReview,
  isOpen,
  onClose,
  onReviewSubmitted,
}) => {
  const { user } = useAuth();
  const isProductReview = Boolean(productId || editingReview?.reviewType === 'product');

  const [rating, setRating] = useState(5);
  const [customerServiceRating, setCustomerServiceRating] = useState<number>(0);
  const [deliveryRating, setDeliveryRating] = useState<number>(0);
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [hoverRating, setHoverRating] = useState(0);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingReview) {
      setRating(editingReview.rating || 5);
      setCustomerServiceRating(editingReview.customerServiceRating || 0);
      setDeliveryRating(editingReview.deliveryRating || 0);
      setTitle(editingReview.title || '');
      setComment(editingReview.comment || '');
      setImages(Array.isArray(editingReview.images) ? editingReview.images : []);
    } else {
      setRating(5);
      setCustomerServiceRating(0);
      setDeliveryRating(0);
      setTitle('');
      setComment('');
      setImages([]);
    }
  }, [isOpen, editingReview]);

  if (!isOpen) return null;

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (images.length >= 4) {
      setError('You can attach up to 4 images per review.');
      return;
    }

    setUploadingPhoto(true);
    setError(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });

      const res = await api.uploadImage(dataUrl, 'localhub_reviews');
      if (res.success && res.data?.url) {
        setImages(prev => (prev.length < 4 ? [...prev, res.data.url] : prev));
      } else {
        setError(res.message || 'Image could not be uploaded.');
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to process selected photo.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setError('Please sign in to write a review.');
      return;
    }
    if (comment.trim().length < 3) {
      setError('Please share at least a few words (3+ characters) about your experience.');
      return;
    }

    setLoading(true);
    setError(null);

    const res = editingReview
      ? await api.updateReview(editingReview._id, {
          rating,
          title: title.trim(),
          comment: comment.trim(),
          images,
          ...(!isProductReview
            ? {
                customerServiceRating: customerServiceRating > 0 ? customerServiceRating : null,
                deliveryRating: deliveryRating > 0 ? deliveryRating : null,
              }
            : {}),
        })
      : await api.createReview({
          businessId,
          ...(productId ? { productId } : {}),
          rating,
          title: title.trim(),
          comment: comment.trim(),
          orderId,
          images,
          ...(!isProductReview
            ? {
                ...(customerServiceRating > 0 ? { customerServiceRating } : {}),
                ...(deliveryRating > 0 ? { deliveryRating } : {}),
              }
            : {}),
        });

    setLoading(false);

    if (res.success) {
      onReviewSubmitted();
      onClose();
    } else {
      setError(res.message || 'Failed to save review.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10">
        <div className="flex items-center justify-between pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="font-bold text-lg text-neutral-900 dark:text-neutral-100">
              {editingReview ? 'Edit Your Review' : isProductReview ? 'Review Product' : 'Review Storefront'}
            </h3>
            <p className="text-xs text-neutral-500 mt-0.5">
              {isProductReview ? (
                <>
                  Product: <span className="font-semibold text-neutral-700 dark:text-neutral-300">{productName || editingReview?.productName}</span>
                  {(purchasedVariantLabel || editingReview?.variantName) && (
                    <span className="ml-1 text-amber-600 dark:text-amber-400">
                      ({purchasedVariantLabel || editingReview?.variantName})
                    </span>
                  )}
                </>
              ) : (
                <>
                  Storefront: <span className="font-semibold text-neutral-700 dark:text-neutral-300">{businessName}</span>
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="my-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {/* Overall Star Selector */}
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-2">
              {isProductReview ? 'Product Rating *' : 'Overall Business Rating *'}
            </label>
            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map(star => (
                <button
                  type="button"
                  key={star}
                  onClick={() => setRating(star)}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  className="p-1 text-amber-400 hover:scale-115 transition-transform cursor-pointer"
                >
                  <Star
                    className={`w-7 h-7 ${
                      (hoverRating || rating) >= star
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-neutral-300 dark:text-neutral-700'
                    }`}
                  />
                </button>
              ))}
              <span className="text-xs font-bold text-neutral-700 dark:text-neutral-300 pl-2">
                {STAR_LABELS[rating]}
              </span>
            </div>
          </div>

          {/* Optional Business Sub-Ratings */}
          {!isProductReview && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/70 dark:border-neutral-800">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Customer Service (optional)
                </label>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setCustomerServiceRating(prev => (prev === s ? 0 : s))}
                      className="p-0.5 cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          customerServiceRating >= s
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-neutral-300 dark:text-neutral-700'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Delivery &amp; Fulfilment (optional)
                </label>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map(s => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setDeliveryRating(prev => (prev === s ? 0 : s))}
                      className="p-0.5 cursor-pointer"
                    >
                      <Star
                        className={`w-4 h-4 ${
                          deliveryRating >= s
                            ? 'fill-amber-400 text-amber-400'
                            : 'text-neutral-300 dark:text-neutral-700'
                        }`}
                      />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Headline / Title */}
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
              Review Headline (optional)
            </label>
            <input
              type="text"
              maxLength={120}
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="Summarize what stood out (e.g., Great craftsmanship & fast pickup)"
              className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Written Feedback */}
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
              Written Feedback *
            </label>
            <textarea
              rows={4}
              required
              maxLength={2000}
              placeholder={
                isProductReview
                  ? 'Share quality, fit/size, packaging, or usability notes for fellow shoppers...'
                  : 'What did you order or enjoy most? How was service, quality, or speed?'
              }
              value={comment}
              onChange={e => setComment(e.target.value)}
              className="w-full p-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Photo Attachments */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Photos (optional, max 4)
              </label>
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
                <span>{uploadingPhoto ? 'Uploading...' : 'Add Photo'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploadingPhoto || images.length >= 4}
                  onChange={handlePhotoUpload}
                  className="hidden"
                />
              </label>
            </div>
            {images.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {images.map((img, idx) => (
                  <div key={idx} className="relative w-16 h-16 rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-700">
                    <img src={img} alt={`Preview ${idx + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setImages(prev => prev.filter((_, i) => i !== idx))}
                      className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/75 text-white hover:bg-red-600"
                      title="Remove photo"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {orderId && !editingReview && (
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Linked to your order for backend verification.
            </p>
          )}

          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || uploadingPhoto}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-md transition-colors disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Saving...' : editingReview ? 'Save Changes' : 'Publish Review'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
