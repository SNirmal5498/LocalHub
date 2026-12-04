import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  CartPriceChangeItem,
  CartUnavailableItem,
  CartValidationResult,
  CheckoutQuoteResult,
  Product,
  ProductVariant,
} from '../types/index.js';
import { api } from '../services/api.js';

export interface CartItem {
  product: Product;
  variant?: ProductVariant | null;
  quantity: number;
  addedUnitPrice?: number;
}

export function getCartItemKey(productId: string, variantId?: string | null): string {
  return variantId ? `${productId}::${variantId}` : productId;
}

export function toPaiseClient(amount: unknown): number {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + (num >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100);
}

export function fromPaiseClient(paise: number): number {
  return Math.round(paise) / 100;
}

export function getCartItemUnitPrice(item: CartItem): { price: number; originalPrice: number; hasDiscount: boolean } {
  if (item.variant) {
    const hasDiscount =
      item.variant.discountPrice !== null &&
      item.variant.discountPrice !== undefined &&
      item.variant.discountPrice < item.variant.price;
    return {
      price: hasDiscount ? Number(item.variant.discountPrice) : Number(item.variant.price),
      originalPrice: Number(item.variant.price),
      hasDiscount,
    };
  }
  const hasDiscount =
    item.product.discountPrice !== null &&
    item.product.discountPrice !== undefined &&
    item.product.discountPrice < item.product.price;
  return {
    price: hasDiscount ? Number(item.product.discountPrice) : Number(item.product.price),
    originalPrice: Number(item.product.price),
    hasDiscount,
  };
}

interface CartContextType {
  items: CartItem[];
  businessId: string | null;
  businessName: string | null;
  itemCount: number;
  subtotal: number;
  discount: number;
  taxAmount: number;
  taxConfigured: boolean;
  couponCode: string | null;
  appliedOfferTitle: string | null;
  couponWarning: string | null;
  clearCouponWarning: () => void;
  validatingCart: boolean;
  priceChanges: CartPriceChangeItem[];
  unavailableItems: CartUnavailableItem[];
  acknowledgePriceChanges: () => void;
  removeUnavailableItems: () => void;
  syncCartFromBackendQuote: (quote: CheckoutQuoteResult) => void;
  revalidateCartDiscounts: () => Promise<CartValidationResult | null>;
  total: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  addToCart: (
    product: Product,
    quantity?: number,
    businessName?: string,
    variant?: ProductVariant | null
  ) => { success: boolean; message?: string };
  updateQuantity: (itemKey: string, quantity: number) => void;
  removeFromCart: (itemKey: string) => void;
  clearCart: () => void;
  applyCoupon: (code: string) => Promise<{ success: boolean; message?: string; discount?: number }>;
  removeCoupon: () => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('localhub_cart');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [businessId, setBusinessId] = useState<string | null>(() => {
    return localStorage.getItem('localhub_cart_business') || null;
  });

  const [businessName, setBusinessName] = useState<string | null>(() => {
    return localStorage.getItem('localhub_cart_business_name') || null;
  });

  const [couponCode, setCouponCode] = useState<string | null>(() => {
    return localStorage.getItem('localhub_cart_coupon') || null;
  });

  const [discount, setDiscount] = useState<number>(() => {
    const saved = localStorage.getItem('localhub_cart_discount');
    return saved ? parseFloat(saved) : 0;
  });

  const [backendSubtotal, setBackendSubtotal] = useState<number | null>(null);
  const [taxAmount, setTaxAmount] = useState<number>(0);
  const [taxConfigured, setTaxConfigured] = useState<boolean>(false);

  const [appliedOfferTitle, setAppliedOfferTitle] = useState<string | null>(() => {
    return localStorage.getItem('localhub_cart_offer_title') || null;
  });

  const [couponWarning, setCouponWarning] = useState<string | null>(null);
  const [validatingCart, setValidatingCart] = useState(false);
  const [priceChanges, setPriceChanges] = useState<CartPriceChangeItem[]>([]);
  const [unavailableItems, setUnavailableItems] = useState<CartUnavailableItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const clearCouponWarning = () => setCouponWarning(null);

