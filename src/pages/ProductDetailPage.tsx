import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { Offer, Product, ProductVariant } from '../types/index.js';
import { getCartItemKey, MAX_CART_ITEM_QUANTITY, useCart } from '../context/CartContext.js';
import { useRecentlyViewed } from '../context/RecentlyViewedContext.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { RatingStars } from '../components/common/RatingStars.js';
import { ProductCard } from '../components/storefront/ProductCard.js';
import { ReviewSection } from '../components/storefront/ReviewSection.js';
import { WishlistHeartButton } from '../components/common/WishlistHeartButton.js';
import { formatCurrency } from '../utils/currency.js';
import {
  ArrowLeft,
  Store,
  MapPin,
  ShoppingBag,
  Check,
  AlertCircle,
  Truck,
  Package,
  Minus,
  Plus,
  Tag,
  Copy,
} from 'lucide-react';

export const ProductDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { items: cartItems, addToCart, setIsCartOpen } = useCart();
  const { recordProductView } = useRecentlyViewed();
  const recordProductViewRef = useRef(recordProductView);
  useEffect(() => {
    recordProductViewRef.current = recordProductView;
  }, [recordProductView]);

  const [product, setProduct] = useState<Product | null>(null);
  const [relatedProducts, setRelatedProducts] = useState<Product[]>([]);
  const [applicableOffers, setApplicableOffers] = useState<Offer[]>([]);
  const [copiedOfferId, setCopiedOfferId] = useState<string | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [cartFeedback, setCartFeedback] = useState<string | null>(null);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadProduct() {
      if (!id) return;
      setLoading(true);
      setError(null);
      setActiveImageIndex(0);
      setQuantity(1);
      setCartFeedback(null);

      const res = await api.getProductById(id);
      if (!active) return;

      if (!res.success || !res.data) {
        setError(res.message || 'Product not found or currently unavailable.');
        setLoading(false);
        return;
      }

      const fetched = res.data as Product;
      setProduct(fetched);
      void recordProductViewRef.current(fetched);

      const activeVariants =
        fetched.hasVariants && Array.isArray(fetched.variants)
          ? fetched.variants.filter(v => v.isActive !== false)
          : [];
      if (activeVariants.length > 0) {
        const defaultVariant = activeVariants.find(v => Number(v.stock || 0) > 0) || activeVariants[0];
        setSelectedOptions({ ...(defaultVariant.options || {}) });
      } else {
        setSelectedOptions({});
      }

      const storeId = fetched.businessInfo?._id || fetched.business;
      const [siblingsRes, offersRes] = await Promise.all([
        storeId ? api.getProductsByBusiness(storeId) : Promise.resolve({ success: false, data: [] }),
        api.getOffersByProduct(fetched._id),
      ]);
      if (active && siblingsRes.success && Array.isArray(siblingsRes.data)) {
        setRelatedProducts(
          siblingsRes.data
            .filter((p: Product) => p._id !== fetched._id && p.isAvailable && (p.stock ?? 0) > 0)
            .slice(0, 4)
        );
      }
      if (active && offersRes.success && Array.isArray(offersRes.data)) {
        setApplicableOffers(offersRes.data);
      } else if (active) {
        setApplicableOffers([]);
      }
      if (active) setLoading(false);
    }
    loadProduct();
    return () => {
      active = false;
    };
  }, [id]);

  const activeVariants = useMemo(() => {
    if (!product?.hasVariants || !Array.isArray(product.variants)) return [] as ProductVariant[];
    return product.variants.filter(v => v.isActive !== false);
  }, [product]);

  const attributeGroups = useMemo(() => {
    if (activeVariants.length === 0) return [] as Array<{ key: string; values: string[] }>;
    const orderedKeys: string[] = [];
    const seenKeys = new Set<string>();

    const seedKeys = Array.isArray(product?.variantAttributes) ? product!.variantAttributes! : [];
    for (const k of seedKeys) {
      if (k && !seenKeys.has(k.toLowerCase())) {
        seenKeys.add(k.toLowerCase());
        orderedKeys.push(k);
      }
    }
    for (const v of activeVariants) {
      for (const k of Object.keys(v.options || {})) {
        if (k && !seenKeys.has(k.toLowerCase())) {
          seenKeys.add(k.toLowerCase());
          orderedKeys.push(k);
        }
      }
    }

    return orderedKeys
      .map(key => {
        const vals: string[] = [];
        const seenVals = new Set<string>();
        for (const v of activeVariants) {
          const val = v.options?.[key];
          if (val && !seenVals.has(val.toLowerCase())) {
            seenVals.add(val.toLowerCase());
            vals.push(val);
          }
        }
        return { key, values: vals };
      })
      .filter(group => group.values.length > 0);
  }, [product, activeVariants]);

  const selectedVariant = useMemo(() => {
    if (!product?.hasVariants || activeVariants.length === 0) return null;
    const keys = attributeGroups.map(g => g.key);
    return (
      activeVariants.find(v => {
        const opts = v.options || {};
        return keys.every(k => {
          const selectedVal = selectedOptions[k];
          if (!selectedVal) return false;
          return String(opts[k] || '').toLowerCase() === selectedVal.toLowerCase();
        });
      }) || null
    );
  }, [product, activeVariants, attributeGroups, selectedOptions]);

  const handleSelectOption = (attrKey: string, value: string) => {
    setCartFeedback(null);
    const nextCandidate = { ...selectedOptions, [attrKey]: value };
    const exactMatch = activeVariants.find(v =>
      Object.entries(nextCandidate).every(
        ([k, val]) => String(v.options?.[k] || '').toLowerCase() === String(val || '').toLowerCase()
      )
    );

    if (exactMatch) {
      setSelectedOptions({ ...(exactMatch.options || {}) });
      setActiveImageIndex(0);
      setQuantity(q => Math.max(1, Math.min(q, Math.max(1, exactMatch.stock || 1))));
      return;
    }

    // Snap smoothly to an existing variant with the clicked attribute value (preferring in-stock)
    const fallbackMatch =
      activeVariants.find(
        v => String(v.options?.[attrKey] || '').toLowerCase() === value.toLowerCase() && v.stock > 0
      ) ||
      activeVariants.find(
        v => String(v.options?.[attrKey] || '').toLowerCase() === value.toLowerCase()
      );
    if (fallbackMatch) {
      setSelectedOptions({ ...(fallbackMatch.options || {}) });
      setActiveImageIndex(0);
      setQuantity(q => Math.max(1, Math.min(q, Math.max(1, fallbackMatch.stock || 1))));
    } else {
      setSelectedOptions(nextCandidate);
    }
  };

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 animate-pulse">
        <div className="h-4 w-32 bg-neutral-200 dark:bg-neutral-800 rounded mb-6" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
          <div className="aspect-square rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
          <div className="space-y-4">
            <div className="h-8 w-3/4 bg-neutral-200 dark:bg-neutral-800 rounded" />
            <div className="h-6 w-1/3 bg-neutral-200 dark:bg-neutral-800 rounded" />
            <div className="h-24 w-full bg-neutral-200 dark:bg-neutral-800 rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  if (error || !product) {
    return (
      <div className="max-w-lg mx-auto px-4 py-20 text-center space-y-4">
        <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
        <h1 className="text-xl font-black text-neutral-900 dark:text-white">
          Product Unavailable
        </h1>
        <p className="text-xs text-neutral-500">{error || 'This product could not be loaded.'}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Search Products
          </Link>
          <Link
            to="/businesses"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
          >
            Browse Stores
          </Link>
        </div>
      </div>
    );
  }

  const hasVariants = Boolean(product.hasVariants && activeVariants.length > 0);
  const displayRegularPrice = hasVariants
    ? selectedVariant
      ? Number(selectedVariant.price)
      : Number(product.price)
    : Number(product.price);
  const displayDiscountPrice = hasVariants
    ? selectedVariant
      ? selectedVariant.discountPrice
      : null
    : product.discountPrice;
  const effectivePrice =
    displayDiscountPrice !== null && displayDiscountPrice !== undefined
      ? Number(displayDiscountPrice)
      : displayRegularPrice;
  const hasDiscount =
    displayDiscountPrice !== null &&
    displayDiscountPrice !== undefined &&
    Number(displayDiscountPrice) < displayRegularPrice;

  const isTracked = hasVariants || product.trackInventory !== false;
  const availableStock = hasVariants
    ? selectedVariant
      ? Number(selectedVariant.stock ?? 0)
      : 0
    : isTracked
      ? Number(product.stock ?? 0)
      : MAX_CART_ITEM_QUANTITY;
  const variantRequiredAndMissing = hasVariants && !selectedVariant;
  const targetCartKey = getCartItemKey(
    product._id,
    hasVariants ? selectedVariant?._id || null : null
  );
  const existingInCartQty =
    cartItems.find(ci => getCartItemKey(ci.product._id, ci.variant?._id) === targetCartKey)
      ?.quantity || 0;
  const maxSelectableLimit = isTracked
    ? Math.max(0, Math.min(MAX_CART_ITEM_QUANTITY, availableStock) - existingInCartQty)
    : Math.max(0, MAX_CART_ITEM_QUANTITY - existingInCartQty);
  const isPurchasable =
    Boolean(product.isAvailable) &&
    !variantRequiredAndMissing &&
    (!isTracked || availableStock > 0);
  const canAddRequestedMore = isPurchasable && maxSelectableLimit > 0;

  const businessSlug = product.businessInfo?.slug || product.businessSlug;
  const businessName = product.businessInfo?.name || product.businessName || 'Local Merchant';

  const variantImages = selectedVariant?.images?.filter(Boolean) || [];
  const baseImages = Array.isArray(product.images) ? product.images.filter(Boolean) : [];
  const mergedImages = Array.from(new Set([...variantImages, ...baseImages]));
  const images = mergedImages.length > 0 ? mergedImages : [''];

  const handleAddToCart = () => {
    setCartFeedback(null);
    if (hasVariants && !selectedVariant) {
      setCartFeedback('Please select a valid variant combination first.');
      return;
    }
    if (!isPurchasable) return;
    if (maxSelectableLimit <= 0) {
      setCartFeedback(
        `Maximum available quantity (${Math.min(MAX_CART_ITEM_QUANTITY, availableStock)}) is already in your cart.`
      );
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      setCartFeedback('Please enter a valid positive whole quantity.');
      return;
    }
    if (quantity > maxSelectableLimit) {
      setCartFeedback(
        existingInCartQty > 0
          ? `Only ${maxSelectableLimit} more unit(s) can be added (${existingInCartQty} already in your cart, ${availableStock} in stock).`
          : `Only ${availableStock} unit(s) available in stock.`
      );
      return;
    }
    const res = addToCart(product, quantity, businessName, hasVariants ? selectedVariant : null);
    if (res.success) {
      setAdded(true);
      setTimeout(() => setAdded(false), 1800);
    } else if (res.message && !res.conflict) {
      setCartFeedback(res.message);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-12">
      <div className="flex items-center justify-between gap-4">
        <Link
          to={businessSlug ? `/store/${businessSlug}` : '/businesses'}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-600 dark:text-neutral-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {businessSlug ? `Back to ${businessName}` : 'Back to Explore'}
        </Link>

        <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300">
          {product.category}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-10">
        {/* Image Column */}
        <div className="space-y-3">
          <div className="relative aspect-square rounded-3xl overflow-hidden bg-neutral-100 dark:bg-neutral-800 border border-neutral-200/80 dark:border-neutral-800">
            <ImageWithFallback
              src={images[Math.min(activeImageIndex, images.length - 1)]}
              alt={selectedVariant ? `${product.name} (${selectedVariant.name})` : product.name}
              category={product.category}
              className="w-full h-full object-cover"
            />
            {hasDiscount && (
              <div className="absolute top-4 left-4 px-3 py-1 rounded-lg bg-amber-500 text-neutral-950 text-xs font-black shadow-xs">
                Save {formatCurrency(displayRegularPrice - effectivePrice)}
              </div>
            )}
            {!isPurchasable && (
              <div className="absolute inset-0 bg-black/55 backdrop-blur-xs flex items-center justify-center">
                <span className="px-4 py-2 rounded-xl bg-neutral-900/90 text-white text-xs font-bold border border-white/20">
                  {variantRequiredAndMissing ? 'Select Available Combination' : 'Currently Unavailable'}
                </span>
              </div>
            )}
          </div>

          {images.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {images.map((img, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveImageIndex(idx)}
                  className={`w-16 h-16 rounded-xl overflow-hidden border-2 shrink-0 ${
                    activeImageIndex === idx ? 'border-amber-500' : 'border-transparent opacity-70 hover:opacity-100'
                  }`}
                >
                  <ImageWithFallback src={img} alt={`${product.name} ${idx + 1}`} category={product.category} className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Product Info Column */}
        <div className="space-y-6">
          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">
              {product.name}
            </h1>

            {(product.reviewCount || 0) > 0 && (product.rating || 0) > 0 && (
              <div className="pt-0.5">
                <RatingStars rating={product.rating!} reviewCount={product.reviewCount} size="md" />
              </div>
            )}

            <div className="flex flex-wrap items-baseline gap-2.5 pt-1">
              <span className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tabular-nums">
                {formatCurrency(effectivePrice)}
              </span>
              {hasDiscount && (
                <span className="text-sm text-neutral-400 line-through tabular-nums">
                  {formatCurrency(displayRegularPrice)}
                </span>
              )}
              <span
                className={`ml-auto px-3 py-1 rounded-full text-[11px] font-bold ${
                  isPurchasable
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300'
                }`}
              >
                {variantRequiredAndMissing
                  ? 'Combination Unavailable'
                  : isPurchasable
                    ? !isTracked
                      ? 'Available'
                      : availableStock <= (product.lowStockThreshold ?? 5)
                        ? `In Stock · Only ${availableStock} left`
                        : `In Stock (${availableStock} available)`
                    : 'Out of Stock'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-400">
              {product.brand && (
                <span>
                  Brand: <strong className="text-neutral-700 dark:text-neutral-300">{product.brand}</strong>
                </span>
              )}
              {(selectedVariant?.sku || product.sku) && (
                <span className="font-mono px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border border-neutral-200/70 dark:border-neutral-700">
                  SKU: {selectedVariant?.sku || product.sku}
                </span>
              )}
              {product.weight && <span>Weight: {product.weight}</span>}
              {product.dimensions && <span>Dimensions: {product.dimensions}</span>}
            </div>
          </div>

          {product.shortDescription && (
            <p className="text-xs sm:text-sm font-medium text-neutral-800 dark:text-neutral-200">
              {product.shortDescription}
            </p>
          )}

          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed whitespace-pre-line">
            {product.description || `Freshly offered by ${businessName} for local pickup or neighbourhood delivery.`}
          </p>

          {product.attributes && Object.keys(product.attributes).length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {Object.entries(product.attributes).map(([attrKey, attrVal]) => (
                <div
                  key={attrKey}
                  className="px-3 py-2 rounded-xl bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 text-xs"
                >
                  <span className="text-[10px] uppercase tracking-wider text-neutral-400 block">
                    {attrKey}
                  </span>
                  <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                    {attrVal}
                  </span>
                </div>
              ))}
            </div>
          )}

          {product.tags && product.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {product.tags.map(tag => (
                <span
                  key={tag}
                  className="px-2.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px] text-neutral-600 dark:text-neutral-300"
                >
                  #{tag}
                </span>
              ))}
            </div>
          )}

          {/* Dynamic Variant Selectors */}
          {hasVariants && attributeGroups.length > 0 && (
            <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-900/60 border border-neutral-200/80 dark:border-neutral-800 space-y-3.5">
              {attributeGroups.map(group => (
                <div key={group.key} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-neutral-800 dark:text-neutral-200">
                      {group.key}:{' '}
                      <span className="text-amber-600 dark:text-amber-400 font-semibold">
                        {selectedOptions[group.key] || 'Select'}
                      </span>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {group.values.map(val => {
                      const isSelected =
                        String(selectedOptions[group.key] || '').toLowerCase() === val.toLowerCase();
                      const exactCombinationVariant = activeVariants.find(v =>
                        attributeGroups.every(g => {
                          const targetVal = g.key === group.key ? val : selectedOptions[g.key];
                          if (!targetVal) return true;
                          return (
                            String(v.options?.[g.key] || '').toLowerCase() === targetVal.toLowerCase()
                          );
                        })
                      );
                      const hasAnyStockForValue = activeVariants.some(
                        v =>
                          String(v.options?.[group.key] || '').toLowerCase() === val.toLowerCase() &&
                          Number(v.stock || 0) > 0
                      );
                      const isComboInStock = exactCombinationVariant
                        ? Number(exactCombinationVariant.stock || 0) > 0
                        : hasAnyStockForValue;
                      const existsAtAll = Boolean(exactCombinationVariant) || hasAnyStockForValue;

                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => handleSelectOption(group.key, val)}
                          disabled={!existsAtAll && !activeVariants.some(v => String(v.options?.[group.key] || '').toLowerCase() === val.toLowerCase())}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                            isSelected
                              ? 'border-amber-500 bg-amber-500 text-neutral-950 shadow-xs'
                              : isComboInStock
                                ? 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:border-amber-500'
                                : 'border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-900 text-neutral-400 line-through opacity-75 hover:opacity-100'
                          }`}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {selectedVariant && selectedVariant.stock <= 0 && (
                <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                  Selected option ({selectedVariant.name}) is currently out of stock. Choose another option above.
                </p>
              )}
            </div>
          )}

          {/* Add to Cart Controls */}
          <div className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-4 shadow-xs">
            {cartFeedback && (
              <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{cartFeedback}</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center border border-neutral-200 dark:border-neutral-700 rounded-xl overflow-hidden bg-neutral-50 dark:bg-neutral-800">
                <button
                  type="button"
                  disabled={!canAddRequestedMore || quantity <= 1}
                  onClick={() => setQuantity(q => Math.max(1, q - 1))}
                  className="p-2.5 text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
                  aria-label="Decrease quantity"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="px-4 text-xs font-bold tabular-nums text-neutral-900 dark:text-white">
                  {quantity}
                </span>
                <button
                  type="button"
                  disabled={!canAddRequestedMore || quantity >= maxSelectableLimit}
                  onClick={() =>
                    setQuantity(q => Math.min(Math.max(1, maxSelectableLimit), q + 1))
                  }
                  className="p-2.5 text-neutral-600 dark:text-neutral-300 disabled:opacity-40"
                  aria-label="Increase quantity"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                disabled={!canAddRequestedMore}
                onClick={handleAddToCart}
                className={`flex-1 py-3 px-5 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                  added
                    ? 'bg-emerald-600 text-white'
                    : canAddRequestedMore
                      ? 'bg-amber-500 hover:bg-amber-600 text-neutral-950 shadow-sm'
                      : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400 cursor-not-allowed'
                }`}
              >
                {added ? (
                  <>
                    <Check className="w-4 h-4" /> Added to Cart
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-4 h-4" />
                    {!product.isAvailable
                      ? 'Currently Unavailable'
                      : variantRequiredAndMissing
                        ? 'Select Variant'
                        : !isPurchasable
                          ? 'Out of Stock'
                          : maxSelectableLimit <= 0
                            ? 'Max Limit in Cart'
                            : `Add to Cart · ${formatCurrency(effectivePrice * quantity)}`}
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setIsCartOpen(true)}
                className="px-4 py-3 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                View Cart
              </button>

              {existingInCartQty > 0 && (
                <p className="w-full text-[11px] text-neutral-500">
                  {existingInCartQty} unit{existingInCartQty === 1 ? '' : 's'} already in your cart
                  {isTracked && availableStock > existingInCartQty
                    ? ` · Up to ${maxSelectableLimit} more available to add`
                    : ''}
                </p>
              )}

              <WishlistHeartButton
                productId={product._id}
                productName={product.name}
                variant="button"
              />
            </div>

            {product.businessInfo && (
              <div className="flex flex-wrap gap-4 text-[11px] text-neutral-500 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                {product.businessInfo.pickupAvailable !== false && (
                  <span className="inline-flex items-center gap-1.5">
                    <Package className="w-3.5 h-3.5 text-amber-500" /> In-Store Pickup Available
                  </span>
                )}
                {product.businessInfo.deliveryAvailable !== false && (
                  <span className="inline-flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-amber-500" /> Local Delivery Supported
                  </span>
                )}
              </div>
            )}
          </div>

          {applicableOffers.length > 0 && (
            <div className="p-4 rounded-2xl border border-dashed border-amber-300 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                <Tag className="w-3.5 h-3.5" /> Available Offers ({applicableOffers.length})
              </div>
              <div className="space-y-2">
                {applicableOffers.map(off => (
                  <div
                    key={off._id}
                    className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-neutral-900 border border-amber-200/70 dark:border-neutral-800 text-xs"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="font-bold text-neutral-900 dark:text-white truncate">
                        {off.title}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        {off.ruleDescription ||
                          (off.discountType === 'percentage'
                            ? `${off.discountValue}% off`
                            : `${formatCurrency(off.discountValue)} off`)}
                        {off.endDate ? ` · Ends ${new Date(off.endDate).toLocaleDateString()}` : ''}
                      </p>
                    </div>
                    {off.couponCode ? (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(off.couponCode!);
                          setCopiedOfferId(off._id);
                          setTimeout(() => setCopiedOfferId(null), 1800);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-mono font-bold text-[11px] shrink-0"
                        title="Copy coupon code"
                      >
                        {off.couponCode}
                        {copiedOfferId === off._id ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                        Auto Applied
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Seller Business Card */}
          <div className="p-5 rounded-2xl bg-neutral-100/70 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl overflow-hidden bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 shrink-0 flex items-center justify-center">
                {product.businessInfo?.logo ? (
                  <img src={product.businessInfo.logo} alt={businessName} className="w-full h-full object-cover" />
                ) : (
                  <Store className="w-5 h-5 text-amber-500" />
                )}
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                  Sold by {businessName}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                  {(product.businessInfo?.city || product.businessCity) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-amber-500" />
                      {product.businessInfo?.city || product.businessCity}
                      {(product.businessInfo?.state || product.businessState)
                        ? `, ${product.businessInfo?.state || product.businessState}`
                        : ''}
                    </span>
                  )}
                  {product.businessInfo && (product.businessInfo.reviewCount || 0) > 0 && (
                    <RatingStars rating={product.businessInfo.rating} reviewCount={product.businessInfo.reviewCount} size="sm" />
                  )}
                </div>
              </div>
            </div>

            {businessSlug && (
              <Link
                to={`/store/${businessSlug}`}
                className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 transition-colors shrink-0"
              >
                Visit Storefront
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Product Reviews & Rating Breakdown */}
      <div className="pt-4 border-t border-neutral-200/80 dark:border-neutral-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-black text-neutral-900 dark:text-white">
              Customer Product Reviews
            </h2>
            <p className="text-xs text-neutral-500">
              Verified feedback strictly for {product.name}
            </p>
          </div>
        </div>
        <ReviewSection
          mode="product"
          businessId={product.businessInfo?._id || product.business}
          businessName={businessName}
          productId={product._id}
          productName={product.name}
          onSummaryUpdated={summary => {
            setProduct(prev =>
              prev
                ? {
                    ...prev,
                    rating: summary.averageRating,
                    reviewCount: summary.totalReviews,
                  }
                : prev
            );
          }}
        />
      </div>

      {/* More from this store */}
      {relatedProducts.length > 0 && (
        <div className="space-y-5 pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-black text-neutral-900 dark:text-white">
              More from {businessName}
            </h2>
            {businessSlug && (
              <Link to={`/store/${businessSlug}`} className="text-xs font-semibold text-amber-600 hover:underline">
                View full catalog →
              </Link>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {relatedProducts.map(item => (
              <ProductCard
                key={item._id}
                product={item}
                businessName={businessName}
                businessSlug={businessSlug}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
