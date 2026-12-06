import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { api } from '../services/api.js';
import { Business, DeliveryZone, Product, Service, Offer, Review } from '../types/index.js';
import { useAuth } from '../context/AuthContext.js';
import { RatingStars } from '../components/common/RatingStars.js';
import { ImageWithFallback } from '../components/common/ImageWithFallback.js';
import {
  getTodayOpeningHoursLabel,
  getVerifiedDeliveryInstructions,
  getVerifiedPickupInstructions,
} from '../utils/pickupDisplay.js';
import { MapViewer } from '../components/common/MapViewer.js';
import { ProductCard } from '../components/storefront/ProductCard.js';
import { ServiceCard } from '../components/storefront/ServiceCard.js';
import { OfferCard } from '../components/storefront/OfferCard.js';
import { ReviewItem } from '../components/storefront/ReviewItem.js';
import { ReviewSection } from '../components/storefront/ReviewSection.js';
import { WriteReviewModal } from '../components/storefront/WriteReviewModal.js';
import { ContactBusinessModal } from '../components/storefront/ContactBusinessModal.js';
import { StorefrontDeliveryChecker } from '../components/storefront/StorefrontDeliveryChecker.js';
import { formatCurrency } from '../utils/currency.js';
import { openDrivingDirections } from '../utils/location.js';
import {
  MapPin,
  Phone,
  Mail,
  Globe,
  Clock,
  Heart,
  Share2,
  Navigation,
  MessageSquare,
  Check,
  Tag,
  Star,
  Truck,
  ShoppingBag,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Search,
  X,
  ChevronLeft,
  ChevronRight,
  Layers,
  Info,
  PackageSearch,
} from 'lucide-react';

type StoreTab = 'overview' | 'products' | 'categories' | 'offers' | 'services' | 'reviews' | 'about';
const VALID_TABS = new Set<StoreTab>([
  'overview',
  'products',
  'categories',
  'offers',
  'services',
  'reviews',
  'about',
]);