  useEffect(() => {
    localStorage.setItem('localhub_cart', JSON.stringify(items));
    if (items.length === 0) {
      setBusinessId(null);
      setBusinessName(null);
      setCouponCode(null);
      setDiscount(0);
      setBackendSubtotal(null);
      setTaxAmount(0);
      setTaxConfigured(false);
      setAppliedOfferTitle(null);
      setCouponWarning(null);
      setPriceChanges([]);
      setUnavailableItems([]);
      localStorage.removeItem('localhub_cart_business');
      localStorage.removeItem('localhub_cart_business_name');
      localStorage.removeItem('localhub_cart_coupon');
      localStorage.removeItem('localhub_cart_discount');
      localStorage.removeItem('localhub_cart_offer_title');
    } else {
      if (businessId) localStorage.setItem('localhub_cart_business', businessId);
      if (businessName) localStorage.setItem('localhub_cart_business_name', businessName);
    }
  }, [items, businessId, businessName]);

  const fallbackSubtotalPaise = items.reduce((sumPaise, item) => {
    const { price } = getCartItemUnitPrice(item);
    return sumPaise + toPaiseClient(price) * item.quantity;
  }, 0);
  const subtotal = backendSubtotal !== null ? backendSubtotal : fromPaiseClient(fallbackSubtotalPaise);

  const cartSignature = items
    .map(i => `${i.product._id}:${i.variant?._id || ''}:${i.quantity}`)
    .join(',');

  const revalidateCartDiscounts = useCallback(async (): Promise<CartValidationResult | null> => {
    if (!businessId || items.length === 0) {
      setDiscount(0);
      setBackendSubtotal(null);
      setTaxAmount(0);
      setAppliedOfferTitle(null);
      setPriceChanges([]);
      setUnavailableItems([]);
      return null;
    }

    setValidatingCart(true);
    try {
      const payloadItems = items.map(i => {
        const { price } = getCartItemUnitPrice(i);
        return {
          productId: i.product._id,
          variantId: i.variant?._id || null,
          quantity: i.quantity,
          expectedUnitPrice: i.addedUnitPrice ?? price,
        };
      });

      const res = await api.validateCartPricing({
        businessId,
        items: payloadItems,
        couponCode,
      });

      if (!res.success || !res.data) {
        return null;
      }

      const validated = res.data as CartValidationResult;
      const byKey = new Map(validated.items.map(v => [v.key, v]));

      // Sync fresh MongoDB product/variant prices cleanly without overwriting baseline addedUnitPrice until acknowledged
      setItems(prev => {
        let changed = false;
        const next = prev.map(existing => {
          const k = getCartItemKey(existing.product._id, existing.variant?._id);
          const fresh = byKey.get(k);
          if (!fresh) return existing;

          const existingUnit = getCartItemUnitPrice(existing).price;
          if (
            existingUnit !== fresh.unitPrice ||
            existing.product.name !== fresh.name ||
            existing.product.stock !== fresh.productSnapshot.stock
          ) {
            changed = true;
            return {
              ...existing,
              product: fresh.productSnapshot,
              variant: fresh.variantSnapshot,
              addedUnitPrice: existing.addedUnitPrice ?? existingUnit,
            };
          }
          return existing;
        });
        return changed ? next : prev;
      });

      if (validated.businessName) {
        setBusinessName(validated.businessName);
      }
      setBackendSubtotal(validated.subtotal);
      setDiscount(validated.discount);
      setTaxAmount(validated.taxAmount || 0);
      setTaxConfigured(Boolean(validated.taxConfigured));
      setAppliedOfferTitle(validated.appliedOfferTitle || null);
      setPriceChanges(validated.priceChanges || []);
      setUnavailableItems(validated.unavailableItems || []);

      if (couponCode && validated.couponRemovedReason) {
        setCouponCode(null);
        localStorage.removeItem('localhub_cart_coupon');
        setCouponWarning(validated.couponRemovedReason);
      }

      localStorage.setItem('localhub_cart_discount', String(validated.discount || 0));
      if (validated.appliedOfferTitle) {
        localStorage.setItem('localhub_cart_offer_title', validated.appliedOfferTitle);
      } else {
        localStorage.removeItem('localhub_cart_offer_title');
      }

      return validated;
    } finally {
      setValidatingCart(false);
    }
  }, [businessId, cartSignature, couponCode]);

