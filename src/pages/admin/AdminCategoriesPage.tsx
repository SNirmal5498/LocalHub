import React, { useState, useEffect, useCallback } from 'react';
import { api } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.js';
import {
  Category,
  SuperAdminCategoryDetailResponse,
  SuperAdminCategoryItem,
  SuperAdminCategoryListResponse,
} from '../../types/index.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Plus,
  X,
  AlertCircle,
  Check,
  Edit2,
  Trash2,
  Power,
  Store,
  Layers,
  Sparkles,
  Shirt,
  Wrench,
  Cake,
  Utensils,
  Heart,
  Tag,
  Search,
  Package,
  UploadCloud,
  Eye,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  ShieldAlert,
} from 'lucide-react';

const ICON_OPTIONS = [
  { name: 'Tag', icon: Tag },
  { name: 'Cake', icon: Cake },
  { name: 'Wrench', icon: Wrench },
  { name: 'Shirt', icon: Shirt },
  { name: 'Sparkles', icon: Sparkles },
  { name: 'Store', icon: Store },
  { name: 'Utensils', icon: Utensils },
  { name: 'Heart', icon: Heart },
];

const MAX_CATEGORY_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function normalizeName(v: string): string {
  return v.trim().replace(/\s+/g, ' ').toLowerCase();
}

