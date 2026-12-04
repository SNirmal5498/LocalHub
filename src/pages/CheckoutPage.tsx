import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useCart } from '../context/CartContext.js';
import { useAuth } from '../context/AuthContext.js';
import { api } from '../services/api.js';
import {
  Business,
  CheckoutQuoteResult,
  DeliveryEvaluation,
  Offer,
} from '../types/index.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { DeliveryZoneMap } from '../components/business/DeliveryZoneMap.js';
import {
  ShoppingBag,
  Truck,
  Store,
  MapPin,
  Phone,
  User,
  CreditCard,
  Banknote,
  ShieldCheck,
  ArrowRight,
  AlertCircle,
  Tag,
  Clock,
  CheckCircle2,
  Compass,
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';
import { getUserCurrentLocation } from '../utils/location.js';

export const CheckoutPage: React.FC = () => {
  const {
    items,
    businessId,
    businessName,
    subtotal,
    discount,
    taxAmount,
    taxConfigured,
    couponCode,
    appliedOfferTitle,
    couponWarning,
    clearCouponWarning,
    priceChanges: cartPriceChanges,
    unavailableItems: cartUnavailableItems,
    acknowledgePriceChanges,
    removeUnavailableItems,
    syncCartFromBackendQuote,
    applyCoupon,
    removeCoupon,
    revalidateCartDiscounts,
    total,
    clearCart,
  } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();

  const defaultAddr =
    user?.addresses?.find(a => a.isDefault) || user?.addresses?.[0] || null;

  const formatStreetLine = (addr: NonNullable<typeof defaultAddr>) => {
    const base = [addr.houseNumber, addr.street].filter(Boolean).join(', ');
    return addr.landmark ? `${base} (Near ${addr.landmark})` : base;
  };

  const [deliveryType, setDeliveryType] = useState<'delivery' | 'pickup'>('pickup');
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(defaultAddr?._id || null);
  const [customerName, setCustomerName] = useState(defaultAddr?.fullName || user?.name || '');
  const [phone, setPhone] = useState(defaultAddr?.phone || user?.phone || '');
  const [street, setStreet] = useState(defaultAddr ? formatStreetLine(defaultAddr) : '');
  const [city, setCity] = useState(defaultAddr?.city || '');
  const [state, setState] = useState(defaultAddr?.state || '');
  const [postalCode, setPostalCode] = useState(defaultAddr?.postalCode || '');
  const [latitude, setLatitude] = useState<number | null>(
    typeof defaultAddr?.latitude === 'number' ? defaultAddr.latitude : null
  );
  const [longitude, setLongitude] = useState<number | null>(
    typeof defaultAddr?.longitude === 'number' ? defaultAddr.longitude : null
  );
  const [showPinMap, setShowPinMap] = useState(false);
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'pay_at_store'>('pay_at_store');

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

  useEffect(() => {
    let active = true;
    async function loadBusiness() {
      if (!businessId) {
        setBusiness(null);
        setStoreOffers([]);
        return;
      }
      setBusinessLoading(true);
      const [res, offRes] = await Promise.all([
        api.getBusinessById(businessId),
        api.getOffersByBusiness(businessId),
      ]);
      if (!active) return;
      setBusinessLoading(false);
      if (offRes.success && Array.isArray(offRes.data)) {
        setStoreOffers(offRes.data);
      }
      if (res.success && res.data) {
        const fetched = res.data as Business;
        setBusiness(fetched);
        const supportsPickup = fetched.pickupAvailable !== false;
        const supportsDelivery = fetched.deliveryAvailable !== false;
        if (!supportsPickup && supportsDelivery) {
          setDeliveryType('delivery');
          setPaymentMethod('cod');
        } else if (supportsPickup && !supportsDelivery) {
          setDeliveryType('pickup');
          setPaymentMethod('pay_at_store');
        }
      }
    }
    loadBusiness();
    return () => {
      active = false;
    };
  }, [businessId]);

  const isPickupSupported = business ? business.pickupAvailable !== false : true;
  const isDeliverySupported = business ? business.deliveryAvailable !== false : true;
  const hasAnyFulfillment = isPickupSupported || isDeliverySupported;
  const isBusinessActive = business ? business.status === 'active' : true;

  const cartItemsSignature = items
    .map(i => `${i.product._id}:${i.variant?._id || ''}:${i.quantity}`)
    .join(',');
  const quoteContextKey = `${businessId || ''}|${cartItemsSignature}|${deliveryType}|${selectedAddressId || ''}|${postalCode.trim()}|${city.trim()}|${couponCode || ''}`;

  // Live backend delivery coverage & authoritative checkout quote whenever cart, address, coordinates, or mode changes
  useEffect(() => {
    if (!businessId || businessLoading || items.length === 0) return;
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
        deliveryType === 'delivery'
          ? {
              street: street.trim(),
              city: city.trim(),
              state: state.trim(),
              postalCode: postalCode.trim(),
              latitude,
              longitude,
            }
          : undefined;

      const res = await api.checkDeliveryAvailability({
        businessId,
        deliveryType,
        addressId: selectedAddressId || undefined,
        address: addressPayload,
        items: quoteItems,
      });
      if (!active) return;
      setCheckingDelivery(false);
      if (res.success && res.data) {
        const evalData = res.data as DeliveryEvaluation;
        setDeliveryEval(evalData);

        if (user && (deliveryType === 'pickup' || (evalData.deliverable && evalData.meetsMinOrder))) {
          setQuoteLoading(true);
          const qRes = await api.getCheckoutQuote({
            businessId,
            items: quoteItems,
            deliveryType,
            deliveryAddressId: deliveryType === 'delivery' ? selectedAddressId : null,
            deliveryAddress: addressPayload || null,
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
            setQuoteError(qRes.message);
          }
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
    user,
    cartItemsSignature,
    deliveryType,
    selectedAddressId,
    street,
    city,
    state,
    postalCode,
    latitude,
    longitude,
    couponCode,
    quoteContextKey,
  ]);

  const effectiveSubtotal = backendQuote ? backendQuote.subtotal : subtotal;
  const effectiveDiscount = backendQuote ? backendQuote.discount : discount;
  const activeDeliveryFee = backendQuote
    ? backendQuote.deliveryFee
    : deliveryType === 'delivery' && deliveryEval?.deliverable
      ? Number(deliveryEval.finalDeliveryFee || 0)
      : 0;
  const effectiveTaxAmount = backendQuote ? backendQuote.taxAmount : taxAmount;
  const effectiveTaxConfigured = backendQuote ? backendQuote.taxConfigured : taxConfigured;
  const computedPayableTotal = backendQuote
    ? backendQuote.totalAmount
    : Math.max(0, Number((total + activeDeliveryFee).toFixed(2)));
  const blockedByDeliveryRule =
    deliveryType === 'delivery' &&
    Boolean(deliveryEval) &&
    (!deliveryEval!.deliverable || !deliveryEval!.meetsMinOrder);
  const blockedByPickupMinOrder =
    deliveryType === 'pickup' && Boolean(deliveryEval) && !deliveryEval!.meetsMinOrder;
  const hasCartIssues = cartUnavailableItems.length > 0;
  const needsExplicitPriceConfirm = priceConfirmationRequired || cartPriceChanges.length > 0;

  const handleConfirmUpdatedPrices = () => {
    if (backendQuote) {
      syncCartFromBackendQuote(backendQuote);
      setConfirmedQuoteSnapshot({
        contextKey: quoteContextKey,
        subtotal: backendQuote.subtotal,
        discount: backendQuote.discount,
        deliveryFee: backendQuote.deliveryFee,
        taxAmount: backendQuote.taxAmount,
        totalAmount: backendQuote.totalAmount,
      });
    } else {
      acknowledgePriceChanges();
      setConfirmedQuoteSnapshot({
        contextKey: quoteContextKey,
        subtotal: effectiveSubtotal,
        discount: effectiveDiscount,
        deliveryFee: activeDeliveryFee,
        taxAmount: effectiveTaxAmount,
        totalAmount: computedPayableTotal,
      });
    }
    setPriceConfirmationRequired(false);
    setPriceChangeDiffs([]);
    setStaleTotalNotice(null);
    setError(null);
  };

  if (items.length === 0) {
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

    if (!phone.trim()) {
      setError('A contact phone number is required for fulfillment.');
      return;
    }

    if (deliveryType === 'delivery' && !street.trim()) {
      setError('Please enter a street address for delivery.');
      return;
    }

    if (deliveryType === 'delivery' && deliveryEval && !deliveryEval.deliverable) {
      setError(deliveryEval.message);
      return;
    }

    if (deliveryEval && !deliveryEval.meetsMinOrder) {
      setError(
        `Minimum order subtotal is ${formatCurrency(deliveryEval.effectiveMinOrder)}. Add ${formatCurrency(
          deliveryEval.shortfallForMinOrder
        )} more to proceed.`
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

    setLoading(true);
    setError(null);

    const confirmed = confirmedQuoteSnapshot || {
      subtotal: effectiveSubtotal,
      discount: effectiveDiscount,
      deliveryFee: activeDeliveryFee,
      taxAmount: effectiveTaxAmount,
      totalAmount: computedPayableTotal,
    };

    const orderPayload = {
      businessId,
      items: items.map(item => ({
        productId: item.product._id,
        variantId: item.variant?._id || null,
        quantity: item.quantity,
      })),
      deliveryType,
      deliveryAddressId: deliveryType === 'delivery' ? selectedAddressId : null,
      deliveryAddress:
        deliveryType === 'delivery'
          ? {
              street: street.trim(),
              city: city.trim(),
              state: state.trim(),
              postalCode: postalCode.trim(),
              latitude,
              longitude,
            }
          : null,
      phone: phone.trim(),
      notes: notes.trim(),
      paymentMethod,
      couponCode: couponCode || null,
      expectedPricing: {
        subtotal: confirmed.subtotal,
        discount: confirmed.discount,
        deliveryFee: confirmed.deliveryFee,
        taxAmount: confirmed.taxAmount,
        totalAmount: confirmed.totalAmount,
      },
    };

    const res = await api.createOrder(orderPayload);
    setLoading(false);

    if (res.success && res.data) {
      clearCart();
      navigate(`/order-success/${res.data._id}`);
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
      if (couponCode && /coupon|offer|expired|minimum|limit|paused|eligible/i.test(msg)) {
        removeCoupon();
        await revalidateCartDiscounts();
        setPriceConfirmationRequired(true);
        setStaleTotalNotice(
          `${msg} Your discount was updated and the current order total is shown below. Confirm the updated total before placing your order.`
        );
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
          Checkout & Order Confirmation
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 mt-1">
          Ordering from: <span className="font-semibold text-neutral-800 dark:text-neutral-200">{businessName}</span>
        </p>
      </div>

      {error && (
        <div className="mb-6 p-4 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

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
                        setPaymentMethod('pay_at_store');
                      }}
                      className={`p-4 rounded-xl border text-left flex items-start gap-3 transition-all ${
                        deliveryType === 'pickup'
                          ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                          : 'border-neutral-200 dark:border-neutral-800 hover:border-neutral-300'
                      }`}
                    >
                      <Store className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <h4 className="font-bold text-xs text-neutral-900 dark:text-white">
                          Store Pickup
                        </h4>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          Ready in ~20-30 mins at counter. No wait.
                        </p>
                      </div>
                    </button>
                  )}

                  {isDeliverySupported && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeliveryType('delivery');
                        setPaymentMethod('cod');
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

          {/* Delivery Address (if Delivery) */}
          {hasAnyFulfillment && deliveryType === 'delivery' && isDeliverySupported && (
            <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-amber-500" /> Delivery Address
                </h3>
                {user?.addresses && user.addresses.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {user.addresses.map((addr, idx) => (
                      <button
                        key={addr._id || idx}
                        type="button"
                        onClick={() => {
                          setSelectedAddressId(addr._id || null);
                          setCustomerName(addr.fullName || user?.name || '');
                          setPhone(addr.phone || user?.phone || '');
                          setStreet(formatStreetLine(addr));
                          setCity(addr.city);
                          setState(addr.state || '');
                          setPostalCode(addr.postalCode);
                          setLatitude(typeof addr.latitude === 'number' ? addr.latitude : null);
                          setLongitude(typeof addr.longitude === 'number' ? addr.longitude : null);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          selectedAddressId && selectedAddressId === addr._id
                            ? 'bg-amber-500 text-neutral-950 border-amber-500'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800 hover:bg-amber-100'
                        }`}
                      >
                        Use {addr.addressType || addr.label || 'Saved'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Street Address & Apartment / Suite
                  </label>
                  <input
                    type="text"
                    required
                    value={street}
                    onChange={e => {
                      setSelectedAddressId(null);
                      setStreet(e.target.value);
                    }}
                    placeholder="Street address, building, suite..."
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      City
                    </label>
                    <input
                      type="text"
                      required
                      value={city}
                      onChange={e => {
                        setSelectedAddressId(null);
                        setCity(e.target.value);
                      }}
                      placeholder="e.g. Coimbatore"
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      State
                    </label>
                    <input
                      type="text"
                      required
                      value={state}
                      onChange={e => {
                        setSelectedAddressId(null);
                        setState(e.target.value);
                      }}
                      placeholder="e.g. Tamil Nadu"
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Postal Code
                    </label>
                    <input
                      type="text"
                      required
                      value={postalCode}
                      onChange={e => {
                        setSelectedAddressId(null);
                        setPostalCode(e.target.value);
                      }}
                      placeholder="e.g. 641 001"
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>

                {/* Coordinate Pin Helper for Radius / Distance Zones */}
                <div className="pt-2 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const coords = await getUserCurrentLocation(4000);
                          if (coords) {
                            setLatitude(coords.latitude);
                            setLongitude(coords.longitude);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-200"
                      >
                        <Compass className="w-3 h-3 text-amber-500" /> Use Current Location
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPinMap(prev => !prev)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300"
                      >
                        <MapPin className="w-3 h-3 text-amber-500" />
                        {showPinMap ? 'Hide Map Picker' : 'Pin on Map'}
                      </button>
                    </div>
                    {latitude !== null && longitude !== null && (
                      <span className="font-mono text-neutral-500">
                        Pin: [{latitude.toFixed(4)}, {longitude.toFixed(4)}]
                      </span>
                    )}
                  </div>

                  {showPinMap && (
                    <DeliveryZoneMap
                      centerLatitude={business?.latitude ?? latitude ?? 11.0168}
                      centerLongitude={business?.longitude ?? longitude ?? 76.9558}
                      storeName={business?.name || 'Store'}
                      pinCoordinates={
                        latitude !== null && longitude !== null
                          ? { latitude, longitude }
                          : null
                      }
                      onPickCoordinates={(lat, lng) => {
                        setLatitude(lat);
                        setLongitude(lng);
                      }}
                      height="200px"
                    />
                  )}
                </div>

                {/* Live Delivery Coverage & Fee Feedback */}
                {checkingDelivery ? (
                  <p className="text-[11px] text-neutral-400">
                    Checking store delivery zone &amp; charges...
                  </p>
                ) : deliveryEval ? (
                  deliveryEval.deliverable ? (
                    <div
                      className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                        deliveryEval.meetsMinOrder
                          ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200'
                          : 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-900/50 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          {deliveryEval.matchedZone
                            ? `Zone Matched: ${deliveryEval.matchedZone.name}`
                            : 'Local Delivery Covered'}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px]">
                          <Clock className="w-3.5 h-3.5" />
                          {deliveryEval.estimatedDeliveryTime}
                        </span>
                      </div>
                      <p className="text-[11px] opacity-90">{deliveryEval.ruleDescription}</p>
                      {deliveryEval.amountToFreeDelivery !== null &&
                        deliveryEval.amountToFreeDelivery > 0 && (
                          <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                            Add {formatCurrency(deliveryEval.amountToFreeDelivery)} more to unlock FREE delivery!
                          </p>
                        )}
                      {!deliveryEval.meetsMinOrder && (
                        <p className="text-[11px] font-bold text-red-600 dark:text-red-400">
                          Minimum order required: {formatCurrency(deliveryEval.effectiveMinOrder)} (add{' '}
                          {formatCurrency(deliveryEval.shortfallForMinOrder)} more)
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
                ) : null}
              </div>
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

            <div className="space-y-2">
              {deliveryType === 'delivery' ? (
                <label className="flex items-center gap-3 p-3 rounded-xl border border-amber-500 bg-amber-50/50 dark:bg-amber-950/20 cursor-pointer">
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'cod'}
                    onChange={() => setPaymentMethod('cod')}
                    className="text-amber-500 focus:ring-amber-500"
                  />
                  <div>
                    <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                      Cash on Delivery (COD)
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Pay cash or contactless card when your order arrives.
                    </span>
                  </div>
                </label>
              ) : (
                <label className="flex items-center gap-3 p-3 rounded-xl border border-amber-500 bg-amber-50/50 dark:bg-amber-950/20 cursor-pointer">
                  <input
                    type="radio"
                    name="paymentMethod"
                    checked={paymentMethod === 'pay_at_store'}
                    onChange={() => setPaymentMethod('pay_at_store')}
                    className="text-amber-500 focus:ring-amber-500"
                  />
                  <div>
                    <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                      Pay at Store Counter
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Pay with cash, debit card, Apple Pay, or Google Pay upon pickup.
                    </span>
                  </div>
                </label>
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
                const fallbackUnitPrice = variant
                  ? variant.discountPrice !== null && variant.discountPrice !== undefined
                    ? variant.discountPrice
                    : variant.price
                  : product.discountPrice !== null && product.discountPrice !== undefined
                    ? product.discountPrice
                    : product.price;
                const price = quotedLine ? quotedLine.unitPrice : fallbackUnitPrice;
                const lineSubtotal = quotedLine
                  ? quotedLine.lineSubtotal
                  : Math.round(price * 100) * quantity / 100;
                const imageSrc = variant?.images?.[0] || product.images?.[0];
                const variantLabel = variant
                  ? Object.entries(variant.options || {})
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(' · ') || variant.name
                  : '';
                const hasInlineChange =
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
                          Qty: {quantity} × {formatCurrency(price)}
                          {hasInlineChange && (
                            <span className="ml-1.5 text-amber-600 dark:text-amber-400 font-semibold">
                              (was {formatCurrency(item.addedUnitPrice)})
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums shrink-0">
                      {formatCurrency(lineSubtotal)}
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
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-[11px]"
                  >
                    Accept Updated Total ({formatCurrency(computedPayableTotal)})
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
                  Item Subtotal{quoteLoading ? ' (verifying...)' : ''}
                </span>
                <span className="font-medium text-neutral-900 dark:text-neutral-100 tabular-nums">
                  {formatCurrency(effectiveSubtotal)}
                </span>
              </div>

              {effectiveDiscount > 0 && (
                <div className="flex justify-between items-center text-emerald-600 dark:text-emerald-400">
                  <span className="flex items-center gap-1.5">
                    <Tag className="w-3.5 h-3.5" />
                    <span>
                      {couponCode
                        ? `Coupon (${couponCode})`
                        : backendQuote?.appliedOfferTitle || appliedOfferTitle || 'Promotional Discount'}
                    </span>
                    {couponCode && (
                      <button
                        type="button"
                        onClick={removeCoupon}
                        className="text-[10px] underline text-neutral-400 hover:text-red-500 ml-1"
                      >
                        Remove
                      </button>
                    )}
                  </span>
                  <span className="font-medium tabular-nums">-{formatCurrency(effectiveDiscount)}</span>
                </div>
              )}

              <div className="flex justify-between">
                <span>
                  Delivery / Fulfilment Fee
                  {deliveryType === 'delivery' && deliveryEval?.matchedZone
                    ? ` (${deliveryEval.matchedZone.name})`
                    : ''}
                </span>
                {deliveryType === 'pickup' || activeDeliveryFee === 0 ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                    FREE
                    {deliveryType === 'delivery' && deliveryEval?.freeDeliveryApplied
                      ? ' (Unlocked)'
                      : ''}
                  </span>
                ) : (
                  <span className="font-semibold text-neutral-900 dark:text-white tabular-nums">
                    {formatCurrency(activeDeliveryFee)}
                  </span>
                )}
              </div>

              <div className="flex justify-between">
                <span>Applicable Taxes</span>
                <span className="tabular-nums font-medium text-neutral-900 dark:text-neutral-100">
                  {effectiveTaxConfigured
                    ? formatCurrency(effectiveTaxAmount)
                    : `${formatCurrency(0)} (Not configured)`}
                </span>
              </div>

              <div className="flex justify-between text-base font-bold text-neutral-900 dark:text-white pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <span>Confirmed Total Payable</span>
                <span className="tabular-nums">{formatCurrency(computedPayableTotal)}</span>
              </div>
            </div>

            {blockedByPickupMinOrder && deliveryEval && (
              <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                Minimum order for {business?.name} is {formatCurrency(deliveryEval.effectiveMinOrder)}. Add{' '}
                {formatCurrency(deliveryEval.shortfallForMinOrder)} more to place order.
              </p>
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
                blockedByDeliveryRule ||
                blockedByPickupMinOrder ||
                hasCartIssues ||
                needsExplicitPriceConfirm
              }
              className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loading ? (
                'Verifying & Placing Order...'
              ) : needsExplicitPriceConfirm ? (
                'Accept Updated Total Above to Continue'
              ) : (
                <>
                  Place Order ({formatCurrency(computedPayableTotal)}) <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            <div className="flex items-center justify-center gap-2 text-[11px] text-neutral-500 text-center pt-1">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Direct local fulfillment · Instant merchant confirmation</span>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
