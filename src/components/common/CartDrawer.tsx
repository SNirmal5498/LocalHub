import React, { useEffect, useState } from 'react';
import { getCartItemKey, getCartItemUnitPrice, useCart } from '../../context/CartContext.js';
import { getCartItemStockPresentation } from '../../utils/cartAvailability.js';
import { X, Plus, Minus, Trash2, ShoppingBag, ArrowRight, Tag, Check, AlertCircle, Store, AlertTriangle, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { ImageWithFallback } from './ImageWithFallback.js';
import { formatCurrency } from '../../utils/currency.js';
import { api } from '../../services/api.js';
import { Offer } from '../../types/index.js';

export const CartDrawer: React.FC = () => {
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
    total,
    isCartOpen,
    setIsCartOpen,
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
  const [couponInput, setCouponInput] = useState('');
  const [couponLoading, setCouponLoading] = useState(false);
  const [couponMsg, setCouponMsg] = useState<{ text: string; error: boolean } | null>(null);
  const [storeOffers, setStoreOffers] = useState<Offer[]>([]);

  useEffect(() => {
    let active = true;
    async function loadStoreOffers() {
      if (!isCartOpen || !businessId) {
        setStoreOffers([]);
        return;
      }
      const res = await api.getOffersByBusiness(businessId);
      if (active && res.success && Array.isArray(res.data)) {
        setStoreOffers(res.data.filter((o: Offer) => Boolean(o.couponCode)));
      }
    }
    loadStoreOffers();
    return () => {
      active = false;
    };
  }, [isCartOpen, businessId]);

  if (!isCartOpen) return null;

  const handleApplyCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!couponInput.trim()) return;
    setCouponLoading(true);
    setCouponMsg(null);
    const res = await applyCoupon(couponInput.trim());
    setCouponLoading(false);
    if (res.success) {
      setCouponMsg({ text: res.message || 'Coupon applied!', error: false });
      setCouponInput('');
    } else {
      setCouponMsg({ text: res.message || 'Invalid coupon', error: true });
    }
  };

  const handleCheckout = () => {
    setIsCartOpen(false);
    navigate('/checkout');
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/50 backdrop-blur-xs transition-opacity"
        onClick={() => setIsCartOpen(false)}
      />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
        <div className="w-screen max-w-md bg-white dark:bg-neutral-900 shadow-2xl flex flex-col border-l border-neutral-200 dark:border-neutral-800">
          {/* Header */}
          <div className="p-4 sm:p-6 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <ShoppingBag className="w-5 h-5 text-amber-500" />
                Shopping Bag
                <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400">
                  {itemCount}
                </span>
              </h2>
              {businessName && !hasMultiMerchantConflict ? (
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 flex items-center gap-1">
                  <Store className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  <span>
                    Ordering from: <strong className="text-neutral-700 dark:text-neutral-300">{businessName}</strong>
                  </span>
                </p>
              ) : (
                <p className="text-[11px] text-neutral-400 mt-0.5">
                  Limited to one merchant per checkout
                </p>
              )}
            </div>
            <button
              onClick={() => setIsCartOpen(false)}
              className="p-2 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Items */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            {switchFeedback && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold">
                  <Check className="w-4 h-4 shrink-0" /> {switchFeedback}
                </span>
                <button type="button" onClick={clearSwitchFeedback} className="underline text-[10px]">
                  OK
                </button>
              </div>
            )}

            {hasMultiMerchantConflict && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-2.5">
                <div className="flex items-start gap-2 font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Multiple stores detected in cart. Checkout allows one store at a time.</span>
                </div>
                <div className="space-y-1.5">
                  {conflictingStores.map(st => (
                    <button
                      key={st.businessId}
                      type="button"
                      disabled={!st.isActive}
                      onClick={() => void resolveMultiMerchantConflict(st.businessId)}
                      className="w-full py-1.5 px-3 rounded-lg bg-white dark:bg-neutral-900 border border-amber-300 dark:border-amber-700 text-left flex items-center justify-between text-[11px] font-bold disabled:opacity-50"
                    >
                      <span>Keep {st.businessName} ({st.itemCount} item{st.itemCount === 1 ? '' : 's'})</span>
                      <span className="text-amber-600">Keep →</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void resolveMultiMerchantConflict('clear')}
                    className="text-[11px] underline text-rose-600 dark:text-rose-400"
                  >
                    Clear entire cart instead
                  </button>
                </div>
              </div>
            )}

            {hasSuspendedMerchant && !hasMultiMerchantConflict && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center justify-between gap-2">
                <span>&ldquo;{businessName}&rdquo; is currently unavailable to accept orders.</span>
                <button type="button" onClick={clearCart} className="underline text-[11px] font-bold shrink-0">
                  Clear Cart
                </button>
              </div>
            )}

            {priceChanges.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-2">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Catalog prices updated since added:</span>
                </div>
                <ul className="space-y-1 text-[11px]">
                  {priceChanges.map(pc => (
                    <li key={pc.key} className="flex justify-between gap-2">
                      <span className="truncate">
                        {pc.name}
                        {pc.variantName ? ` (${pc.variantName})` : ''}
                      </span>
                      <span className="font-mono shrink-0">
                        {formatCurrency(pc.previousUnitPrice)} →{' '}
                        <strong>{formatCurrency(pc.currentUnitPrice)}</strong>
                      </span>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={acknowledgePriceChanges}
                  className="px-2.5 py-1 rounded-lg bg-amber-500 text-neutral-950 font-bold text-[11px]"
                >
                  Acknowledge Updated Prices
                </button>
              </div>
            )}

            {cartError && (
              <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-[11px] flex items-center justify-between gap-2">
                <span>{cartError}</span>
                <button type="button" onClick={clearCartError} className="underline shrink-0">
                  OK
                </button>
              </div>
            )}

            {unavailableItems.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 text-xs space-y-2">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Some items need attention:</span>
                </div>
                <ul className="space-y-0.5 text-[11px]">
                  {unavailableItems.map(u => (
                    <li key={u.key}>• {u.message}</li>
                  ))}
                </ul>
                <button
                  type="button"
                  onClick={() => void removeUnavailableItems()}
                  className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px]"
                >
                  Fix / Remove Unavailable Items
                </button>
              </div>
            )}

            {items.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 text-neutral-500">
                <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mb-4">
                  <ShoppingBag className="w-8 h-8 text-neutral-400" />
                </div>
                <h3 className="font-bold text-neutral-900 dark:text-neutral-100 text-base mb-1">
                  Your bag is empty
                </h3>
                <p className="text-xs text-neutral-500 max-w-xs mb-6">
                  Explore fresh bakery items, tech services, and sustainable fashion from local shops.
                </p>
                <button
                  onClick={() => {
                    setIsCartOpen(false);
                    navigate('/businesses');
                  }}
                  className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-black font-semibold text-xs shadow-xs transition-colors"
                >
                  Explore Local Stores
                </button>
              </div>
            ) : (
              items.map(item => {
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

                return (
                  <div
                    key={itemKey}
                    className={`flex items-start gap-3 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border ${
                      stockInfo.badgeTone === 'rose'
                        ? 'border-rose-300 dark:border-rose-800'
                        : 'border-neutral-200/80 dark:border-neutral-700/60'
                    }`}
                  >
                    <ImageWithFallback
                      src={imageSrc}
                      alt={variant ? `${product.name} (${variant.name})` : product.name}
                      category={product.category}
                      className="w-16 h-16 rounded-lg object-cover shrink-0"
                    />

                    <div className="flex-1 min-w-0">
                      <h4 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                        {product.name}
                      </h4>
                      {variantLabel && (
                        <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate mt-0.5">
                          {variantLabel}
                        </p>
                      )}
                      {(variant?.sku || product.sku) && (
                        <p className="text-[10px] font-mono text-neutral-400 truncate">
                          SKU: {variant?.sku || product.sku}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="text-xs font-bold text-neutral-900 dark:text-neutral-100 tabular-nums">
                          {formatCurrency(price)}
                        </span>
                        {hasDiscount && (
                          <span className="text-xs text-neutral-400 line-through tabular-nums">
                            {formatCurrency(originalPrice)}
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold ${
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

                      {/* Quantity controls */}
                      <div className="flex items-center justify-between mt-2">
                        <div className="flex items-center border border-neutral-300 dark:border-neutral-600 rounded-lg overflow-hidden bg-white dark:bg-neutral-800">
                          <button
                            type="button"
                            disabled={isUpdating || quantity <= 1}
                            onClick={() => void updateQuantity(itemKey, quantity - 1)}
                            className="p-1 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-2 text-xs font-semibold tabular-nums text-neutral-800 dark:text-neutral-200">
                            {quantity}
                          </span>
                          <button
                            type="button"
                            disabled={
                              isUpdating ||
                              !stockInfo.isPurchasable ||
                              quantity >= stockInfo.maxOrderQty
                            }
                            onClick={() => void updateQuantity(itemKey, quantity + 1)}
                            className="p-1 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
                          >
                            {isUpdating ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Plus className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          {stockInfo.status === 'exceeds_stock' &&
                            stockInfo.maxAvailableStock !== null &&
                            stockInfo.maxAvailableStock > 0 && (
                              <button
                                type="button"
                                disabled={isUpdating}
                                onClick={() =>
                                  void updateQuantity(itemKey, stockInfo.maxAvailableStock!)
                                }
                                className="px-2 py-0.5 rounded-md bg-rose-600 text-white font-bold text-[10px]"
                              >
                                Set {stockInfo.maxAvailableStock}
                              </button>
                            )}
                          <button
                            type="button"
                            disabled={isUpdating}
                            onClick={() => removeFromCart(itemKey)}
                            className="p-1 text-neutral-400 hover:text-red-500 transition-colors disabled:opacity-50"
                            title="Remove item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer Summary */}
          {items.length > 0 && (
            <div className="p-4 sm:p-6 border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 space-y-4">
              {/* Coupon form */}
              <form onSubmit={handleApplyCoupon} className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Tag className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                    <input
                      type="text"
                      placeholder="Coupon code (e.g. SAVE10)"
                      value={couponInput}
                      onChange={e => setCouponInput(e.target.value.toUpperCase())}
                      className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 focus:outline-hidden focus:ring-1 focus:ring-amber-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={couponLoading || !couponInput.trim()}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900 hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    Apply
                  </button>
                </div>

                {storeOffers.length > 0 && !couponCode && (
                  <div className="flex flex-wrap gap-1.5">
                    {storeOffers.slice(0, 3).map(off => (
                      <button
                        key={off._id}
                        type="button"
                        onClick={async () => {
                          if (!off.couponCode) return;
                          setCouponLoading(true);
                          setCouponMsg(null);
                          const res = await applyCoupon(off.couponCode);
                          setCouponLoading(false);
                          if (!res.success) {
                            setCouponMsg({ text: res.message || 'Unable to apply coupon.', error: true });
                          }
                        }}
                        className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50 hover:bg-amber-200/70"
                      >
                        {off.couponCode} ·{' '}
                        {off.discountType === 'percentage'
                          ? `${off.discountValue}%`
                          : formatCurrency(off.discountValue)}
                      </button>
                    ))}
                  </div>
                )}

                {couponCode && (
                  <div className="flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400">
                    <span className="flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Applied {couponCode} (-{formatCurrency(discount)})
                    </span>
                    <button
                      type="button"
                      onClick={removeCoupon}
                      className="text-neutral-400 hover:text-neutral-600 text-[11px] underline"
                    >
                      Remove
                    </button>
                  </div>
                )}

                {!couponCode && discount > 0 && appliedOfferTitle && (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" /> Auto promo: {appliedOfferTitle} (-{formatCurrency(discount)})
                  </p>
                )}

                {couponWarning && (
                  <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] flex items-start justify-between gap-2">
                    <span className="flex items-center gap-1">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {couponWarning}
                    </span>
                    <button type="button" onClick={clearCouponWarning} className="underline text-[10px]">
                      OK
                    </button>
                  </div>
                )}

                {couponMsg && !couponCode && (
                  <p className={`text-xs flex items-center gap-1 ${couponMsg.error ? 'text-red-500' : 'text-emerald-600'}`}>
                    <AlertCircle className="w-3 h-3" /> {couponMsg.text}
                  </p>
                )}
              </form>

              {/* Totals */}
              <div className="space-y-1.5 text-xs text-neutral-600 dark:text-neutral-400">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="tabular-nums font-medium text-neutral-900 dark:text-neutral-100">
                    {formatCurrency(subtotal)}
                  </span>
                </div>
                {discount > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                    <span>Discount</span>
                    <span className="tabular-nums font-medium">-{formatCurrency(discount)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span>Delivery / Fulfilment Fee</span>
                  <span className="text-neutral-500 font-medium">Calculated at checkout</span>
                </div>
                <div className="flex justify-between">
                  <span>Applicable Taxes</span>
                  <span className="tabular-nums font-medium">
                    {taxConfigured ? formatCurrency(taxAmount) : `${formatCurrency(0)} (No tax rule)`}
                  </span>
                </div>
                <div className="flex justify-between text-sm font-bold text-neutral-900 dark:text-neutral-100 pt-2 border-t border-neutral-200 dark:border-neutral-800">
                  <span>
                    Estimated Subtotal{validatingCart ? ' · Verifying...' : ''}
                  </span>
                  <span className="tabular-nums text-base">{formatCurrency(total)}</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2">
                <button
                  onClick={handleCheckout}
                  disabled={hasMultiMerchantConflict || hasSuspendedMerchant || unavailableItems.length > 0}
                  className="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  Proceed to Checkout <ArrowRight className="w-4 h-4" />
                </button>
                <div className="flex items-center justify-between text-xs text-neutral-500 pt-1">
                  <button
                    onClick={clearCart}
                    className="hover:text-red-500 transition-colors"
                  >
                    Clear Bag
                  </button>
                  <Link
                    to="/cart"
                    onClick={() => setIsCartOpen(false)}
                    className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    View Cart Page
                  </Link>
                  <button
                    onClick={() => setIsCartOpen(false)}
                    className="hover:text-neutral-800 dark:hover:text-neutral-200 transition-colors"
                  >
                    Keep Shopping
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
