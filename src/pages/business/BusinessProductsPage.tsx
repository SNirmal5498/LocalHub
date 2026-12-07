import React, { useState, useEffect, useCallback } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import {
  Business,
  Category,
  MerchantProductCounts,
  PaginationMeta,
  Product,
} from '../../types/index.js';
import { ImageWithFallback } from '../../components/common/ImageWithFallback.js';
import { formatCurrency } from '../../utils/currency.js';
import { VariantManagerModal } from '../../components/business/VariantManagerModal.js';
import { ProductFormModal } from '../../components/business/ProductFormModal.js';
import { ProductPreviewModal } from '../../components/business/ProductPreviewModal.js';
import { ProductDeleteDialog } from '../../components/business/ProductDeleteDialog.js';
import {
  Plus,
  Edit2,
  Trash2,
  Eye,
  AlertCircle,
  CheckCircle2,
  Package,
  Layers,
  Search,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';

const STATUS_TABS = [
  { id: 'all', label: 'All Items' },
  { id: 'active', label: 'Active' },
  { id: 'inactive', label: 'Inactive' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'out_of_stock', label: 'Out of Stock' },
  { id: 'archived', label: 'Archived' },
] as const;

export const BusinessProductsPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business | null }>();

  const [products, setProducts] = useState<Product[]>([]);
  const [counts, setCounts] = useState<MerchantProductCounts>({
    total: 0,
    active: 0,
    inactive: 0,
    lowStock: 0,
    outOfStock: 0,
    archived: 0,
  });
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);

  // Filter / Search / Pagination state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('recent');
  const [page, setPage] = useState(1);

  // Loading & Feedback state
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  // Dialogs
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [previewProduct, setPreviewProduct] = useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [variantModalProduct, setVariantModalProduct] = useState<Product | null>(null);

  const isStoreActive = business?.status === 'active';

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    api.getCategories().then(res => {
      if (res.success && Array.isArray(res.data)) {
        setCategories(res.data);
      }
    });
  }, []);

  const loadProducts = useCallback(async () => {
    if (!business?._id || !isStoreActive) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const res = await api.getMerchantProducts(business._id, {
      q: debouncedQuery || undefined,
      category: categoryFilter !== 'all' ? categoryFilter : undefined,
      status: statusFilter,
      sort: sortBy,
      page,
      limit: 10,
    });
    if (res.success && Array.isArray(res.data)) {
      setProducts(res.data);
      if (res.counts) setCounts(res.counts);
      setPagination(res.pagination || null);
    } else {
      setError(res.message || 'Unable to load merchant products.');
    }
    setLoading(false);
  }, [business?._id, isStoreActive, debouncedQuery, categoryFilter, statusFilter, sortBy, page]);

  useEffect(() => {
    setPage(1);
  }, [business?._id]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const openAddModal = () => {
    setEditingProduct(null);
    setFormModalOpen(true);
  };

  const openEditModal = (prod: Product) => {
    setEditingProduct(prod);
    setFormModalOpen(true);
  };

  const handleToggleAvailability = async (prod: Product) => {
    setError(null);
    setFeedback(null);
    const nextState = !prod.isAvailable;
    const res = await api.updateProductStatus(prod._id, { isAvailable: nextState });
    if (res.success && res.data) {
      setFeedback(res.message || `Product ${nextState ? 'published' : 'deactivated'}.`);
      await loadProducts();
    } else {
      setError(res.message || 'Failed to update product status.');
    }
  };

  const handleRestoreProduct = async (prod: Product) => {
    setError(null);
    setFeedback(null);
    const res = await api.updateProductStatus(prod._id, { restore: true, isAvailable: true });
    if (res.success) {
      setFeedback(`"${prod.name}" restored to active catalog.`);
      await loadProducts();
    } else {
      setError(res.message || 'Unable to restore product.');
    }
  };

  const handleDeactivateFromDialog = async (prod: Product) => {
    setBusyAction(true);
    setError(null);
    const res = await api.updateProductStatus(prod._id, { isAvailable: false });
    setBusyAction(false);
    if (res.success) {
      setDeleteTarget(null);
      setFeedback(`"${prod.name}" deactivated and hidden from customers.`);
      await loadProducts();
    } else {
      setError(res.message || 'Unable to deactivate product.');
    }
  };

  const handleConfirmDelete = async (prod: Product) => {
    setBusyAction(true);
    setError(null);
    const res = await api.deleteProduct(prod._id);
    setBusyAction(false);
    if (res.success) {
      setDeleteTarget(null);
      setFeedback(res.message || 'Product removed from catalog.');
      await loadProducts();
    } else {
      setError(res.message || 'Unable to delete product.');
    }
  };

  if (!business) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <Package className="w-10 h-10 text-amber-500 mx-auto" />
        <h2 className="text-xl font-black text-neutral-900 dark:text-white">
          No Storefront Selected
        </h2>
        <Link
          to="/business/new"
          className="inline-flex px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
        >
          Create Business Profile
        </Link>
      </div>
    );
  }

  if (!isStoreActive) {
    return (
      <div className="max-w-2xl mx-auto py-8">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-8 text-center space-y-4">
          <ShieldAlert className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-xl font-black text-neutral-900 dark:text-white">
            Product Catalog Locked Until Verification
          </h1>
          <p className="text-xs text-neutral-500 max-w-md mx-auto">
            Storefront <strong className="text-neutral-800 dark:text-neutral-200">{business.name}</strong> is currently{' '}
            <span className="uppercase font-bold">{business.status}</span>. Product creation and editing unlock once approved.
          </p>
          <Link
            to="/business/status"
            className="inline-flex px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
          >
            View Application Status
          </Link>
        </div>
      </div>
    );
  }

  const getStatusBadge = (prod: Product) => {
    if (prod.isDeleted) {
      return {
        label: 'Archived',
        className: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300',
      };
    }
    if (prod.moderationStatus === 'hidden') {
      return {
        label: 'Hidden by Admin',
        className: 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800',
      };
    }
    if (!prod.isAvailable) {
      return {
        label: 'Inactive',
        className: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-400',
      };
    }
    const isTracked = prod.hasVariants || prod.trackInventory !== false;
    const threshold = prod.lowStockThreshold ?? 5;
    if (isTracked && prod.stock <= 0) {
      return {
        label: 'Out of Stock',
        className: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300',
      };
    }
    if (isTracked && prod.stock <= threshold) {
      return {
        label: 'Low Stock',
        className: 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300',
      };
    }
    return {
      label: 'Published',
      className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400',
    };
  };

  const renderPrice = (prod: Product) => {
    if (
      prod.hasVariants &&
      prod.minVariantPrice !== null &&
      prod.minVariantPrice !== undefined &&
      prod.maxVariantPrice !== null &&
      prod.maxVariantPrice !== undefined &&
      prod.minVariantPrice !== prod.maxVariantPrice
    ) {
      return `${formatCurrency(prod.minVariantPrice)} – ${formatCurrency(prod.maxVariantPrice)}`;
    }
    return formatCurrency(prod.price);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Product Management
          </h1>
          <p className="text-xs text-neutral-500">
            Create, edit, publish, preview, and manage catalog items, variants, and pricing for {business.name}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadProducts}
            disabled={loading}
            className="p-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300"
            title="Refresh products"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> Add Product
          </button>
        </div>
      </div>

      {/* Feedback & Error Alerts */}
      {feedback && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback}
          </span>
          <button type="button" onClick={() => setFeedback(null)} className="text-[11px] underline">
            Dismiss
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-xs flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </span>
          <button type="button" onClick={loadProducts} className="font-bold underline shrink-0">
            Retry
          </button>
        </div>
      )}

      {/* Search, Status Tabs, Category & Sort Controls */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-4">
        {/* Status Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          {STATUS_TABS.map(tab => {
            const tabCount =
              tab.id === 'all'
                ? counts.total
                : tab.id === 'active'
                  ? counts.active
                  : tab.id === 'inactive'
                    ? counts.inactive
                    : tab.id === 'low_stock'
                      ? counts.lowStock
                      : tab.id === 'out_of_stock'
                        ? counts.outOfStock
                        : counts.archived;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setStatusFilter(tab.id);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
                  statusFilter === tab.id
                    ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                }`}
              >
                <span>{tab.label}</span>
                <span className="px-1.5 py-0.2 rounded-full bg-black/10 dark:bg-white/10 text-[10px]">
                  {tabCount}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search + Category + Sort Row */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-6 relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search by product name, SKU, or brand..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>

          <div className="sm:col-span-3">
            <select
              value={categoryFilter}
              onChange={e => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by category"
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Categories</option>
              {categories.map(cat => (
                <option key={cat._id} value={cat.name}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-3">
            <select
              value={sortBy}
              onChange={e => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              aria-label="Sort products"
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="recent">Newest First</option>
              <option value="updated">Recently Updated</option>
              <option value="name_asc">Name (A–Z)</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="stock_asc">Lowest Stock First</option>
            </select>
          </div>
        </div>
      </div>

      {/* Content */}
      {loading && products.length === 0 ? (
        <div className="space-y-3 animate-pulse">
          {[0, 1, 2, 3].map(idx => (
            <div key={idx} className="h-16 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="py-16 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 space-y-4">
          <div className="w-14 h-14 rounded-full bg-neutral-100 dark:bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <Package className="w-7 h-7" />
          </div>
          <div>
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {counts.total === 0 ? 'No products in your catalog yet' : 'No matching products found'}
            </h3>
            <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
              {counts.total === 0
                ? 'Add your first product with photos, INR pricing, and stock settings to start selling.'
                : 'Try adjusting your search query, status tab, or category filter.'}
            </p>
          </div>
          {counts.total === 0 ? (
            <button
              type="button"
              onClick={openAddModal}
              className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs"
            >
              + Add First Product
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setCategoryFilter('all');
                setStatusFilter('all');
                setPage(1);
              }}
              className="px-4 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 font-semibold text-xs"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table View */}
          <div className="hidden md:block rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Price (₹)</th>
                    <th className="py-3 px-4">Stock</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Updated</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {products.map(prod => {
                    const badge = getStatusBadge(prod);
                    return (
                      <tr key={prod._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <ImageWithFallback
                              src={prod.images?.[0]}
                              alt={prod.name}
                              category={prod.category}
                              className="w-11 h-11 rounded-xl object-cover shrink-0 border border-neutral-200/60 dark:border-neutral-700"
                            />
                            <div className="min-w-0">
                              <span className="font-bold text-neutral-900 dark:text-white block truncate max-w-[220px]">
                                {prod.name}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-neutral-400">
                                {prod.sku && <span className="font-mono">SKU: {prod.sku}</span>}
                                {prod.brand && <span>· {prod.brand}</span>}
                                {prod.hasVariants && prod.variants && prod.variants.length > 0 && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold">
                                    <Layers className="w-2.5 h-2.5" />
                                    {prod.variants.length} Variants
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-neutral-600 dark:text-neutral-400">
                          <span>{prod.category}</span>
                          {prod.categoryIsInactive && (
                            <span className="block text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                              Inactive Category
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          <span className="font-bold text-neutral-900 dark:text-white block">
                            {renderPrice(prod)}
                          </span>
                          {prod.discountPrice !== null &&
                            prod.discountPrice !== undefined &&
                            prod.discountPrice < prod.price && (
                              <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                                Sale: {formatCurrency(prod.discountPrice)}
                              </span>
                            )}
                        </td>
                        <td className="py-3 px-4 font-semibold tabular-nums text-neutral-800 dark:text-neutral-200">
                          {prod.trackInventory === false && !prod.hasVariants ? (
                            <span className="text-[11px] text-neutral-500">Untracked</span>
                          ) : (
                            prod.stock
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {prod.isDeleted || prod.moderationStatus === 'hidden' ? (
                            <div className="space-y-1">
                              <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.className}`}>
                                {badge.label}
                              </span>
                              {prod.moderationStatus === 'hidden' && prod.moderationReason && (
                                <p className="text-[10px] text-red-600 dark:text-red-400 max-w-[170px]">
                                  {prod.moderationReason}
                                </p>
                              )}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleAvailability(prod)}
                              title="Click to publish/deactivate product"
                              className={`px-2.5 py-1 rounded-md text-[10px] font-bold transition-opacity hover:opacity-85 ${badge.className}`}
                            >
                              {badge.label}
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[11px] text-neutral-500 whitespace-nowrap">
                          {new Date(prod.updatedAt).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 text-right space-x-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setPreviewProduct(prod)}
                            className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                            title="Preview product"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          {!prod.isDeleted && (
                            <>
                              <button
                                type="button"
                                onClick={() => setVariantModalProduct(prod)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-950/50"
                                title="Manage variants"
                              >
                                <Layers className="w-3 h-3" />
                                Variants
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(prod)}
                                className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                title="Edit product"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(prod)}
                                className="p-1.5 rounded-lg text-neutral-400 hover:text-red-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                                title="Delete or deactivate product"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}

                          {prod.isDeleted && prod.moderationStatus !== 'hidden' && (
                            <button
                              type="button"
                              onClick={() => handleRestoreProduct(prod)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Restore
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card View */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {products.map(prod => {
              const badge = getStatusBadge(prod);
              return (
                <div
                  key={prod._id}
                  className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    <ImageWithFallback
                      src={prod.images?.[0]}
                      alt={prod.name}
                      category={prod.category}
                      className="w-14 h-14 rounded-xl object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-bold text-sm text-neutral-900 dark:text-white truncate">
                          {prod.name}
                        </h3>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {prod.category}
                        {prod.categoryIsInactive ? ' (Inactive)' : ''}
                        {prod.sku ? ` · SKU: ${prod.sku}` : ''}
                      </p>
                      {prod.moderationStatus === 'hidden' && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-1 font-medium">
                          Hidden by SuperAdmin{prod.moderationReason ? `: ${prod.moderationReason}` : ''}
                        </p>
                      )}
                      <div className="flex items-center gap-3 mt-1.5 text-xs">
                        <span className="font-black text-neutral-900 dark:text-white">
                          {renderPrice(prod)}
                        </span>
                        {prod.discountPrice !== null &&
                          prod.discountPrice !== undefined &&
                          prod.discountPrice < prod.price && (
                            <span className="text-emerald-600 font-semibold">
                              Sale {formatCurrency(prod.discountPrice)}
                            </span>
                          )}
                        <span className="text-neutral-500 ml-auto">
                          {prod.trackInventory === false && !prod.hasVariants
                            ? 'Untracked'
                            : `${prod.stock} in stock`}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    <button
                      type="button"
                      onClick={() => setPreviewProduct(prod)}
                      className="px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200"
                    >
                      Preview
                    </button>
                    {!prod.isDeleted ? (
                      <>
                        {prod.moderationStatus !== 'hidden' && (
                          <button
                            type="button"
                            onClick={() => handleToggleAvailability(prod)}
                            className="px-2.5 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200"
                          >
                            {prod.isAvailable ? 'Deactivate' : 'Publish'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setVariantModalProduct(prod)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                        >
                          Variants
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(prod)}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-neutral-950 font-bold text-[11px]"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(prod)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-50 dark:bg-red-950/30 text-red-600 text-[11px] font-semibold"
                        >
                          Delete
                        </button>
                      </>
                    ) : prod.moderationStatus !== 'hidden' ? (
                      <button
                        type="button"
                        onClick={() => handleRestoreProduct(prod)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-100 text-emerald-800 font-bold text-[11px]"
                      >
                        Restore Product
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                        Restricted by SuperAdmin
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-neutral-500">
              <span>
                Showing page <strong>{pagination.page}</strong> of{' '}
                <strong>{pagination.totalPages}</strong> ({pagination.total} items)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pagination.hasPrevPage || loading}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <button
                  type="button"
                  disabled={!pagination.hasNextPage || loading}
                  onClick={() => setPage(p => p + 1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-semibold disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Add / Edit Modal */}
      {formModalOpen && (
        <ProductFormModal
          businessId={business._id}
          businessCategory={business.category}
          editingProduct={editingProduct}
          categories={categories}
          onClose={() => setFormModalOpen(false)}
          onSaved={async (saved, openVariantsNext) => {
            setFormModalOpen(false);
            setFeedback(editingProduct ? `"${saved.name}" updated.` : `"${saved.name}" added to catalog.`);
            await loadProducts();
            if (openVariantsNext) {
              setVariantModalProduct(saved);
            }
          }}
          onOpenVariantManager={target => setVariantModalProduct(target)}
        />
      )}

      {/* Product Preview Modal */}
      {previewProduct && (
        <ProductPreviewModal
          product={previewProduct}
          onClose={() => setPreviewProduct(null)}
          onEdit={target => openEditModal(target)}
        />
      )}

      {/* Confirm Deactivate / Delete Dialog */}
      {deleteTarget && (
        <ProductDeleteDialog
          product={deleteTarget}
          busy={busyAction}
          onCancel={() => setDeleteTarget(null)}
          onDeactivate={handleDeactivateFromDialog}
          onConfirmDelete={handleConfirmDelete}
        />
      )}

      {/* Variant Management Modal (reused directly without duplicating variant logic) */}
      {variantModalProduct && (
        <VariantManagerModal
          product={variantModalProduct}
          onClose={() => setVariantModalProduct(null)}
          onProductUpdated={updated => {
            setVariantModalProduct(updated);
            setProducts(prev => prev.map(p => (p._id === updated._id ? updated : p)));
            void loadProducts();
          }}
        />
      )}
    </div>
  );
};
