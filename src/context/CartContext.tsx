import React, { createContext, useContext, useState, useEffect } from 'react';
import { Product, ProductVariant } from '../types/index.js';
import { api } from '../services/api.js';

export interface CartItem {
  product: Product;
  variant?: ProductVariant | null;
  quantity: number;
}

export function getCartItemKey(productId: string, variantId?: string | null): string {
  return variantId ? `${productId}::${variantId}` : productId;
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
  couponCode: string | null;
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

  const [isCartOpen, setIsCartOpen] = useState(false);

  useEffect(() => {
    localStorage.setItem('localhub_cart', JSON.stringify(items));
    if (items.length === 0) {
      setBusinessId(null);
      setBusinessName(null);
      setCouponCode(null);
      setDiscount(0);
      localStorage.removeItem('localhub_cart_business');
      localStorage.removeItem('localhub_cart_business_name');
      localStorage.removeItem('localhub_cart_coupon');
      localStorage.removeItem('localhub_cart_discount');
    } else {
      if (businessId) localStorage.setItem('localhub_cart_business', businessId);
      if (businessName) localStorage.setItem('localhub_cart_business_name', businessName);
    }
  }, [items, businessId, businessName]);

  const subtotal = items.reduce((sum, item) => {
    const { price } = getCartItemUnitPrice(item);
    return sum + price * item.quantity;
  }, 0);

  const total = Math.max(0, subtotal - discount);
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
    } else if (product.stock !== undefined && product.stock <= 0) {
      return { success: false, message: 'This item is currently out of stock.' };
    }

    const normalizedVariant = productHasVariants ? variant || null : null;
    const maxStock = normalizedVariant ? normalizedVariant.stock : product.stock;

    // Check if adding from another business
    if (businessId && businessId !== product.business && items.length > 0) {
      if (maxStock !== undefined && quantity > maxStock) {
        return {
          success: false,
          message: `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock.`,
        };
      }
      setItems([{ product, variant: normalizedVariant, quantity }]);
      setBusinessId(product.business);
      setBusinessName(bName || product.businessName || 'Local Store');
      setCouponCode(null);
      setDiscount(0);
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
            ? { ...item, product, variant: normalizedVariant, quantity: newQty }
            : item
        );
      }
      return [...prev, { product, variant: normalizedVariant, quantity }];
    });

    setIsCartOpen(true);
    return { success: true };
  };

  const updateQuantity = (itemKey: string, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(itemKey);
      return;
    }

    setItems(prev =>
      prev.map(item => {
        const currentKey = getCartItemKey(item.product._id, item.variant?._id);
        if (currentKey === itemKey) {
          const maxStock = item.variant ? item.variant.stock : item.product.stock;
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
    localStorage.removeItem('localhub_cart');
    localStorage.removeItem('localhub_cart_business');
    localStorage.removeItem('localhub_cart_business_name');
    localStorage.removeItem('localhub_cart_coupon');
    localStorage.removeItem('localhub_cart_discount');
  };

  const applyCoupon = async (code: string) => {
    if (!businessId) {
      return { success: false, message: 'Add items to your cart first.' };
    }

    const res = await api.validateCoupon(businessId, code, subtotal);
    if (res.success && res.data) {
      setCouponCode(res.data.couponCode);
      setDiscount(res.data.discount);
      localStorage.setItem('localhub_cart_coupon', res.data.couponCode);
      localStorage.setItem('localhub_cart_discount', String(res.data.discount));
      return { success: true, message: res.message, discount: res.data.discount };
    } else {
      return { success: false, message: res.message || 'Invalid coupon code.' };
    }
  };

  const removeCoupon = () => {
    setCouponCode(null);
    setDiscount(0);
    localStorage.removeItem('localhub_cart_coupon');
    localStorage.removeItem('localhub_cart_discount');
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
        couponCode,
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
