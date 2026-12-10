import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useCart } from '../context/CartContext.js';
import { useAuth } from '../context/AuthContext.js';
import { api } from '../services/api.js';
import {
  AddressType,
  Business,
  CheckoutQuoteResult,
  DeliveryEvaluation,
  Offer,
  OnlinePaymentSession,
  Order,
  PaymentGatewayConfigStatus,
  ThirdPartyQuotePreview,
  UserAddress,
} from '../types/index.js';
import { OnlinePaymentModal } from '../components/payments/OnlinePaymentModal.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { AddressFormCard } from '../components/common/AddressFormCard.js';
import { formatAddressLines } from '../utils/addressValidation.js';
import {
  ShoppingBag,
  Truck,
  Store,
  MapPin,
  Phone,
  Banknote,
  ShieldCheck,
  ArrowRight,
  AlertCircle,
  Tag,
  Clock,
  CheckCircle2,
  Plus,
  Pencil,
  Trash2,
  Star,
  Home,
  Briefcase,
  MapPinned,
  AlertTriangle,
  CreditCard,
  X,
  Award,
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';
import {
  formatPickupLocationAddress,
  formatWeeklyOpeningHours,
  getTodayOpeningHoursLabel,
  getVerifiedDeliveryInstructions,
  getVerifiedPickupInstructions,
} from '../utils/pickupDisplay.js';

export const CheckoutPage: React.FC = () => {
  const {
    items,
    businessId,
    businessName,
    subtotal,
    discount,
    couponCode,
    appliedOfferTitle,
    couponWarning,
    clearCouponWarning,
    priceChanges: cartPriceChanges,
    unavailableItems: cartUnavailableItems,
    hasMultiMerchantConflict,
    conflictingStores,
    resolveMultiMerchantConflict,
    refreshCartFromServer,
    removeUnavailableItems,
    syncCartFromBackendQuote,
    applyCoupon,
    removeCoupon,
    revalidateCartDiscounts,
    getCartMutationEpoch,
    completeOrderCartClearance,
  } = useCart();
  const { user, updateUser } = useAuth();
  const navigate = useNavigate();
  const submittingOrderRef = useRef(false);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const [savedAddresses, setSavedAddresses] = useState<UserAddress[]>(() =>
    Array.isArray(user?.addresses) ? user!.addresses : []
  );
  const [addressesLoading, setAddressesLoading] = useState<boolean>(Boolean(user?._id));
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(() => {
    const list = Array.isArray(user?.addresses) ? user!.addresses : [];
    const def = list.find(a => a.isDefault) || list[0] || null;
    return def?._id || null;
  });
  const [addressFormMode, setAddressFormMode] = useState<
    null | { mode: 'add' } | { mode: 'edit'; address: UserAddress }
  >(null);
  const [addressNotice, setAddressNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [addressToDelete, setAddressToDelete] = useState<UserAddress | null>(null);
  const [deletingAddress, setDeletingAddress] = useState(false);

  const selectedAddress =
    savedAddresses.find(a => a._id && a._id === selectedAddressId) || null;

  const [deliveryType, setDeliveryType] = useState<'delivery' | 'pickup'>('pickup');
  const [deliveryFulfillmentMode, setDeliveryFulfillmentMode] = useState<'merchant' | 'third_party'>('merchant');
  const [thirdPartyQuote, setThirdPartyQuote] = useState<ThirdPartyQuotePreview | null>(null);
  const [thirdPartyLoading, setThirdPartyLoading] = useState(false);
  const [thirdPartyError, setThirdPartyError] = useState<string | null>(null);
  const [thirdPartyRetryTick, setThirdPartyRetryTick] = useState(0);
  const [customerName, setCustomerName] = useState(
    () => selectedAddress?.fullName || user?.name || ''
  );
  const [phone, setPhone] = useState(() => selectedAddress?.phone || user?.phone || '');
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'pay_at_store' | 'online'>('pay_at_store');
  const [paymentGatewayConfig, setPaymentGatewayConfig] = useState<PaymentGatewayConfigStatus | null>(null);
  const [pendingOnlinePayment, setPendingOnlinePayment] = useState<{
    order: Order;
    session: OnlinePaymentSession | null;
    error?: string | null;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [businessLoading, setBusinessLoading] = useState(false);
  const [storeOffers, setStoreOffers] = useState<Offer[]>([]);
  const [deliveryEval, setDeliveryEval] = useState<DeliveryEvaluation | null>(null);
  const [checkingDelivery, setCheckingDelivery] = useState(false);
  const [checkoutCouponInput, setCheckoutCouponInput] = useState('');
  const [couponFeedback, setCouponFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);
  const [staleTotalNotice, setStaleTotalNotice] = useState<string | null>(null);
  const [backendQuote, setBackendQuote] = useState<CheckoutQuoteResult | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [confirmedQuoteSnapshot, setConfirmedQuoteSnapshot] = useState<{
    contextKey: string;
    subtotal: number;
    discount: number;
    deliveryFee: number;
    taxAmount: number;
    totalAmount: number;
  } | null>(null);
  const [priceConfirmationRequired, setPriceConfirmationRequired] = useState(false);
  const [priceChangeDiffs, setPriceChangeDiffs] = useState<
    Array<{ field: string; confirmed: number; current: number }>
  >([]);
  const [loyaltyEstimate, setLoyaltyEstimate] = useState<{
    availablePoints: number;
    estimatedPoints: number;
    tierName: string;
    minRedemptionPoints: number;
  } | null>(null);

  useEffect(() => {
    let mounted = true;
    if (user?.role === 'customer') {
      const orderAmt = Math.max(0, (backendQuote?.subtotal ?? subtotal) - (backendQuote?.discount ?? discount));
      Promise.all([
        api.getLoyaltySummary(),
        api.estimateOrderLoyaltyPoints(orderAmt),
      ]).then(([sumRes, estRes]) => {
        if (!mounted) return;
        if (sumRes.success && sumRes.data && estRes.success && estRes.data) {
          setLoyaltyEstimate({
            availablePoints: Number(sumRes.data.account?.availablePoints || 0),
            estimatedPoints: Number(estRes.data.estimatedPoints || 0),
            tierName: estRes.data.tierName || 'Bronze',
            minRedemptionPoints: Number(sumRes.data.programConfig?.minRedemptionPoints || 50),
          });
        }
      });
    }
    return () => {
      mounted = false;
    };
  }, [user?.role, backendQuote?.subtotal, backendQuote?.discount, subtotal, discount]);

  useEffect(() => {
    let active = true;
    async function loadBusiness() {
      if (!businessId) {
        setBusiness(null);
        setStoreOffers([]);
        return;
      }
      setBusinessLoading(true);
      const [res, offRes, availRes] = await Promise.all([
        api.getBusinessById(businessId),
        api.getOffersByBusiness(businessId),
        api.getAvailableCouponsAndCampaigns({ businessId }),
      ]);
      if (!active) return;
      setBusinessLoading(false);
      const mergedMap = new Map<string, Offer>();
      if (offRes.success && Array.isArray(offRes.data)) {
        for (const o of offRes.data) mergedMap.set(String(o._id), o);
      }
      if (availRes.success && Array.isArray(availRes.data?.coupons)) {
        for (const o of availRes.data.coupons) {
          if (!mergedMap.has(String(o._id))) mergedMap.set(String(o._id), o);
        }
      }
      setStoreOffers(Array.from(mergedMap.values()));
      if (res.success && res.data) {
        const fetched = res.data as Business;
        setBusiness(fetched);
        const supportsPickup = fetched.pickupAvailable !== false;
        const supportsDelivery = fetched.deliveryAvailable !== false;
        if (!supportsPickup && supportsDelivery) {
          setDeliveryType('delivery');
          setPaymentMethod(prev => (prev === 'online' ? 'online' : 'cod'));
        } else if (supportsPickup && !supportsDelivery) {
          setDeliveryType('pickup');
          setPaymentMethod(prev => (prev === 'online' ? 'online' : 'pay_at_store'));
        }
        setDeliveryFulfillmentMode('merchant');
        setThirdPartyQuote(null);
      }
    }
    loadBusiness();
    api.getPaymentConfigStatus().then(cfgRes => {
      if (active && cfgRes.success && cfgRes.data) {
        setPaymentGatewayConfig(cfgRes.data as PaymentGatewayConfigStatus);
      }
    });
    return () => {
      active = false;
    };
  }, [businessId]);

  // Fetch authoritative saved addresses from server on mount/login so Checkout & Profile stay synced
  useEffect(() => {
    if (!user?._id) {
      setSavedAddresses([]);
      setSelectedAddressId(null);
      setAddressesLoading(false);
      return;
    }
    let active = true;
    async function loadSavedAddresses() {
      setAddressesLoading(true);
      const res = await api.getAddresses();
      if (!active) return;
      setAddressesLoading(false);
      if (res.success && Array.isArray(res.data)) {
        const fetched = res.data as UserAddress[];
        setSavedAddresses(fetched);
        updateUser({ ...user!, addresses: fetched });
        setSelectedAddressId(prevId => {
          if (prevId && fetched.some(a => a._id === prevId)) return prevId;
          const def = fetched.find(a => a.isDefault) || fetched[0] || null;
          if (def) {
            setCustomerName(def.fullName || user?.name || '');
            setPhone(def.phone || user?.phone || '');
          }
          return def?._id || null;
        });
      }
    }
    void loadSavedAddresses();
    return () => {
      active = false;
    };
  }, [user?._id]);

  // Keep selected address valid if savedAddresses mutates; preselect default when none selected
  useEffect(() => {
    if (savedAddresses.length === 0) {
      if (selectedAddressId !== null) setSelectedAddressId(null);
      return;
    }
    if (!selectedAddressId || !savedAddresses.some(a => a._id === selectedAddressId)) {
      const def = savedAddresses.find(a => a.isDefault) || savedAddresses[0];
      if (def?._id) {
        setSelectedAddressId(def._id);
        setCustomerName(def.fullName || user?.name || '');
        setPhone(def.phone || user?.phone || '');
      }
    }
  }, [savedAddresses, selectedAddressId]);

  const isPickupSupported = Boolean(business && business.pickupAvailable !== false);
  const isDeliverySupported = Boolean(business && business.deliveryAvailable !== false);
  const hasAnyFulfillment = isPickupSupported || isDeliverySupported;
  const isBusinessActive = business ? business.status === 'active' : true;
  const pickupAddressText = formatPickupLocationAddress(business);
  const todayPickupHours = getTodayOpeningHoursLabel(business?.openingHours);
  const weeklyPickupHours = formatWeeklyOpeningHours(business?.openingHours);
  const pickupInstructionsText = getVerifiedPickupInstructions(business);
  const deliveryInstructionsText = getVerifiedDeliveryInstructions(business);

  const cartItemsSignature = items
    .map(i => `${i.product._id}:${i.variant?._id || ''}:${i.quantity}`)
    .join(',');
  const selectedAddressSignature = selectedAddress
    ? `${selectedAddress._id || ''}|${selectedAddress.postalCode || ''}|${selectedAddress.area || ''}|${selectedAddress.city || ''}|${selectedAddress.street || ''}|${selectedAddress.latitude ?? ''}|${selectedAddress.longitude ?? ''}`
    : '';
  const quoteContextKey = `${businessId || ''}|${cartItemsSignature}|${deliveryType}|${deliveryFulfillmentMode}|${selectedAddressSignature}|${couponCode || ''}`;

  // Fetch third-party delivery serviceability & quote only when enabled by merchant and delivery address chosen
  useEffect(() => {
    if (
      !businessId ||
      businessLoading ||
      deliveryType !== 'delivery' ||
      !business?.deliveryConfig?.thirdPartyDeliveryEnabled ||
      !selectedAddress?._id
    ) {
      setThirdPartyQuote(null);
      setThirdPartyLoading(false);
      setThirdPartyError(null);
      if (deliveryFulfillmentMode !== 'merchant') {
        setDeliveryFulfillmentMode('merchant');
      }
      return;
    }

    let active = true;
    setThirdPartyLoading(true);
    setThirdPartyError(null);
    const itemsCount = items.reduce((sum, i) => sum + Math.max(1, i.quantity || 1), 0);
    const timer = setTimeout(async () => {
      try {
        const tpRes = await api.getThirdPartyDeliveryQuote({
          businessId,
          addressId: selectedAddress._id,
          subtotal,
          itemsCount,
        });
        if (!active) return;
        setThirdPartyLoading(false);
        if (tpRes.success && tpRes.data) {
          const parsed = tpRes.data as ThirdPartyQuotePreview;
          setThirdPartyQuote(parsed);
          setThirdPartyError(null);
          if (!parsed.available || !parsed.serviceable) {
            setDeliveryFulfillmentMode('merchant');
          }
        } else {
          setThirdPartyQuote(null);
          setThirdPartyError(tpRes.message || 'Unable to verify third-party delivery partner.');
          setDeliveryFulfillmentMode('merchant');
        }
      } catch {
        if (!active) return;
        setThirdPartyLoading(false);
        setThirdPartyQuote(null);
        setThirdPartyError('Network error while checking delivery partner availability.');
        setDeliveryFulfillmentMode('merchant');
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    businessId,
    businessLoading,
    business?.deliveryConfig?.thirdPartyDeliveryEnabled,
    deliveryType,
    selectedAddress?._id,
    selectedAddressSignature,
    subtotal,
    items.length,
    thirdPartyRetryTick,
  ]);

  // Live backend delivery coverage & authoritative checkout quote whenever cart, selected address, or fulfillment mode changes
  useEffect(() => {
    if (!businessId || businessLoading || items.length === 0) return;

    if (deliveryType === 'delivery' && !selectedAddress?._id) {
      setDeliveryEval(null);
      setBackendQuote(null);
      setCheckingDelivery(false);
      setQuoteLoading(false);
      return;
    }

    let active = true;
    const timer = setTimeout(async () => {
      setCheckingDelivery(true);
      setQuoteError(null);
      const quoteItems = items.map(item => ({
        productId: item.product._id,
        variantId: item.variant?._id || null,
        quantity: item.quantity,
        expectedUnitPrice: item.addedUnitPrice,
      }));
      const addressPayload =
        deliveryType === 'delivery' && selectedAddress
          ? {
              houseNumber: selectedAddress.houseNumber || '',
              street: selectedAddress.street || '',
              area: selectedAddress.area || '',
              landmark: selectedAddress.landmark || '',
              city: selectedAddress.city || '',
              state: selectedAddress.state || '',
              postalCode: selectedAddress.postalCode || '',
              country: selectedAddress.country || 'India',
              latitude: selectedAddress.latitude ?? null,
              longitude: selectedAddress.longitude ?? null,
            }
          : undefined;

      const res = await api.checkDeliveryAvailability({
        businessId,
        deliveryType,
        addressId: deliveryType === 'delivery' && selectedAddress?._id ? selectedAddress._id : undefined,
        address: addressPayload,
        items: quoteItems,
        couponCode: couponCode || null,
      });
      if (!active) return;
      setCheckingDelivery(false);
      if (res.success && res.data) {
        const evalData = res.data as DeliveryEvaluation;
        setDeliveryEval(evalData);

        const isThirdPartyReady = Boolean(
          deliveryType === 'delivery' &&
            deliveryFulfillmentMode === 'third_party' &&
            thirdPartyQuote?.available &&
            thirdPartyQuote?.serviceable
        );

        if (user && (deliveryType === 'pickup' || evalData.deliverable || isThirdPartyReady)) {
          setQuoteLoading(true);
          const qRes = await api.getCheckoutQuote({
            businessId,
            items: quoteItems,
            deliveryType,
            deliveryFulfillmentMode: deliveryType === 'delivery' ? deliveryFulfillmentMode : 'merchant',
            deliveryAddressId: deliveryType === 'delivery' ? selectedAddress?._id || null : null,
            deliveryAddress: null,
            couponCode: couponCode || null,
          });
          if (!active) return;
          setQuoteLoading(false);
          if (qRes.success && qRes.data) {
            const quote = qRes.data as CheckoutQuoteResult;
            setBackendQuote(quote);

            if (quote.hasPriceChanges) {
              setPriceConfirmationRequired(true);
              setStaleTotalNotice(
                `Product pricing has changed since items were added to your bag. Updated total is ${formatCurrency(quote.totalAmount)}. Confirm the updated prices below before placing your order.`
              );
            } else {
              setConfirmedQuoteSnapshot(prev => {
                if (!prev || prev.contextKey !== quoteContextKey) {
                  setPriceConfirmationRequired(false);
                  return {
                    contextKey: quoteContextKey,
                    subtotal: quote.subtotal,
                    discount: quote.discount,
                    deliveryFee: quote.deliveryFee,
                    taxAmount: quote.taxAmount,
                    totalAmount: quote.totalAmount,
                  };
                }
                const prevPaise = Math.round(prev.totalAmount * 100);
                const currPaise = Math.round(quote.totalAmount * 100);
                if (prevPaise !== currPaise) {
                  setPriceConfirmationRequired(true);
                  setStaleTotalNotice(
                    `Order total updated from ${formatCurrency(prev.totalAmount)} to ${formatCurrency(quote.totalAmount)}. Please confirm the updated total to proceed.`
                  );
                }
                return prev;
              });
            }
          } else if (qRes.message) {
            setBackendQuote(null);
            setQuoteError(qRes.message);
          } else {
            setBackendQuote(null);
          }
        } else {
          setBackendQuote(null);
        }
      } else {
        setDeliveryEval(null);
        setBackendQuote(null);
        if (res.message) {
          setQuoteError(res.message);
        }
      }
    }, 220);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    businessId,
    businessLoading,
    user?._id,
    cartItemsSignature,
    deliveryType,
    deliveryFulfillmentMode,
    thirdPartyQuote?.available,
    thirdPartyQuote?.serviceable,
    thirdPartyQuote?.quoteId,
    selectedAddress?._id,
    selectedAddressSignature,
    couponCode,
    quoteContextKey,
  ]);

  const effectiveSubtotal = backendQuote ? backendQuote.subtotal : null;
  const effectiveDiscount = backendQuote ? backendQuote.discount : null;
  const activeDeliveryFee = backendQuote ? backendQuote.deliveryFee : null;
  const effectiveTaxAmount = backendQuote ? backendQuote.taxAmount : null;
  const effectiveTaxConfigured = backendQuote ? backendQuote.taxConfigured : false;
  const computedPayableTotal = backendQuote ? backendQuote.totalAmount : null;
  const minimumOrderStatus = backendQuote?.minimumOrder || deliveryEval?.minimumOrder || null;
  const requiredMinimumAmount =
    minimumOrderStatus?.requiredMinimumAmount ??
    deliveryEval?.effectiveMinOrder ??
    Number(business?.minOrderAmount ?? 0);
  const meetsMinimumOrder =
    minimumOrderStatus !== null
      ? minimumOrderStatus.meetsMinOrder
      : deliveryEval
        ? deliveryEval.meetsMinOrder
        : true;
  const eligibleMerchandiseSubtotal =
    minimumOrderStatus?.eligibleMerchandiseSubtotal ??
    (effectiveSubtotal !== null ? Math.max(0, effectiveSubtotal - (effectiveDiscount || 0)) : null);
  const minimumOrderShortfall =
    minimumOrderStatus?.shortfallAmount ?? deliveryEval?.shortfallForMinOrder ?? 0;

  const isThirdPartyDeliverable = Boolean(
    deliveryType === 'delivery' &&
      deliveryFulfillmentMode === 'third_party' &&
      thirdPartyQuote?.available &&
      thirdPartyQuote?.serviceable
  );
  const quotedPayOpts = backendQuote?.paymentOptions;
  const fallbackOnlineEligible = Boolean(paymentGatewayConfig?.configured);
  const effectiveQuoteTotal = computedPayableTotal ?? subtotal;
  const rawMaxCod = Number(business?.paymentSettings?.maxCodOrderAmount);
  const hasMaxCod = Number.isFinite(rawMaxCod) && rawMaxCod > 0;
  const isOnlineEligible = quotedPayOpts ? quotedPayOpts.online.eligible : fallbackOnlineEligible;
  const isCodEligible = quotedPayOpts
    ? quotedPayOpts.cod.eligible
    : Boolean(
        deliveryType === 'delivery' &&
          isDeliverySupported &&
          business?.paymentSettings?.codEnabled !== false &&
          (deliveryFulfillmentMode !== 'third_party' ||
            business?.paymentSettings?.allowCodWithThirdParty !== false) &&
          (!hasMaxCod || effectiveQuoteTotal <= rawMaxCod)
      );
  const isPayAtStoreEligible = quotedPayOpts
    ? quotedPayOpts.pay_at_store.eligible
    : Boolean(
        deliveryType === 'pickup' &&
          isPickupSupported &&
          business?.paymentSettings?.payAtStoreEnabled !== false
      );
  const hasAnyPaymentOption =
    isOnlineEligible ||
    (deliveryType === 'delivery' ? isCodEligible : isPayAtStoreEligible);
  const isSelectedPaymentEligible =
    (paymentMethod === 'online' && isOnlineEligible) ||
    (paymentMethod === 'cod' && isCodEligible) ||
    (paymentMethod === 'pay_at_store' && isPayAtStoreEligible);
  const blockedByPaymentAvailability = !hasAnyPaymentOption || !isSelectedPaymentEligible;

  useEffect(() => {
    if (businessLoading) return;
    if (paymentMethod === 'cod' && !isCodEligible) {
      if (deliveryType === 'pickup' && isPayAtStoreEligible) {
        setPaymentMethod('pay_at_store');
      } else if (isOnlineEligible) {
        setPaymentMethod('online');
      }
    } else if (paymentMethod === 'pay_at_store' && !isPayAtStoreEligible) {
      if (deliveryType === 'delivery' && isCodEligible) {
        setPaymentMethod('cod');
      } else if (isOnlineEligible) {
        setPaymentMethod('online');
      }
    } else if (paymentMethod === 'online' && !isOnlineEligible) {
      if (deliveryType === 'delivery' && isCodEligible) {
        setPaymentMethod('cod');
      } else if (deliveryType === 'pickup' && isPayAtStoreEligible) {
        setPaymentMethod('pay_at_store');
      }
    }
  }, [
    businessLoading,
    deliveryType,
    isCodEligible,
    isPayAtStoreEligible,
    isOnlineEligible,
    paymentMethod,
  ]);
  const blockedByDeliveryAvailability =
    deliveryType === 'delivery' &&
    (deliveryFulfillmentMode === 'third_party'
      ? Boolean(thirdPartyQuote && (!thirdPartyQuote.available || !thirdPartyQuote.serviceable)) ||
        (!thirdPartyLoading && !thirdPartyQuote)
      : Boolean(deliveryEval) && !deliveryEval!.deliverable);
  const blockedByMinimumOrder = requiredMinimumAmount > 0 && !meetsMinimumOrder;
  const blockedByPickupMinOrder =
    deliveryType === 'pickup' && blockedByMinimumOrder;
  const hasCartIssues = cartUnavailableItems.length > 0;
  const needsExplicitPriceConfirm = priceConfirmationRequired || cartPriceChanges.length > 0;

  const selectAddressCard = (addr: UserAddress) => {
    if (!addr._id) return;
    setSelectedAddressId(addr._id);
    setCustomerName(addr.fullName || user?.name || '');
    setPhone(addr.phone || user?.phone || '');
    setError(null);
  };

  const handleSetDefaultAddressCard = async (addressId: string) => {
    setAddressNotice(null);
    const res = await api.setDefaultAddress(addressId);
    if (res.success && Array.isArray((res as any).addresses)) {
      const updatedList = (res as any).addresses as UserAddress[];
      setSavedAddresses(updatedList);
      if (user) {
        updateUser({ ...user, addresses: updatedList });
      }
      setAddressNotice({ text: 'Default delivery address updated.', error: false });
    } else {
      setAddressNotice({ text: res.message || 'Unable to set default address.', error: true });
    }
  };

  const confirmDeleteAddressCard = async () => {
    if (!user || !addressToDelete?._id) return;
    const deletingId = addressToDelete._id;
    setDeletingAddress(true);
    setAddressNotice(null);
    const res = await api.deleteAddress(deletingId);
    setDeletingAddress(false);

    if (res.success) {
      const updatedList = Array.isArray((res as any).addresses)
        ? ((res as any).addresses as UserAddress[])
        : savedAddresses.filter(a => a._id !== deletingId);
      setSavedAddresses(updatedList);
      updateUser({ ...user, addresses: updatedList });
      if (selectedAddressId === deletingId) {
        const nextDefault = updatedList.find(a => a.isDefault) || updatedList[0] || null;
        setSelectedAddressId(nextDefault?._id || null);
        if (nextDefault) {
          setCustomerName(nextDefault.fullName || user.name || '');
          setPhone(nextDefault.phone || user.phone || '');
        }
      }
      setAddressToDelete(null);
      setAddressNotice({ text: 'Delivery address removed.', error: false });
    } else {
      setAddressNotice({ text: res.message || 'Unable to remove address.', error: true });
      setAddressToDelete(null);
    }
  };

  const renderAddressTypeIcon = (type: AddressType) => {
    if (type === 'Work') return <Briefcase className="w-3.5 h-3.5 text-sky-500" />;
    if (type === 'Other') return <MapPinned className="w-3.5 h-3.5 text-purple-500" />;
    return <Home className="w-3.5 h-3.5 text-amber-500" />;
  };

  const handleConfirmUpdatedPrices = () => {
    if (!backendQuote) return;
    syncCartFromBackendQuote(backendQuote);
    setConfirmedQuoteSnapshot({
      contextKey: quoteContextKey,
      subtotal: backendQuote.subtotal,
      discount: backendQuote.discount,
      deliveryFee: backendQuote.deliveryFee,
      taxAmount: backendQuote.taxAmount,
      totalAmount: backendQuote.totalAmount,
    });
    setPriceConfirmationRequired(false);
    setPriceChangeDiffs([]);
    setStaleTotalNotice(null);
    setError(null);
  };

  if (hasMultiMerchantConflict) {
    return (
      <div className="max-w-2xl mx-auto py-16 px-4 space-y-6">
        <div className="p-6 rounded-3xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 space-y-4">
          <h2 className="text-xl font-black text-amber-900 dark:text-amber-200">
            One Merchant per Checkout Conflict
          </h2>
          <p className="text-xs text-amber-800 dark:text-amber-300">
            Your bag currently contains items from multiple merchants. Choose one store to keep before checking out, or return to the Cart page.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {conflictingStores.map(st => (
              <button
                key={st.businessId}
                type="button"
                disabled={!st.isActive}
                onClick={() => void resolveMultiMerchantConflict(st.businessId)}
                className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-amber-200 dark:border-amber-700 text-left space-y-1 disabled:opacity-50"
              >
                <span className="font-bold text-sm block text-neutral-900 dark:text-white">{st.businessName}</span>
                <span className="text-xs text-neutral-500 block">{st.itemCount} item(s)</span>
                <span className="text-xs font-bold text-amber-600 block pt-1">Keep {st.businessName} Only →</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to="/cart"
              className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold"
            >
              Review Cart Page
            </Link>
            <button
              type="button"
              onClick={() => void resolveMultiMerchantConflict('clear')}
              className="px-4 py-2 rounded-xl border border-amber-400 text-xs font-bold text-amber-900 dark:text-amber-200"
            >
              Clear Cart
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (items.length === 0 && !pendingOnlinePayment) {
    return (
      <div className="max-w-xl mx-auto py-20 px-4 text-center space-y-4">
        <div className="w-16 h-16 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
          <ShoppingBag className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
          Your shopping bag is empty
        </h2>
        <p className="text-xs text-neutral-500">
          Explore local businesses to add products to your bag before checking out.
        </p>
        <Link
          to="/businesses"
          className="inline-block px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-xs transition-colors"
        >
          Explore Local Businesses
        </Link>
      </div>
    );
  }

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingOrderRef.current || loading) {
      return;
    }
    if (!user) {
      setError('Please sign in to place an order.');
      navigate('/login?redirect=/checkout');
      return;
    }

    if (!businessId) {
      setError('Invalid business session. Please try adding items again.');
      return;
    }

    if (!isBusinessActive) {
      setError('This business is currently inactive and cannot accept orders.');
      return;
    }

    if (!hasAnyFulfillment) {
      setError('This business currently has no fulfillment methods available.');
      return;
    }

    if (deliveryType === 'pickup' && !isPickupSupported) {
      setError('In-store pickup is not available for this business.');
      return;
    }

    if (deliveryType === 'delivery' && !isDeliverySupported) {
      setError('Local delivery is not available for this business.');
      return;
    }

    if (deliveryType === 'delivery' && addressFormMode !== null) {
      setError('Please save or cancel the open delivery address form before placing your order.');
      return;
    }

    if (deliveryType === 'delivery' && (!selectedAddressId || !selectedAddress)) {
      setError('Please select or add a delivery address to place a delivery order.');
      return;
    }

    const effectivePhone =
      phone.trim() || (deliveryType === 'delivery' ? selectedAddress?.phone || '' : '');
    if (!effectivePhone) {
      setError('A contact phone number is required for fulfillment.');
      return;
    }

    if (deliveryType === 'delivery' && deliveryFulfillmentMode === 'merchant' && deliveryEval && !deliveryEval.deliverable) {
      setError(deliveryEval.message);
      return;
    }

    if (deliveryType === 'delivery' && deliveryFulfillmentMode === 'third_party' && (!thirdPartyQuote?.available || !thirdPartyQuote?.serviceable)) {
      setError(thirdPartyQuote?.message || 'Third-party delivery is currently unavailable for this address.');
      return;
    }

    if (blockedByMinimumOrder) {
      setError(
        `Minimum order is ${formatCurrency(requiredMinimumAmount)}. Add ${formatCurrency(
          minimumOrderShortfall
        )} more in eligible items to meet this store's minimum order.`
      );
      return;
    }

    if (hasCartIssues) {
      setError('Some items in your bag are currently unavailable or exceed remaining stock. Please review your bag first.');
      return;
    }

    if (needsExplicitPriceConfirm) {
      setError('Please confirm the updated catalog pricing in your Order Summary before placing the order.');
      return;
    }

    if (blockedByPaymentAvailability) {
      const ineligibleMsg =
        quotedPayOpts?.[paymentMethod]?.reason ||
        'Selected payment method is not available for this store or fulfilment option.';
      setError(ineligibleMsg);
      return;
    }

    if (!backendQuote) {
      setError(quoteError || 'Unable to verify server pricing breakdown. Please wait or resolve cart issues.');
      return;
    }

    setLoading(true);
    setError(null);

    const confirmed = confirmedQuoteSnapshot || {
      subtotal: backendQuote.subtotal,
      discount: backendQuote.discount,
      deliveryFee: backendQuote.deliveryFee,
      taxAmount: backendQuote.taxAmount,
      totalAmount: backendQuote.totalAmount,
    };

    const orderedItemsPayload = items.map(item => ({
      productId: item.product._id,
      variantId: item.variant?._id || null,
      quantity: item.quantity,
    }));

    const orderPayload = {
      businessId,
      items: orderedItemsPayload,
      deliveryType,
      deliveryFulfillmentMode: deliveryType === 'delivery' ? deliveryFulfillmentMode : 'merchant',
      deliveryAddressId: deliveryType === 'delivery' ? selectedAddress!._id! : null,
      deliveryAddress: null,
      phone: effectivePhone,
      notes: notes.trim(),
      paymentMethod,
      couponCode: couponCode || null,
      clearPurchasedFromCart: true,
      expectedPricing: {
        subtotal: confirmed.subtotal,
        discount: confirmed.discount,
        deliveryFee: confirmed.deliveryFee,
        taxAmount: confirmed.taxAmount,
        totalAmount: confirmed.totalAmount,
      },
    };

    const submissionSignature = JSON.stringify({
      userId: user._id,
      ...orderPayload,
    });
    if (!idempotencyRef.current || idempotencyRef.current.signature !== submissionSignature) {
      const generatedKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `lh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      idempotencyRef.current = { signature: submissionSignature, key: generatedKey };
    }
    const idempotencyKey = idempotencyRef.current.key;
    const submitEpoch = getCartMutationEpoch();

    submittingOrderRef.current = true;
    setLoading(true);
    setError(null);

    let res: Awaited<ReturnType<typeof api.checkoutOrder>>;
    try {
      res = await api.checkoutOrder(orderPayload, idempotencyKey);
    } finally {
      submittingOrderRef.current = false;
      setLoading(false);
    }

    if (res.success && res.data?.order) {
      idempotencyRef.current = null;
      const createdOrder = res.data.order as Order;
      const paymentSession = (res.data.paymentSession || null) as OnlinePaymentSession | null;
      const sessionError = (res.data.paymentSessionError || null) as string | null;

      completeOrderCartClearance({
        orderedItems: orderedItemsPayload,
        orderBusinessId: String(createdOrder.business || businessId),
        submitEpoch,
        updatedServerCart: res.updatedCart,
        idempotentReplay: Boolean(res.idempotentReplay),
      });

      if (createdOrder.paymentMethod === 'online') {
        setPendingOnlinePayment({
          order: createdOrder,
          session: paymentSession,
          error: sessionError,
        });
      } else {
        navigate(`/order-success/${createdOrder._id}`);
      }
    } else if (res.code === 'PRICE_CHANGE_CONFIRMATION_REQUIRED' && res.data?.updatedPricing) {
      const updated = res.data.updatedPricing;
      setPriceChangeDiffs(Array.isArray(res.data.changes) ? res.data.changes : []);
      setPriceConfirmationRequired(true);
      await revalidateCartDiscounts();
      setBackendQuote(prev =>
        prev
          ? {
              ...prev,
              subtotal: updated.subtotal,
              discount: updated.discount,
              deliveryFee: updated.deliveryFee,
              taxAmount: updated.taxAmount,
              totalAmount: updated.totalAmount,
              appliedCoupon: updated.appliedCoupon,
              appliedOfferTitle: updated.appliedOfferTitle,
              hasPriceChanges: true,
            }
          : null
      );
      setStaleTotalNotice(
        `${res.message} Review the updated payable total (${formatCurrency(updated.totalAmount)}) and click "Accept Updated Total" below before submitting.`
      );
    } else {
      const msg = res.message || 'Failed to place order.';
      if (couponCode && /coupon|offer|expired|limit|paused|eligible/i.test(msg) && res.code !== 'MINIMUM_ORDER_NOT_MET') {
        removeCoupon();
        await revalidateCartDiscounts();
        setPriceConfirmationRequired(true);
        setStaleTotalNotice(
          `${msg} Your discount was updated and the current order total is shown below. Confirm the updated total before placing your order.`
        );
      } else if (res.code === 'CROSS_MERCHANT_CHECKOUT_REJECTED' || res.code === 'LEGACY_MULTI_MERCHANT_CART') {
        await refreshCartFromServer();
        setError(msg);
      } else if (res.code === 'CHECKOUT_IN_PROGRESS') {
        setError(`${msg} Do not reload — your cart has not been cleared.`);
      } else if (!res.status && /network/i.test(msg)) {
        setError(
          'Network connection was interrupted while placing your order. Click Place Order again to safely retry without duplicate orders.'
        );
      } else if (/stock|unavailable|no longer available/i.test(msg)) {
        await revalidateCartDiscounts();
        setError(`${msg} Please review your cart quantities before retrying.`);
      } else if (res.status === 429) {
        const wait = res.retryAfterSeconds
          ? ` Please wait about ${res.retryAfterSeconds} seconds before trying again.`
          : ' Please wait a moment before clicking Place Order again.';
        setError(`${msg}${wait}`);
      } else {
        setError(msg);
      }
    }
  };

  const handleApplyCheckoutCoupon = async (codeToApply?: string) => {
    const code = (codeToApply ?? checkoutCouponInput).trim();
    if (!code) return;
    setCouponBusy(true);
    setCouponFeedback(null);
    setStaleTotalNotice(null);
    const res = await applyCoupon(code);
    setCouponBusy(false);
    if (res.success) {
      setCheckoutCouponInput('');
      setCouponFeedback({ text: res.message || 'Coupon applied.', error: false });
    } else {
      setCouponFeedback({ text: res.message || 'Unable to apply coupon.', error: true });
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="mb-8">
        <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
          Checkout &amp; Order Confirmation
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-1 flex flex-wrap items-center gap-2">
          <span>
            Ordering from:{' '}
            <span className="font-semibold text-neutral-800 dark:text-neutral-200">
              {businessName || pendingOnlinePayment?.order.businessName || 'Local Store'}
            </span>
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 font-medium">
            One merchant per checkout
          </span>
        </p>
      </div>

      {error && (
        <div className="mb-6 p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {items.length > 0 && (
      <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Form: Delivery, Contact, Payment */}
        <div className="lg:col-span-7 space-y-6">
          {/* Fulfillment Option */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                1. Fulfillment Method
              </h3>
              {businessLoading && (
                <span className="text-[11px] text-neutral-400">Checking store options...</span>
              )}
            </div>

            {!isBusinessActive && (
              <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>This business is currently inactive and cannot accept new orders.</span>
              </div>
            )}

            {!hasAnyFulfillment ? (
              <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>
                  Neither in-store pickup nor local delivery is currently available for this business. Checkout is disabled.
                </span>
              </div>
            ) : (
              <>
                <div
                  className={`grid gap-3 ${
                    isPickupSupported && isDeliverySupported ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {isPickupSupported && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeliveryType('pickup');
                        setDeliveryFulfillmentMode('merchant');
                        setPaymentMethod(prev => (prev === 'online' ? 'online' : 'pay_at_store'));
                      }}
                      className={`p-4 rounded-xl border text-left flex items-start gap-3 transition-all ${
                        deliveryType === 'pickup'
                          ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                          : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                      }`}
                    >
                      <Store className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-xs text-neutral-900 dark:text-white">
                            Store Pickup
                          </h4>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold">
                            ₹0 Fee
                          </span>
                        </div>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Collect directly at store counter. No delivery address needed.
                        </p>
                      </div>
                    </button>
                  )}

                  {isDeliverySupported && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeliveryType('delivery');
                        setPaymentMethod(prev => (prev === 'online' ? 'online' : 'cod'));
                      }}
                      className={`p-4 rounded-xl border text-left flex items-start gap-3 transition-all ${
                        deliveryType === 'delivery'
                          ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                          : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                      }`}
                    >
                      <Truck className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <h4 className="font-bold text-xs text-neutral-900 dark:text-white">
                          Local Delivery
                        </h4>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Delivered directly to your door in neighbourhood.
                        </p>
                      </div>
                    </button>
                  )}
                </div>

                {business && (!isPickupSupported || !isDeliverySupported) && (
                  <p className="text-[11px] text-neutral-500 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>
                      {!isDeliverySupported
                        ? 'Local delivery is not available for this store. Only in-store pickup is supported.'
                        : 'In-store pickup is not available for this store. Only local delivery is supported.'}
                    </span>
                  </p>
                )}
              </>
            )}
          </div>

          {/* Verified Store Pickup Details (when Pickup is chosen) */}
          {hasAnyFulfillment && deliveryType === 'pickup' && isPickupSupported && business && (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                    <Store className="w-4 h-4 text-amber-500" /> 2. Verified Pickup Location &amp; Hours
                  </h3>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    No delivery address is required and zero delivery charge applies.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300 text-[11px] font-bold">
                  Store Verified
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1">
                  <span className="text-[10px] uppercase font-bold text-neutral-400 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-amber-500" /> Pickup Address
                  </span>
                  <p className="font-bold text-neutral-900 dark:text-white">{business.name}</p>
                  <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    {pickupAddressText || 'Registered store location'}
                  </p>
                  {business.phone && (
                    <p className="text-[11px] text-neutral-500 flex items-center gap-1 pt-0.5">
                      <Phone className="w-3 h-3" /> {business.phone}
                    </p>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1.5">
                  <span className="text-[10px] uppercase font-bold text-neutral-400 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-amber-500" /> Pickup Operating Hours
                  </span>
                  <p className="font-semibold text-neutral-900 dark:text-white">
                    Today ({todayPickupHours.dayLabel}): {todayPickupHours.scheduleLabel}
                  </p>
                  {weeklyPickupHours.length > 0 && (
                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px] text-neutral-500 pt-1 border-t border-neutral-200/70 dark:border-neutral-700/70">
                      {weeklyPickupHours.map(h => (
                        <div key={h.day} className="flex justify-between">
                          <span className="font-semibold">{h.label}:</span>
                          <span>{h.schedule}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-xs space-y-1">
                <span className="font-bold text-neutral-900 dark:text-white block">
                  Merchant Pickup Instructions
                </span>
                <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  {pickupInstructionsText ||
                    'Collect your order from the main store counter once it is marked Ready for Pickup. Keep your Order ID ready.'}
                </p>
              </div>
            </div>
          )}

          {/* Delivery Address Selection (when Delivery is chosen) */}
          {hasAnyFulfillment && deliveryType === 'delivery' && isDeliverySupported && (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
              {business && (pickupAddressText || deliveryInstructionsText) && (
                <div className="p-3.5 rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200/70 dark:border-sky-900/40 text-xs space-y-1">
                  <span className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                    <Truck className="w-3.5 h-3.5 text-amber-500" /> Merchant-Managed Delivery
                  </span>
                  {pickupAddressText && (
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-300">
                      Dispatched from {business.name} ({pickupAddressText})
                    </p>
                  )}
                  {deliveryInstructionsText && (
                    <p className="text-[11px] text-neutral-700 dark:text-neutral-300 leading-relaxed">
                      <strong>Delivery Instructions:</strong> {deliveryInstructionsText}
                    </p>
                  )}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-amber-500" /> 2. Select Delivery Address
                  </h3>
                  <p className="text-[11px] text-neutral-500 mt-0.5">
                    Choose a saved address or add a new one without leaving checkout
                  </p>
                </div>

                {user && addressFormMode === null && (
                  <button
                    type="button"
                    onClick={() => {
                      setAddressNotice(null);
                      setAddressFormMode({ mode: 'add' });
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 hover:opacity-90 transition-opacity"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add New Address
                  </button>
                )}
              </div>

              {addressNotice && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                    addressNotice.error
                      ? 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
                      : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
                  }`}
                >
                  {addressNotice.error ? (
                    <AlertCircle className="w-4 h-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{addressNotice.text}</span>
                </div>
              )}

              {!user ? (
                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 space-y-2">
                  <p className="font-semibold">Sign in to select or save a delivery address.</p>
                  <button
                    type="button"
                    onClick={() => navigate('/login?redirect=/checkout')}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-500 text-neutral-950 font-bold text-xs"
                  >
                    Sign In to Continue
                  </button>
                </div>
              ) : (
                <>
                  {/* Inline Add / Edit Address Form inside Checkout */}
                  {addressFormMode && (
                    <AddressFormCard
                      initialAddress={
                        addressFormMode.mode === 'edit' ? addressFormMode.address : null
                      }
                      defaultName={user.name || customerName}
                      defaultPhone={user.phone || phone}
                      allowMapPicker
                      storeCenter={
                        typeof business?.latitude === 'number' &&
                        typeof business?.longitude === 'number'
                          ? {
                              latitude: business.latitude,
                              longitude: business.longitude,
                              name: business.name,
                            }
                          : null
                      }
                      onSaved={(saved, updatedList) => {
                        const wasEdit = addressFormMode.mode === 'edit';
                        setSavedAddresses(updatedList);
                        updateUser({ ...user, addresses: updatedList });
                        if (saved._id) {
                          setSelectedAddressId(saved._id);
                        }
                        setCustomerName(saved.fullName || user.name || '');
                        setPhone(saved.phone || user.phone || '');
                        setAddressFormMode(null);
                        setError(null);
                        setAddressNotice({
                          text: wasEdit
                            ? 'Delivery address updated and selected.'
                            : 'New delivery address saved and selected.',
                          error: false,
                        });
                      }}
                      onCancel={() => setAddressFormMode(null)}
                    />
                  )}

                  {/* Saved Address Cards */}
                  {addressesLoading ? (
                    <div className="py-6 text-center text-xs text-neutral-500">
                      Loading your saved delivery addresses...
                    </div>
                  ) : savedAddresses.length === 0 ? (
                    !addressFormMode && (
                      <div className="py-8 px-4 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 space-y-3">
                        <MapPin className="w-8 h-8 text-amber-500 mx-auto" />
                        <div className="space-y-1">
                          <p className="text-xs font-bold text-neutral-800 dark:text-neutral-200">
                            No saved delivery addresses found
                          </p>
                          <p className="text-[11px] text-neutral-500">
                            Add a delivery address below to confirm coverage and complete your order.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setAddressFormMode({ mode: 'add' })}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Delivery Address
                        </button>
                      </div>
                    )
                  ) : (
                    <div className="grid grid-cols-1 gap-3">
                      {savedAddresses.map(addr => {
                        const isSelected = Boolean(addr._id && addr._id === selectedAddressId);
                        const { primaryLine, secondaryLine, regionLine } = formatAddressLines(addr);
                        return (
                          <div
                            key={addr._id}
                            role="radio"
                            aria-checked={isSelected}
                            tabIndex={0}
                            onClick={() => selectAddressCard(addr)}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                selectAddressCard(addr);
                              }
                            }}
                            className={`p-4 rounded-2xl border cursor-pointer transition-all ${
                              isSelected
                                ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20 ring-1 ring-amber-500/40'
                                : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/40 dark:bg-neutral-900 hover:border-amber-300 dark:hover:border-neutral-700'
                            }`}
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="flex items-start gap-3 min-w-0">
                                <span
                                  className={`mt-1 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                    isSelected
                                      ? 'border-amber-500 bg-amber-500'
                                      : 'border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-800'
                                  }`}
                                >
                                  {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-neutral-950" />}
                                </span>

                                <div className="space-y-1 text-xs min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200">
                                      {renderAddressTypeIcon(addr.addressType || 'Home')}
                                      {addr.label && addr.label !== addr.addressType
                                        ? `${addr.addressType} · ${addr.label}`
                                        : addr.addressType || addr.label || 'Home'}
                                    </span>
                                    {addr.isDefault && (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500 text-neutral-950">
                                        <Star className="w-2.5 h-2.5 fill-current" /> Default
                                      </span>
                                    )}
                                    {isSelected && (
                                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                                        <CheckCircle2 className="w-3 h-3" /> Selected
                                      </span>
                                    )}
                                  </div>

                                  <p className="font-bold text-neutral-900 dark:text-white pt-0.5">
                                    {addr.fullName} ·{' '}
                                    <span className="font-medium text-neutral-500">{addr.phone}</span>
                                  </p>
                                  <p className="text-neutral-700 dark:text-neutral-300">{primaryLine}</p>
                                  {secondaryLine && (
                                    <p className="text-neutral-600 dark:text-neutral-400">
                                      {secondaryLine}
                                    </p>
                                  )}
                                  <p className="text-neutral-500">{regionLine}</p>
                                </div>
                              </div>

                              <div
                                className="flex flex-wrap items-center gap-1.5 shrink-0 pl-7 sm:pl-0"
                                onClick={e => e.stopPropagation()}
                              >
                                {!addr.isDefault && addr._id && (
                                  <button
                                    type="button"
                                    onClick={() => void handleSetDefaultAddressCard(addr._id!)}
                                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100"
                                  >
                                    Set Default
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAddressNotice(null);
                                    setAddressFormMode({ mode: 'edit', address: addr });
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                >
                                  <Pencil className="w-3 h-3" /> Edit
                                </button>
                                <button
                                  type="button"
                                  aria-label="Delete saved address"
                                  onClick={() => setAddressToDelete(addr)}
                                  className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Live Delivery Coverage & Fee Feedback for Selected Address */}
                  {selectedAddress && (
                    checkingDelivery ? (
                      <p className="text-[11px] text-neutral-400">
                        Checking delivery coverage for selected address...
                      </p>
                    ) : deliveryEval ? (
                      deliveryEval.deliverable ? (
                        <div
                          className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                            meetsMinimumOrder
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200'
                              : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                            <span className="inline-flex items-center gap-1.5">
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              {deliveryEval.matchedZone
                                ? `Zone Matched: ${deliveryEval.matchedZone.name}${deliveryEval.matchedBy ? ` (${deliveryEval.matchedBy})` : ''}`
                                : 'Local Delivery Covered'}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px]">
                              <Clock className="w-3.5 h-3.5" />
                              {deliveryEval.estimateDisplay ||
                                (deliveryEval.estimatedDeliveryTime
                                  ? `Estimated delivery: ${deliveryEval.estimatedDeliveryTime} (approx.)`
                                  : 'Estimate not configured')}
                            </span>
                          </div>
                          {deliveryEval.estimateDisclaimer && (
                            <p className="text-[10px] opacity-85">{deliveryEval.estimateDisclaimer}</p>
                          )}
                          <p className="text-[11px] opacity-90">{deliveryEval.ruleDescription}</p>
                          {deliveryEval.amountToFreeDelivery !== null &&
                            deliveryEval.amountToFreeDelivery > 0 && (
                              <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                                Add {formatCurrency(deliveryEval.amountToFreeDelivery)} more to unlock FREE delivery!
                              </p>
                            )}
                          {blockedByMinimumOrder && (
                            <p className="text-[11px] font-bold text-red-600 dark:text-red-400">
                              Add {formatCurrency(minimumOrderShortfall)} more to meet the{' '}
                              {formatCurrency(requiredMinimumAmount)} minimum order (excluding delivery charges).
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/80 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs space-y-2">
                          <div className="flex items-start gap-2 font-semibold">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>{deliveryEval.message}</span>
                          </div>
                          {isPickupSupported && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeliveryType('pickup');
                                setPaymentMethod('pay_at_store');
                              }}
                              className="px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-800 text-neutral-900 dark:text-white text-[11px] font-bold"
                            >
                              Switch to In-Store Pickup (FREE)
                            </button>
                          )}
                        </div>
                      )
                    ) : null
                  )}

                  {/* Third-Party Courier Delivery Option (only shown when merchant opted in and provider is available/checking) */}
                  {selectedAddress &&
                    business?.deliveryConfig?.thirdPartyDeliveryEnabled &&
                    (thirdPartyLoading || thirdPartyError || thirdPartyQuote?.available) && (
                    <div className="p-3.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-neutral-900 dark:text-white">
                          Choose Delivery Option
                        </span>
                        {thirdPartyLoading && (
                          <span className="text-[11px] text-neutral-400">Checking partner quote...</span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setDeliveryFulfillmentMode('merchant')}
                          className={`p-3 rounded-xl border text-left transition-all text-xs ${
                            deliveryFulfillmentMode === 'merchant'
                              ? 'border-amber-500 bg-amber-50/60 dark:bg-amber-950/20'
                              : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900'
                          }`}
                        >
                          <span className="font-bold text-neutral-900 dark:text-white block">
                            Store Local Delivery
                          </span>
                          <span className="text-[11px] text-neutral-500 block mt-0.5">
                            {deliveryEval
                              ? deliveryEval.deliverable
                                ? `${deliveryEval.finalDeliveryFee === 0 ? 'FREE' : formatCurrency(deliveryEval.finalDeliveryFee)} · ${deliveryEval.estimatedDeliveryTime || 'Store schedule'}`
                                : 'Outside store local zone'
                              : 'Managed by merchant staff'}
                          </span>
                        </button>

                        {thirdPartyQuote?.available && thirdPartyQuote.serviceable ? (
                          <button
                            type="button"
                            onClick={() => setDeliveryFulfillmentMode('third_party')}
                            className={`p-3 rounded-xl border text-left transition-all text-xs ${
                              deliveryFulfillmentMode === 'third_party'
                                ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/25'
                                : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-bold text-neutral-900 dark:text-white truncate">
                                {thirdPartyQuote.providerLabel || 'Third-Party Partner'}
                              </span>
                              {thirdPartyQuote.isMockAdapter && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-[9px] font-bold">
                                  Test
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-sky-700 dark:text-sky-300 font-semibold block mt-0.5">
                              {formatCurrency(thirdPartyQuote.deliveryCharge || 0)}
                              {thirdPartyQuote.estimatedDeliveryTime
                                ? ` · ${thirdPartyQuote.estimatedDeliveryTime}`
                                : ''}
                            </span>
                          </button>
                        ) : thirdPartyError ? (
                          <div className="p-3 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50/60 dark:bg-red-950/20 text-[11px] text-red-700 dark:text-red-300 space-y-1.5">
                            <p>{thirdPartyError}</p>
                            <button
                              type="button"
                              onClick={() => setThirdPartyRetryTick(c => c + 1)}
                              className="px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-red-200 dark:border-red-800 font-bold text-red-700 dark:text-red-300"
                            >
                              Retry Partner Check
                            </button>
                          </div>
                        ) : (
                          <div className="p-3 rounded-xl border border-dashed border-neutral-200 dark:border-neutral-700 text-[11px] text-neutral-500 flex items-center">
                            {thirdPartyLoading
                              ? 'Checking external delivery partner availability...'
                              : thirdPartyQuote?.message ||
                                'Third-party partner delivery is currently unavailable for this address.'}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Contact Details */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
              <Phone className="w-4 h-4 text-amber-500" /> Contact for Order Updates
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Recipient Name
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Mobile Phone Number
                </label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={e => setPhone(e.target.value)}
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Order Notes / Special Requests (Optional)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder="e.g. Please ring bell, leave at reception, or dietary notes..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {/* Payment Method */}
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
              <Banknote className="w-4 h-4 text-amber-500" /> Payment Preference
            </h3>

            <div className="space-y-2.5">
              {paymentGatewayConfig?.configured && (
                <label
                  className={`flex items-center gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                    paymentMethod === 'online'
                      ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                      : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'online'}
                    onChange={() => setPaymentMethod('online')}
                    className="text-amber-500 focus:ring-amber-500"
                  />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-xs text-neutral-900 dark:text-white flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5 text-amber-500" />
                        Online Payment (UPI · Cards · NetBanking)
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                        {paymentGatewayConfig.isMockAdapter ? 'Sandbox Mode' : paymentGatewayConfig.providerLabel}
                      </span>
                    </div>
                    <span className="text-[11px] text-neutral-500 block mt-0.5">
                      Verified server-side checkout{computedPayableTotal !== null ? ` · Amount payable ${formatCurrency(computedPayableTotal)}` : ''}.
                    </span>
                  </div>
                </label>
              )}

              {deliveryType === 'delivery' ? (
                isCodEligible ? (
                  <label
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                      paymentMethod === 'cod'
                        ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                        : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                    }`}
                  >
                    <input
                      type="radio"
                      name="paymentMethod"
                      checked={paymentMethod === 'cod'}
                      onChange={() => setPaymentMethod('cod')}
                      className="text-amber-500 focus:ring-amber-500 mt-0.5"
                    />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-xs text-neutral-900 dark:text-white">
                          Cash on Delivery (COD)
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          Due on Delivery
                        </span>
                      </div>
                      <span className="text-[11px] text-neutral-500 block mt-0.5">
                        {quotedPayOpts?.cod.instructions ||
                          'Pay exact cash at your doorstep when the order arrives. Payment stays pending until collection is confirmed.'}
                      </span>
                    </div>
                  </label>
                ) : (
                  <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs text-neutral-500">
                    <span className="font-semibold text-neutral-700 dark:text-neutral-300 block">
                      Cash on Delivery (COD) Unavailable
                    </span>
                    <span className="text-[11px] block mt-0.5">
                      {quotedPayOpts?.cod.reason ||
                        'Cash on Delivery is disabled for this store, order total, or courier option.'}
                    </span>
                  </div>
                )
              ) : isPayAtStoreEligible ? (
                <label
                  className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${
                    paymentMethod === 'pay_at_store'
                      ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                      : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'pay_at_store'}
                    onChange={() => setPaymentMethod('pay_at_store')}
                    className="text-amber-500 focus:ring-amber-500 mt-0.5"
                  />
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-xs text-neutral-900 dark:text-white">
                        Pay at Store Counter
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        Due at Pickup
                      </span>
                    </div>
                    <span className="text-[11px] text-neutral-500 block mt-0.5">
                      {quotedPayOpts?.pay_at_store.instructions ||
                        'Pay directly at the merchant counter upon arrival; staff confirm payment and verify your Pickup OTP before handover.'}
                    </span>
                  </div>
                </label>
              ) : (
                <div className="p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-800/40 text-xs text-neutral-500">
                  <span className="font-semibold text-neutral-700 dark:text-neutral-300 block">
                    Pay at Store Unavailable
                  </span>
                  <span className="text-[11px] block mt-0.5">
                    {quotedPayOpts?.pay_at_store.reason ||
                      'Pay at Store is disabled by this merchant for pickup orders.'}
                  </span>
                </div>
              )}

              {!hasAnyPaymentOption && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-[11px] text-red-700 dark:text-red-300 font-semibold">
                  No eligible payment methods are currently enabled for this store and fulfilment choice. Try switching delivery/pickup or reducing COD order amount.
                </div>
              )}

              {paymentGatewayConfig && !paymentGatewayConfig.configured && (
                <p className="text-[11px] text-neutral-500 px-1">
                  Online payment gateway is currently unavailable (offline payment remains enabled).
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Right Summary: Items & Total */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-5 sticky top-24 shadow-sm">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              Order Summary
            </h3>

            {/* Item list */}
            <div className="space-y-3 max-h-72 overflow-y-auto divide-y divide-neutral-100 dark:divide-neutral-800 pr-1">
              {items.map(item => {
                const { product, variant, quantity } = item;
                const itemKey = variant ? `${product._id}::${variant._id}` : product._id;
                const quotedLine = backendQuote?.items?.find(
                  q => (q.variantId ? `${q.productId}::${q.variantId}` : q.productId) === itemKey
                );
                const price = quotedLine ? quotedLine.unitPrice : null;
                const lineSubtotal = quotedLine ? quotedLine.lineSubtotal : null;
                const imageSrc = variant?.images?.[0] || product.images?.[0];
                const variantLabel = variant
                  ? Object.entries(variant.options || {})
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(' · ') || variant.name
                  : '';
                const hasInlineChange =
                  price !== null &&
                  item.addedUnitPrice !== undefined &&
                  Math.round(item.addedUnitPrice * 100) !== Math.round(price * 100);
                return (
                  <div key={itemKey} className="pt-3 first:pt-0 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <ImageWithFallback
                        src={imageSrc}
                        alt={variant ? `${product.name} (${variant.name})` : product.name}
                        category={product.category}
                        className="w-12 h-12 rounded-lg object-cover shrink-0"
                      />
                      <div className="min-w-0">
                        <h4 className="text-xs font-semibold text-neutral-900 dark:text-white truncate">
                          {quotedLine?.name || product.name}
                        </h4>
                        {variantLabel && (
                          <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate">
                            {variantLabel}
                          </p>
                        )}
                        {(variant?.sku || product.sku) && (
                          <p className="text-[10px] font-mono text-neutral-400 truncate">
                            SKU: {variant?.sku || product.sku}
                          </p>
                        )}
                        <p className="text-[11px] text-neutral-400">
                          Qty: {quantity} × {price !== null ? formatCurrency(price) : 'Verifying...'}
                          {hasInlineChange && (
                            <span className="ml-1.5 text-amber-600 dark:text-amber-400 font-semibold">
                              (was {formatCurrency(item.addedUnitPrice)})
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums shrink-0">
                      {lineSubtotal !== null ? formatCurrency(lineSubtotal) : '—'}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Offers & Coupon Code Application */}
            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={checkoutCouponInput}
                  onChange={e => setCheckoutCouponInput(e.target.value.toUpperCase())}
                  placeholder="Enter store coupon code..."
                  className="flex-1 p-2 text-xs font-mono uppercase rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={couponBusy || !checkoutCouponInput.trim()}
                  onClick={() => handleApplyCheckoutCoupon()}
                  className="px-3 py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs disabled:opacity-40"
                >
                  {couponBusy ? 'Checking...' : 'Apply'}
                </button>
              </div>

              {storeOffers.length > 0 && !couponCode && (
                <div className="flex flex-wrap gap-1.5">
                  {storeOffers
                    .filter(o => Boolean(o.couponCode))
                    .slice(0, 4)
                    .map(off => (
                      <button
                        key={off._id}
                        type="button"
                        onClick={() => handleApplyCheckoutCoupon(off.couponCode)}
                        className="px-2 py-1 rounded-md text-[10px] font-bold bg-amber-100/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50 hover:bg-amber-200/70"
                      >
                        Apply {off.couponCode} (
                        {off.discountType === 'percentage'
                          ? `${off.discountValue}%`
                          : formatCurrency(off.discountValue)}
                        {off.minimumOrder ? `, Min ${formatCurrency(off.minimumOrder)}` : ''})
                      </button>
                    ))}
                </div>
              )}

              {couponWarning && (
                <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 text-[11px] flex items-start justify-between gap-2">
                  <span>{couponWarning}</span>
                  <button type="button" onClick={clearCouponWarning} className="underline text-[10px]">
                    Dismiss
                  </button>
                </div>
              )}

              {quoteError && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs">
                  {quoteError}
                </div>
              )}

              {user?.role === 'customer' && loyaltyEstimate && (
                <div className="p-3 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-800/40 flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 text-neutral-700 dark:text-neutral-300">
                    <Award className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>
                      <strong>{loyaltyEstimate.availablePoints} pts</strong> ({loyaltyEstimate.tierName})
                      {loyaltyEstimate.estimatedPoints > 0 && (
                        <> · Earn <strong>+{loyaltyEstimate.estimatedPoints} pts</strong> when completed</>
                      )}
                    </span>
                  </div>
                  <Link
                    to="/customer/rewards"
                    className="font-bold text-amber-700 dark:text-amber-300 hover:underline shrink-0"
                  >
                    Rewards
                  </Link>
                </div>
              )}

              {hasCartIssues && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs space-y-2">
                  <p className="font-bold">Unavailable or Out-of-Stock Items:</p>
                  <ul className="space-y-0.5 text-[11px]">
                    {cartUnavailableItems.map(u => (
                      <li key={u.key}>• {u.message}</li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={removeUnavailableItems}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold text-[11px]"
                  >
                    Remove / Adjust Unavailable Items
                  </button>
                </div>
              )}

              {(staleTotalNotice || needsExplicitPriceConfirm) && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 text-xs space-y-2">
                  <p className="font-bold">Price Change Confirmation Required</p>
                  <p>{staleTotalNotice || 'One or more item prices changed since you added them to your bag.'}</p>
                  {backendQuote?.priceChanges && backendQuote.priceChanges.length > 0 && (
                    <ul className="space-y-0.5 text-[11px]">
                      {backendQuote.priceChanges.map((pc, i) => (
                        <li key={i} className="flex justify-between">
                          <span>
                            {pc.name}
                            {pc.variantName ? ` (${pc.variantName})` : ''} × {pc.quantity}
                          </span>
                          <span className="font-mono">
                            {formatCurrency(pc.previousUnitPrice)} →{' '}
                            <strong>{formatCurrency(pc.currentUnitPrice)}</strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {priceChangeDiffs.length > 0 && (
                    <ul className="space-y-0.5 text-[11px]">
                      {priceChangeDiffs.map((diff, idx) => (
                        <li key={idx} className="flex justify-between capitalize">
                          <span>{diff.field}:</span>
                          <span className="font-mono">
                            {formatCurrency(diff.confirmed)} → <strong>{formatCurrency(diff.current)}</strong>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
              <button
                type="button"
                onClick={handleConfirmUpdatedPrices}
                disabled={computedPayableTotal === null}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-[11px] disabled:opacity-50"
              >
                Accept Updated Total ({computedPayableTotal !== null ? formatCurrency(computedPayableTotal) : '...'})
              </button>
            </div>
          )}

          {couponCode && (
            <div className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/70 border border-neutral-200 dark:border-neutral-700 flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-1.5 text-neutral-700 dark:text-neutral-200">
                <Tag className="w-3.5 h-3.5 text-amber-500" />
                <span>
                  Coupon: <strong className="font-mono">{couponCode}</strong>
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  removeCoupon();
                  setCouponFeedback(null);
                  setQuoteError(null);
                }}
                className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline"
              >
                Remove
              </button>
            </div>
          )}

          {couponFeedback && (
            <p className={`text-[11px] ${couponFeedback.error ? 'text-red-500' : 'text-emerald-600'}`}>
              {couponFeedback.text}
            </p>
          )}
        </div>

        {/* Calculations */}
        <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2 text-xs text-neutral-600 dark:text-neutral-400">
          <div className="flex justify-between">
            <span>
              Merchandise Subtotal{quoteLoading ? ' (verifying...)' : ''}
            </span>
            <span className="font-medium text-neutral-900 dark:text-neutral-100 tabular-nums">
              {effectiveSubtotal !== null ? formatCurrency(effectiveSubtotal) : quoteLoading ? '...' : '—'}
            </span>
          </div>

          {effectiveDiscount !== null && effectiveDiscount > 0 && (
            <div className="flex justify-between items-center text-emerald-600 dark:text-emerald-400">
              <span className="flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                <span>
                  {backendQuote?.appliedCoupon || couponCode
                    ? `Coupon (${backendQuote?.appliedCoupon || couponCode})`
                    : backendQuote?.appliedOfferTitle || appliedOfferTitle || 'Promotional Discount'}
                </span>
              </span>
              <span className="font-medium tabular-nums">-{formatCurrency(effectiveDiscount)}</span>
            </div>
          )}

          <div className="flex justify-between">
            <span>
              Delivery Charge
              {deliveryType === 'delivery' && deliveryFulfillmentMode === 'third_party'
                ? ` (${thirdPartyQuote?.providerLabel || 'Third-Party Partner'})`
                : deliveryType === 'delivery' && deliveryEval?.matchedZone
                  ? ` (${deliveryEval.matchedZone.name})`
                  : ''}
            </span>
            {deliveryType === 'pickup' ? (
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">FREE (Pickup)</span>
            ) : activeDeliveryFee !== null ? (
              activeDeliveryFee === 0 ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                  FREE
                  {deliveryEval?.freeDeliveryApplied ? ' (Unlocked)' : ''}
                </span>
              ) : (
                <span className="font-semibold text-neutral-900 dark:text-white tabular-nums">
                  {formatCurrency(activeDeliveryFee)}
                </span>
              )
            ) : (
              <span className="text-neutral-400">
                {!selectedAddress
                  ? 'Select address'
                  : isThirdPartyDeliverable && quoteLoading
                    ? 'Calculating...'
                    : blockedByDeliveryAvailability
                      ? 'Unavailable'
                      : checkingDelivery || quoteLoading
                        ? 'Calculating...'
                        : '—'}
              </span>
            )}
          </div>

          <div className="flex justify-between">
            <span>Applicable Taxes</span>
            <span className="tabular-nums font-medium text-neutral-900 dark:text-neutral-100">
              {effectiveTaxAmount === null
                ? '—'
                : effectiveTaxConfigured
                  ? formatCurrency(effectiveTaxAmount)
                  : `${formatCurrency(0)} (Not configured)`}
            </span>
          </div>

          <div className="flex justify-between text-base font-bold text-neutral-900 dark:text-white pt-3 border-t border-neutral-100 dark:border-neutral-800">
            <span>Final Payable Amount</span>
            <span className="tabular-nums">
              {computedPayableTotal !== null
                ? formatCurrency(computedPayableTotal)
                : quoteLoading || checkingDelivery
                  ? 'Verifying...'
                  : '—'}
            </span>
          </div>

          <div className="mt-2 p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-neutral-500">Selected Payment Method</span>
              <span className="font-bold text-neutral-900 dark:text-white">
                {paymentMethod === 'online'
                  ? 'Online Payment'
                  : paymentMethod === 'cod'
                    ? 'Cash on Delivery (COD)'
                    : 'Pay at Store'}
              </span>
            </div>
            <p className="text-neutral-600 dark:text-neutral-300">
              {paymentMethod === 'online'
                ? `Due now at checkout: ${computedPayableTotal !== null ? formatCurrency(computedPayableTotal) : 'calculated above'}.`
                : paymentMethod === 'cod'
                  ? `₹0 charged now · Pay ${computedPayableTotal !== null ? formatCurrency(computedPayableTotal) : 'total'} upon delivery arrival.`
                  : `₹0 charged now · Pay ${computedPayableTotal !== null ? formatCurrency(computedPayableTotal) : 'total'} at the store counter during pickup.`}
            </p>
          </div>
        </div>

        {requiredMinimumAmount > 0 && (
          <div
            className={`rounded-2xl border p-3.5 text-xs space-y-1.5 ${
              meetsMinimumOrder
                ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-200'
                : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2 font-bold">
              <span>Store Minimum Order</span>
              <span className="tabular-nums">{formatCurrency(requiredMinimumAmount)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] opacity-90">
              <span>
                Eligible Merchandise Subtotal
                {(effectiveDiscount ?? 0) > 0 ? ' (after discount)' : ''}
              </span>
              <span className="font-semibold tabular-nums">
                {eligibleMerchandiseSubtotal !== null
                  ? formatCurrency(eligibleMerchandiseSubtotal)
                  : '—'}
              </span>
            </div>
            {meetsMinimumOrder ? (
              <p className="text-[11px] font-semibold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 pt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                Minimum order requirement met
              </p>
            ) : (
              <div className="pt-1 space-y-2">
                <p className="text-[11px] font-bold text-red-600 dark:text-red-400">
                  Add {formatCurrency(minimumOrderShortfall)} more to meet this store&apos;s minimum order (delivery charges excluded).
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <Link
                    to="/cart"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-amber-300 dark:border-amber-800 text-[11px] font-bold text-neutral-900 dark:text-white hover:bg-neutral-50 dark:hover:bg-neutral-800 transition-colors"
                  >
                    Return to Cart
                  </Link>
                  {business?._id && (
                    <Link
                      to={`/business/${business._id}`}
                      className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline"
                    >
                      Browse more items
                    </Link>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Place Order CTA */}
        <button
          type="submit"
          disabled={
            loading ||
            businessLoading ||
            checkingDelivery ||
            quoteLoading ||
            !hasAnyFulfillment ||
            !isBusinessActive ||
            blockedByDeliveryAvailability ||
            blockedByMinimumOrder ||
            blockedByPickupMinOrder ||
            blockedByPaymentAvailability ||
            hasCartIssues ||
            needsExplicitPriceConfirm ||
            !backendQuote ||
            Boolean(quoteError)
          }
          className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {loading ? (
            paymentMethod === 'online' ? 'Initiating Secure Payment...' : 'Verifying & Placing Order...'
          ) : blockedByMinimumOrder ? (
            `Add ${formatCurrency(minimumOrderShortfall)} More for Min Order`
          ) : needsExplicitPriceConfirm ? (
            'Accept Updated Total Above to Continue'
          ) : computedPayableTotal !== null ? (
            <>
              {paymentMethod === 'online'
                ? `Place Order & Pay Now (${formatCurrency(computedPayableTotal)})`
                : `Place Order (${formatCurrency(computedPayableTotal)})`}{' '}
              <ArrowRight className="w-4 h-4" />
            </>
          ) : checkingDelivery || quoteLoading ? (
            'Verifying Server Totals...'
          ) : (
            'Complete Delivery & Cart Details'
          )}
        </button>

            <div className="flex items-center justify-center gap-2 text-[11px] text-neutral-500 text-center pt-1">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Direct local fulfillment · Instant merchant confirmation</span>
            </div>
            <p className="text-[11px] text-neutral-500 text-center leading-relaxed">
              By placing an order, you acknowledge our{' '}
              <Link
                to="/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                Terms & Conditions
              </Link>{' '}
              and{' '}
              <Link
                to="/privacy"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
              >
                Privacy Policy
              </Link>
              .
            </p>
          </div>
        </div>
      </form>
      )}

      {items.length === 0 && pendingOnlinePayment && (
        <div className="max-w-lg mx-auto py-16 px-4 text-center space-y-5">
          <div className="w-16 h-16 rounded-full bg-amber-100 dark:bg-amber-950/50 flex items-center justify-center mx-auto text-amber-600 dark:text-amber-400">
            <CreditCard className="w-8 h-8" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-xl font-black text-neutral-900 dark:text-white">
              Order #{pendingOnlinePayment.order.orderNumber} Awaiting Payment
            </h2>
            <p className="text-xs text-neutral-500">
              Complete your verified online payment ({formatCurrency(pendingOnlinePayment.order.totalAmount)}) for{' '}
              <strong>{pendingOnlinePayment.order.businessName}</strong> or inspect your order status anytime.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={async () => {
                const retryRes = await api.createPaymentSession(pendingOnlinePayment.order._id, {
                  retry: true,
                });
                setPendingOnlinePayment(prev =>
                  prev
                    ? {
                        ...prev,
                        session:
                          retryRes.success && retryRes.data
                            ? (retryRes.data as OnlinePaymentSession)
                            : prev.session,
                        error: retryRes.success ? null : retryRes.message || 'Could not start session.',
                      }
                    : null
                );
              }}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs"
            >
              Complete / Retry Payment
            </button>
            <Link
              to={`/orders/${pendingOnlinePayment.order._id}`}
              className="px-4 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-300"
            >
              View Order Details
            </Link>
          </div>
        </div>
      )}

      {pendingOnlinePayment && (
        <OnlinePaymentModal
          order={pendingOnlinePayment.order}
          session={pendingOnlinePayment.session}
          initialError={pendingOnlinePayment.error}
          onSuccess={verifiedOrder => {
            setPendingOnlinePayment(null);
            navigate(`/order-success/${verifiedOrder._id}`);
          }}
          onAttemptUpdated={updatedOrder => {
            setPendingOnlinePayment(prev =>
              prev ? { ...prev, order: updatedOrder } : null
            );
          }}
          onClose={() => {
            const targetId = pendingOnlinePayment.order._id;
            setPendingOnlinePayment(null);
            navigate(`/orders/${targetId}`);
          }}
        />
      )}

      {/* Delete Confirmation Modal for Saved Address */}
      {addressToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-500" />
                Delete Delivery Address?
              </h3>
              <button
                type="button"
                onClick={() => setAddressToDelete(null)}
                className="text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Remove <strong>{addressToDelete.label || addressToDelete.addressType || 'this'}</strong> address ({addressToDelete.houseNumber},{' '}
              {addressToDelete.street}, {addressToDelete.city}) from your saved delivery locations?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setAddressToDelete(null)}
                disabled={deletingAddress}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteAddressCard()}
                disabled={deletingAddress}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
              >
                {deletingAddress ? 'Deleting...' : 'Delete Address'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