function slugifyCategory(text: string): string {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const REVIEWS_PER_PAGE = 10;
const PRODUCTS_PER_PAGE = 12;

export const StorefrontPage: React.FC = () => {
  const { slug } = useParams<{ slug: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();

  // Derive active tab & product filter params from URL so refresh & back/forward restore cleanly
  const rawTab = searchParams.get('tab') as StoreTab | null;
  const activeTab: StoreTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : 'overview';
  const prodQuery = searchParams.get('pq') || '';
  const prodCategory = searchParams.get('pcat') || '';
  const prodSort = searchParams.get('psort') || 'recent';
  const prodOnSale = searchParams.get('ponSale') === 'true';
  const prodPage = Math.max(1, parseInt(searchParams.get('ppage') || '1', 10) || 1);

  const [prodSearchInput, setProdSearchInput] = useState(prodQuery);

  // Primary storefront state
  const [business, setBusiness] = useState<Business | null>(null);
  const [storeLoading, setStoreLoading] = useState(true);
  const [loadStatus, setLoadStatus] = useState<'ok' | 'not_found' | 'error'>('ok');
  const [loadErrorMessage, setLoadErrorMessage] = useState<string | null>(null);

  // Store catalog state (paginated & filtered strictly via backend for this slug)
  const [featuredProducts, setFeaturedProducts] = useState<Product[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<Product[]>([]);
  const [storeCategories, setStoreCategories] = useState<string[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogTotalPages, setCatalogTotalPages] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(false);

  const [services, setServices] = useState<Service[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [deliveryZones, setDeliveryZones] = useState<DeliveryZone[]>([]);
  const [deliveryCoverageConfig, setDeliveryCoverageConfig] = useState<{
    enforceZones: boolean;
    defaultDeliveryFee: number;
    freeDeliveryThreshold: number | null;
  } | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewsTotal, setReviewsTotal] = useState(0);
  const [reviewsPage, setReviewsPage] = useState(1);
  const [reviewsTotalPages, setReviewsTotalPages] = useState(1);
  const [loadingMoreReviews, setLoadingMoreReviews] = useState(false);

  // Interactive modals & UI feedback
  const [isWriteReviewOpen, setIsWriteReviewOpen] = useState(false);
  const [isContactOpen, setIsContactOpen] = useState(false);
  const [prefillMessage, setPrefillMessage] = useState('');
  const [isFavorited, setIsFavorited] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [favoriteFeedback, setFavoriteFeedback] = useState<string | null>(null);

  useEffect(() => {
    setProdSearchInput(prodQuery);
  }, [prodQuery]);

  const updateSearchState = useCallback(
    (updates: Record<string, string | null>, resetPage = false) => {
      const next = new URLSearchParams(searchParams);
      Object.entries(updates).forEach(([k, v]) => {
        if (v === null || v === '') next.delete(k);
        else next.set(k, v);
      });
      if (resetPage) next.delete('ppage');
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  // Debounce in-store product search input
  useEffect(() => {
    if (prodSearchInput.trim() === prodQuery.trim()) return;
    const timer = window.setTimeout(() => {
      updateSearchState({ pq: prodSearchInput.trim() || null }, true);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [prodSearchInput, prodQuery, updateSearchState]);

  // Update document title safely when business loads
  useEffect(() => {
    if (business?.name) {
      document.title = `${business.name} — Storefront | LocalHub`;
      return () => {
        document.title = 'LocalHub — Neighbourhood Marketplace';
      };
    }
  }, [business?.name]);

  // Load approved storefront profile, initial preview products, services, offers, and reviews
  const loadStorefront = useCallback(async () => {
    if (!slug) {
      setLoadStatus('not_found');
      setStoreLoading(false);
      return;
    }

    setStoreLoading(true);
    setLoadStatus('ok');
    setLoadErrorMessage(null);

    try {
      const bizRes = await api.getBusinessBySlug(slug);
      if (!bizRes.success || !bizRes.data) {
        const msg = (bizRes.message || '').toLowerCase();
        if (msg.includes('network') || msg.includes('failed with status 5')) {
          setLoadStatus('error');
          setLoadErrorMessage(bizRes.message || 'Unable to connect to storefront service.');
        } else {
          setLoadStatus('not_found');
          setLoadErrorMessage(bizRes.message || 'Storefront not found or unavailable.');
        }
        setBusiness(null);
        setStoreLoading(false);
        return;
      }

      const biz = bizRes.data as Business;
      setBusiness(biz);
      setIsFavorited(Boolean(user?.favorites?.includes(biz._id)));

      const [prodRes, servRes, offRes, revRes, delivRes] = await Promise.all([
        api.getStorefrontProducts(biz.slug, { limit: 12, page: 1 }),
        api.getServicesByBusiness(biz._id),
        api.getOffersByBusiness(biz._id),
        api.getReviewsByBusiness(biz._id, { limit: REVIEWS_PER_PAGE, page: 1 }),
        api.getDeliveryCoverageByBusiness(biz._id),
      ]);

      if (prodRes.success && Array.isArray(prodRes.data)) {
        setFeaturedProducts(prodRes.data);
        setCatalogProducts(prodRes.data);
        setCatalogTotal(Number(prodRes.total ?? prodRes.data.length));
        setCatalogTotalPages(Number(prodRes.totalPages ?? 1));
        if (Array.isArray(prodRes.facets?.categories)) {
          setStoreCategories(prodRes.facets.categories);
        }
      } else {
        setFeaturedProducts([]);
        setCatalogProducts([]);
        setCatalogTotal(0);
        setCatalogTotalPages(0);
      }

      setServices(servRes.success && Array.isArray(servRes.data) ? servRes.data : []);
      setOffers(offRes.success && Array.isArray(offRes.data) ? offRes.data : []);
      if (delivRes.success && delivRes.data) {
        setDeliveryZones(Array.isArray(delivRes.data.zones) ? delivRes.data.zones : []);
        setDeliveryCoverageConfig(delivRes.data.deliveryConfig || null);
      } else {
        setDeliveryZones([]);
        setDeliveryCoverageConfig(null);
      }

      if (revRes.success && Array.isArray(revRes.data)) {
        setReviews(revRes.data);
        setReviewsTotal(Number(revRes.total ?? revRes.data.length));
        setReviewsTotalPages(Number(revRes.totalPages ?? 1));
        setReviewsPage(1);
      } else {
        setReviews([]);
        setReviewsTotal(0);
      }
    } catch (err: any) {
      setLoadStatus('error');
      setLoadErrorMessage(err?.message || 'Unable to load storefront.');
    } finally {
      setStoreLoading(false);
    }
  }, [slug, user?.favorites]);

  useEffect(() => {
    loadStorefront();
  }, [loadStorefront]);

  // Fetch filtered/paginated storefront catalog whenever product filter params change
  useEffect(() => {
    if (!business?.slug) return;
    const isDefaultUnfilteredPage1 =
      !prodQuery.trim() && !prodCategory && prodSort === 'recent' && !prodOnSale && prodPage === 1;
    if (isDefaultUnfilteredPage1 && featuredProducts.length > 0 && catalogPageWasInitial()) {
      return;
    }

    const controller = new AbortController();
    setCatalogLoading(true);

    api
      .getStorefrontProducts(
        business.slug,
        {
          q: prodQuery.trim() || undefined,
          category: prodCategory || undefined,
          sort: prodSort,
          onSale: prodOnSale ? true : undefined,
          page: prodPage,
          limit: PRODUCTS_PER_PAGE,
        },
        controller.signal
      )
      .then(res => {
        if (res.aborted || controller.signal.aborted) return;
        if (res.success && Array.isArray(res.data)) {
          setCatalogProducts(res.data);
          setCatalogTotal(Number(res.total ?? res.data.length));
          setCatalogTotalPages(Number(res.totalPages ?? 1));
          if (Array.isArray(res.facets?.categories)) {
            setStoreCategories(res.facets.categories);
          }
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });

    return () => controller.abort();

    function catalogPageWasInitial() {
      return activeTab !== 'products';
    }
  }, [business?.slug, prodQuery, prodCategory, prodSort, prodOnSale, prodPage, activeTab, featuredProducts.length]);

  const handleLoadMoreReviews = async () => {
    if (!business || loadingMoreReviews || reviewsPage >= reviewsTotalPages) return;
    setLoadingMoreReviews(true);
    const nextPage = reviewsPage + 1;
    const res = await api.getReviewsByBusiness(business._id, {
      limit: REVIEWS_PER_PAGE,
      page: nextPage,
    });
    if (res.success && Array.isArray(res.data)) {
      setReviews(prev => [...prev, ...res.data]);
      setReviewsPage(nextPage);
    }
    setLoadingMoreReviews(false);
  };

  const toggleFavorite = async () => {
    if (!business) return;
    if (!user) {
      setFavoriteFeedback('Please sign in to save this business.');
      setTimeout(() => setFavoriteFeedback(null), 3500);
      return;
    }

    if (isFavorited) {
      await api.removeFavorite(business._id);
      setIsFavorited(false);
      setFavoriteFeedback('Removed from saved stores');
    } else {
      await api.addFavorite(business._id);
      setIsFavorited(true);
      setFavoriteFeedback('Saved to your stores');
    }
    setTimeout(() => setFavoriteFeedback(null), 2500);
  };

  const copyStoreLink = () => {
    if (!business) return;
    const canonicalUrl = `${window.location.origin}/store/${business.slug}`;
    navigator.clipboard.writeText(canonicalUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleEnquireService = (service: Service) => {
    setPrefillMessage(
      `Hello! I would like to enquire about scheduling "${service.name}" (${formatCurrency(service.price)}, approx. ${service.duration}). Could you let me know available times?`
    );
    setIsContactOpen(true);
  };

  const refreshReviews = async () => {
    if (!business) return;
    const [revRes, bizRes] = await Promise.all([
      api.getReviewsByBusiness(business._id, { limit: REVIEWS_PER_PAGE, page: 1 }),
      api.getBusinessBySlug(business.slug),
    ]);
    if (revRes.success && Array.isArray(revRes.data)) {
      setReviews(revRes.data);
      setReviewsTotal(Number(revRes.total ?? revRes.data.length));
      setReviewsTotalPages(Number(revRes.totalPages ?? 1));
      setReviewsPage(1);
    }
    if (bizRes.success && bizRes.data) {
      setBusiness(bizRes.data);
    }
  };

  // Loading Skeleton (prevents layout shift while loading)
  if (storeLoading) {
    return (
      <div className="pb-20 animate-pulse">
        <div className="h-64 sm:h-80 md:h-96 w-full bg-neutral-200 dark:bg-neutral-800" />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-20 sm:-mt-24 relative z-10">
          <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 p-6 sm:p-8 shadow-xl space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-neutral-200 dark:bg-neutral-800 shrink-0" />
                <div className="space-y-2.5">
                  <div className="h-3 w-32 bg-neutral-200 dark:bg-neutral-800 rounded" />
                  <div className="h-7 w-56 bg-neutral-200 dark:bg-neutral-800 rounded" />
                  <div className="h-4 w-72 bg-neutral-200 dark:bg-neutral-800 rounded" />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="h-9 w-20 rounded-xl bg-neutral-200 dark:bg-neutral-800" />
                <div className="h-9 w-24 rounded-xl bg-neutral-200 dark:bg-neutral-800" />
              </div>
            </div>
            <div className="flex gap-3 pt-4 border-t border-neutral-100 dark:border-neutral-800">
              {[1, 2, 3, 4, 5].map(i => (
                <div key={i} className="h-9 w-24 rounded-xl bg-neutral-200 dark:bg-neutral-800" />
              ))}
            </div>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8 grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 h-64 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
          <div className="h-64 rounded-2xl bg-neutral-200 dark:bg-neutral-800" />
        </div>
      </div>
    );
  }

  if (loadStatus === 'error') {
    return (
      <div className="max-w-xl mx-auto py-20 px-4 text-center space-y-4">
        <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-neutral-900 dark:text-white">
          Unable to Load Storefront
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500">
          {loadErrorMessage || 'A network error occurred while opening this storefront.'}
        </p>
        <div className="flex justify-center gap-3">
          <button
            type="button"
            onClick={loadStorefront}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-amber-500 text-black font-bold text-xs cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Try Again
          </button>
          <Link
            to="/businesses"
            className="px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
          >
            Explore Stores
          </Link>
        </div>
      </div>
    );
  }

  if (loadStatus === 'not_found' || !business) {
    return (
      <div className="max-w-2xl mx-auto py-20 px-4 text-center space-y-4">
        <h1 className="text-2xl font-black text-neutral-900 dark:text-white">
          Business Storefront Not Found
        </h1>
        <p className="text-xs sm:text-sm text-neutral-500 max-w-md mx-auto">
          The requested storefront link does not exist, has not been approved yet, or is currently unavailable.
        </p>
        <div className="flex flex-wrap justify-center gap-3 pt-1">
          <Link
            to="/businesses"
            className="inline-block px-5 py-2.5 rounded-xl bg-amber-500 text-black font-bold text-xs"
          >
            Explore Approved Stores
          </Link>
          <Link
            to="/products"
            className="inline-block px-5 py-2.5 rounded-xl border border-neutral-300 dark:border-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200"
          >
            Browse All Products
          </Link>
        </div>
      </div>
    );
  }

  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const currentDay = days[new Date().getDay()] as keyof typeof business.openingHours;
  const hasOpeningHours = Boolean(business.openingHours && Object.keys(business.openingHours).length > 0);
  const hasReviews = (business.reviewCount || 0) > 0 && (business.rating || 0) > 0;
  const addressVisiblePublicly = business.contactVisibility?.showAddress !== false && Boolean(business.address);
  const formattedPublicLocation = [
    addressVisiblePublicly ? business.address : '',
    business.city,
    business.state,
    addressVisiblePublicly ? business.postalCode : '',
    business.country,
  ]
    .filter(Boolean)
    .join(', ');

  const validWebsiteUrl =
    business.website && /^https?:\/\//i.test(business.website.trim())
      ? business.website.trim()
      : '';

  const ratingCounts = [5, 4, 3, 2, 1].map(stars => {
    const count = reviews.filter(r => r.rating === stars).length;
    return {
      stars,
      count,
      percentage: reviews.length > 0 ? (count / reviews.length) * 100 : 0,
    };
  });

  const navTabs: Array<{ id: StoreTab; label: string; show: boolean }> = [
    { id: 'overview', label: 'Overview', show: true },
    { id: 'products', label: `Products (${catalogTotal || featuredProducts.length})`, show: true },
    { id: 'categories', label: `Categories (${storeCategories.length})`, show: storeCategories.length > 0 },
    { id: 'offers', label: `Offers (${offers.length})`, show: offers.length > 0 || activeTab === 'offers' },
    { id: 'services', label: `Services (${services.length})`, show: services.length > 0 || activeTab === 'services' },
    { id: 'reviews', label: `Reviews (${reviewsTotal})`, show: true },
    { id: 'about', label: 'About & Policies', show: true },
  ];

  const hasCustomPolicies = Boolean(
    business.pickupInstructions ||
      business.deliveryInstructions ||
      business.policies?.returnPolicy ||
      business.policies?.cancellationPolicy ||
      business.policies?.deliveryInfo
  );
  const pickupInstructionsText = getVerifiedPickupInstructions(business);
  const deliveryInstructionsText = getVerifiedDeliveryInstructions(business);
  const todayHoursSummary = getTodayOpeningHoursLabel(business.openingHours);

  return (
    <div className="pb-20">
      {/* Store Banner */}
      <div className="relative h-64 sm:h-80 md:h-96 w-full bg-neutral-900 overflow-hidden">
        <ImageWithFallback
          src={business.coverImage}
          alt={`${business.name} storefront banner`}
          category={business.category}
          className="w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
      </div>

      {/* Storefront Header Card */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 -mt-20 sm:-mt-24 relative z-10">
        <div className="rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 sm:p-8 shadow-xl">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            {/* Logo & Identity */}
            <div className="flex items-start sm:items-center gap-4 sm:gap-5">
              <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden bg-neutral-100 dark:bg-neutral-800 border-2 border-white dark:border-neutral-900 shadow-md shrink-0">
                <ImageWithFallback
                  src={business.logo}
                  alt={`${business.name} logo`}
                  category={business.category}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                  <Link
                    to={`/categories/${slugifyCategory(business.category)}`}
                    className="font-semibold text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    {business.category}
                  </Link>
                  {hasOpeningHours && typeof business.isOpen === 'boolean' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`inline-flex items-center gap-1 font-semibold ${
                          business.isOpen
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-neutral-400'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            business.isOpen ? 'bg-emerald-500' : 'bg-neutral-400'
                          }`}
                        />
                        {business.isOpen ? 'Open Now' : 'Closed Now'}
                      </span>
                    </>
                  )}
                </div>

                <h1 className="text-2xl sm:text-3xl font-black text-neutral-900 dark:text-white tracking-tight">
                  {business.name}
                </h1>

                {business.tagline && (
                  <p className="text-xs sm:text-sm text-neutral-500 max-w-2xl">
                    {business.tagline}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-xs text-neutral-500">
                  {hasReviews ? (
                    <RatingStars rating={business.rating} reviewCount={business.reviewCount} size="sm" />
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 text-[11px] font-semibold">
                      <ShieldCheck className="w-3 h-3" /> Verified Store
                    </span>
                  )}

                  {formattedPublicLocation && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="truncate max-w-xs sm:max-w-md">{formattedPublicLocation}</span>
                      </span>
                    </>
                  )}
                </div>

                {/* Genuine Fulfillment Badges */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
                  {business.pickupAvailable && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 text-[11px] font-medium">
                      <ShoppingBag className="w-3 h-3 text-amber-500" />
                      In-Store Pickup
                    </span>
                  )}
                  {business.deliveryAvailable && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 text-[11px] font-medium">
                      <Truck className="w-3 h-3 text-emerald-500" />
                      Local Delivery
                    </span>
                  )}
                  {typeof business.minOrderAmount === 'number' && business.minOrderAmount > 0 && (
                    <span className="px-2.5 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 text-[11px] font-medium">
                      Min. Order {formatCurrency(business.minOrderAmount, { maximumFractionDigits: 0 })}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Quick Action Controls (Respecting Public Visibility) */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {business.phone && (
                <a
                  href={`tel:${business.phone}`}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5 text-amber-500" /> Call
                </a>
              )}

              {validWebsiteUrl && (
                <a
                  href={validWebsiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors"
                >
                  <Globe className="w-3.5 h-3.5 text-amber-500" /> Website
                </a>
              )}

              {addressVisiblePublicly && (
                <button
                  type="button"
                  onClick={() => openDrivingDirections(business)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5 text-amber-500" /> Directions
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setPrefillMessage('');
                  setIsContactOpen(true);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5 text-amber-500" /> Contact
              </button>

              <button
                type="button"
                onClick={toggleFavorite}
                className={`p-2 rounded-xl border transition-colors cursor-pointer ${
                  isFavorited
                    ? 'bg-rose-50 border-rose-200 text-rose-600 dark:bg-rose-950/30 dark:border-rose-800'
                    : 'bg-white dark:bg-neutral-900 border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                }`}
                title="Save storefront"
                aria-label="Save storefront to favorites"
              >
                <Heart className={`w-4 h-4 ${isFavorited ? 'fill-rose-500' : ''}`} />
              </button>

              <button
                type="button"
                onClick={copyStoreLink}
                className="p-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-neutral-900 dark:hover:text-white transition-colors cursor-pointer"
                title="Copy storefront URL"
                aria-label="Share storefront link"
              >
                {copiedLink ? <Check className="w-4 h-4 text-emerald-500" /> : <Share2 className="w-4 h-4" />}
              </button>

              {favoriteFeedback && (
                <div className="w-full sm:w-auto text-center px-3 py-1.5 rounded-lg bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 text-[11px] font-semibold shadow-sm">
                  {favoriteFeedback}
                </div>
              )}
            </div>
          </div>

          {/* Storefront Navigation Tabs */}
          <nav
            aria-label="Storefront sections"
            className="flex items-center gap-2 mt-7 pt-4 border-t border-neutral-100 dark:border-neutral-800 overflow-x-auto scrollbar-none"
          >
            {navTabs
              .filter(t => t.show)
              .map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => updateSearchState({ tab: tab.id === 'overview' ? null : tab.id })}
                  aria-current={activeTab === tab.id ? 'page' : undefined}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-amber-500 text-neutral-950 font-bold shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
          </nav>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-8">
        {/* OVERVIEW TAB */}
        {activeTab === 'overview' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="lg:col-span-2 space-y-8">
              {/* Business Profile Overview */}
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-3">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                  About {business.name}
                </h2>
                {business.description ? (
                  <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed whitespace-pre-line">
                    {business.description}
                  </p>
                ) : (
                  <p className="text-xs text-neutral-500 italic">
                    This verified merchant has not added a detailed business bio yet.
                  </p>
                )}
              </div>

              {/* Active Offers */}
              {offers.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                      <Tag className="w-4 h-4 text-amber-500" /> Active Store Offers
                    </h2>
                    <button
                      type="button"
                      onClick={() => updateSearchState({ tab: 'offers' })}
                      className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      View all ({offers.length})
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {offers.slice(0, 4).map(off => (
                      <OfferCard key={off._id} offer={off} />
                    ))}
                  </div>
                </div>
              )}

              {/* Store Products Highlight */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-neutral-900 dark:text-white">
                    Featured Products
                  </h2>
                  {featuredProducts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => updateSearchState({ tab: 'products' })}
                      className="text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      Browse full catalog ({catalogTotal || featuredProducts.length})
                    </button>
                  )}
                </div>

                {featuredProducts.length === 0 ? (
                  <div className="py-12 text-center rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
                    This storefront currently has no active in-stock products listed.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {featuredProducts.slice(0, 4).map(prod => (
                      <ProductCard
                        key={prod._id}
                        product={prod}
                        businessName={business.name}
                        businessSlug={business.slug}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Sidebar: Delivery Checker, Opening Hours & Location Map */}
            <div className="space-y-6">
              <StorefrontDeliveryChecker business={business} />

              {hasOpeningHours && (
                <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
                  <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-500" /> Operating Hours
                  </h2>
                  <div className="space-y-2 text-xs divide-y divide-neutral-100 dark:divide-neutral-800">
                    {Object.entries(business.openingHours).map(([day, hours]) => {
                      if (!hours) return null;
                      const isToday = day === currentDay;
                      return (
                        <div
                          key={day}
                          className={`pt-2 flex items-center justify-between ${
                            isToday
                              ? 'font-bold text-amber-600 dark:text-amber-400'
                              : 'text-neutral-600 dark:text-neutral-400'
                          }`}
                        >
                          <span className="capitalize">
                            {day} {isToday && '(Today)'}
                          </span>
                          <span>
                            {hours.isClosed ? 'Closed' : `${hours.open} – ${hours.close}`}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-amber-500" /> Store Location
                </h2>
                {addressVisiblePublicly ? (
                  <>
                    <p className="text-xs text-neutral-600 dark:text-neutral-400">
                      {formattedPublicLocation}
                    </p>
                    <div className="rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800">
                      <MapViewer singleBusiness={business} height="220px" zoom={15} />
                    </div>
                    <button
                      type="button"
                      onClick={() => openDrivingDirections(business)}
                      className="w-full py-2.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      <Navigation className="w-3.5 h-3.5" /> Open Driving Directions
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-neutral-500 leading-relaxed">
                    Operating in{' '}
                    <strong className="text-neutral-700 dark:text-neutral-200">
                      {[business.city, business.state, business.country].filter(Boolean).join(', ')}
                    </strong>
                    . Exact street address is kept private by the merchant. Use Contact for inquiries.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* PRODUCTS TAB (Category filter, search, sorting, pagination) */}
        {activeTab === 'products' && (
          <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
                  {business.name} Catalog
                </h2>
                <p className="text-xs text-neutral-500">
                  {catalogTotal === 1
                    ? '1 available product found'
                    : `${catalogTotal} available products`}
                  {prodCategory ? ` in ${prodCategory}` : ''}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* In-store keyword search */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
                  <input
                    type="text"
                    value={prodSearchInput}
                    onChange={e => setProdSearchInput(e.target.value)}
                    placeholder="Search store products..."
                    aria-label="Search store products"
                    className="pl-8 pr-8 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs text-neutral-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-500"
                  />
                  {prodSearchInput && (
                    <button
                      type="button"
                      onClick={() => {
                        setProdSearchInput('');
                        updateSearchState({ pq: null }, true);
                      }}
                      aria-label="Clear store search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* On-sale filter toggle */}
                <button
                  type="button"
                  onClick={() => updateSearchState({ ponSale: prodOnSale ? null : 'true' }, true)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer flex items-center gap-1 ${
                    prodOnSale
                      ? 'bg-amber-500 text-neutral-950 border-amber-500 font-bold'
                      : 'bg-white dark:bg-neutral-900 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  <Tag className="w-3 h-3" /> Deals Only
                </button>

                {/* Sort dropdown */}
                <select
                  value={prodSort}
                  onChange={e => updateSearchState({ psort: e.target.value === 'recent' ? null : e.target.value }, true)}
                  aria-label="Sort store products"
                  className="px-3 py-2 rounded-xl border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-xs font-semibold text-neutral-800 dark:text-neutral-200 focus:outline-hidden focus:ring-2 focus:ring-amber-500 cursor-pointer"
                >
                  <option value="recent">Newest First</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="popular">Most Popular</option>
                </select>
              </div>
            </div>

            {/* Store Category Filter Pills */}
            {storeCategories.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
                <button
                  type="button"
                  onClick={() => updateSearchState({ pcat: null }, true)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    !prodCategory
                      ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-950'
                      : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-amber-500'
                  }`}
                >
                  All Store Items
                </button>
                {storeCategories.map(cat => {
                  const active = prodCategory.toLowerCase() === cat.toLowerCase();
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => updateSearchState({ pcat: active ? null : cat }, true)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500 text-neutral-950 font-bold'
                          : 'bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-amber-500'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
            )}

            {catalogLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
                {[1, 2, 3, 4].map(i => (
                  <div key={i} className="h-72 rounded-2xl bg-neutral-200 dark:bg-neutral-800 animate-pulse" />
                ))}
              </div>
            ) : catalogProducts.length === 0 ? (
              <div className="py-16 text-center space-y-3 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8">
                <PackageSearch className="w-9 h-9 mx-auto text-neutral-400" />
                <h3 className="font-bold text-base text-neutral-900 dark:text-white">
                  No matching active products
                </h3>
                <p className="text-xs text-neutral-500 max-w-md mx-auto">
                  {prodQuery || prodCategory || prodOnSale
                    ? 'Try clearing your current search or category filters inside this storefront.'
                    : 'This business does not have any active in-stock products published right now.'}
                </p>
                {(prodQuery || prodCategory || prodOnSale) && (
                  <button
                    type="button"
                    onClick={() => {
                      setProdSearchInput('');
                      updateSearchState({ pq: null, pcat: null, ponSale: null, psort: null }, true);
                    }}
                    className="px-4 py-2 rounded-xl bg-amber-500 text-neutral-950 text-xs font-bold cursor-pointer"
                  >
                    Clear Store Filters
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6">
                  {catalogProducts.map(prod => (
                    <ProductCard
                      key={prod._id}
                      product={prod}
                      businessName={business.name}
                      businessSlug={business.slug}
                    />
                  ))}
                </div>

                {catalogTotalPages > 1 && (
                  <div className="pt-4 flex items-center justify-between border-t border-neutral-200/80 dark:border-neutral-800">
                    <span className="text-xs text-neutral-500">
                      Page <strong>{prodPage}</strong> of <strong>{catalogTotalPages}</strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={prodPage <= 1}
                        onClick={() => updateSearchState({ ppage: prodPage > 2 ? String(prodPage - 1) : null })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Prev
                      </button>
                      <button
                        type="button"
                        disabled={prodPage >= catalogTotalPages}
                        onClick={() => updateSearchState({ ppage: String(prodPage + 1) })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                      >
                        Next <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* CATEGORIES TAB */}
        {activeTab === 'categories' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-amber-500" /> Categories at {business.name}
              </h2>
              <p className="text-xs text-neutral-500">
                Browse this store’s catalog grouped by category
              </p>
            </div>

            {storeCategories.length === 0 ? (
              <div className="py-16 text-center text-neutral-500 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 text-xs">
                No product categories available yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {storeCategories.map(cat => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => updateSearchState({ tab: 'products', pcat: cat, ppage: null })}
                    className="p-5 rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 hover:border-amber-500/70 text-left flex items-center justify-between transition-all cursor-pointer group"
                  >
                    <div>
                      <h3 className="font-bold text-sm text-neutral-900 dark:text-white group-hover:text-amber-600 dark:group-hover:text-amber-400">
                        {cat}
                      </h3>
                      <p className="text-xs text-neutral-500 mt-0.5">
                        View items in this section
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-400 group-hover:text-amber-500" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* SERVICES TAB */}
        {activeTab === 'services' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
                Available Services
              </h2>
              <p className="text-xs text-neutral-500">
                Book diagnostics, consultations, or in-store appointments directly with {business.name}
              </p>
            </div>

            {services.length === 0 ? (
              <div className="py-16 text-center text-neutral-500 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 text-xs">
                No services listed for this store.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {services.map(serv => (
                  <ServiceCard
                    key={serv._id}
                    service={serv}
                    onEnquire={handleEnquireService}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* OFFERS TAB */}
        {activeTab === 'offers' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-xl font-bold text-neutral-900 dark:text-white">
                Store Promotions &amp; Coupons
              </h2>
              <p className="text-xs text-neutral-500">
                Valid active offers and coupon codes provided by {business.name}
              </p>
            </div>

            {offers.length === 0 ? (
              <div className="py-16 text-center text-neutral-500 rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-8 text-xs">
                No active promotional offers right now.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {offers.map(off => (
                  <OfferCard key={off._id} offer={off} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* REVIEWS TAB */}
        {activeTab === 'reviews' && (
          <ReviewSection
            mode="business"
            businessId={business._id}
            businessName={business.name}
            onSummaryUpdated={summary => {
              setReviewsTotal(summary.totalReviews);
              setBusiness(prev =>
                prev
                  ? {
                      ...prev,
                      rating: summary.averageRating,
                      reviewCount: summary.totalReviews,
                    }
                  : prev
              );
            }}
          />
        )}

        {/* ABOUT & POLICIES TAB */}
        {activeTab === 'about' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            <div className="space-y-6">
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <Info className="w-4 h-4 text-amber-500" /> Business Details
                </h2>
                {business.description ? (
                  <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed whitespace-pre-line">
                    {business.description}
                  </p>
                ) : (
                  <p className="text-xs text-neutral-500 italic">
                    No extended business bio provided.
                  </p>
                )}

                <div className="pt-4 border-t border-neutral-100 dark:border-neutral-800 space-y-2.5 text-xs">
                  {business.phone && (
                    <div className="flex items-center gap-2.5 text-neutral-700 dark:text-neutral-300">
                      <Phone className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>{business.phone}</span>
                    </div>
                  )}
                  {business.email && (
                    <div className="flex items-center gap-2.5 text-neutral-700 dark:text-neutral-300">
                      <Mail className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>{business.email}</span>
                    </div>
                  )}
                  {validWebsiteUrl && (
                    <div className="flex items-center gap-2.5 text-neutral-700 dark:text-neutral-300">
                      <Globe className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <a
                        href={validWebsiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-amber-600 dark:text-amber-400 hover:underline truncate"
                      >
                        {validWebsiteUrl}
                      </a>
                    </div>
                  )}
                  {formattedPublicLocation && (
                    <div className="flex items-center gap-2.5 text-neutral-700 dark:text-neutral-300">
                      <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>{formattedPublicLocation}</span>
                    </div>
                  )}
                </div>
              </div>

              {hasOpeningHours && (
                <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
                  <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-500" /> Weekly Schedule
                  </h2>
                  <div className="space-y-2 text-xs divide-y divide-neutral-100 dark:divide-neutral-800">
                    {Object.entries(business.openingHours).map(([day, hours]) => {
                      if (!hours) return null;
                      const isToday = day === currentDay;
                      return (
                        <div
                          key={day}
                          className={`pt-2 flex items-center justify-between ${
                            isToday
                              ? 'font-bold text-amber-600 dark:text-amber-400'
                              : 'text-neutral-600 dark:text-neutral-400'
                          }`}
                        >
                          <span className="capitalize">
                            {day} {isToday && '(Today)'}
                          </span>
                          <span>{hours.isClosed ? 'Closed' : `${hours.open} – ${hours.close}`}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-6">
              {/* Fulfillment & Store Policies */}
              <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
                <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-500" /> Fulfillment &amp; Store Policies
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 space-y-1">
                    <span className="text-neutral-500 block">In-Store Pickup</span>
                    <strong className="text-neutral-900 dark:text-white block">
                      {business.pickupAvailable ? 'Available' : 'Not Supported'}
                    </strong>
                    {business.pickupAvailable && formattedPublicLocation && (
                      <span className="block text-[11px] text-neutral-500">
                        Pickup Location: {formattedPublicLocation}
                      </span>
                    )}
                    {business.pickupAvailable && (
                      <span className="block text-[11px] text-neutral-500">
                        Hours ({todayHoursSummary.dayLabel}): {todayHoursSummary.scheduleLabel}
                      </span>
                    )}
                  </div>
                  <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 space-y-1">
                    <span className="text-neutral-500 block">Local Delivery</span>
                    <strong className="text-neutral-900 dark:text-white block">
                      {business.deliveryAvailable ? 'Available' : 'Not Offered'}
                    </strong>
                    {business.deliveryAvailable && formattedPublicLocation && (
                      <span className="block text-[11px] text-neutral-500">
                        Dispatch Location: {formattedPublicLocation}
                      </span>
                    )}
                  </div>
                  {typeof business.minOrderAmount === 'number' && business.minOrderAmount > 0 && (
                    <div className="p-3 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 sm:col-span-2">
                      <span className="text-neutral-500 block">Minimum Order Subtotal</span>
                      <strong className="text-neutral-900 dark:text-white">
                        {formatCurrency(business.minOrderAmount)}
                      </strong>
                    </div>
                  )}
                </div>

                {business.pickupAvailable && pickupInstructionsText && (
                  <div className="p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/70 dark:border-amber-900/40 text-xs space-y-1">
                    <span className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                      <ShoppingBag className="w-3.5 h-3.5 text-amber-500" /> Counter Pickup Instructions
                    </span>
                    <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      {pickupInstructionsText}
                    </p>
                  </div>
                )}

                {business.deliveryAvailable && deliveryInstructionsText && (
                  <div className="p-3 rounded-xl bg-sky-50/70 dark:bg-sky-950/20 border border-sky-200/70 dark:border-sky-900/40 text-xs space-y-1">
                    <span className="font-bold text-neutral-900 dark:text-white flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-amber-500" /> Merchant Delivery Instructions
                    </span>
                    <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                      {deliveryInstructionsText}
                    </p>
                  </div>
                )}

                {business.deliveryAvailable && (deliveryZones.length > 0 || deliveryCoverageConfig) && (
                  <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 space-y-3 text-xs">
                    <StorefrontDeliveryChecker business={business} />
                    <span className="font-bold text-neutral-800 dark:text-neutral-200 flex items-center gap-1.5">
                      <Truck className="w-3.5 h-3.5 text-amber-500" />
                      Active Delivery Coverage &amp; Charges
                    </span>
                    {deliveryZones.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {deliveryZones.map(z => (
                          <div
                            key={z._id}
                            className="p-2.5 rounded-xl bg-neutral-50 dark:bg-neutral-800/50 border border-neutral-200/70 dark:border-neutral-700/60 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <strong className="text-neutral-900 dark:text-white">{z.name}</strong>
                              <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400">
                                {z.pricingType === 'fixed'
                                  ? z.deliveryFee === 0
                                    ? 'FREE'
                                    : formatCurrency(z.deliveryFee)
                                  : `From ${formatCurrency(z.baseFee)}`}
                              </span>
                            </div>
                            <p className="text-[11px] text-neutral-500">
                              {z.zoneType === 'pincode'
                                ? `PINs: ${(z.postalCodes || []).join(', ')}`
                                : z.zoneType === 'locality'
                                  ? `Areas: ${(z.localities || []).join(', ')}`
                                  : `Radius: ${z.minRadiusKm || 0}–${z.radiusKm} km`}
                              {z.freeDeliveryThreshold
                                ? ` · Free >= ${formatCurrency(z.freeDeliveryThreshold)}`
                                : ''}
                            </p>
                            <p className="text-[10px] text-neutral-500 flex items-center gap-1">
                              <Clock className="w-3 h-3 text-amber-500 shrink-0" />
                              {typeof z.estimatedTimeMin === 'number' &&
                              typeof z.estimatedTimeMax === 'number'
                                ? z.estimatedTimeMin === z.estimatedTimeMax
                                  ? `Estimated delivery: ~${z.estimatedTimeMin} mins (approximate)`
                                  : `Estimated delivery: ${z.estimatedTimeMin}–${z.estimatedTimeMax} mins (approximate)`
                                : 'Delivery time estimate not configured'}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : deliveryCoverageConfig ? (
                      <p className="text-[11px] text-neutral-500">
                        {deliveryCoverageConfig.defaultDeliveryFee > 0
                          ? `Standard local delivery charge: ${formatCurrency(deliveryCoverageConfig.defaultDeliveryFee)}`
                          : 'Free local store delivery'}
                        {deliveryCoverageConfig.freeDeliveryThreshold
                          ? ` (Free >= ${formatCurrency(deliveryCoverageConfig.freeDeliveryThreshold)})`
                          : ''}
                      </p>
                    ) : null}
                  </div>
                )}

                {hasCustomPolicies ? (
                  <div className="space-y-3 pt-3 border-t border-neutral-100 dark:border-neutral-800 text-xs">
                    {business.policies?.deliveryInfo && (
                      <div>
                        <span className="font-bold text-neutral-800 dark:text-neutral-200 block">
                          Delivery &amp; Pickup Notes
                        </span>
                        <p className="text-neutral-600 dark:text-neutral-400 mt-0.5 leading-relaxed">
                          {business.policies.deliveryInfo}
                        </p>
                      </div>
                    )}
                    {business.policies?.returnPolicy && (
                      <div>
                        <span className="font-bold text-neutral-800 dark:text-neutral-200 block">
                          Return &amp; Exchange Policy
                        </span>
                        <p className="text-neutral-600 dark:text-neutral-400 mt-0.5 leading-relaxed">
                          {business.policies.returnPolicy}
                        </p>
                      </div>
                    )}
                    {business.policies?.cancellationPolicy && (
                      <div>
                        <span className="font-bold text-neutral-800 dark:text-neutral-200 block">
                          Cancellation Policy
                        </span>
                        <p className="text-neutral-600 dark:text-neutral-400 mt-0.5 leading-relaxed">
                          {business.policies.cancellationPolicy}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-neutral-500 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                    No custom return or cancellation terms published by this merchant. Contact the storefront directly before placing custom orders.
                  </p>
                )}
              </div>

              {addressVisiblePublicly && (
                <div className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 p-6 space-y-4">
                  <h2 className="text-base font-bold text-neutral-900 dark:text-white flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-amber-500" /> Store Map &amp; Directions
                  </h2>
                  <div className="rounded-xl overflow-hidden border border-neutral-200 dark:border-neutral-800">
                    <MapViewer singleBusiness={business} height="240px" zoom={15} />
                  </div>
                  <button
                    type="button"
                    onClick={() => openDrivingDirections(business)}
                    className="w-full py-2.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 font-semibold text-xs flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5" /> Open Driving Directions
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <WriteReviewModal
        isOpen={isWriteReviewOpen}
        onClose={() => setIsWriteReviewOpen(false)}
        businessId={business._id}
        businessName={business.name}
        onReviewSubmitted={refreshReviews}
      />

      <ContactBusinessModal
        isOpen={isContactOpen}
        onClose={() => setIsContactOpen(false)}
        business={business}
        prefillMessage={prefillMessage}
      />
    </div>
  );
};
