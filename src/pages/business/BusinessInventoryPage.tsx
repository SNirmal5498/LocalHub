import React, { useState, useEffect, useCallback } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { api } from '../../services/api.js';
import { useNotifications } from '../../context/NotificationContext.js';
import {
  Business,
  Category,
  InventoryAlertsData,
  InventoryItem,
  InventorySummaryCounts,
  PaginationMeta,
} from '../../types/index.js';
import { ImageWithFallback } from '../../components/common/ImageWithFallback.js';
import { StockAdjustmentModal } from '../../components/business/StockAdjustmentModal.js';
import { InventoryHistoryModal } from '../../components/business/InventoryHistoryModal.js';
import {
  ClipboardList,
  Search,
  RefreshCw,
  AlertTriangle,
  History,
  Sliders,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
  ChevronLeft,
  ChevronRight,
  Layers,
  Package,
} from 'lucide-react';

const INVENTORY_FILTERS = [
  { id: 'all', label: 'All Products' },
  { id: 'in_stock', label: 'In Stock' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'out_of_stock', label: 'Out of Stock' },
  { id: 'inactive', label: 'Inactive' },
] as const;

export const BusinessInventoryPage: React.FC = () => {
  const { business } = useOutletContext<{ business: Business | null }>();
  const { refreshNotifications } = useNotifications();

  const [items, setItems] = useState<InventoryItem[]>([]);
  const [summary, setSummary] = useState<InventorySummaryCounts>({
    totalProducts: 0,
    inStock: 0,
    lowStock: 0,
    outOfStock: 0,
    inactive: 0,
    untracked: 0,
    variantProducts: 0,
    totalUnits: 0,
  });
  const [alerts, setAlerts] = useState<InventoryAlertsData | null>(null);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);

  // Filter / Search / Pagination state
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filter, setFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<string>('stock_asc');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Modals
  const [adjustTarget, setAdjustTarget] = useState<{
    item: InventoryItem;
    variantId?: string | null;
  } | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{
    productId?: string;
    productName?: string;
  } | null>(null);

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

  const loadInventoryData = useCallback(async () => {
    if (!business?._id || !isStoreActive) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const [invRes, alertsRes] = await Promise.all([
      api.getMerchantInventory(business._id, {
        q: debouncedQuery || undefined,
        filter,
        category: categoryFilter !== 'all' ? categoryFilter : undefined,
        sort: sortBy,
        page,
        limit: 10,
      }),
      api.getInventoryAlerts(business._id),
    ]);

    if (invRes.success && Array.isArray(invRes.data)) {
      setItems(invRes.data);
      if (invRes.summary) setSummary(invRes.summary);
      setPagination(invRes.pagination || null);
    } else {
      setError(invRes.message || 'Unable to load merchant inventory.');
    }

    if (alertsRes.success && alertsRes.data) {
      setAlerts(alertsRes.data);
    }

    setLoading(false);
  }, [business?._id, isStoreActive, debouncedQuery, filter, categoryFilter, sortBy, page]);

  useEffect(() => {
    setPage(1);
  }, [business?._id]);

  useEffect(() => {
    loadInventoryData();
  }, [loadInventoryData]);

  const handleQuickRestockFromAlert = (productId: string, variantId?: string | null) => {
    const match = items.find(i => i._id === productId);
    if (match) {
      setAdjustTarget({ item: match, variantId });
    } else {
      setFilter('all');
      setSearchInput('');
    }
  };

  const getStatusMeta = (item: InventoryItem) => {
    switch (item.stockStatus) {
      case 'inactive':
        return {
          label: 'Inactive',
          style: 'bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-400',
        };
      case 'out_of_stock':
        return {
          label: 'Out of Stock',
          style: 'bg-red-100 text-red-700 dark:bg-red-950/50 dark:text-red-300',
        };
      case 'low_stock':
        return {
          label: 'Low Stock',
          style: 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-300',
        };
      case 'untracked':
        return {
          label: 'Untracked',
          style: 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300',
        };
      default:
        return {
          label: 'In Stock',
          style: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400',
        };
    }
  };

  if (!business) {
    return (
      <div className="max-w-xl mx-auto py-16 text-center space-y-4">
        <ClipboardList className="w-10 h-10 text-amber-500 mx-auto" />
        <h2 className="text-xl font-black text-neutral-900 dark:text-white">
          No Storefront Selected
        </h2>
        <Link
          to="/business/new"
          className="inline-flex px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
        >
          Register Your Business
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
            Inventory Management Locked Until Verification
          </h1>
          <p className="text-xs text-neutral-500 max-w-md mx-auto">
            Storefront <strong className="text-neutral-800 dark:text-neutral-200">{business.name}</strong> is currently{' '}
            <span className="uppercase font-bold">{business.status}</span>. Stock controls unlock once approved by an administrator.
          </p>
          <Link
            to="/business/status"
            className="inline-flex px-5 py-2.5 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
          >
            Check Application Status
          </Link>
        </div>
      </div>
    );
  }

  const urgentRestockItems = [
    ...(alerts?.outOfStockItems || []),
    ...(alerts?.lowStockItems || []),
  ].slice(0, 6);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
            Inventory & Stock Control
          </h1>
          <p className="text-xs text-neutral-500">
            Single-source stock tracking for {business.name} · variant items track per variant, simple items track per product
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setHistoryTarget({})}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs"
          >
            <History className="w-3.5 h-3.5" />
            Stock History Ledger
          </button>
          <button
            type="button"
            onClick={loadInventoryData}
            disabled={loading}
            className="p-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-600 dark:text-neutral-300"
            title="Refresh inventory"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Feedback & Errors */}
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
          <button type="button" onClick={loadInventoryData} className="font-bold underline">
            Retry
          </button>
        </div>
      )}

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] text-neutral-500 block">Tracked SKUs</span>
          <span className="text-xl font-black text-neutral-900 dark:text-white">
            {summary.totalProducts}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] text-neutral-500 block">Total Units</span>
          <span className="text-xl font-black text-neutral-900 dark:text-white">
            {summary.totalUnits}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200/60 dark:border-emerald-900/40">
          <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block">Healthy Stock</span>
          <span className="text-xl font-black text-emerald-800 dark:text-emerald-200">
            {summary.inStock}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200/60 dark:border-orange-900/40">
          <span className="text-[11px] text-orange-700 dark:text-orange-300 block">Low Stock</span>
          <span className="text-xl font-black text-orange-800 dark:text-orange-200">
            {summary.lowStock}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-red-50/70 dark:bg-red-950/20 border border-red-200/60 dark:border-red-900/40">
          <span className="text-[11px] text-red-700 dark:text-red-300 block">Out of Stock</span>
          <span className="text-xl font-black text-red-800 dark:text-red-200">
            {summary.outOfStock}
          </span>
        </div>
        <div className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
          <span className="text-[11px] text-neutral-500 block">Inactive Items</span>
          <span className="text-xl font-black text-neutral-700 dark:text-neutral-300">
            {summary.inactive}
          </span>
        </div>
      </div>

      {/* Low-Stock & Restocking Alerts Panel */}
      {urgentRestockItems.length > 0 && (
        <div className="rounded-3xl bg-orange-50/70 dark:bg-orange-950/20 border border-orange-200 dark:border-orange-900/40 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-orange-600" />
              <h2 className="text-xs sm:text-sm font-black text-orange-950 dark:text-orange-200">
                Restocking Attention Needed ({(alerts?.outOfStockItems.length || 0) + (alerts?.lowStockItems.length || 0)})
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setFilter('low_stock');
                setPage(1);
              }}
              className="text-[11px] font-bold text-orange-800 dark:text-orange-300 hover:underline"
            >
              Filter Low Stock Items →
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {urgentRestockItems.map(alertItem => (
              <div
                key={alertItem._id}
                className="p-3 rounded-2xl bg-white dark:bg-neutral-900 border border-orange-200/70 dark:border-neutral-800 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-neutral-900 dark:text-white truncate">
                    {alertItem.name}
                  </p>
                  <p className="text-[11px] text-neutral-500 truncate">
                    {alertItem.lowVariants.length > 0
                      ? alertItem.lowVariants.map(v => `${v.name}: ${v.stock}`).join(', ')
                      : `${alertItem.currentStock} left (threshold ≤ ${alertItem.lowStockThreshold})`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickRestockFromAlert(
                      alertItem._id,
                      alertItem.lowVariants[0]?._id || null
                    )
                  }
                  className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-[11px] shrink-0"
                >
                  Restock
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search, Filter Tabs, Category & Sort */}
      <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-4 space-y-4">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
          {INVENTORY_FILTERS.map(tab => {
            const count =
              tab.id === 'all'
                ? summary.totalProducts
                : tab.id === 'in_stock'
                  ? summary.inStock
                  : tab.id === 'low_stock'
                    ? summary.lowStock
                    : tab.id === 'out_of_stock'
                      ? summary.outOfStock
                      : summary.inactive;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setFilter(tab.id);
                  setPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-colors ${
                  filter === tab.id
                    ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200 dark:hover:bg-neutral-700'
                }`}
              >
                <span>{tab.label}</span>
                <span className="px-1.5 rounded-full bg-black/10 dark:bg-white/10 text-[10px]">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-6 relative">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              placeholder="Search inventory by name, SKU, brand, or variant..."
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
              aria-label="Filter category"
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="all">All Categories</option>
              {categories.map(c => (
                <option key={c._id} value={c.name}>
                  {c.name}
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
              aria-label="Sort inventory"
              className="w-full p-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-neutral-900 dark:text-white"
            >
              <option value="stock_asc">Lowest Stock First</option>
              <option value="stock_desc">Highest Stock First</option>
              <option value="updated">Recently Updated</option>
              <option value="name_asc">Name (A–Z)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Inventory Table / Mobile Cards */}
      {loading && items.length === 0 ? (
        <div className="space-y-3 animate-pulse">
          {[0, 1, 2, 3].map(i => (
            <div key={i} className="h-16 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-8 space-y-3">
          <Package className="w-10 h-10 text-neutral-400 mx-auto" />
          <h3 className="font-bold text-base text-neutral-900 dark:text-white">
            {summary.totalProducts === 0 ? 'No products to track yet' : 'No matching inventory records'}
          </h3>
          <p className="text-xs text-neutral-500 max-w-sm mx-auto">
            {summary.totalProducts === 0
              ? 'Add products in Product Management to start monitoring stock and movements.'
              : 'Try clearing search filters or selecting All Products.'}
          </p>
          {summary.totalProducts === 0 ? (
            <Link
              to="/business/products"
              className="inline-flex px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 font-bold text-xs"
            >
              Go to Products
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setCategoryFilter('all');
                setFilter('all');
                setPage(1);
              }}
              className="px-4 py-2 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden shadow-xs">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-neutral-50 dark:bg-neutral-800/60 border-b border-neutral-100 dark:border-neutral-800 text-neutral-500 font-semibold">
                  <tr>
                    <th className="py-3 px-4">Product / SKU</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Current Stock</th>
                    <th className="py-3 px-4">Alert Threshold</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Last Updated</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                  {items.map(item => {
                    const statusMeta = getStatusMeta(item);
                    return (
                      <tr key={item._id} className="hover:bg-neutral-50/50 dark:hover:bg-neutral-800/30">
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <ImageWithFallback
                              src={item.image}
                              alt={item.name}
                              category={item.category}
                              className="w-10 h-10 rounded-xl object-cover shrink-0 border border-neutral-200/60 dark:border-neutral-700"
                            />
                            <div className="min-w-0">
                              <span className="font-bold text-neutral-900 dark:text-white block truncate max-w-[210px]">
                                {item.name}
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-neutral-400">
                                {item.sku && <span className="font-mono">SKU: {item.sku}</span>}
                                {item.hasVariants && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold">
                                    <Layers className="w-2.5 h-2.5" />
                                    {item.variants.length} Variants
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-4 text-neutral-600 dark:text-neutral-400">
                          {item.category}
                        </td>
                        <td className="py-3 px-4">
                          {!item.trackInventory && !item.hasVariants ? (
                            <span className="text-neutral-400 italic">Untracked</span>
                          ) : (
                            <div className="space-y-1">
                              <span className="font-black text-neutral-900 dark:text-white tabular-nums block">
                                {item.currentStock} unit{item.currentStock === 1 ? '' : 's'}
                              </span>
                              {item.hasVariants && item.variants.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {item.variants.map(v => (
                                    <button
                                      key={v._id}
                                      type="button"
                                      onClick={() =>
                                        setAdjustTarget({ item, variantId: v._id })
                                      }
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border transition-colors ${
                                        v.stockStatus === 'out_of_stock'
                                          ? 'bg-red-50 border-red-200 text-red-700 dark:bg-red-950/30 dark:border-red-900/50 dark:text-red-300'
                                          : v.stockStatus === 'low_stock'
                                            ? 'bg-orange-50 border-orange-200 text-orange-800 dark:bg-orange-950/30 dark:border-orange-900/50 dark:text-orange-300'
                                            : 'bg-neutral-50 border-neutral-200 text-neutral-600 dark:bg-neutral-800 dark:border-neutral-700 dark:text-neutral-300'
                                      }`}
                                      title={`Adjust stock for ${v.name}`}
                                    >
                                      {v.name}: {v.stock}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono text-neutral-600 dark:text-neutral-400">
                          ≤ {item.lowStockThreshold}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${statusMeta.style}`}>
                            {statusMeta.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-[11px] text-neutral-500 whitespace-nowrap">
                          {new Date(item.updatedAt).toLocaleDateString()}
                        </td>
                        <td className="py-3 px-4 text-right space-x-1.5 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={!item.trackInventory && !item.hasVariants}
                            onClick={() => setAdjustTarget({ item })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-neutral-950 font-bold text-[11px] disabled:opacity-40"
                          >
                            <Sliders className="w-3 h-3" />
                            Update Stock
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setHistoryTarget({ productId: item._id, productName: item.name })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-semibold text-[11px]"
                          >
                            <History className="w-3 h-3" />
                            History
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Responsive Cards */}
          <div className="grid grid-cols-1 gap-3 md:hidden">
            {items.map(item => {
              const statusMeta = getStatusMeta(item);
              return (
                <div
                  key={item._id}
                  className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3"
                >
                  <div className="flex items-start gap-3">
                    <ImageWithFallback
                      src={item.image}
                      alt={item.name}
                      category={item.category}
                      className="w-12 h-12 rounded-xl object-cover shrink-0 border border-neutral-200 dark:border-neutral-700"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-bold text-sm text-neutral-900 dark:text-white truncate">
                          {item.name}
                        </h3>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${statusMeta.style}`}>
                          {statusMeta.label}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-500 mt-0.5">
                        {item.category}
                        {item.sku ? ` · SKU: ${item.sku}` : ''}
                      </p>
                      <div className="flex items-center justify-between text-xs mt-1.5">
                        <span className="font-black text-neutral-900 dark:text-white">
                          {!item.trackInventory && !item.hasVariants
                            ? 'Untracked'
                            : `${item.currentStock} unit(s)`}
                        </span>
                        <span className="text-[11px] text-neutral-400">
                          Alert ≤ {item.lowStockThreshold}
                        </span>
                      </div>
                    </div>
                  </div>

                  {item.hasVariants && item.variants.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {item.variants.map(v => (
                        <button
                          key={v._id}
                          type="button"
                          onClick={() => setAdjustTarget({ item, variantId: v._id })}
                          className="px-2 py-1 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-[11px] font-semibold"
                        >
                          {v.name}: <strong>{v.stock}</strong>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    <button
                      type="button"
                      onClick={() =>
                        setHistoryTarget({ productId: item._id, productName: item.name })
                      }
                      className="px-3 py-1.5 rounded-lg bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
                    >
                      History
                    </button>
                    <button
                      type="button"
                      disabled={!item.trackInventory && !item.hasVariants}
                      onClick={() => setAdjustTarget({ item })}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 text-neutral-950 font-bold text-xs disabled:opacity-40"
                    >
                      Update Stock
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-neutral-500">
              <span>
                Page <strong>{pagination.page}</strong> of{' '}
                <strong>{pagination.totalPages}</strong> ({pagination.total} items)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pagination.hasPrevPage || loading}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={!pagination.hasNextPage || loading}
                  onClick={() => setPage(p => p + 1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 font-semibold disabled:opacity-40"
                >
                  Next <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {adjustTarget && (
        <StockAdjustmentModal
          item={adjustTarget.item}
          initialVariantId={adjustTarget.variantId}
          onClose={() => setAdjustTarget(null)}
          onUpdated={async msg => {
            setAdjustTarget(null);
            setFeedback(msg);
            await Promise.all([loadInventoryData(), refreshNotifications()]);
          }}
        />
      )}

      {historyTarget && (
        <InventoryHistoryModal
          businessId={business._id}
          productId={historyTarget.productId}
          productName={historyTarget.productName}
          onClose={() => setHistoryTarget(null)}
        />
      )}
    </div>
  );
};
