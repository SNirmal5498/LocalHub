import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  History,
  MapPin,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Store,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  PlatformDeliveryConfig,
  SuperAdminDeliveryOverviewResponse,
  SuperAdminDeliveryZoneItem,
  SuperAdminDeliveryZonesResponse,
  SuperAdminMerchantDeliveryItem,
  SuperAdminMerchantDeliveryListResponse,
} from '../../types/index.js';

type TabKey = 'general' | 'fulfilment' | 'zones' | 'merchants' | 'audit';

function formatCurrency(val?: number | null) {
  if (val === null || val === undefined) return 'Not set';
  return `₹${Number(val).toFixed(2)}`;
}

function formatDate(val?: string | null) {
  if (!val) return '—';
  return new Date(val).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export const AdminDeliverySettingsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [activeTab, setActiveTab] = useState<TabKey>('general');
  const [overview, setOverview] = useState<SuperAdminDeliveryOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Global form state
  const [formCfg, setFormCfg] = useState<PlatformDeliveryConfig | null>(null);
  const [globalReason, setGlobalReason] = useState('');
  const [confirmGlobalOpen, setConfirmGlobalOpen] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);

  // Zones state
  const [zonesData, setZonesData] = useState<SuperAdminDeliveryZonesResponse | null>(null);
  const [zonesLoading, setZonesLoading] = useState(false);
  const [zoneQ, setZoneQ] = useState('');
  const [zoneScope, setZoneScope] = useState('all');
  const [zoneTypeFilter, setZoneTypeFilter] = useState('all');
  const [zoneStatusFilter, setZoneStatusFilter] = useState('all');
  const [zonePage, setZonePage] = useState(1);

  // Create/Edit Zone Modal
  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<SuperAdminDeliveryZoneItem | null>(null);
  const [zoneForm, setZoneForm] = useState({
    scope: 'platform' as 'platform' | 'business',
    businessId: '',
    name: '',
    description: '',
    zoneType: 'pincode' as 'pincode' | 'locality' | 'radius',
    postalCodesText: '',
    localitiesText: '',
    minRadiusKm: '0',
    radiusKm: '5',
    centerLatitude: '',
    centerLongitude: '',
    maxDistanceKm: '',
    pricingType: 'fixed' as 'fixed' | 'distance_based',
    deliveryFee: '40',
    baseFee: '30',
    baseDistanceKm: '2',
    perKmFee: '10',
    additionalFee: '0',
    minOrderAmount: '0',
    freeDeliveryThreshold: '',
    estimatedTimeMin: '',
    estimatedTimeMax: '',
    isActive: true,
  });
  const [savingZone, setSavingZone] = useState(false);

  // Merchants delivery config state
  const [merchantsData, setMerchantsData] = useState<SuperAdminMerchantDeliveryListResponse | null>(
    null
  );
  const [merchantsLoading, setMerchantsLoading] = useState(false);
  const [merchantQ, setMerchantQ] = useState('');
  const [merchantDelFilter, setMerchantDelFilter] = useState('all');
  const [merchantPickupFilter, setMerchantPickupFilter] = useState('all');
  const [merchantPage, setMerchantPage] = useState(1);

  const [editingMerchant, setEditingMerchant] = useState<SuperAdminMerchantDeliveryItem | null>(null);
  const [merchantForm, setMerchantForm] = useState({
    deliveryAvailable: true,
    pickupAvailable: true,
    enforceZones: false,
    usePlatformDefaults: false,
    defaultDeliveryFee: '0',
    freeDeliveryThreshold: '',
    minOrderAmount: '0',
    estimatedTimeMin: '',
    estimatedTimeMax: '',
    thirdPartyDeliveryEnabled: false,
    reason: '',
  });
  const [savingMerchant, setSavingMerchant] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    const res = await api.getSuperAdminDeliverySettings();
    if (res.success && res.data) {
      setOverview(res.data);
      setFormCfg(res.data.deliveryConfig);
    } else {
      setFeedback({ type: 'err', text: res.message || 'Failed to load delivery settings.' });
    }
    setLoading(false);
  }, [isSuperAdmin]);

  const loadZones = useCallback(async () => {
    if (!isSuperAdmin) return;
    setZonesLoading(true);
    const res = await api.getSuperAdminDeliveryZones({
      q: zoneQ.trim() || undefined,
      scope: zoneScope,
      zoneType: zoneTypeFilter,
      status: zoneStatusFilter,
      page: zonePage,
      limit: 15,
    });
    if (res.success && res.data) {
      setZonesData(res.data);
    } else {
      setFeedback({ type: 'err', text: res.message || 'Failed to load delivery zones.' });
    }
    setZonesLoading(false);
  }, [isSuperAdmin, zoneQ, zoneScope, zoneTypeFilter, zoneStatusFilter, zonePage]);

  const loadMerchants = useCallback(async () => {
    if (!isSuperAdmin) return;
    setMerchantsLoading(true);
    const res = await api.getSuperAdminMerchantDeliveryConfigs({
      q: merchantQ.trim() || undefined,
      deliveryAvailable: merchantDelFilter,
      pickupAvailable: merchantPickupFilter,
      page: merchantPage,
      limit: 15,
    });
    if (res.success && res.data) {
      setMerchantsData(res.data);
    } else {
      setFeedback({
        type: 'err',
        text: res.message || 'Failed to load merchant delivery configurations.',
      });
    }
    setMerchantsLoading(false);
  }, [isSuperAdmin, merchantQ, merchantDelFilter, merchantPickupFilter, merchantPage]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (activeTab === 'zones') void loadZones();
  }, [activeTab, loadZones]);

  useEffect(() => {
    if (activeTab === 'merchants') void loadMerchants();
  }, [activeTab, loadMerchants]);

  if (!isSuperAdmin) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <h2 className="font-bold text-base">SuperAdmin Authorization Required</h2>
        <p className="text-sm mt-1">
          Platform-wide delivery rules, service areas, and merchant delivery overrides are restricted to SuperAdmins.
        </p>
      </div>
    );
  }

  const handleConfirmSaveGlobal = async () => {
    if (!formCfg) return;
    setSavingGlobal(true);
    setFeedback(null);
    const res = await api.updateSuperAdminDeliverySettings({
      platformDeliveryEnabled: formCfg.platformDeliveryEnabled,
      pickupEnabled: formCfg.pickupEnabled,
      merchantDeliveryEnabled: formCfg.merchantDeliveryEnabled,
      thirdPartyDeliveryEnabled: formCfg.thirdPartyDeliveryEnabled,
      enforceGlobalServiceAreas: formCfg.enforceGlobalServiceAreas,
      defaultDeliveryCharge: formCfg.defaultDeliveryCharge,
      minOrderAmountForDelivery: formCfg.minOrderAmountForDelivery,
      freeDeliveryThreshold: formCfg.freeDeliveryThreshold,
      defaultEstimatedTimeMin: formCfg.defaultEstimatedTimeMin,
      defaultEstimatedTimeMax: formCfg.defaultEstimatedTimeMax,
      maxDeliveryDistanceKm: formCfg.maxDeliveryDistanceKm,
      reason: globalReason.trim() || undefined,
    });
    setSavingGlobal(false);
    setConfirmGlobalOpen(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to update global delivery settings.' });
      return;
    }
    setGlobalReason('');
    setOverview(res.data);
    setFormCfg(res.data.deliveryConfig);
    setFeedback({ type: 'ok', text: 'Global delivery settings updated and audited.' });
  };

  const openCreateZone = () => {
    setEditingZone(null);
    setZoneForm({
      scope: 'platform',
      businessId: zonesData?.businesses?.[0]?._id || '',
      name: '',
      description: '',
      zoneType: 'pincode',
      postalCodesText: '',
      localitiesText: '',
      minRadiusKm: '0',
      radiusKm: '5',
      centerLatitude: '',
      centerLongitude: '',
      maxDistanceKm: '',
      pricingType: 'fixed',
      deliveryFee: '40',
      baseFee: '30',
      baseDistanceKm: '2',
      perKmFee: '10',
      additionalFee: '0',
      minOrderAmount: '0',
      freeDeliveryThreshold: '',
      estimatedTimeMin: '',
      estimatedTimeMax: '',
      isActive: true,
    });
    setZoneModalOpen(true);
  };

  const openEditZone = (z: SuperAdminDeliveryZoneItem) => {
    setEditingZone(z);
    setZoneForm({
      scope: z.scope,
      businessId: z.business || '',
      name: z.name,
      description: z.description || '',
      zoneType: z.zoneType,
      postalCodesText: (z.postalCodes || []).join(', '),
      localitiesText: (z.localities || []).join(', '),
      minRadiusKm: String(z.minRadiusKm ?? 0),
      radiusKm: z.radiusKm !== null ? String(z.radiusKm) : '5',
      centerLatitude: z.centerLatitude !== null ? String(z.centerLatitude) : '',
      centerLongitude: z.centerLongitude !== null ? String(z.centerLongitude) : '',
      maxDistanceKm: z.maxDistanceKm !== null ? String(z.maxDistanceKm) : '',
      pricingType: z.pricingType,
      deliveryFee: String(z.deliveryFee ?? 0),
      baseFee: String(z.baseFee ?? 0),
      baseDistanceKm: String(z.baseDistanceKm ?? 0),
      perKmFee: String(z.perKmFee ?? 0),
      additionalFee: String(z.additionalFee ?? 0),
      minOrderAmount: String(z.minOrderAmount ?? 0),
      freeDeliveryThreshold:
        z.freeDeliveryThreshold !== null ? String(z.freeDeliveryThreshold) : '',
      estimatedTimeMin: z.estimatedTimeMin !== null ? String(z.estimatedTimeMin) : '',
      estimatedTimeMax: z.estimatedTimeMax !== null ? String(z.estimatedTimeMax) : '',
      isActive: z.isActive,
    });
    setZoneModalOpen(true);
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingZone(true);
    setFeedback(null);

    const payload: Record<string, any> = {
      scope: zoneForm.scope,
      ...(zoneForm.scope === 'business' ? { businessId: zoneForm.businessId } : {}),
      name: zoneForm.name.trim(),
      description: zoneForm.description.trim(),
      zoneType: zoneForm.zoneType,
      postalCodes: zoneForm.zoneType === 'pincode' ? zoneForm.postalCodesText : [],
      localities: zoneForm.zoneType === 'locality' ? zoneForm.localitiesText : [],
      ...(zoneForm.zoneType === 'radius'
        ? {
            minRadiusKm: Number(zoneForm.minRadiusKm || 0),
            radiusKm: Number(zoneForm.radiusKm || 5),
          }
        : {}),
      centerLatitude: zoneForm.centerLatitude.trim() ? Number(zoneForm.centerLatitude) : null,
      centerLongitude: zoneForm.centerLongitude.trim() ? Number(zoneForm.centerLongitude) : null,
      maxDistanceKm: zoneForm.maxDistanceKm.trim() ? Number(zoneForm.maxDistanceKm) : null,
      pricingType: zoneForm.pricingType,
      ...(zoneForm.pricingType === 'fixed'
        ? { deliveryFee: Number(zoneForm.deliveryFee || 0) }
        : {
            baseFee: Number(zoneForm.baseFee || 0),
            baseDistanceKm: Number(zoneForm.baseDistanceKm || 0),
            perKmFee: Number(zoneForm.perKmFee || 0),
          }),
      additionalFee: Number(zoneForm.additionalFee || 0),
      minOrderAmount: Number(zoneForm.minOrderAmount || 0),
      freeDeliveryThreshold: zoneForm.freeDeliveryThreshold.trim()
        ? Number(zoneForm.freeDeliveryThreshold)
        : null,
      estimatedTimeMin: zoneForm.estimatedTimeMin.trim() ? Number(zoneForm.estimatedTimeMin) : null,
      estimatedTimeMax: zoneForm.estimatedTimeMax.trim() ? Number(zoneForm.estimatedTimeMax) : null,
      isActive: zoneForm.isActive,
    };

    const res = editingZone
      ? await api.updateSuperAdminDeliveryZone(editingZone._id, payload)
      : await api.createSuperAdminDeliveryZone(payload);

    setSavingZone(false);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Failed to save delivery zone.' });
      return;
    }

    setZoneModalOpen(false);
    setFeedback({
      type: 'ok',
      text: editingZone
        ? `Updated delivery zone "${zoneForm.name}".`
        : `Created delivery zone "${zoneForm.name}".`,
    });
    void loadZones();
    void loadOverview();
  };

  const handleToggleZone = async (z: SuperAdminDeliveryZoneItem) => {
    setFeedback(null);
    const res = await api.toggleSuperAdminDeliveryZone(z._id, {
      isActive: !z.isActive,
      reason: `Toggled by SuperAdmin from Delivery Settings`,
    });
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Could not toggle zone state.' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: `Zone "${z.name}" is now ${!z.isActive ? 'active' : 'inactive'}.`,
    });
    void loadZones();
    void loadOverview();
  };

  const handleDeleteZone = async (z: SuperAdminDeliveryZoneItem) => {
    setFeedback(null);
    const res = await api.deleteSuperAdminDeliveryZone(z._id);
    if (!res.success) {
      setFeedback({ type: 'err', text: res.message || 'Unable to delete delivery zone.' });
      return;
    }
    setFeedback({ type: 'ok', text: `Deleted delivery zone "${z.name}".` });
    void loadZones();
    void loadOverview();
  };

  const openEditMerchant = (m: SuperAdminMerchantDeliveryItem) => {
    setEditingMerchant(m);
    setMerchantForm({
      deliveryAvailable: m.deliveryAvailable,
      pickupAvailable: m.pickupAvailable,
      enforceZones: m.deliveryConfig.enforceZones,
      usePlatformDefaults: m.deliveryConfig.usePlatformDefaults,
      defaultDeliveryFee: String(m.deliveryConfig.defaultDeliveryFee ?? 0),
      freeDeliveryThreshold:
        m.deliveryConfig.freeDeliveryThreshold !== null
          ? String(m.deliveryConfig.freeDeliveryThreshold)
          : '',
      minOrderAmount: String(m.minOrderAmount ?? 0),
      estimatedTimeMin:
        m.deliveryConfig.estimatedTimeMin !== null ? String(m.deliveryConfig.estimatedTimeMin) : '',
      estimatedTimeMax:
        m.deliveryConfig.estimatedTimeMax !== null ? String(m.deliveryConfig.estimatedTimeMax) : '',
      thirdPartyDeliveryEnabled: m.deliveryConfig.thirdPartyDeliveryEnabled,
      reason: '',
    });
  };

  const handleSaveMerchantConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMerchant) return;
    if (merchantForm.reason.trim().length < 5) {
      setFeedback({
        type: 'err',
        text: 'Please provide an administrative reason (at least 5 characters) before saving merchant delivery overrides.',
      });
      return;
    }
    setSavingMerchant(true);
    setFeedback(null);
    const res = await api.updateSuperAdminMerchantDeliveryConfig(editingMerchant._id, {
      deliveryAvailable: merchantForm.deliveryAvailable,
      pickupAvailable: merchantForm.pickupAvailable,
      enforceZones: merchantForm.enforceZones,
      usePlatformDefaults: merchantForm.usePlatformDefaults,
      defaultDeliveryFee: Number(merchantForm.defaultDeliveryFee || 0),
      freeDeliveryThreshold: merchantForm.freeDeliveryThreshold.trim()
        ? Number(merchantForm.freeDeliveryThreshold)
        : null,
      minOrderAmount: Number(merchantForm.minOrderAmount || 0),
      estimatedTimeMin: merchantForm.estimatedTimeMin.trim()
        ? Number(merchantForm.estimatedTimeMin)
        : null,
      estimatedTimeMax: merchantForm.estimatedTimeMax.trim()
        ? Number(merchantForm.estimatedTimeMax)
        : null,
      thirdPartyDeliveryEnabled: merchantForm.thirdPartyDeliveryEnabled,
      reason: merchantForm.reason.trim(),
    });
    setSavingMerchant(false);
    if (!res.success) {
      setFeedback({
        type: 'err',
        text: res.message || 'Failed to update merchant delivery configuration.',
      });
      return;
    }
    setEditingMerchant(null);
    setFeedback({
      type: 'ok',
      text: `Updated delivery configuration for ${editingMerchant.name}.`,
    });
    void loadMerchants();
    void loadOverview();
  };

  const summary = overview?.summary;
  const tpStatus = overview?.thirdPartyProvider;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Truck className="w-6 h-6 text-amber-500" />
            Delivery & Fulfilment Settings
          </h1>
          <p className="text-sm text-slate-500 dark:text-neutral-400 mt-1">
            Configure global delivery defaults, platform service areas, merchant delivery rules, pickup availability, and courier integration controls.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-sm font-medium text-slate-700 dark:text-neutral-200 hover:bg-slate-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Overview KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500">Platform Zones</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summary?.activePlatformZones ?? 0}{' '}
            <span className="text-xs font-normal text-slate-400">
              / {summary?.totalPlatformZones ?? 0}
            </span>
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500">Merchant Zones</p>
          <p className="text-2xl font-bold text-slate-900 dark:text-white mt-1 tabular-nums">
            {summary?.totalBusinessZones ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 dark:bg-emerald-950/20 p-4">
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            Delivery Stores
          </p>
          <p className="text-2xl font-bold text-emerald-800 dark:text-emerald-200 mt-1 tabular-nums">
            {summary?.deliveryEnabledBusinesses ?? 0}{' '}
            <span className="text-xs font-normal">/ {summary?.totalBusinesses ?? 0}</span>
          </p>
        </div>
        <div className="rounded-xl border border-blue-200/80 bg-blue-50/40 dark:bg-blue-950/20 p-4">
          <p className="text-xs font-semibold text-blue-700 dark:text-blue-300">Pickup Stores</p>
          <p className="text-2xl font-bold text-blue-800 dark:text-blue-200 mt-1 tabular-nums">
            {summary?.pickupEnabledBusinesses ?? 0}{' '}
            <span className="text-xs font-normal">/ {summary?.totalBusinesses ?? 0}</span>
          </p>
        </div>
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/40 dark:bg-amber-950/20 p-4">
          <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">Zone-Enforced</p>
          <p className="text-2xl font-bold text-amber-800 dark:text-amber-200 mt-1 tabular-nums">
            {summary?.zoneEnforcedBusinesses ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4">
          <p className="text-xs font-semibold text-slate-500">Courier Adapter</p>
          <p className="text-xs font-bold mt-2 uppercase text-slate-900 dark:text-white truncate">
            {tpStatus?.configured ? tpStatus.providerLabel : 'Not Configured'}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center gap-2 border ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          {feedback.text}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-neutral-800 pb-2">
        {[
          { key: 'general', label: 'General Delivery Settings', icon: Settings },
          { key: 'fulfilment', label: 'Fulfilment & Third-Party', icon: PackageCheck },
          { key: 'zones', label: 'Delivery Zones & Service Areas', icon: MapPin },
          { key: 'merchants', label: 'Merchant Configurations', icon: Store },
          { key: 'audit', label: 'Change Audit History', icon: History },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key as TabKey)}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                active
                  ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-neutral-950'
                  : 'bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-neutral-300 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: General Global Delivery Settings */}
      {activeTab === 'general' && formCfg && (
        <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-6">
          <div className="p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/50 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <Shield className="w-4 h-4" /> Checkout Precedence & Merchant Protection
            </p>
            <p>
              Checkout calculates delivery charges in strict order:{' '}
              <strong>
                1. Active Business Zone &rarr; 2. Merchant Custom Store Fee &rarr; 3. Active Platform Service Zone &rarr; 4. Global Platform Defaults
              </strong>
              . Global defaults never overwrite saved merchant configurations unless a store is set to inherit platform defaults.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                Default Global Delivery Charge (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formCfg.defaultDeliveryCharge ?? ''}
                onChange={(e) =>
                  setFormCfg({
                    ...formCfg,
                    defaultDeliveryCharge:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Unset (use store/zone fee)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Fallback fee (₹) when a business relies on platform defaults.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                Minimum Order Amount for Delivery (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formCfg.minOrderAmountForDelivery}
                onChange={(e) =>
                  setFormCfg({
                    ...formCfg,
                    minOrderAmountForDelivery: Number(e.target.value || 0),
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Applies when a business or zone does not set a higher minimum order.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                Free Delivery Threshold (₹)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={formCfg.freeDeliveryThreshold ?? ''}
                onChange={(e) =>
                  setFormCfg({
                    ...formCfg,
                    freeDeliveryThreshold:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Disabled"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Default subtotal (₹) to waive platform default delivery charge.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                Default Estimated Time Min (minutes)
              </label>
              <input
                type="number"
                min="5"
                max="1440"
                value={formCfg.defaultEstimatedTimeMin ?? ''}
                onChange={(e) =>
                  setFormCfg({
                    ...formCfg,
                    defaultEstimatedTimeMin:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Unset (e.g. 30)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                Default Estimated Time Max (minutes)
              </label>
              <input
                type="number"
                min="5"
                max="1440"
                value={formCfg.defaultEstimatedTimeMax ?? ''}
                onChange={(e) =>
                  setFormCfg({
                    ...formCfg,
                    defaultEstimatedTimeMax:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Unset (e.g. 45)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-neutral-300 mb-1">
                Maximum Platform Delivery Distance (km)
              </label>
              <input
                type="number"
                min="0.5"
                max="500"
                step="0.5"
                value={formCfg.maxDeliveryDistanceKm ?? ''}
                onChange={(e) =>
                  setFormCfg({
                    ...formCfg,
                    maxDeliveryDistanceKm:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                placeholder="Unlimited"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-sm"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Global distance cap checked when store and customer coordinates exist.
              </p>
            </div>
          </div>

          <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-800/40 cursor-pointer">
            <input
              type="checkbox"
              checked={formCfg.enforceGlobalServiceAreas}
              onChange={(e) =>
                setFormCfg({ ...formCfg, enforceGlobalServiceAreas: e.target.checked })
              }
              className="mt-1"
            />
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Enforce Global Platform Service Area Boundaries
              </p>
              <p className="text-xs text-slate-500 mt-0.5">
                When enabled, delivery addresses must fall inside at least one active Platform Delivery Zone (PIN code, locality, or radius). Existing orders are always preserved.
              </p>
            </div>
          </label>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-neutral-800">
            <p className="text-xs text-slate-400">
              Currency locked to <strong>INR (₹)</strong> • Last updated: {formatDate(formCfg.updatedAt)}
            </p>
            <button
              type="button"
              onClick={() => setConfirmGlobalOpen(true)}
              className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-bold hover:opacity-90"
            >
              Review & Save Global Settings
            </button>
          </div>
        </div>
      )}

      {/* Tab 2: Fulfilment Methods & Third-Party Integration */}
      {activeTab === 'fulfilment' && formCfg && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Platform Fulfilment Method Controls
            </h2>
            <p className="text-xs text-slate-500">
              Platform toggles act as master marketplace gates while preserving individual merchant preferences when re-enabled.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-neutral-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formCfg.platformDeliveryEnabled}
                  onChange={(e) =>
                    setFormCfg({ ...formCfg, platformDeliveryEnabled: e.target.checked })
                  }
                  className="mt-1"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Platform Delivery Enabled
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Master switch for all delivery orders across LocalHub. Store pickup remains independent.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-neutral-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formCfg.pickupEnabled}
                  onChange={(e) =>
                    setFormCfg({ ...formCfg, pickupEnabled: e.target.checked })
                  }
                  className="mt-1"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    In-Store Pickup Enabled
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Customers can select In-Store Pickup only when both platform pickup and the store&apos;s pickup toggle are enabled.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-neutral-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formCfg.merchantDeliveryEnabled}
                  onChange={(e) =>
                    setFormCfg({ ...formCfg, merchantDeliveryEnabled: e.target.checked })
                  }
                  className="mt-1"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Merchant-Managed Delivery Enabled
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Enforces store zones, merchant delivery fees, and merchant self-fulfilment checkout eligibility.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-4 rounded-xl border border-slate-200 dark:border-neutral-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formCfg.thirdPartyDeliveryEnabled}
                  onChange={(e) =>
                    setFormCfg({ ...formCfg, thirdPartyDeliveryEnabled: e.target.checked })
                  }
                  className="mt-1"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Allow Third-Party Delivery Fulfillment
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Controls whether opted-in businesses can use the configured third-party courier adapter at checkout.
                  </p>
                </div>
              </label>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setConfirmGlobalOpen(true)}
                className="px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-bold"
              >
                Review & Apply Fulfilment Switches
              </button>
            </div>
          </div>

          {/* Honest Third-Party Integration Status */}
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Third-Party Delivery Partner Integration Status
              </h3>
              <span
                className={`px-3 py-1 rounded-full text-xs font-bold uppercase ${
                  tpStatus?.configured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                {tpStatus?.configured ? `${tpStatus.mode} (${tpStatus.environment})` : 'Not Configured'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-neutral-300">
              {tpStatus?.message ||
                'Third-party delivery partner integration status unavailable.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-2">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-neutral-800">
                <p className="text-slate-400">Adapter Mode</p>
                <p className="font-semibold text-slate-900 dark:text-white mt-0.5 uppercase">
                  {tpStatus?.mode || 'disabled'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-neutral-800">
                <p className="text-slate-400">Registered Provider</p>
                <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {tpStatus?.providerLabel || 'None configured'}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-neutral-800">
                <p className="text-slate-400">Businesses Opted In</p>
                <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                  {summary?.thirdPartyOptedInBusinesses ?? 0} stores
                </p>
              </div>
            </div>
            {tpStatus && tpStatus.missingEnvVars.length > 0 && (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">
                Missing server environment configuration: {tpStatus.missingEnvVars.join(', ')}.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Delivery Zones & Service Areas */}
      {activeTab === 'zones' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={zoneQ}
                  onChange={(e) => {
                    setZoneQ(e.target.value);
                    setZonePage(1);
                  }}
                  placeholder="Search zone name, PIN code, or locality..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-800 text-xs"
                />
              </div>
              <select
                value={zoneScope}
                onChange={(e) => {
                  setZoneScope(e.target.value);
                  setZonePage(1);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
              >
                <option value="all">Scope: All Zones</option>
                <option value="platform">Platform Service Areas</option>
                <option value="business">Merchant Business Zones</option>
              </select>
              <select
                value={zoneTypeFilter}
                onChange={(e) => {
                  setZoneTypeFilter(e.target.value);
                  setZonePage(1);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
              >
                <option value="all">All Boundary Types</option>
                <option value="pincode">PIN Code</option>
                <option value="locality">Locality</option>
                <option value="radius">Radius (km)</option>
              </select>
              <select
                value={zoneStatusFilter}
                onChange={(e) => {
                  setZoneStatusFilter(e.target.value);
                  setZonePage(1);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs font-medium"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
            <button
              type="button"
              onClick={openCreateZone}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-bold shrink-0"
            >
              <Plus className="w-4 h-4" /> Create Delivery Zone
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
            {zonesLoading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading delivery zones...</div>
            ) : !zonesData || zonesData.items.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <MapPin className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm text-slate-500">No delivery zones found for the selected filters.</p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 dark:bg-neutral-800/70 border-b border-slate-200 dark:border-neutral-800 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Zone & Scope</th>
                        <th className="py-3 px-4">Boundary / Coverage</th>
                        <th className="py-3 px-4">Fees & Thresholds</th>
                        <th className="py-3 px-4">ETA</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-neutral-800 text-xs">
                      {zonesData.items.map((z) => (
                        <tr key={z._id} className="hover:bg-slate-50/70 dark:hover:bg-neutral-800/40">
                          <td className="py-3 px-4 align-top">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                z.scope === 'platform'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {z.scope === 'platform' ? 'Platform Global' : z.businessName}
                            </span>
                            <p className="font-bold text-slate-900 dark:text-white mt-1">{z.name}</p>
                            {z.description && <p className="text-slate-500 mt-0.5">{z.description}</p>}
                          </td>
                          <td className="py-3 px-4 align-top max-w-xs">
                            <span className="uppercase font-semibold text-slate-500">{z.zoneType}</span>
                            <p className="text-slate-700 dark:text-neutral-300 mt-0.5">
                              {z.zoneType === 'pincode' && (z.postalCodes || []).join(', ')}
                              {z.zoneType === 'locality' && (z.localities || []).join(', ')}
                              {z.zoneType === 'radius' &&
                                `${z.minRadiusKm}–${z.radiusKm} km radius`}
                            </p>
                          </td>
                          <td className="py-3 px-4 align-top">
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {z.pricingType === 'fixed'
                                ? `${formatCurrency(z.deliveryFee)}`
                                : `${formatCurrency(z.baseFee)} + ${formatCurrency(z.perKmFee)}/km`}
                            </p>
                            <p className="text-slate-500">
                              Min: {formatCurrency(z.minOrderAmount)} • Free &ge;{' '}
                              {z.freeDeliveryThreshold !== null
                                ? formatCurrency(z.freeDeliveryThreshold)
                                : 'Off'}
                            </p>
                          </td>
                          <td className="py-3 px-4 align-top whitespace-nowrap text-slate-600">
                            {z.estimatedTimeMin && z.estimatedTimeMax
                              ? `${z.estimatedTimeMin}–${z.estimatedTimeMax} mins`
                              : 'Not set'}
                          </td>
                          <td className="py-3 px-4 align-top">
                            <button
                              type="button"
                              onClick={() => void handleToggleZone(z)}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                                z.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-300'
                              }`}
                            >
                              {z.isActive ? 'Active' : 'Inactive'}
                            </button>
                            <p className="text-[10px] text-slate-400 mt-1">{z.orderCount} orders</p>
                          </td>
                          <td className="py-3 px-4 align-top text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => openEditZone(z)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 font-semibold hover:bg-slate-50"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteZone(z)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 text-rose-600 font-semibold hover:bg-rose-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Delete
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {zonesData.pagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Page {zonesData.pagination.page} of {zonesData.pagination.totalPages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!zonesData.pagination.hasPrevPage}
                        onClick={() => setZonePage((p) => Math.max(1, p - 1))}
                        className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!zonesData.pagination.hasNextPage}
                        onClick={() => setZonePage((p) => p + 1)}
                        className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Tab 4: Merchant Delivery Configurations */}
      {activeTab === 'merchants' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-4 flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={merchantQ}
                onChange={(e) => {
                  setMerchantQ(e.target.value);
                  setMerchantPage(1);
                }}
                placeholder="Search merchant business name, city, or email..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-800 text-xs"
              />
            </div>
            <select
              value={merchantDelFilter}
              onChange={(e) => {
                setMerchantDelFilter(e.target.value);
                setMerchantPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
            >
              <option value="all">Delivery: All</option>
              <option value="true">Delivery Enabled</option>
              <option value="false">Delivery Disabled</option>
            </select>
            <select
              value={merchantPickupFilter}
              onChange={(e) => {
                setMerchantPickupFilter(e.target.value);
                setMerchantPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
            >
              <option value="all">Pickup: All</option>
              <option value="true">Pickup Enabled</option>
              <option value="false">Pickup Disabled</option>
            </select>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 overflow-hidden">
            {merchantsLoading ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading merchants...</div>
            ) : !merchantsData || merchantsData.items.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No businesses match your filters.
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 dark:bg-neutral-800/70 border-b border-slate-200 dark:border-neutral-800 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="py-3 px-4">Business & Merchant</th>
                        <th className="py-3 px-4">Fulfilment Flags</th>
                        <th className="py-3 px-4">Fee & Zones</th>
                        <th className="py-3 px-4">Min Order & ETA</th>
                        <th className="py-3 px-4 text-right">Override</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-neutral-800 text-xs">
                      {merchantsData.items.map((m) => (
                        <tr key={m._id} className="hover:bg-slate-50/70 dark:hover:bg-neutral-800/40">
                          <td className="py-3 px-4 align-top">
                            <p className="font-bold text-slate-900 dark:text-white">{m.name}</p>
                            <p className="text-slate-500">
                              {m.owner?.name || 'Merchant'} • {m.city}, {m.state}
                            </p>
                            {m.deliveryAdminControl?.lastOverrideReason && (
                              <p className="text-[11px] text-amber-700 mt-1">
                                Last admin note: {m.deliveryAdminControl.lastOverrideReason}
                              </p>
                            )}
                          </td>
                          <td className="py-3 px-4 align-top space-y-1">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold mr-1 ${
                                m.deliveryAvailable
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              Delivery: {m.deliveryAvailable ? 'ON' : 'OFF'}
                            </span>
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                m.pickupAvailable
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              Pickup: {m.pickupAvailable ? 'ON' : 'OFF'}
                            </span>
                            <p className="text-[11px] text-slate-400">
                              3PL: {m.deliveryConfig.thirdPartyDeliveryEnabled ? 'Opted in' : 'Off'}
                            </p>
                          </td>
                          <td className="py-3 px-4 align-top">
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {m.deliveryConfig.usePlatformDefaults
                                ? 'Inherits Platform Defaults'
                                : `Store Fee: ${formatCurrency(m.deliveryConfig.defaultDeliveryFee)}`}
                            </p>
                            <p className="text-slate-500">
                              Zones: {m.zoneSummary.activeZones} active / {m.zoneSummary.totalZones} total
                              {m.deliveryConfig.enforceZones ? ' (Enforced)' : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 align-top">
                            <p>Min: {formatCurrency(m.minOrderAmount)}</p>
                            <p className="text-slate-500">
                              ETA:{' '}
                              {m.deliveryConfig.estimatedTimeMin && m.deliveryConfig.estimatedTimeMax
                                ? `${m.deliveryConfig.estimatedTimeMin}–${m.deliveryConfig.estimatedTimeMax} mins`
                                : 'Default/Unset'}
                            </p>
                          </td>
                          <td className="py-3 px-4 align-top text-right">
                            <button
                              type="button"
                              onClick={() => openEditMerchant(m)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Configure
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {merchantsData.pagination.totalPages > 1 && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Page {merchantsData.pagination.page} of {merchantsData.pagination.totalPages}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={!merchantsData.pagination.hasPrevPage}
                        onClick={() => setMerchantPage((p) => Math.max(1, p - 1))}
                        className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!merchantsData.pagination.hasNextPage}
                        onClick={() => setMerchantPage((p) => p + 1)}
                        className="p-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Tab 5: Audit History */}
      {activeTab === 'audit' && (
        <div className="rounded-2xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-6 space-y-3">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Delivery Settings & Zone Change History
          </h2>
          {!overview?.auditLogs || overview.auditLogs.length === 0 ? (
            <p className="text-xs text-slate-400">No administrative delivery changes recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {overview.auditLogs.map((log) => (
                <div
                  key={log._id}
                  className="p-3 rounded-xl border border-slate-100 dark:border-neutral-800 bg-slate-50/50 dark:bg-neutral-800/40 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{log.action}</p>
                    <p className="text-slate-600 dark:text-neutral-300 mt-0.5">
                      {log.details?.reason || log.details?.zoneName || 'Configuration updated'}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Actor: {log.actorEmail || log.actor} ({log.actorRole})
                    </p>
                  </div>
                  <span className="text-[11px] text-slate-400 whitespace-nowrap">
                    {formatDate(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Confirmation Dialog for Global Settings Update */}
      {confirmGlobalOpen && formCfg && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Confirm Platform Delivery Update
            </h3>
            <p className="text-xs text-slate-500">
              Changes apply immediately to new cart checks and checkouts. Existing orders preserve their original delivery fees and snapshots, and merchant-specific zones/configs remain untouched.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Audit Note (Optional)
              </label>
              <input
                type="text"
                value={globalReason}
                onChange={(e) => setGlobalReason(e.target.value)}
                placeholder="Reason for updating global delivery settings..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmGlobalOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingGlobal}
                onClick={() => void handleConfirmSaveGlobal()}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-amber-500 text-white dark:text-neutral-950 text-xs font-bold disabled:opacity-50"
              >
                {savingGlobal ? 'Saving...' : 'Confirm & Apply'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create / Edit Delivery Zone Modal */}
      {zoneModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="sticky top-0 bg-white dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 px-6 py-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingZone ? `Edit Delivery Zone: ${editingZone.name}` : 'Create Delivery Zone'}
              </h3>
              <button
                type="button"
                onClick={() => setZoneModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveZone} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Zone Scope</label>
                  <select
                    disabled={Boolean(editingZone)}
                    value={zoneForm.scope}
                    onChange={(e) =>
                      setZoneForm({ ...zoneForm, scope: e.target.value as 'platform' | 'business' })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800 disabled:opacity-60"
                  >
                    <option value="platform">Platform Service Area (Global)</option>
                    <option value="business">Merchant Business Zone</option>
                  </select>
                </div>

                {zoneForm.scope === 'business' && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Target Business
                    </label>
                    <select
                      disabled={Boolean(editingZone)}
                      value={zoneForm.businessId}
                      onChange={(e) => setZoneForm({ ...zoneForm, businessId: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800"
                    >
                      {(zonesData?.businesses || []).map((b) => (
                        <option key={b._id} value={b._id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Zone Name</label>
                  <input
                    type="text"
                    required
                    value={zoneForm.name}
                    onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })}
                    placeholder="e.g. Bengaluru Central PINs"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Boundary Type</label>
                  <select
                    value={zoneForm.zoneType}
                    onChange={(e) =>
                      setZoneForm({
                        ...zoneForm,
                        zoneType: e.target.value as 'pincode' | 'locality' | 'radius',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800"
                  >
                    <option value="pincode">PIN / Postal Codes</option>
                    <option value="locality">Locality / Neighbourhoods</option>
                    <option value="radius">Radius Distance (km)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={zoneForm.description}
                  onChange={(e) => setZoneForm({ ...zoneForm, description: e.target.value })}
                  placeholder="Optional zone description..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800"
                />
              </div>

              {zoneForm.zoneType === 'pincode' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Supported PIN / Postal Codes (comma separated)
                  </label>
                  <input
                    type="text"
                    required
                    value={zoneForm.postalCodesText}
                    onChange={(e) => setZoneForm({ ...zoneForm, postalCodesText: e.target.value })}
                    placeholder="560001, 560002, 560038"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800"
                  />
                </div>
              )}

              {zoneForm.zoneType === 'locality' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Supported Localities / Areas (comma separated)
                  </label>
                  <input
                    type="text"
                    required
                    value={zoneForm.localitiesText}
                    onChange={(e) => setZoneForm({ ...zoneForm, localitiesText: e.target.value })}
                    placeholder="Indiranagar, Koramangala, MG Road"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white dark:bg-neutral-800"
                  />
                </div>
              )}

              {zoneForm.zoneType === 'radius' && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Min km</label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={zoneForm.minRadiusKm}
                      onChange={(e) => setZoneForm({ ...zoneForm, minRadiusKm: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Max Radius km</label>
                    <input
                      type="number"
                      min="0.5"
                      step="0.5"
                      required
                      value={zoneForm.radiusKm}
                      onChange={(e) => setZoneForm({ ...zoneForm, radiusKm: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Center Lat</label>
                    <input
                      type="text"
                      value={zoneForm.centerLatitude}
                      onChange={(e) =>
                        setZoneForm({ ...zoneForm, centerLatitude: e.target.value })
                      }
                      placeholder="12.9716"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Center Lng</label>
                    <input
                      type="text"
                      value={zoneForm.centerLongitude}
                      onChange={(e) =>
                        setZoneForm({ ...zoneForm, centerLongitude: e.target.value })
                      }
                      placeholder="77.5946"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Pricing Type</label>
                  <select
                    value={zoneForm.pricingType}
                    onChange={(e) =>
                      setZoneForm({
                        ...zoneForm,
                        pricingType: e.target.value as 'fixed' | 'distance_based',
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  >
                    <option value="fixed">Fixed Fee (₹)</option>
                    <option value="distance_based">Distance Based (₹)</option>
                  </select>
                </div>

                {zoneForm.pricingType === 'fixed' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Delivery Fee (₹)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={zoneForm.deliveryFee}
                      onChange={(e) => setZoneForm({ ...zoneForm, deliveryFee: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Base Fee (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={zoneForm.baseFee}
                        onChange={(e) => setZoneForm({ ...zoneForm, baseFee: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Per-km Fee (₹)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={zoneForm.perKmFee}
                        onChange={(e) => setZoneForm({ ...zoneForm, perKmFee: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl border border-slate-200"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Min Order (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={zoneForm.minOrderAmount}
                    onChange={(e) => setZoneForm({ ...zoneForm, minOrderAmount: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Free Delivery &ge; (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={zoneForm.freeDeliveryThreshold}
                    onChange={(e) =>
                      setZoneForm({ ...zoneForm, freeDeliveryThreshold: e.target.value })
                    }
                    placeholder="Off"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ETA Min (m)</label>
                  <input
                    type="number"
                    min="5"
                    max="1440"
                    value={zoneForm.estimatedTimeMin}
                    onChange={(e) =>
                      setZoneForm({ ...zoneForm, estimatedTimeMin: e.target.value })
                    }
                    placeholder="25"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">ETA Max (m)</label>
                  <input
                    type="number"
                    min="5"
                    max="1440"
                    value={zoneForm.estimatedTimeMax}
                    onChange={(e) =>
                      setZoneForm({ ...zoneForm, estimatedTimeMax: e.target.value })
                    }
                    placeholder="45"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={zoneForm.isActive}
                  onChange={(e) => setZoneForm({ ...zoneForm, isActive: e.target.checked })}
                />
                Zone Active for Checkout
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setZoneModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingZone}
                  className="px-5 py-2 rounded-xl bg-slate-900 text-white font-bold disabled:opacity-50"
                >
                  {savingZone ? 'Saving...' : editingZone ? 'Update Zone' : 'Create Zone'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Merchant Override Modal */}
      {editingMerchant && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-neutral-900 rounded-2xl border border-slate-200 dark:border-neutral-800 max-w-lg w-full p-6 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Merchant Delivery Control: {editingMerchant.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditingMerchant(null)}
                className="p-1 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMerchantConfig} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
                  <input
                    type="checkbox"
                    checked={merchantForm.deliveryAvailable}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, deliveryAvailable: e.target.checked })
                    }
                  />
                  Delivery Available
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
                  <input
                    type="checkbox"
                    checked={merchantForm.pickupAvailable}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, pickupAvailable: e.target.checked })
                    }
                  />
                  Pickup Available
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
                  <input
                    type="checkbox"
                    checked={merchantForm.enforceZones}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, enforceZones: e.target.checked })
                    }
                  />
                  Enforce Business Zones
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
                  <input
                    type="checkbox"
                    checked={merchantForm.usePlatformDefaults}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, usePlatformDefaults: e.target.checked })
                    }
                  />
                  Use Platform Defaults
                </label>
              </div>

              <label className="flex items-center gap-2 p-2.5 rounded-lg border border-slate-200">
                <input
                  type="checkbox"
                  checked={merchantForm.thirdPartyDeliveryEnabled}
                  onChange={(e) =>
                    setMerchantForm({
                      ...merchantForm,
                      thirdPartyDeliveryEnabled: e.target.checked,
                    })
                  }
                />
                Allow Third-Party Delivery Fulfillment for this Store
              </label>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Store Delivery Fee (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={merchantForm.defaultDeliveryFee}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, defaultDeliveryFee: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Minimum Order (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={merchantForm.minOrderAmount}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, minOrderAmount: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Free Delivery &ge; (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={merchantForm.freeDeliveryThreshold}
                    onChange={(e) =>
                      setMerchantForm({ ...merchantForm, freeDeliveryThreshold: e.target.value })
                    }
                    placeholder="Unset"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">ETA Min</label>
                    <input
                      type="number"
                      min="5"
                      max="1440"
                      value={merchantForm.estimatedTimeMin}
                      onChange={(e) =>
                        setMerchantForm({ ...merchantForm, estimatedTimeMin: e.target.value })
                      }
                      className="w-full px-2 py-2 rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">ETA Max</label>
                    <input
                      type="number"
                      min="5"
                      max="1440"
                      value={merchantForm.estimatedTimeMax}
                      onChange={(e) =>
                        setMerchantForm({ ...merchantForm, estimatedTimeMax: e.target.value })
                      }
                      className="w-full px-2 py-2 rounded-lg border border-slate-200"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">
                  Mandatory Administrative Override Reason (minimum 5 characters)
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={5}
                  value={merchantForm.reason}
                  onChange={(e) => setMerchantForm({ ...merchantForm, reason: e.target.value })}
                  placeholder="Document why this merchant setting is being modified..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMerchant(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMerchant}
                  className="px-5 py-2 rounded-xl bg-slate-900 text-white font-bold disabled:opacity-50"
                >
                  {savingMerchant ? 'Saving...' : 'Save & Audit Override'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
