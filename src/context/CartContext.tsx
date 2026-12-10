import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import {
  CartAvailabilityStatus,
  CartConflictingStore,
  CartPriceChangeItem,
  CartUnavailableItem,
  CartValidationResult,
  CheckoutQuoteResult,
  Product,
  ProductVariant,
} from '../types/index.js';
import { api } from '../services/api.js';
import { useAuth } from './AuthContext.js';

export const MAX_CART_ITEM_QUANTITY = 100;
const CART_OWNER_STORAGE_KEY = 'localhub_cart_owner';

export interface CartItem {
  product: Product;
  variant?: ProductVariant | null;
  quantity: number;
  addedUnitPrice?: number;
  availabilityStatus?: CartAvailabilityStatus;
  availabilityMessage?: string;
  availableStock?: number;
  maxAllowedQuantity?: number;
  isPurchasable?: boolean;
  stockInsufficient?: boolean;
}

export interface PendingStoreSwitchConflict {
  product: Product;
  variant: ProductVariant | null;
  quantity: number;
  requestedBusinessId: string;
  requestedBusinessName: string;
  currentBusinessId: string;
  currentBusinessName: string;
  currentItemCount: number;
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

export function getCartItemUnitPrice(
  item: CartItem
): { price: number; originalPrice: number; hasDiscount: boolean } {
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

function detectLocalMultiMerchantStores(
  rawItems: CartItem[],
  fallbackBizName: string | null
): CartConflictingStore[] {
  const groups = new Map<string, CartItem[]>();
  for (const item of rawItems) {
    const bid = String(item?.product?.business || '').trim();
    if (!bid) continue;
    const list = groups.get(bid) || [];
    list.push(item);
    groups.set(bid, list);
  }
  if (groups.size <= 1) return [];

  return Array.from(groups.entries()).map(([bid, gItems]) => ({
    businessId: bid,
    businessName: gItems[0]?.product?.businessName || fallbackBizName || 'Local Store',
    businessStatus: 'active',
    isActive: true,
    itemCount: gItems.reduce((s, it) => s + Number(it.quantity || 0), 0),
    items: gItems.map(it => ({
      productId: it.product._id,
      variantId: it.variant?._id || null,
      quantity: it.quantity,
      name: it.product.name,
      image: it.variant?.images?.[0] || it.product.images?.[0] || '',
    })),
  }));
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
  hasMultiMerchantConflict: boolean;
  conflictingStores: CartConflictingStore[];
  hasSuspendedMerchant: boolean;
  pendingStoreConflict: PendingStoreSwitchConflict | null;
  switchFeedback: string | null;
  clearSwitchFeedback: () => void;
  confirmKeepCurrentCart: () => void;
  confirmSwitchStoreAndAdd: () => Promise<{ success: boolean; message?: string }>;
  resolveMultiMerchantConflict: (keepBusinessIdOrClear: string) => Promise<void>;
  acknowledgePriceChanges: () => void;
  removeUnavailableItems: () => Promise<void>;
  syncCartFromBackendQuote: (quote: CheckoutQuoteResult) => void;
  applyServerCartFromReorder: (serverCart: any) => void;
  revalidateCartDiscounts: () => Promise<CartValidationResult | null>;
  refreshCartFromServer: () => Promise<void>;
  total: number;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;
  updatingItemKeys: Record<string, boolean>;
  cartError: string | null;
  clearCartError: () => void;
  addToCart: (
    product: Product,
    quantity?: number,
    businessName?: string,
    variant?: ProductVariant | null
  ) => { success: boolean; conflict?: boolean; message?: string };
  updateQuantity: (
    itemKey: string,
    quantity: number
  ) => Promise<{ success: boolean; message?: string }>;
  removeFromCart: (itemKey: string) => void;
  clearCart: () => void;
  getCartMutationEpoch: () => number;
  completeOrderCartClearance: (params: {
    orderedItems: Array<{ productId: string; variantId?: string | null; quantity: number }>;
    orderBusinessId: string;
    submitEpoch: number;
    updatedServerCart?: any;
    idempotentReplay?: boolean;
  }) => void;
  applyCoupon: (code: string) => Promise<{ success: boolean; message?: string; discount?: number }>;
  removeCoupon: () => void;
}

const CartContext = createContext<CartContextType | undefined>(undefined);

export const CartProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, token } = useAuth();
  const isAuthenticated = Boolean(user && token);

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
  const [hasMultiMerchantConflict, setHasMultiMerchantConflict] = useState(false);
  const [conflictingStores, setConflictingStores] = useState<CartConflictingStore[]>([]);
  const [hasSuspendedMerchant, setHasSuspendedMerchant] = useState(false);
  const [pendingStoreConflict, setPendingStoreConflict] =
    useState<PendingStoreSwitchConflict | null>(null);
  const [switchFeedback, setSwitchFeedback] = useState<string | null>(null);
  const [updatingItemKeys, setUpdatingItemKeys] = useState<Record<string, boolean>>({});
  const [cartError, setCartError] = useState<string | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const hasSyncedSessionRef = useRef<string | null>(null);
  const prevAuthenticatedUserIdRef = useRef<string | null>(null);
  const cartMutationEpochRef = useRef<number>(0);

