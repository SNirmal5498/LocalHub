import React, { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import { Business } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { Settings, CheckCircle2, AlertCircle, ShieldAlert, Truck, ArrowRight } from 'lucide-react';

export const BusinessSettingsPage: React.FC = () => {
  const { business, setBusiness } = useOutletContext<{
    business: Business;
    setBusiness: (b: Business) => void;
  }>();

  const [minOrderAmount, setMinOrderAmount] = useState(String(business.minOrderAmount ?? 0));
  const [timezone, setTimezone] = useState(business.timezone || 'Asia/Kolkata');
  const [deliveryAvailable, setDeliveryAvailable] = useState(business.deliveryAvailable !== false);
  const [pickupAvailable, setPickupAvailable] = useState(business.pickupAvailable !== false);
  const [isOpen, setIsOpen] = useState(business.isOpen !== false);
  const [returnPolicy, setReturnPolicy] = useState(business.policies?.returnPolicy || '');
  const [cancellationPolicy, setCancellationPolicy] = useState(business.policies?.cancellationPolicy || '');
  const [deliveryInfo, setDeliveryInfo] = useState(business.policies?.deliveryInfo || '');

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    setMinOrderAmount(String(business.minOrderAmount ?? 0));
    setTimezone(business.timezone || 'Asia/Kolkata');
    setDeliveryAvailable(business.deliveryAvailable !== false);
    setPickupAvailable(business.pickupAvailable !== false);
    setIsOpen(business.isOpen !== false);
    setReturnPolicy(business.policies?.returnPolicy || '');
    setCancellationPolicy(business.policies?.cancellationPolicy || '');
    setDeliveryInfo(business.policies?.deliveryInfo || '');
  }, [business]);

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

    setSaving(true);

    const res = await api.updateBusiness(business._id, {
      minOrderAmount: Math.round(parsedMinOrder * 100) / 100,
      timezone,
      deliveryAvailable,
      pickupAvailable,
      isOpen,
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
    </div>
  );
};
