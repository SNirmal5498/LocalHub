import React, { useState, useEffect } from 'react';
import { api } from '../../services/api.js';
import { Product, ProductVariant } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  buildCombinationPreview,
  CombinationGroupDraft,
  MAX_COMBINATION_BATCH,
  normalizeSkuInput,
  validateSkuClient,
} from '../../utils/sku.js';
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
  Sparkles,
  UploadCloud,
  Loader2,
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
const MAX_VARIANT_IMAGES = 6;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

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
  const [variantImages, setVariantImages] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const [showGenerator, setShowGenerator] = useState(false);
  const [comboGroups, setComboGroups] = useState<CombinationGroupDraft[]>([
    { name: 'Size', valuesText: 'S, M, L' },
    { name: 'Colour', valuesText: 'Black, White' },
  ]);
  const [genPrefix, setGenPrefix] = useState('');
  const [genPrice, setGenPrice] = useState(String(product.price || ''));
  const [genDiscountPrice, setGenDiscountPrice] = useState('');
  const [genStock, setGenStock] = useState('10');
  const [generating, setGenerating] = useState(false);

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
    setVariantImages([]);
    setImageUrlInput('');
    setIsActive(true);
    setError(null);
  };

  useEffect(() => {
    resetFormToNew(product.variantAttributes);
    setGenPrice(String(product.price ?? ''));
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
    setVariantImages(Array.isArray(v.images) ? v.images.filter(Boolean) : []);
    setImageUrlInput('');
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

  const handleVariantImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError(null);
    if (variantImages.length + files.length > MAX_VARIANT_IMAGES) {
      setError(`A variant can have at most ${MAX_VARIANT_IMAGES} images.`);
      return;
    }

    setUploadingImage(true);
    try {
      const uploadedUrls: string[] = [];
      for (const file of files) {
        if (!ALLOWED_MIME_TYPES.has(file.type)) {
          throw new Error(`Unsupported file format "${file.name}". Please upload PNG, JPG, or WEBP images.`);
        }
        if (file.size > MAX_IMAGE_BYTES) {
          throw new Error(`"${file.name}" exceeds the 5MB upload limit.`);
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
          reader.readAsDataURL(file);
        });
        const uploadRes = await api.uploadProductImage(dataUrl, product.business);
        if (!uploadRes.success || !uploadRes.data?.url) {
          throw new Error(uploadRes.message || `Failed to upload "${file.name}".`);
        }
        uploadedUrls.push(uploadRes.data.url);
      }
      setVariantImages(prev => Array.from(new Set([...prev, ...uploadedUrls])).slice(0, MAX_VARIANT_IMAGES));
    } catch (err: any) {
      setError(err?.message || 'Failed to upload variant image.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleAddVariantImageUrl = () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith('https://') && !trimmed.startsWith('/uploads/')) {
      setError('Variant image URLs must use HTTPS or an uploaded product image path.');
      return;
    }
    if (variantImages.length >= MAX_VARIANT_IMAGES) {
      setError(`A variant can have at most ${MAX_VARIANT_IMAGES} images.`);
      return;
    }
    if (!variantImages.includes(trimmed)) {
      setVariantImages(prev => [...prev, trimmed]);
    }
    setImageUrlInput('');
    setError(null);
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

    const existingVariant = editingVariantId
      ? variants.find(v => v._id === editingVariantId)
      : null;
    const skuRequired = !editingVariantId || Boolean(existingVariant?.sku);
    const skuError = validateSkuClient(sku, skuRequired, 'Variant SKU');
    if (skuError) {
      setError(skuError);
      return;
    }
    const normalizedSku = normalizeSkuInput(sku);

    const parsedPrice = Number(price);
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || price.trim() === '') {
      setError('Variant price must be a non-negative number.');
      return;
    }

    let parsedDiscount: number | null = null;
    if (discountPrice.trim() !== '') {
      parsedDiscount = Number(discountPrice);
      if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || (parsedPrice > 0 && parsedDiscount >= parsedPrice)) {
        setError('Discount price must be non-negative and lower than the regular variant price.');
        return;
      }
      if (parsedPrice === 0 && parsedDiscount > 0) {
        setError('Discount price cannot exceed regular variant price.');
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
      sku: normalizedSku,
      options,
      price: parsedPrice,
      discountPrice: parsedDiscount,
      stock: parsedStock,
      images: variantImages,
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

  const combinationPreview = buildCombinationPreview(comboGroups);
  const skuNormalizedPreview = normalizeSkuInput(sku);

  const handleGenerateCombinations = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (combinationPreview.error) {
      setError(combinationPreview.error);
      return;
    }

    const parsedGenPrice = Number(genPrice);
    if (!Number.isFinite(parsedGenPrice) || parsedGenPrice < 0 || genPrice.trim() === '') {
      setError('Default variant price must be a valid non-negative number.');
      return;
    }

    let parsedGenDiscount: number | null = null;
    if (genDiscountPrice.trim() !== '') {
      parsedGenDiscount = Number(genDiscountPrice);
      if (!Number.isFinite(parsedGenDiscount) || parsedGenDiscount < 0 || (parsedGenPrice > 0 && parsedGenDiscount >= parsedGenPrice)) {
        setError('Default sale price must be non-negative and strictly lower than default price.');
        return;
      }
    }

    const parsedGenStock = Number(genStock || 0);
    if (!Number.isInteger(parsedGenStock) || parsedGenStock < 0) {
      setError('Default stock must be a non-negative whole integer.');
      return;
    }

    if (genPrefix.trim()) {
      const prefixErr = validateSkuClient(genPrefix, false, 'SKU prefix');
      if (prefixErr) {
        setError(prefixErr);
        return;
      }
    }

    setGenerating(true);
    const res = await api.generateProductVariants(product._id, {
      attributes: combinationPreview.attributes,
      defaultPrice: parsedGenPrice,
      defaultDiscountPrice: parsedGenDiscount,
      defaultStock: parsedGenStock,
      skuPrefix: genPrefix.trim() ? normalizeSkuInput(genPrefix) : '',
      isActive: true,
      skipExisting: true,
    });
    setGenerating(false);

    if (res.success && res.data) {
      const updatedProd = res.data as Product;
      setVariants(updatedProd.variants || []);
      onProductUpdated(updatedProd);
      setSuccessMsg(res.message || 'Generated attribute combinations.');
      setShowGenerator(false);
    } else {
      setError(res.message || 'Could not generate combinations.');
    }
  };

  const totalActiveStock = variants
    .filter(v => v.isActive !== false)
    .reduce((sum, v) => sum + Number(v.stock || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 z-10 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-neutral-100 dark:border-neutral-800">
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowGenerator(s => !s)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                showGenerator
                  ? 'bg-amber-500 text-neutral-950 border-amber-500'
                  : 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 hover:bg-amber-100 dark:hover:bg-amber-900/40'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generate Combinations
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1 text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
              aria-label="Close variant manager"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {showGenerator && (
          <form
            onSubmit={handleGenerateCombinations}
            className="rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  Attribute Combination Generator (max {MAX_COMBINATION_BATCH} per batch)
                </h4>
                <p className="text-[11px] text-neutral-500">
                  Combine any attributes (Size, Colour, Storage, Weight). Existing combinations are preserved untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComboGroups(prev => [...prev, { name: '', valuesText: '' }])}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 text-[11px] font-bold text-neutral-700 dark:text-neutral-200"
              >
                + Add Attribute Group
              </button>
            </div>

            <div className="space-y-2">
              {comboGroups.map((grp, gIdx) => (
                <div key={gIdx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    placeholder="Attribute (e.g. Size / Storage)"
                    value={grp.name}
                    onChange={e =>
                      setComboGroups(prev =>
                        prev.map((row, idx) => (idx === gIdx ? { ...row, name: e.target.value } : row))
                      )
                    }
                    className="sm:col-span-4 p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                  <input
                    type="text"
                    placeholder="Comma-separated values (e.g. 128GB, 256GB, 512GB)"
                    value={grp.valuesText}
                    onChange={e =>
                      setComboGroups(prev =>
                        prev.map((row, idx) => (idx === gIdx ? { ...row, valuesText: e.target.value } : row))
                      )
                    }
                    className="sm:col-span-7 p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                  />
                  <button
                    type="button"
                    disabled={comboGroups.length <= 1}
                    onClick={() => setComboGroups(prev => prev.filter((_, idx) => idx !== gIdx))}
                    className="sm:col-span-1 p-1.5 text-neutral-400 hover:text-red-500 disabled:opacity-30 justify-self-end"
                    title="Remove group"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  SKU Prefix (optional)
                </label>
                <input
                  type="text"
                  value={genPrefix}
                  onChange={e => setGenPrefix(e.target.value)}
                  placeholder="e.g. TEE"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Default Price (₹) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={genPrice}
                  onChange={e => setGenPrice(e.target.value)}
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Sale Price (₹)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={genDiscountPrice}
                  onChange={e => setGenDiscountPrice(e.target.value)}
                  placeholder="Optional"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Default Stock *
                </label>
                <input
                  type="number"
                  step="1"
                  min="0"
                  required
                  value={genStock}
                  onChange={e => setGenStock(e.target.value)}
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-neutral-600 dark:text-neutral-300">
                {combinationPreview.error
                  ? combinationPreview.error
                  : `Preview: ${combinationPreview.combinations.length} combination${combinationPreview.combinations.length === 1 ? '' : 's'} (${combinationPreview.combinations.slice(0, 3).map(c => c.name).join(', ')}${combinationPreview.combinations.length > 3 ? ', ...' : ''})`}
              </span>
              <button
                type="submit"
                disabled={generating || Boolean(combinationPreview.error)}
                className="px-4 py-1.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs disabled:opacity-40"
              >
                {generating ? 'Generating...' : `Create ${combinationPreview.combinations.length || 0} Variants`}
              </button>
            </div>
          </form>
        )}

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
                  Variant SKU *
                </label>
                <input
                  type="text"
                  value={sku}
                  onChange={e => setSku(e.target.value)}
                  placeholder="e.g. SHIRT-M-RED"
                  className="w-full p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white font-mono"
                />
                {sku.trim() && skuNormalizedPreview !== sku.trim() && (
                  <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 block mt-0.5">
                    Saved as: {skuNormalizedPreview}
                  </span>
                )}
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

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Variant Images ({variantImages.length}/{MAX_VARIANT_IMAGES})
                </label>
                {uploadingImage && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-600">
                    <Loader2 className="w-3 h-3 animate-spin" /> Uploading...
                  </span>
                )}
              </div>

              {variantImages.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {variantImages.map((img, i) => (
                    <div
                      key={i}
                      className="relative group w-12 h-12 rounded-lg overflow-hidden border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    >
                      <img src={img} alt={`Variant ${i + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setVariantImages(prev => prev.filter((_, idx) => idx !== i))}
                        className="absolute top-0.5 right-0.5 p-0.5 rounded bg-red-600 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                        title="Remove variant image"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={imageUrlInput}
                  onChange={e => setImageUrlInput(e.target.value)}
                  placeholder="Paste variant HTTPS image URL"
                  className="flex-1 p-2 text-xs rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleAddVariantImageUrl}
                  disabled={!imageUrlInput.trim() || variantImages.length >= MAX_VARIANT_IMAGES}
                  className="px-2.5 py-2 text-[11px] font-bold rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 disabled:opacity-40"
                >
                  <ImageIcon className="w-3 h-3 inline mr-1" />
                  Add URL
                </button>
                <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 rounded-lg text-neutral-700 dark:text-neutral-300">
                  <UploadCloud className="w-3.5 h-3.5 text-amber-500" />
                  <span>Upload</span>
                  <input
                    type="file"
                    multiple
                    accept="image/png,image/jpeg,image/webp"
                    disabled={uploadingImage || variantImages.length >= MAX_VARIANT_IMAGES}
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
                  disabled={saving || uploadingImage}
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
