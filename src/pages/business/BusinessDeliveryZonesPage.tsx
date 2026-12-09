import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import { Business, DeliveryEvaluation, DeliveryProviderConfigStatus, DeliveryZone } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { DeliveryZoneMap } from '../../components/business/DeliveryZoneMap.js';
import { DeliveryZoneFormModal } from '../../components/business/DeliveryZoneFormModal.js';
import {
  Truck,
  Plus,
  Edit2,
  Trash2,
  AlertCircle,
  CheckCircle2,
  MapPin,
  Clock,
  ShieldCheck,
  Users,
  Power,
  X,
  Compass,
  Hash,
  Search,
} from 'lucide-react';

interface MerchantZoneOverview {
  businessId: string;
  businessName: string;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  minOrderAmount: number;
  storeCoordinates: { latitude: number; longitude: number } | null;
  deliveryConfig: {
    enforceZones: boolean;
    thirdPartyDeliveryEnabled?: boolean;
    defaultDeliveryFee: number;
    freeDeliveryThreshold: number | null;
    estimatedTimeMin: number | null;
    estimatedTimeMax: number | null;
  };
  summary: {
    totalZones: number;
    activeZones: number;
    inactiveZones: number;
    totalZoneOrders: number;
  };
  zones: DeliveryZone[];
}