  // Revalidate immediately when hydrated on mount, when drawer opens, or when cart items/coupon change
  useEffect(() => {
    let active = true;
    if (!businessId || items.length === 0) return;
    const timer = setTimeout(() => {
      if (active) {
        revalidateCartDiscounts().catch(() => undefined);
      }
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [businessId, cartSignature, couponCode, isCartOpen, revalidateCartDiscounts]);

  const acknowledgePriceChanges = () => {
    setItems(prev =>
      prev.map(item => ({
        ...item,
        addedUnitPrice: getCartItemUnitPrice(item).price,
      }))
    );
    setPriceChanges([]);
  };

  const removeUnavailableItems = () => {
    const badKeys = new Set(
      unavailableItems.filter(u => (u.availableStock ?? 0) <= 0 || u.reason !== 'insufficient_stock').map(u => u.key)
    );
    const stockCapMap = new Map(
      unavailableItems
        .filter(u => u.reason === 'insufficient_stock' && (u.availableStock ?? 0) > 0)
        .map(u => [u.key, u.availableStock!])
    );

    setItems(prev =>
      prev
        .filter(item => !badKeys.has(getCartItemKey(item.product._id, item.variant?._id)))
        .map(item => {
          const k = getCartItemKey(item.product._id, item.variant?._id);
          const cap = stockCapMap.get(k);
          return cap !== undefined ? { ...item, quantity: Math.min(item.quantity, cap) } : item;
        })
    );
    setUnavailableItems([]);
  };

  const syncCartFromBackendQuote = (quote: CheckoutQuoteResult) => {
    const quoteMap = new Map(
      quote.items.map(q => [getCartItemKey(q.productId, q.variantId), q])
    );
    setItems(prev =>
      prev.map(item => {
        const k = getCartItemKey(item.product._id, item.variant?._id);
        const q = quoteMap.get(k);
        if (!q) return item;
        return {
          ...item,
          addedUnitPrice: q.unitPrice,
          product: {
            ...item.product,
            name: q.name,
            ...(!item.variant ? { price: q.originalUnitPrice, discountPrice: q.unitPrice < q.originalUnitPrice ? q.unitPrice : null } : {}),
          },
          ...(item.variant
            ? {
                variant: {
                  ...item.variant,
                  price: q.originalUnitPrice,
                  discountPrice: q.unitPrice < q.originalUnitPrice ? q.unitPrice : null,
                },
              }
            : {}),
        };
      })
    );
    setBackendSubtotal(quote.subtotal);
    setDiscount(quote.discount);
    setTaxAmount(quote.taxAmount || 0);
    setTaxConfigured(Boolean(quote.taxConfigured));
    setPriceChanges([]);
  };

  const totalPaise = Math.max(
    0,
    toPaiseClient(subtotal) - toPaiseClient(discount) + toPaiseClient(taxAmount)
  );
  const total = fromPaiseClient(totalPaise);
  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0);

  const addToCart = (
    product: Product,
    quantity = 1,
    bName?: string,
    variant?: ProductVariant | null
  ) => {
    const productHasVariants = Boolean(
      product.hasVariants && Array.isArray(product.variants) && product.variants.length > 0
    );

    if (!product.isAvailable) {
      return { success: false, message: 'This item is currently unavailable.' };
    }

    if (productHasVariants) {
      if (!variant) {
        return { success: false, message: 'Please select a variant before adding to cart.' };
      }
      if (variant.isActive === false || variant.stock <= 0) {
        return { success: false, message: `Selected variant "${variant.name}" is out of stock.` };
      }
    } else if (product.trackInventory !== false && product.stock !== undefined && product.stock <= 0) {
      return { success: false, message: 'This item is currently out of stock.' };
    }

    const normalizedVariant = productHasVariants ? variant || null : null;
    const isTracked = productHasVariants || product.trackInventory !== false;
    const maxStock = isTracked
      ? normalizedVariant
        ? normalizedVariant.stock
        : product.stock
      : undefined;

    const initialUnitPrice = getCartItemUnitPrice({ product, variant: normalizedVariant, quantity }).price;

    if (businessId && businessId !== product.business && items.length > 0) {
      if (maxStock !== undefined && quantity > maxStock) {
        return {
          success: false,
          message: `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock.`,
        };
      }
      setBackendSubtotal(null);
      setItems([{ product, variant: normalizedVariant, quantity, addedUnitPrice: initialUnitPrice }]);
      setBusinessId(product.business);
      setBusinessName(bName || product.businessName || 'Local Store');
      setCouponCode(null);
      setDiscount(0);
      setAppliedOfferTitle(null);
      setCouponWarning(null);
      setIsCartOpen(true);
      return {
        success: true,
        message: `Cart updated with items from ${bName || product.businessName || 'new store'}.`,
      };
    }

    const targetKey = getCartItemKey(product._id, normalizedVariant?._id);
    const existing = items.find(
      item => getCartItemKey(item.product._id, item.variant?._id) === targetKey
    );
    const desiredQty = (existing?.quantity || 0) + quantity;
    if (maxStock !== undefined && desiredQty > maxStock) {
      return {
        success: false,
        message: `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock.`,
      };
    }

    setBusinessId(product.business);
    if (bName) setBusinessName(bName);
    setBackendSubtotal(null);

    setItems(prev => {
      const existingPrev = prev.find(
        item => getCartItemKey(item.product._id, item.variant?._id) === targetKey
      );
      if (existingPrev) {
        const newQty = existingPrev.quantity + quantity;
        if (maxStock !== undefined && newQty > maxStock) {
          return prev;
        }
        return prev.map(item =>
          getCartItemKey(item.product._id, item.variant?._id) === targetKey
            ? {
                ...item,
                product,
                variant: normalizedVariant,
                quantity: newQty,
                addedUnitPrice: item.addedUnitPrice ?? initialUnitPrice,
              }
            : item
        );
      }
      return [...prev, { product, variant: normalizedVariant, quantity, addedUnitPrice: initialUnitPrice }];
    });

    setIsCartOpen(true);
    return { success: true };
  };

  const updateQuantity = (itemKey: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(itemKey);
      return;
    }

    setBackendSubtotal(null);
    setItems(prev =>
      prev.map(item => {
        const currentKey = getCartItemKey(item.product._id, item.variant?._id);
        if (currentKey === itemKey) {
          const isTracked = Boolean(item.variant) || item.product.trackInventory !== false;
          const maxStock = isTracked
            ? item.variant
              ? item.variant.stock
              : item.product.stock
            : undefined;
          if (maxStock !== undefined && quantity > maxStock) {
            return item;
          }
          return { ...item, quantity };
        }
        return item;
      })
    );
  };

  const removeFromCart = (itemKey: string) => {
    setBackendSubtotal(null);
    setItems(prev =>
      prev.filter(item => getCartItemKey(item.product._id, item.variant?._id) !== itemKey)
    );
  };

  const clearCart = () => {
    setItems([]);
    setBusinessId(null);
    setBusinessName(null);
    setCouponCode(null);
    setDiscount(0);
    setBackendSubtotal(null);
    setTaxAmount(0);
    setAppliedOfferTitle(null);
    setCouponWarning(null);
    setPriceChanges([]);
    setUnavailableItems([]);
    localStorage.removeItem('localhub_cart');
    localStorage.removeItem('localhub_cart_business');
    localStorage.removeItem('localhub_cart_business_name');
    localStorage.removeItem('localhub_cart_coupon');
    localStorage.removeItem('localhub_cart_discount');
    localStorage.removeItem('localhub_cart_offer_title');
  };

  const applyCoupon = async (code: string) => {
    if (!businessId || items.length === 0) {
      return { success: false, message: 'Add items to your cart first.' };
    }

    setCouponWarning(null);
    const payloadItems = items.map(i => ({
      productId: i.product._id,
      variantId: i.variant?._id || null,
      quantity: i.quantity,
    }));
    const res = await api.validateCoupon(businessId, code, 0, payloadItems);
    if (res.success && res.data) {
      const nextCode = res.data.couponCode;
      const nextDiscount = Number(res.data.discount || 0);
      const nextTitle = res.data.offerTitle || null;
      setCouponCode(nextCode);
      setDiscount(nextDiscount);
      setAppliedOfferTitle(nextTitle);
      if (typeof res.data.subtotalBeforeDiscount === 'number') {
        setBackendSubtotal(res.data.subtotalBeforeDiscount);
      }
      localStorage.setItem('localhub_cart_coupon', nextCode);
      localStorage.setItem('localhub_cart_discount', String(nextDiscount));
      if (nextTitle) localStorage.setItem('localhub_cart_offer_title', nextTitle);
      return { success: true, message: res.message, discount: nextDiscount };
    } else {
      return { success: false, message: res.message || 'Invalid coupon code.' };
    }
  };

  const removeCoupon = () => {
    setCouponCode(null);
    setDiscount(0);
    setAppliedOfferTitle(null);
    setCouponWarning(null);
    localStorage.removeItem('localhub_cart_coupon');
    localStorage.removeItem('localhub_cart_discount');
    localStorage.removeItem('localhub_cart_offer_title');
  };

  return (
    <CartContext.Provider
      value={{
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
        acknowledgePriceChanges,
        removeUnavailableItems,
        syncCartFromBackendQuote,
        revalidateCartDiscounts,
        total,
        isCartOpen,
        setIsCartOpen,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
        applyCoupon,
        removeCoupon,
      }}
    >
      {children}
    </CartContext.Provider>
  );
};

export const useCart = () => {
  const context = useContext(CartContext);
  if (!context) throw new Error('useCart must be used within CartProvider');
  return context;
};
