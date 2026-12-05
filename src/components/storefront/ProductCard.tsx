import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Product } from '../../types/index.js';
import { useCart } from '../../context/CartContext.js';
import { ImageWithFallback } from '../common/ImageWithFallback.js';
import { Plus, Check, Store, Tag } from 'lucide-react';
import { RatingStars } from '../common/RatingStars.js';
import { WishlistHeartButton } from '../common/WishlistHeartButton.js';
import { formatCurrency } from '../../utils/currency.js';

interface ProductCardProps {
  product: Product;
  businessName?: string;
  businessSlug?: string;
  badgeText?: string;
}

export const ProductCard: React.FC<ProductCardProps> = ({
  product,
  businessName,
  businessSlug,
  badgeText,
}) => {
  const { addToCart } = useCart();
  const [added, setAdded] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const resolvedBusinessName = businessName || product.businessName;
  const resolvedBusinessSlug = businessSlug || product.businessSlug;
  const hasVariants = Boolean(
    product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
  );
  const activeVariants = hasVariants
    ? product.variants!.filter(v => v.isActive !== false)
    : [];
  const totalVariantStock = activeVariants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
  const hasStock = hasVariants
    ? activeVariants.some(v => Number(v.stock || 0) > 0)
    : product.trackInventory === false || product.stock === undefined
      ? true
      : Number(product.stock) > 0;
  const isPurchasable = Boolean(product.isAvailable) && hasStock;

  const variantEffectivePrices = activeVariants.map(v =>
    v.discountPrice !== null && v.discountPrice !== undefined ? Number(v.discountPrice) : Number(v.price)
  );
  const minVarPrice =
    product.minVariantPrice ??
    (variantEffectivePrices.length > 0 ? Math.min(...variantEffectivePrices) : null);
  const maxVarPrice =
    product.maxVariantPrice ??
    (variantEffectivePrices.length > 0 ? Math.max(...variantEffectivePrices) : null);

  const price = hasVariants && minVarPrice !== null
    ? minVarPrice
    : product.discountPrice !== null && product.discountPrice !== undefined
      ? product.discountPrice
      : product.price;
  const hasPriceRange =
    hasVariants && minVarPrice !== null && maxVarPrice !== null && minVarPrice !== maxVarPrice;

  const handleAdd = () => {
    if (!isPurchasable) return;
    setAddError(null);
    const res = addToCart(product, 1, resolvedBusinessName);
    if (res.success) {
      setAdded(true);
      setTimeout(() => setAdded(false), 1500);
    } else if (res.message && !res.conflict) {
      setAddError(res.message);
      setTimeout(() => setAddError(null), 2500);
    }
  };

  return (
    <div className="group rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden flex flex-col hover:border-neutral-300 dark:hover:border-neutral-700 transition-all duration-200">
      {/* Product Image & Wishlist Button */}
      <div className="relative aspect-4/3 overflow-hidden bg-neutral-100 dark:bg-neutral-800">
        <Link
          to={`/products/${product._id}`}
          className="block w-full h-full"
        >
          <ImageWithFallback
            src={product.images?.[0]}
            alt={product.name}
            category={product.category}
            className="w-full h-full object-cover group-hover:scale-102 transition-transform duration-300"
          />

          {product.discountPrice !== null && product.discountPrice !== undefined && (
            <div className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-amber-500 text-neutral-950 text-[11px] font-bold shadow-xs">
              Save {formatCurrency(product.price - product.discountPrice, { maximumFractionDigits: 0, minimumFractionDigits: 0 })}
            </div>
          )}

          {badgeText && isPurchasable && (
            <div className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded-md bg-neutral-900/85 text-white text-[10px] font-bold shadow-xs">
              {badgeText}
            </div>
          )}

          {!isPurchasable && (
            <div className="absolute inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center">
              <span className="text-white text-xs font-bold px-3 py-1 rounded-md bg-neutral-900/90 border border-white/20">
                Sold Out
              </span>
            </div>
          )}
        </Link>

        <WishlistHeartButton
          productId={product._id}
          productName={product.name}
          variant="icon"
          className="absolute top-2.5 right-2.5 z-10"
        />
      </div>

      {/* Info Body */}
      <div className="p-4 flex-1 flex flex-col justify-between">
        <div>
          {/* Metadata clean unboxed text */}
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mb-1 flex items-center gap-1.5 flex-wrap">
            <span>{product.category}</span>
            {hasVariants && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  {activeVariants.length} option{activeVariants.length === 1 ? '' : 's'}
                </span>
              </>
            )}
            {isPurchasable && (hasVariants || product.trackInventory !== false) && (hasVariants ? totalVariantStock : product.stock) !== undefined && (hasVariants ? totalVariantStock : Number(product.stock)) > 0 && (hasVariants ? totalVariantStock : Number(product.stock)) <= 5 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-600 dark:text-amber-400 font-medium">
                  Only {hasVariants ? totalVariantStock : product.stock} left
                </span>
              </>
            )}
          </div>

          <Link to={`/products/${product._id}`} className="block">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-neutral-100 line-clamp-1 group-hover:text-amber-500 transition-colors">
              {product.name}
            </h3>
          </Link>

          {(product.reviewCount || 0) > 0 && (product.rating || 0) > 0 && (
            <div className="mt-1">
              <RatingStars rating={product.rating!} reviewCount={product.reviewCount} size="sm" />
            </div>
          )}

          {resolvedBusinessName && (
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
              <div className="flex items-center gap-1 min-w-0">
                <Store className="w-3 h-3 text-amber-500 shrink-0" />
                {resolvedBusinessSlug ? (
                  <Link
                    to={`/store/${resolvedBusinessSlug}`}
                    className="hover:text-amber-600 dark:hover:text-amber-400 truncate"
                  >
                    {resolvedBusinessName}
                  </Link>
                ) : (
                  <span className="truncate">{resolvedBusinessName}</span>
                )}
              </div>
              {(product.businessReviewCount || 0) > 0 && (product.businessRating || 0) > 0 && (
                <div className="shrink-0">
                  <RatingStars
                    rating={product.businessRating!}
                    reviewCount={product.businessReviewCount}
                    size="sm"
                  />
                </div>
              )}
            </div>
          )}

          {product.activeOfferTitle && isPurchasable && (
            <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px] font-semibold">
              <Tag className="w-2.5 h-2.5 shrink-0" />
              <span className="truncate max-w-[180px]">{product.activeOfferTitle}</span>
            </div>
          )}

          {product.description && (
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1.5 line-clamp-2 leading-relaxed">
              {product.description}
            </p>
          )}
        </div>

        {/* Price & Action */}
        {addError && (
          <p className="mt-2 text-[10px] font-semibold text-rose-600 dark:text-rose-400">
            {addError}
          </p>
        )}
        <div className="pt-4 mt-3 border-t border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className="text-base font-bold text-neutral-900 dark:text-neutral-100 tabular-nums truncate">
              {hasPriceRange ? `From ${formatCurrency(price)}` : formatCurrency(price)}
            </span>
            {!hasPriceRange && product.discountPrice !== null && product.discountPrice !== undefined && product.discountPrice < product.price && (
              <span className="text-xs text-neutral-400 line-through tabular-nums">
                {formatCurrency(product.price)}
              </span>
            )}
          </div>

          {hasVariants ? (
            <Link
              to={`/products/${product._id}`}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 ${isPurchasable
                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 dark:hover:text-black'
                  : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400'
                }`}
            >
              {isPurchasable ? 'Select Options' : 'Unavailable'}
            </Link>
          ) : (
            <button
              onClick={handleAdd}
              disabled={!isPurchasable}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 ${added
                  ? 'bg-emerald-600 text-white'
                  : isPurchasable
                    ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 dark:hover:text-black'
                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-400 cursor-not-allowed'
                }`}
            >
              {added ? (
                <>
                  <Check className="w-3.5 h-3.5" /> Added
                </>
              ) : (
                <>
                  <Plus className="w-3.5 h-3.5" /> {isPurchasable ? 'Add' : 'Unavailable'}
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
