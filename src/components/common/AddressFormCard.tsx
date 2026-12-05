import React, { useState } from 'react';
import { api } from '../../services/api.js';
import { AddressType, UserAddress } from '../../types/index.js';
import {
  SUPPORTED_COUNTRIES,
  emptyAddressForm,
  validateClientAddress,
} from '../../utils/addressValidation.js';
import { getUserCurrentLocation } from '../../utils/location.js';
import { DeliveryZoneMap } from '../business/DeliveryZoneMap.js';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  Home,
  MapPin,
  MapPinned,
  X,
} from 'lucide-react';

interface AddressFormCardProps {
  initialAddress?: UserAddress | null;
  defaultName?: string;
  defaultPhone?: string;
  title?: string;
  allowMapPicker?: boolean;
  storeCenter?: { latitude: number; longitude: number; name?: string } | null;
  onSaved: (savedAddress: UserAddress, updatedAddresses: UserAddress[]) => void;
  onCancel: () => void;
}

export const AddressFormCard: React.FC<AddressFormCardProps> = ({
  initialAddress,
  defaultName = '',
  defaultPhone = '',
  title,
  allowMapPicker = false,
  storeCenter = null,
  onSaved,
  onCancel,
}) => {
  const editingId = initialAddress?._id || null;

  const [form, setForm] = useState<UserAddress>(() => {
    if (initialAddress) {
      return {
        fullName: initialAddress.fullName || defaultName,
        phone: initialAddress.phone || defaultPhone,
        houseNumber: initialAddress.houseNumber || '',
        street: initialAddress.street || '',
        area: initialAddress.area || '',
        city: initialAddress.city || '',
        state: initialAddress.state || '',
        postalCode: initialAddress.postalCode || '',
        country: initialAddress.country || 'India',
        landmark: initialAddress.landmark || '',
        addressType: initialAddress.addressType || 'Home',
        label: initialAddress.label || initialAddress.addressType || 'Home',
        latitude: typeof initialAddress.latitude === 'number' ? initialAddress.latitude : null,
        longitude: typeof initialAddress.longitude === 'number' ? initialAddress.longitude : null,
        isDefault: Boolean(initialAddress.isDefault),
      };
    }
    return emptyAddressForm(defaultName, defaultPhone);
  });

  const [saving, setSaving] = useState(false);
  const [showPinMap, setShowPinMap] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);

  const isIndiaSelected = ['india', 'in', 'bharat'].includes(form.country.trim().toLowerCase());

  const renderAddressTypeIcon = (type: AddressType) => {
    if (type === 'Work') return <Briefcase className="w-3.5 h-3.5 text-sky-500" />;
    if (type === 'Other') return <MapPinned className="w-3.5 h-3.5 text-purple-500" />;
    return <Home className="w-3.5 h-3.5 text-amber-500" />;
  };

  const handleSubmit = async () => {
    setFeedback(null);
    const validationError = validateClientAddress(form);
    if (validationError) {
      setFeedback({ text: validationError, error: true });
      return;
    }

    const payload: UserAddress = {
      ...form,
      fullName: form.fullName.trim(),
      phone: form.phone.trim(),
      houseNumber: form.houseNumber.trim(),
      street: form.street.trim(),
      area: (form.area || '').trim(),
      landmark: (form.landmark || '').trim(),
      city: form.city.trim(),
      state: form.state.trim(),
      postalCode: form.postalCode.trim(),
      country: form.country.trim(),
      label:
        form.addressType === 'Other' && form.label && form.label.trim()
          ? form.label.trim()
          : form.addressType,
    };

    setSaving(true);
    const res = editingId
      ? await api.updateAddress(editingId, payload)
      : await api.addAddress(payload);
    setSaving(false);

    if (res.success && res.data) {
      const updatedList = Array.isArray((res as any).addresses)
        ? ((res as any).addresses as UserAddress[])
        : [res.data as UserAddress];
      onSaved(res.data as UserAddress, updatedList);
    } else {
      setFeedback({ text: res.message || 'Unable to save delivery address.', error: true });
    }
  };

  return (
    <div className="p-5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
          {title || (editingId ? 'Edit Delivery Address' : 'Add New Delivery Address')}
        </h3>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close address form"
          className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
            feedback.error
              ? 'bg-red-50 text-red-600 dark:bg-red-950/40 dark:text-red-400'
              : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
          }`}
        >
          {feedback.error ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Address Type Pills */}
      <div className="space-y-2">
        <span className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
          Address Label *
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {(['Home', 'Work', 'Other'] as AddressType[]).map(type => (
            <button
              key={type}
              type="button"
              onClick={() =>
                setForm(prev => ({
                  ...prev,
                  addressType: type,
                  label: type === 'Other' && prev.addressType === 'Other' ? prev.label : type,
                }))
              }
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                form.addressType === type
                  ? 'bg-amber-500 text-neutral-950 border-amber-500'
                  : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700'
              }`}
            >
              {renderAddressTypeIcon(type)}
              {type}
            </button>
          ))}
        </div>
        {form.addressType === 'Other' && (
          <input
            type="text"
            value={form.label === 'Other' ? '' : form.label || ''}
            onChange={e => setForm(prev => ({ ...prev, label: e.target.value }))}
            placeholder="Optional custom label (e.g. Parents' House, Studio)"
            className="w-full sm:w-64 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            Recipient Full Name *
          </label>
          <input
            type="text"
            value={form.fullName}
            onChange={e => setForm(prev => ({ ...prev, fullName: e.target.value }))}
            placeholder="Full name"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            Mobile Number *
          </label>
          <input
            type="tel"
            value={form.phone}
            onChange={e => setForm(prev => ({ ...prev, phone: e.target.value }))}
            placeholder="+91 98765 43210"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            House / Flat / Building No. *
          </label>
          <input
            type="text"
            value={form.houseNumber}
            onChange={e => setForm(prev => ({ ...prev, houseNumber: e.target.value }))}
            placeholder="e.g. Flat 4B, 18/2"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            Street / Road *
          </label>
          <input
            type="text"
            value={form.street}
            onChange={e => setForm(prev => ({ ...prev, street: e.target.value }))}
            placeholder="e.g. 100ft Ring Road"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            Area / Locality *
          </label>
          <input
            type="text"
            value={form.area || ''}
            onChange={e => setForm(prev => ({ ...prev, area: e.target.value }))}
            placeholder="e.g. Indiranagar, RS Puram"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            Landmark (Optional)
          </label>
          <input
            type="text"
            value={form.landmark || ''}
            onChange={e => setForm(prev => ({ ...prev, landmark: e.target.value }))}
            placeholder="e.g. Near Metro Station"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            City *
          </label>
          <input
            type="text"
            value={form.city}
            onChange={e => setForm(prev => ({ ...prev, city: e.target.value }))}
            placeholder="e.g. Bengaluru"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            State / Province *
          </label>
          <input
            type="text"
            value={form.state}
            onChange={e => setForm(prev => ({ ...prev, state: e.target.value }))}
            placeholder="e.g. Karnataka"
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            Country *
          </label>
          <select
            value={SUPPORTED_COUNTRIES.includes(form.country) ? form.country : 'Other'}
            onChange={e => {
              const val = e.target.value;
              setForm(prev => ({ ...prev, country: val === 'Other' ? '' : val }));
            }}
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          >
            {SUPPORTED_COUNTRIES.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="Other">Other Country</option>
          </select>
          {!SUPPORTED_COUNTRIES.includes(form.country) && (
            <input
              type="text"
              value={form.country}
              onChange={e => setForm(prev => ({ ...prev, country: e.target.value }))}
              placeholder="Enter country name"
              className="mt-2 w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
            />
          )}
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
            {isIndiaSelected ? 'PIN Code (6 digits) *' : 'Postal / ZIP Code *'}
          </label>
          <input
            type="text"
            value={form.postalCode}
            onChange={e => setForm(prev => ({ ...prev, postalCode: e.target.value }))}
            placeholder={isIndiaSelected ? 'e.g. 560001' : 'e.g. SW1A 1AA or 94107'}
            className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
          />
        </div>

        <div className="sm:col-span-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
              Location Pin (Optional)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const coords = await getUserCurrentLocation(4000);
                  if (coords) {
                    setForm(prev => ({
                      ...prev,
                      latitude: coords.latitude,
                      longitude: coords.longitude,
                    }));
                    setFeedback({
                      text: `Pinned current coordinates [${coords.latitude}, ${coords.longitude}].`,
                      error: false,
                    });
                  } else {
                    setFeedback({
                      text: 'Location permission denied or unavailable. You may enter coordinates manually.',
                      error: true,
                    });
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
              >
                <MapPinned className="w-3 h-3" /> Use My Location
              </button>

              {allowMapPicker && (
                <button
                  type="button"
                  onClick={() => setShowPinMap(prev => !prev)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 bg-white dark:bg-neutral-900"
                >
                  <MapPin className="w-3 h-3 text-amber-500" />
                  {showPinMap ? 'Hide Map Picker' : 'Pin on Map'}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="number"
              step="any"
              value={form.latitude ?? ''}
              onChange={e =>
                setForm(prev => ({
                  ...prev,
                  latitude: e.target.value === '' ? null : Number(e.target.value),
                }))
              }
              placeholder="Latitude (e.g. 11.0168)"
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
            />
            <input
              type="number"
              step="any"
              value={form.longitude ?? ''}
              onChange={e =>
                setForm(prev => ({
                  ...prev,
                  longitude: e.target.value === '' ? null : Number(e.target.value),
                }))
              }
              placeholder="Longitude (e.g. 76.9558)"
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
            />
          </div>

          {allowMapPicker && showPinMap && (
            <DeliveryZoneMap
              centerLatitude={storeCenter?.latitude ?? form.latitude ?? 11.0168}
              centerLongitude={storeCenter?.longitude ?? form.longitude ?? 76.9558}
              storeName={storeCenter?.name || 'Store'}
              pinCoordinates={
                typeof form.latitude === 'number' && typeof form.longitude === 'number'
                  ? { latitude: form.latitude, longitude: form.longitude }
                  : null
              }
              onPickCoordinates={(lat, lng) => {
                setForm(prev => ({ ...prev, latitude: lat, longitude: lng }));
              }}
              height="200px"
            />
          )}
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer pt-1">
        <input
          type="checkbox"
          checked={Boolean(form.isDefault)}
          onChange={e => setForm(prev => ({ ...prev, isDefault: e.target.checked }))}
          className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
        />
        <span>Set as my default delivery address</span>
      </label>

      <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-700">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="px-4 py-2 rounded-xl text-xs font-semibold bg-neutral-200/70 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={saving}
          className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs disabled:opacity-50"
        >
          {saving ? 'Saving...' : editingId ? 'Update Address' : 'Save Address'}
        </button>
      </div>
    </div>
  );
};
