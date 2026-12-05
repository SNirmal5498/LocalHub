import { CartItem, MAX_CART_ITEM_QUANTITY } from '../context/CartContext.js';
import { CartAvailabilityStatus } from '../types/index.js';

export interface CartItemStockPresentation {
  status: CartAvailabilityStatus;
  badgeText: string;
  badgeTone: 'emerald' | 'amber' | 'rose';
  maxAvailableStock: number | null;
  maxOrderQty: number;
  isTracked: boolean;
  isPurchasable: boolean;
  exceedsStock: boolean;
  helperMessage: string | null;
}

export function getCartItemStockPresentation(item: CartItem): CartItemStockPresentation {
  const { product, variant, quantity } = item;

  if (item.availabilityStatus === 'not_found') {
    return {
      status: 'not_found',
      badgeText: 'Product Unavailable',
      badgeTone: 'rose',
      maxAvailableStock: 0,
      maxOrderQty: 0,
      isTracked: true,
      isPurchasable: false,
      exceedsStock: true,
      helperMessage: item.availabilityMessage || 'This product is no longer available.',
    };
  }

  if (item.availabilityStatus === 'product_unavailable' || product.isAvailable === false) {
    return {
      status: 'product_unavailable',
      badgeText: 'Product Unavailable',
      badgeTone: 'rose',
      maxAvailableStock: 0,
      maxOrderQty: 0,
      isTracked: true,
      isPurchasable: false,
      exceedsStock: true,
      helperMessage: item.availabilityMessage || `"${product.name}" is currently unavailable.`,
    };
  }

  const prodHasVariants = Boolean(
    product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
  );
  if (
    item.availabilityStatus === 'variant_unavailable' ||
    (prodHasVariants && (!variant || variant.isActive === false))
  ) {
    return {
      status: 'variant_unavailable',
      badgeText: 'Variant Unavailable',
      badgeTone: 'rose',
      maxAvailableStock: 0,
      maxOrderQty: 0,
      isTracked: true,
      isPurchasable: false,
      exceedsStock: true,
      helperMessage: item.availabilityMessage || 'Selected product option is currently unavailable.',
    };
  }

  const isTracked = Boolean(variant) || product.trackInventory !== false;
  if (!isTracked) {
    return {
      status: 'in_stock',
      badgeText: `In Stock · Max ${MAX_CART_ITEM_QUANTITY} per order`,
      badgeTone: 'emerald',
      maxAvailableStock: null,
      maxOrderQty: MAX_CART_ITEM_QUANTITY,
      isTracked: false,
      isPurchasable: true,
      exceedsStock: quantity > MAX_CART_ITEM_QUANTITY,
      helperMessage: null,
    };
  }

  const rawStock =
    typeof item.availableStock === 'number'
      ? item.availableStock
      : variant
        ? Number(variant.stock ?? 0)
        : Number(product.stock ?? 0);
  const safeStock = Math.max(0, rawStock);
  const threshold =
    typeof product.lowStockThreshold === 'number' && Number.isInteger(product.lowStockThreshold)
      ? Math.max(0, product.lowStockThreshold)
      : 5;
  const maxOrderQty = Math.min(MAX_CART_ITEM_QUANTITY, safeStock);

  if (safeStock <= 0) {
    return {
      status: 'out_of_stock',
      badgeText: 'Out of Stock',
      badgeTone: 'rose',
      maxAvailableStock: 0,
      maxOrderQty: 0,
      isTracked: true,
      isPurchasable: false,
      exceedsStock: true,
      helperMessage: item.availabilityMessage || `"${product.name}" is out of stock.`,
    };
  }

  if (quantity > safeStock) {
    return {
      status: 'exceeds_stock',
      badgeText: `Quantity Exceeds Stock · Only ${safeStock} left`,
      badgeTone: 'rose',
      maxAvailableStock: safeStock,
      maxOrderQty,
      isTracked: true,
      isPurchasable: true,
      exceedsStock: true,
      helperMessage:
        item.availabilityMessage ||
        `Only ${safeStock} unit${safeStock === 1 ? '' : 's'} available. Reduce from ${quantity} to proceed.`,
    };
  }

  if (safeStock <= threshold) {
    return {
      status: 'limited_stock',
      badgeText: `Limited Stock · Only ${safeStock} left`,
      badgeTone: 'amber',
      maxAvailableStock: safeStock,
      maxOrderQty,
      isTracked: true,
      isPurchasable: true,
      exceedsStock: false,
      helperMessage: null,
    };
  }

  return {
    status: 'in_stock',
    badgeText: `In Stock (${safeStock} available)`,
    badgeTone: 'emerald',
    maxAvailableStock: safeStock,
    maxOrderQty,
    isTracked: true,
    isPurchasable: true,
    exceedsStock: false,
    helperMessage: null,
  };
}
