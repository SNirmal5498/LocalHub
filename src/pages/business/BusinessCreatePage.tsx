import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.js';
import { api } from '../../services/api.js';
import { BusinessDocumentMeta, Category } from '../../types/index.js';
import {
  Store,
  MapPin,
  Image as ImageIcon,
  AlertCircle,
  Loader2,
  User,
  FileText,
  Upload,
  Trash2,
  ShieldCheck,
} from 'lucide-react';

const DEFAULT_CATEGORIES: Category[] = [
  { _id: 'cat-1', name: 'Food & Bakery', slug: 'food-bakery', icon: 'Cake', isActive: true },
  { _id: 'cat-2', name: 'Tech & Repairs', slug: 'tech-repairs', icon: 'Wrench', isActive: true },
  { _id: 'cat-3', name: 'Apparel & Boutique', slug: 'apparel-boutique', icon: 'Shirt', isActive: true },
  { _id: 'cat-4', name: 'Beauty & Wellness', slug: 'beauty-wellness', icon: 'Sparkles', isActive: true },
  { _id: 'cat-5', name: 'Home & Crafts', slug: 'home-crafts', icon: 'Store', isActive: true },
  { _id: 'cat-6', name: 'Grocery & Artisanal', slug: 'grocery-artisanal', icon: 'Store', isActive: true },
];

