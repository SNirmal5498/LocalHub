import React, { useEffect, useState } from 'react';
import { api } from '../../services/api.js';
import { Category, Product } from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  buildCombinationPreview,
  CombinationGroupDraft,
  normalizeSkuInput,
  suggestSkuFromOptions,
  validateSkuClient,
} from '../../utils/sku.js';
import {
  X,
  Plus,
  Trash2,
  AlertCircle,
  Image as ImageIcon,
  Layers,
  UploadCloud,
  ArrowUp,
  Loader2,
  Sparkles,
} from 'lucide-react';

interface ProductFormModalProps {
  businessId: string;
  businessCategory?: string;
  editingProduct: Product | null;
  categories: Category[];
  onClose: () => void;
  onSaved: (saved: Product, openVariantsNext: boolean) => void;
  onOpenVariantManager?: (product: Product) => void;
}

interface AttributeDraft {
  key: string;
  value: string;
}

interface VariantDraftRow {
  optionEntries: Array<{ key: string; value: string }>;
  sku: string;
  price: string;
  discountPrice: string;
  stock: string;
  isActive: boolean;
}

const MAX_PRODUCT_IMAGES = 8;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

export const ProductFormModal: React.FC<ProductFormModalProps> = ({
  businessId,
  businessCategory,
  editingProduct,
  categories,
  onClose,
  onSaved,
  onOpenVariantManager,
}) => {
  const [name, setName] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [brand, setBrand] = useState('');
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState(businessCategory || 'General');
  const [categoryId, setCategoryId] = useState<string>('');
  const [customCategoryMode, setCustomCategoryMode] = useState(false);

  const [price, setPrice] = useState('');
  const [discountPrice, setDiscountPrice] = useState('');
  const [trackInventory, setTrackInventory] = useState(true);
  const [stock, setStock] = useState('15');
  const [lowStockThreshold, setLowStockThreshold] = useState('5');
  const [isAvailable, setIsAvailable] = useState(true);

  const [images, setImages] = useState<string[]>([]);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);

  const [weight, setWeight] = useState('');
  const [dimensions, setDimensions] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [attributeRows, setAttributeRows] = useState<AttributeDraft[]>([]);

  const [useInlineVariantsOnCreate, setUseInlineVariantsOnCreate] = useState(false);
  const [configureVariantsNext, setConfigureVariantsNext] = useState(false);
  const [showInlineMatrix, setShowInlineMatrix] = useState(false);
  const [matrixGroups, setMatrixGroups] = useState<CombinationGroupDraft[]>([
    { name: 'Size', valuesText: 'S, M' },
    { name: 'Colour', valuesText: 'Black, White' },
  ]);
  const [matrixPrefix, setMatrixPrefix] = useState('');
  const [matrixPrice, setMatrixPrice] = useState('');
  const [matrixStock, setMatrixStock] = useState('10');
  const [variantRows, setVariantRows] = useState<VariantDraftRow[]>([
    {
      optionEntries: [{ key: 'Size', value: 'Standard' }],
      sku: '',
      price: '',
      discountPrice: '',
      stock: '10',
      isActive: true,
    },
  ]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (editingProduct) {
      setName(editingProduct.name || '');
      setShortDescription(editingProduct.shortDescription || '');
      setDescription(editingProduct.description || '');
      setBrand(editingProduct.brand || '');
      setSku(editingProduct.sku || '');

      const matchedCat = categories.find(
        c =>
          c._id === editingProduct.categoryId ||
          c.name.toLowerCase().trim() === (editingProduct.category || '').toLowerCase().trim()
      );
      if (matchedCat) {
        setCategory(matchedCat.name);
        setCategoryId(matchedCat._id);
        setCustomCategoryMode(false);
      } else {
        setCategory(editingProduct.category || businessCategory || 'General');
        setCategoryId(editingProduct.categoryId || '');
        setCustomCategoryMode(
          Boolean(editingProduct.category && categories.length > 0)
        );
      }

      setPrice(String(editingProduct.price ?? ''));
      setDiscountPrice(
        editingProduct.discountPrice !== null && editingProduct.discountPrice !== undefined
          ? String(editingProduct.discountPrice)
          : ''
      );
      setTrackInventory(editingProduct.trackInventory !== false);
      setStock(String(editingProduct.stock ?? 0));
      setLowStockThreshold(String(editingProduct.lowStockThreshold ?? 5));
      setIsAvailable(editingProduct.isAvailable !== false);
      setImages(Array.isArray(editingProduct.images) ? editingProduct.images : []);
      setWeight(editingProduct.weight || '');
      setDimensions(editingProduct.dimensions || '');
      setTagsInput(Array.isArray(editingProduct.tags) ? editingProduct.tags.join(', ') : '');

      const attrEntries = Object.entries(editingProduct.attributes || {}).map(([key, value]) => ({
        key,
        value: String(value || ''),
      }));
      setAttributeRows(attrEntries);
      setUseInlineVariantsOnCreate(false);
      setConfigureVariantsNext(false);
    } else {
      const defaultCat = categories.find(
        c => c.name.toLowerCase().trim() === (businessCategory || '').toLowerCase().trim()
      );
      setCategory(defaultCat ? defaultCat.name : businessCategory || categories[0]?.name || 'General');
      setCategoryId(defaultCat ? defaultCat._id : '');
      setCustomCategoryMode(false);
    }
    setError(null);
  }, [editingProduct, businessCategory, categories]);

  const handleCategorySelect = (value: string) => {
    if (value === '__custom__') {
      setCustomCategoryMode(true);
      setCategoryId('');
      return;
    }
    setCustomCategoryMode(false);
    const matched = categories.find(c => c._id === value);
    if (matched) {
      setCategoryId(matched._id);
      setCategory(matched.name);
    } else {
      setCategoryId('');
      setCategory(value);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError(null);
    if (images.length + files.length > MAX_PRODUCT_IMAGES) {
      setError(`You can attach up to ${MAX_PRODUCT_IMAGES} images per product.`);
      return;
    }

    setUploadingImage(true);
    try {
      for (const file of files) {
        if (!ALLOWED_MIME_TYPES.has(file.type.toLowerCase())) {
          setError(`"${file.name}" is unsupported. Please upload PNG, JPG, or WEBP images.`);
          continue;
        }
        if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
          setError(`"${file.name}" exceeds the 5 MB limit.`);
          continue;
        }

        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error(`Failed to read "${file.name}".`));
          reader.readAsDataURL(file);
        });

        const uploadRes = await api.uploadProductImage(dataUrl, businessId);
        if (uploadRes.success && uploadRes.data?.url) {
          setImages(prev =>
            prev.includes(uploadRes.data.url) || prev.length >= MAX_PRODUCT_IMAGES
              ? prev
              : [...prev, uploadRes.data.url]
          );
        } else {
          setError(uploadRes.message || `Failed to upload "${file.name}".`);
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Image upload failed.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleAddImageUrl = async () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed) return;
    setError(null);

    if (images.length >= MAX_PRODUCT_IMAGES) {
      setError(`Maximum ${MAX_PRODUCT_IMAGES} images allowed.`);
      return;
    }
    if (images.includes(trimmed)) {
      setError('This image URL is already added.');
      return;
    }

    setUploadingImage(true);
    const res = await api.uploadProductImage(trimmed, businessId);
    setUploadingImage(false);
    if (res.success && res.data?.url) {
      setImages(prev => (prev.includes(res.data.url) ? prev : [...prev, res.data.url]));
      setImageUrlInput('');
    } else {
      setError(res.message || 'Invalid image URL.');
    }
  };

  const handleRemoveImage = (index: number) => {
    setImages(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleMakePrimaryImage = (index: number) => {
    if (index === 0) return;
    setImages(prev => {
      const target = prev[index];
      return [target, ...prev.filter((_, idx) => idx !== index)];
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Product name is required.');
      return;
    }

    const attributesObj: Record<string, string> = {};
    for (const row of attributeRows) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (!k && !v) continue;
      if (!k || !v) {
        setError('Each product attribute row needs both an attribute name and value.');
        return;
      }
      attributesObj[k] = v;
    }

    const parsedThreshold = Number(lowStockThreshold === '' ? 5 : lowStockThreshold);
    if (!Number.isInteger(parsedThreshold) || parsedThreshold < 0) {
      setError('Low stock threshold must be a non-negative whole integer.');
      return;
    }

    const tags = tagsInput
      .split(',')
      .map(t => t.trim())
      .filter(Boolean);

    const normalizedParentSku =
      !editingProduct && useInlineVariantsOnCreate
        ? ''
        : normalizeSkuInput(sku);

    const isEditingVariantProduct = Boolean(editingProduct?.hasVariants);
    if (!isEditingVariantProduct && !(!editingProduct && useInlineVariantsOnCreate)) {
      const skuRequired = !editingProduct || Boolean(editingProduct.sku);
      const parentSkuError = validateSkuClient(sku, skuRequired, 'Product SKU');
      if (parentSkuError) {
        setError(parentSkuError);
        return;
      }
    }

    const payload: Record<string, any> = {
      name: name.trim(),
      shortDescription: shortDescription.trim(),
      description: description.trim(),
      brand: brand.trim(),
      sku: normalizedParentSku,
      category: category.trim() || 'General',
      ...(categoryId ? { categoryId } : { categoryId: null }),
      images,
      attributes: attributesObj,
      weight: weight.trim(),
      dimensions: dimensions.trim(),
      lowStockThreshold: parsedThreshold,
      trackInventory,
      isAvailable,
      tags,
    };

    if (!editingProduct) {
      payload.businessId = businessId;
    }

    if (!editingProduct && useInlineVariantsOnCreate) {
      if (variantRows.length === 0) {
        setError('Add at least one variant or switch back to standard product pricing.');
        return;
      }
      const variantsPayload = [];
      const seenVariantSkus = new Set<string>();
      const seenSignatures = new Set<string>();

      for (let i = 0; i < variantRows.length; i++) {
        const vr = variantRows[i];
        const optionsObj: Record<string, string> = {};
        for (const entry of vr.optionEntries) {
          const ok = entry.key.trim();
          const ov = entry.value.trim();
          if (!ok || !ov) {
            setError(`Variant #${i + 1} needs both an option name (e.g. Size) and value.`);
            return;
          }
          if (Object.keys(optionsObj).some(k => k.toLowerCase() === ok.toLowerCase())) {
            setError(`Variant #${i + 1} has duplicate attribute "${ok}".`);
            return;
          }
          optionsObj[ok] = ov;
        }
        if (Object.keys(optionsObj).length === 0) {
          setError(`Variant #${i + 1} needs at least one option.`);
          return;
        }

        const sig = Object.entries(optionsObj)
          .map(([k, v]) => `${k.toLowerCase()}=${v.toLowerCase()}`)
          .sort()
          .join('|');
        if (seenSignatures.has(sig)) {
          setError(`Variant #${i + 1} duplicates the same attribute combination as another row.`);
          return;
        }
        seenSignatures.add(sig);

        const rowSkuError = validateSkuClient(vr.sku, true, `Variant #${i + 1} SKU`);
        if (rowSkuError) {
          setError(rowSkuError);
          return;
        }
        const normalizedRowSku = normalizeSkuInput(vr.sku);
        if (seenVariantSkus.has(normalizedRowSku)) {
          setError(`Duplicate variant SKU "${normalizedRowSku}" in row #${i + 1}. Every variant requires its own unique SKU.`);
          return;
        }
        seenVariantSkus.add(normalizedRowSku);

        const vPrice = Number(vr.price);
        if (!Number.isFinite(vPrice) || vPrice < 0 || vr.price.trim() === '') {
          setError(`Variant #${i + 1} requires a valid non-negative price.`);
          return;
        }
        let vDiscount: number | null = null;
        if (vr.discountPrice.trim() !== '') {
          vDiscount = Number(vr.discountPrice);
          if (!Number.isFinite(vDiscount) || vDiscount < 0 || (vPrice > 0 && vDiscount >= vPrice)) {
            setError(`Variant #${i + 1} discount price must be non-negative and lower than regular price.`);
            return;
          }
          if (vPrice === 0 && vDiscount > 0) {
            setError(`Variant #${i + 1} discount price cannot exceed regular price.`);
            return;
          }
        }
        const vStock = Number(vr.stock);
        if (!Number.isInteger(vStock) || vStock < 0 || vr.stock.trim() === '') {
          setError(`Variant #${i + 1} stock must be a non-negative integer.`);
          return;
        }
        variantsPayload.push({
          name: Object.values(optionsObj).join(' / '),
          sku: normalizedRowSku,
          options: optionsObj,
          price: vPrice,
          discountPrice: vDiscount,
          stock: vStock,
          isActive: vr.isActive,
        });
      }
      payload.variants = variantsPayload;
    } else if (!isEditingVariantProduct) {
      const parsedPrice = Number(price);
      if (!Number.isFinite(parsedPrice) || parsedPrice < 0 || price.trim() === '') {
        setError('Regular price is required and must be zero or positive.');
        return;
      }
      let parsedDiscount: number | null = null;
      if (discountPrice.trim() !== '') {
        parsedDiscount = Number(discountPrice);
        if (!Number.isFinite(parsedDiscount) || parsedDiscount < 0 || parsedDiscount > parsedPrice) {
          setError('Sale/discount price must be non-negative and cannot exceed regular price.');
          return;
        }
      }
      const parsedStock = trackInventory ? Number(stock) : Number(stock || 0);
      if (!Number.isInteger(parsedStock) || parsedStock < 0) {
        setError('Stock quantity must be a non-negative whole integer.');
        return;
      }
      payload.price = parsedPrice;
      payload.discountPrice = parsedDiscount;
      payload.stock = parsedStock;
    }

    setSaving(true);
    const res = editingProduct
      ? await api.updateProduct(editingProduct._id, payload)
      : await api.createProduct(payload);
    setSaving(false);

    if (res.success && res.data) {
      onSaved(res.data as Product, Boolean(!editingProduct && !useInlineVariantsOnCreate && configureVariantsNext));
    } else {
      setError(res.message || 'Unable to save product.');
    }
  };

  const parsedRegularForPreview = Number(price);
  const parsedSaleForPreview = discountPrice.trim() !== '' ? Number(discountPrice) : null;
  const savingsAmount =
    Number.isFinite(parsedRegularForPreview) &&
    parsedSaleForPreview !== null &&
    Number.isFinite(parsedSaleForPreview) &&
    parsedSaleForPreview < parsedRegularForPreview
      ? parsedRegularForPreview - parsedSaleForPreview
      : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="fixed inset-0 bg-black/55 backdrop-blur-xs" onClick={onClose} />

      <div className="relative w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-5 sm:p-6 z-10">
        <div className="flex items-center justify-between pb-4 border-b border-neutral-100 dark:border-neutral-800">
          <div>
            <h3 className="font-black text-base sm:text-lg text-neutral-900 dark:text-white">
              {editingProduct ? `Edit Product · ${editingProduct.name}` : 'Create New Product'}
            </h3>
            <p className="text-[11px] text-neutral-500">
              Pricing displayed in Indian Rupees (INR ₹) across storefront & search
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
            aria-label="Close product dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="my-4 p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200/70 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6 mt-4">
          {/* Basic Information */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400">
              Basic Information
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Product Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="e.g. Organic Nilgiri Filter Coffee"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  {!editingProduct && useInlineVariantsOnCreate
                    ? 'Parent SKU (set per variant below)'
                    : editingProduct?.hasVariants
                      ? 'Parent Style Code (optional)'
                      : 'SKU / Product Code *'}
                </label>
                <input
                  type="text"
                  disabled={!editingProduct && useInlineVariantsOnCreate}
                  value={!editingProduct && useInlineVariantsOnCreate ? '' : sku}
                  onChange={e => setSku(e.target.value)}
                  placeholder={
                    !editingProduct && useInlineVariantsOnCreate
                      ? 'Defined per variant below'
                      : 'e.g. COF-500G'
                  }
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white font-mono disabled:opacity-50 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
                {!(!editingProduct && useInlineVariantsOnCreate) &&
                  sku.trim() &&
                  normalizeSkuInput(sku) !== sku.trim() && (
                    <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400 block mt-0.5">
                      Normalized SKU: {normalizeSkuInput(sku)}
                    </span>
                  )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Brand (optional)
                </label>
                <input
                  type="text"
                  value={brand}
                  onChange={e => setBrand(e.target.value)}
                  placeholder="e.g. Estate Roasters"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Category
                </label>
                {editingProduct?.categoryIsInactive && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mb-1">
                    Current category "{editingProduct.category}" was deactivated. Select an active category to restore marketplace visibility.
                  </p>
                )}
                {categories.length > 0 && !customCategoryMode ? (
                  <select
                    value={categoryId || '__custom__'}
                    onChange={e => handleCategorySelect(e.target.value)}
                    className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                  >
                    {categories.map(cat => (
                      <option key={cat._id} value={cat._id}>
                        {cat.name}
                      </option>
                    ))}
                    <option value="__custom__">+ Enter custom category label</option>
                  </select>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={category}
                      onChange={e => setCategory(e.target.value)}
                      placeholder="Category name"
                      className="flex-1 p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                    {categories.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCustomCategoryMode(false);
                          setCategoryId(categories[0]._id);
                          setCategory(categories[0].name);
                        }}
                        className="px-2.5 py-1 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-600 dark:text-neutral-300"
                      >
                        List
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Short Description (optional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={shortDescription}
                onChange={e => setShortDescription(e.target.value)}
                placeholder="One-line highlight shown on product detail page"
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                Full Description
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder="Ingredients, craft notes, warranty, usage details..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {/* Create-time Variant Toggle vs Standard Pricing & Inventory */}
          {!editingProduct && (
            <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/50 space-y-3">
              <label className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useInlineVariantsOnCreate}
                  onChange={e => setUseInlineVariantsOnCreate(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                <Layers className="w-4 h-4 text-amber-600" />
                <span>Configure product variants right now (Size, Colour, Weight, etc.)</span>
              </label>

              {useInlineVariantsOnCreate && (
                <div className="space-y-3 pt-2 border-t border-amber-200/70 dark:border-amber-800/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                      Each variant needs unique attribute options, SKU, price (₹), and stock.
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowInlineMatrix(v => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-900 border border-amber-300 dark:border-amber-700 text-[11px] font-bold text-amber-800 dark:text-amber-200"
                    >
                      <Sparkles className="w-3 h-3 text-amber-500" />
                      {showInlineMatrix ? 'Hide Generator' : 'Generate Combinations'}
                    </button>
                  </div>

                  {showInlineMatrix && (
                    <div className="p-3 rounded-xl bg-white dark:bg-neutral-900 border border-amber-200 dark:border-amber-800/60 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-neutral-800 dark:text-neutral-200">
                          Multi-Attribute Matrix (Size × Colour, Storage × Colour, etc.)
                        </span>
                        <button
                          type="button"
                          onClick={() => setMatrixGroups(prev => [...prev, { name: '', valuesText: '' }])}
                          className="text-[10px] font-bold text-amber-600 hover:underline"
                        >
                          + Add Attribute Group
                        </button>
                      </div>
                      {matrixGroups.map((mg, mIdx) => (
                        <div key={mIdx} className="grid grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            placeholder="Attr (Size)"
                            value={mg.name}
                            onChange={e =>
                              setMatrixGroups(prev =>
                                prev.map((g, i) => (i === mIdx ? { ...g, name: e.target.value } : g))
                              )
                            }
                            className="col-span-4 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                          />
                          <input
                            type="text"
                            placeholder="Values (S, M, L)"
                            value={mg.valuesText}
                            onChange={e =>
                              setMatrixGroups(prev =>
                                prev.map((g, i) => (i === mIdx ? { ...g, valuesText: e.target.value } : g))
                              )
                            }
                            className="col-span-7 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                          />
                          <button
                            type="button"
                            disabled={matrixGroups.length <= 1}
                            onClick={() => setMatrixGroups(prev => prev.filter((_, i) => i !== mIdx))}
                            className="col-span-1 p-1 text-neutral-400 hover:text-red-500 disabled:opacity-30"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          placeholder="SKU prefix (e.g. TEE)"
                          value={matrixPrefix}
                          onChange={e => setMatrixPrefix(e.target.value)}
                          className="p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-mono text-neutral-900 dark:text-white"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Default Price ₹"
                          value={matrixPrice}
                          onChange={e => setMatrixPrice(e.target.value)}
                          className="p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                        />
                        <input
                          type="number"
                          step="1"
                          min="0"
                          placeholder="Default Stock"
                          value={matrixStock}
                          onChange={e => setMatrixStock(e.target.value)}
                          className="p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => {
                            const result = buildCombinationPreview(matrixGroups);
                            if (result.error) {
                              setError(result.error);
                              return;
                            }
                            setError(null);
                            setVariantRows(
                              result.combinations.map(combo => ({
                                optionEntries: Object.entries(combo.options).map(([key, value]) => ({
                                  key,
                                  value,
                                })),
                                sku: matrixPrefix.trim()
                                  ? suggestSkuFromOptions(combo.options, matrixPrefix)
                                  : '',
                                price: matrixPrice,
                                discountPrice: '',
                                stock: matrixStock || '0',
                                isActive: true,
                              }))
                            );
                            setShowInlineMatrix(false);
                          }}
                          className="px-3 py-1.5 rounded-lg bg-amber-500 text-neutral-950 font-bold text-[11px]"
                        >
                          Apply Combinations to Rows
                        </button>
                      </div>
                    </div>
                  )}

                  {variantRows.map((vr, idx) => (
                    <div
                      key={idx}
                      className="space-y-2 bg-white dark:bg-neutral-900 p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                            Variant #{idx + 1} Attributes
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setVariantRows(prev =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        optionEntries: [...row.optionEntries, { key: '', value: '' }],
                                      }
                                    : row
                                )
                              )
                            }
                            className="text-[10px] font-bold text-amber-600 hover:underline"
                          >
                            + Add Attribute
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {vr.optionEntries.map((entry, eIdx) => (
                            <div key={eIdx} className="flex gap-1 items-center">
                              <input
                                type="text"
                                placeholder="Attr (Size)"
                                value={entry.key}
                                onChange={e =>
                                  setVariantRows(prev =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            optionEntries: row.optionEntries.map((ent, j) =>
                                              j === eIdx ? { ...ent, key: e.target.value } : ent
                                            ),
                                          }
                                        : row
                                    )
                                  )
                                }
                                className="w-24 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                              />
                              <input
                                type="text"
                                placeholder="Value (XL)"
                                value={entry.value}
                                onChange={e =>
                                  setVariantRows(prev =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            optionEntries: row.optionEntries.map((ent, j) =>
                                              j === eIdx ? { ...ent, value: e.target.value } : ent
                                            ),
                                          }
                                        : row
                                    )
                                  )
                                }
                                className="flex-1 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                              />
                              {vr.optionEntries.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setVariantRows(prev =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? {
                                              ...row,
                                              optionEntries: row.optionEntries.filter((_, j) => j !== eIdx),
                                            }
                                          : row
                                      )
                                    )
                                  }
                                  className="p-1 text-neutral-400 hover:text-red-500"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center">
                        <input
                          type="text"
                          placeholder="SKU *"
                          value={vr.sku}
                          onChange={e =>
                            setVariantRows(prev =>
                              prev.map((row, i) => (i === idx ? { ...row, sku: e.target.value } : row))
                            )
                          }
                          className="sm:col-span-4 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-mono text-neutral-900 dark:text-white"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Price ₹ *"
                          value={vr.price}
                          onChange={e =>
                            setVariantRows(prev =>
                              prev.map((row, i) => (i === idx ? { ...row, price: e.target.value } : row))
                            )
                          }
                          className="sm:col-span-3 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                        />
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="Sale ₹"
                          value={vr.discountPrice}
                          onChange={e =>
                            setVariantRows(prev =>
                              prev.map((row, i) => (i === idx ? { ...row, discountPrice: e.target.value } : row))
                            )
                          }
                          className="sm:col-span-2 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                        />
                        <input
                          type="number"
                          min="0"
                          placeholder="Stock *"
                          value={vr.stock}
                          onChange={e =>
                            setVariantRows(prev =>
                              prev.map((row, i) => (i === idx ? { ...row, stock: e.target.value } : row))
                            )
                          }
                          className="sm:col-span-2 p-1.5 text-[11px] rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                        />
                        <button
                          type="button"
                          disabled={variantRows.length <= 1}
                          onClick={() =>
                            setVariantRows(prev => prev.filter((_, i) => i !== idx))
                          }
                          className="sm:col-span-1 p-1.5 text-neutral-400 hover:text-red-500 disabled:opacity-30 justify-self-end"
                          title="Remove variant row"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() =>
                      setVariantRows(prev => [
                        ...prev,
                        {
                          optionEntries: (prev[0]?.optionEntries || [{ key: 'Size', value: '' }]).map(e => ({
                            key: e.key,
                            value: '',
                          })),
                          sku: '',
                          price: prev[0]?.price || '',
                          discountPrice: '',
                          stock: '10',
                          isActive: true,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-200 text-[11px] font-bold"
                  >
                    <Plus className="w-3 h-3" /> Add Another Variant
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Pricing & Inventory Section */}
          {editingProduct?.hasVariants ? (
            <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-3">
              <div className="text-xs text-amber-900 dark:text-amber-200">
                <span className="font-bold block">Variant Pricing & Stock Active</span>
                Regular price, sale price, and stock for this product are aggregated from its active variants.
              </div>
              {onOpenVariantManager && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenVariantManager(editingProduct);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs shrink-0"
                >
                  Manage Variants
                </button>
              )}
            </div>
          ) : (
            !useInlineVariantsOnCreate && (
              <div className="space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400">
                  Pricing & Inventory
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Regular Price (₹) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={price}
                      onChange={e => setPrice(e.target.value)}
                      placeholder="249.00"
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Sale Price (₹ optional)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={discountPrice}
                      onChange={e => setDiscountPrice(e.target.value)}
                      placeholder="199.00"
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                    {savingsAmount !== null && (
                      <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 block mt-0.5">
                        Saves {formatCurrency(savingsAmount)}
                      </span>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Stock Quantity
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      disabled={!trackInventory}
                      value={stock}
                      onChange={e => setStock(e.target.value)}
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white disabled:opacity-50 focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                      Low Stock Alert At
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={lowStockThreshold}
                      onChange={e => setLowStockThreshold(e.target.value)}
                      className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={trackInventory}
                    onChange={e => setTrackInventory(e.target.checked)}
                    className="rounded text-amber-500 focus:ring-amber-500"
                  />
                  <span>Track stock quantity for this product (uncheck for made-to-order items)</span>
                </label>
              </div>
            )
          )}

          {/* Product Images Gallery (Multi-image Upload) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400">
                Product Images ({images.length}/{MAX_PRODUCT_IMAGES})
              </h4>
              {uploadingImage && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-600">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Validating & uploading...
                </span>
              )}
            </div>

            {images.length > 0 && (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                {images.map((img, idx) => (
                  <div
                    key={idx}
                    className="relative group aspect-square rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-700 bg-neutral-100 dark:bg-neutral-800"
                  >
                    <img src={img} alt={`Product ${idx + 1}`} className="w-full h-full object-cover" />
                    {idx === 0 && (
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-amber-500 text-neutral-950 font-black text-[9px] uppercase">
                        Cover
                      </span>
                    )}
                    <div className="absolute inset-x-0 bottom-0 p-1 bg-black/60 flex items-center justify-between gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      {idx > 0 ? (
                        <button
                          type="button"
                          onClick={() => handleMakePrimaryImage(idx)}
                          className="p-1 rounded bg-white/20 hover:bg-white/30 text-white text-[10px]"
                          title="Set as primary cover image"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                      ) : (
                        <span />
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(idx)}
                        className="p-1 rounded bg-red-600/80 hover:bg-red-600 text-white"
                        title="Remove image"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2">
              <label className="cursor-pointer inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 rounded-xl border border-neutral-200 dark:border-neutral-700 shrink-0">
                <UploadCloud className="w-4 h-4 text-amber-500" />
                <span>Upload Photos (PNG/JPG/WEBP)</span>
                <input
                  type="file"
                  multiple
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileUpload}
                  disabled={uploadingImage || images.length >= MAX_PRODUCT_IMAGES}
                  className="hidden"
                />
              </label>

              <div className="flex-1 flex gap-2">
                <input
                  type="url"
                  value={imageUrlInput}
                  onChange={e => setImageUrlInput(e.target.value)}
                  placeholder="Or paste HTTPS image URL..."
                  className="flex-1 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="button"
                  onClick={handleAddImageUrl}
                  disabled={!imageUrlInput.trim() || uploadingImage}
                  className="px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs disabled:opacity-40"
                >
                  <ImageIcon className="w-3.5 h-3.5 inline mr-1" />
                  Add URL
                </button>
              </div>
            </div>
          </div>

          {/* Product Details, Weight, Dimensions, Attributes & Tags */}
          <div className="space-y-3">
            <h4 className="text-xs font-bold uppercase tracking-wider text-neutral-400">
              Specifications & Tags
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Weight
                </label>
                <input
                  type="text"
                  value={weight}
                  onChange={e => setWeight(e.target.value)}
                  placeholder="e.g. 500g"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Dimensions
                </label>
                <input
                  type="text"
                  value={dimensions}
                  onChange={e => setDimensions(e.target.value)}
                  placeholder="e.g. 15 × 10 × 6 cm"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Tags (comma-separated)
                </label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={e => setTagsInput(e.target.value)}
                  placeholder="organic, handmade, fresh"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>
            </div>

            {/* Dynamic Product Attributes */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Product Attributes (Material, Shelf Life, Origin, etc.)
                </span>
                <button
                  type="button"
                  onClick={() => setAttributeRows(prev => [...prev, { key: '', value: '' }])}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Attribute
                </button>
              </div>
              {attributeRows.map((row, idx) => (
                <div key={idx} className="flex gap-2 items-center">
                  <input
                    type="text"
                    placeholder="Attribute (e.g. Material)"
                    value={row.key}
                    onChange={e =>
                      setAttributeRows(prev =>
                        prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                      )
                    }
                    className="flex-1 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  />
                  <input
                    type="text"
                    placeholder="Value (e.g. Organic Cotton)"
                    value={row.value}
                    onChange={e =>
                      setAttributeRows(prev =>
                        prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                      )
                    }
                    className="flex-1 p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setAttributeRows(prev => prev.filter((_, i) => i !== idx))
                    }
                    className="p-2 text-neutral-400 hover:text-red-500"
                    aria-label="Remove attribute"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Publication Status */}
          <div className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
            <label className="flex items-center gap-2 text-xs font-semibold text-neutral-700 dark:text-neutral-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isAvailable}
                onChange={e => setIsAvailable(e.target.checked)}
                className="rounded text-amber-500 focus:ring-amber-500"
              />
              <span>Publish item (make visible and available for customer orders)</span>
            </label>

            {!editingProduct && !useInlineVariantsOnCreate && (
              <label className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={configureVariantsNext}
                  onChange={e => setConfigureVariantsNext(e.target.checked)}
                  className="rounded text-amber-500 focus:ring-amber-500"
                />
                <span>Open full Variant Manager right after saving</span>
              </label>
            )}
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
              disabled={saving || uploadingImage}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-sm transition-colors disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingProduct ? 'Save Changes' : 'Publish Product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
