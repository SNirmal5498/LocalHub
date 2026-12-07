import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  SuperAdminManagedProduct,
  SuperAdminProductDetailResponse,
  SuperAdminProductListResponse,
  SuperAdminProductModerationAction,
} from '../../types/index.js';
import { ImageWithFallback } from '../../components/common/ImageWithFallback.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Package,
  Search,
  Eye,
  Edit2,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  X,
  RotateCcw,
  Trash2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Store,
  History,
  Power,
  EyeOff,
} from 'lucide-react';

interface ModerationModalState {
  isOpen: boolean;
  product: SuperAdminManagedProduct | null;
  action: SuperAdminProductModerationAction | null;
  reason: string;
  loading: boolean;
  error: string | null;
}

interface DeleteModalState {
  isOpen: boolean;
  product: SuperAdminManagedProduct | null;
  mode: 'archive' | 'permanent';
  reason: string;
  loading: boolean;
  error: string | null;
}

const MODERATION_COPY: Record<
  SuperAdminProductModerationAction,
  {
    title: string;
    description: string;
    confirmLabel: string;
    requiresReason: boolean;
    tone: 'red' | 'emerald' | 'amber' | 'sky';
    placeholder: string;
  }
> = {
  hide: {
    title: 'Hide Listing for Rule Violation',
    description:
      'Hiding immediately removes this product from customer discovery and cart/checkout and blocks the merchant from republishing it until restored by SuperAdmin.',
    confirmLabel: 'Confirm Hide Listing',
    requiresReason: true,
    tone: 'red',
    placeholder: 'Explain the policy violation or moderation reason (minimum 3 characters)...',
  },
  restore: {
    title: 'Restore Moderated / Archived Listing',
    description:
      'Restoring clears the moderation restriction or unarchives the listing so it becomes eligible for storefront discovery again.',
    confirmLabel: 'Confirm Restore',
    requiresReason: true,
    tone: 'emerald',
    placeholder: 'Record why this listing is restored (minimum 3 characters)...',
  },
  deactivate: {
    title: 'Deactivate Product Listing',
    description: 'Marks this product unavailable so customers cannot browse or purchase it.',
    confirmLabel: 'Confirm Deactivate',
    requiresReason: false,
    tone: 'amber',
    placeholder: 'Optional note for merchant...',
  },
  activate: {
    title: 'Activate Product Listing',
    description: 'Publishes this product back to active catalog status.',
    confirmLabel: 'Confirm Activate',
    requiresReason: false,
    tone: 'emerald',
    placeholder: 'Optional activation note...',
  },
  approve_review: {
    title: 'Approve Product Review',
    description: 'Marks this newly listed or flagged product as reviewed and approved.',
    confirmLabel: 'Mark Reviewed',
    requiresReason: false,
    tone: 'sky',
    placeholder: 'Optional reviewer note...',
  },
  flag_review: {
    title: 'Flag Product for Review',
    description: 'Places this product in the SuperAdmin review queue.',
    confirmLabel: 'Flag for Review',
    requiresReason: false,
    tone: 'amber',
    placeholder: 'Optional reason for review flag...',
  },
};