export const AdminCategoriesPage: React.FC = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  // SuperAdmin state
  const [saData, setSaData] = useState<SuperAdminCategoryListResponse | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [sortOption, setSortOption] = useState('name:asc');
  const [page, setPage] = useState(1);
  const limit = 12;

  // Legacy admin fallback state
  const [legacyCategories, setLegacyCategories] = useState<Category[]>([]);

  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ text: string; isError: boolean } | null>(null);

  // Add / Edit Modal State
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingCategory, setEditingCategory] = useState<any | null>(null);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formIcon, setFormIcon] = useState('Tag');
  const [formImage, setFormImage] = useState('');
  const [imageUploading, setImageUploading] = useState(false);
  const [formActive, setFormActive] = useState(true);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Associated Products Drawer/Modal
  const [detailCat, setDetailCat] = useState<SuperAdminCategoryDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Toggle Status Confirmation Modal
  const [toggleTarget, setToggleTarget] = useState<SuperAdminCategoryItem | Category | null>(null);
  const [toggleReason, setToggleReason] = useState('');
  const [toggleBusy, setToggleBusy] = useState(false);

  // Delete + Safe Reassignment Confirmation Modal
  const [categoryToDelete, setCategoryToDelete] = useState<any | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState('');
  const [activeReplacementOptions, setActiveReplacementOptions] = useState<SuperAdminCategoryItem[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    if (isSuperAdmin) {
      const [sortBy, sortOrder] = sortOption.split(':');
      const res = await api.getSuperAdminCategories({
        q: appliedSearch || undefined,
        status: statusFilter,
        sortBy: sortBy || 'name',
        sortOrder: sortOrder || 'asc',
        page,
        limit,
      });
      if (res.success && res.data) {
        setSaData(res.data);
      } else {
        setBanner({ text: res.message || 'Unable to load categories.', isError: true });
      }
    } else {
      const res = await api.getCategories(true);
      if (res.success && res.data) {
        setLegacyCategories(res.data);
      }
    }
    setLoading(false);
  }, [isSuperAdmin, appliedSearch, statusFilter, sortOption, page]);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  const categoriesList: any[] = isSuperAdmin ? saData?.categories || [] : legacyCategories;

  const openCreateModal = () => {
    setModalMode('create');
    setEditingCategory(null);
    setFormName('');
    setFormDescription('');
    setFormIcon('Tag');
    setFormImage('');
    setFormActive(true);
    setFormError(null);
  };

  const openEditModal = (cat: any) => {
    setModalMode('edit');
    setEditingCategory(cat);
    setFormName(cat.name);
    setFormDescription(cat.description || '');
    setFormIcon(cat.icon || 'Tag');
    setFormImage(cat.image || '');
    setFormActive(cat.isActive ?? true);
    setFormError(null);
  };

  const closeModal = () => {
    setModalMode(null);
    setEditingCategory(null);
    setFormError(null);
  };

  const handleCategoryImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);

    if (!ALLOWED_IMAGE_MIMES.has(file.type.toLowerCase())) {
      setFormError('Only PNG, JPG, or WEBP category images are allowed.');
      return;
    }
    if (file.size === 0 || file.size > MAX_CATEGORY_IMAGE_BYTES) {
      setFormError('Category image size must be between 1 byte and 5 MB.');
      return;
    }

    setImageUploading(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read selected image file.'));
        reader.readAsDataURL(file);
      });

      const res = isSuperAdmin
        ? await api.uploadSuperAdminCategoryImage(dataUrl)
        : await api.uploadImage(dataUrl, 'localhub_categories');
      if (res.success && res.data?.url) {
        setFormImage(res.data.url);
      } else {
        setFormError(res.message || 'Image upload validation failed.');
      }
    } catch (err: any) {
      setFormError(err?.message || 'Failed to process category image.');
    } finally {
      setImageUploading(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanedName = formName.trim().replace(/\s+/g, ' ');
    if (cleanedName.length < 2) {
      setFormError('Category name must be at least 2 characters long.');
      return;
    }

    const normalized = normalizeName(cleanedName);
    const isDupLocal = categoriesList.some(
      c => c._id !== editingCategory?._id && normalizeName(c.name) === normalized
    );
    if (isDupLocal) {
      setFormError(`Category "${cleanedName}" already exists.`);
      return;
    }

    setFormSaving(true);
    let res: any;
    if (isSuperAdmin) {
      if (modalMode === 'create') {
        res = await api.createSuperAdminCategory({
          name: cleanedName,
          description: formDescription.trim(),
          icon: formIcon,
          image: formImage.trim(),
          isActive: formActive,
        });
      } else if (editingCategory) {
        res = await api.updateSuperAdminCategory(editingCategory._id, {
          name: cleanedName,
          description: formDescription.trim(),
          icon: formIcon,
          image: formImage.trim(),
          isActive: formActive,
        });
      }
    } else {
      if (modalMode === 'create') {
        res = await api.createCategory({
          name: cleanedName,
          description: formDescription.trim(),
          icon: formIcon,
          image: formImage.trim(),
        });
      } else if (editingCategory) {
        res = await api.updateCategory(editingCategory._id, {
          name: cleanedName,
          description: formDescription.trim(),
          icon: formIcon,
          image: formImage.trim(),
          isActive: formActive,
        });
      }
    }
    setFormSaving(false);

    if (res?.success && res.data) {
      closeModal();
      setBanner({ text: res.message || 'Category saved successfully.', isError: false });
      await loadCategories();
    } else {
      setFormError(res?.message || 'Failed to save category.');
    }
  };

  const openToggleConfirm = (cat: any) => {
    setToggleTarget(cat);
    setToggleReason('');
  };

  const handleConfirmToggle = async () => {
    if (!toggleTarget) return;
    setToggleBusy(true);
    const res = isSuperAdmin
      ? await api.toggleSuperAdminCategory(toggleTarget._id, {
          isActive: !toggleTarget.isActive,
          reason: toggleReason.trim() || undefined,
        })
      : await api.toggleCategory(toggleTarget._id);
    setToggleBusy(false);

    if (res.success) {
      setToggleTarget(null);
      setBanner({ text: res.message || 'Category status updated.', isError: false });
      await loadCategories();
    } else {
      setBanner({ text: res.message || 'Failed to update category status.', isError: true });
      setToggleTarget(null);
    }
  };

  const openDeleteModal = async (cat: any) => {
    setCategoryToDelete(cat);
    setReassignTargetId('');
    setDeleteError(null);

    if (isSuperAdmin) {
      const res = await api.getSuperAdminCategories({ status: 'active', limit: 100 });
      if (res.success && res.data?.categories) {
        setActiveReplacementOptions(
          res.data.categories.filter((c: SuperAdminCategoryItem) => c._id !== cat._id)
        );
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!categoryToDelete) return;
    const hasRefs =
      (categoryToDelete.totalReferencedProducts || categoryToDelete.productCount || 0) > 0 ||
      (categoryToDelete.businessCount || 0) > 0;

    if (hasRefs && !isSuperAdmin) {
      setDeleteError(
        `Cannot delete "${categoryToDelete.name}" while stores or products reference it.`
      );
      return;
    }

    setIsDeleting(true);
    setDeleteError(null);
    const res = isSuperAdmin
      ? await api.deleteSuperAdminCategory(categoryToDelete._id, {
          reassignToCategoryId: reassignTargetId || undefined,
        })
      : await api.deleteCategory(categoryToDelete._id);
    setIsDeleting(false);

    if (res.success) {
      setCategoryToDelete(null);
      setBanner({ text: res.message || 'Category deleted successfully.', isError: false });
      await loadCategories();
    } else {
      setDeleteError(res.message || 'Failed to delete category.');
    }
  };

  const openCategoryProductsDrawer = async (categoryId: string, prodPage = 1) => {
    setDetailLoading(true);
    const res = await api.getSuperAdminCategoryDetail(categoryId, {
      productsPage: prodPage,
      productsLimit: 8,
    });
    setDetailLoading(false);
    if (res.success && res.data) {
      setDetailCat(res.data);
    } else {
      setBanner({ text: res.message || 'Unable to inspect associated products.', isError: true });
    }
  };

  const pagination = saData?.pagination;
  const summary = saData?.summary;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Category Taxonomy & Relationship Governance
          </h1>
          <p className="text-xs text-neutral-500 mt-0.5">
            Create categories, upload category images, inspect associated products, prevent duplicates, and safely reassign before removal
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs shadow-xs transition-colors inline-flex items-center gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" /> Add Category
        </button>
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

      {/* Search & Filters for SuperAdmin */}
      {isSuperAdmin && (
        <div className="bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 rounded-2xl p-4 space-y-3 shadow-xs">
          <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <form
              onSubmit={e => {
                e.preventDefault();
                setPage(1);
                setAppliedSearch(searchInput.trim());
              }}
              className="flex-1 relative"
            >
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={searchInput}
                onChange={e => setSearchInput(e.target.value)}
                placeholder="Search categories by name, slug, or description..."
                className="w-full pl-9 pr-20 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
              />
              <button
                type="submit"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold rounded-lg bg-sky-600 text-white"
              >
                Search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter category status"
                value={statusFilter}
                onChange={e => {
                  setPage(1);
                  setStatusFilter(e.target.value as 'all' | 'active' | 'inactive');
                }}
                className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="all">All Statuses ({summary?.total ?? 0})</option>
                <option value="active">Active ({summary?.active ?? 0})</option>
                <option value="inactive">Inactive ({summary?.inactive ?? 0})</option>
              </select>

              <select
                aria-label="Sort categories"
                value={sortOption}
                onChange={e => {
                  setPage(1);
                  setSortOption(e.target.value);
                }}
                className="py-2 px-3 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              >
                <option value="name:asc">Name (A–Z)</option>
                <option value="name:desc">Name (Z–A)</option>
                <option value="productCount:desc">Most Products</option>
                <option value="createdAt:desc">Newest Created</option>
                <option value="createdAt:asc">Oldest Created</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Grid of Categories */}
      {loading ? (
        <div className="py-20 text-center">
          <div className="w-8 h-8 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-xs text-neutral-500">Loading categories...</p>
        </div>
      ) : categoriesList.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3 bg-white dark:bg-neutral-900">
          <Layers className="w-10 h-10 mx-auto text-neutral-400" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            No matching categories found
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            Create categories to classify storefronts and marketplace products or adjust search filters.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {categoriesList.map(cat => (
              <div
                key={cat._id}
                className={`p-5 rounded-2xl bg-white dark:bg-neutral-900 border transition-all flex flex-col justify-between space-y-4 shadow-xs ${
                  cat.isActive
                    ? 'border-neutral-200/80 dark:border-neutral-800'
                    : 'border-neutral-200/50 dark:border-neutral-800/50 opacity-80 bg-neutral-50/50 dark:bg-neutral-900/50'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {cat.image ? (
                        <img
                          src={cat.image}
                          alt={cat.name}
                          className="w-12 h-12 rounded-xl object-cover border border-neutral-200 dark:border-neutral-700 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                          <Tag className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-neutral-900 dark:text-white truncate">
                          {cat.name}
                        </h3>
                        <span className="font-mono text-[10px] text-neutral-400 block">
                          /{cat.slug}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                        cat.isActive
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-400'
                          : 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-400'
                      }`}
                    >
                      {cat.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>

                  <p className="text-xs text-neutral-500 leading-relaxed min-h-[36px] line-clamp-2">
                    {cat.description || 'No description provided for this classification.'}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-600 dark:text-neutral-400">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Package className="w-3.5 h-3.5 text-sky-500" />
                      {cat.productCount || 0} Product{(cat.productCount || 0) === 1 ? '' : 's'}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <Store className="w-3.5 h-3.5 text-amber-500" />
                      {cat.businessCount || 0} Store{(cat.businessCount || 0) === 1 ? '' : 's'}
                    </span>
                    {cat.createdAt && (
                      <span className="text-[10px] text-neutral-400 ml-auto">
                        Created {new Date(cat.createdAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                </div>

                {/* Controls */}
                <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2">
                  {isSuperAdmin ? (
                    <button
                      type="button"
                      onClick={() => openCategoryProductsDrawer(cat._id, 1)}
                      className="text-xs font-semibold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" /> Associated Products
                    </button>
                  ) : (
                    <span className="text-[11px] text-neutral-400">{cat.icon || 'Tag'}</span>
                  )}

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openToggleConfirm(cat)}
                      className={`p-1.5 rounded-lg transition-colors ${
                        cat.isActive
                          ? 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                          : 'text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                      }`}
                      title={cat.isActive ? 'Deactivate category' : 'Activate category'}
                    >
                      <Power className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(cat)}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-sky-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      title="Edit category details"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => openDeleteModal(cat)}
                      className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      title="Delete or reassign category"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {isSuperAdmin && pagination && pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-neutral-500">
                Page <strong className="text-neutral-900 dark:text-white">{pagination.page}</strong> of{' '}
                <strong className="text-neutral-900 dark:text-white">{pagination.totalPages}</strong> (
                {pagination.total} categories)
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

      {/* Add / Edit Category Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                {modalMode === 'create' ? 'Add Marketplace Category' : 'Edit Category'}
              </h3>
              <button type="button" onClick={closeModal} className="text-neutral-400 hover:text-neutral-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Category Name *
                </label>
                <input
                  type="text"
                  required
                  value={formName}
                  onChange={e => setFormName(e.target.value)}
                  placeholder="e.g. Organic Produce"
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1">
                  Category Description
                </label>
                <textarea
                  rows={2}
                  value={formDescription}
                  onChange={e => setFormDescription(e.target.value)}
                  placeholder="Brief description of stores & items..."
                  className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
                />
              </div>

              {/* Secure Image Upload + URL */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                  Category Image (PNG, JPG, WEBP max 5MB)
                </label>
                <div className="flex items-center gap-3">
                  {formImage ? (
                    <div className="relative">
                      <img
                        src={formImage}
                        alt="Category preview"
                        className="w-16 h-16 rounded-xl object-cover border border-neutral-200 dark:border-neutral-700"
                      />
                      <button
                        type="button"
                        onClick={() => setFormImage('')}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center"
                        title="Remove image"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ) : null}

                  <label className="flex-1 px-3 py-2.5 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-600 dark:text-neutral-300 flex items-center justify-center gap-2 cursor-pointer hover:border-sky-500">
                    <UploadCloud className="w-4 h-4 text-sky-500" />
                    <span>{imageUploading ? 'Uploading...' : 'Upload Image File'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleCategoryImageUpload}
                      disabled={imageUploading}
                      className="hidden"
                    />
                  </label>
                </div>
                <input
                  type="url"
                  value={formImage}
                  onChange={e => setFormImage(e.target.value)}
                  placeholder="Or paste HTTPS image URL..."
                  className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-neutral-700 dark:text-neutral-300 mb-1.5">
                  Fallback Display Icon
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {ICON_OPTIONS.map(opt => {
                    const IconComponent = opt.icon;
                    const isSelected = formIcon === opt.name;
                    return (
                      <button
                        key={opt.name}
                        type="button"
                        onClick={() => setFormIcon(opt.name)}
                        className={`p-2 rounded-xl border flex flex-col items-center justify-center gap-1 text-[10px] ${
                          isSelected
                            ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-500 text-sky-600 font-bold'
                            : 'bg-neutral-50 dark:bg-neutral-800 border-neutral-200 dark:border-neutral-700 text-neutral-500'
                        }`}
                      >
                        <IconComponent className="w-4 h-4" />
                        {opt.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 pt-1 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={e => setFormActive(e.target.checked)}
                  className="rounded border-neutral-300 text-sky-600 focus:ring-sky-500"
                />
                Category Active (Visible to customers & selectable for new products)
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formSaving || imageUploading}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Check className="w-3.5 h-3.5" />
                  {formSaving ? 'Saving...' : modalMode === 'create' ? 'Create Category' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Associated Products Modal */}
      {(detailLoading || detailCat) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-neutral-100 dark:border-neutral-800">
              <div>
                <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                  {detailCat ? `Products in "${detailCat.category.name}"` : 'Loading Associated Products...'}
                </h3>
                {detailCat && (
                  <p className="text-xs text-neutral-500">
                    {detailCat.category.productCount} active/inactive product(s) ·{' '}
                    {detailCat.category.businessCount} store(s)
                  </p>
                )}
              </div>
              <button type="button" onClick={() => setDetailCat(null)}>
                <X className="w-5 h-5 text-neutral-400" />
              </button>
            </div>

            {detailLoading || !detailCat ? (
              <div className="py-12 text-center">
                <div className="w-7 h-7 border-4 border-sky-500 border-t-transparent rounded-full animate-spin mx-auto" />
              </div>
            ) : detailCat.products.items.length === 0 ? (
              <p className="py-10 text-center text-xs text-neutral-500">
                No products are currently assigned to this category.
              </p>
            ) : (
              <div className="space-y-2">
                {detailCat.products.items.map(p => (
                  <div
                    key={p._id}
                    className="p-3 rounded-xl border border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <span className="font-bold text-neutral-900 dark:text-white block">{p.name}</span>
                      <span className="text-[11px] text-neutral-500">
                        {p.businessName} · Stock: {p.stock} {p.sku ? `· SKU: ${p.sku}` : ''}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold block">{formatCurrency(p.discountPrice ?? p.price)}</span>
                      <span className="text-[10px] uppercase font-bold text-neutral-400">
                        {p.lifecycleStatus}
                      </span>
                    </div>
                  </div>
                ))}

                {detailCat.products.pagination.totalPages > 1 && (
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={detailCat.products.pagination.page <= 1}
                      onClick={() =>
                        openCategoryProductsDrawer(
                          detailCat.category._id,
                          detailCat.products.pagination.page - 1
                        )
                      }
                      className="px-3 py-1 rounded-lg border text-xs disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={
                        detailCat.products.pagination.page >=
                        detailCat.products.pagination.totalPages
                      }
                      onClick={() =>
                        openCategoryProductsDrawer(
                          detailCat.category._id,
                          detailCat.products.pagination.page + 1
                        )
                      }
                      className="px-3 py-1 rounded-lg border text-xs disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Toggle Activation Confirmation Modal */}
      {toggleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              {toggleTarget.isActive ? 'Deactivate Category' : 'Activate Category'}
            </h3>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
              {toggleTarget.isActive
                ? `Deactivating "${toggleTarget.name}" hides all of its products from customer discovery & prevents purchases or new product assignments while preserving existing relationships.`
                : `Activating "${toggleTarget.name}" makes eligible products in this category discoverable again and allows merchants to assign new items to it.`}
            </p>
            {isSuperAdmin && (
              <input
                type="text"
                value={toggleReason}
                onChange={e => setToggleReason(e.target.value)}
                placeholder="Optional audit note..."
                className="w-full p-2.5 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
              />
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                disabled={toggleBusy}
                onClick={() => setToggleTarget(null)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={toggleBusy}
                onClick={handleConfirmToggle}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white ${
                  toggleTarget.isActive ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {toggleBusy
                  ? 'Updating...'
                  : toggleTarget.isActive
                    ? 'Confirm Deactivate'
                    : 'Confirm Activate'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete / Safe Reassignment Modal */}
      {categoryToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 space-y-4 shadow-xl">
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              Delete Category "{categoryToDelete.name}"
            </h3>

            {(categoryToDelete.totalReferencedProducts || categoryToDelete.productCount || 0) > 0 ||
            (categoryToDelete.businessCount || 0) > 0 ? (
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300">
                  <strong>Protected Relationship:</strong>{' '}
                  {categoryToDelete.totalReferencedProducts ?? categoryToDelete.productCount ?? 0} product(s) and{' '}
                  {categoryToDelete.businessCount ?? 0} store(s) reference this category.
                </div>

                {isSuperAdmin && (
                  <div>
                    <label className="block font-semibold mb-1">
                      Safe Reassignment Target (Required to delete)
                    </label>
                    <select
                      value={reassignTargetId}
                      onChange={e => setReassignTargetId(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800"
                    >
                      <option value="">-- Choose active replacement category --</option>
                      {activeReplacementOptions.map(opt => (
                        <option key={opt._id} value={opt._id}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                No products or stores reference this category. Deleting permanently removes it from the taxonomy.
              </p>
            )}

            {deleteError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs">
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setCategoryToDelete(null)}
                disabled={isDeleting}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : reassignTargetId ? 'Reassign & Delete' : 'Delete Category'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
