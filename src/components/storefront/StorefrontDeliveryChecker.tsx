import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { Business, DeliveryEvaluation, UserAddress } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Truck,
  MapPin,
  Clock,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Store,
  Search,
} from 'lucide-react';

interface StorefrontDeliveryCheckerProps {
  business: Business;
}

export const StorefrontDeliveryChecker: React.FC<StorefrontDeliveryCheckerProps> = ({ business }) => {
  const { user } = useAuth();
  const savedAddresses: UserAddress[] = Array.isArray(user?.addresses) ? user!.addresses : [];

  const [mode, setMode] = useState<'saved' | 'custom'>(
    savedAddresses.length > 0 ? 'saved' : 'custom'
  );
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [postalCode, setPostalCode] = useState('');
  const [locality, setLocality] = useState('');
  const [city, setCity] = useState(business.city || '');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DeliveryEvaluation | null>(null);

  // Sync default saved address & reset state cleanly when merchant or user changes
  useEffect(() => {
    setResult(null);
    setError(null);
    setCity(business.city || '');

    if (savedAddresses.length > 0) {
      const def = savedAddresses.find(a => a.isDefault) || savedAddresses[0];
      setMode('saved');
      setSelectedAddressId(def?._id || '');
    } else {
      setMode('custom');
      setSelectedAddressId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [business._id, user?._id, savedAddresses.length]);

  const runCheck = useCallback(
    async (opts: { addressId?: string; customAddress?: Record<string, any> }) => {
      if (!business?._id || business.deliveryAvailable === false) return;

      setLoading(true);
      setError(null);

      const res = await api.getDeliveryEstimate({
        businessId: business._id,
        deliveryType: 'delivery',
        ...(opts.addressId ? { addressId: opts.addressId } : {}),
        ...(opts.customAddress ? { address: opts.customAddress } : {}),
      });

      setLoading(false);

      if (res.success && res.data) {
        setResult(res.data as DeliveryEvaluation);
      } else {
        setResult(null);
        setError(res.message || 'Unable to check delivery availability right now.');
      }
    },
    [business._id, business.deliveryAvailable]
  );

  // Auto-evaluate whenever a logged-in customer switches selected saved address or changes merchant
  useEffect(() => {
    if (business.deliveryAvailable === false) return;
    if (mode === 'saved' && selectedAddressId) {
      void runCheck({ addressId: selectedAddressId });
    }
  }, [business.deliveryAvailable, mode, selectedAddressId, runCheck]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPin = postalCode.trim();
    const cleanLoc = locality.trim();
    const cleanCity = city.trim();

    if (!cleanPin && !cleanLoc) {
      setError('Enter a PIN/postal code or area name to check delivery availability.');
      return;
    }

    await runCheck({
      customAddress: {
        postalCode: cleanPin,
        area: cleanLoc,
        street: cleanLoc || cleanCity,
        city: cleanCity,
      },
    });
  };

  if (business.deliveryAvailable === false) {
    return (
      <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 space-y-2.5 text-xs">
        <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
          <Truck className="w-4 h-4 text-neutral-400" /> Delivery Availability
        </h3>
        <p className="text-neutral-600 dark:text-neutral-400">
          {business.name} does not currently offer delivery.
          {business.pickupAvailable !== false && (
            <span className="block mt-1 font-semibold text-emerald-700 dark:text-emerald-300">
              In-Store Pickup is available at ₹0 delivery charge.
            </span>
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 space-y-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
            <Truck className="w-4 h-4 text-amber-500" /> Check Delivery &amp; Estimate
          </h3>
          <p className="text-[11px] text-neutral-500 mt-0.5">
            Verify zone coverage, approximate time window, and charges for your address
          </p>
        </div>

        {savedAddresses.length > 0 && (
          <div className="inline-flex rounded-lg border border-neutral-200 dark:border-neutral-700 p-0.5 bg-neutral-50 dark:bg-neutral-800 text-[10px] font-bold">
            <button
              type="button"
              onClick={() => {
                setMode('saved');
                setError(null);
              }}
              className={`px-2 py-1 rounded-md transition-colors ${
                mode === 'saved'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500'
              }`}
            >
              Saved Address
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('custom');
                setResult(null);
                setError(null);
              }}
              className={`px-2 py-1 rounded-md transition-colors ${
                mode === 'custom'
                  ? 'bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white shadow-xs'
                  : 'text-neutral-500'
              }`}
            >
              Enter PIN / Area
            </button>
          </div>
        )}
      </div>

      {mode === 'saved' && savedAddresses.length > 0 ? (
        <div className="space-y-2">
          <label
            htmlFor={`storefront-addr-${business._id}`}
            className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400"
          >
            Your Saved Delivery Address
          </label>
          <select
            id={`storefront-addr-${business._id}`}
            value={selectedAddressId}
            onChange={e => setSelectedAddressId(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
          >
            {savedAddresses.map(addr => (
              <option key={addr._id} value={addr._id}>
                {addr.label || addr.addressType} — {[addr.area || addr.street, addr.city, addr.postalCode]
                  .filter(Boolean)
                  .join(', ')}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <form onSubmit={handleManualSubmit} className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={postalCode}
              onChange={e => setPostalCode(e.target.value)}
              placeholder="PIN / Postal code (e.g. 560001)"
              aria-label="PIN or Postal code"
              className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
            <input
              type="text"
              value={locality}
              onChange={e => setLocality(e.target.value)}
              placeholder="Locality / Area (optional)"
              aria-label="Locality or Area"
              className="px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            {loading ? 'Checking...' : 'Check Delivery Availability'}
          </button>
        </form>
      )}

      {loading && mode === 'saved' && (
        <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 text-neutral-500 flex items-center gap-2 text-[11px]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
          Checking zone availability &amp; estimated delivery time...
        </div>
      )}

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 flex items-start gap-2 text-[11px]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {!loading && result && (
        result.deliverable ? (
          <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {result.matchedZone
                  ? `Delivers via ${result.matchedZone.name}`
                  : 'Local Delivery Available'}
              </span>
              <span className="text-[11px]">
                Fee: {result.finalDeliveryFee === 0 ? 'FREE' : formatCurrency(result.finalDeliveryFee)}
              </span>
            </div>

            {result.matchedBy && (
              <p className="text-[11px] flex items-center gap-1 opacity-90">
                <MapPin className="w-3 h-3 shrink-0" />
                Matched by: <strong>{result.matchedBy}</strong>
              </p>
            )}

            <div className="pt-1 border-t border-emerald-200/70 dark:border-emerald-900/40 space-y-0.5">
              <p className="text-[11px] font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>{result.estimateDisplay || 'Delivery time estimate not configured'}</span>
              </p>
              {result.estimateDisclaimer && (
                <p className="text-[10px] opacity-85 leading-relaxed">
                  {result.estimateDisclaimer}
                </p>
              )}
            </div>

            {result.freeDeliveryThreshold !== null && result.freeDeliveryThreshold !== undefined && (
              <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Free delivery on orders ≥ {formatCurrency(result.freeDeliveryThreshold)}
                {result.effectiveMinOrder > 0
                  ? ` · Zone min order: ${formatCurrency(result.effectiveMinOrder)}`
                  : ''}
              </p>
            )}
          </div>
        ) : (
          <div className="p-3.5 rounded-xl bg-red-50/80 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 space-y-1.5">
            <div className="flex items-start gap-2 font-semibold text-[11px]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{result.message}</span>
            </div>
            {business.pickupAvailable !== false && (
              <p className="text-[10px] text-neutral-700 dark:text-neutral-300 flex items-center gap-1 pt-1">
                <Store className="w-3 h-3 text-amber-500 shrink-0" />
                <span>In-Store Pickup remains available for {business.name} (₹0 fee).</span>
              </p>
            )}
          </div>
        )
      )}
    </div>
  );
};
