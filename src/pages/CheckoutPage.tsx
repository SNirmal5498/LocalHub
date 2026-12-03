import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useCart } from '../context/CartContext.js';
import { useAuth } from '../context/AuthContext.js';
import { api } from '../services/api.js';
import { Business } from '../types/index.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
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
} from 'lucide-react';
import { formatCurrency } from '../utils/currency.js';

export const CheckoutPage: React.FC = () => {
  const { items, businessId, businessName, subtotal, discount, couponCode, total, clearCart } = useCart();
  const { user } = useAuth();
  const navigate = useNavigate();

  const defaultAddr =
    user?.addresses?.find(a => a.isDefault) || user?.addresses?.[0] || null;

  const formatStreetLine = (addr: NonNullable<typeof defaultAddr>) => {
    const base = [addr.houseNumber, addr.street].filter(Boolean).join(', ');
    return addr.landmark ? `${base} (Near ${addr.landmark})` : base;
  };

  const [deliveryType, setDeliveryType] = useState<'delivery' | 'pickup'>('pickup');
  const [customerName, setCustomerName] = useState(defaultAddr?.fullName || user?.name || '');
  const [phone, setPhone] = useState(defaultAddr?.phone || user?.phone || '');
  const [street, setStreet] = useState(defaultAddr ? formatStreetLine(defaultAddr) : '');
  const [city, setCity] = useState(defaultAddr?.city || '');
  const [state, setState] = useState(defaultAddr?.state || '');
  const [postalCode, setPostalCode] = useState(defaultAddr?.postalCode || '');
  const [notes, setNotes] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cod' | 'pay_at_store'>('pay_at_store');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [businessLoading, setBusinessLoading] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadBusiness() {
      if (!businessId) {
        setBusiness(null);
        return;
      }
      setBusinessLoading(true);
      const res = await api.getBusinessById(businessId);
      if (!active) return;
      setBusinessLoading(false);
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

    setLoading(true);
    setError(null);

    const orderPayload = {
      businessId,
      items: items.map(item => ({
        productId: item.product._id,
        variantId: item.variant?._id || null,
        name: item.product.name,
        quantity: item.quantity,
      })),
      deliveryType,
      deliveryAddress:
        deliveryType === 'delivery'
          ? {
              street: street.trim(),
              city: city.trim(),
              state: state.trim(),
              postalCode: postalCode.trim(),
            }
          : null,
      phone: phone.trim(),
      notes: notes.trim(),
      paymentMethod,
      couponCode: couponCode || null,
    };

    const res = await api.createOrder(orderPayload);
    setLoading(false);

    if (res.success && res.data) {
      clearCart();
      navigate(`/order-success/${res.data._id}`);
    } else {
      setError(res.message || 'Failed to place order.');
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
                          setCustomerName(addr.fullName || user?.name || '');
                          setPhone(addr.phone || user?.phone || '');
                          setStreet(formatStreetLine(addr));
                          setCity(addr.city);
                          setState(addr.state || '');
                          setPostalCode(addr.postalCode);
                        }}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-100"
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
                    onChange={e => setStreet(e.target.value)}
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
                      onChange={e => setCity(e.target.value)}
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
                      onChange={e => setState(e.target.value)}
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
                      onChange={e => setPostalCode(e.target.value)}
                      placeholder="e.g. 641 001"
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>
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
                const price = variant
                  ? variant.discountPrice !== null && variant.discountPrice !== undefined
                    ? variant.discountPrice
                    : variant.price
                  : product.discountPrice !== null && product.discountPrice !== undefined
                    ? product.discountPrice
                    : product.price;
                const itemKey = variant ? `${product._id}::${variant._id}` : product._id;
                const imageSrc = variant?.images?.[0] || product.images?.[0];
                const variantLabel = variant
                  ? Object.entries(variant.options || {})
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(' · ') || variant.name
                  : '';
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
                          {product.name}
                        </h4>
                        {variantLabel && (
                          <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400 truncate">
                            {variantLabel}
                          </p>
                        )}
                        <p className="text-[11px] text-neutral-400">
                          Qty: {quantity} × {formatCurrency(price)}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-bold text-neutral-900 dark:text-white tabular-nums shrink-0">
                      {formatCurrency(price * quantity)}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Calculations */}
            <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2 text-xs text-neutral-600 dark:text-neutral-400">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-medium text-neutral-900 dark:text-neutral-100 tabular-nums">
                  {formatCurrency(subtotal)}
                </span>
              </div>

              {discount > 0 && (
                <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                  <span className="flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5" /> Coupon ({couponCode})
                  </span>
                  <span className="font-medium tabular-nums">-{formatCurrency(discount)}</span>
                </div>
              )}

              <div className="flex justify-between">
                <span>Fulfillment Fee</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">FREE</span>
              </div>

              <div className="flex justify-between text-base font-bold text-neutral-900 dark:text-white pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <span>Total Due</span>
                <span className="tabular-nums">{formatCurrency(total)}</span>
              </div>
            </div>

            {/* Place Order CTA */}
            <button
              type="submit"
              disabled={loading || businessLoading || !hasAnyFulfillment || !isBusinessActive}
              className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {loading ? (
                'Processing Order...'
              ) : (
                <>
                  Place Order <ArrowRight className="w-4 h-4" />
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