export const BusinessDeliveryZonesPage: React.FC = () => {
  const { business, setBusiness } = useOutletContext<{
    business: Business;
    setBusiness: (b: Business) => void;
  }>();

  const [overview, setOverview] = useState<MerchantZoneOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Store delivery settings form
  const [deliveryAvailable, setDeliveryAvailable] = useState(business.deliveryAvailable !== false);
  const [pickupAvailable, setPickupAvailable] = useState(business.pickupAvailable !== false);
  const [enforceZones, setEnforceZones] = useState(Boolean(business.deliveryConfig?.enforceZones));
  const [thirdPartyDeliveryEnabled, setThirdPartyDeliveryEnabled] = useState(
    Boolean(business.deliveryConfig?.thirdPartyDeliveryEnabled)
  );
  const [providerConfigStatus, setProviderConfigStatus] = useState<DeliveryProviderConfigStatus | null>(null);
  const [providerStatusLoading, setProviderStatusLoading] = useState(true);
  const [defaultDeliveryFee, setDefaultDeliveryFee] = useState(
    String(business.deliveryConfig?.defaultDeliveryFee ?? 0)
  );
  const [defaultFreeThreshold, setDefaultFreeThreshold] = useState(
    business.deliveryConfig?.freeDeliveryThreshold !== null &&
      business.deliveryConfig?.freeDeliveryThreshold !== undefined
      ? String(business.deliveryConfig.freeDeliveryThreshold)
      : ''
  );
  const [fallbackEstMin, setFallbackEstMin] = useState(
    typeof business.deliveryConfig?.estimatedTimeMin === 'number'
      ? String(business.deliveryConfig.estimatedTimeMin)
      : ''
  );
  const [fallbackEstMax, setFallbackEstMax] = useState(
    typeof business.deliveryConfig?.estimatedTimeMax === 'number'
      ? String(business.deliveryConfig.estimatedTimeMax)
      : ''
  );
  const [minOrderAmount, setMinOrderAmount] = useState(String(business.minOrderAmount ?? 0));
  const [savingConfig, setSavingConfig] = useState(false);

  // Modal & delete confirmation state
  const [formOpen, setFormOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<DeliveryZone | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeliveryZone | null>(null);

  // Zone orders & customers modal state
  const [ordersModalZone, setOrdersModalZone] = useState<DeliveryZone | null>(null);
  const [zoneOrdersLoading, setZoneOrdersLoading] = useState(false);
  const [zoneOrdersData, setZoneOrdersData] = useState<{
    orders: any[];
    customers: any[];
  } | null>(null);

  // Delivery simulator state
  const [simPin, setSimPin] = useState(business.postalCode || '');
  const [simStreet, setSimStreet] = useState('');
  const [simCity, setSimCity] = useState(business.city || '');
  const [simSubtotal, setSimSubtotal] = useState('350');
  const [simLat, setSimLat] = useState('');
  const [simLng, setSimLng] = useState('');
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<DeliveryEvaluation | null>(null);

  const loadZones = useCallback(async () => {
    if (!business?._id) return;
    setLoading(true);
    setError(null);
    const res = await api.getMerchantDeliveryZones(business._id);
    if (res.success && res.data) {
      const data = res.data as MerchantZoneOverview;
      setOverview(data);
      setDeliveryAvailable(data.deliveryAvailable);
      setPickupAvailable(data.pickupAvailable);
      setEnforceZones(data.deliveryConfig.enforceZones);
      setThirdPartyDeliveryEnabled(Boolean(data.deliveryConfig.thirdPartyDeliveryEnabled));
      setDefaultDeliveryFee(String(data.deliveryConfig.defaultDeliveryFee ?? 0));
      setDefaultFreeThreshold(
        data.deliveryConfig.freeDeliveryThreshold !== null &&
          data.deliveryConfig.freeDeliveryThreshold !== undefined
          ? String(data.deliveryConfig.freeDeliveryThreshold)
          : ''
      );
      setFallbackEstMin(
        typeof data.deliveryConfig.estimatedTimeMin === 'number'
          ? String(data.deliveryConfig.estimatedTimeMin)
          : ''
      );
      setFallbackEstMax(
        typeof data.deliveryConfig.estimatedTimeMax === 'number'
          ? String(data.deliveryConfig.estimatedTimeMax)
          : ''
      );
      setMinOrderAmount(String(data.minOrderAmount ?? 0));
    } else {
      setError(res.message || 'Failed to load delivery zones.');
    }
    setLoading(false);
  }, [business?._id]);

  useEffect(() => {
    loadZones();
  }, [loadZones]);

  useEffect(() => {
    let active = true;
    async function loadProviderConfig() {
      setProviderStatusLoading(true);
      const res = await api.getDeliveryProviderConfigStatus();
      if (!active) return;
      if (res.success && res.data) {
        setProviderConfigStatus(res.data as DeliveryProviderConfigStatus);
      }
      setProviderStatusLoading(false);
    }
    loadProviderConfig();
    return () => {
      active = false;
    };
  }, []);

  const handleSaveStoreDeliverySettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const hasMinEst = fallbackEstMin.trim() !== '';
    const hasMaxEst = fallbackEstMax.trim() !== '';
    let parsedEstMin: number | null = null;
    let parsedEstMax: number | null = null;
    if (hasMinEst !== hasMaxEst) {
      setError('Enter both fallback min and max delivery times, or leave both blank.');
      return;
    }
    if (hasMinEst && hasMaxEst) {
      parsedEstMin = Number(fallbackEstMin);
      parsedEstMax = Number(fallbackEstMax);
      if (
        !Number.isInteger(parsedEstMin) ||
        !Number.isInteger(parsedEstMax) ||
        parsedEstMin < 5 ||
        parsedEstMax > 1440 ||
        parsedEstMin > parsedEstMax
      ) {
        setError('Fallback delivery estimate must use whole minutes between 5 and 1440 with min <= max.');
        return;
      }
    }

    if (thirdPartyDeliveryEnabled && !deliveryAvailable) {
      setError('Enable delivery for your store before enabling third-party courier delivery.');
      return;
    }

    setSavingConfig(true);

    const res = await api.updateBusiness(business._id, {
      deliveryAvailable,
      pickupAvailable,
      minOrderAmount: parseFloat(minOrderAmount) || 0,
      deliveryConfig: {
        enforceZones,
        thirdPartyDeliveryEnabled,
        defaultDeliveryFee: parseFloat(defaultDeliveryFee) || 0,
        freeDeliveryThreshold: defaultFreeThreshold.trim()
          ? parseFloat(defaultFreeThreshold)
          : null,
        estimatedTimeMin: parsedEstMin,
        estimatedTimeMax: parsedEstMax,
      },
    });
    setSavingConfig(false);

    if (res.success && res.data) {
      setBusiness(res.data);
      setSuccessMsg('Storewide delivery preferences updated.');
      loadZones();
    } else {
      setError(res.message || 'Could not update delivery preferences.');
    }
  };

  const handleSubmitZone = async (payload: Record<string, any>, existingId?: string) => {
    if (existingId) {
      return api.updateDeliveryZone(existingId, payload);
    }
    return api.createDeliveryZone(payload);
  };

  const handleToggleZone = async (zone: DeliveryZone) => {
    setBusyId(zone._id);
    setError(null);
    setSuccessMsg(null);
    const res = await api.toggleDeliveryZone(zone._id, !zone.isActive);
    setBusyId(null);
    if (res.success) {
      setSuccessMsg(res.message || 'Zone status updated.');
      loadZones();
    } else {
      setError(res.message || 'Unable to change zone status.');
    }
  };

  const confirmDeleteZone = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget._id);
    setError(null);
    setSuccessMsg(null);
    const res = await api.deleteDeliveryZone(deleteTarget._id);
    setBusyId(null);
    if (res.success) {
      setSuccessMsg(`Deleted zone "${deleteTarget.name}".`);
      setDeleteTarget(null);
      loadZones();
    } else {
      setError(res.message || 'Cannot delete delivery zone.');
      setDeleteTarget(null);
    }
  };

  const openZoneOrders = async (zone: DeliveryZone) => {
    setOrdersModalZone(zone);
    setZoneOrdersLoading(true);
    setZoneOrdersData(null);
    const res = await api.getDeliveryZoneOrders(zone._id, 25);
    setZoneOrdersLoading(false);
    if (res.success && res.data) {
      setZoneOrdersData({
        orders: res.data.orders || [],
        customers: res.data.customers || [],
      });
    }
  };

  const runDeliverySimulator = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimLoading(true);
    const res = await api.checkDeliveryAvailability({
      businessId: business._id,
      deliveryType: 'delivery',
      address: {
        postalCode: simPin.trim(),
        street: simStreet.trim(),
        city: simCity.trim(),
        latitude: simLat.trim() ? Number(simLat) : null,
        longitude: simLng.trim() ? Number(simLng) : null,
      },
      subtotal: Number(simSubtotal || 0),
    });
    setSimLoading(false);
    if (res.success && res.data) {
      setSimResult(res.data as DeliveryEvaluation);
    }
  };

  const zones = overview?.zones || [];
  const totalDeliveryRevenue = zones.reduce((acc, z) => acc + Number(z.deliveryFeeTotal || 0), 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Truck className="w-6 h-6 text-amber-500" />
            Delivery Zones &amp; Charges
          </h1>
          <p className="text-xs text-neutral-500">
            Configure covered PIN codes, neighbourhoods, radius areas, distance pricing, and free delivery rules
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingZone(null);
            setFormOpen(true);
          }}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm transition-colors"
        >
          <Plus className="w-4 h-4" />
          Add Delivery Zone
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
            Active Zones
          </span>
          <p className="text-2xl font-black text-neutral-900 dark:text-white">
            {overview?.summary.activeZones ?? 0}
            <span className="text-xs font-medium text-neutral-400 ml-1.5">
              / {overview?.summary.totalZones ?? 0} total
            </span>
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
            Coverage Policy
          </span>
          <p className="text-sm font-black text-neutral-900 dark:text-white pt-1">
            {enforceZones ? 'Zone-Restricted' : 'Open Storewide Fallback'}
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
            Zone Deliveries
          </span>
          <p className="text-2xl font-black text-neutral-900 dark:text-white">
            {overview?.summary.totalZoneOrders ?? 0}
          </p>
        </div>

        <div className="p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-1">
          <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
            Collected Zone Fees
          </span>
          <p className="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
            {formatCurrency(totalDeliveryRevenue)}
          </p>
        </div>
      </div>

      {/* Top Grid: Store Preferences & Interactive Coverage Map */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Store Fulfillment Controls */}
        <form
          onSubmit={handleSaveStoreDeliverySettings}
          className="lg:col-span-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-500" />
              Store Fulfillment Rules
            </h2>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className="flex items-center justify-between p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <div>
                <span className="font-bold text-neutral-900 dark:text-white block">
                  Accept Delivery Orders
                </span>
                <span className="text-[11px] text-neutral-500">
                  Enable merchant-managed local delivery at checkout
                </span>
              </div>
              <input
                type="checkbox"
                checked={deliveryAvailable}
                onChange={e => setDeliveryAvailable(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 cursor-pointer">
              <div>
                <span className="font-bold text-neutral-900 dark:text-white block">
                  Accept In-Store Pickup
                </span>
                <span className="text-[11px] text-neutral-500">
                  Always zero delivery fee
                </span>
              </div>
              <input
                type="checkbox"
                checked={pickupAvailable}
                onChange={e => setPickupAvailable(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>

            <label className="flex items-center justify-between p-3 rounded-2xl border border-amber-200 dark:border-amber-900/40 bg-amber-50/40 dark:bg-amber-950/10 cursor-pointer">
              <div>
                <span className="font-bold text-neutral-900 dark:text-white block">
                  Restrict Delivery to Active Zones
                </span>
                <span className="text-[11px] text-neutral-500">
                  Block checkout addresses outside active configured zones
                </span>
              </div>
              <input
                type="checkbox"
                checked={enforceZones}
                onChange={e => setEnforceZones(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>

            <div className="p-3 rounded-2xl border border-neutral-200 dark:border-neutral-800 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <div>
                  <span className="font-bold text-neutral-900 dark:text-white block">
                    Third-Party Courier Option
                  </span>
                  <span className="text-[11px] text-neutral-500">
                    Allow customers and confirmed orders to book a configured external courier partner
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={thirdPartyDeliveryEnabled}
                  disabled={!deliveryAvailable}
                  onChange={e => setThirdPartyDeliveryEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500 disabled:opacity-50"
                />
              </label>

              {!providerStatusLoading && providerConfigStatus && (
                <div
                  className={`rounded-xl px-2.5 py-2 text-[11px] leading-relaxed border ${
                    providerConfigStatus.configured
                      ? providerConfigStatus.isMockAdapter
                        ? 'bg-sky-50/80 dark:bg-sky-950/20 border-sky-200 dark:border-sky-900/40 text-sky-800 dark:text-sky-300'
                        : 'bg-emerald-50/80 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/40 text-emerald-800 dark:text-emerald-300'
                      : 'bg-neutral-50 dark:bg-neutral-800/70 border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  <span className="font-bold block">
                    {providerConfigStatus.configured
                      ? `${providerConfigStatus.providerLabel}${providerConfigStatus.isMockAdapter ? ' (Mock / Sandbox Mode)' : ' (Active)'}`
                      : 'Partner Provider Not Configured on Server'}
                  </span>
                  <span>{providerConfigStatus.message}</span>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Store Min Order (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={minOrderAmount}
                onChange={e => setMinOrderAmount(e.target.value)}
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Fallback Fee (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={enforceZones}
                value={defaultDeliveryFee}
                onChange={e => setDefaultDeliveryFee(e.target.value)}
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Fallback Free ≥ (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={enforceZones}
                value={defaultFreeThreshold}
                onChange={e => setDefaultFreeThreshold(e.target.value)}
                placeholder="Optional"
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Fallback Est. Min (mins)
              </label>
              <input
                type="number"
                min="5"
                max="1440"
                disabled={enforceZones}
                value={fallbackEstMin}
                onChange={e => setFallbackEstMin(e.target.value)}
                placeholder="Optional (e.g. 30)"
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Fallback Est. Max (mins)
              </label>
              <input
                type="number"
                min="5"
                max="1440"
                disabled={enforceZones}
                value={fallbackEstMax}
                onChange={e => setFallbackEstMax(e.target.value)}
                placeholder="Optional (e.g. 45)"
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingConfig}
            className="w-full py-2.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs hover:opacity-90 disabled:opacity-50"
          >
            {savingConfig ? 'Saving Rules...' : 'Save Store Fulfillment Rules'}
          </button>
        </form>

        {/* Map Coverage Visualizer + Address Check Simulator */}
        <div className="lg:col-span-7 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm text-neutral-900 dark:text-white flex items-center gap-2">
                <MapPin className="w-4 h-4 text-amber-500" />
                Live Coverage Map &amp; Address Tester
              </h2>
              <p className="text-[11px] text-neutral-500">
                Click the map to drop a test delivery pin and verify zone matching &amp; charges
              </p>
            </div>
            {overview?.storeCoordinates && (
              <span className="text-[11px] font-mono text-neutral-500">
                Store: [{overview.storeCoordinates.latitude.toFixed(4)}, {overview.storeCoordinates.longitude.toFixed(4)}]
              </span>
            )}
          </div>

          <DeliveryZoneMap
            centerLatitude={overview?.storeCoordinates?.latitude ?? business.latitude ?? null}
            centerLongitude={overview?.storeCoordinates?.longitude ?? business.longitude ?? null}
            storeName={business.name}
            zones={zones}
            pinCoordinates={
              simLat.trim() && simLng.trim() && !Number.isNaN(Number(simLat)) && !Number.isNaN(Number(simLng))
                ? { latitude: Number(simLat), longitude: Number(simLng) }
                : null
            }
            onPickCoordinates={(lat, lng) => {
              setSimLat(String(lat));
              setSimLng(String(lng));
            }}
            height="240px"
          />

          <form onSubmit={runDeliverySimulator} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
            <div className="col-span-1">
              <label className="block text-[10px] font-semibold text-neutral-500 mb-0.5">PIN Code</label>
              <input
                type="text"
                value={simPin}
                onChange={e => setSimPin(e.target.value)}
                placeholder="641001"
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div className="col-span-1 sm:col-span-2">
              <label className="block text-[10px] font-semibold text-neutral-500 mb-0.5">Street / Locality</label>
              <input
                type="text"
                value={simStreet}
                onChange={e => setSimStreet(e.target.value)}
                placeholder="e.g. RS Puram"
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div className="col-span-1">
              <label className="block text-[10px] font-semibold text-neutral-500 mb-0.5">City</label>
              <input
                type="text"
                value={simCity}
                onChange={e => setSimCity(e.target.value)}
                placeholder="City"
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div className="col-span-1">
              <label className="block text-[10px] font-semibold text-neutral-500 mb-0.5">Subtotal (₹)</label>
              <input
                type="number"
                min="0"
                value={simSubtotal}
                onChange={e => setSimSubtotal(e.target.value)}
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={simLoading}
              className="col-span-1 py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs flex items-center justify-center gap-1"
            >
              <Search className="w-3.5 h-3.5" />
              {simLoading ? '...' : 'Test'}
            </button>
          </form>

          {simResult && (
            <div
              className={`p-3 rounded-2xl text-xs border ${
                simResult.deliverable
                  ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-900/50 text-emerald-900 dark:text-emerald-200'
                  : 'bg-red-50/70 dark:bg-red-950/20 border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-bold">
                <span>
                  {simResult.deliverable
                    ? `Matched: ${simResult.matchedZone?.name || 'Storewide Rule'}`
                    : 'Not Covered'}
                </span>
                {simResult.deliverable && (
                  <span>
                    Fee: {simResult.finalDeliveryFee === 0 ? 'FREE' : formatCurrency(simResult.finalDeliveryFee)}
                    {simResult.distanceKm !== null ? ` · ${simResult.distanceKm} km` : ''}
                  </span>
                )}
              </div>
              <p className="text-[11px] opacity-90 mt-0.5">{simResult.message}</p>
              {simResult.deliverable && (
                <p className="text-[11px] opacity-85 mt-1">
                  {simResult.estimateDisplay}
                  {!simResult.isStoreOpenNow && simResult.nextOperatingWindow
                    ? ` · Store currently closed (opens ${simResult.nextOperatingWindow})`
                    : ''}
                </p>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Zones List */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-base text-neutral-900 dark:text-white">
            Configured Delivery Zones ({zones.length})
          </h2>
          <p className="text-[11px] text-neutral-500">
            Sorted by evaluation priority (highest priority checked first; PIN &gt; Locality &gt; Radius)
          </p>
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs text-neutral-400">
            Loading delivery zones...
          </div>
        ) : zones.length === 0 ? (
          <div className="py-12 text-center space-y-3 bg-neutral-50 dark:bg-neutral-800/40 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-700">
            <Truck className="w-9 h-9 text-neutral-300 mx-auto" />
            <p className="text-sm font-bold text-neutral-800 dark:text-neutral-200">
              No delivery zones configured yet
            </p>
            <p className="text-xs text-neutral-500 max-w-md mx-auto">
              Create your first zone by PIN code, neighbourhood locality, or radius distance to control where orders are accepted and how fees are calculated.
            </p>
            <button
              type="button"
              onClick={() => {
                setEditingZone(null);
                setFormOpen(true);
              }}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs"
            >
              Create First Zone
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {zones.map(zone => (
              <div
                key={zone._id}
                className={`p-5 rounded-2xl border transition-all space-y-3 ${
                  zone.isActive
                    ? 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900'
                    : 'border-neutral-200/70 dark:border-neutral-800/70 bg-neutral-50 dark:bg-neutral-900/50 opacity-80'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full mt-1.5 shrink-0"
                      style={{ backgroundColor: zone.color || '#f59e0b' }}
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-bold text-sm text-neutral-900 dark:text-white truncate">
                          {zone.name}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                            zone.isActive
                              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400'
                          }`}
                        >
                          {zone.isActive ? 'Active' : 'Inactive'}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100/80 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 capitalize flex items-center gap-1">
                          {zone.zoneType === 'pincode' && <Hash className="w-2.5 h-2.5" />}
                          {zone.zoneType === 'locality' && <MapPin className="w-2.5 h-2.5" />}
                          {zone.zoneType === 'radius' && <Compass className="w-2.5 h-2.5" />}
                          {zone.zoneType}
                        </span>
                      </div>
                      {zone.description && (
                        <p className="text-[11px] text-neutral-500 mt-0.5">{zone.description}</p>
                      )}
                    </div>
                  </div>

                  <span className="text-[10px] font-mono text-neutral-400 shrink-0">
                    Priority {zone.priority}
                  </span>
                </div>

                {/* Coverage Summary */}
                <div className="text-xs text-neutral-700 dark:text-neutral-300 bg-neutral-50 dark:bg-neutral-800/60 p-3 rounded-xl space-y-1">
                  {zone.zoneType === 'pincode' && (
                    <div className="flex flex-wrap gap-1.5">
                      {(zone.postalCodes || []).map(pin => (
                        <span
                          key={pin}
                          className="px-2 py-0.5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 font-mono text-[11px]"
                        >
                          {pin}
                        </span>
                      ))}
                    </div>
                  )}
                  {zone.zoneType === 'locality' && (
                    <div className="flex flex-wrap gap-1.5">
                      {(zone.localities || []).map(loc => (
                        <span
                          key={loc}
                          className="px-2 py-0.5 rounded-md bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-[11px]"
                        >
                          {loc}
                        </span>
                      ))}
                    </div>
                  )}
                  {zone.zoneType === 'radius' && (
                    <p className="font-semibold">
                      Coverage Radius: {zone.minRadiusKm || 0} km – {zone.radiusKm} km
                    </p>
                  )}

                  {zone.maxDistanceKm ? (
                    <p className="text-[11px] text-neutral-500">
                      Max Distance Cap: {zone.maxDistanceKm} km
                    </p>
                  ) : null}
                </div>

                {/* Pricing & Constraints */}
                <div className="grid grid-cols-2 gap-2 text-[11px] text-neutral-600 dark:text-neutral-400">
                  <div>
                    <span className="block text-neutral-400">Fee Structure</span>
                    <span className="font-bold text-neutral-900 dark:text-white">
                      {zone.pricingType === 'fixed'
                        ? zone.deliveryFee === 0
                          ? 'FREE'
                          : formatCurrency(zone.deliveryFee)
                        : `${formatCurrency(zone.baseFee)} (${zone.baseDistanceKm}km) + ${formatCurrency(zone.perKmFee)}/km`}
                      {zone.additionalFee > 0 ? ` + ${formatCurrency(zone.additionalFee)}` : ''}
                    </span>
                  </div>
                  <div>
                    <span className="block text-neutral-400">Est. Time (Approx.)</span>
                    <span className="font-bold text-neutral-900 dark:text-white inline-flex items-center gap-1">
                      <Clock className="w-3 h-3 text-amber-500" />
                      {typeof zone.estimatedTimeMin === 'number' &&
                      typeof zone.estimatedTimeMax === 'number'
                        ? zone.estimatedTimeMin === zone.estimatedTimeMax
                          ? `~${zone.estimatedTimeMin} mins`
                          : `~${zone.estimatedTimeMin}–${zone.estimatedTimeMax} mins`
                        : 'Not configured'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-neutral-400">Min Order</span>
                    <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                      {zone.minOrderAmount > 0 ? formatCurrency(zone.minOrderAmount) : 'Store default'}
                    </span>
                  </div>
                  <div>
                    <span className="block text-neutral-400">Free Delivery Above</span>
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {zone.freeDeliveryThreshold !== null && zone.freeDeliveryThreshold !== undefined
                        ? formatCurrency(zone.freeDeliveryThreshold)
                        : '—'}
                    </span>
                  </div>
                </div>

                {/* Card Actions */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                  <button
                    type="button"
                    onClick={() => openZoneOrders(zone)}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 hover:text-amber-600"
                  >
                    <Users className="w-3.5 h-3.5 text-amber-500" />
                    <span>{zone.orderCount || 0} order(s)</span>
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === zone._id}
                      onClick={() => handleToggleZone(zone)}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-700 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center gap-1"
                    >
                      <Power className="w-3 h-3" />
                      {zone.isActive ? 'Pause' : 'Activate'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingZone(zone);
                        setFormOpen(true);
                      }}
                      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 flex items-center gap-1"
                    >
                      <Edit2 className="w-3 h-3" /> Edit
                    </button>

                    <button
                      type="button"
                      disabled={busyId === zone._id}
                      onClick={() => setDeleteTarget(zone)}
                      title={
                        zone.canDelete === false
                          ? 'Referenced by historical orders — deactivate instead'
                          : 'Delete delivery zone'
                      }
                      className={`p-1.5 rounded-lg transition-colors ${
                        zone.canDelete === false
                          ? 'text-neutral-300 dark:text-neutral-700 hover:text-red-400'
                          : 'text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Zone Modal */}
      <DeliveryZoneFormModal
        isOpen={formOpen}
        businessId={business._id}
        storeName={business.name}
        storeLatitude={overview?.storeCoordinates?.latitude ?? business.latitude ?? null}
        storeLongitude={overview?.storeCoordinates?.longitude ?? business.longitude ?? null}
        editingZone={editingZone}
        onClose={() => {
          setFormOpen(false);
          setEditingZone(null);
        }}
        onSaved={() => {
          setSuccessMsg(
            editingZone ? 'Delivery zone changes saved.' : 'New delivery zone created.'
          );
          loadZones();
        }}
        onSubmitZone={handleSubmitZone}
      />

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
              Delete &quot;{deleteTarget.name}&quot;?
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {deleteTarget.canDelete === false
                ? `This zone is linked to ${deleteTarget.orderCount} historical order(s). Safe delete protection will preserve order records — consider pausing the zone instead.`
                : 'This zone has no historical orders and will be permanently removed.'}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget._id}
                onClick={confirmDeleteZone}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white"
              >
                {busyId === deleteTarget._id ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Zone Orders & Customers Drawer Modal */}
      {ordersModalZone && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                  Zone Activity: {ordersModalZone.name}
                </h3>
                <p className="text-[11px] text-neutral-500">
                  Orders &amp; customers matched to this delivery zone
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOrdersModalZone(null)}
                className="p-2 rounded-xl text-neutral-400 hover:text-neutral-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 max-h-[70vh] overflow-y-auto space-y-5">
              {zoneOrdersLoading ? (
                <p className="text-xs text-neutral-500 py-8 text-center">Loading zone orders...</p>
              ) : !zoneOrdersData || zoneOrdersData.orders.length === 0 ? (
                <p className="text-xs text-neutral-500 py-8 text-center">
                  No orders have been placed in this zone yet.
                </p>
              ) : (
                <>
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400">
                      Recent Orders ({zoneOrdersData.orders.length})
                    </h4>
                    <div className="divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-200 dark:border-neutral-800 rounded-2xl overflow-hidden">
                      {zoneOrdersData.orders.map(ord => (
                        <div
                          key={ord._id}
                          className="p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <p className="font-bold text-neutral-900 dark:text-white">
                              #{ord.orderNumber} · {ord.customerName}
                            </p>
                            <p className="text-[11px] text-neutral-500">
                              {ord.deliveryAddress?.street}, {ord.deliveryAddress?.city}{' '}
                              {ord.deliveryAddress?.postalCode}
                            </p>
                          </div>
                          <div className="text-right">
                            <p className="font-bold text-neutral-900 dark:text-white tabular-nums">
                              {formatCurrency(ord.totalAmount)}{' '}
                              <span className="text-[10px] font-normal text-neutral-500">
                                (Fee: {ord.deliveryFee === 0 ? 'FREE' : formatCurrency(ord.deliveryFee)})
                              </span>
                            </p>
                            <span className="text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                              {ord.orderStatus}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {zoneOrdersData.customers.length > 0 && (
                    <div className="space-y-2">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400">
                        Zone Customers ({zoneOrdersData.customers.length})
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {zoneOrdersData.customers.map(c => (
                          <div
                            key={c.customerId}
                            className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/70 dark:border-neutral-800 text-xs flex justify-between"
                          >
                            <div>
                              <p className="font-bold text-neutral-900 dark:text-white">{c.customerName}</p>
                              <p className="text-[11px] text-neutral-500">{c.phone}</p>
                            </div>
                            <div className="text-right">
                              <p className="font-bold text-neutral-900 dark:text-white tabular-nums">
                                {formatCurrency(c.totalSpent)}
                              </p>
                              <p className="text-[10px] text-neutral-500">{c.orderCount} order(s)</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
