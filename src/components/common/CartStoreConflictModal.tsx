import React, { useState } from 'react';
import { Store, AlertTriangle, ArrowRight, X, ShoppingBag } from 'lucide-react';
import { useCart } from '../../context/CartContext.js';
import { formatCurrency } from '../../utils/currency.js';

export const CartStoreConflictModal: React.FC = () => {
  const {
    pendingStoreConflict,
    confirmKeepCurrentCart,
    confirmSwitchStoreAndAdd,
  } = useCart();

  const [switching, setSwitching] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!pendingStoreConflict) return null;

  const {
    product,
    variant,
    quantity,
    requestedBusinessName,
    currentBusinessName,
    currentItemCount,
  } = pendingStoreConflict;

  const unitPrice = variant
    ? variant.discountPrice !== null && variant.discountPrice !== undefined
      ? variant.discountPrice
      : variant.price
    : product.discountPrice !== null && product.discountPrice !== undefined
      ? product.discountPrice
      : product.price;

  const handleSwitch = async () => {
    setSwitching(true);
    setErrorMsg(null);
    const res = await confirmSwitchStoreAndAdd();
    setSwitching(false);
    if (!res.success && res.message) {
      setErrorMsg(res.message);
    }
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="store-conflict-modal-title"
    >
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 space-y-5 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
                One Merchant Per Checkout
              </span>
              <h3
                id="store-conflict-modal-title"
                className="text-base font-black text-neutral-900 dark:text-white"
              >
                Switch Store Cart?
              </h3>
            </div>
          </div>
          <button
            type="button"
            disabled={switching}
            onClick={() => {
              setErrorMsg(null);
              confirmKeepCurrentCart();
            }}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs sm:text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
          You already have items from another store in your cart. To add products from this store, your current cart must be cleared.
        </p>

        <div className="space-y-2.5 text-xs">
          <div className="p-3 rounded-2xl bg-neutral-50 dark:bg-neutral-800/70 border border-neutral-200/80 dark:border-neutral-700/70 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <ShoppingBag className="w-4 h-4 text-neutral-500 shrink-0" />
              <div className="min-w-0">
                <span className="text-[10px] uppercase tracking-wider text-neutral-400 block">
                  Current Cart ({currentItemCount} item{currentItemCount === 1 ? '' : 's'})
                </span>
                <span className="font-bold text-neutral-900 dark:text-white truncate block">
                  {currentBusinessName}
                </span>
              </div>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Store className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="min-w-0">
                <span className="text-[10px] uppercase tracking-wider text-amber-700 dark:text-amber-300 block">
                  New Store Item
                </span>
                <span className="font-bold text-neutral-900 dark:text-white truncate block">
                  {requestedBusinessName} · {product.name}
                  {variant ? ` (${variant.name})` : ''}
                </span>
              </div>
            </div>
            <span className="font-bold text-neutral-900 dark:text-white shrink-0 tabular-nums">
              {quantity} × {formatCurrency(unitPrice)}
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
          <button
            type="button"
            disabled={switching}
            onClick={() => {
              setErrorMsg(null);
              confirmKeepCurrentCart();
            }}
            className="flex-1 py-2.5 px-4 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 font-bold text-xs transition-colors"
          >
            Keep Current Cart
          </button>
          <button
            type="button"
            disabled={switching}
            onClick={() => void handleSwitch()}
            className="flex-1 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {switching ? (
              'Switching Store...'
            ) : (
              <>
                Clear Cart and Switch Store <ArrowRight className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
