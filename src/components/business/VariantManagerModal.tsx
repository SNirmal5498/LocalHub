import React, { useState, useEffect } from 'react';
import { api } from '../../services/api.js';
import { Product, ProductVariant } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import { ImageWithFallback } from '../common/ImageWithFallback.js';
import {
  X,
  Plus,
  Trash2,
  Edit2,
  AlertCircle,
  CheckCircle2,
  Power,
  Image as ImageIcon,
  Layers,
} from 'lucide-react';

interface VariantManagerModalProps {
  product: Product;
  onClose: () => void;
  onProductUpdated: (updated: Product) => void;
}

interface AttributeRow {
  key: string;
  value: string;
}

const ATTRIBUTE_PRESETS = ['Size', 'Colour', 'Storage', 'Weight', 'Volume', 'Pack Size'];

export const VariantManagerModal: React.FC<VariantManagerModalProps> = ({
  product,
  onClose,
  onProductUpdated,
}) => {
  const [variants, setVariants] = useState<ProductVariant[]>(product.variants || []);
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);

  const [attributeRows, setAttributeRows] = useState<AttributeRow[]>([
    { key: 'Size', value: '' },
  ]);
  const [variantName, setVariantName] = useState('');
  const [sku, setSku] = useState('');
  const [price, setPrice] = useState(String(product.price || ''));
  const [discountPrice, setDiscountPrice] = useState('');
  const [stock, setStock] = useState('10');
  const [imageUrl, setImageUrl] = useState('');
  const [isActive, setIsActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    setVariants(product.variants || []);
  }, [product]);

  const resetFormToNew = (existingAttrs?: string[]) => {
    setEditingVariantId(null);
    const seedKeys =
      existingAttrs && existingAttrs.length > 0
        ? existingAttrs
        : product.variantAttributes && product.variantAttributes.length > 0
          ? product.variantAttributes
          : ['Size'];
    setAttributeRows(seedKeys.map(k => ({ key: k, value: '' })));
    setVariantName('');
    setSku('');
    setPrice(String(product.price ?? ''));
    setDiscountPrice('');
    setStock('10');
    setImageUrl('');
    setIsActive(true);
    setError(null);
  };

  useEffect(() => {
    resetFormToNew(product.variantAttributes);
  }, [product._id]);

  const startEditVariant = (v: ProductVariant) => {
    setEditingVariantId(v._id);
    const entries = Object.entries(v.options || {});
    setAttributeRows(
      entries.length > 0
        ? entries.map(([key, value]) => ({ key, value }))
        : [{ key: 'Option', value: v.name || '' }]
    );
    setVariantName(v.name || '');
    setSku(v.sku || '');
    setPrice(String(v.price));
    setDiscountPrice(v.discountPrice !== null && v.discountPrice !== undefined ? String(v.discountPrice) : '');
    setStock(String(v.stock ?? 0));
    setImageUrl(v.images?.[0] || '');
    setIsActive(v.isActive !== false);
    setError(null);
    setSuccessMsg(null);
  };

  const addAttributeRow = (presetKey?: string) => {
    setAttributeRows(prev => {
      if (presetKey && prev.some(r => r.key.trim().toLowerCase() === presetKey.toLowerCase())) {
        return prev;
      }
      if (prev.length === 1 && !prev[0].key.trim() && presetKey) {
        return [{ key: presetKey, value: prev[0].value }];
      }
      return [...prev, { key: presetKey || '', value: '' }];
    });
  };

  const updateAttributeRow = (index: number, field: 'key' | 'value', val: string) => {
    setAttributeRows(prev =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: val } : row))
    );
  };

  const removeAttributeRow = (index: number) => {
    setAttributeRows(prev => (prev.length > 1 ? prev.filter((_, idx) => idx !== index) : prev));
  };

  const handleVariantImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setImageUrl(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSaveVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const options: Record<string, string> = {};
    for (const row of attributeRows) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (!k || !v) {
        setError('Each variant attribute row must have both a name and a value.');
        return;
      }
      if (Object.keys(options).some(existingKey => existingKey.toLowerCase() === k.toLowerCase())) {
        setError(`Duplicate attribute key "${k}" within the same variant.`);
        return;
      }
      options[k] = v;
    }

    const parsedPrice = Number(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || price.trim() === '') {
      setError('Variant price must be a non-negative number.');
      return;
    }

    let parsedDiscount: number | null = null;
    if (discountPrice.trim() !== '') {
      parsedDiscount = Number(discountPrice);
      if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount >= parsedPrice) {
        setError('Discount price must be non-negative and lower than the regular variant price.');
        return;
      }
    }

    const parsedStock = Number(stock);
    if (!Number.isFinite(parsedStock) || !Number.isInteger(parsedStock) || parsedStock < 0 || stock.trim() === '') {
      setError('Stock must be a non-negative whole integer.');
      return;
    }

    const payload = {
      name: variantName.trim() || Object.values(options).join(' / '),
      sku: sku.trim(),
      options,
      price: parsedPrice,
      discountPrice: parsedDiscount,
      stock: parsedStock,
      images: imageUrl.trim() ? [imageUrl.trim()] : [],
      isActive,
    };

    setSaving(true);
    const res = editingVariantId
      ? await api.updateProductVariant(product._id, editingVariantId, payload)
      : await api.addProductVariant(product._id, payload);
    setSaving(false);

    if (res.success && res.data) {
      const updatedProd = res.data as Product;
      setVariants(updatedProd.variants || []);
      onProductUpdated(updatedProd);
      setSuccessMsg(editingVariantId ? 'Variant updated.' : 'Variant added.');
      resetFormToNew(updatedProd.variantAttributes || Object.keys(options));
    } else {
      setError(res.message || 'Unable to save variant.');
    }
  };

  const handleToggleVariant = async (v: ProductVariant) => {
    setBusyId(v._id);
    setError(null);
    setSuccessMsg(null);
    const res = await api.toggleProductVariant(product._id, v._id, !v.isActive);
    setBusyId(null);
    if (res.success && res.data) {
      const updatedProd = res.data as Product;
      setVariants(updatedProd.variants || []);
      onProductUpdated(updatedProd);
      setSuccessMsg(`Variant "${v.name}" ${v.isActive ? 'deactivated' : 'activated'}.`);
    } else {
      setError(res.message || 'Failed to update variant status.');
    }
  };

  const handleDeleteVariant = async (v: ProductVariant) => {
    if (!confirm(`Delete variant "${v.name}"?`)) return;
    setBusyId(v._id);
    setError(null);
    setSuccessMsg(null);
    const res = await api.deleteProductVariant(product._id, v._id);
    setBusyId(null);
    if (res.success && res.data) {
      const updatedProd = res.data as Product;
      setVariants(updatedProd.variants || []);
      onProductUpdated(updatedProd);
      if (editingVariantId === v._id) {
        resetFormToNew(updatedProd.variantAttributes);
      }
      setSuccessMsg(`Variant "${v.name}" deleted.`);
    } else {
      setError(res.message || 'Failed to delete variant.');
    }
  };

  const totalActiveStock = variants
    .filter(v => v.isActive !== false)
    .reduce((sum, v) => sum + Number(v.stock || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-5">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-500" />
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Manage Product Variants · {product.name}
              </h3>
            </div>
            <p className="text-xs text-neutral-500 mt-1">
              {variants.length} variant{variants.length === 1 ? '' : 's'} configured ·{' '}
              <span className="font-semibold text-neutral-700 dark:text-neutral-300">
                {totalActiveStock} total active stock
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
            aria-label="Close variant manager"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Existing Variants List */}
          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Configured Variants ({variants.length})
              </h4>
              {editingVariantId && (
                <button
                  type="button"
                  onClick={() => resetFormToNew(product.variantAttributes)}
                  className="text-xs font-semibold text-amber-600 hover:underline"
                >
                  + Add New Instead
                </button>
              )}
            </div>

            {variants.length === 0 ? (
              <div className="rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 p-6 text-center space-y-1.5">
                <p className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  No variants yet
                </p>
                <p className="text-[11px] text-neutral-500">
                  Use the form on the right to add options like Size, Colour, Weight, or Storage.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                {variants.map(v => {
                  const effPrice =
                    v.discountPrice !== null && v.discountPrice !== undefined
                      ? v.discountPrice
                      : v.price;
                  return (
                    <div
                      key={v._id}
                      className={`p-3 rounded-xl border transition-colors ${
                        editingVariantId === v._id
                          ? 'border-amber-500 bg-amber-50/40 dark:bg-amber-950/20'
                          : v.isActive === false
                            ? 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/40 opacity-75'
                            : 'border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <ImageWithFallback
                            src={v.images?.[0] || product.images?.[0]}
                            alt={v.name}
                            category={product.category}
                            className="w-11 h-11 rounded-lg object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                          />
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold text-neutral-900 dark:text-white truncate">
                                {v.name}
                              </span>
                              {v.isActive === false && (
                                <span className="px-1.5 py-0.5 rounded bg-neutral-200 dark:bg-neutral-800 text-[10px] font-bold text-neutral-600 dark:text-neutral-400">
                                  Inactive
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1">
                              {Object.entries(v.options || {}).map(([k, val]) => (
                                <span
                                  key={k}
                                  className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 text-[10px] font-medium text-neutral-700 dark:text-neutral-300"
                                >
                                  {k}: {val}
                                </span>
                              ))}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                              <span className="font-bold text-neutral-900 dark:text-white tabular-nums">
                                {formatCurrency(effPrice)}
                              </span>
                              {v.discountPrice !== null && v.discountPrice !== undefined && (
                                <span className="line-through text-neutral-400 tabular-nums">
                                  {formatCurrency(v.price)}
                                </span>
                              )}
                              <span>·</span>
                              <span
                                className={
                                  v.stock > 0
                                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                    : 'text-red-500 font-semibold'
                                }
                              >
                                {v.stock} in stock
                              </span>
                              {v.sku && <span className="font-mono text-[10px]">SKU: {v.sku}</span>}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === v._id}
                            onClick={() => startEditVariant(v)}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            title="Edit variant"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === v._id}
                            onClick={() => handleToggleVariant(v)}
                            className={`p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 ${
                              v.isActive === false ? 'text-neutral-400' : 'text-emerald-600'
                            }`}
                            title={v.isActive === false ? 'Activate variant' : 'Deactivate variant'}
                          >
                            <Power className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === v._id}
                            onClick={() => handleDeleteVariant(v)}
                            className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            title="Delete variant"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Add / Edit Variant Form */}
          <form
            onSubmit={handleSaveVariant}
            className="lg:col-span-6 rounded-2xl bg-neutral-50 dark:bg-neutral-800/40 border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-4"
          >
            <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-700 dark:text-neutral-300">
              {editingVariantId ? 'Edit Selected Variant' : 'Add New Variant'}
            </h4>

            {/* Dynamic Option Attributes */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Variant Attributes *
                </label>
                <div className="flex flex-wrap gap-1">
                  {ATTRIBUTE_PRESETS.map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => addAttributeRow(preset)}
                      className="px-2 py-0.5 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-[10px] font-semibold text-neutral-600 dark:text-neutral-300 hover:border-amber-500"
                    >
                      + {preset}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => addAttributeRow()}
                    className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-bold"
                  >
                    + Custom
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                {attributeRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={row.key}
                      onChange={e => updateAttributeRow(idx, 'key', e.target.value)}
                      placeholder="Attribute (e.g. Size)"
                      required
                      className="col-span-5 p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                    />
                    <input
                      type="text"
                      value={row.value}
                      onChange={e => updateAttributeRow(idx, 'value', e.target.value)}
                      placeholder="Value (e.g. XL / 1kg)"
                      required
                      className="col-span-6 p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                    />
                    <button
                      type="button"
                      disabled={attributeRows.length <= 1}
                      onClick={() => removeAttributeRow(idx)}
                      className="col-span-1 p-1.5 text-neutral-400 hover:text-red-500 disabled:opacity-30"
                      title="Remove attribute"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Display Label (optional)
                </label>
                <input
                  type="text"
                  value={variantName}
                  onChange={e => setVariantName(e.target.value)}
                  placeholder="Auto (e.g. M / Red)"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Variant SKU (optional)
                </label>
                <input
                  type="text"
                  value={sku}
                  onChange={e => setSku(e.target.value)}
                  placeholder="e.g. SHIRT-M-RED"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Price (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={price}
                  onChange={e => setPrice(e.target.value)}
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Discount (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={discountPrice}
                  onChange={e => setDiscountPrice(e.target.value)}
                  placeholder="Optional"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Stock *
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  required
                  value={stock}
                  onChange={e => setStock(e.target.value)}
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Variant Image (optional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={imageUrl}
                  onChange={e => setImageUrl(e.target.value)}
                  placeholder="Paste variant-specific image URL"
                  className="flex-1 p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
                <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-700 dark:text-neutral-300">
                  <ImageIcon className="w-3.5 h-3.5 text-amber-500" />
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleVariantImageFile}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={e => setIsActive(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                Variant is active for sale
              </label>

              <div className="flex items-center gap-2">
                {editingVariantId && (
                  <button
                    type="button"
                    onClick={() => resetFormToNew(product.variantAttributes)}
                    className="px-3 py-2 text-xs font-semibold text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {saving ? 'Saving...' : editingVariantId ? 'Save Variant' : 'Add Variant'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
