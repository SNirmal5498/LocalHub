import React, { useEffect, useState } from 'react';
import { DeliveryPricingType, DeliveryZone, DeliveryZoneType } from '../../types/index.js';
import { DeliveryZoneMap } from './DeliveryZoneMap.js';
import { X, AlertCircle, MapPin, Hash, Compass } from 'lucide-react';

interface DeliveryZoneFormModalProps {
  isOpen: boolean;
  businessId: string;
  storeName: string;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  editingZone: DeliveryZone | null;
  onClose: () => void;
  onSaved: (zone: DeliveryZone) => void;
  onSubmitZone: (payload: Record<string, any>, existingId?: string) => Promise<{
    success: boolean;
    message?: string;
    data?: DeliveryZone;
  }>;
}

const ZONE_COLORS = ['#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#ef4444'];

export const DeliveryZoneFormModal: React.FC<DeliveryZoneFormModalProps> = ({
  isOpen,
  businessId,
  storeName,
  storeLatitude,
  storeLongitude,
  editingZone,
  onClose,
  onSaved,
  onSubmitZone,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [zoneType, setZoneType] = useState<DeliveryZoneType>('pincode');
  const [postalCodesText, setPostalCodesText] = useState('');
  const [localitiesText, setLocalitiesText] = useState('');
  const [minRadiusKm, setMinRadiusKm] = useState('0');
  const [radiusKm, setRadiusKm] = useState('5');
  const [centerLatitude, setCenterLatitude] = useState('');
  const [centerLongitude, setCenterLongitude] = useState('');
  const [maxDistanceKm, setMaxDistanceKm] = useState('');
  const [priority, setPriority] = useState('300');
  const [pricingType, setPricingType] = useState<DeliveryPricingType>('fixed');
  const [deliveryFee, setDeliveryFee] = useState('30');
  const [baseFee, setBaseFee] = useState('25');
  const [baseDistanceKm, setBaseDistanceKm] = useState('2');
  const [perKmFee, setPerKmFee] = useState('10');
  const [additionalFee, setAdditionalFee] = useState('0');
  const [minOrderAmount, setMinOrderAmount] = useState('0');
  const [freeDeliveryThreshold, setFreeDeliveryThreshold] = useState('');
  const [hasEstimate, setHasEstimate] = useState(true);
  const [estimatedTimeMin, setEstimatedTimeMin] = useState('30');
  const [estimatedTimeMax, setEstimatedTimeMax] = useState('45');
  const [color, setColor] = useState('#f59e0b');
  const [isActive, setIsActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (editingZone) {
      setName(editingZone.name || '');
      setDescription(editingZone.description || '');
      setZoneType(editingZone.zoneType);
      setPostalCodesText((editingZone.postalCodes || []).join(', '));
      setLocalitiesText((editingZone.localities || []).join(', '));
      setMinRadiusKm(String(editingZone.minRadiusKm ?? 0));
      setRadiusKm(String(editingZone.radiusKm ?? 5));
      setCenterLatitude(
        typeof editingZone.centerLatitude === 'number' ? String(editingZone.centerLatitude) : ''
      );
      setCenterLongitude(
        typeof editingZone.centerLongitude === 'number' ? String(editingZone.centerLongitude) : ''
      );
      setMaxDistanceKm(
        typeof editingZone.maxDistanceKm === 'number' ? String(editingZone.maxDistanceKm) : ''
      );
      setPriority(String(editingZone.priority ?? 100));
      setPricingType(editingZone.pricingType || 'fixed');
      setDeliveryFee(String(editingZone.deliveryFee ?? 0));
      setBaseFee(String(editingZone.baseFee ?? 0));
      setBaseDistanceKm(String(editingZone.baseDistanceKm ?? 0));
      setPerKmFee(String(editingZone.perKmFee ?? 0));
      setAdditionalFee(String(editingZone.additionalFee ?? 0));
      setMinOrderAmount(String(editingZone.minOrderAmount ?? 0));
      setFreeDeliveryThreshold(
        editingZone.freeDeliveryThreshold !== null && editingZone.freeDeliveryThreshold !== undefined
          ? String(editingZone.freeDeliveryThreshold)
          : ''
      );
      const zoneHasEst =
        typeof editingZone.estimatedTimeMin === 'number' &&
        typeof editingZone.estimatedTimeMax === 'number';
      setHasEstimate(zoneHasEst);
      setEstimatedTimeMin(zoneHasEst ? String(editingZone.estimatedTimeMin) : '30');
      setEstimatedTimeMax(zoneHasEst ? String(editingZone.estimatedTimeMax) : '45');
      setColor(editingZone.color || '#f59e0b');
      setIsActive(editingZone.isActive !== false);
    } else {
      setName('');
      setDescription('');
      setZoneType('pincode');
      setPostalCodesText('');
      setLocalitiesText('');
      setMinRadiusKm('0');
      setRadiusKm('5');
      setCenterLatitude('');
      setCenterLongitude('');
      setMaxDistanceKm('');
      setPriority('300');
      setPricingType('fixed');
      setDeliveryFee('30');
      setBaseFee('25');
      setBaseDistanceKm('2');
      setPerKmFee('10');
      setAdditionalFee('0');
      setMinOrderAmount('0');
      setFreeDeliveryThreshold('');
      setHasEstimate(true);
      setEstimatedTimeMin('30');
      setEstimatedTimeMax('45');
      setColor('#f59e0b');
      setIsActive(true);
    }
  }, [isOpen, editingZone]);

  if (!isOpen) return null;

  const handleZoneTypeChange = (nextType: DeliveryZoneType) => {
    setZoneType(nextType);
    if (!editingZone) {
      setPriority(nextType === 'pincode' ? '300' : nextType === 'locality' ? '200' : '100');
    }
  };

  const resolvedPreviewLat =
    centerLatitude.trim() && !Number.isNaN(Number(centerLatitude))
      ? Number(centerLatitude)
      : storeLatitude ?? null;
  const resolvedPreviewLng =
    centerLongitude.trim() && !Number.isNaN(Number(centerLongitude))
      ? Number(centerLongitude)
      : storeLongitude ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (name.trim().length < 2 || name.trim().length > 80) {
      setError('Zone name must be between 2 and 80 characters.');
      return;
    }

    if (zoneType === 'pincode') {
      const pins = postalCodesText
        .split(/[\n,;]+/)
        .map(p => p.trim().replace(/\s+/g, '').toUpperCase())
        .filter(Boolean);
      if (pins.length === 0) {
        setError('Please enter at least one PIN or postal code.');
        return;
      }
      const badPin = pins.find(p => !/^[A-Z0-9][A-Z0-9-]{1,10}[A-Z0-9]$|^[0-9]{3,10}$/.test(p));
      if (badPin) {
        setError(`Invalid PIN/postal code format: "${badPin}".`);
        return;
      }
    } else if (zoneType === 'locality') {
      const locs = localitiesText
        .split(/[\n,;]+/)
        .map(l => l.trim())
        .filter(Boolean);
      if (locs.length === 0) {
        setError('Please enter at least one locality or neighbourhood name.');
        return;
      }
    } else {
      const minR = Number(minRadiusKm || 0);
      const maxR = Number(radiusKm);
      if (!Number.isFinite(maxR) || maxR <= 0 || maxR > 200 || minR < 0 || minR >= maxR) {
        setError('Please enter a valid radius range (outer radius 0.1–200 km, min < max).');
        return;
      }
    }

    let parsedEstMin: number | null = null;
    let parsedEstMax: number | null = null;
    if (hasEstimate) {
      parsedEstMin = Number(estimatedTimeMin);
      parsedEstMax = Number(estimatedTimeMax);
      if (
        !Number.isInteger(parsedEstMin) ||
        !Number.isInteger(parsedEstMax) ||
        parsedEstMin < 5 ||
        parsedEstMax > 1440 ||
        parsedEstMin > parsedEstMax
      ) {
        setError('Estimated delivery time must use whole minutes between 5 and 1440, with min <= max.');
        return;
      }
    }

    setSaving(true);

    const payload: Record<string, any> = {
      businessId,
      name: name.trim(),
      description: description.trim(),
      zoneType,
      priority: Number(priority),
      pricingType,
      additionalFee: Number(additionalFee || 0),
      minOrderAmount: Number(minOrderAmount || 0),
      freeDeliveryThreshold: freeDeliveryThreshold.trim() ? Number(freeDeliveryThreshold) : null,
      estimatedTimeMin: parsedEstMin,
      estimatedTimeMax: parsedEstMax,
      color,
      isActive,
    };

    if (zoneType === 'pincode') {
      payload.postalCodes = postalCodesText;
    } else if (zoneType === 'locality') {
      payload.localities = localitiesText;
    } else {
      payload.minRadiusKm = Number(minRadiusKm || 0);
      payload.radiusKm = Number(radiusKm);
    }

    if (centerLatitude.trim() && centerLongitude.trim()) {
      payload.centerLatitude = Number(centerLatitude);
      payload.centerLongitude = Number(centerLongitude);
    } else if (centerLatitude.trim() || centerLongitude.trim()) {
      setSaving(false);
      setError('Both center latitude and longitude must be entered together, or leave both blank to use store coordinates.');
      return;
    } else {
      payload.centerLatitude = null;
      payload.centerLongitude = null;
    }

    payload.maxDistanceKm = maxDistanceKm.trim() ? Number(maxDistanceKm) : null;

    if (pricingType === 'fixed') {
      payload.deliveryFee = Number(deliveryFee || 0);
    } else {
      payload.baseFee = Number(baseFee || 0);
      payload.baseDistanceKm = Number(baseDistanceKm || 0);
      payload.perKmFee = Number(perKmFee || 0);
    }

    const res = await onSubmitZone(payload, editingZone?._id);
    setSaving(false);

    if (res.success && res.data) {
      onSaved(res.data);
      onClose();
    } else {
      setError(res.message || 'Unable to save delivery zone.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs overflow-y-auto">
      <div className="w-full max-w-2xl rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden my-8">
        <div className="px-6 py-4 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
          <div>
            <h2 className="text-base font-black text-neutral-900 dark:text-white">
              {editingZone ? `Edit Zone: ${editingZone.name}` : 'Create Delivery Zone'}
            </h2>
            <p className="text-[11px] text-neutral-500">
              Define coverage rules, delivery pricing, thresholds, and estimated delivery windows
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Zone Identity */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Zone Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Central City (PINs) or Within 5 km"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Short Note (Optional)
              </label>
              <input
                type="text"
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="e.g. Express morning & evening slots"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>

          {/* Zone Type Tabs */}
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-2">
              Coverage Method *
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'pincode', label: 'PIN / Postal Codes', icon: Hash },
                  { id: 'locality', label: 'Localities / Areas', icon: MapPin },
                  { id: 'radius', label: 'Distance Radius (km)', icon: Compass },
                ] as const
              ).map(opt => {
                const Icon = opt.icon;
                const active = zoneType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleZoneTypeChange(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all flex items-center gap-2 ${
                      active
                        ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 font-bold'
                        : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0 text-amber-500" />
                    <span className="text-xs">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Coverage Criteria */}
          {zoneType === 'pincode' && (
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Covered PIN / Postal Codes (comma or line separated) *
              </label>
              <textarea
                rows={2}
                required
                value={postalCodesText}
                onChange={e => setPostalCodesText(e.target.value)}
                placeholder="e.g. 641001, 641002, 641018"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white font-mono"
              />
            </div>
          )}

          {zoneType === 'locality' && (
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Covered Localities / Neighbourhoods / Cities (comma separated) *
              </label>
              <textarea
                rows={2}
                required
                value={localitiesText}
                onChange={e => setLocalitiesText(e.target.value)}
                placeholder="e.g. RS Puram, Gandhipuram, Race Course, Saibaba Colony"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          )}

          {zoneType === 'radius' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Inner Minimum Distance (km)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={minRadiusKm}
                    onChange={e => setMinRadiusKm(e.target.value)}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                    Maximum Delivery Radius (km) *
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    required
                    value={radiusKm}
                    onChange={e => setRadiusKm(e.target.value)}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Custom Center Latitude (Optional — defaults to store location)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={centerLatitude}
                    onChange={e => setCenterLatitude(e.target.value)}
                    placeholder={storeLatitude ? String(storeLatitude) : 'e.g. 11.0168'}
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Custom Center Longitude (Optional)
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={centerLongitude}
                    onChange={e => setCenterLongitude(e.target.value)}
                    placeholder={storeLongitude ? String(storeLongitude) : 'e.g. 76.9558'}
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  />
                </div>
              </div>

              <DeliveryZoneMap
                centerLatitude={resolvedPreviewLat}
                centerLongitude={resolvedPreviewLng}
                storeName={storeName}
                previewRadiusKm={Number(radiusKm) || null}
                previewMinRadiusKm={Number(minRadiusKm) || 0}
                previewColor={color}
                onPickCoordinates={(lat, lng) => {
                  setCenterLatitude(String(lat));
                  setCenterLongitude(String(lng));
                }}
                height="200px"
              />
            </div>
          )}

          {/* Pricing Model */}
          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-neutral-900 dark:text-white">
                Delivery Fee Rule (₹)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPricingType('fixed')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold ${
                    pricingType === 'fixed'
                      ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                      : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-700'
                  }`}
                >
                  Fixed Fee
                </button>
                <button
                  type="button"
                  onClick={() => setPricingType('distance_based')}
                  className={`px-3 py-1 rounded-lg text-[11px] font-bold ${
                    pricingType === 'distance_based'
                      ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                      : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-700'
                  }`}
                >
                  Distance-Based (Per km)
                </button>
              </div>
            </div>

            {pricingType === 'fixed' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Fixed Delivery Fee (₹) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={deliveryFee}
                    onChange={e => setDeliveryFee(e.target.value)}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Optional Additional Surcharge (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={additionalFee}
                    onChange={e => setAdditionalFee(e.target.value)}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Base Fee (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={baseFee}
                    onChange={e => setBaseFee(e.target.value)}
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Included km
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    value={baseDistanceKm}
                    onChange={e => setBaseDistanceKm(e.target.value)}
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Extra ₹ / km
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={perKmFee}
                    onChange={e => setPerKmFee(e.target.value)}
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                    Surcharge (₹)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={additionalFee}
                    onChange={e => setAdditionalFee(e.target.value)}
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Zone Min. Order (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={minOrderAmount}
                  onChange={e => setMinOrderAmount(e.target.value)}
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Free Delivery Above (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={freeDeliveryThreshold}
                  onChange={e => setFreeDeliveryThreshold(e.target.value)}
                  placeholder="Optional e.g. 499"
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Max Distance Cap (km)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={maxDistanceKm}
                  onChange={e => setMaxDistanceKm(e.target.value)}
                  placeholder="Optional cap"
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Timing, Priority & Status */}
          <div className="space-y-3">
            <label className="flex items-center justify-between p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-800/40 cursor-pointer">
              <div>
                <span className="text-xs font-bold text-neutral-900 dark:text-white block">
                  Include Approximate Delivery Time Estimate
                </span>
                <span className="text-[11px] text-neutral-500">
                  Shown to customers as an approximate range (e.g. Estimated delivery: 30–45 minutes), never as a guaranteed arrival time.
                </span>
              </div>
              <input
                type="checkbox"
                checked={hasEstimate}
                onChange={e => setHasEstimate(e.target.checked)}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Est. Min (mins)
                </label>
                <input
                  type="number"
                  min="5"
                  max="1440"
                  disabled={!hasEstimate}
                  required={hasEstimate}
                  value={hasEstimate ? estimatedTimeMin : ''}
                  placeholder={hasEstimate ? '30' : 'Unconfigured'}
                  onChange={e => setEstimatedTimeMin(e.target.value)}
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Est. Max (mins)
                </label>
                <input
                  type="number"
                  min="5"
                  max="1440"
                  disabled={!hasEstimate}
                  required={hasEstimate}
                  value={hasEstimate ? estimatedTimeMax : ''}
                  placeholder={hasEstimate ? '45' : 'Unconfigured'}
                  onChange={e => setEstimatedTimeMax(e.target.value)}
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50"
                />
              </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Match Priority
              </label>
              <input
                type="number"
                min="0"
                max="1000"
                value={priority}
                onChange={e => setPriority(e.target.value)}
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                Map Color
              </label>
              <div className="flex items-center gap-1.5 pt-1.5">
                {ZONE_COLORS.map(c => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    style={{ backgroundColor: c }}
                    className={`w-5 h-5 rounded-full transition-transform ${
                      color === c ? 'ring-2 ring-offset-2 ring-neutral-900 dark:ring-white scale-110' : ''
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={e => setIsActive(e.target.checked)}
              className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
            />
            <span>Zone Active (Immediately available for customer delivery checks)</span>
          </label>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-neutral-100 dark:border-neutral-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-neutral-950 shadow-sm disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingZone ? 'Save Zone Changes' : 'Create Delivery Zone'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
