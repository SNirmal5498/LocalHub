import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  getCartItemKey,
  getCartItemUnitPrice,
  MAX_CART_ITEM_QUANTITY,
  useCart,
} from '../context/CartContext.js';
import { getCartItemStockPresentation } from '../utils/cartAvailability.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { formatCurrency } from '../utils/currency.js';
import { ReorderResponseData } from '../types/index.js';
import { ReorderSummaryBanner } from '../components/orders/ReorderControls.js';

export const CartPage: React.FC = () => {
  const {
    items,
    businessId,
    businessName,
    itemCount,
    subtotal,
    discount,
    taxAmount,
    taxConfigured,
    couponCode,
    appliedOfferTitle,
    couponWarning,
    clearCouponWarning,
    validatingCart,
    priceChanges,
    unavailableItems,
    hasMultiMerchantConflict,
    conflictingStores,
    hasSuspendedMerchant,
    switchFeedback,
    clearSwitchFeedback,
    resolveMultiMerchantConflict,
    acknowledgePriceChanges,
    removeUnavailableItems,
    revalidateCartDiscounts,
    total,
    updatingItemKeys,
    cartError,
    clearCartError,
    updateQuantity,
    removeFromCart,
    clearCart,
    applyCoupon,
    removeCoupon,
  } = useCart();

  const navigate = useNavigate();
  const location = useLocation();
  const [reorderBanner, setReorderBanner] = useState<ReorderResponseData | null>(() => {
    const st = location.state as { reorderSummary?: ReorderResponseData } | null;
    return st?.reorderSummary || null;
  });
  const [couponInput, setCouponInput] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponMsg, setCouponMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [itemErrors, setItemErrors] = useState<Record<string, string>>({});
  const [draftQtyInputs, setDraftQtyInputs] = useState<Record<string, string>>({});

  useEffect(() => {
    void revalidateCartDiscounts();
  }, []);

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!couponInput.trim()) return;
    setCouponBusy(true);
    setCouponMsg(null);
    const res = await applyCoupon(couponInput.trim());
    setCouponBusy(false);
    if (res.success) {
      setCouponInput('');
      setCouponMsg({ text: res.message || 'Coupon applied.', error: false });
    } else {
      setCouponMsg({ text: res.message || 'Unable to apply coupon.', error: true });
    }
  };

  const handleResolveConflict = async (keepIdOrClear: string) => {
    setResolvingConflict(true);
    await resolveMultiMerchantConflict(keepIdOrClear);
    setResolvingConflict(false);
  };

  const handleQuantityChange = async (itemKey: string, nextQty: number) => {
    clearCartError();
    setItemErrors(prev => {
      const copy = { ...prev };
      delete copy[itemKey];
      return copy;
    });
    const res = await updateQuantity(itemKey, nextQty);
    if (!res.success && res.message) {
      setItemErrors(prev => ({ ...prev, [itemKey]: res.message! }));
    }
    setDraftQtyInputs(prev => {
      const copy = { ...prev };
      delete copy[itemKey];
      return copy;
    });
  };

  const commitDraftQuantity = async (itemKey: string, currentQty: number) => {
    const raw = draftQtyInputs[itemKey];
    if (raw === undefined) return;
    const trimmed = raw.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) {
      setItemErrors(prev => ({
        ...prev,
        [itemKey]: 'Enter a valid whole positive integer quantity.',
      }));
      setDraftQtyInputs(prev => {
        const copy = { ...prev };
        delete copy[itemKey];
        return copy;
      });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_CART_ITEM_QUANTITY) {
      setItemErrors(prev => ({
        ...prev,
        [itemKey]: `Quantity must be between 1 and ${MAX_CART_ITEM_QUANTITY}.`,
      }));
      setDraftQtyInputs(prev => {
        const copy = { ...prev };
        delete copy[itemKey];
        return copy;
      });
      return;
    }
    if (parsed === currentQty) {
      setDraftQtyInputs(prev => {
        const copy = { ...prev };
        delete copy[itemKey];
        return copy;
      });
      return;
    }
    await handleQuantityChange(itemKey, parsed);
  };

  if (items.length === 0 && !hasMultiMerchantConflict && unavailableItems.length === 0) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-20 text-center space-y-4">
        <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
          <ShoppingBag className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
          Your Shopping Cart Is Empty
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 max-w-md mx-auto">
          Browse local storefronts and add products or variants to get started. Checkout is limited to one merchant per order for direct local fulfillment.
        </p>
        <Link
          to="/businesses"
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs"
        >
          Explore Local Stores <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      {/* Page Header + Merchant Badge */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-neutral-200/80 dark:border-neutral-800 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white flex items-center gap-2.5">
            <ShoppingBag className="w-6 h-6 text-amber-500" />
            Shopping Cart ({itemCount})
          </h1>
          <div className="flex flex-wrap items-center gap-2 mt-1.5">
            {businessName && !hasMultiMerchantConflict && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs font-bold">
                <Store className="w-3.5 h-3.5" />
                Merchant: {businessName}
              </span>
            )}
            <span className="text-xs text-neutral-500">
              One merchant per checkout · Items from one local store at a time
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={clearCart}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-rose-600 hover:border-rose-300 w-fit"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear Cart
        </button>
      </div>

      {reorderBanner && (
        <ReorderSummaryBanner
          summary={reorderBanner}
          onDismiss={() => setReorderBanner(null)}
        />
      )}

      {switchFeedback && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <Check className="w-4 h-4 shrink-0" />
            {switchFeedback}
          </span>
          <button type="button" onClick={clearSwitchFeedback} className="underline text-[11px]">
            Dismiss
          </button>
        </div>
      )}

      {/* Recoverable Legacy Multi-Merchant Conflict Resolution */}
      {hasMultiMerchantConflict && (
        <div className="p-6 rounded-3xl bg-amber-50 dark:bg-amber-950/25 border-2 border-amber-300 dark:border-amber-800 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="font-black text-base text-amber-900 dark:text-amber-200">
                Multiple Stores Detected in Your Cart
              </h2>
              <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
                Checkout is strictly limited to one merchant per order. Your items were preserved safely so nothing was lost—choose which store&apos;s items to keep, or clear your cart.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {conflictingStores.map(store => (
              <div
                key={store.businessId}
                className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-amber-200 dark:border-amber-800/60 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-1.5">
                      <Store className="w-4 h-4 text-amber-500" />
                      {store.businessName}
                    </span>
                    <span className="text-[11px] font-semibold text-neutral-500">
                      {store.itemCount} item(s)
                    </span>
                  </div>
                  {!store.isActive && (
                    <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded bg-rose-100 text-rose-700">
                      Currently Unavailable
                    </span>
                  )}
                  <ul className="text-[11px] text-neutral-500 space-y-0.5">
                    {store.items.map((it, idx) => (
                      <li key={idx}>
                        • {it.name} (Qty {it.quantity})
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  disabled={resolvingConflict || !store.isActive}
                  onClick={() => void handleResolveConflict(store.businessId)}
                  className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs disabled:opacity-50"
                >
                  Keep Items from {store.businessName}
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={resolvingConflict}
            onClick={() => void handleResolveConflict('clear')}
            className="px-4 py-2 rounded-xl border border-amber-400/60 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60"
          >
            Clear Entire Cart
          </button>
        </div>
      )}

      {hasSuspendedMerchant && !hasMultiMerchantConflict && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 shrink-0" />
            Storefront &ldquo;{businessName}&rdquo; is currently suspended or inactive and cannot accept orders.
          </span>
          <button
            type="button"
            onClick={clearCart}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px]"
          >
            Clear Cart &amp; Shop Elsewhere
          </button>
        </div>
      )}

      {priceChanges.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" /> Catalog prices updated since added:
            </span>
            <button
              type="button"
              onClick={acknowledgePriceChanges}
              className="px-3 py-1 rounded-lg bg-amber-500 text-neutral-950 font-bold text-[11px]"
            >
              Acknowledge Updated Prices
            </button>
          </div>
          <ul className="space-y-0.5 text-[11px]">
            {priceChanges.map(pc => (
              <li key={pc.key}>
                {pc.name}
                {pc.variantName ? ` (${pc.variantName})` : ''}: {formatCurrency(pc.previousUnitPrice)} →{' '}
                <strong>{formatCurrency(pc.currentUnitPrice)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      {cartError && (
        <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{cartError}</span>
          </span>
          <button type="button" onClick={clearCartError} className="underline text-[11px] shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {unavailableItems.length > 0 && (
        <div className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4" /> Some cart items need attention:
            </span>
            <button
              type="button"
              onClick={() => void removeUnavailableItems()}
              className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px]"
            >
              Fix / Remove Unavailable Items
            </button>
          </div>
          <ul className="text-[11px] space-y-0.5">
            {unavailableItems.map(u => (
              <li key={u.key}>• {u.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Main Content Grid */}
      {!hasMultiMerchantConflict && items.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 space-y-3">
            {items.map(item => {
              const { product, variant, quantity } = item;
              const itemKey = getCartItemKey(product._id, variant?._id);
              const { price, originalPrice, hasDiscount } = getCartItemUnitPrice(item);
              const imageSrc = variant?.images?.[0] || product.images?.[0];
              const variantLabel = variant
                ? Object.entries(variant.options || {})
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(' · ') || variant.name
                : '';
              const stockInfo = getCartItemStockPresentation(item);
              const isUpdating = Boolean(updatingItemKeys[itemKey]);
              const itemErr = itemErrors[itemKey];
              const lineEffectiveQty = stockInfo.exceedsStock
                ? Math.max(0, stockInfo.maxAvailableStock ?? 0)
                : quantity;

              return (
                <div
                  key={itemKey}
                  className={`p-4 rounded-2xl bg-white dark:bg-neutral-900 border space-y-3 ${
                    stockInfo.badgeTone === 'rose'
                      ? 'border-rose-300 dark:border-rose-800'
                      : 'border-neutral-200/80 dark:border-neutral-800'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <ImageWithFallback
                        src={imageSrc}
                        alt={variant ? `${product.name} (${variant.name})` : product.name}
                        category={product.category}
                        className="w-20 h-20 rounded-xl object-cover shrink-0 border border-neutral-200/70 dark:border-neutral-700"
                      />
                      <div className="min-w-0 space-y-1">
                        <Link
                          to={`/products/${product._id}`}
                          className="font-bold text-sm text-neutral-900 dark:text-white hover:text-amber-500 transition-colors block truncate"
                        >
                          {product.name}
                        </Link>
                        {variantLabel && (
                          <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                            {variantLabel}
                          </p>
                        )}
                        {(variant?.sku || product.sku) && (
                          <p className="text-[11px] font-mono text-neutral-400">
                            SKU: {variant?.sku || product.sku}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums">
                            {formatCurrency(price)}
                          </span>
                          {hasDiscount && (
                            <span className="text-xs text-neutral-400 line-through tabular-nums">
                              {formatCurrency(originalPrice)}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              stockInfo.badgeTone === 'emerald'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : stockInfo.badgeTone === 'amber'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                            }`}
                          >
                            {stockInfo.badgeText}
                          </span>
                        </div>
                        {stockInfo.isTracked && stockInfo.maxAvailableStock !== null && stockInfo.maxAvailableStock > 0 && (
                          <p className="text-[11px] text-neutral-500">
                            Max allowed: {stockInfo.maxOrderQty}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                      <div className="flex items-center border border-neutral-300 dark:border-neutral-600 rounded-xl overflow-hidden bg-neutral-50 dark:bg-neutral-800">
                        <button
                          type="button"
                          disabled={isUpdating || quantity <= 1}
                          aria-label="Decrease quantity"
                          onClick={() => void handleQuantityChange(itemKey, quantity - 1)}
                          className="p-2 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={Math.max(1, stockInfo.maxOrderQty)}
                          step={1}
                          disabled={isUpdating || !stockInfo.isPurchasable || stockInfo.maxOrderQty <= 0}
                          aria-label={`Quantity for ${product.name}`}
                          value={draftQtyInputs[itemKey] ?? String(quantity)}
                          onChange={e =>
                            setDraftQtyInputs(prev => ({ ...prev, [itemKey]: e.target.value }))
                          }
                          onBlur={() => void commitDraftQuantity(itemKey, quantity)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void commitDraftQuantity(itemKey, quantity);
                            }
                          }}
                          className="w-12 text-center py-1.5 text-xs font-bold tabular-nums text-neutral-900 dark:text-white bg-transparent focus:outline-hidden"
                        />
                        <button
                          type="button"
                          disabled={
                            isUpdating ||
                            !stockInfo.isPurchasable ||
                            quantity >= stockInfo.maxOrderQty
                          }
                          aria-label="Increase quantity"
                          onClick={() => void handleQuantityChange(itemKey, quantity + 1)}
                          className="p-2 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
                        >
                          {isUpdating ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      <div className="text-right min-w-[78px]">
                        <span className="text-sm font-black text-neutral-900 dark:text-white tabular-nums block">
                          {formatCurrency((Math.round(price * 100) * lineEffectiveQty) / 100)}
                        </span>
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => removeFromCart(itemKey)}
                          className="text-[11px] text-neutral-400 hover:text-rose-500 underline mt-0.5 disabled:opacity-50"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>

                  {stockInfo.helperMessage && (
                    <div className="p-2.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 text-[11px] text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
                      <span>{stockInfo.helperMessage}</span>
                      {stockInfo.status === 'exceeds_stock' &&
                        stockInfo.maxAvailableStock !== null &&
                        stockInfo.maxAvailableStock > 0 && (
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() =>
                              void handleQuantityChange(itemKey, stockInfo.maxAvailableStock!)
                            }
                            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-[10px]"
                          >
                            Adjust to {stockInfo.maxAvailableStock}
                          </button>
                        )}
                    </div>
                  )}

                  {itemErr && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                      {itemErr}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="lg:col-span-5">
            <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-5 sticky top-24 shadow-xs">
              <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                Cart Summary
              </h2>

              <form onSubmit={handleApplyCoupon} className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Tag className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                    <input
                      type="text"
                      value={couponInput}
                      onChange={e => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Coupon code..."
                      className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={couponBusy || !couponInput.trim()}
                    className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs disabled:opacity-50"
                  >
                    {couponBusy ? 'Checking...' : 'Apply'}
                  </button>
                </div>

                {couponCode && (
                  <div className="flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400">
                    <span>
                      Applied coupon: <strong>{couponCode}</strong> (-{formatCurrency(discount)})
                    </span>
                    <button
                      type="button"
                      onClick={removeCoupon}
                      className="underline text-neutral-400 hover:text-rose-500 text-[11px]"
                    >
                      Remove
                    </button>
                  </div>
                )}

                {!couponCode && discount > 0 && appliedOfferTitle && (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                    Auto offer applied: {appliedOfferTitle} (-{formatCurrency(discount)})
                  </p>
                )}

                {couponWarning && (
                  <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] flex justify-between gap-2">
                    <span>{couponWarning}</span>
                    <button type="button" onClick={clearCouponWarning} className="underline text-[10px]">
                      OK
                    </button>
                  </div>
                )}

                {couponMsg && (
                  <p className={`text-xs ${couponMsg.error ? 'text-rose-500' : 'text-emerald-600'}`}>
                    {couponMsg.text}
                  </p>
                )}
              </form>

              <div className="space-y-2 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-xs text-neutral-600 dark:text-neutral-400">
                <div className="flex justify-between">
                  <span>Item Subtotal</span>
                  <span className="font-semibold text-neutral-900 dark:text-white tabular-nums">
                    {formatCurrency(subtotal)}
                  </span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>Discount</span>
                    <span className="font-semibold tabular-nums">-{formatCurrency(discount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Delivery Charges</span>
                  <span>Calculated at checkout</span>
                </div>
                <div className="flex justify-between">
                  <span>Applicable Taxes</span>
                  <span className="tabular-nums">
                    {taxConfigured ? formatCurrency(taxAmount) : `${formatCurrency(0)} (No tax rule)`}
                  </span>
                </div>
                <div className="flex justify-between text-base font-black text-neutral-900 dark:text-white pt-3 border-t border-neutral-100 dark:border-neutral-800">
                  <span>
                    Estimated Total{validatingCart ? ' · Verifying...' : ''}
                  </span>
                  <span className="tabular-nums">{formatCurrency(total)}</span>
                </div>
              </div>

              <button
                type="button"
                disabled={
                  validatingCart ||
                  hasMultiMerchantConflict ||
                  hasSuspendedMerchant ||
                  unavailableItems.length > 0
                }
                onClick={() => navigate('/checkout')}
                className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-sm shadow-sm flex items-center justify-center gap-2 disabled:opacity-50"
              >
                Proceed to Checkout <ArrowRight className="w-4 h-4" />
              </button>

              <p className="text-[11px] text-neutral-500 flex items-center justify-center gap-1.5 text-center">
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                Single-store checkout verified by server pricing rules
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