export const AdminProductsPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const [listData, setListData] = useState<SuperAdminProductListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ text: string; isError: boolean } | null>(null);

  // Search, Filters, Sort, Pagination
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [merchantFilter, setMerchantFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<string>('all');
  const [sortOption, setSortOption] = useState<string>('createdAt:desc');
  const [page, setPage] = useState(1);
  const limit = 12;

  // Detail Drawer/Modal
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<SuperAdminProductDetailResponse | null>(null);

  // Edit Modal
  const [editingProd, setEditingProd] = useState<SuperAdminManagedProduct | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editDiscountPrice, setEditDiscountPrice] = useState('');
  const [editStock, setEditStock] = useState('');
  const [editLowStockThreshold, setEditLowStockThreshold] = useState('5');
  const [editTrackInventory, setEditTrackInventory] = useState(true);
  const [editSku, setEditSku] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editCategoryId, setEditCategoryId] = useState('');
  const [editShortDescription, setEditShortDescription] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Moderation Modal
  const [modModal, setModModal] = useState<ModerationModalState>({
    isOpen: false,
    product: null,
    action: null,
    reason: '',
    loading: false,
    error: null,
  });

  // Delete / Archive Modal
  const [delModal, setDelModal] = useState<DeleteModalState>({
    isOpen: false,
    product: null,
    mode: 'archive',
    reason: '',
    loading: false,
    error: null,
  });

  const loadProducts = useCallback(async () => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    const [sortBy, sortOrder] = sortOption.split(':');
    const isStockTab = statusFilter === 'low_stock' || statusFilter === 'out_of_stock';
    const res = await api.getSuperAdminProducts({
      q: appliedSearch || undefined,
      status: !isStockTab && statusFilter !== 'all' ? statusFilter : undefined,
      stockStatus: isStockTab
        ? statusFilter
        : stockFilter !== 'all'
          ? stockFilter
          : undefined,
      category: categoryFilter !== 'all' ? categoryFilter : undefined,
      merchantId: merchantFilter !== 'all' ? merchantFilter : undefined,
      sortBy: sortBy || 'createdAt',
      sortOrder: sortOrder || 'desc',
      page,
      limit,
    });

    if (res.success && res.data) {
      setListData(res.data);
    } else {
      setLoadError(res.message || 'Failed to load products.');
    }
    setLoading(false);
  }, [
    isSuperAdmin,
    appliedSearch,
    statusFilter,
    categoryFilter,
    merchantFilter,
    stockFilter,
    sortOption,
    page,
  ]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  if (!isSuperAdmin) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-red-500 mx-auto" />
        <h1 className="text-xl font-black text-neutral-900 dark:text-white">
          SuperAdmin Authorization Required
        </h1>
        <p className="text-xs text-neutral-500">
          Only SuperAdmin accounts can manage platform-wide marketplace products and moderation.
        </p>
      </div>
    );
  }

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const resetAllFilters = () => {
    setSearchInput('');
    setAppliedSearch('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setMerchantFilter('all');
    setStockFilter('all');
    setSortOption('createdAt:desc');
    setPage(1);
  };

  const openDetailModal = async (productId: string) => {
    setDetailLoading(true);
    setDetailData(null);
    const res = await api.getSuperAdminProductDetail(productId);
    setDetailLoading(false);
    if (res.success && res.data) {
      setDetailData(res.data);
    } else {
      setBanner({ text: res.message || 'Unable to load product details.', isError: true });
    }
  };

  const openEditModal = (prod: SuperAdminManagedProduct) => {
    setEditingProd(prod);
    setEditName(prod.name);
    setEditPrice(String(prod.price ?? 0));
    setEditDiscountPrice(
      prod.discountPrice !== null && prod.discountPrice !== undefined
        ? String(prod.discountPrice)
        : ''
    );
    setEditStock(String(prod.stock ?? 0));
    setEditLowStockThreshold(String(prod.lowStockThreshold ?? 5));
    setEditTrackInventory(prod.trackInventory !== false);
    setEditSku(prod.sku || '');
    setEditCategory(prod.category || 'General');
    setEditCategoryId(prod.categoryId || '');
    setEditShortDescription(prod.shortDescription || '');
    setEditReason('');
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProd) return;
    setEditError(null);

    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError('Product name is required.');
      return;
    }

    const payload: Record<string, any> = {
      name: trimmedName,
      shortDescription: editShortDescription.trim(),
      sku: editSku.trim(),
      expectedUpdatedAt: editingProd.updatedAt,
      ...(editReason.trim() ? { editReason: editReason.trim() } : {}),
    };

    if (!editingProd.hasVariants) {
      const priceNum = Number(editPrice);
      if (!Number.isFinite(priceNum) || priceNum < 0) {
        setEditError('Selling price must be a non-negative number.');
        return;
      }
      payload.price = priceNum;
      if (editDiscountPrice.trim() !== '') {
        const discNum = Number(editDiscountPrice);
        if (!Number.isFinite(discNum) || discNum < 0 || discNum > priceNum) {
          setEditError('Discount price must be non-negative and cannot exceed selling price.');
          return;
        }
        payload.discountPrice = discNum;
      } else {
        payload.discountPrice = null;
      }
      const stockNum = Number(editStock);
      if (!Number.isInteger(stockNum) || stockNum < 0) {
        setEditError('Stock quantity must be a whole non-negative integer.');
        return;
      }
      payload.stock = stockNum;
      const thresholdNum = Number(editLowStockThreshold);
      if (!Number.isInteger(thresholdNum) || thresholdNum < 0) {
        setEditError('Low stock threshold must be a whole non-negative integer.');
        return;
      }
      payload.lowStockThreshold = thresholdNum;
      payload.trackInventory = editTrackInventory;
    }

    if (editCategoryId) {
      payload.categoryId = editCategoryId;
      payload.category = editCategory;
    } else if (editCategory.trim()) {
      payload.category = editCategory.trim();
    }

    setEditSaving(true);
    const res = await api.updateSuperAdminProduct(editingProd._id, payload);
    setEditSaving(false);

    if (res.success) {
      setEditingProd(null);
      setBanner({ text: res.message || 'Product updated cleanly.', isError: false });
      await loadProducts();
    } else {
      setEditError(res.message || 'Failed to update product.');
    }
  };

  const openModerationModal = (
    product: SuperAdminManagedProduct,
    action: SuperAdminProductModerationAction
  ) => {
    setModModal({
      isOpen: true,
      product,
      action,
      reason: '',
      loading: false,
      error: null,
    });
  };

  const handleConfirmModeration = async () => {
    if (!modModal.product || !modModal.action) return;
    const meta = MODERATION_COPY[modModal.action];
    const trimmed = modModal.reason.trim();
    if (meta.requiresReason && trimmed.length < 3) {
      setModModal(prev => ({
        ...prev,
        error: 'Please enter a clear reason (at least 3 characters).',
      }));
      return;
    }

    setModModal(prev => ({ ...prev, loading: true, error: null }));
    const res = await api.moderateSuperAdminProduct(modModal.product._id, {
      action: modModal.action,
      reason: trimmed || undefined,
    });

    if (res.success) {
      setModModal({
        isOpen: false,
        product: null,
        action: null,
        reason: '',
        loading: false,
        error: null,
      });
      setBanner({ text: res.message || 'Product moderation updated.', isError: false });
      await loadProducts();
    } else {
      setModModal(prev => ({
        ...prev,
        loading: false,
        error: res.message || 'Failed to apply moderation action.',
      }));
    }
  };

  const handleConfirmDelete = async () => {
    if (!delModal.product) return;
    setDelModal(prev => ({ ...prev, loading: true, error: null }));
    const res = await api.deleteSuperAdminProduct(delModal.product._id, {
      mode: delModal.mode,
      reason: delModal.reason.trim() || undefined,
    });
    if (res.success) {
      setDelModal({
        isOpen: false,
        product: null,
        mode: 'archive',
        reason: '',
        loading: false,
        error: null,
      });
      setBanner({ text: res.message || 'Product processed cleanly.', isError: false });
      await loadProducts();
    } else {
      setDelModal(prev => ({
        ...prev,
        loading: false,
        error: res.message || 'Unable to remove or archive product.',
      }));
    }
  };

  const lifecycleBadge = (prod: SuperAdminManagedProduct) => {
    switch (prod.lifecycleStatus) {
      case 'archived':
        return {
          label: 'Archived',
          cls: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300',
        };
      case 'hidden':
        return {
          label: 'Hidden by Admin',
          cls: 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800',
        };
      case 'pending_review':
        return {
          label: 'Pending Review',
          cls: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
        };
      case 'inactive':
        return {
          label: 'Inactive',
          cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
        };
      case 'active':
      default:
        return {
          label: 'Active',
          cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
        };
    }
  };

  const stockBadge = (prod: SuperAdminManagedProduct) => {
    if (prod.stockStatus === 'untracked') {
      return { label: 'Untracked', cls: 'text-neutral-500' };
    }
    if (prod.stockStatus === 'out_of_stock') {
      return { label: 'Out of Stock (0)', cls: 'text-red-600 dark:text-red-400 font-bold' };
    }
    if (prod.stockStatus === 'low_stock') {
      return { label: `${prod.stock} (Low)`, cls: 'text-amber-600 dark:text-amber-400 font-bold' };
    }
    return { label: `${prod.stock} in stock`, cls: 'text-neutral-800 dark:text-neutral-200 font-semibold' };
  };

  const products = listData?.products || [];
  const summary = listData?.summary;
  const pagination = listData?.pagination;
  const activeCategories = (listData?.filterOptions?.categories || []).filter(c => c.isActive);

  const tabs = [
    { id: 'all', label: 'All Catalog', count: summary?.total },
    { id: 'active', label: 'Active', count: summary?.active },
    { id: 'hidden', label: 'Hidden / Moderated', count: summary?.hidden },
    { id: 'pending_review', label: 'Pending Review', count: summary?.pendingReview },
    { id: 'inactive', label: 'Inactive', count: summary?.inactive },
    { id: 'low_stock', label: 'Low Stock', count: summary?.lowStock },
    { id: 'out_of_stock', label: 'Out of Stock', count: summary?.outOfStock },
    { id: 'archived', label: 'Archived', count: summary?.archived },
  ];

  const renderActions = (prod: SuperAdminManagedProduct) => (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      <button
        type="button"
        onClick={() => openDetailModal(prod._id)}
        className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300 text-[11px] font-semibold inline-flex items-center gap-1"
      >
        <Eye className="w-3 h-3" /> Details
      </button>

      {!prod.isDeleted && (
        <button
          type="button"
          onClick={() => openEditModal(prod)}
          className="px-2 py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 text-[11px] font-semibold inline-flex items-center gap-1"
        >
          <Edit2 className="w-3 h-3" /> Edit
        </button>
      )}

      {!prod.isDeleted && prod.moderationStatus !== 'hidden' && (
        <>
          <button
            type="button"
            onClick={() =>
              openModerationModal(prod, prod.isAvailable ? 'deactivate' : 'activate')
            }
            className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <Power className="w-3 h-3" /> {prod.isAvailable ? 'Deactivate' : 'Activate'}
          </button>
          <button
            type="button"
            onClick={() => openModerationModal(prod, 'hide')}
            className="px-2 py-1 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 dark:bg-red-950/40 dark:text-red-300 text-[11px] font-semibold inline-flex items-center gap-1"
          >
            <EyeOff className="w-3 h-3" /> Hide
          </button>
        </>
      )}

      {(prod.isDeleted || prod.moderationStatus === 'hidden') && (
        <button
          type="button"
          onClick={() => openModerationModal(prod, 'restore')}
          className="px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" /> Restore
        </button>
      )}

      {!prod.isDeleted && (
        <button
          type="button"
          onClick={() =>
            setDelModal({
              isOpen: true,
              product: prod,
              mode: 'archive',
              reason: '',
              loading: false,
              error: null,
            })
          }
          className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          title="Archive or remove listing"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white flex items-center gap-2">
            <Package className="w-6 h-6 text-sky-500" />
            SuperAdmin Products & Catalog Moderation
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Inspect marketplace products across merchants, edit permitted details, hide rule-violating items, and protect historical orders
          </p>
        </div>

        <Link
          to="/admin/categories"
          className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold hover:opacity-90"
        >
          Manage Categories →
        </Link>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between gap-3 border ${
            banner.isError
              ? 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-800'
              : 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            {banner.isError ? <ShieldAlert className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
            {banner.text}
          </span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search, Filters & Tabs */}
      <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex flex-col lg:flex-row gap-3">
          <form onSubmit={handleSearchSubmit} className="flex-1 relative">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search by product name, SKU, merchant name/email, or business..."
              className="w-full pl-9 pr-20 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600 hover:bg-sky-700 text-white"
            >
              Search
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={e => {
                setPage(1);
                setCategoryFilter(e.target.value);
              }}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Categories</option>
              {(listData?.filterOptions?.categories || []).map(c => (
                <option key={c._id} value={c._id}>
                  {c.name} {!c.isActive ? '(Inactive)' : ''}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by merchant"
              value={merchantFilter}
              onChange={e => {
                setPage(1);
                setMerchantFilter(e.target.value);
              }}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white max-w-[180px]"
            >
              <option value="all">All Merchants</option>
              {(listData?.filterOptions?.merchants || []).map(m => (
                <option key={m._id} value={m._id}>
                  {m.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by stock status"
              value={stockFilter}
              onChange={e => {
                setPage(1);
                setStockFilter(e.target.value);
              }}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Stock Levels</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock</option>
              <option value="out_of_stock">Out of Stock</option>
              <option value="untracked">Untracked</option>
            </select>

            <select
              aria-label="Sort products"
              value={sortOption}
              onChange={e => {
                setPage(1);
                setSortOption(e.target.value);
              }}
              className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="createdAt:desc">Newest Created</option>
              <option value="createdAt:asc">Oldest Created</option>
              <option value="name:asc">Name (A–Z)</option>
              <option value="name:desc">Name (Z–A)</option>
              <option value="price:asc">Price (Low–High)</option>
              <option value="price:desc">Price (High–Low)</option>
              <option value="stock:asc">Stock (Low–High)</option>
              <option value="stock:desc">Stock (High–Low)</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-neutral-100 dark:border-neutral-800">
          {tabs.map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setPage(1);
                setStatusFilter(t.id);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                statusFilter === t.id
                  ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                  : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <span>{t.label}</span>
              {typeof t.count === 'number' && (
                <span className="px-1.5 py-0.5 rounded-md bg-black/10 dark:bg-white/10 text-[10px] font-bold">
                  {t.count}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading marketplace products...</p>
        </div>
      ) : loadError ? (
        <div className="py-16 text-center rounded-3xl border border-red-200 dark:border-red-900 bg-white dark:bg-neutral-900 p-8 space-y-3">
          <AlertTriangle className="w-9 h-9 text-red-500 mx-auto" />
          <p className="text-sm font-bold text-neutral-900 dark:text-white">{loadError}</p>
          <button
            type="button"
            onClick={loadProducts}
            className="px-4 py-2 rounded-xl bg-sky-600 text-white text-xs font-bold"
          >
            Retry
          </button>
        </div>
      ) : products.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3 bg-white dark:bg-neutral-900">
          <Package className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No products match these filters
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Try resetting search queries or switching lifecycle tabs.
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden lg:block rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Product & SKU</th>
                    <th className="py-3 px-4">Merchant & Business</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Selling Price (₹)</th>
                    <th className="py-3 px-4">Stock</th>
                    <th className="py-3 px-4">Status & Moderation</th>
                    <th className="py-3 px-4">Created</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {products.map(prod => {
                    const badge = lifecycleBadge(prod);
                    const sMeta = stockBadge(prod);
                    return (
                      <tr key={prod._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4 align-top">
                          <div className="flex items-start gap-3">
                            <ImageWithFallback
                              src={prod.images?.[0]}
                              alt={prod.name}
                              category={prod.category}
                              className="w-11 h-11 rounded-xl object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                            />
                            <div className="min-w-0">
                              <span className="font-bold text-neutral-900 dark:text-white block max-w-[200px] truncate">
                                {prod.name}
                              </span>
                              <span className="text-[11px] text-neutral-400 font-mono block">
                                {prod.sku ? `SKU: ${prod.sku}` : 'No SKU'}
                              </span>
                              {prod.hasVariants && (
                                <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                                  {prod.variantsCount} variant(s)
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <Link
                            to={`/admin/businesses/${prod.business._id}`}
                            className="font-bold text-neutral-900 dark:text-white hover:text-sky-600 inline-flex items-center gap-1"
                          >
                            <Store className="w-3 h-3 text-neutral-400" />
                            <span>{prod.business.name}</span>
                          </Link>
                          <span className="text-[11px] text-neutral-500 block">
                            Owner: {prod.merchant.name}
                          </span>
                          <span className="text-[10px] text-neutral-400 block">
                            Store status: {prod.business.status}
                          </span>
                        </td>

                        <td className="py-3 px-4 align-top">
                          <span className="px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 font-medium text-[11px] text-neutral-700 dark:text-neutral-300 inline-block">
                            {prod.category}
                          </span>
                          {prod.categoryIsInactive && (
                            <span className="block mt-1 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                              Category Inactive (Hidden)
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top tabular-nums">
                          <span className="font-black text-neutral-900 dark:text-white block">
                            {formatCurrency(prod.effectivePrice)}
                          </span>
                          {prod.discountPrice !== null &&
                            prod.discountPrice !== undefined &&
                            prod.discountPrice < prod.price && (
                              <span className="text-[10px] text-neutral-400 line-through">
                                {formatCurrency(prod.price)}
                              </span>
                            )}
                        </td>

                        <td className="py-3 px-4 align-top tabular-nums">
                          <span className={sMeta.cls}>{sMeta.label}</span>
                        </td>

                        <td className="py-3 px-4 align-top space-y-1">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {prod.moderationReason && (
                            <p
                              className="text-[11px] text-neutral-500 max-w-[180px] truncate"
                              title={prod.moderationReason}
                            >
                              {prod.moderationReason}
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-4 align-top text-[11px] text-neutral-500 whitespace-nowrap">
                          {new Date(prod.createdAt).toLocaleDateString()}
                        </td>

                        <td className="py-3 px-4 align-top text-right">
                          {renderActions(prod)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile/Tablet Cards */}
          <div className="lg:hidden grid grid-cols-1 md:grid-cols-2 gap-3">
            {products.map(prod => {
              const badge = lifecycleBadge(prod);
              const sMeta = stockBadge(prod);
              return (
                <div
                  key={prod._id}
                  className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 space-y-3"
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
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {prod.business.name} · {prod.merchant.name}
                      </p>
                      <p className="text-[11px] text-neutral-400">
                        {prod.category} {prod.sku ? `· SKU: ${prod.sku}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-xs pt-1">
                    <span className="font-black text-neutral-900 dark:text-white">
                      {formatCurrency(prod.effectivePrice)}
                    </span>
                    <span className={sMeta.cls}>{sMeta.label}</span>
                    <span className="text-[11px] text-neutral-400">
                      {new Date(prod.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  {prod.moderationReason && (
                    <p className="text-[11px] text-red-600 dark:text-red-400">
                      Moderation note: {prod.moderationReason}
                    </p>
                  )}
                  <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    {renderActions(prod)}
                  </div>
                </div>
              );
            })}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-neutral-500">
                Page <strong className="text-neutral-900 dark:text-white">{pagination.page}</strong> of{' '}
                <strong className="text-neutral-900 dark:text-white">{pagination.totalPages}</strong> (
                {pagination.total} products)
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Previous
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage(p => Math.min(pagination.totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold disabled:opacity-40 inline-flex items-center gap-1"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Detail Modal */}
      {(detailLoading || detailData) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                {detailData ? detailData.product.name : 'Loading Product Details...'}
              </h3>
              <button type="button" onClick={() => setDetailData(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            {detailLoading || !detailData ? (
              <div className="py-12 text-center">
                <div className="w-7 h-7 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto" />
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap gap-4">
                  <ImageWithFallback
                    src={detailData.product.images?.[0]}
                    alt={detailData.product.name}
                    category={detailData.product.category}
                    className="w-24 h-24 rounded-2xl object-cover border border-neutral-200 dark:border-neutral-700"
                  />
                  <div className="space-y-1 flex-1 min-w-[200px]">
                    <p className="font-bold text-sm text-neutral-900 dark:text-white">
                      {formatCurrency(detailData.product.effectivePrice)}{' '}
                      {detailData.product.discountPrice !== null &&
                        detailData.product.discountPrice !== undefined &&
                        detailData.product.discountPrice < detailData.product.price && (
                          <span className="text-neutral-400 line-through font-normal text-xs">
                            {formatCurrency(detailData.product.price)}
                          </span>
                        )}
                    </p>
                    <p className="text-neutral-600 dark:text-neutral-300">
                      <strong>Store:</strong> {detailData.product.business.name} (
                      {detailData.product.business.status})
                    </p>
                    <p className="text-neutral-600 dark:text-neutral-300">
                      <strong>Merchant:</strong> {detailData.product.merchant.name} (
                      {detailData.product.merchant.email})
                    </p>
                    <p className="text-neutral-600 dark:text-neutral-300">
                      <strong>Category:</strong> {detailData.product.category}{' '}
                      {detailData.product.categoryIsInactive && '(Currently Inactive)'}
                    </p>
                    <p className="text-neutral-600 dark:text-neutral-300">
                      <strong>Historical Order References:</strong>{' '}
                      {detailData.product.referencedOrdersCount}
                    </p>
                  </div>
                </div>

                {detailData.product.description && (
                  <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/60">
                    <p className="font-semibold text-neutral-800 dark:text-neutral-200 mb-1">
                      Description
                    </p>
                    <p className="text-neutral-600 dark:text-neutral-400">
                      {detailData.product.description}
                    </p>
                  </div>
                )}

                {detailData.product.moderationHistory.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-sky-500" /> Moderation History
                    </h4>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {detailData.product.moderationHistory.map((h, i) => (
                        <div
                          key={i}
                          className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-100 dark:border-neutral-800"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold uppercase text-[10px]">{h.action}</span>
                            <span className="text-[10px] text-neutral-400">
                              {new Date(h.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {h.reason && <p className="text-neutral-600 dark:text-neutral-300 mt-0.5">{h.reason}</p>}
                          <p className="text-[10px] text-neutral-400">
                            By {h.actorEmail || h.actorRole}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {detailData.auditLogs.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-500" /> Admin Audit Log
                    </h4>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {detailData.auditLogs.map(log => (
                        <div key={log._id} className="p-2 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 text-[11px]">
                          <span className="font-bold">{log.action}</span> ·{' '}
                          <span className="text-neutral-400">
                            {log.actorEmail} · {new Date(log.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit Permitted Fields Modal */}
      {editingProd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                  Edit Product Details
                </h3>
                <p className="text-[11px] text-neutral-500">
                  Ownership locked to {editingProd.business.name} ({editingProd.merchant.name})
                </p>
              </div>
              <button type="button" onClick={() => setEditingProd(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            {editError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={e => setEditName(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Category</label>
                  <select
                    value={editCategoryId}
                    onChange={e => {
                      const matched = activeCategories.find(c => c._id === e.target.value);
                      setEditCategoryId(e.target.value);
                      if (matched) setEditCategory(matched.name);
                    }}
                    className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                  >
                    {!editCategoryId && <option value="">Current: {editCategory}</option>}
                    {activeCategories.map(c => (
                      <option key={c._id} value={c._id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold mb-1">SKU</label>
                  <input
                    type="text"
                    value={editSku}
                    onChange={e => setEditSku(e.target.value)}
                    className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-mono"
                  />
                </div>
              </div>

              {!editingProd.hasVariants ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Price (₹) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={editPrice}
                      onChange={e => setEditPrice(e.target.value)}
                      className="w-full p-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Discount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editDiscountPrice}
                      onChange={e => setEditDiscountPrice(e.target.value)}
                      className="w-full p-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Stock</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={editStock}
                      onChange={e => setEditStock(e.target.value)}
                      className="w-full p-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Low Threshold</label>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      value={editLowStockThreshold}
                      onChange={e => setEditLowStockThreshold(e.target.value)}
                      className="w-full p-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                    />
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  Variant product pricing and stock are derived from active variants.
                </p>
              )}

              <div>
                <label className="block font-semibold mb-1">Short Description</label>
                <input
                  type="text"
                  value={editShortDescription}
                  onChange={e => setEditShortDescription(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Edit Reason (Audit Note)</label>
                <input
                  type="text"
                  value={editReason}
                  onChange={e => setEditReason(e.target.value)}
                  placeholder="Optional reason for SuperAdmin catalog adjustment..."
                  className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setEditingProd(null)}
                  className="px-4 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold disabled:opacity-50"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Moderation Confirmation Modal */}
      {modModal.isOpen && modModal.product && modModal.action && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                {MODERATION_COPY[modModal.action].title}
              </h3>
              <button
                type="button"
                onClick={() => setModModal(prev => ({ ...prev, isOpen: false }))}
              >
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Listing: <strong className="text-neutral-900 dark:text-white">{modModal.product.name}</strong> ({modModal.product.business.name})
            </p>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {MODERATION_COPY[modModal.action].description}
            </p>

            <div>
              <label className="block text-xs font-bold mb-1">
                Reason / Note {MODERATION_COPY[modModal.action].requiresReason && <span className="text-red-500">*</span>}
              </label>
              <textarea
                rows={3}
                value={modModal.reason}
                onChange={e => setModModal(prev => ({ ...prev, reason: e.target.value }))}
                placeholder={MODERATION_COPY[modModal.action].placeholder}
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>

            {modModal.error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {modModal.error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                disabled={modModal.loading}
                onClick={() => setModModal(prev => ({ ...prev, isOpen: false }))}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modModal.loading}
                onClick={handleConfirmModeration}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white ${
                  MODERATION_COPY[modModal.action].tone === 'red'
                    ? 'bg-red-600 hover:bg-red-700'
                    : MODERATION_COPY[modModal.action].tone === 'amber'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : MODERATION_COPY[modModal.action].tone === 'sky'
                        ? 'bg-sky-600 hover:bg-sky-700'
                        : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {modModal.loading ? 'Applying...' : MODERATION_COPY[modModal.action].confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Archive / Remove Confirmation Modal */}
      {delModal.isOpen && delModal.product && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Remove or Archive Product Listing
              </h3>
              <button
                type="button"
                onClick={() => setDelModal(prev => ({ ...prev, isOpen: false }))}
              >
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              Target: <strong className="text-neutral-900 dark:text-white">{delModal.product.name}</strong>. Archival hides and deactivates the listing while keeping all historical order items intact.
            </p>

            <div className="space-y-2 text-xs">
              <label className="flex items-start gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-700 cursor-pointer">
                <input
                  type="radio"
                  checked={delModal.mode === 'archive'}
                  onChange={() => setDelModal(prev => ({ ...prev, mode: 'archive' }))}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-neutral-900 dark:text-white">Safe Archive (Recommended)</strong>
                  Hides product permanently from discovery unless restored; preserves all order history.
                </span>
              </label>

              <label className="flex items-start gap-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-700 cursor-pointer">
                <input
                  type="radio"
                  checked={delModal.mode === 'permanent'}
                  onChange={() => setDelModal(prev => ({ ...prev, mode: 'permanent' }))}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-red-600">Permanent Delete (Only if 0 Orders)</strong>
                  Blocked automatically if any historical order references this item.
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Removal Reason</label>
              <input
                type="text"
                value={delModal.reason}
                onChange={e => setDelModal(prev => ({ ...prev, reason: e.target.value }))}
                placeholder="Reason recorded in audit log & merchant notice..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            </div>

            {delModal.error && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {delModal.error}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                disabled={delModal.loading}
                onClick={() => setDelModal(prev => ({ ...prev, isOpen: false }))}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={delModal.loading}
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700"
              >
                {delModal.loading
                  ? 'Processing...'
                  : delModal.mode === 'permanent'
                    ? 'Confirm Delete'
                    : 'Confirm Archive'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