export const BusinessCreatePage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editAppId = searchParams.get('edit') || '';
  const { user, updateUser } = useAuth();

  const [categories, setCategories] = useState<Category[]>(DEFAULT_CATEGORIES);
  const [applicantName, setApplicantName] = useState(user?.name || '');
  const [applicantEmail, setApplicantEmail] = useState(user?.email || '');
  const [applicantPhone, setApplicantPhone] = useState(user?.phone || '');
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Food & Bakery');
  const [customCategory, setCustomCategory] = useState('');
  const [phone, setPhone] = useState(user?.phone || '');
  const [email, setEmail] = useState(user?.email || '');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('India');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [geocodeStatus, setGeocodeStatus] = useState<string | null>(null);
  const [isGeocoding, setIsGeocoding] = useState(false);
  const [logo, setLogo] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [licenseType, setLicenseType] = useState('');
  const [taxId, setTaxId] = useState('');
  const [documents, setDocuments] = useState<BusinessDocumentMeta[]>([]);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docTypeSelection, setDocTypeSelection] = useState('business_license');
  const [feedbackReason, setFeedbackReason] = useState('');

  const [openingHours, setOpeningHours] = useState({
    monday: { open: '09:00', close: '18:00', isClosed: false },
    tuesday: { open: '09:00', close: '18:00', isClosed: false },
    wednesday: { open: '09:00', close: '18:00', isClosed: false },
    thursday: { open: '09:00', close: '18:00', isClosed: false },
    friday: { open: '09:00', close: '19:00', isClosed: false },
    saturday: { open: '10:00', close: '19:00', isClosed: false },
    sunday: { open: '10:00', close: '16:00', isClosed: false },
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadInitial() {
      try {
        const res = await api.getCategories();
        if (res.success && res.data && res.data.length > 0) {
          setCategories(res.data);
          if (!category) {
            setCategory(res.data[0].name);
          }
        }
      } catch (err) {
        console.error('Could not fetch categories, using defaults', err);
      }

      if (editAppId) {
        const appRes = await api.getApplicationById(editAppId);
        if (appRes.success && appRes.data) {
          const app = appRes.data;
          setApplicantName(app.applicantDetails?.fullName || user?.name || '');
          setApplicantEmail(app.applicantDetails?.email || user?.email || '');
          setApplicantPhone(app.applicantDetails?.phone || user?.phone || '');
          setName(app.name || '');
          setTagline(app.tagline || '');
          setDescription(app.description || '');
          setCategory(app.category || 'Food & Bakery');
          setPhone(app.phone || '');
          setEmail(app.email || '');
          setAddress(app.address || '');
          setCity(app.city || '');
          setState(app.state || '');
          setPostalCode(app.postalCode || '');
          setCountry(app.country || 'India');
          setLatitude(app.latitude ?? null);
          setLongitude(app.longitude ?? null);
          setLogo(app.logo || '');
          setCoverImage(app.coverImage || '');
          if (app.openingHours) setOpeningHours(app.openingHours);
          setRegistrationNumber(app.registrationDetails?.registrationNumber || '');
          setLicenseType(app.registrationDetails?.licenseType || '');
          setTaxId(app.registrationDetails?.taxId || '');
          if (Array.isArray(app.documents)) setDocuments(app.documents);
          setFeedbackReason(app.statusReason || '');
        }
      }
    }
    loadInitial();
  }, [editAppId]);

  const handleDocumentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const allowedTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
      setError('Only PDF, PNG, JPG, and WEBP supporting documents are accepted.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Each verification document must be 5 MB or smaller.');
      return;
    }
    if (documents.length >= 5) {
      setError('You can attach at most 5 supporting documents.');
      return;
    }

    setError(null);
    setUploadingDoc(true);
    const reader = new FileReader();
    reader.onloadend = async () => {
      const dataUrl = String(reader.result || '');
      const uploadRes = await api.uploadVerificationDocument({
        fileName: file.name,
        mimeType: file.type,
        dataUrl,
        title: file.name,
        documentType: docTypeSelection,
      });
      setUploadingDoc(false);
      if (uploadRes.success && uploadRes.data) {
        setDocuments(prev => [...prev, uploadRes.data]);
      } else {
        setError(uploadRes.message || 'Failed to validate supporting document.');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => setLogo(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const handleCoverFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => setCoverImage(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const handleHourChange = (day: string, field: 'open' | 'close' | 'isClosed', value: any) => {
    setOpeningHours(prev => ({
      ...prev,
      [day]: {
        ...(prev as any)[day],
        [field]: value,
      },
    }));
  };

  const submitApplication = async (saveAsDraft: boolean) => {
    const finalCategory = category === 'Other' ? customCategory.trim() : category.trim();

    if (!applicantName.trim() || !applicantEmail.trim() || !applicantPhone.trim()) {
      setError('Applicant full name, email address, and phone number are required.');
      return;
    }

    if (!name.trim() || !finalCategory || !phone.trim() || !address.trim() || !city.trim() || !state.trim() || !postalCode.trim()) {
      setError('Store name, category, contact phone, street address, city, state, and postal/PIN code are required.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const payload = {
        name: name.trim(),
        tagline: tagline.trim(),
        description: description.trim(),
        category: finalCategory,
        phone: phone.trim(),
        email: email.trim() || user?.email,
        address: address.trim(),
        city: city.trim(),
        state: state.trim(),
        postalCode: postalCode.trim(),
        country: country.trim() || 'India',
        latitude: latitude !== null ? latitude : undefined,
        longitude: longitude !== null ? longitude : undefined,
        openingHours,
        logo,
        coverImage,
        saveAsDraft,
        applicantDetails: {
          fullName: applicantName.trim(),
          email: applicantEmail.trim().toLowerCase(),
          phone: applicantPhone.trim(),
        },
        registrationDetails: {
          registrationNumber: registrationNumber.trim(),
          licenseType: licenseType.trim(),
          taxId: taxId.trim(),
        },
        documents,
      };

      const res = editAppId
        ? await api.updateApplication(editAppId, payload)
        : await api.createBusiness(payload);

      if (res.success) {
        const meRes = await api.getMe();
        if (meRes.success && meRes.data) {
          updateUser(meRes.data);
        }
        navigate('/merchant/status');
      } else {
        setError(res.message || 'Failed to submit merchant application.');
      }
    } catch (err: any) {
      setError(err.message || 'Error submitting store application.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitApplication(false);
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-10 space-y-8">
      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-semibold mb-3">
          <Store className="w-3.5 h-3.5" /> Merchant Onboarding
        </div>
        <h1 className="text-3xl font-black text-neutral-900 dark:text-white">
          Register Your Storefront
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500">
          Create your digital business profile. Once submitted, your store will be submitted for verification and published for local discovery.
        </p>
      </div>

      {error && (
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {feedbackReason && (
        <div className="p-4 rounded-2xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-800 text-xs space-y-1">
          <p className="font-bold text-orange-800 dark:text-orange-300">Requested Changes from Administrator</p>
          <p className="text-neutral-700 dark:text-neutral-200">{feedbackReason}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-8 bg-white dark:bg-neutral-900 p-6 sm:p-8 rounded-3xl border border-neutral-200/80 dark:border-neutral-800 shadow-xs">
        {/* Applicant Details */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-neutral-900 dark:text-white border-b border-neutral-100 dark:border-neutral-800 pb-2 flex items-center gap-2">
            <User className="w-4 h-4 text-amber-500" />
            0. Applicant Details
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Applicant Full Name *
              </label>
              <input
                type="text"
                required
                value={applicantName}
                onChange={e => setApplicantName(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Applicant Email *
              </label>
              <input
                type="email"
                required
                value={applicantEmail}
                onChange={e => setApplicantEmail(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Applicant Phone *
              </label>
              <input
                type="tel"
                required
                value={applicantPhone}
                onChange={e => setApplicantPhone(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>
        </div>

        {/* Basic Info */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-neutral-900 dark:text-white border-b border-neutral-100 dark:border-neutral-800 pb-2">
            1. Business Identity
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Store Name *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Modern Craft Bakery"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Category *
              </label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              >
                {categories.map(c => (
                  <option key={c._id} value={c.name}>
                    {c.name}
                  </option>
                ))}
                <option value="Other">Other / Custom Category...</option>
              </select>
            </div>
          </div>

          {category === 'Other' && (
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Custom Category Name *
              </label>
              <input
                type="text"
                required
                value={customCategory}
                onChange={e => setCustomCategory(e.target.value)}
                placeholder="e.g. Handmade Leather Goods"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Store Tagline
            </label>
            <input
              type="text"
              value={tagline}
              onChange={e => setTagline(e.target.value)}
              placeholder="e.g. Handcrafted sourdough breads and morning pastries"
              className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              About / Description
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Tell your local community about your craft, origin story, and what makes your products special..."
              className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>
        </div>

        {/* Contact & Location */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-neutral-900 dark:text-white border-b border-neutral-100 dark:border-neutral-800 pb-2">
            2. Contact & Physical Location
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Phone Number *
              </label>
              <input
                type="tel"
                required
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="+1 (555) 123-4567"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Public Store Email
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="store@domain.com"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
              Physical Street Address *
            </label>
            <input
              type="text"
              required
              value={address}
              onChange={e => setAddress(e.target.value)}
              placeholder="e.g. 742 Evergreen Terrace"
              className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">City *</label>
              <input
                type="text"
                required
                value={city}
                onChange={e => {
                  setCity(e.target.value);
                  setGeocodeStatus(null);
                }}
                placeholder="e.g. Coimbatore"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">State / Province</label>
              <input
                type="text"
                value={state}
                onChange={e => {
                  setState(e.target.value);
                  setGeocodeStatus(null);
                }}
                placeholder="e.g. Tamil Nadu"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">Postal Code</label>
              <input
                type="text"
                value={postalCode}
                onChange={e => {
                  setPostalCode(e.target.value);
                  setGeocodeStatus(null);
                }}
                placeholder="e.g. 641 001"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">Country</label>
              <input
                type="text"
                value={country}
                onChange={e => {
                  setCountry(e.target.value);
                  setGeocodeStatus(null);
                }}
                placeholder="e.g. India"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>

          {/* Location Verification Action */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={async () => {
                if (!city.trim()) {
                  setGeocodeStatus('Please specify at least a city to locate.');
                  return;
                }
                setIsGeocoding(true);
                setGeocodeStatus(null);
                try {
                  const res = await api.geocodeLocation({
                    address: address.trim(),
                    city: city.trim(),
                    state: state.trim(),
                    postalCode: postalCode.trim(),
                    country: country.trim() || 'India',
                  });
                  if (res.success && res.data) {
                    setLatitude(res.data.latitude);
                    setLongitude(res.data.longitude);
                    setGeocodeStatus(`✓ Verified on Map: [${res.data.latitude}, ${res.data.longitude}]`);
                  } else {
                    setGeocodeStatus('Location will resolve automatically when saving.');
                  }
                } catch {
                  setGeocodeStatus('Coordinates will be resolved automatically on save.');
                } finally {
                  setIsGeocoding(false);
                }
              }}
              className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-xs font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              {isGeocoding ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
              ) : (
                <MapPin className="w-3.5 h-3.5 text-amber-500" />
              )}
              <span>{isGeocoding ? 'Locating...' : 'Verify Pin on Map'}</span>
            </button>
            {geocodeStatus && (
              <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                {geocodeStatus}
              </span>
            )}
          </div>
        </div>

        {/* Media */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-neutral-900 dark:text-white border-b border-neutral-100 dark:border-neutral-800 pb-2">
            3. Store Branding
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Store Logo
              </label>
              <div className="flex items-center gap-3">
                {logo ? (
                  <img src={logo} alt="Logo preview" className="w-12 h-12 rounded-xl object-cover border" />
                ) : (
                  <div className="w-12 h-12 rounded-xl bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center text-neutral-400">
                    <ImageIcon className="w-5 h-5" />
                  </div>
                )}
                <div className="flex-1 space-y-1">
                  <input
                    type="url"
                    value={logo}
                    onChange={e => setLogo(e.target.value)}
                    placeholder="Image URL or upload"
                    className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                  />
                  <label className="cursor-pointer inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                    <ImageIcon className="w-3 h-3" /> Upload file
                    <input type="file" accept="image/*" onChange={handleLogoFile} className="hidden" />
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Store Cover Banner
              </label>
              <div className="space-y-2">
                {coverImage && (
                  <img src={coverImage} alt="Banner preview" className="w-full h-16 rounded-xl object-cover border" />
                )}
                <input
                  type="url"
                  value={coverImage}
                  onChange={e => setCoverImage(e.target.value)}
                  placeholder="Banner Image URL or upload"
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
                <label className="cursor-pointer inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                  <ImageIcon className="w-3 h-3" /> Upload file
                  <input type="file" accept="image/*" onChange={handleCoverFile} className="hidden" />
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Operating Hours */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-neutral-900 dark:text-white border-b border-neutral-100 dark:border-neutral-800 pb-2">
            4. Operating Schedule
          </h2>

          <div className="space-y-2 text-xs">
            {Object.entries(openingHours).map(([day, hours]) => (
              <div key={day} className="flex items-center justify-between gap-4 py-1.5 border-b border-neutral-100 dark:border-neutral-800">
                <span className="capitalize font-semibold w-24">{day}</span>
                <label className="flex items-center gap-1.5 text-neutral-500">
                  <input
                    type="checkbox"
                    checked={hours.isClosed}
                    onChange={e => handleHourChange(day, 'isClosed', e.target.checked)}
                    className="rounded text-amber-500"
                  />
                  <span>Closed</span>
                </label>
                {!hours.isClosed && (
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      value={hours.open}
                      onChange={e => handleHourChange(day, 'open', e.target.value)}
                      className="p-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
                    />
                    <span>to</span>
                    <input
                      type="time"
                      value={hours.close}
                      onChange={e => handleHourChange(day, 'close', e.target.value)}
                      className="p-1 rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Registration & Verification Documents */}
        <div className="space-y-4">
          <h2 className="text-base font-bold text-neutral-900 dark:text-white border-b border-neutral-100 dark:border-neutral-800 pb-2 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-amber-500" />
            5. Business Registration & Supporting Documents
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                License / Registration Type
              </label>
              <input
                type="text"
                value={licenseType}
                onChange={e => setLicenseType(e.target.value)}
                placeholder="e.g. Shop & Establishment / FSSAI"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Registration / License Number
              </label>
              <input
                type="text"
                value={registrationNumber}
                onChange={e => setRegistrationNumber(e.target.value)}
                placeholder="Optional registration ID"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Tax / GST Reference (Optional)
              </label>
              <input
                type="text"
                value={taxId}
                onChange={e => setTaxId(e.target.value)}
                placeholder="Optional GSTIN / Tax ID"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-dashed border-neutral-300 dark:border-neutral-700 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-neutral-900 dark:text-white">
                  Upload Private Verification Document (PDF, PNG, JPG, WEBP · Max 5 MB)
                </p>
                <p className="text-[11px] text-neutral-500">
                  Stored privately for administrator review only — never displayed publicly.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={docTypeSelection}
                  onChange={e => setDocTypeSelection(e.target.value)}
                  className="p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                >
                  <option value="business_license">Business License</option>
                  <option value="address_proof">Address Proof</option>
                  <option value="tax_certificate">Tax Certificate</option>
                  <option value="other">Other Supporting Doc</option>
                </select>
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingDoc ? 'Validating...' : 'Attach File'}</span>
                  <input
                    type="file"
                    accept="application/pdf,image/png,image/jpeg,image/webp"
                    onChange={handleDocumentUpload}
                    disabled={uploadingDoc}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {documents.length > 0 && (
              <div className="space-y-2 pt-2">
                {documents.map((doc, idx) => (
                  <div
                    key={doc._id || idx}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-xs"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <FileText className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="font-semibold truncate">{doc.fileName}</span>
                      <span className="text-[11px] text-neutral-400">
                        ({doc.documentType}, {(doc.sizeBytes / 1024).toFixed(1)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDocuments(prev => prev.filter((_, i) => i !== idx))}
                      className="text-neutral-400 hover:text-red-500 p-1"
                      aria-label="Remove supporting document"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="pt-4 flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/merchant/status"
            className="text-xs font-semibold text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
          >
            View Application Status →
          </Link>

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => submitApplication(true)}
              className="px-4 py-3 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 disabled:opacity-50 text-neutral-800 dark:text-neutral-200 font-bold text-xs transition-colors"
            >
              Save as Draft
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-neutral-950 font-bold text-xs shadow-md transition-colors"
            >
              {submitting
                ? 'Submitting Application...'
                : editAppId
                  ? 'Update & Resubmit Application'
                  : 'Submit Merchant Application'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
