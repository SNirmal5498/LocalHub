import React, { useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { Offer, OfferRedemptionItem } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { X, Tag, Clock, Users, TrendingUp, AlertCircle } from 'lucide-react';

interface OfferDetailModalProps {
  offer: Offer;
  onClose: () => void;
}

export const OfferDetailModal: React.FC<OfferDetailModalProps> = ({ offer, onClose }) => {
  const [redemptions, setRedemptions] = useState<OfferRedemptionItem[]>([]);
  const [liveOffer, setLiveOffer] = useState<Offer>(offer);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      const res = await api.getOfferRedemptions(offer._id);
      if (!active) return;
      if (res.success && res.data) {
        if (res.data.offer) setLiveOffer(res.data.offer);
        setRedemptions(Array.isArray(res.data.redemptions) ? res.data.redemptions : []);
      } else {
        setError(res.message || 'Unable to load redemption history.');
      }
      setLoading(false);
    }
    load();
    return () => {
      active = false;
    };
  }, [offer._id]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-5">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <div className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-amber-500" />
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                {liveOffer.title}
              </h3>
              {liveOffer.couponCode && (
                <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                  {liveOffer.couponCode}
                </span>
              )}
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              {liveOffer.ruleDescription || liveOffer.description || 'Promotional discount campaign'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
            aria-label="Close offer details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Performance Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-800">
            <span className="text-[11px] text-neutral-500 block">Status</span>
            <strong className="uppercase text-neutral-900 dark:text-white">
              {liveOffer.lifecycleStatus || (liveOffer.isActive ? 'active' : 'paused')}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-800">
            <span className="text-[11px] text-neutral-500 flex items-center gap-1">
              <Users className="w-3 h-3" /> Redemptions
            </span>
            <strong className="text-neutral-900 dark:text-white tabular-nums">
              {liveOffer.usedCount || 0} / {liveOffer.usageLimit ?? '∞'}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-800">
            <span className="text-[11px] text-neutral-500 flex items-center gap-1">
              <TrendingUp className="w-3 h-3" /> Discount Given
            </span>
            <strong className="text-emerald-600 dark:text-emerald-400 tabular-nums">
              {formatCurrency(Number(liveOffer.totalDiscountGiven || 0))}
            </strong>
          </div>
          <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-800">
            <span className="text-[11px] text-neutral-500 flex items-center gap-1">
              <Clock className="w-3 h-3" /> Ends
            </span>
            <strong className="text-neutral-900 dark:text-white">
              {liveOffer.endDate ? new Date(liveOffer.endDate).toLocaleDateString() : 'No end date'}
            </strong>
          </div>
        </div>

        {/* Redemption History */}
        <div className="space-y-2.5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
            Customer Redemption History ({redemptions.length})
          </h4>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs text-neutral-500">Loading usage history...</div>
          ) : redemptions.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 text-center text-xs text-neutral-500">
              No successful orders have redeemed this offer yet.
            </div>
          ) : (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 rounded-xl border border-neutral-200/80 dark:border-neutral-800 overflow-hidden">
              {redemptions.map(item => (
                <div
                  key={item._id}
                  className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs bg-white dark:bg-neutral-900"
                >
                  <div>
                    <span className="font-mono font-bold text-neutral-900 dark:text-white">
                      #{item.orderNumber}
                    </span>
                    <span className="text-neutral-400 mx-1.5">·</span>
                    <span className="font-medium text-neutral-700 dark:text-neutral-300">
                      {item.customerName}
                    </span>
                    <span className="block text-[10px] text-neutral-400">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="text-right tabular-nums">
                    <span className="font-bold text-emerald-600 dark:text-emerald-400 block">
                      -{formatCurrency(item.discountAmount)}
                    </span>
                    <span className="text-[10px] text-neutral-500">
                      Final Order: {formatCurrency(item.finalTotal)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
