import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.js';
import { api } from '../services/api.js';
import { AddressType, UserAddress } from '../types/index.js';
import { getUserCurrentLocation } from '../utils/location.js';
import {
  User,
  Phone,
  Mail,
  CheckCircle2,
  AlertCircle,
  Camera,
  MapPin,
  Plus,
  Trash2,
  Pencil,
  Star,
  ShoppingBag,
  Heart,
  Clock,
  X,
  Home,
  Briefcase,
  MapPinned,
  AlertTriangle,
} from 'lucide-react';

const SUPPORTED_COUNTRIES = [
  'India',
  'United States',
  'United Kingdom',
  'Canada',
  'United Arab Emirates',
  'Singapore',
  'Australia',
];

function emptyAddressForm(defaultName = '', defaultPhone = ''): UserAddress {
  return {
    fullName: defaultName,
    phone: defaultPhone,
    houseNumber: '',
    street: '',
    city: '',
    state: '',
    postalCode: '',
    country: 'India',
    landmark: '',
    addressType: 'Home',
    latitude: null,
    longitude: null,
    isDefault: false,
  };
}

export const CustomerProfilePage: React.FC = () => {
  const { user, updateUser } = useAuth();

  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [profileImage, setProfileImage] = useState(user?.profileImage || '');
  const [addresses, setAddresses] = useState<UserAddress[]>(user?.addresses || []);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ text: string; error: boolean } | null>(null);

  // Saved address form state (create or edit)
  const [addressFormOpen, setAddressFormOpen] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState<string | null>(null);
  const [addressForm, setAddressForm] = useState<UserAddress>(() =>
    emptyAddressForm(user?.name || '', user?.phone || '')
  );
  const [savingAddress, setSavingAddress] = useState(false);
  const [addressMsg, setAddressMsg] = useState<{ text: string; error: boolean } | null>(null);

  // Delete confirmation modal state
  const [addressToDelete, setAddressToDelete] = useState<UserAddress | null>(null);
  const [deletingAddress, setDeletingAddress] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadProfileData() {
      if (!user) {
        setLoadingProfile(false);
        return;
      }
      setLoadingProfile(true);
      const [profRes, addrRes] = await Promise.all([api.getProfile(), api.getAddresses()]);
      if (!active) return;

      if (profRes.success && profRes.data) {
        updateUser(profRes.data);
        setName(profRes.data.name || '');
        setPhone(profRes.data.phone || '');
        setProfileImage(profRes.data.profileImage || '');
      }
      if (addrRes.success && Array.isArray(addrRes.data)) {
        setAddresses(addrRes.data);
      } else if (profRes.success && Array.isArray(profRes.data?.addresses)) {
        setAddresses(profRes.data.addresses);
      }
      setLoadingProfile(false);
    }
    loadProfileData();
    return () => {
      active = false;
    };
  }, []);

  if (!user) {
    return (
      <div className="py-20 text-center text-xs text-neutral-500">
        Please sign in to view your profile settings.
      </div>
    );
  }

  const handleImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setProfileImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);

    const cleanName = name.trim();
    const cleanPhone = phone.trim();

    if (cleanName.length < 2 || cleanName.length > 100) {
      setProfileMsg({ text: 'Full name must be between 2 and 100 characters.', error: true });
      return;
    }

    const phoneDigits = cleanPhone.replace(/\D/g, '').length;
    if (cleanPhone && (!/^[+]?[0-9\s\-().]{10,15}$/.test(cleanPhone) || phoneDigits < 10 || phoneDigits > 15)) {
      setProfileMsg({ text: 'Please enter a valid phone number (10 to 15 digits).', error: true });
      return;
    }

    setSavingProfile(true);
    const res = await api.updateProfile({ name: cleanName, phone: cleanPhone, profileImage });
    setSavingProfile(false);

    if (res.success && res.data) {
      updateUser(res.data);
      setProfileMsg({ text: 'Profile updated successfully.', error: false });
    } else {
      setProfileMsg({ text: res.message || 'Failed to update profile.', error: true });
    }
  };

  const openAddAddressForm = () => {
    setEditingAddressId(null);
    setAddressForm(emptyAddressForm(name || user.name, phone || user.phone || ''));
    setAddressMsg(null);
    setAddressFormOpen(true);
  };

  const openEditAddressForm = (addr: UserAddress) => {
    setEditingAddressId(addr._id || null);
    setAddressForm({
      fullName: addr.fullName || '',
      phone: addr.phone || '',
      houseNumber: addr.houseNumber || '',
      street: addr.street || '',
      city: addr.city || '',
      state: addr.state || '',
      postalCode: addr.postalCode || '',
      country: addr.country || 'India',
      landmark: addr.landmark || '',
      addressType: addr.addressType || 'Home',
      latitude: typeof addr.latitude === 'number' ? addr.latitude : null,
      longitude: typeof addr.longitude === 'number' ? addr.longitude : null,
      isDefault: Boolean(addr.isDefault),
    });
    setAddressMsg(null);
    setAddressFormOpen(true);
  };

  const validateClientAddress = (form: UserAddress): string | null => {
    if (form.fullName.trim().length < 2) return 'Full name is required (at least 2 characters).';
    const digits = form.phone.replace(/\D/g, '').length;
    if (!/^[+]?[0-9\s\-().]{10,15}$/.test(form.phone.trim()) || digits < 10 || digits > 15) {
      return 'Please enter a valid contact phone number (10 to 15 digits).';
    }
    if (!form.houseNumber.trim()) return 'House or door number is required.';
    if (form.street.trim().length < 2) return 'Street or area is required.';
    if (form.city.trim().length < 2) return 'City is required.';
    if (form.state.trim().length < 2) return 'State or province is required.';
    if (form.country.trim().length < 2) return 'Country is required.';

    const isIndia = ['india', 'in', 'bharat'].includes(form.country.trim().toLowerCase());
    const cleanPostal = isIndia ? form.postalCode.replace(/\s+/g, '') : form.postalCode.trim();
    if (isIndia) {
      if (!/^[1-9][0-9]{5}$/.test(cleanPostal)) {
        return 'Please enter a valid 6-digit Indian PIN code (e.g. 560001).';
      }
    } else if (!/^[A-Za-z0-9][A-Za-z0-9\s-]{1,10}[A-Za-z0-9]$/.test(cleanPostal)) {
      return 'Please enter a valid postal code (3 to 12 characters).';
    }
    return null;
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddressMsg(null);

    const validationError = validateClientAddress(addressForm);
    if (validationError) {
      setAddressMsg({ text: validationError, error: true });
      return;
    }

    setSavingAddress(true);
    const res = editingAddressId
      ? await api.updateAddress(editingAddressId, addressForm)
      : await api.addAddress(addressForm);
    setSavingAddress(false);

    if (res.success) {
      const updatedList = Array.isArray((res as any).addresses)
        ? ((res as any).addresses as UserAddress[])
        : addresses;
      setAddresses(updatedList);
      updateUser({ ...user, addresses: updatedList });
      setAddressFormOpen(false);
      setEditingAddressId(null);
      setAddressMsg({
        text: editingAddressId ? 'Delivery address updated.' : 'New delivery address saved.',
        error: false,
      });
    } else {
      setAddressMsg({ text: res.message || 'Unable to save address.', error: true });
    }
  };

  const handleSetDefaultAddress = async (addressId: string) => {
    setAddressMsg(null);
    const res = await api.setDefaultAddress(addressId);
    if (res.success) {
      const updatedList = Array.isArray((res as any).addresses)
        ? ((res as any).addresses as UserAddress[])
        : addresses;
      setAddresses(updatedList);
      updateUser({ ...user, addresses: updatedList });
      setAddressMsg({ text: 'Default delivery address updated.', error: false });
    } else {
      setAddressMsg({ text: res.message || 'Failed to update default address.', error: true });
    }
  };

  const confirmDeleteAddress = async () => {
    if (!addressToDelete?._id) return;
    setDeletingAddress(true);
    setAddressMsg(null);
    const res = await api.deleteAddress(addressToDelete._id);
    setDeletingAddress(false);

    if (res.success) {
      const updatedList = Array.isArray((res as any).addresses)
        ? ((res as any).addresses as UserAddress[])
        : addresses.filter(a => a._id !== addressToDelete._id);
      setAddresses(updatedList);
      updateUser({ ...user, addresses: updatedList });
      setAddressToDelete(null);
      setAddressMsg({ text: 'Delivery address removed.', error: false });
    } else {
      setAddressMsg({ text: res.message || 'Unable to delete address.', error: true });
      setAddressToDelete(null);
    }
  };

  const renderAddressTypeIcon = (type: AddressType) => {
    if (type === 'Work') return <Briefcase className="w-3.5 h-3.5 text-sky-500" />;
    if (type === 'Other') return <MapPinned className="w-3.5 h-3.5 text-purple-500" />;
    return <Home className="w-3.5 h-3.5 text-amber-500" />;
  };

  const isIndiaSelected = ['india', 'in', 'bharat'].includes(addressForm.country.trim().toLowerCase());

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
            Profile & Saved Addresses
          </h1>
          <p className="text-xs sm:text-sm text-neutral-500">
            Manage your personal account information and local delivery destinations
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <Link
            to="/customer/orders"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
          >
            <ShoppingBag className="w-3.5 h-3.5 text-amber-500" /> Orders
          </Link>
          <Link
            to="/customer/wishlist"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
          >
            <Heart className="w-3.5 h-3.5 text-rose-500" /> Wishlist
          </Link>
          <Link
            to="/customer/favorites"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
          >
            <Heart className="w-3.5 h-3.5 text-amber-500" /> Saved Stores
          </Link>
          <Link
            to="/recently-viewed"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold hover:bg-neutral-200 dark:hover:bg-neutral-700 transition-colors"
          >
            <Clock className="w-3.5 h-3.5 text-amber-500" /> Recently Viewed
          </Link>
        </div>
      </div>

      {/* Profile Settings Card */}
      <form
        onSubmit={handleSaveProfile}
        noValidate
        className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-neutral-100 dark:border-neutral-800">
          <div className="flex items-center gap-4">
            <div className="relative group">
              {profileImage ? (
                <img
                  src={profileImage}
                  alt={user.name}
                  className="w-14 h-14 rounded-full object-cover border-2 border-amber-500 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-amber-500 text-neutral-950 flex items-center justify-center font-black text-xl shrink-0">
                  {(name || user.name).charAt(0)}
                </div>
              )}
              <label className="absolute bottom-0 right-0 bg-neutral-900 text-white p-1 rounded-full cursor-pointer hover:bg-neutral-800 transition-colors shadow-md">
                <Camera className="w-3 h-3 text-amber-400" />
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageFile}
                  className="hidden"
                />
              </label>
            </div>
            <div>
              <p className="font-bold text-sm text-neutral-900 dark:text-white">{name || user.name}</p>
              <p className="text-xs text-neutral-500">{user.email}</p>
              <label className="text-[11px] text-amber-600 dark:text-amber-400 hover:underline cursor-pointer">
                Change avatar
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageFile}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <span className="px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-400">
            {user.role}
          </span>
        </div>

        {profileMsg && (
          <div
            className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
              profileMsg.error
                ? 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
                : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400'
            }`}
          >
            {profileMsg.error ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{profileMsg.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
              Full Name
            </label>
            <div className="relative">
              <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                required
                disabled={savingProfile}
                value={name}
                onChange={e => setName(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-60"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
              Phone Number
            </label>
            <div className="relative">
              <Phone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="tel"
                disabled={savingProfile}
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 disabled:opacity-60"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
              Registered Email Address (Login Identity)
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="email"
                disabled
                value={user.email}
                className="w-full pl-10 pr-4 py-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800/50 text-neutral-500 cursor-not-allowed"
              />
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 flex justify-end">
          <button
            type="submit"
            disabled={savingProfile}
            className="px-6 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-md transition-colors disabled:opacity-50"
          >
            {savingProfile ? 'Saving Profile...' : 'Save Profile'}
          </button>
        </div>
      </form>

      {/* Saved Delivery Addresses Section */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-neutral-900 dark:text-white flex items-center gap-2">
              <MapPin className="w-4 h-4 text-amber-500" />
              Saved Delivery Addresses
            </h2>
            <p className="text-xs text-neutral-500">
              Store multiple delivery locations and choose a default address for checkout
            </p>
          </div>

          {!addressFormOpen && (
            <button
              type="button"
              onClick={openAddAddressForm}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs hover:opacity-90 transition-opacity shrink-0"
            >
              <Plus className="w-3.5 h-3.5" /> Add Address
            </button>
          )}
        </div>

        {addressMsg && (
          <div
            className={`p-3.5 rounded-xl text-xs flex items-center gap-2 ${
              addressMsg.error
                ? 'bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400'
                : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/30 dark:text-emerald-400'
            }`}
          >
            {addressMsg.error ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{addressMsg.text}</span>
          </div>
        )}

        {/* Create / Edit Address Form */}
        {addressFormOpen && (
          <form
            onSubmit={handleSaveAddress}
            noValidate
            className="p-5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200 dark:border-neutral-700 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-neutral-900 dark:text-white">
                {editingAddressId ? 'Edit Delivery Address' : 'Add New Delivery Address'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setAddressFormOpen(false);
                  setEditingAddressId(null);
                  setAddressMsg(null);
                }}
                className="text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Address Type Pills */}
            <div className="flex flex-wrap gap-2">
              {(['Home', 'Work', 'Other'] as AddressType[]).map(type => (
                <button
                  key={type}
                  type="button"
                  onClick={() => setAddressForm(prev => ({ ...prev, addressType: type }))}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors ${
                    addressForm.addressType === type
                      ? 'bg-amber-500 text-neutral-950 border-amber-500'
                      : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700'
                  }`}
                >
                  {renderAddressTypeIcon(type)}
                  {type}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Recipient Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={addressForm.fullName}
                  onChange={e => setAddressForm({ ...addressForm, fullName: e.target.value })}
                  placeholder="Full name"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Contact Phone *
                </label>
                <input
                  type="tel"
                  required
                  value={addressForm.phone}
                  onChange={e => setAddressForm({ ...addressForm, phone: e.target.value })}
                  placeholder="+91 98765 43210"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  House / Flat / Door No. *
                </label>
                <input
                  type="text"
                  required
                  value={addressForm.houseNumber}
                  onChange={e => setAddressForm({ ...addressForm, houseNumber: e.target.value })}
                  placeholder="e.g. Flat 4B, 18/2"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Street / Area / Locality *
                </label>
                <input
                  type="text"
                  required
                  value={addressForm.street}
                  onChange={e => setAddressForm({ ...addressForm, street: e.target.value })}
                  placeholder="e.g. Indiranagar 100ft Road"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Landmark (Optional)
                </label>
                <input
                  type="text"
                  value={addressForm.landmark || ''}
                  onChange={e => setAddressForm({ ...addressForm, landmark: e.target.value })}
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
                  required
                  value={addressForm.city}
                  onChange={e => setAddressForm({ ...addressForm, city: e.target.value })}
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
                  required
                  value={addressForm.state}
                  onChange={e => setAddressForm({ ...addressForm, state: e.target.value })}
                  placeholder="e.g. Karnataka"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  Country *
                </label>
                <select
                  value={SUPPORTED_COUNTRIES.includes(addressForm.country) ? addressForm.country : 'Other'}
                  onChange={e => {
                    const val = e.target.value;
                    setAddressForm({ ...addressForm, country: val === 'Other' ? '' : val });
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
                {!SUPPORTED_COUNTRIES.includes(addressForm.country) && (
                  <input
                    type="text"
                    required
                    value={addressForm.country}
                    onChange={e => setAddressForm({ ...addressForm, country: e.target.value })}
                    placeholder="Enter country name"
                    className="mt-2 w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-neutral-600 dark:text-neutral-400 mb-1">
                  {isIndiaSelected ? 'PIN Code (6 digits) *' : 'Postal / ZIP Code *'}
                </label>
                <input
                  type="text"
                  required
                  value={addressForm.postalCode}
                  onChange={e => setAddressForm({ ...addressForm, postalCode: e.target.value })}
                  placeholder={isIndiaSelected ? 'e.g. 560001' : 'e.g. SW1A 1AA or 94107'}
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>

              <div className="sm:col-span-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-700/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                    GPS Coordinates (Optional — enables radius &amp; distance delivery verification)
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const coords = await getUserCurrentLocation(4000);
                      if (coords) {
                        setAddressForm(prev => ({
                          ...prev,
                          latitude: coords.latitude,
                          longitude: coords.longitude,
                        }));
                        setAddressMsg({
                          text: `Pinned current coordinates [${coords.latitude}, ${coords.longitude}].`,
                          error: false,
                        });
                      } else {
                        setAddressMsg({
                          text: 'Location permission denied or unavailable. You may enter coordinates manually.',
                          error: true,
                        });
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-100 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300"
                  >
                    <MapPinned className="w-3 h-3" /> Use My Location
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    step="any"
                    value={addressForm.latitude ?? ''}
                    onChange={e =>
                      setAddressForm({
                        ...addressForm,
                        latitude: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="Latitude (e.g. 11.0168)"
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                  <input
                    type="number"
                    step="any"
                    value={addressForm.longitude ?? ''}
                    onChange={e =>
                      setAddressForm({
                        ...addressForm,
                        longitude: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    placeholder="Longitude (e.g. 76.9558)"
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                </div>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={Boolean(addressForm.isDefault)}
                onChange={e => setAddressForm({ ...addressForm, isDefault: e.target.checked })}
                className="w-4 h-4 rounded text-amber-500 focus:ring-amber-500"
              />
              <span>Set as my default delivery address</span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200 dark:border-neutral-700">
              <button
                type="button"
                onClick={() => {
                  setAddressFormOpen(false);
                  setEditingAddressId(null);
                }}
                disabled={savingAddress}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-neutral-200/70 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAddress}
                className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs disabled:opacity-50"
              >
                {savingAddress
                  ? 'Saving...'
                  : editingAddressId
                    ? 'Update Address'
                    : 'Save Address'}
              </button>
            </div>
          </form>
        )}

        {/* Saved Address Cards */}
        {loadingProfile ? (
          <div className="py-10 text-center text-xs text-neutral-500">
            Loading saved addresses...
          </div>
        ) : addresses.length === 0 ? (
          <div className="py-10 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 space-y-2">
            <MapPin className="w-8 h-8 text-neutral-400 mx-auto" />
            <p className="text-xs font-bold text-neutral-700 dark:text-neutral-300">
              No saved delivery addresses yet
            </p>
            <p className="text-[11px] text-neutral-500">
              Add your home or work address for faster delivery checkout across LocalHub stores.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {addresses.map(addr => (
              <div
                key={addr._id}
                className={`p-4 rounded-2xl border transition-colors ${
                  addr.isDefault
                    ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/15'
                    : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200">
                        {renderAddressTypeIcon(addr.addressType || 'Home')}
                        {addr.addressType || addr.label || 'Home'}
                      </span>
                      {addr.isDefault && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500 text-neutral-950">
                          <Star className="w-2.5 h-2.5 fill-current" /> Default Address
                        </span>
                      )}
                    </div>

                    <p className="font-bold text-neutral-900 dark:text-white pt-1">
                      {addr.fullName} · <span className="font-medium text-neutral-500">{addr.phone}</span>
                    </p>
                    <p className="text-neutral-700 dark:text-neutral-300">
                      {addr.houseNumber}, {addr.street}
                      {addr.landmark ? ` (Near ${addr.landmark})` : ''}
                    </p>
                    <p className="text-neutral-500">
                      {addr.city}, {addr.state} - {addr.postalCode}, {addr.country}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!addr.isDefault && addr._id && (
                      <button
                        type="button"
                        onClick={() => handleSetDefaultAddress(addr._id!)}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 transition-colors"
                      >
                        Set as Default
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEditAddressForm(addr)}
                      aria-label="Edit address"
                      className="p-2 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddressToDelete(addr)}
                      aria-label="Delete address"
                      className="p-2 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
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

      {/* Delete Confirmation Modal */}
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
              Remove <strong>{addressToDelete.addressType || 'this'}</strong> address ({addressToDelete.houseNumber},{' '}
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
                onClick={confirmDeleteAddress}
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
