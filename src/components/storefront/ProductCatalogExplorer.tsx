import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, Link, useNavigate } from 'react-router-dom';
import { api } from '../../services/api.js';
import {
  Product,
  ProductSearchFacets,
  ProductSearchSuggestions,
} from '../../types/index.js';
import { ProductCard } from './ProductCard.js';
import { formatCurrency } from '../../utils/currency.js';
import {
  Search,
  SlidersHorizontal,
  X,
  RotateCcw,
  AlertTriangle,
  RefreshCw,
  Tag,
  Star,
  Store,
  ChevronLeft,
  ChevronRight,
  PackageSearch,
} from 'lucide-react';

const PAGE_LIMIT = 12;

export interface ProductCatalogExplorerProps {
  lockedCategory?: {
    _id: string;
    name: string;
    slug: string;
  };
  searchPlaceholder?: string;
  onClearLockedCategory?: () => void;
}

export const ProductCatalogExplorer: React.FC<ProductCatalogExplorerProps> = ({
  lockedCategory,
  searchPlaceholder = 'Search products by name, keyword, SKU, or store name...',
  onClearLockedCategory,
}) => {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const urlQuery = searchParams.get('q') || '';
  const selectedCategory = lockedCategory ? lockedCategory.name : searchParams.get('category') || '';
  const selectedBusiness = searchParams.get('business') || '';
  const urlMinPrice = searchParams.get('minPrice') || '';
  const urlMaxPrice = searchParams.get('maxPrice') || '';
  const inStockParam = searchParams.get('inStock') === 'all' ? 'all' : 'true';
  const onSaleOnly = searchParams.get('onSale') === 'true';
  const minRating = searchParams.get('minRating') || '';
  const rawSort = searchParams.get('sort') || '';
  const activeSort = rawSort || (urlQuery.trim() ? 'relevance' : 'recent');
  const currentPage = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);

  const [searchInput, setSearchInput] = useState(urlQuery);
  const [minPriceInput, setMinPriceInput] = useState(urlMinPrice);
  const [maxPriceInput, setMaxPriceInput] = useState(urlMaxPrice);
  const [priceValidationError, setPriceValidationError] = useState<string | null>(null);

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<ProductSearchSuggestions | null>(null);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const searchWrapperRef = useRef<HTMLDivElement>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [facets, setFacets] = useState<ProductSearchFacets>({
    categories: [],
    businesses: [],
    hasRatings: false,
    hasOffers: false,
    priceRange: { min: 0, max: 0 },
  });
  const [totalResults, setTotalResults] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSearchInput(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    setMinPriceInput(urlMinPrice);
    setMaxPriceInput(urlMaxPrice);
    setPriceValidationError(null);
  }, [urlMinPrice, urlMaxPrice]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchWrapperRef.current && !searchWrapperRef.current.contains(e.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Debounced search query sync -> pushes URL change after typing pauses
  useEffect(() => {
    const trimmedInput = searchInput.trim();
    if (trimmedInput === urlQuery.trim()) return;

    const timer = window.setTimeout(() => {
      const next = new URLSearchParams(searchParams);
      if (trimmedInput) {
        next.set('q', trimmedInput);
      } else {
        next.delete('q');
        if (next.get('sort') === 'relevance') {
          next.delete('sort');
        }
      }
      next.delete('page');
      setSearchParams(next);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [searchInput, urlQuery, searchParams, setSearchParams]);

  // Autocomplete suggestions fetch (global search mode)
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (lockedCategory || trimmed.length < 2 || !suggestionsOpen) {
      setSuggestions(null);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const res = await api.getProductSuggestions(trimmed, controller.signal);
      if (!controller.signal.aborted && res.success && res.data) {
        setSuggestions(res.data as ProductSearchSuggestions);
      }
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput, suggestionsOpen, lockedCategory]);

  const updateParams = useCallback(
    (updates: Record<string, string | null>, resetPage = true) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(updates).forEach(([key, val]) => {
        if (val === null || val === '') {
          next.delete(key);
        } else {
          next.set(key, val);
        }
      });
      if (resetPage) {
        next.delete('page');
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const fetchProducts = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);

      const queryArgs = {
        q: urlQuery.trim() || undefined,
        business: selectedBusiness || undefined,
        minPrice: urlMinPrice || undefined,
        maxPrice: urlMaxPrice || undefined,
        minRating: minRating || undefined,
        inStock: inStockParam,
        onSale: onSaleOnly ? true : undefined,
        sort: activeSort,
        page: currentPage,
        limit: PAGE_LIMIT,
        includeFacets: true,
      };

      const res = lockedCategory
        ? await api.getCategoryProducts(lockedCategory.slug, queryArgs, signal)
        : await api.getMarketplaceProducts(
            {
              ...queryArgs,
              category: selectedCategory || undefined,
            },
            signal
          );

      if (res.aborted || signal?.aborted) return;

      if (res.success && Array.isArray(res.data)) {
        setProducts(res.data);
        setTotalResults(Number(res.total ?? res.data.length));
        setTotalPages(Number(res.totalPages ?? Math.ceil((res.total ?? 0) / PAGE_LIMIT)));
        if (res.facets) {
          setFacets(res.facets);
        }
      } else {
        setProducts([]);
        setTotalResults(0);
        setTotalPages(0);
        setError(res.message || 'Unable to load marketplace products. Please try again.');
      }
      setLoading(false);
    },
    [
      lockedCategory,
      urlQuery,
      selectedCategory,
      selectedBusiness,
      urlMinPrice,
      urlMaxPrice,
      minRating,
      inStockParam,
      onSaleOnly,
      activeSort,
      currentPage,
    ]
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchProducts(controller.signal);
    return () => controller.abort();
  }, [fetchProducts]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSuggestionsOpen(false);
    const trimmed = searchInput.trim();
    updateParams({
      q: trimmed || null,
      ...(trimmed ? {} : rawSort === 'relevance' ? { sort: null } : {}),
    });
  };

  const handleApplyPriceRange = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPriceValidationError(null);

    const minStr = minPriceInput.trim();
    const maxStr = maxPriceInput.trim();
    const minVal = minStr !== '' ? Number(minStr) : null;
    const maxVal = maxStr !== '' ? Number(maxStr) : null;

    if (minVal !== null && (!Number.isFinite(minVal) || minVal < 0)) {
      setPriceValidationError('Minimum price must be a non-negative number.');
      return;
    }
    if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal < 0)) {
      setPriceValidationError('Maximum price must be a non-negative number.');
      return;
    }
    if (minVal !== null && maxVal !== null && minVal > maxVal) {
      setPriceValidationError('Minimum price cannot exceed maximum price.');
      return;
    }

    updateParams({
      minPrice: minVal !== null ? String(minVal) : null,
      maxPrice: maxVal !== null ? String(maxVal) : null,
    });
    setMobileFiltersOpen(false);
  };

  const handleResetAll = () => {
    setSearchInput('');
    setMinPriceInput('');
    setMaxPriceInput('');
    setPriceValidationError(null);
    setSuggestionsOpen(false);
    setMobileFiltersOpen(false);
    setSearchParams(new URLSearchParams());
  };

  const handlePageChange = (newPage: number) => {
    if (newPage < 1 || (totalPages > 0 && newPage > totalPages) || newPage === currentPage) return;
    updateParams({ page: newPage > 1 ? String(newPage) : null }, false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeBusinessName =
    facets.businesses.find(b => b._id === selectedBusiness)?.name || selectedBusiness;

  const activeFilterCount =
    (urlQuery.trim() ? 1 : 0) +
    (!lockedCategory && selectedCategory ? 1 : 0) +
    (selectedBusiness ? 1 : 0) +
    (urlMinPrice || urlMaxPrice ? 1 : 0) +
    (inStockParam === 'all' ? 1 : 0) +
    (onSaleOnly ? 1 : 0) +
    (minRating ? 1 : 0);

  const startIndex = totalResults === 0 ? 0 : (currentPage - 1) * PAGE_LIMIT + 1;
  const endIndex = Math.min(totalResults, currentPage * PAGE_LIMIT);

  const renderFilterSections = (isMobile = false) => (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-amber-500" />
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-neutral-950 text-[10px] font-bold">
              {activeFilterCount}
            </span>
          )}
        </h2>
        {activeFilterCount > 0 && (
          <button
            type="button"
            onClick={handleResetAll}
            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Clear all
          </button>
        )}
      </div>

      {/* Category Scope (either selectable or locked indicator with clear option) */}
      {lockedCategory ? (
        <div className="space-y-2 pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Category
          </h3>
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300 truncate">
              {lockedCategory.name}
            </span>
            {onClearLockedCategory && (
              <button
                type="button"
                onClick={onClearLockedCategory}
                className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 hover:underline shrink-0 cursor-pointer"
              >
                All Products
              </button>
            )}
          </div>
        </div>
      ) : (
        (facets.categories.length > 0 || selectedCategory) && (
          <div className="space-y-2.5 pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
            <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              Category
            </h3>
            <div className="space-y-1 max-h-52 overflow-y-auto pr-1">
              <button
                type="button"
                onClick={() => {
                  updateParams({ category: null });
                  if (isMobile) setMobileFiltersOpen(false);
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  !selectedCategory
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                    : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                }`}
              >
                All Categories
              </button>
              {facets.categories.map(cat => {
                const isSelected = selectedCategory.toLowerCase() === cat.toLowerCase();
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      updateParams({ category: isSelected ? null : cat });
                      if (isMobile) setMobileFiltersOpen(false);
                    }}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors truncate cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                        : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>
        )
      )}

      {/* Price Range Filter (INR) */}
      <form
        onSubmit={handleApplyPriceRange}
        className="space-y-3 pt-4 border-t border-neutral-200/80 dark:border-neutral-800"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Price Range (INR)
          </h3>
          {facets.priceRange.max > 0 && (
            <span className="text-[11px] text-neutral-400">
              {formatCurrency(facets.priceRange.min, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
              {' – '}
              {formatCurrency(facets.priceRange.max, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor={isMobile ? 'm-min-price' : 'd-min-price'} className="sr-only">
              Minimum Price
            </label>
            <input
              id={isMobile ? 'm-min-price' : 'd-min-price'}
              type="number"
              min="0"
              step="1"
              value={minPriceInput}
              onChange={e => setMinPriceInput(e.target.value)}
              placeholder="Min ₹"
              className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>
          <div>
            <label htmlFor={isMobile ? 'm-max-price' : 'd-max-price'} className="sr-only">
              Maximum Price
            </label>
            <input
              id={isMobile ? 'm-max-price' : 'd-max-price'}
              type="number"
              min="0"
              step="1"
              value={maxPriceInput}
              onChange={e => setMaxPriceInput(e.target.value)}
              placeholder="Max ₹"
              className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
            />
          </div>
        </div>

        {priceValidationError && (
          <p className="text-[11px] text-red-600 dark:text-red-400">{priceValidationError}</p>
        )}

        <div className="flex flex-wrap gap-1.5">
          {[
            { label: 'Under ₹250', min: '', max: '250' },
            { label: '₹250 – ₹1,000', min: '250', max: '1000' },
            { label: '₹1,000+', min: '1000', max: '' },
          ].map(preset => {
            const active = urlMinPrice === preset.min && urlMaxPrice === preset.max;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  updateParams({
                    minPrice: active ? null : preset.min || null,
                    maxPrice: active ? null : preset.max || null,
                  });
                  if (isMobile) setMobileFiltersOpen(false);
                }}
                className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-neutral-900 text-white border-neutral-900 dark:bg-white dark:text-neutral-950 dark:border-white'
                    : 'border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-400 hover:border-amber-500'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <button
          type="submit"
          className="w-full py-2 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold hover:bg-amber-500 hover:text-neutral-950 dark:hover:bg-amber-400 transition-colors cursor-pointer"
        >
          Apply Price Filter
        </button>
      </form>

      {/* Store / Business Filter */}
      {(facets.businesses.length > 0 || selectedBusiness) && (
        <div className="space-y-2.5 pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
            <Store className="w-3.5 h-3.5 text-amber-500" />
            Storefront
          </h3>
          <select
            value={selectedBusiness}
            onChange={e => {
              updateParams({ business: e.target.value || null });
              if (isMobile) setMobileFiltersOpen(false);
            }}
            aria-label="Filter by storefront"
            className="w-full px-2.5 py-2 rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500 cursor-pointer"
          >
            <option value="">All Verified Stores</option>
            {facets.businesses.map(biz => (
              <option key={biz._id} value={biz._id}>
                {biz.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Availability & Deals */}
      <div className="space-y-2.5 pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
        <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
          Availability &amp; Deals
        </h3>

        <label className="flex items-center gap-2.5 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={inStockParam === 'true'}
            onChange={e => {
              updateParams({ inStock: e.target.checked ? null : 'all' });
            }}
            className="rounded border-neutral-300 text-amber-500 focus:ring-amber-500"
          />
          <span>In Stock Only</span>
        </label>

        {(facets.hasOffers || onSaleOnly) && (
          <label className="flex items-center gap-2.5 text-xs text-neutral-700 dark:text-neutral-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onSaleOnly}
              onChange={e => {
                updateParams({ onSale: e.target.checked ? 'true' : null });
              }}
              className="rounded border-neutral-300 text-amber-500 focus:ring-amber-500"
            />
            <span className="flex items-center gap-1">
              <Tag className="w-3 h-3 text-amber-500" />
              On Sale &amp; Active Offers
            </span>
          </label>
        )}
      </div>

      {/* Seller Rating Filter */}
      {(facets.hasRatings || minRating) && (
        <div className="space-y-2 pt-4 border-t border-neutral-200/80 dark:border-neutral-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            Seller Rating
          </h3>
          <div className="space-y-1">
            {[
              { label: 'Any Seller Rating', val: '' },
              { label: '4.5 ★ & above', val: '4.5' },
              { label: '4.0 ★ & above', val: '4.0' },
              { label: '3.5 ★ & above', val: '3.5' },
            ].map(opt => {
              const checked = minRating === opt.val;
              return (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => {
                    updateParams({ minRating: opt.val || null });
                    if (isMobile) setMobileFiltersOpen(false);
                  }}
                  className={`w-full flex items-center gap-1.5 text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                    checked
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold'
                      : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  {opt.val && <Star className="w-3 h-3 text-amber-500 fill-amber-500 shrink-0" />}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  const hasSuggestionItems = Boolean(
    suggestions &&
      (suggestions.products.length > 0 ||
        suggestions.categories.length > 0 ||
        suggestions.businesses.length > 0)
  );

  return (
    <div className="space-y-6">
      {/* Debounced Search Bar + Reliable Suggestions Dropdown */}
      <div ref={searchWrapperRef} className="relative max-w-3xl">
        <form onSubmit={handleSearchSubmit} className="relative flex items-center">
          <Search className="w-4 h-4 absolute left-3.5 text-neutral-400 pointer-events-none" />
          <input
            type="text"
            value={searchInput}
            onFocus={() => setSuggestionsOpen(true)}
            onChange={e => {
              setSearchInput(e.target.value);
              setSuggestionsOpen(true);
            }}
            onKeyDown={e => {
              if (e.key === 'Escape') setSuggestionsOpen(false);
            }}
            placeholder={searchPlaceholder}
            aria-label="Search marketplace products"
            className="w-full pl-10 pr-28 py-3 text-sm rounded-2xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-900 dark:text-white placeholder:text-neutral-400 focus:outline-hidden focus:ring-2 focus:ring-amber-500 shadow-xs"
          />
          <div className="absolute right-2 flex items-center gap-1">
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSuggestionsOpen(false);
                  updateParams({
                    q: null,
                    ...(rawSort === 'relevance' ? { sort: null } : {}),
                  });
                }}
                aria-label="Clear search query"
                className="p-1.5 rounded-full text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="submit"
              className="px-4 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-xs shadow-xs transition-colors cursor-pointer"
            >
              Search
            </button>
          </div>
        </form>

        {/* Search Suggestions Dropdown */}
        {!lockedCategory && suggestionsOpen && hasSuggestionItems && (
          <div className="absolute z-30 left-0 right-0 mt-1.5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xl overflow-hidden divide-y divide-neutral-100 dark:divide-neutral-800">
            {suggestions!.products.length > 0 && (
              <div className="p-2">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Matching Products
                </div>
                {suggestions!.products.map(item => (
                  <button
                    key={item._id}
                    type="button"
                    onClick={() => {
                      setSuggestionsOpen(false);
                      navigate(`/products/${item._id}`);
                    }}
                    className="w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-xl text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-neutral-900 dark:text-white truncate">
                        {item.name}
                      </div>
                      <div className="text-[11px] text-neutral-500 truncate">
                        {item.category}
                        {item.businessName ? ` · ${item.businessName}` : ''}
                      </div>
                    </div>
                    <span className="text-xs font-bold text-amber-600 dark:text-amber-400 shrink-0 tabular-nums">
                      {formatCurrency(item.price)}
                    </span>
                  </button>
                ))}
              </div>
            )}

            {suggestions!.categories.length > 0 && (
              <div className="p-2">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Categories
                </div>
                <div className="flex flex-wrap gap-1.5 px-2 py-1">
                  {suggestions!.categories.map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setSuggestionsOpen(false);
                        updateParams({ category: cat });
                      }}
                      className="px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-amber-500/20 text-xs font-medium text-neutral-700 dark:text-neutral-200 cursor-pointer"
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {suggestions!.businesses.length > 0 && (
              <div className="p-2">
                <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">
                  Verified Stores
                </div>
                {suggestions!.businesses.map(biz => (
                  <button
                    key={biz._id}
                    type="button"
                    onClick={() => {
                      setSuggestionsOpen(false);
                      updateParams({ business: biz._id, q: null });
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-left text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    <span className="font-semibold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                      <Store className="w-3.5 h-3.5 text-amber-500" />
                      {biz.name}
                    </span>
                    {biz.city && <span className="text-[11px] text-neutral-400">{biz.city}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Content Layout: Desktop Sidebar + Product Results */}
      <div className="flex flex-col lg:flex-row gap-8 items-start">
        {/* Desktop Filter Sidebar */}
        <aside className="hidden lg:block w-72 shrink-0 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-5 sticky top-24">
          {renderFilterSections(false)}
        </aside>

        {/* Results Column */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(true)}
                className="lg:hidden inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-100 shadow-xs cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-500" />
                <span>Filters</span>
                {activeFilterCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-neutral-950 text-[10px]">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              <p className="text-xs sm:text-sm font-medium text-neutral-600 dark:text-neutral-400">
                {loading ? (
                  <span>Loading products...</span>
                ) : totalResults === 0 ? (
                  <span>0 products found</span>
                ) : (
                  <span>
                    Showing <strong className="text-neutral-900 dark:text-white">{startIndex}–{endIndex}</strong> of{' '}
                    <strong className="text-neutral-900 dark:text-white">{totalResults}</strong> products
                    {urlQuery.trim() ? ` for “${urlQuery.trim()}”` : ''}
                  </span>
                )}
              </p>
            </div>

            {/* Sort Dropdown */}
            <div className="flex items-center gap-2">
              <label htmlFor="product-sort-select" className="text-xs text-neutral-500 hidden sm:inline">
                Sort by
              </label>
              <select
                id="product-sort-select"
                value={activeSort}
                onChange={e => updateParams({ sort: e.target.value })}
                aria-label="Sort products"
                className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-800 dark:text-neutral-200 focus:outline-hidden focus:ring-2 focus:ring-amber-500 cursor-pointer"
              >
                {urlQuery.trim() && <option value="relevance">Relevance</option>}
                <option value="recent">Newest First</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
                {(facets.hasRatings || activeSort === 'rating') && (
                  <option value="rating">Seller Rating: High to Low</option>
                )}
                <option value="popular">Most Popular</option>
              </select>
            </div>
          </div>

          {/* Active Filter Chips */}
          {(activeFilterCount > 0 || lockedCategory) && (
            <div className="flex flex-wrap items-center gap-2">
              {lockedCategory && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                  <span>Category: {lockedCategory.name}</span>
                  {onClearLockedCategory && (
                    <button
                      type="button"
                      onClick={onClearLockedCategory}
                      aria-label="Clear category and browse all products"
                      className="hover:text-red-500 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              )}

              {urlQuery.trim() && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  <span>Search: &ldquo;{urlQuery.trim()}&rdquo;</span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      updateParams({ q: null, ...(rawSort === 'relevance' ? { sort: null } : {}) });
                    }}
                    aria-label="Remove search filter"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {!lockedCategory && selectedCategory && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                  <span>{selectedCategory}</span>
                  <button
                    type="button"
                    onClick={() => updateParams({ category: null })}
                    aria-label="Remove category filter"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {selectedBusiness && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  <Store className="w-3 h-3 text-amber-500" />
                  <span>{activeBusinessName}</span>
                  <button
                    type="button"
                    onClick={() => updateParams({ business: null })}
                    aria-label="Remove storefront filter"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {(urlMinPrice || urlMaxPrice) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  <span>
                    Price: {urlMinPrice ? `₹${urlMinPrice}` : '₹0'} –{' '}
                    {urlMaxPrice ? `₹${urlMaxPrice}` : 'Any'}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateParams({ minPrice: null, maxPrice: null })}
                    aria-label="Remove price filter"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {inStockParam === 'all' && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  <span>Including Out of Stock</span>
                  <button
                    type="button"
                    onClick={() => updateParams({ inStock: null })}
                    aria-label="Restrict to in stock products"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {onSaleOnly && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 text-xs font-semibold">
                  <Tag className="w-3 h-3" />
                  <span>On Sale &amp; Offers</span>
                  <button
                    type="button"
                    onClick={() => updateParams({ onSale: null })}
                    aria-label="Remove offer filter"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {minRating && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200">
                  <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                  <span>Seller {minRating}+</span>
                  <button
                    type="button"
                    onClick={() => updateParams({ minRating: null })}
                    aria-label="Remove rating filter"
                    className="hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="text-xs font-bold text-amber-600 dark:text-amber-400 hover:underline px-1.5 cursor-pointer"
                >
                  Clear All Filters
                </button>
              )}
            </div>
          )}

          {/* Product Grid / Skeleton / Error / Empty States */}
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
              {Array.from({ length: 6 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden animate-pulse"
                >
                  <div className="aspect-4/3 bg-neutral-200 dark:bg-neutral-800" />
                  <div className="p-4 space-y-2.5">
                    <div className="h-3 w-1/3 bg-neutral-200 dark:bg-neutral-800 rounded" />
                    <div className="h-4 w-3/4 bg-neutral-200 dark:bg-neutral-800 rounded" />
                    <div className="h-3 w-1/2 bg-neutral-200 dark:bg-neutral-800 rounded" />
                    <div className="h-7 w-full bg-neutral-200 dark:bg-neutral-800 rounded mt-3" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="py-16 px-6 text-center rounded-3xl border border-red-200 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 space-y-4">
              <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  Unable to Load Products
                </h2>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 max-w-md mx-auto">
                  {error}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => fetchProducts()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-bold hover:bg-amber-500 hover:text-neutral-950 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="px-4 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
              </div>
            </div>
          ) : products.length === 0 ? (
            <div className="py-16 px-6 text-center rounded-3xl border border-dashed border-neutral-300 dark:border-neutral-800 bg-white/50 dark:bg-neutral-900/40 space-y-4">
              <div className="w-14 h-14 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                <PackageSearch className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-neutral-900 dark:text-white">
                  {lockedCategory && activeFilterCount === 0
                    ? `No available products in ${lockedCategory.name} yet`
                    : 'No matching products found'}
                </h2>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
                  {lockedCategory && activeFilterCount === 0
                    ? 'Verified neighbourhood merchants in this category have not listed in-stock products yet.'
                    : 'Try adjusting your search keywords, widening your price range, or clearing active filters.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetAll}
                    className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 text-xs font-bold shadow-xs transition-colors cursor-pointer"
                  >
                    Clear All Filters
                  </button>
                )}
                {lockedCategory ? (
                  <Link
                    to="/categories"
                    className="px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:border-neutral-400 transition-colors"
                  >
                    Browse All Categories
                  </Link>
                ) : (
                  <Link
                    to="/businesses"
                    className="px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:border-neutral-400 transition-colors"
                  >
                    Browse Stores
                  </Link>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5">
                {products.map(product => (
                  <ProductCard key={product._id} product={product} />
                ))}
              </div>

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <nav
                  aria-label="Product catalog pagination"
                  className="pt-4 flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200/80 dark:border-neutral-800"
                >
                  <span className="text-xs text-neutral-500">
                    Page <strong>{currentPage}</strong> of <strong>{totalPages}</strong>
                  </span>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => handlePageChange(currentPage - 1)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-amber-500 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>

                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter(p => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 1)
                      .map((p, idx, arr) => {
                        const prevPage = idx > 0 ? arr[idx - 1] : 0;
                        return (
                          <React.Fragment key={p}>
                            {prevPage > 0 && p - prevPage > 1 && (
                              <span className="px-1.5 text-xs text-neutral-400">...</span>
                            )}
                            <button
                              type="button"
                              onClick={() => handlePageChange(p)}
                              aria-current={p === currentPage ? 'page' : undefined}
                              className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                                p === currentPage
                                  ? 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                                  : 'border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:border-amber-500'
                              }`}
                            >
                              {p}
                            </button>
                          </React.Fragment>
                        );
                      })}

                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => handlePageChange(currentPage + 1)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed hover:border-amber-500 cursor-pointer"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </nav>
              )}
            </>
          )}
        </div>
      </div>

      {/* Mobile Collapsible / Slide-over Filter Drawer */}
      {mobileFiltersOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Product filters"
        >
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setMobileFiltersOpen(false)}
          />
          <div className="relative z-10 w-full max-w-xs bg-white dark:bg-neutral-900 h-full overflow-y-auto p-5 shadow-2xl border-r border-neutral-200 dark:border-neutral-800 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-neutral-200 dark:border-neutral-800">
                <span className="text-sm font-black text-neutral-900 dark:text-white">
                  Filter Products
                </span>
                <button
                  type="button"
                  onClick={() => setMobileFiltersOpen(false)}
                  aria-label="Close filter drawer"
                  className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {renderFilterSections(true)}
            </div>

            <div className="pt-5 mt-5 border-t border-neutral-200 dark:border-neutral-800 flex gap-2">
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={handleResetAll}
                  className="flex-1 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-bold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="flex-1 py-2.5 rounded-xl bg-amber-500 text-neutral-950 text-xs font-bold cursor-pointer"
              >
                Show {totalResults} Results
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
