import React, { useState } from 'react';
import { Offer } from '../../types/index.js';
import { Tag, Copy, Check, Clock, AlertCircle } from 'lucide-react';
import { useCart } from '../../context/CartContext.js';
import { formatCurrency } from '../../utils/currency.js';

interface OfferCardProps {
  offer: Offer;
}

export const OfferCard: React.FC<OfferCardProps> = ({ offer }) => {
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { applyCoupon, setIsCartOpen, businessId } = useCart();

  const handleCopy = () => {
    if (!offer.couponCode) return;
    navigator.clipboard.writeText(offer.couponCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApply = async () => {
    if (!offer.couponCode) return;
    setFeedback(null);
    if (!businessId || businessId !== offer.business) {
      setFeedback('Add items from this store to your bag first, then apply this code.');
      return;
    }
    const res = await applyCoupon(offer.couponCode);
    if (res.success) {
      setIsCartOpen(true);
    } else if (res.message) {
      setFeedback(res.message);
    }
  };

  const scopeBadge =
    offer.scope === 'products'
      ? `${offer.applicableProducts?.length || 0} Product Offer`
      : offer.scope === 'categories'
        ? `${(offer.applicableCategories || []).join(', ')}`
        : 'Storewide';

  return (
    <div className="rounded-2xl border border-dashed border-amber-300 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/20 p-5 flex flex-col justify-between gap-3">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5" />
            {offer.discountType === 'percentage'
              ? `${offer.discountValue}% Off${offer.maximumDiscount ? ` (Up to ${formatCurrency(offer.maximumDiscount)})` : ''}`
              : `${formatCurrency(offer.discountValue)} Flat Discount`}
          </span>

          {offer.couponCode ? (
            <div className="flex items-center gap-1">
              <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100">
                {offer.couponCode}
              </span>
              <button
                type="button"
                onClick={handleCopy}
                className="p-1 hover:text-amber-600 dark:hover:text-amber-400 text-neutral-400 transition-colors"
                title="Copy coupon code"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          ) : (
            <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
              Auto Applied
            </span>
          )}
        </div>

        <h4 className="font-bold text-sm text-neutral-900 dark:text-neutral-100">
          {offer.title}
        </h4>

        {offer.description && (
          <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1 leading-relaxed">
            {offer.description}
          </p>
        )}

        <div className="flex flex-wrap gap-2 mt-2 text-[10px] text-neutral-500">
          <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-neutral-800 border border-amber-200/70 dark:border-neutral-700">
            Scope: {scopeBadge}
          </span>
          {offer.endDate && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/80 dark:bg-neutral-800 border border-amber-200/70 dark:border-neutral-700">
              <Clock className="w-2.5 h-2.5" /> Ends {new Date(offer.endDate).toLocaleDateString()}
            </span>
          )}
        </div>

        {feedback && (
          <p className="text-[11px] text-red-600 dark:text-red-400 mt-2 flex items-center gap-1">
            <AlertCircle className="w-3 h-3 shrink-0" /> {feedback}
          </p>
        )}
      </div>

      <div className="pt-3 border-t border-amber-200/60 dark:border-amber-900/40 flex items-center justify-between text-[11px] text-neutral-500">
        <div>
          {offer.minimumOrder ? (
            <span>Min. Order {formatCurrency(offer.minimumOrder)}</span>
          ) : (
            <span>No minimum order</span>
          )}
        </div>

        {offer.couponCode && (
          <button
            type="button"
            onClick={handleApply}
            className="font-bold text-amber-600 dark:text-amber-400 hover:underline"
          >
            Apply to Order
          </button>
        )}
      </div>
    </div>
  );
};
