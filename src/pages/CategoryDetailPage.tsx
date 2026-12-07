import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import { Category } from '../types/index.js';
import { ProductCatalogExplorer } from '../components/storefront/ProductCatalogExplorer.js';
import { getCategoryColorScheme, renderCategoryIcon } from '../utils/categoryVisuals.js';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  Home,
  Layers,
  Package,
  RefreshCw,
  Store,
} from 'lucide-react';

export const CategoryDetailPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [category, setCategory] = useState<Category | null>(null);
  const [allCategories, setAllCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCategoryData = useCallback(async () => {
    if (!slug) {
      setError('Invalid category route.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [catRes, listRes] = await Promise.all([
        api.getCategoryBySlug(slug),
        api.getCategories(),
      ]);

      if (listRes.success && Array.isArray(listRes.data)) {
        setAllCategories(listRes.data);
      }

      if (catRes.success && catRes.data) {
        setCategory(catRes.data as Category);
      } else {
        setCategory(null);
        setError(catRes.message || 'Category not found or currently inactive.');
      }
    } catch (err: any) {
      setCategory(null);
      setError(err.message || 'Unable to load category details.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    loadCategoryData();
  }, [loadCategoryData]);

  // Preserve relevant search, filter & sort query params when switching or clearing categories
  const buildPreservedSearch = () => {
    const next = new URLSearchParams();
    ['q', 'minPrice', 'maxPrice', 'inStock', 'onSale', 'minRating', 'sort'].forEach(key => {
      const val = searchParams.get(key);
      if (val) next.set(key, val);
    });
    const qs = next.toString();
    return qs ? `?${qs}` : '';
  };

  const handleClearCategory = () => {
    navigate(`/products${buildPreservedSearch()}`);
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-pulse">
        <div className="h-4 w-56 bg-neutral-200 dark:bg-neutral-800 rounded" />
        <div className="h-36 rounded-3xl bg-neutral-200 dark:bg-neutral-800" />
        <div className="flex gap-2">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className="h-9 w-28 rounded-xl bg-neutral-200 dark:bg-neutral-800" />
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div key={i} className="h-72 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !category) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-5">
        <div className="w-14 h-14 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Category Unavailable
          </h1>
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400">
            {error || 'This category could not be found or is currently inactive.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link
            to="/categories"
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Categories
          </Link>
          <button
            type="button"
            onClick={loadCategoryData}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
          >
            Browse All Products
          </Link>
        </div>
      </div>
    );
  }

  const colors = getCategoryColorScheme(category.name);
  const preservedQs = buildPreservedSearch();

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
        <Link
          to="/"
          className="inline-flex items-center gap-1 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
        >
          <Home className="w-3.5 h-3.5" />
          <span>Home</span>
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-neutral-400" />
        <Link
          to="/categories"
          className="hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
        >
          Categories
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-neutral-400" />
        <span className="font-semibold text-neutral-900 dark:text-white">
          {category.name}
        </span>
      </nav>

      {/* Active Category Header Banner */}
      <section className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/90 dark:border-neutral-800 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6 shadow-xs">
        <div className="flex items-start gap-4 sm:gap-5">
          {category.image ? (
            <img
              src={category.image}
              alt={category.name}
              className="w-16 h-16 rounded-2xl object-cover border border-neutral-200 dark:border-neutral-700 shrink-0"
            />
          ) : (
            <div className={`p-4 rounded-2xl ${colors.bg} ${colors.text} shrink-0`}>
              {renderCategoryIcon(category.icon, category.name, 'w-8 h-8')}
            </div>
          )}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${colors.badge}`}>
                <Layers className="w-3 h-3" />
                Active Category
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                <Package className="w-3 h-3 text-amber-500" />
                {category.productCount ?? 0} {(category.productCount ?? 0) === 1 ? 'Product' : 'Products'}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                <Store className="w-3 h-3 text-amber-500" />
                {category.businessCount ?? 0} {(category.businessCount ?? 0) === 1 ? 'Store' : 'Stores'}
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">
              {category.name}
            </h1>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 max-w-2xl leading-relaxed">
              {category.description || `Explore verified products and local stores curated under ${category.name}.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            to={`/businesses?category=${encodeURIComponent(category.name)}`}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-100 hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
          >
            <Store className="w-3.5 h-3.5 text-amber-500" />
            Stores in {category.name}
          </Link>
          <Link
            to="/categories"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold hover:bg-amber-500 hover:text-neutral-950 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Categories
          </Link>
        </div>
      </section>

      {/* Responsive Category Navigation Strip with Active State Highlighting */}
      {allCategories.length > 0 && (
        <div
          aria-label="Browse other categories"
          className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-none"
        >
          <Link
            to={`/products${preservedQs}`}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:border-neutral-300 dark:hover:border-neutral-700 transition-colors shrink-0"
          >
            All Products
          </Link>
          {allCategories.map(cat => {
            const isCurrent =
              cat.slug?.toLowerCase() === category.slug?.toLowerCase() || cat._id === category._id;
            return (
              <Link
                key={cat._id}
                to={`/categories/${cat.slug}${preservedQs}`}
                aria-current={isCurrent ? 'page' : undefined}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-all shrink-0 ${
                  isCurrent
                    ? 'bg-amber-500 text-neutral-950 font-bold shadow-xs'
                    : 'bg-white dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-neutral-800 hover:border-amber-500/60'
                }`}
              >
                {renderCategoryIcon(cat.icon, cat.name, 'w-3.5 h-3.5')}
                <span>{cat.name}</span>
                {typeof cat.productCount === 'number' && (
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                      isCurrent
                        ? 'bg-black/15 text-neutral-950'
                        : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                    }`}
                  >
                    {cat.productCount}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}

      {/* Integrated Product Search, Filters, Sorting & Pagination Scoped to Category */}
      <ProductCatalogExplorer
        lockedCategory={{
          _id: category._id,
          name: category.name,
          slug: category.slug,
        }}
        searchPlaceholder={`Search within ${category.name} (product name, SKU, keyword, or store)...`}
        onClearLockedCategory={handleClearCategory}
      />
    </div>
  );
};
