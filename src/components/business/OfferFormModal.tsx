import React, { useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { Category, Offer, Product } from '../../types/index.js';
import { X, AlertCircle, Tag, Calendar, Users, Package } from 'lucide-react';

interface OfferFormModalProps {
  businessId: string;
  editingOffer: Offer | null;
  onClose: () => void;
  onSaved: (offer: Offer, isEdit: boolean) => void;
}

function toLocalDateTimeInput(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const OfferFormModal: React.FC<OfferFormModalProps> = ({
  businessId,
  editingOffer,
  onClose,
  onSaved,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [campaignMode, setCampaignMode] = useState<'coupon' | 'automatic'>('coupon');
  const [couponCode, setCouponCode] = useState('');
  const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>('percentage');
  const [discountValue, setDiscountValue] = useState('10');
  const [scope, setScope] = useState<'storewide' | 'products' | 'categories'>('storewide');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [minimumOrder, setMinimumOrder] = useState('0');
  const [maximumDiscount, setMaximumDiscount] = useState('');
  const [usageLimit, setUsageLimit] = useState('');
  const [perCustomerLimit, setPerCustomerLimit] = useState('');
  const [startDate, setStartDate] = useState(() => toLocalDateTimeInput(new Date().toISOString()));
  const [endDate, setEndDate] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 30 * 86400000).toISOString())
  );
  const [firstOrderOnly, setFirstOrderOnly] = useState(false);
  const [newCustomerOnly, setNewCustomerOnly] = useState(false);
  const [restoreOnCancel, setRestoreOnCancel] = useState(false);
  const [restoreOnFullRefund, setRestoreOnFullRefund] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const [storeProducts, setStoreProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingTargets, setLoadingTargets] = useState(false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadTargets() {
      setLoadingTargets(true);
      const [prodRes, catRes] = await Promise.all([
        api.getMerchantProducts(businessId, { limit: 100 }),
        api.getCategories(),
      ]);
      if (!active) return;
      if (prodRes.success && Array.isArray(prodRes.data)) {
        setStoreProducts(prodRes.data);
      }
      if (catRes.success && Array.isArray(catRes.data)) {
        setCategories(catRes.data);
      }
      setLoadingTargets(false);
    }
    loadTargets();
    return () => {
      active = false;
    };
  }, [businessId]);

  useEffect(() => {
    if (editingOffer) {
      setTitle(editingOffer.title || '');
      setDescription(editingOffer.description || '');
      const hasCoupon = Boolean(editingOffer.couponCode && editingOffer.couponCode.trim());
      setCampaignMode(hasCoupon ? 'coupon' : 'automatic');
      setCouponCode(editingOffer.couponCode || '');
      setDiscountType(editingOffer.discountType || 'percentage');
      setDiscountValue(String(editingOffer.discountValue ?? '10'));
      const normalizedScope: 'storewide' | 'products' | 'categories' =
        editingOffer.scope === 'products'
          ? 'products'
          : editingOffer.scope === 'categories'
            ? 'categories'
            : editingOffer.applicableProducts?.length
              ? 'products'
              : 'storewide';
      setScope(normalizedScope);
      setSelectedProductIds(
        Array.isArray(editingOffer.applicableProducts) ? editingOffer.applicableProducts : []
      );
      setSelectedCategories(
        Array.isArray(editingOffer.applicableCategories) ? editingOffer.applicableCategories : []
      );
      setMinimumOrder(String(editingOffer.minimumOrder ?? 0));
      setMaximumDiscount(
        editingOffer.maximumDiscount !== null && editingOffer.maximumDiscount !== undefined
          ? String(editingOffer.maximumDiscount)
          : ''
      );
      setUsageLimit(
        editingOffer.usageLimit !== null && editingOffer.usageLimit !== undefined
          ? String(editingOffer.usageLimit)
          : ''
      );
      setPerCustomerLimit(
        editingOffer.perCustomerLimit !== null && editingOffer.perCustomerLimit !== undefined
          ? String(editingOffer.perCustomerLimit)
          : ''
      );
      setStartDate(toLocalDateTimeInput(editingOffer.startDate) || toLocalDateTimeInput(new Date().toISOString()));
      setEndDate(
        toLocalDateTimeInput(editingOffer.endDate) ||
          toLocalDateTimeInput(new Date(Date.now() + 30 * 86400000).toISOString())
      );
      setFirstOrderOnly(Boolean(editingOffer.firstOrderOnly));
      setNewCustomerOnly(Boolean(editingOffer.newCustomerOnly));
      setRestoreOnCancel(Boolean(editingOffer.restoreOnCancel));
      setRestoreOnFullRefund(Boolean(editingOffer.restoreOnFullRefund));
      setIsActive(editingOffer.isActive !== false);
    }
  }, [editingOffer]);

  const toggleProductSelection = (id: string) => {
    setSelectedProductIds(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]
    );
  };

  const toggleCategorySelection = (nameOrId: string) => {
    setSelectedCategories(prev =>
      prev.includes(nameOrId) ? prev.filter(c => c !== nameOrId) : [...prev, nameOrId]
    );
  };

  const categoryOptions = Array.from(
    new Set([
      ...categories.filter(c => c.isActive !== false).map(c => c.name),
      ...storeProducts.map(p => p.category).filter(Boolean),
    ])
  ).sort();

  const normalizedCouponPreview = couponCode.trim().replace(/\s+/g, '').toUpperCase();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!title.trim()) {
      setError('Offer title is required.');
      return;
    }

    if (campaignMode === 'coupon' && !normalizedCouponPreview) {
      setError('Please enter a coupon code (e.g. SAVE10) or switch to Automatic Promotion.');
      return;
    }

    const val = Number(discountValue);
    if (!Number.isFinite(val) || val <= 0) {
      setError('Discount value must be greater than 0.');
      return;
    }
    if (discountType === 'percentage' && val > 100) {
      setError('Percentage discount cannot exceed 100%.');
      return;
    }

    const minOrd = minimumOrder.trim() === '' ? 0 : Number(minimumOrder);
    if (!Number.isFinite(minOrd) || minOrd < 0) {
      setError('Minimum order value must be 0 or higher.');
      return;
    }

    let maxCap: number | null = null;
    if (maximumDiscount.trim() !== '') {
      maxCap = Number(maximumDiscount);
      if (!Number.isFinite(maxCap) || maxCap <= 0) {
        setError('Maximum discount cap must be greater than 0.');
        return;
      }
    }

    let parsedUsageLimit: number | null = null;
    if (usageLimit.trim() !== '') {
      parsedUsageLimit = Number(usageLimit);
      if (!Number.isInteger(parsedUsageLimit) || parsedUsageLimit < 1) {
        setError('Total usage limit must be a positive whole integer.');
        return;
      }
    }

    let parsedPerCustomerLimit: number | null = null;
    if (perCustomerLimit.trim() !== '') {
      parsedPerCustomerLimit = Number(perCustomerLimit);
      if (!Number.isInteger(parsedPerCustomerLimit) || parsedPerCustomerLimit < 1) {
        setError('Per-customer usage limit must be a positive whole integer.');
        return;
      }
      if (parsedUsageLimit !== null && parsedPerCustomerLimit > parsedUsageLimit) {
        setError('Per-customer limit cannot exceed total usage limit.');
        return;
      }
    }

    if (!startDate || !endDate) {
      setError('Start and end date/time are required.');
      return;
    }
    const startObj = new Date(startDate);
    const endObj = new Date(endDate);
    if (endObj <= startObj) {
      setError('End date/time must be after start date/time.');
      return;
    }

    if (scope === 'products' && selectedProductIds.length === 0) {
      setError('Select at least one product for a product-specific offer.');
      return;
    }
    if (scope === 'categories' && selectedCategories.length === 0) {
      setError('Select at least one category for a category-specific offer.');
      return;
    }

    const payload = {
      businessId,
      title: title.trim(),
      description: description.trim(),
      discountType,
      discountValue: val,
      scope,
      couponCode: campaignMode === 'coupon' ? normalizedCouponPreview : '',
      startDate: startObj.toISOString(),
      endDate: endObj.toISOString(),
      minimumOrder: minOrd,
      maximumDiscount: maxCap,
      usageLimit: parsedUsageLimit,
      perCustomerLimit: parsedPerCustomerLimit,
      applicableProducts: scope === 'products' ? selectedProductIds : [],
      applicableCategories: scope === 'categories' ? selectedCategories : [],
      firstOrderOnly,
      newCustomerOnly,
      restoreOnCancel,
      restoreOnFullRefund,
      isActive,
    };

    setSaving(true);
    const res = editingOffer
      ? await api.updateOffer(editingOffer._id, payload)
      : await api.createOffer(payload);
    setSaving(false);

    if (res.success && res.data) {
      onSaved(res.data as Offer, Boolean(editingOffer));
    } else {
      setError(res.message || 'Unable to save offer.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-5 sm:p-6 z-10">
        <div className="flex items-center justify-between pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-amber-500" />
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {editingOffer ? 'Edit Promotional Offer' : 'Create Offer or Coupon'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
            aria-label="Close offer form"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5 mt-4">
          {/* Title & Description */}
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Offer Title *
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder="e.g. Weekend Bakery Special / ₹100 Off Orders Above ₹999"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Campaign Terms / Description (optional)
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Shown on your storefront and product offer cards..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {/* Campaign Type & Code */}
          <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCampaignMode('coupon')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  campaignMode === 'coupon'
                    ? 'bg-amber-500 text-neutral-950 border-amber-500'
                    : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700'
                }`}
              >
                Coupon Code Required
              </button>
              <button
                type="button"
                onClick={() => setCampaignMode('automatic')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  campaignMode === 'automatic'
                    ? 'bg-amber-500 text-neutral-950 border-amber-500'
                    : 'bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700'
                }`}
              >
                Automatic Store / Catalog Promotion
              </button>
            </div>

            {campaignMode === 'coupon' ? (
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Coupon Code * (unique among active offers in your store)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    maxLength={32}
                    value={couponCode}
                    onChange={e => setCouponCode(e.target.value)}
                    placeholder="e.g. SAVE10"
                    className="flex-1 p-2.5 text-xs font-mono uppercase rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await api.generateOfferCode({ businessId });
                      if (res.success && res.data?.couponCode) {
                        setCouponCode(res.data.couponCode);
                      }
                    }}
                    className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 font-bold text-xs shrink-0"
                  >
                    Generate Code
                  </button>
                </div>
                {couponCode.trim() && normalizedCouponPreview !== couponCode.trim() && (
                  <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 block mt-0.5">
                    Saved normalized code: {normalizedCouponPreview}
                  </span>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-neutral-500">
                Eligible carts automatically receive this discount during checkout unless the customer manually applies a different coupon code.
              </p>
            )}
          </div>

          {/* Discount Configuration */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Discount Type *
              </label>
              <select
                value={discountType}
                onChange={e => setDiscountType(e.target.value as 'percentage' | 'fixed')}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              >
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Value ({discountType === 'percentage' ? '%' : '₹'}) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={discountType === 'percentage' ? '100' : undefined}
                required
                value={discountValue}
                onChange={e => setDiscountValue(e.target.value)}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Min Order (₹)
              </label>
              <input
                type="number"
                step="1"
                min="0"
                value={minimumOrder}
                onChange={e => setMinimumOrder(e.target.value)}
                placeholder="0"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Max Discount Cap (₹)
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={maximumDiscount}
                onChange={e => setMaximumDiscount(e.target.value)}
                placeholder="Unlimited"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>

          {/* Applicable Scope Selector */}
          <div className="space-y-3">
            <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-amber-500" /> Applicable Scope
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'storewide', label: 'Storewide' },
                { id: 'products', label: `Products (${selectedProductIds.length})` },
                { id: 'categories', label: `Categories (${selectedCategories.length})` },
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id as any)}
                  className={`p-2 rounded-xl text-xs font-bold border transition-colors ${
                    scope === opt.id
                      ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300'
                      : 'border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {scope === 'products' && (
              <div className="max-h-40 overflow-y-auto rounded-xl border border-neutral-200 dark:border-neutral-700 p-2.5 space-y-1.5 bg-neutral-50 dark:bg-neutral-800/40">
                {loadingTargets ? (
                  <p className="text-[11px] text-neutral-500 p-2">Loading store products...</p>
                ) : storeProducts.length === 0 ? (
                  <p className="text-[11px] text-neutral-500 p-2">Add products to your store first.</p>
                ) : (
                  storeProducts.map(prod => (
                    <label
                      key={prod._id}
                      className="flex items-center justify-between gap-2 text-xs p-1.5 rounded-lg hover:bg-white dark:hover:bg-neutral-900 cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={selectedProductIds.includes(prod._id)}
                          onChange={() => toggleProductSelection(prod._id)}
                          className="rounded text-amber-500 focus:ring-amber-500"
                        />
                        <span className="truncate font-medium text-neutral-800 dark:text-neutral-200">
                          {prod.name}
                        </span>
                      </span>
                      <span className="text-[10px] font-mono text-neutral-400 shrink-0">
                        {prod.category}
                      </span>
                    </label>
                  ))
                )}
              </div>
            )}

            {scope === 'categories' && (
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 p-3 bg-neutral-50 dark:bg-neutral-800/40">
                {categoryOptions.length === 0 ? (
                  <p className="text-[11px] text-neutral-500">No categories found.</p>
                ) : (
                  categoryOptions.map(catName => {
                    const checked = selectedCategories.includes(catName);
                    return (
                      <button
                        key={catName}
                        type="button"
                        onClick={() => toggleCategorySelection(catName)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                          checked
                            ? 'bg-amber-500 text-neutral-950 border-amber-500'
                            : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-neutral-700'
                        }`}
                      >
                        {catName}
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Schedule & Usage Limits */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-amber-500" /> Start Date & Time *
              </label>
              <input
                type="datetime-local"
                required
                value={startDate}
                onChange={e => setStartDate(e.target.value)}
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1 flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-amber-500" /> End Date & Time *
              </label>
              <input
                type="datetime-local"
                required
                value={endDate}
                onChange={e => setEndDate(e.target.value)}
                className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1 flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-amber-500" /> Total Usage Limit
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={usageLimit}
                onChange={e => setUsageLimit(e.target.value)}
                placeholder="Unlimited"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1 flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-amber-500" /> Per-Customer Limit
              </label>
              <input
                type="number"
                step="1"
                min="1"
                value={perCustomerLimit}
                onChange={e => setPerCustomerLimit(e.target.value)}
                placeholder="Unlimited"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex flex-wrap gap-4 text-xs text-neutral-700 dark:text-neutral-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={firstOrderOnly}
                  onChange={e => setFirstOrderOnly(e.target.checked)}
                  className="rounded text-amber-500"
                />
                <span>First-order customers only</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newCustomerOnly}
                  onChange={e => setNewCustomerOnly(e.target.checked)}
                  className="rounded text-amber-500"
                />
                <span>New accounts only (30d)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restoreOnCancel}
                  onChange={e => setRestoreOnCancel(e.target.checked)}
                  className="rounded text-amber-500"
                />
                <span>Restore coupon if order cancelled</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restoreOnFullRefund}
                  onChange={e => setRestoreOnFullRefund(e.target.checked)}
                  className="rounded text-amber-500"
                />
                <span>Restore coupon on full refund</span>
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={e => setIsActive(e.target.checked)}
                className="rounded text-amber-500 focus:ring-amber-500"
              />
              <span>Offer is active (scheduled date window will still govern when it goes live)</span>
            </label>
          </div>

          <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingOffer ? 'Save Offer Changes' : 'Save Campaign'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
