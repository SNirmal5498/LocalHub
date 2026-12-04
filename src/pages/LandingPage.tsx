import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.js';
import { useRecentlyViewed } from '../context/RecentlyViewedContext.js';
import { Business, Category, Offer, Product } from '../types/index.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import { RatingStars } from '../components/common/RatingStars.js';
import { ProductCard } from '../components/storefront/ProductCard.js';
import { formatCurrency } from '../utils/currency.js';
import { getUserCurrentLocation, formatDistance } from '../utils/location.js';
import {
  Search,
  Store,
  ShoppingBag,
  Wrench,
  Shirt,
  Cake,
  Sparkles,
  ArrowRight,
  TrendingUp,
  MapPin,
  ShieldCheck,
  ChevronRight,
  Zap,
  Tag,
  Clock,
  Compass,
  AlertTriangle,
  RefreshCw,
  Copy,
  Check,
} from 'lucide-react';

export const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { items: recentlyViewedItems, count: recentlyViewedCount } = useRecentlyViewed();

  const [searchQuery, setSearchQuery] = useState('');
  const [featuredBusinesses, setFeaturedBusinesses] = useState<Business[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [recentProducts, setRecentProducts] = useState<Product[]>([]);
  const [popularProducts, setPopularProducts] = useState<Product[]>([]);
  const [activeOffers, setActiveOffers] = useState<Offer[]>([]);
  const [nearbyBusinesses, setNearbyBusinesses] = useState<Business[]>([]);
  const [locatingNearby, setLocatingNearby] = useState(false);
  const [nearbyNote, setNearbyNote] = useState<string | null>(null);
  const [copiedOfferId, setCopiedOfferId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);

  const loadHomepageData = useCallback(async () => {
    setLoading(true);
    setLoadErrors([]);
    try {
      const [bizRes, catRes, recentRes, popularRes, offersRes] = await Promise.all([
        api.getBusinesses({ sort: 'rating', limit: 6 }),
        api.getCategories(),
        api.getMarketplaceProducts({ sort: 'recent', limit: 8 }),
        api.getMarketplaceProducts({ sort: 'popular', limit: 4 }),
        api.getActiveOffers({ limit: 4 }),
      ]);

      const errs: string[] = [];

      if (bizRes.success && Array.isArray(bizRes.data)) {
        setFeaturedBusinesses(bizRes.data);
      } else {
        setFeaturedBusinesses([]);
        errs.push('featured businesses');
      }

      if (catRes.success && Array.isArray(catRes.data)) {
        setCategories(catRes.data);
      } else {
        setCategories([]);
        errs.push('categories');
      }

      if (recentRes.success && Array.isArray(recentRes.data)) {
        setRecentProducts(recentRes.data);
      } else {
        setRecentProducts([]);
        errs.push('products');
      }

      if (popularRes.success && Array.isArray(popularRes.data)) {
        setPopularProducts(popularRes.data);
      } else {
        setPopularProducts([]);
      }

      if (offersRes.success && Array.isArray(offersRes.data)) {
        setActiveOffers(offersRes.data);
      } else {
        setActiveOffers([]);
      }

      setLoadErrors(errs);
    } catch {
      setLoadErrors(['marketplace data']);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHomepageData();
  }, [loadHomepageData]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    navigate(trimmed ? `/products?q=${encodeURIComponent(trimmed)}` : '/products');
  };

  const handleFindNearby = async () => {
    if (locatingNearby) return;
    setLocatingNearby(true);
    setNearbyNote(null);
    const coords = await getUserCurrentLocation(5000);
    if (!coords) {
      setLocatingNearby(false);
      setNearbyNote('Location permission unavailable. Browse storefronts by city or category instead.');
      return;
    }

    const res = await api.getBusinesses({
      sort: 'distance',
      lat: coords.latitude,
      lng: coords.longitude,
      limit: 3,
    });
    setLocatingNearby(false);

    if (res.success && Array.isArray(res.data) && res.data.length > 0) {
      setNearbyBusinesses(res.data);
    } else {
      setNearbyBusinesses([]);
      setNearbyNote('No verified businesses with map coordinates were found near your location yet.');
    }
  };

  const handleCopyCoupon = (offer: Offer) => {
    if (!offer.couponCode) return;
    navigator.clipboard.writeText(offer.couponCode);
    setCopiedOfferId(offer._id);
    setTimeout(() => setCopiedOfferId(null), 2000);
  };

  const getCategoryIcon = (iconName?: string, catName?: string) => {
    const icon = iconName || '';
    const name = catName || '';
    if (icon === 'Cake' || name.includes('Food') || name.includes('Bakery')) {
      return <Cake className="w-5 h-5 text-amber-500" />;
    }
    if (icon === 'Wrench' || name.includes('Tech') || name.includes('Repair')) {
      return <Wrench className="w-5 h-5 text-sky-500" />;
    }
    if (icon === 'Shirt' || name.includes('Apparel') || name.includes('Boutique')) {
      return <Shirt className="w-5 h-5 text-emerald-500" />;
    }
    if (icon === 'Sparkles' || name.includes('Beauty') || name.includes('Wellness')) {
      return <Sparkles className="w-5 h-5 text-rose-500" />;
    }
    if (name.includes('Home') || name.includes('Craft')) {
      return <Store className="w-5 h-5 text-violet-500" />;
    }
    if (name.includes('Grocery') || name.includes('Market')) {
      return <ShoppingBag className="w-5 h-5 text-teal-500" />;
    }
    return <Store className="w-5 h-5 text-neutral-500" />;
  };

  const merchantCtaHref =
    user && ['owner', 'business_owner'].includes(user.role)
      ? '/business/dashboard'
      : user && user.role === 'customer'
        ? (user.ownedBusinessesSummary?.count || 0) > 0
          ? '/merchant/status'
          : '/merchant/apply'
        : '/business/register';

  const merchantCtaLabel =
    user && ['owner', 'business_owner'].includes(user.role)
      ? 'Open Merchant Portal'
      : user && user.role === 'customer' && (user.ownedBusinessesSummary?.count || 0) > 0
        ? 'Check Application Status'
        : 'Become a Merchant';

  return (
    <div className="space-y-16 sm:space-y-20 pb-16">
      {/* B. Hero Section */}
      <section className="relative pt-12 sm:pt-20 pb-8 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="text-center max-w-3xl mx-auto space-y-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Discover Trusted Neighbourhood Commerce on LocalHub</span>
          </div>

          <h1 className="text-4xl sm:text-6xl font-black tracking-tight text-neutral-900 dark:text-white leading-[1.1] text-balance">
            Shop Local Products &amp; Verified Stores Near You
          </h1>

          <p className="text-base sm:text-lg text-neutral-600 dark:text-neutral-300 leading-relaxed max-w-2xl mx-auto text-balance">
            Explore fresh neighbourhood baked goods, electronics repairs, boutiques, groceries, and special local offers — for fast pickup or direct doorstep delivery.
          </p>

          {/* Prominent Search Bar */}
          <form
            onSubmit={handleSearch}
            className="pt-2 max-w-xl mx-auto flex items-center bg-white dark:bg-neutral-900 p-2 rounded-2xl border border-neutral-300 dark:border-neutral-700 shadow-lg focus-within:ring-2 focus-within:ring-amber-500"
          >
            <div className="pl-3 text-neutral-400">
              <Search className="w-5 h-5" />
            </div>
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search products, bakeries, repairs, shops, or cities..."
              aria-label="Search marketplace products and businesses"
              className="flex-1 px-3 py-2 text-sm bg-transparent border-none text-neutral-900 dark:text-white focus:outline-hidden"
            />
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-xs shadow-xs transition-colors shrink-0"
            >
              Search
            </button>
          </form>

          {/* Hero CTAs */}
          <div className="pt-4 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/businesses"
              className="px-6 py-3 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-sm hover:opacity-90 transition-opacity flex items-center gap-2 shadow-md"
            >
              Explore Stores &amp; Products <ArrowRight className="w-4 h-4" />
            </Link>

            <Link
              to={merchantCtaHref}
              className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm shadow-md transition-colors flex items-center gap-2"
            >
              <Store className="w-4 h-4" /> {merchantCtaLabel}
            </Link>
          </div>
        </div>
      </section>

      {/* Non-blocking API error alert with retry */}
      {loadErrors.length > 0 && !loading && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Some marketplace sections ({loadErrors.join(', ')}) could not be loaded cleanly.</span>
            </div>
            <button
              type="button"
              onClick={loadHomepageData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 text-neutral-950 font-bold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        </div>
      )}

      {/* C. Category Discovery */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
              Browse by Category
            </h2>
            <p className="text-xs text-neutral-500">
              Find verified independent stores and local products
            </p>
          </div>
          <Link
            to="/categories"
            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
          >
            All categories <ChevronRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 animate-pulse flex flex-col items-center space-y-2.5">
                <div className="w-10 h-10 rounded-xl bg-neutral-200 dark:bg-neutral-800" />
                <div className="h-3 w-16 bg-neutral-200 dark:bg-neutral-800 rounded-md" />
              </div>
            ))}
          </div>
        ) : categories.length === 0 ? (
          <div className="p-8 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
            No active categories available right now. Check back soon or explore all stores directly.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {categories.slice(0, 6).map(cat => (
              <Link
                key={cat._id}
                to={`/categories/${cat.slug}`}
                className="group p-4 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 hover:border-amber-500/80 dark:hover:border-amber-500/80 transition-all flex flex-col items-center text-center space-y-2 shadow-2xs hover:shadow-xs"
              >
                <div className="p-3 rounded-xl bg-neutral-100 dark:bg-neutral-800 group-hover:bg-amber-50 dark:group-hover:bg-amber-950/40 transition-colors">
                  {getCategoryIcon(cat.icon, cat.name)}
                </div>
                <span className="text-xs font-bold text-neutral-800 dark:text-neutral-200 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition-colors line-clamp-1">
                  {cat.name}
                </span>
                <span className="text-[11px] text-neutral-400">
                  {typeof cat.productCount === 'number' && cat.productCount > 0
                    ? `${cat.productCount} product${cat.productCount === 1 ? '' : 's'}`
                    : `${cat.businessCount || 0} store${(cat.businessCount || 0) === 1 ? '' : 's'}`}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* D. Featured Businesses (Approved & Active Only) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-white">
              Featured Verified Storefronts
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500">
              Approved local shops and service providers ready for pickup or neighbourhood delivery
            </p>
          </div>
          <Link
            to="/businesses"
            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 shrink-0"
          >
            View all <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map(i => (
              <div key={i} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden animate-pulse">
                <div className="aspect-16/9 bg-neutral-200 dark:bg-neutral-800" />
                <div className="p-5 space-y-3">
                  <div className="h-4 w-1/2 bg-neutral-200 dark:bg-neutral-800 rounded" />
                  <div className="h-3 w-full bg-neutral-200 dark:bg-neutral-800 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : featuredBusinesses.length === 0 ? (
          <div className="py-14 text-center rounded-3xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 space-y-3">
            <Store className="w-10 h-10 mx-auto text-neutral-400" />
            <h3 className="font-bold text-base text-neutral-900 dark:text-white">
              No active businesses listed yet
            </h3>
            <p className="text-xs text-neutral-500 max-w-md mx-auto">
              Verified neighbourhood stores will appear here once approved.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {featuredBusinesses.slice(0, 6).map(biz => (
              <Link
                key={biz._id}
                to={`/store/${biz.slug}`}
                className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 overflow-hidden flex flex-col group hover:border-amber-500/60 dark:hover:border-amber-500/60 transition-all shadow-2xs hover:shadow-sm"
              >
                <div className="relative aspect-16/9 bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                  <ImageWithFallback
                    src={biz.coverImage}
                    alt={biz.name}
                    category={biz.category}
                    className="w-full h-full object-cover group-hover:scale-103 transition-transform duration-300"
                  />
                  <div className="absolute top-3 right-3 px-2 py-0.5 rounded-md bg-white/90 dark:bg-neutral-900/90 text-neutral-900 dark:text-white text-[11px] font-bold shadow-xs">
                    {biz.isOpen ? 'Open Now' : 'Closed'}
                  </div>
                  {biz.logo && (
                    <div className="absolute bottom-3 left-3 w-10 h-10 rounded-xl overflow-hidden bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-700 shadow-sm">
                      <img src={biz.logo} alt={`${biz.name} logo`} className="w-full h-full object-cover" />
                    </div>
                  )}
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-neutral-500">
                      <span>{biz.category}</span>
                      {(biz.reviewCount || 0) > 0 && (biz.rating || 0) > 0 ? (
                        <RatingStars rating={biz.rating} reviewCount={biz.reviewCount} size="sm" />
                      ) : (
                        <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                          Verified Store
                        </span>
                      )}
                    </div>

                    <h3 className="font-bold text-lg text-neutral-900 dark:text-white group-hover:text-amber-500 transition-colors">
                      {biz.name}
                    </h3>

                    <p className="text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 leading-relaxed">
                      {biz.tagline || biz.description}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs text-neutral-500">
                      <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span className="truncate max-w-[160px]">
                        {biz.city}{biz.state ? `, ${biz.state}` : ''}
                      </span>
                    </div>

                    <span className="px-3.5 py-1.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-semibold group-hover:bg-amber-500 group-hover:text-black dark:group-hover:bg-amber-400 transition-colors">
                      View Store
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* G1. Genuine Order-Ranked Popular Products (shown only when real sales history exists) */}
      {popularProducts.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <TrendingUp className="w-5 h-5 text-amber-500" />
                Popular Products
              </h2>
              <p className="text-xs sm:text-sm text-neutral-500">
                Most ordered available items from verified neighbourhood shops
              </p>
            </div>
            <Link
              to="/products?sort=popular"
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
            >
              View all popular <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {popularProducts.map(prod => (
              <ProductCard
                key={prod._id}
                product={prod}
                badgeText={prod.soldCount ? `${prod.soldCount} ordered` : undefined}
              />
            ))}
          </div>
        </section>
      )}

      {/* E & G2. Featured & Recently Added Products */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-white">
              Fresh Marketplace Products
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500">
              In-stock items newly added by approved local merchants in {formatCurrency(0).charAt(0)} INR
            </p>
          </div>
          <Link
            to="/products?sort=recent"
            className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
          >
            Explore all products <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 overflow-hidden animate-pulse">
                <div className="aspect-4/3 bg-neutral-200 dark:bg-neutral-800" />
                <div className="p-4 space-y-2.5">
                  <div className="h-3 w-1/3 bg-neutral-200 dark:bg-neutral-800 rounded" />
                  <div className="h-4 w-3/4 bg-neutral-200 dark:bg-neutral-800 rounded" />
                  <div className="h-6 w-1/2 bg-neutral-200 dark:bg-neutral-800 rounded pt-2" />
                </div>
              </div>
            ))}
          </div>
        ) : recentProducts.length === 0 ? (
          <div className="p-10 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
            No purchasable products are available right now. Check back soon as local stores update inventory.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {recentProducts.slice(0, 8).map(prod => (
              <ProductCard key={prod._id} product={prod} />
            ))}
          </div>
        )}
      </section>

      {/* F. Active Offers and Promotions */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <Tag className="w-5 h-5 text-amber-500" />
              Active Offers &amp; Promotions
            </h2>
            <p className="text-xs sm:text-sm text-neutral-500">
              Valid coupons and specials currently active across local storefronts
            </p>
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[1, 2].map(i => (
              <div key={i} className="h-28 rounded-2xl bg-neutral-200 dark:bg-neutral-800 animate-pulse" />
            ))}
          </div>
        ) : activeOffers.length === 0 ? (
          <div className="p-8 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
            No active promotions available at the moment.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeOffers.map(offer => (
              <div
                key={offer._id}
                className="rounded-2xl border border-dashed border-amber-300 dark:border-amber-800/80 bg-amber-50/50 dark:bg-amber-950/20 p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5" />
                      {offer.discountType === 'percentage'
                        ? `${offer.discountValue}% Off`
                        : `${formatCurrency(offer.discountValue)} Flat Discount`}
                    </span>

                    {offer.couponCode && (
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100">
                          {offer.couponCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyCoupon(offer)}
                          className="p-1 text-neutral-400 hover:text-amber-600"
                          title="Copy coupon code"
                        >
                          {copiedOfferId === offer._id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                  </div>

                  <h3 className="font-bold text-sm text-neutral-900 dark:text-white">
                    {offer.title}
                  </h3>
                  {offer.description && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2">
                      {offer.description}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1.5 text-[10px] text-neutral-500">
                    <span className="px-2 py-0.5 rounded-full bg-white dark:bg-neutral-900 border border-amber-200/70 dark:border-neutral-800">
                      {offer.scope === 'products'
                        ? 'Selected Products'
                        : offer.scope === 'categories'
                          ? 'Selected Categories'
                          : 'Storewide'}
                    </span>
                    {offer.minimumOrder ? (
                      <span className="px-2 py-0.5 rounded-full bg-white dark:bg-neutral-900 border border-amber-200/70 dark:border-neutral-800">
                        Min {formatCurrency(offer.minimumOrder)}
                      </span>
                    ) : null}
                    {offer.maximumDiscount ? (
                      <span className="px-2 py-0.5 rounded-full bg-white dark:bg-neutral-900 border border-amber-200/70 dark:border-neutral-800">
                        Max off {formatCurrency(offer.maximumDiscount)}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="pt-3 border-t border-amber-200/60 dark:border-amber-900/40 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500">
                  <div className="flex flex-wrap items-center gap-3">
                    {offer.businessName && (
                      <span className="font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1">
                        <Store className="w-3 h-3 text-amber-500" /> {offer.businessName}
                      </span>
                    )}
                    {offer.endDate && (
                      <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3" /> Expires {new Date(offer.endDate).toLocaleDateString()}
                      </span>
                    )}
                  </div>

                  {offer.businessSlug && (
                    <Link
                      to={`/store/${offer.businessSlug}`}
                      className="font-bold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1"
                    >
                      Visit Store <ArrowRight className="w-3 h-3" />
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Recently Viewed Products (shown cleanly only when customer or guest has recent history) */}
      {recentlyViewedItems.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between mb-6">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Clock className="w-5 h-5 text-amber-500" />
                Recently Viewed
              </h2>
              <p className="text-xs sm:text-sm text-neutral-500">
                Continue exploring local goods you checked recently
              </p>
            </div>
            <Link
              to="/recently-viewed"
              className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 shrink-0"
            >
              View all ({recentlyViewedCount}) <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {recentlyViewedItems.slice(0, 4).map(entry => (
              <ProductCard key={entry.productId} product={entry.product} />
            ))}
          </div>
        </section>
      )}

      {/* G3. Nearby Businesses (Real Geolocation Only, Opt-In) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 space-y-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-black text-neutral-900 dark:text-white flex items-center gap-2">
                <Compass className="w-5 h-5 text-amber-500" />
                Nearby Storefronts
              </h2>
              <p className="text-xs text-neutral-500">
                Use your current location to measure distance to verified local storefronts
              </p>
            </div>
            <button
              type="button"
              onClick={handleFindNearby}
              disabled={locatingNearby}
              className="px-4 py-2 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-bold text-xs inline-flex items-center gap-1.5 hover:bg-amber-500 hover:text-black dark:hover:bg-amber-400 transition-colors disabled:opacity-50"
            >
              <MapPin className="w-3.5 h-3.5" />
              {locatingNearby ? 'Detecting Location...' : nearbyBusinesses.length > 0 ? 'Refresh Nearby' : 'Find Nearby Stores'}
            </button>
          </div>

          {nearbyNote && (
            <p className="text-xs text-neutral-500">{nearbyNote}</p>
          )}

          {nearbyBusinesses.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {nearbyBusinesses.map(biz => (
                <Link
                  key={biz._id}
                  to={`/store/${biz.slug}`}
                  className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 hover:border-amber-500/70 transition-colors flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <h3 className="font-bold text-sm text-neutral-900 dark:text-white truncate">{biz.name}</h3>
                    <p className="text-[11px] text-neutral-500 truncate">{biz.category} · {biz.city}</p>
                  </div>
                  {typeof biz.distanceKm === 'number' && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-bold text-[11px] shrink-0">
                      {formatDistance(biz.distanceKm)}
                    </span>
                  )}
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Merchant Value Features Section */}
      <section className="bg-neutral-100/70 dark:bg-neutral-900/50 py-14 border-y border-neutral-200/80 dark:border-neutral-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center max-w-2xl mx-auto space-y-3 mb-10">
            <h2 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white">
              Built for Neighbourhood Commerce
            </h2>
            <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400">
              Connecting local buyers with verified community merchants through seamless ordering and real-time pickup or delivery.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold">
                <Store className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Verified Digital Storefronts
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Every featured business passes platform onboarding verification before listing publicly.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Live Stock &amp; Fast Fulfilment
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Accurate real-time inventory availability with clear pickup and local delivery options.
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 space-y-3">
              <div className="w-10 h-10 rounded-xl bg-purple-500/10 text-purple-600 flex items-center justify-center font-bold">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                Authentic Customer Reviews
              </h3>
              <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Transparent store ratings from local orders help you choose trusted community shops.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Call to Action Banner */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl bg-neutral-900 dark:bg-neutral-800 text-white p-8 sm:p-14 text-center space-y-6 relative overflow-hidden shadow-2xl">
          <div className="max-w-2xl mx-auto space-y-3 relative z-10">
            <h2 className="text-3xl sm:text-5xl font-black tracking-tight text-balance">
              Ready to take your local business online?
            </h2>
            <p className="text-neutral-400 text-xs sm:text-base leading-relaxed text-balance">
              Apply to launch your verified digital storefront and accept neighbourhood orders in minutes.
            </p>
            <div className="pt-4 flex flex-wrap items-center justify-center gap-3">
              <Link
                to={merchantCtaHref}
                className="px-6 py-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm shadow-md transition-colors"
              >
                {merchantCtaLabel}
              </Link>
              <Link
                to="/businesses"
                className="px-6 py-3 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white font-semibold text-sm transition-colors border border-neutral-700"
              >
                Discover Local Stores
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