  const bumpCartMutationEpoch = () => {
    cartMutationEpochRef.current += 1;
  };
  const getCartMutationEpoch = useCallback(() => cartMutationEpochRef.current, []);

  const clearCouponWarning = () => setCouponWarning(null);
  const clearSwitchFeedback = () => setSwitchFeedback(null);
  const clearCartError = () => setCartError(null);

  // Persist local state consistently & ensure empty carts clear merchant association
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
      setHasMultiMerchantConflict(false);
      setConflictingStores([]);
      setHasSuspendedMerchant(false);
      localStorage.removeItem('localhub_cart_business');
      localStorage.removeItem('localhub_cart_business_name');
      localStorage.removeItem('localhub_cart_coupon');
      localStorage.removeItem('localhub_cart_discount');
      localStorage.removeItem('localhub_cart_offer_title');
      localStorage.removeItem(CART_OWNER_STORAGE_KEY);
    } else {
      if (isAuthenticated && user?._id && hasSyncedSessionRef.current === user._id) {
        localStorage.setItem(CART_OWNER_STORAGE_KEY, user._id);
      } else if (!isAuthenticated && !localStorage.getItem('localhub_token')) {
        localStorage.setItem(CART_OWNER_STORAGE_KEY, 'guest');
      }
      const localConflicts = detectLocalMultiMerchantStores(items, businessName);
      if (localConflicts.length > 1) {
        setHasMultiMerchantConflict(true);
        setConflictingStores(localConflicts);
        setBusinessId(null);
        localStorage.removeItem('localhub_cart_business');
      } else {
        const singleBizId = String(items[0]?.product?.business || businessId || '').trim() || null;
        if (singleBizId && singleBizId !== businessId) {
          setBusinessId(singleBizId);
        }
        if (singleBizId) localStorage.setItem('localhub_cart_business', singleBizId);
        if (businessName) localStorage.setItem('localhub_cart_business_name', businessName);
      }
    }
  }, [items, businessId, businessName]);

  const applyServerCartPayload = useCallback((srvCart: any) => {
    if (!srvCart || typeof srvCart !== 'object') return;

    if (srvCart.hasMultiMerchantConflict) {
      const serverItems: CartItem[] = Array.isArray(srvCart.items)
        ? srvCart.items
            .filter((si: any) => Boolean(si.productSnapshot))
            .map((si: any) => ({
              product: si.productSnapshot,
              variant: si.variantSnapshot || null,
              quantity: Number(si.quantity || 1),
              addedUnitPrice: si.unitPrice,
            }))
        : [];
      setItems(serverItems);
      setBusinessId(null);
      setBusinessName(null);
      setCouponCode(null);
      setDiscount(0);
      setBackendSubtotal(null);
      setHasMultiMerchantConflict(true);
      setConflictingStores(Array.isArray(srvCart.conflictingStores) ? srvCart.conflictingStores : []);
      setHasSuspendedMerchant(Boolean(srvCart.hasSuspendedMerchant));
      if (user?._id) {
        localStorage.setItem(CART_OWNER_STORAGE_KEY, user._id);
      }
      return;
    }

    const validatedItems: CartItem[] = Array.isArray(srvCart.items)
      ? srvCart.items
          .filter((si: any) => Boolean(si.productSnapshot))
          .map((si: any) => ({
            product: si.productSnapshot,
            variant: si.variantSnapshot || null,
            quantity: Number(si.quantity || 1),
            addedUnitPrice: si.previousUnitPrice ?? si.unitPrice,
            availabilityStatus: si.availabilityStatus,
            availabilityMessage: si.availabilityMessage,
            availableStock:
              typeof si.availableStock === 'number' ? si.availableStock : undefined,
            maxAllowedQuantity:
              typeof si.maxAllowedQuantity === 'number' ? si.maxAllowedQuantity : undefined,
            isPurchasable:
              typeof si.isPurchasable === 'boolean' ? si.isPurchasable : undefined,
            stockInsufficient: Boolean(si.stockInsufficient),
          }))
      : [];

    setItems(validatedItems);
    if (user?._id) {
      if (validatedItems.length > 0) {
        localStorage.setItem(CART_OWNER_STORAGE_KEY, user._id);
      } else {
        localStorage.removeItem(CART_OWNER_STORAGE_KEY);
      }
    }
    setBusinessId(validatedItems.length > 0 ? srvCart.businessId || null : null);
    setBusinessName(validatedItems.length > 0 ? srvCart.businessName || null : null);
    setCouponCode(validatedItems.length > 0 ? srvCart.couponCode || null : null);
    setDiscount(Number(srvCart.discount || 0));
    setBackendSubtotal(validatedItems.length > 0 ? Number(srvCart.subtotal || 0) : null);
    setTaxAmount(Number(srvCart.taxAmount || 0));
    setTaxConfigured(Boolean(srvCart.taxConfigured));
    setAppliedOfferTitle(srvCart.appliedOfferTitle || null);
    setPriceChanges(Array.isArray(srvCart.priceChanges) ? srvCart.priceChanges : []);
    setUnavailableItems(Array.isArray(srvCart.unavailableItems) ? srvCart.unavailableItems : []);
    setHasMultiMerchantConflict(false);
    setConflictingStores([]);
    setHasSuspendedMerchant(Boolean(srvCart.hasSuspendedMerchant));
    if (srvCart.couponRemovedReason) {
      setCouponWarning(srvCart.couponRemovedReason);
    }
  }, []);

  const refreshCartFromServer = useCallback(async () => {
    if (!isAuthenticated) return;
    const res = await api.getCart();
    if (res.success && res.data) {
      applyServerCartPayload(res.data);
    }
  }, [isAuthenticated, applyServerCartPayload]);

  // Sync guest localStorage cart <-> persistent MongoDB Cart when user signs in
  // (Never re-merge cached items owned by the already-authenticated user on page reload)
  useEffect(() => {
    if (!isAuthenticated || !user?._id) {
      const hadLoggedInUser = Boolean(prevAuthenticatedUserIdRef.current);
      prevAuthenticatedUserIdRef.current = null;
      hasSyncedSessionRef.current = null;
      if (hadLoggedInUser) {
        setItems([]);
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
        setHasMultiMerchantConflict(false);
        setConflictingStores([]);
        setPendingStoreConflict(null);
        localStorage.removeItem('localhub_cart');
        localStorage.removeItem('localhub_cart_business');
        localStorage.removeItem('localhub_cart_business_name');
        localStorage.removeItem('localhub_cart_coupon');
        localStorage.removeItem('localhub_cart_discount');
        localStorage.removeItem('localhub_cart_offer_title');
        localStorage.removeItem(CART_OWNER_STORAGE_KEY);
      }
      return;
    }
    prevAuthenticatedUserIdRef.current = user._id;
    if (hasSyncedSessionRef.current === user._id) return;
    hasSyncedSessionRef.current = user._id;

    let active = true;
    async function syncOnLogin() {
      const storedCartOwner = localStorage.getItem(CART_OWNER_STORAGE_KEY);
      const isGuestOwnedLocalCart =
        items.length > 0 && (!storedCartOwner || storedCartOwner === 'guest');

      if (!isGuestOwnedLocalCart) {
        const srv = await api.getCart();
        if (active && srv.success && srv.data) {
          applyServerCartPayload(srv.data);
        }
        return;
      }

      const localConflicts = detectLocalMultiMerchantStores(items, businessName);
      if (localConflicts.length > 1) {
        if (active) {
          setHasMultiMerchantConflict(true);
          setConflictingStores(localConflicts);
        }
        return;
      }

      if (items.length > 0) {
        const guestPayload = items.map(i => ({
          productId: i.product._id,
          variantId: i.variant?._id || null,
          quantity: i.quantity,
          addedUnitPrice: i.addedUnitPrice ?? getCartItemUnitPrice(i).price,
        }));
        const mergeRes = await api.syncGuestCart({
          items: guestPayload,
          couponCode,
        });
        if (!active) return;
        if (mergeRes.success && mergeRes.data) {
          applyServerCartPayload(mergeRes.data);
          return;
        }
        if (mergeRes.code === 'LEGACY_MULTI_MERCHANT_CART' && mergeRes.data?.conflictingStores) {
          setHasMultiMerchantConflict(true);
          setConflictingStores(mergeRes.data.conflictingStores);
          return;
        }
        if (mergeRes.code === 'CROSS_MERCHANT_CART_CONFLICT') {
          // Existing DB cart belongs to another store -> load server cart and let customer switch explicitly if desired
          const srv = await api.getCart();
          if (active && srv.success && srv.data) {
            applyServerCartPayload(srv.data);
          }
          return;
        }
      }

      const srv = await api.getCart();
      if (active && srv.success && srv.data) {
        applyServerCartPayload(srv.data);
      }
    }

    syncOnLogin().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isAuthenticated, user?._id]);

  // Multi-tab synchronization: react to localStorage changes and window focus across tabs
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'localhub_cart') {
        try {
          const parsed: CartItem[] = e.newValue ? JSON.parse(e.newValue) : [];
          setItems(parsed);
          if (parsed.length === 0) {
            setBusinessId(null);
            setBusinessName(null);
            setCouponCode(null);
            setDiscount(0);
            setBackendSubtotal(null);
          }
        } catch {
          // ignore parse error
        }
      } else if (e.key === 'localhub_cart_business') {
        setBusinessId(e.newValue || null);
      } else if (e.key === 'localhub_cart_business_name') {
        setBusinessName(e.newValue || null);
      } else if (e.key === 'localhub_cart_coupon') {
        setCouponCode(e.newValue || null);
      }
    };

    const handleWindowFocus = () => {
      if (isAuthenticated) {
        refreshCartFromServer().catch(() => undefined);
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', handleWindowFocus);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [isAuthenticated, refreshCartFromServer]);

  const fallbackSubtotalPaise = items.reduce((sumPaise, item) => {
    const { price } = getCartItemUnitPrice(item);
    return sumPaise + toPaiseClient(price) * item.quantity;
  }, 0);
  const subtotal = backendSubtotal !== null ? backendSubtotal : fromPaiseClient(fallbackSubtotalPaise);

  const cartSignature = items
    .map(i => `${i.product._id}:${i.variant?._id || ''}:${i.quantity}`)
    .join(',');

  const revalidateCartDiscounts = useCallback(async (): Promise<CartValidationResult | null> => {
    if (items.length === 0) {
      setDiscount(0);
      setBackendSubtotal(null);
      setTaxAmount(0);
      setAppliedOfferTitle(null);
      setPriceChanges([]);
      setUnavailableItems([]);
      return null;
    }

    const localConflicts = detectLocalMultiMerchantStores(items, businessName);
    if (localConflicts.length > 1) {
      setHasMultiMerchantConflict(true);
      setConflictingStores(localConflicts);
      return null;
    }

    const activeBiz = businessId || String(items[0]?.product?.business || '').trim() || null;
    if (!activeBiz) return null;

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
        businessId: activeBiz,
        items: payloadItems,
        couponCode,
      });

      if (!res.success || !res.data) {
        if (res.code === 'CROSS_MERCHANT_CART_CONFLICT') {
          setHasMultiMerchantConflict(true);
        }
        return null;
      }

      const validated = res.data as CartValidationResult;
      const byKey = new Map(validated.items.map(v => [v.key, v]));

      setItems(prev => {
        let changed = false;
        const next = prev.map(existing => {
          const k = getCartItemKey(existing.product._id, existing.variant?._id);
          const fresh = byKey.get(k);
          if (!fresh) return existing;

          const existingUnit = getCartItemUnitPrice(existing).price;
          const prevVarStock = existing.variant?.stock;
          const freshVarStock = fresh.variantSnapshot?.stock;
          const prevVarActive = existing.variant?.isActive;
          const freshVarActive = fresh.variantSnapshot?.isActive;
          const stockMetaChanged =
            existing.availabilityStatus !== fresh.availabilityStatus ||
            existing.availableStock !== fresh.availableStock ||
            existing.stockInsufficient !== fresh.stockInsufficient ||
            existing.isPurchasable !== fresh.isPurchasable;

          if (
            existingUnit !== fresh.unitPrice ||
            existing.product.name !== fresh.name ||
            existing.product.stock !== fresh.productSnapshot.stock ||
            existing.product.isAvailable !== fresh.productSnapshot.isAvailable ||
            existing.product.trackInventory !== fresh.productSnapshot.trackInventory ||
            prevVarStock !== freshVarStock ||
            prevVarActive !== freshVarActive ||
            stockMetaChanged
          ) {
            changed = true;
            return {
              ...existing,
              product: fresh.productSnapshot,
              variant: fresh.variantSnapshot,
              addedUnitPrice: existing.addedUnitPrice ?? existingUnit,
              availabilityStatus: fresh.availabilityStatus,
              availabilityMessage: fresh.availabilityMessage,
              availableStock: fresh.availableStock,
              maxAllowedQuantity: fresh.maxAllowedQuantity,
              isPurchasable: fresh.isPurchasable,
              stockInsufficient: fresh.stockInsufficient,
            };
          }
          return existing;
        });
        return changed ? next : prev;
      });

      setHasMultiMerchantConflict(false);
      setConflictingStores([]);
      setHasSuspendedMerchant(validated.businessActive === false);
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
  }, [businessId, businessName, cartSignature, couponCode]);

  useEffect(() => {
    let active = true;
    if (items.length === 0) return;
    const timer = setTimeout(() => {
      if (active) {
        revalidateCartDiscounts().catch(() => undefined);
      }
    }, 80);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cartSignature, couponCode, isCartOpen, revalidateCartDiscounts]);

  const acknowledgePriceChanges = () => {
    setItems(prev =>
      prev.map(item => ({
        ...item,
        addedUnitPrice: getCartItemUnitPrice(item).price,
      }))
    );
    setPriceChanges([]);
  };

  const removeUnavailableItems = async () => {
    bumpCartMutationEpoch();
    const badKeys = new Set(
      unavailableItems
        .filter(u => (u.availableStock ?? 0) <= 0 || u.reason !== 'insufficient_stock')
        .map(u => u.key)
    );
    const stockCapMap = new Map(
      unavailableItems
        .filter(u => u.reason === 'insufficient_stock' && (u.availableStock ?? 0) > 0)
        .map(u => [u.key, Math.min(MAX_CART_ITEM_QUANTITY, u.availableStock!)])
    );

    const next = items
      .filter(item => !badKeys.has(getCartItemKey(item.product._id, item.variant?._id)))
      .map(item => {
        const k = getCartItemKey(item.product._id, item.variant?._id);
        const cap = stockCapMap.get(k);
        return cap !== undefined ? { ...item, quantity: Math.min(item.quantity, cap) } : item;
      });
    setItems(next);
    setUnavailableItems([]);
    setCartError(null);

    if (isAuthenticated) {
      if (next.length === 0) {
        const clr = await api.clearServerCart();
        if (clr.success && clr.data) applyServerCartPayload(clr.data);
      } else {
        const ops: Promise<any>[] = [];
        for (const u of unavailableItems) {
          if (badKeys.has(u.key)) {
            ops.push(api.removeCartItem({ productId: u.productId, variantId: u.variantId }));
          } else {
            const cap = stockCapMap.get(u.key);
            if (cap !== undefined) {
              ops.push(
                api.updateCartItem({
                  productId: u.productId,
                  variantId: u.variantId,
                  quantity: cap,
                })
              );
            }
          }
        }
        await Promise.all(ops);
        await refreshCartFromServer();
      }
    }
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
            ...(!item.variant
              ? {
                  price: q.originalUnitPrice,
                  discountPrice: q.unitPrice < q.originalUnitPrice ? q.unitPrice : null,
                }
              : {}),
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

  const applyServerCartFromReorder = useCallback(
    (serverCart: any) => {
      bumpCartMutationEpoch();
      applyServerCartPayload(serverCart);
    },
    [applyServerCartPayload]
  );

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
    setCartError(null);
    bumpCartMutationEpoch();
    if (
      typeof quantity !== 'number' ||
      !Number.isFinite(quantity) ||
      !Number.isInteger(quantity) ||
      quantity <= 0
    ) {
      return { success: false, message: 'Please enter a valid positive whole quantity.' };
    }
    if (quantity > MAX_CART_ITEM_QUANTITY) {
      return {
        success: false,
        message: `Maximum allowed quantity per item is ${MAX_CART_ITEM_QUANTITY}.`,
      };
    }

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
    } else if (
      product.trackInventory !== false &&
      product.stock !== undefined &&
      product.stock <= 0
    ) {
      return { success: false, message: 'This item is currently out of stock.' };
    }

    if (hasMultiMerchantConflict) {
      setIsCartOpen(true);
      return {
        success: false,
        conflict: true,
        message: 'Your cart has items from multiple stores. Please resolve your cart before adding more items.',
      };
    }

    const normalizedVariant = productHasVariants ? variant || null : null;
    const isTracked = productHasVariants || product.trackInventory !== false;
    const maxStock = isTracked
      ? normalizedVariant
        ? normalizedVariant.stock
        : product.stock
      : undefined;

    const initialUnitPrice = getCartItemUnitPrice({
      product,
      variant: normalizedVariant,
      quantity,
    }).price;

    const currentActiveBizId =
      businessId || (items.length > 0 ? String(items[0]?.product?.business || '').trim() : null);

    // One Merchant per Cart enforcement: NEVER silently clear existing store items!
    if (items.length > 0 && currentActiveBizId && currentActiveBizId !== product.business) {
      if (maxStock !== undefined && quantity > maxStock) {
        return {
          success: false,
          message: `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock.`,
        };
      }
      setPendingStoreConflict({
        product,
        variant: normalizedVariant,
        quantity,
        requestedBusinessId: product.business,
        requestedBusinessName: bName || product.businessName || 'New Store',
        currentBusinessId: currentActiveBizId,
        currentBusinessName: businessName || items[0]?.product?.businessName || 'Another Store',
        currentItemCount: itemCount,
      });
      return {
        success: false,
        conflict: true,
        message:
          'You already have items from another store in your cart. Please confirm whether to clear your current cart.',
      };
    }

    const targetKey = getCartItemKey(product._id, normalizedVariant?._id);
    bumpCartMutationEpoch();
    const existing = items.find(
      item => getCartItemKey(item.product._id, item.variant?._id) === targetKey
    );
    const existingQty = existing?.quantity || 0;
    const desiredQty = existingQty + quantity;
    if (desiredQty > MAX_CART_ITEM_QUANTITY) {
      return {
        success: false,
        message: `Maximum allowed quantity per item is ${MAX_CART_ITEM_QUANTITY}${existingQty > 0 ? ` (you already have ${existingQty} in your cart)` : ''}.`,
      };
    }
    if (maxStock !== undefined && desiredQty > maxStock) {
      return {
        success: false,
        message:
          existingQty > 0
            ? `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock (you already have ${existingQty} in your cart).`
            : `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock.`,
      };
    }

    setBusinessId(product.business);
    const resolvedBizName = bName || product.businessName || businessName || 'Local Store';
    setBusinessName(resolvedBizName);
    setBackendSubtotal(null);
    setSwitchFeedback(null);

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
      return [
        ...prev,
        { product, variant: normalizedVariant, quantity, addedUnitPrice: initialUnitPrice },
      ];
    });

    if (isAuthenticated) {
      void api
        .addCartItem({
          productId: product._id,
          variantId: normalizedVariant?._id || null,
          quantity,
        })
        .then(res => {
          if (res.success && res.data) {
            applyServerCartPayload(res.data);
          } else if (res.code === 'CROSS_MERCHANT_CART_CONFLICT' && res.data?.currentBusiness) {
            void refreshCartFromServer();
            setPendingStoreConflict({
              product,
              variant: normalizedVariant,
              quantity,
              requestedBusinessId: product.business,
              requestedBusinessName: resolvedBizName,
              currentBusinessId: res.data.currentBusiness.businessId,
              currentBusinessName: res.data.currentBusiness.businessName,
              currentItemCount: res.data.currentBusiness.itemCount || 1,
            });
          } else if (res.code === 'LEGACY_MULTI_MERCHANT_CART') {
            void refreshCartFromServer();
          } else if (!res.success) {
            setCartError(res.message || 'Unable to add requested quantity due to stock limits.');
            void refreshCartFromServer();
          }
        });
    }

    if (!isAuthenticated) {
      localStorage.setItem(CART_OWNER_STORAGE_KEY, 'guest');
    }
    setIsCartOpen(true);
    return { success: true };
  };

  const confirmKeepCurrentCart = () => {
    setPendingStoreConflict(null);
  };

  const confirmSwitchStoreAndAdd = async () => {
    if (!pendingStoreConflict) {
      return { success: false, message: 'No pending store switch.' };
    }
    const pending = pendingStoreConflict;
    bumpCartMutationEpoch();
    const unitPrice = getCartItemUnitPrice({
      product: pending.product,
      variant: pending.variant,
      quantity: pending.quantity,
    }).price;

    if (isAuthenticated) {
      const res = await api.addCartItem({
        productId: pending.product._id,
        variantId: pending.variant?._id || null,
        quantity: pending.quantity,
        replaceCart: true,
      });
      if (!res.success) {
        setPendingStoreConflict(null);
        return { success: false, message: res.message || 'Unable to switch store cart.' };
      }
      if (res.data) {
        applyServerCartPayload(res.data);
      }
    } else {
      setItems([
        {
          product: pending.product,
          variant: pending.variant,
          quantity: pending.quantity,
          addedUnitPrice: unitPrice,
        },
      ]);
      setBusinessId(pending.requestedBusinessId);
      setBusinessName(pending.requestedBusinessName);
      setCouponCode(null);
      setDiscount(0);
      setAppliedOfferTitle(null);
      setCouponWarning(null);
      setBackendSubtotal(null);
    }

    setPendingStoreConflict(null);
    setSwitchFeedback(
      `Cart cleared and switched to ${pending.requestedBusinessName}. Added ${pending.product.name}.`
    );
    setIsCartOpen(true);
    return {
      success: true,
      message: `Switched to ${pending.requestedBusinessName} and added ${pending.product.name}.`,
    };
  };

  const resolveMultiMerchantConflict = async (keepBusinessIdOrClear: string) => {
    bumpCartMutationEpoch();
    if (isAuthenticated) {
      const res = await api.resolveCartConflict(
        keepBusinessIdOrClear === 'clear'
          ? { action: 'clear' }
          : { keepBusinessId: keepBusinessIdOrClear }
      );
      if (res.success && res.data) {
        applyServerCartPayload(res.data);
        setSwitchFeedback(
          keepBusinessIdOrClear === 'clear'
            ? 'Cart cleared successfully.'
            : `Updated cart to keep items from ${res.data.businessName || 'the selected store'}.`
        );
        return;
      }
    }

    if (keepBusinessIdOrClear === 'clear') {
      clearCart();
      return;
    }

    const kept = items.filter(
      it => String(it.product?.business || '').trim() === keepBusinessIdOrClear
    );
    if (kept.length === 0) {
      clearCart();
      return;
    }
    const keptName = kept[0]?.product?.businessName || 'Selected Store';
    setItems(kept);
    setBusinessId(keepBusinessIdOrClear);
    setBusinessName(keptName);
    setCouponCode(null);
    setDiscount(0);
    setAppliedOfferTitle(null);
    setHasMultiMerchantConflict(false);
    setConflictingStores([]);
    setBackendSubtotal(null);
    setSwitchFeedback(`Kept items from ${keptName} only.`);
  };

  const updateQuantity = async (
    itemKey: string,
    quantity: number
  ): Promise<{ success: boolean; message?: string }> => {
    setCartError(null);
    bumpCartMutationEpoch();
    if (
      typeof quantity !== 'number' ||
      !Number.isFinite(quantity) ||
      !Number.isInteger(quantity) ||
      quantity < 0
    ) {
      const msg = 'Quantity must be a whole non-negative integer.';
      setCartError(msg);
      return { success: false, message: msg };
    }

    if (quantity === 0) {
      removeFromCart(itemKey);
      return { success: true };
    }

    if (quantity > MAX_CART_ITEM_QUANTITY) {
      const msg = `Maximum allowed quantity per item is ${MAX_CART_ITEM_QUANTITY}.`;
      setCartError(msg);
      return { success: false, message: msg };
    }

    const targetItem = items.find(
      item => getCartItemKey(item.product._id, item.variant?._id) === itemKey
    );
    if (!targetItem) {
      return { success: false, message: 'Cart item not found.' };
    }

    const isTracked = Boolean(targetItem.variant) || targetItem.product.trackInventory !== false;
    const maxStock = isTracked
      ? Math.max(
          0,
          Number(targetItem.variant ? targetItem.variant.stock : targetItem.product.stock ?? 0)
        )
      : undefined;

    if (targetItem.product.isAvailable === false || targetItem.variant?.isActive === false) {
      const msg = `"${targetItem.product.name}" is currently unavailable. Please remove it from your cart.`;
      setCartError(msg);
      return { success: false, message: msg };
    }

    if (maxStock !== undefined && quantity > maxStock) {
      const msg =
        maxStock <= 0
          ? `"${targetItem.product.name}" is currently out of stock.`
          : `Only ${maxStock} unit${maxStock === 1 ? '' : 's'} available in stock for "${targetItem.product.name}".`;
      setCartError(msg);
      return { success: false, message: msg };
    }

    if (isAuthenticated) {
      setUpdatingItemKeys(prev => ({ ...prev, [itemKey]: true }));
      try {
        const res = await api.updateCartItem({
          productId: targetItem.product._id,
          variantId: targetItem.variant?._id || null,
          quantity,
        });
        if (res.success && res.data) {
          applyServerCartPayload(res.data);
          return { success: true };
        }
        if (
          res.code === 'LEGACY_MULTI_MERCHANT_CART' ||
          res.code === 'CROSS_MERCHANT_CART_CONFLICT'
        ) {
          await refreshCartFromServer();
        } else {
          // Stock decreased or unavailable on server: refresh authoritative server state without wiping valid items
          await refreshCartFromServer();
        }
        const errMsg = res.message || 'Unable to update item quantity.';
        setCartError(errMsg);
        return { success: false, message: errMsg };
      } finally {
        setUpdatingItemKeys(prev => {
          const next = { ...prev };
          delete next[itemKey];
          return next;
        });
      }
    }

    setBackendSubtotal(null);
    setItems(prev =>
      prev.map(item =>
        getCartItemKey(item.product._id, item.variant?._id) === itemKey
          ? { ...item, quantity }
          : item
      )
    );
    return { success: true };
  };

  const removeFromCart = (itemKey: string) => {
    bumpCartMutationEpoch();
    const targetItem = items.find(
      item => getCartItemKey(item.product._id, item.variant?._id) === itemKey
    );
    setBackendSubtotal(null);
    setItems(prev =>
      prev.filter(item => getCartItemKey(item.product._id, item.variant?._id) !== itemKey)
    );

    if (isAuthenticated && targetItem) {
      void api
        .removeCartItem({
          productId: targetItem.product._id,
          variantId: targetItem.variant?._id || null,
        })
        .then(res => {
          if (res.success && res.data) {
            applyServerCartPayload(res.data);
          }
        });
    }
  };

  const clearCart = () => {
    bumpCartMutationEpoch();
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
    setHasMultiMerchantConflict(false);
    setConflictingStores([]);
    setPendingStoreConflict(null);
    localStorage.removeItem('localhub_cart');
    localStorage.removeItem('localhub_cart_business');
    localStorage.removeItem('localhub_cart_business_name');
    localStorage.removeItem('localhub_cart_coupon');
    localStorage.removeItem('localhub_cart_discount');
    localStorage.removeItem('localhub_cart_offer_title');
    localStorage.removeItem(CART_OWNER_STORAGE_KEY);

    if (isAuthenticated) {
      void api.clearServerCart();
    }
  };

  const completeOrderCartClearance = (params: {
    orderedItems: Array<{ productId: string; variantId?: string | null; quantity: number }>;
    orderBusinessId: string;
    submitEpoch: number;
    updatedServerCart?: any;
    idempotentReplay?: boolean;
  }) => {
    const mutatedSinceSubmit = cartMutationEpochRef.current !== params.submitEpoch;

    // Never allow a replayed or slow checkout response to wipe newly added items or switched-store carts.
    if (params.idempotentReplay && mutatedSinceSubmit) {
      return;
    }

    if (!mutatedSinceSubmit && params.updatedServerCart && typeof params.updatedServerCart === 'object') {
      applyServerCartPayload(params.updatedServerCart);
      return;
    }

    const activeBiz = String(businessId || '').trim();
    const targetBiz = String(params.orderBusinessId || '').trim();
    if (activeBiz && targetBiz && activeBiz !== targetBiz) {
      return;
    }

    const subtractMap = new Map<string, number>();
    for (const oi of params.orderedItems) {
      const k = getCartItemKey(oi.productId, oi.variantId);
      subtractMap.set(k, (subtractMap.get(k) || 0) + Math.max(0, Number(oi.quantity || 0)));
    }

    setItems(prev => {
      const next: CartItem[] = [];
      for (const item of prev) {
        const itemBiz = String(item.product?.business || '').trim();
        if (targetBiz && itemBiz && itemBiz !== targetBiz) {
          next.push(item);
          continue;
        }
        const k = getCartItemKey(item.product._id, item.variant?._id);
        const sub = subtractMap.get(k) || 0;
        if (sub > 0) {
          const consumed = Math.min(item.quantity, sub);
          const remainingQty = item.quantity - consumed;
          subtractMap.set(k, sub - consumed);
          if (remainingQty > 0) {
            next.push({ ...item, quantity: remainingQty });
          }
        } else {
          next.push(item);
        }
      }
      return next;
    });

    if (!mutatedSinceSubmit) {
      setCouponCode(null);
      setDiscount(0);
      setAppliedOfferTitle(null);
      setCouponWarning(null);
      localStorage.removeItem('localhub_cart_coupon');
      localStorage.removeItem('localhub_cart_discount');
      localStorage.removeItem('localhub_cart_offer_title');
    }

    setPriceChanges([]);
    setUnavailableItems([]);
  };

  const applyCoupon = async (code: string) => {
    bumpCartMutationEpoch();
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

      if (isAuthenticated) {
        void api.setCartCoupon(nextCode);
      }
      return { success: true, message: res.message, discount: nextDiscount };
    } else {
      return { success: false, message: res.message || 'Invalid coupon code.' };
    }
  };

  const removeCoupon = () => {
    bumpCartMutationEpoch();
    setCouponCode(null);
    setDiscount(0);
    setAppliedOfferTitle(null);
    setCouponWarning(null);
    localStorage.removeItem('localhub_cart_coupon');
    localStorage.removeItem('localhub_cart_discount');
    localStorage.removeItem('localhub_cart_offer_title');
    localStorage.removeItem(CART_OWNER_STORAGE_KEY);
    if (isAuthenticated) {
      void api.setCartCoupon(null);
    }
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
        hasMultiMerchantConflict,
        conflictingStores,
        hasSuspendedMerchant,
        pendingStoreConflict,
        switchFeedback,
        clearSwitchFeedback,
        confirmKeepCurrentCart,
        confirmSwitchStoreAndAdd,
        resolveMultiMerchantConflict,
        acknowledgePriceChanges,
        removeUnavailableItems,
        syncCartFromBackendQuote,
        applyServerCartFromReorder,
        revalidateCartDiscounts,
        refreshCartFromServer,
        total,
        isCartOpen,
        setIsCartOpen,
        updatingItemKeys,
        cartError,
        clearCartError,
        addToCart,
        updateQuantity,
        removeFromCart,
        clearCart,
        getCartMutationEpoch,
        completeOrderCartClearance,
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
