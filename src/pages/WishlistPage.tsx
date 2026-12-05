import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useWishlist } from '../context/WishlistContext.js';
import { useCart } from '../context/CartContext.js';
import { Product } from '../types/index.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { RatingStars } from '../components/common/RatingStars.js';
import { formatCurrency } from '../utils/currency.js';
import {
  Heart,
  Trash2,
  ShoppingBag,
  Check,
  Store,
  RefreshCw,
  AlertCircle,
  ExternalLink,
  Layers,
} from 'lucide-react';

export const WishlistPage: React.FC = () => {
  const { items, count, loading, error, refreshWishlist, removeFromWishlist, isPending } =
    useWishlist();
  const { addToCart } = useCart();
  const [addedId, setAddedId] = useState<string | null>(null);
  const [cartNotice, setCartNotice] = useState<string | null>(null);

  const handleAddProductToCart = (product: Product) => {
    setCartNotice(null);
    const res = addToCart(product, 1, product.businessName);
    if (res.success) {
      setAddedId(product._id);
      window.setTimeout(() => {
        setAddedId(prev => (prev === product._id ? null : prev));
      }, 1500);
    } else if (res.message && !res.conflict) {
      setCartNotice(res.message);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
      {/* Header & Customer Saved Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-neutral-200/80 dark:border-neutral-800 pb-5">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-bold">
            <Heart className="w-3 h-3 fill-rose-500 text-rose-500" />
            Saved Products ({count})
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">
            My Wishlist
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500 dark:text-neutral-400">
            Track favourite local products with live pricing and store availability
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl p-1 bg-neutral-100 dark:bg-neutral-800 border border-neutral-200/80 dark:border-neutral-700 text-xs">
            <Link
              to="/customer/wishlist"
              className="px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white font-bold shadow-2xs"
            >
              Wishlist ({count})
            </Link>
            <Link
              to="/customer/favorites"
              className="px-3 py-1.5 rounded-lg text-neutral-600 dark:text-neutral-400 font-semibold hover:text-neutral-900 dark:hover:text-white"
            >
              Saved Stores
            </Link>
          </div>

          <button
            type="button"
            onClick={() => void refreshWishlist()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:border-amber-500 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {cartNotice && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{cartNotice}</span>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && items.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div
              key={i}
              className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden animate-pulse"
            >
              <div className="aspect-4/3 bg-neutral-200 dark:bg-neutral-800" />
              <div className="p-4 space-y-3">
                <div className="h-4 w-3/4 bg-neutral-200 dark:bg-neutral-800 rounded" />
                <div className="h-3 w-1/2 bg-neutral-200 dark:bg-neutral-800 rounded" />
                <div className="h-9 w-full bg-neutral-200 dark:bg-neutral-800 rounded-xl pt-2" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900/50 p-8 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
              Unable to load your wishlist
            </h2>
            <p className="text-xs text-red-700 dark:text-red-300">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => void refreshWishlist()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-4">
          <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <Heart className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h2 className="font-bold text-base text-neutral-900 dark:text-white">
              Your wishlist is empty
            </h2>
            <p className="text-xs text-neutral-500 max-w-sm mx-auto">
              Tap the heart icon on any product across LocalHub to save items here for later comparison and quick checkout.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Link
              to="/products"
              className="inline-block px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs transition-colors"
            >
              Explore Products
            </Link>
            <Link
              to="/categories"
              className="inline-block px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              Browse Categories
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {items.map(entry => {
            const product = entry.product;
            const busy = isPending(entry.productId);

            if (!entry.exists || !product) {
              return (
                <div
                  key={entry._id}
                  className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 flex flex-col justify-between space-y-4 opacity-85"
                >
                  <div className="space-y-2">
                    <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300 text-[10px] font-bold">
                      No Longer Available
                    </span>
                    <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                      Product Listing Removed
                    </h3>
                    <p className="text-xs text-neutral-500">
                      {entry.availabilityReason || 'This product was removed by the seller.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeFromWishlist(entry.productId)}
                    className="w-full py-2 px-3 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove from Wishlist
                  </button>
                </div>
              );
            }

            const hasVariants = Boolean(
              product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
            );
            const minPrice =
              hasVariants && product.minVariantPrice !== null && product.minVariantPrice !== undefined
                ? product.minVariantPrice
                : product.discountPrice !== null && product.discountPrice !== undefined
                  ? product.discountPrice
                  : product.price;
            const maxPrice =
              hasVariants && product.maxVariantPrice !== null && product.maxVariantPrice !== undefined
                ? product.maxVariantPrice
                : minPrice;
            const hasPriceRange = hasVariants && minPrice !== maxPrice;
            const showSingleDiscount =
              !hasVariants &&
              product.discountPrice !== null &&
              product.discountPrice !== undefined &&
              product.discountPrice < product.price;

            const statusBadge =
              entry.availabilityStatus === 'in_stock'
                ? {
                    label:
                      !hasVariants && product.stock > 0 && product.stock <= 5
                        ? `Only ${product.stock} left`
                        : 'In Stock',
                    cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                  }
                : entry.availabilityStatus === 'out_of_stock'
                  ? {
                      label: 'Out of Stock',
                      cls: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300',
                    }
                  : entry.availabilityStatus === 'store_unavailable'
                    ? {
                        label: 'Store Unavailable',
                        cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
                      }
                    : {
                        label: 'Unavailable',
                        cls: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
                      };

            return (
              <div
                key={entry._id}
                className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden flex flex-col hover:border-neutral-300 dark:hover:border-neutral-700 transition-all shadow-xs"
              >
                <div className="relative aspect-4/3 bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                  <Link to={`/products/${product._id}`} className="block w-full h-full">
                    <ImageWithFallback
                      src={product.images?.[0]}
                      alt={product.name}
                      category={product.category}
                      className={`w-full h-full object-cover transition-transform duration-300 hover:scale-102 ${
                        !entry.isPurchasable ? 'grayscale-25 opacity-80' : ''
                      }`}
                    />
                  </Link>

                  <span
                    className={`absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-md text-[10px] font-bold shadow-xs ${statusBadge.cls}`}
                  >
                    {statusBadge.label}
                  </span>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeFromWishlist(entry.productId)}
                    aria-label={`Remove ${product.name} from wishlist`}
                    title="Remove from wishlist"
                    className="absolute top-2.5 right-2.5 p-2 rounded-full bg-white/90 dark:bg-neutral-900/90 text-rose-500 hover:bg-rose-500 hover:text-white shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                      <span className="truncate">{product.category}</span>
                      {(product.businessReviewCount || 0) > 0 && (product.businessRating || 0) > 0 && (
                        <RatingStars
                          rating={product.businessRating!}
                          reviewCount={product.businessReviewCount}
                          size="sm"
                        />
                      )}
                    </div>

                    <Link to={`/products/${product._id}`} className="block">
                      <h3 className="font-bold text-sm text-neutral-900 dark:text-white line-clamp-1 hover:text-amber-500 transition-colors">
                        {product.name}
                      </h3>
                    </Link>

                    <div className="flex items-center gap-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                      <Store className="w-3 h-3 text-amber-500 shrink-0" />
                      {product.businessSlug ? (
                        <Link
                          to={`/store/${product.businessSlug}`}
                          className="hover:text-amber-600 dark:hover:text-amber-400 truncate"
                        >
                          {product.businessName}
                        </Link>
                      ) : (
                        <span className="truncate">{product.businessName || 'Local Store'}</span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-2 pt-1">
                      <span className="text-base font-black text-neutral-900 dark:text-white tabular-nums">
                        {hasPriceRange ? `From ${formatCurrency(minPrice)}` : formatCurrency(minPrice)}
                      </span>
                      {showSingleDiscount && (
                        <span className="text-xs text-neutral-400 line-through tabular-nums">
                          {formatCurrency(product.price)}
                        </span>
                      )}
                    </div>

                    {!entry.isPurchasable && (
                      <p className="text-[11px] text-red-600 dark:text-red-400 font-medium">
                        {entry.availabilityReason}
                      </p>
                    )}
                  </div>

                  <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center gap-2">
                    <Link
                      to={`/products/${product._id}`}
                      className="px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1 shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Details</span>
                    </Link>

                    {entry.isPurchasable ? (
                      hasVariants ? (
                        <Link
                          to={`/products/${product._id}`}
                          className="flex-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>Select Options</span>
                        </Link>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleAddProductToCart(product)}
                          className={`flex-1 py-2 px-3 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            addedId === product._id
                              ? 'bg-emerald-600 text-white'
                              : 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400'
                          }`}
                        >
                          {addedId === product._id ? (
                            <>
                              <Check className="w-3.5 h-3.5" /> Added
                            </>
                          ) : (
                            <>
                              <ShoppingBag className="w-3.5 h-3.5" /> Add to Cart
                            </>
                          )}
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="flex-1 py-2 px-3 rounded-xl bg-neutral-200 dark:bg-neutral-800 text-neutral-400 font-bold text-xs cursor-not-allowed"
                      >
                        Unavailable
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
