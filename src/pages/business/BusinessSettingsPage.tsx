import React, { useCallback, useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import MessagingPreferencesCard from '../../components/notifications/MessagingPreferencesCard.js';
import { Business, DeliveryPersonnelMember } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Settings,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
  Truck,
  ArrowRight,
  Store,
  MapPin,
  Clock,
  Users,
  UserPlus,
  Phone,
  Mail,
} from 'lucide-react';
import {
  formatPickupLocationAddress,
  getTodayOpeningHoursLabel,
} from '../../utils/pickupDisplay.js';

export const BusinessSettingsPage: React.FC = () => {
  const { business, setBusiness } = useOutletContext<{
    business: Business;
    setBusiness: (b: Business) => void;
  }>();

  const [minOrderAmount, setMinOrderAmount] = useState(String(business.minOrderAmount ?? 0));
  const [timezone, setTimezone] = useState(business.timezone || 'Asia/Kolkata');
  const [deliveryAvailable, setDeliveryAvailable] = useState(business.deliveryAvailable !== false);
  const [deliveryInstructions, setDeliveryInstructions] = useState(business.deliveryInstructions || '');
  const [pickupAvailable, setPickupAvailable] = useState(business.pickupAvailable !== false);
  const [pickupInstructions, setPickupInstructions] = useState(business.pickupInstructions || '');
  const [isOpen, setIsOpen] = useState(business.isOpen !== false);
  const [returnPolicy, setReturnPolicy] = useState(business.policies?.returnPolicy || '');
  const [cancellationPolicy, setCancellationPolicy] = useState(business.policies?.cancellationPolicy || '');
  const [deliveryInfo, setDeliveryInfo] = useState(business.policies?.deliveryInfo || '');
  const [codEnabled, setCodEnabled] = useState(business.paymentSettings?.codEnabled !== false);
  const [payAtStoreEnabled, setPayAtStoreEnabled] = useState(
    business.paymentSettings?.payAtStoreEnabled !== false
  );
  const [allowCodWithThirdParty, setAllowCodWithThirdParty] = useState(
    business.paymentSettings?.allowCodWithThirdParty !== false
  );
  const [maxCodOrderAmount, setMaxCodOrderAmount] = useState(
    business.paymentSettings?.maxCodOrderAmount != null
      ? String(business.paymentSettings.maxCodOrderAmount)
      : ''
  );
  const [codInstructions, setCodInstructions] = useState(
    business.paymentSettings?.codInstructions || ''
  );
  const [payAtStoreInstructions, setPayAtStoreInstructions] = useState(
    business.paymentSettings?.payAtStoreInstructions || ''
  );

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  const [staffList, setStaffList] = useState<DeliveryPersonnelMember[]>([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [addingStaff, setAddingStaff] = useState(false);
  const [updatingStaffId, setUpdatingStaffId] = useState<string | null>(null);
  const [staffNotice, setStaffNotice] = useState<{ text: string; error: boolean } | null>(null);

  const loadDeliveryPersonnel = useCallback(async () => {
    if (!business?._id) return;
    setStaffLoading(true);
    const res = await api.getDeliveryPersonnel(business._id);
    if (res.success && Array.isArray(res.data)) {
      setStaffList(res.data);
    }
    setStaffLoading(false);
  }, [business?._id]);

  useEffect(() => {
    setMinOrderAmount(String(business.minOrderAmount ?? 0));
    setTimezone(business.timezone || 'Asia/Kolkata');
    setDeliveryAvailable(business.deliveryAvailable !== false);
    setDeliveryInstructions(business.deliveryInstructions || '');
    setPickupAvailable(business.pickupAvailable !== false);
    setPickupInstructions(business.pickupInstructions || '');
    setIsOpen(business.isOpen !== false);
    setReturnPolicy(business.policies?.returnPolicy || '');
    setCancellationPolicy(business.policies?.cancellationPolicy || '');
    setDeliveryInfo(business.policies?.deliveryInfo || '');
    setCodEnabled(business.paymentSettings?.codEnabled !== false);
    setPayAtStoreEnabled(business.paymentSettings?.payAtStoreEnabled !== false);
    setAllowCodWithThirdParty(business.paymentSettings?.allowCodWithThirdParty !== false);
    setMaxCodOrderAmount(
      business.paymentSettings?.maxCodOrderAmount != null
        ? String(business.paymentSettings.maxCodOrderAmount)
        : ''
    );
    setCodInstructions(business.paymentSettings?.codInstructions || '');
    setPayAtStoreInstructions(business.paymentSettings?.payAtStoreInstructions || '');
    loadDeliveryPersonnel();
  }, [business, loadDeliveryPersonnel]);

  const savedMinOrderAmount = Number(business.minOrderAmount ?? 0);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);

    const trimmedMinOrder = minOrderAmount.trim();
    const parsedMinOrder = trimmedMinOrder === '' ? 0 : Number(trimmedMinOrder);
    if (!Number.isFinite(parsedMinOrder) || parsedMinOrder < 0) {
      setMessage({
        text: 'Minimum order amount must be a valid non-negative number (enter 0 for no minimum order).',
        error: true,
      });
      return;
    }

    const trimmedMaxCod = maxCodOrderAmount.trim();
    if (trimmedMaxCod !== '') {
      const parsedMaxCod = Number(trimmedMaxCod);
      if (!Number.isFinite(parsedMaxCod) || parsedMaxCod <= 0 || parsedMaxCod > 500000) {
        setMessage({
          text: 'Maximum COD order amount must be between ₹1 and ₹5,00,000, or left blank for no limit.',
          error: true,
        });
        return;
      }
    }

    setSaving(true);

    const res = await api.updateBusiness(business._id, {
      minOrderAmount: Math.round(parsedMinOrder * 100) / 100,
      timezone,
      deliveryAvailable,
      deliveryInstructions: deliveryInstructions.trim(),
      pickupAvailable,
      pickupInstructions: pickupInstructions.trim(),
      isOpen,
      paymentSettings: {
        codEnabled,
        payAtStoreEnabled,
        allowCodWithThirdParty,
        maxCodOrderAmount: maxCodOrderAmount.trim() ? Number(maxCodOrderAmount) : null,
        codInstructions: codInstructions.trim(),
        payAtStoreInstructions: payAtStoreInstructions.trim(),
      },
      policies: {
        returnPolicy: returnPolicy.trim(),
        cancellationPolicy: cancellationPolicy.trim(),
        deliveryInfo: deliveryInfo.trim(),
      },
    });

    setSaving(false);

    if (res.success && res.data) {
      setBusiness(res.data);
      setMinOrderAmount(String(res.data.minOrderAmount ?? 0));
      setMessage({ text: 'Store settings saved successfully!', error: false });
    } else {
      setMessage({ text: res.message || 'Failed to save settings.', error: true });
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
          Store Settings & Preferences
        </h1>
        <p className="text-xs text-neutral-500">
          Configure fulfillment methods, order thresholds, and operational flags
        </p>
      </div>

      {message && (
        <div
          className={`p-4 rounded-xl text-xs flex items-center gap-2 ${
            message.error
              ? 'bg-red-50 text-red-600 dark:bg-red-950/30'
              : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30'
          }`}
        >
          {message.error ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{message.text}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-xs">
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
            Operational Flags
          </h3>

          <div className="space-y-4">
            <label className="flex items-center justify-between p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <div>
                <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                  Storefront Accepting Orders
                </span>
                <span className="text-[11px] text-neutral-500">
                  When enabled, patrons can browse and place orders online.
                </span>
              </div>
              <input
                type="checkbox"
                checked={isOpen}
                onChange={e => setIsOpen(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>

            <label className="flex items-center justify-between p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <div>
                <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                  In-Store Pickup Option
                </span>
                <span className="text-[11px] text-neutral-500">
                  Allow patrons to collect items directly from your shop counter.
                </span>
              </div>
              <input
                type="checkbox"
                checked={pickupAvailable}
                onChange={e => setPickupAvailable(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>

            <label className="flex items-center justify-between p-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <div>
                <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                  Neighbourhood Local Delivery
                </span>
                <span className="text-[11px] text-neutral-500">
                  Offer direct doorstep delivery to addresses in your city.
                </span>
              </div>
              <input
                type="checkbox"
                checked={deliveryAvailable}
                onChange={e => setDeliveryAvailable(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>
          </div>

          {/* Dedicated Pickup Configuration & Instructions */}
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Store className="w-4 h-4 text-amber-500" />
                <span className="font-bold text-xs text-neutral-900 dark:text-white">
                  Store Pickup Location, Hours &amp; Instructions
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  pickupAvailable
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'
                }`}
              >
                {pickupAvailable ? 'Pickup Enabled' : 'Pickup Disabled'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
              <div className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 space-y-1">
                <span className="font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-amber-500" /> Pickup Address (Registered Location)
                </span>
                <p className="text-neutral-600 dark:text-neutral-400">
                  {formatPickupLocationAddress(business) || 'Registered store address not configured'}
                </p>
                <Link
                  to="/business/profile"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline pt-0.5"
                >
                  Edit address in Store Profile <ArrowRight className="w-3 h-3" />
                </Link>
              </div>

              <div className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 space-y-1">
                <span className="font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-amber-500" /> Pickup Hours (Store Schedule)
                </span>
                <p className="text-neutral-600 dark:text-neutral-400">
                  Today ({getTodayOpeningHoursLabel(business.openingHours).dayLabel}):{' '}
                  <strong>{getTodayOpeningHoursLabel(business.openingHours).scheduleLabel}</strong>
                </p>
                <Link
                  to="/business/profile"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline pt-0.5"
                >
                  Edit weekly hours in Store Profile <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>

            <div>
              <label
                htmlFor="pickup-instructions"
                className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1"
              >
                Customer Pickup Instructions
              </label>
              <textarea
                id="pickup-instructions"
                rows={2}
                maxLength={1000}
                value={pickupInstructions}
                onChange={e => setPickupInstructions(e.target.value)}
                placeholder="e.g. Collect from the quick-pickup counter near the front desk with your Order ID."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
              <p className="text-[11px] text-neutral-400 mt-1">
                Displayed to customers at checkout, on your storefront, and on active pickup orders.
              </p>
            </div>
          </div>

          {/* Dedicated Merchant-Managed Delivery Dispatch & Instructions */}
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-amber-500" />
                <span className="font-bold text-xs text-neutral-900 dark:text-white">
                  Merchant-Managed Delivery Dispatch &amp; Instructions
                </span>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  deliveryAvailable
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'
                }`}
              >
                {deliveryAvailable ? 'Delivery Enabled' : 'Delivery Disabled'}
              </span>
            </div>

            <div className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 space-y-1 text-[11px]">
              <span className="font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-amber-500" /> Dispatch Location (Registered Store Address)
              </span>
              <p className="text-neutral-600 dark:text-neutral-400">
                {formatPickupLocationAddress(business) || 'Registered store address not configured'}
              </p>
              <Link
                to="/business/profile"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline pt-0.5"
              >
                Edit dispatch address in Store Profile <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            <div>
              <label
                htmlFor="delivery-instructions"
                className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1"
              >
                Customer Delivery Instructions
              </label>
              <textarea
                id="delivery-instructions"
                rows={2}
                maxLength={1000}
                value={deliveryInstructions}
                onChange={e => setDeliveryInstructions(e.target.value)}
                placeholder="e.g. Store staff delivers directly to your doorstep; please keep exact COD amount ready if applicable."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
              <p className="text-[11px] text-neutral-400 mt-1">
                Shown to customers at checkout, on your storefront, and on active delivery orders.
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="business-min-order-amount"
                  className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300"
                >
                  Minimum Order Amount (₹)
                </label>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    savedMinOrderAmount > 0
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                      : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300'
                  }`}
                >
                  {savedMinOrderAmount > 0
                    ? `Current: ${formatCurrency(savedMinOrderAmount)}`
                    : 'Current: No minimum (₹0)'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="business-min-order-amount"
                  type="number"
                  min="0"
                  step="0.01"
                  value={minOrderAmount}
                  onChange={e => setMinOrderAmount(e.target.value)}
                  className="w-48 p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
                {Number(minOrderAmount || 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => setMinOrderAmount('0')}
                    className="px-2.5 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                  >
                    Set ₹0
                  </button>
                )}
              </div>
              <p className="text-[11px] text-neutral-400 mt-1.5 leading-relaxed">
                Checked against the discounted merchandise subtotal (after offers/coupons), excluding delivery charges. Set to 0 for no minimum order requirement.
              </p>
            </div>

          {/* Offline Payment Settings (COD & Pay at Store) */}
          <div className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 space-y-3">
            <div>
              <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                Cash on Delivery (COD) &amp; Pay-at-Store Preferences
              </span>
              <p className="text-[11px] text-neutral-500 mt-0.5">
                Control which offline payment methods customers can choose at checkout based on their selected fulfilment option.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-start justify-between gap-2 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                    Accept Cash on Delivery (COD)
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    Allow cash collection at doorstep on delivery orders.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={codEnabled}
                  onChange={e => setCodEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500 mt-0.5"
                />
              </label>

              <label className="flex items-start justify-between gap-2 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                    Accept Pay at Store
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    Allow counter payment at pickup time.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={payAtStoreEnabled}
                  onChange={e => setPayAtStoreEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500 mt-0.5"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
              <label className="flex items-start justify-between gap-2 p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 cursor-pointer">
                <div>
                  <span className="font-bold text-xs text-neutral-900 dark:text-white block">
                    Allow COD on Third-Party Courier
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    Uncheck to require online payment when dispatched via third-party partners.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={allowCodWithThirdParty}
                  onChange={e => setAllowCodWithThirdParty(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500 mt-0.5"
                />
              </label>

              <div className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-1">
                <label className="block text-xs font-bold text-neutral-900 dark:text-white">
                  Max COD Order Limit (₹, Optional)
                </label>
                <input
                  type="number"
                  min="1"
                  max="500000"
                  step="1"
                  value={maxCodOrderAmount}
                  onChange={e => setMaxCodOrderAmount(e.target.value)}
                  placeholder="No cap (leave blank)"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
                <span className="text-[10px] text-neutral-400 block">
                  Orders above this total will disallow COD at checkout.
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Customer COD Instructions (Optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={codInstructions}
                  onChange={e => setCodInstructions(e.target.value)}
                  placeholder="e.g. Please keep exact change ready or pay via UPI at doorstep."
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Pay-at-Store Counter Instructions (Optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={500}
                  value={payAtStoreInstructions}
                  onChange={e => setPayAtStoreInstructions(e.target.value)}
                  placeholder="e.g. Present Order ID at Billing Desk 1 before picking up."
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
              Store Reporting Timezone
            </label>
              <select
                value={timezone}
                onChange={e => setTimezone(e.target.value)}
                className="w-full max-w-xs p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              >
                <option value="Asia/Kolkata">Asia/Kolkata (IST, UTC+05:30)</option>
                <option value="UTC">UTC</option>
                <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
                <option value="Europe/London">Europe/London</option>
                <option value="America/New_York">America/New_York</option>
                <option value="America/Los_Angeles">America/Los_Angeles</option>
                <option value="Australia/Sydney">Australia/Sydney</option>
              </select>
              <p className="text-[11px] text-neutral-400 mt-1">
                Used for analytics date filters and daily/monthly sales rollups.
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-3 bg-amber-50/50 dark:bg-amber-950/10 p-4 rounded-2xl border border-amber-200/70 dark:border-amber-900/40">
            <div className="space-y-0.5">
              <span className="font-bold text-xs text-neutral-900 dark:text-white flex items-center gap-1.5">
                <Truck className="w-4 h-4 text-amber-500" />
                Delivery Zones, Distance Fees &amp; Free Thresholds
              </span>
              <span className="text-[11px] text-neutral-500 block">
                Manage PIN codes, local areas, km radius rings, and per-zone delivery pricing.
              </span>
            </div>
            <Link
              to="/business/delivery"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs transition-colors"
            >
              Manage Delivery Zones <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-4 shadow-xs">
          <div>
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
              Public Storefront Policies (Optional)
            </h3>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Displayed verbatim in your storefront About &amp; Policies section when specified.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Return &amp; Exchange Policy
              </label>
              <textarea
                rows={2}
                value={returnPolicy}
                onChange={e => setReturnPolicy(e.target.value)}
                placeholder="e.g. Sealed items may be exchanged within 7 days with receipt."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Order Cancellation Policy
              </label>
              <textarea
                rows={2}
                value={cancellationPolicy}
                onChange={e => setCancellationPolicy(e.target.value)}
                placeholder="e.g. Custom cake orders cannot be cancelled once preparation begins."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Delivery &amp; Pickup Instructions
              </label>
              <textarea
                rows={2}
                value={deliveryInfo}
                onChange={e => setDeliveryInfo(e.target.value)}
                placeholder="e.g. Same-day evening deliveries within 5 km for orders placed before 3 PM."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-md transition-colors disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </form>

      {/* Store SMS & WhatsApp Order Alerts Consent */}
      <MessagingPreferencesCard
        mode="merchant"
        businessId={business._id}
        businessName={business.name}
        externalPhoneHint={business.phone}
      />

      {/* Delivery Personnel Team Management */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-500" />
              Delivery Personnel Team
            </h3>
            <p className="text-[11px] text-neutral-500 mt-0.5">
              Register and manage internal delivery staff who can be assigned to delivery orders for {business.name}.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px] font-bold text-neutral-700 dark:text-neutral-300">
            {staffList.filter(s => s.status === 'active').length} Active
          </span>
        </div>

        {staffNotice && (
          <div
            className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
              staffNotice.error
                ? 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
            }`}
          >
            {staffNotice.error ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{staffNotice.text}</span>
          </div>
        )}

        {business.status !== 'active' ? (
          <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-xs text-amber-900 dark:text-amber-200">
            Delivery personnel management becomes available once your storefront is approved and active.
          </div>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setStaffNotice(null);
              setAddingStaff(true);
              const res = await api.createDeliveryPerson(business._id, {
                name: staffName.trim(),
                email: staffEmail.trim(),
                phone: staffPhone.trim(),
                password: staffPassword,
              });
              setAddingStaff(false);
              if (res.success && res.data) {
                setStaffList(prev => [res.data, ...prev]);
                setStaffName('');
                setStaffEmail('');
                setStaffPhone('');
                setStaffPassword('');
                setStaffNotice({ text: res.message || 'Delivery person added.', error: false });
              } else {
                setStaffNotice({ text: res.message || 'Failed to add delivery person.', error: true });
              }
            }}
            className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-800/40 space-y-3"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-neutral-900 dark:text-white">
              <UserPlus className="w-3.5 h-3.5 text-amber-500" />
              Add Delivery Person Account
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="text"
                required
                minLength={2}
                placeholder="Full name"
                value={staffName}
                onChange={e => setStaffName(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
              <input
                type="email"
                required
                placeholder="Staff email"
                value={staffEmail}
                onChange={e => setStaffEmail(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
              <input
                type="tel"
                required
                placeholder="Contact phone"
                value={staffPhone}
                onChange={e => setStaffPhone(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
              <input
                type="password"
                required
                minLength={6}
                placeholder="Initial password (min 6)"
                value={staffPassword}
                onChange={e => setStaffPassword(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={addingStaff}
                className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs hover:opacity-90 disabled:opacity-50"
              >
                {addingStaff ? 'Adding Staff...' : 'Add Delivery Person'}
              </button>
            </div>
          </form>
        )}

        {staffLoading ? (
          <p className="text-xs text-neutral-500">Loading delivery personnel...</p>
        ) : staffList.length === 0 ? (
          <p className="text-xs text-neutral-500">
            No delivery personnel added yet. Add staff above to assign orders for dispatch, or update delivery status directly from Orders.
          </p>
        ) : (
          <div className="space-y-2.5">
            {staffList.map(member => (
              <div
                key={member._id}
                className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/40 dark:bg-neutral-800/30"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-neutral-900 dark:text-white">{member.name}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        member.status === 'active'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      {member.status === 'active' ? 'Active' : 'Disabled'}
                    </span>
                    {typeof member.activeAssignedOrdersCount === 'number' && member.activeAssignedOrdersCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300 text-[10px] font-semibold">
                        {member.activeAssignedOrdersCount} active delivery{member.activeAssignedOrdersCount === 1 ? '' : ' orders'}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-500">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="w-3 h-3" /> {member.email}
                    </span>
                    {member.phone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3" /> {member.phone}
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={updatingStaffId === member._id}
                  onClick={async () => {
                    const nextStatus = member.status === 'active' ? 'disabled' : 'active';
                    setUpdatingStaffId(member._id);
                    setStaffNotice(null);
                    const res = await api.updateDeliveryPerson(business._id, member._id, {
                      status: nextStatus,
                    });
                    setUpdatingStaffId(null);
                    if (res.success && res.data) {
                      setStaffList(prev =>
                        prev.map(s => (s._id === member._id ? { ...s, status: res.data.status } : s))
                      );
                      setStaffNotice({
                        text: `${member.name} marked ${nextStatus}.`,
                        error: false,
                      });
                    } else {
                      setStaffNotice({
                        text: res.message || 'Failed to update staff status.',
                        error: true,
                      });
                    }
                  }}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors disabled:opacity-50 ${
                    member.status === 'active'
                      ? 'border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      : 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                  }`}
                >
                  {updatingStaffId === member._id
                    ? 'Updating...'
                    : member.status === 'active'
                      ? 'Disable'
                      : 'Activate'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
