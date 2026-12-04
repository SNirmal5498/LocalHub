import React from 'react';
import { Heart } from 'lucide-react';
import { useWishlist } from '../../context/WishlistContext.js';

interface WishlistHeartButtonProps {
  productId: string;
  productName?: string;
  variant?: 'icon' | 'button';
  className?: string;
}

export const WishlistHeartButton: React.FC<WishlistHeartButtonProps> = ({
  productId,
  productName,
  variant = 'icon',
  className = '',
}) => {
  const { isWishlisted, isPending, toggleWishlist } = useWishlist();
  const saved = isWishlisted(productId);
  const busy = isPending(productId);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void toggleWishlist(productId);
  };

  if (variant === 'button') {
    return (
      <button
        type="button"
        onClick={handleClick}
        disabled={busy}
        aria-pressed={saved}
        aria-label={
          saved
            ? `Remove ${productName || 'product'} from wishlist`
            : `Save ${productName || 'product'} to wishlist`
        }
        className={`inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl border text-xs font-bold transition-all disabled:opacity-60 cursor-pointer ${
          saved
            ? 'border-rose-500/40 bg-rose-50 text-rose-600 dark:bg-rose-950/35 dark:text-rose-300'
            : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-200 hover:border-rose-400 hover:text-rose-500'
        } ${className}`}
      >
        <Heart className={`w-4 h-4 ${saved ? 'fill-rose-500 text-rose-500' : ''}`} />
        <span>{saved ? 'Saved in Wishlist' : 'Save to Wishlist'}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={busy}
      aria-pressed={saved}
      aria-label={
        saved
          ? `Remove ${productName || 'product'} from wishlist`
          : `Add ${productName || 'product'} to wishlist`
      }
      title={saved ? 'Remove from wishlist' : 'Save to wishlist'}
      className={`p-2 rounded-full backdrop-blur-xs shadow-xs transition-all disabled:opacity-60 cursor-pointer ${
        saved
          ? 'bg-rose-500 text-white hover:bg-rose-600'
          : 'bg-white/90 dark:bg-neutral-900/90 text-neutral-600 dark:text-neutral-300 hover:text-rose-500'
      } ${className}`}
    >
      <Heart className={`w-3.5 h-3.5 ${saved ? 'fill-white text-white' : ''}`} />
    </button>
  );
};
