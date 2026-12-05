export type UserRole = 'customer' | 'owner' | 'business_owner' | 'admin' | 'superadmin';

export type AddressType = 'Home' | 'Work' | 'Other';

export interface UserAddress {
  _id?: string;
  fullName: string;
  phone: string;
  houseNumber: string;
  street: string;
  area?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  landmark?: string;
  addressType: AddressType;
  label?: string;
  latitude?: number | null;
  longitude?: number | null;
  isDefault?: boolean;
}

export interface OwnedBusinessSummary {
  count: number;
  activeCount: number;
  pendingCount: number;
  underReviewCount?: number;
  changesRequestedCount?: number;
  draftCount?: number;
  suspendedCount: number;
  rejectedCount: number;
  primaryBusinessId: string | null;
  primaryStatus:
    | 'draft'
    | 'pending'
    | 'under_review'
    | 'active'
    | 'changes_requested'
    | 'suspended'
    | 'rejected'
    | 'none';
  businesses: Array<{
    _id: string;
    name: string;
    slug: string;
    status: BusinessStatus;
    statusReason?: string;
  }>;
}

export interface User {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  status?: 'active' | 'suspended' | 'disabled';
  profileImage?: string;
  favorites?: string[];
  addresses?: UserAddress[];
  ownedBusinessesSummary?: OwnedBusinessSummary;
  createdAt: string;
  updatedAt: string;
}

export interface OpeningHourDay {
  open: string;
  close: string;
  isClosed: boolean;
}

export interface OpeningHours {
  monday: OpeningHourDay;
  tuesday: OpeningHourDay;
  wednesday: OpeningHourDay;
  thursday: OpeningHourDay;
  friday: OpeningHourDay;
  saturday: OpeningHourDay;
  sunday: OpeningHourDay;
}

export type BusinessStatus =
  | 'draft'
  | 'pending'
  | 'under_review'
  | 'active'
  | 'changes_requested'
  | 'rejected'
  | 'suspended';

export interface BusinessDocumentMeta {
  _id: string;
  title: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider?: string;
  uploadedAt?: string;
  dataUrl?: string;
}

export interface Business {
  _id: string;
  owner: string;
  name: string;
  slug: string;
  tagline?: string;
  logo?: string;
  coverImage?: string;
  description?: string;
  category: string;
  phone: string;
  email: string;
  website?: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country?: string;
  timezone?: string;
  latitude?: number;
  longitude?: number;
  applicantDetails?: {
    fullName?: string;
    email?: string;
    phone?: string;
  };
  registrationDetails?: {
    registrationNumber?: string;
    licenseType?: string;
    taxId?: string;
  };
  documents?: BusinessDocumentMeta[];
  openingHours: OpeningHours;
  isOpen: boolean;
  status: BusinessStatus;
  statusReason?: string;
  submittedAt?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  statusAudit?: Array<{
    status: string;
    reason?: string;
    changedBy: string;
    changedAt: string;
  }>;
  rating: number;
  reviewCount: number;
  deliveryAvailable?: boolean;
  pickupAvailable?: boolean;
  minOrderAmount?: number;
  minOrderAmountPaise?: number;
  deliveryConfig?: {
    enforceZones?: boolean;
    defaultDeliveryFee?: number;
    freeDeliveryThreshold?: number | null;
    estimatedTimeMin?: number;
    estimatedTimeMax?: number;
  };
  contactVisibility?: {
    showPhone?: boolean;
    showEmail?: boolean;
    showAddress?: boolean;
  };
  policies?: {
    returnPolicy?: string;
    cancellationPolicy?: string;
    deliveryInfo?: string;
  };
  orderCount?: number;
  totalRevenue?: number;
  distanceKm?: number;
  createdAt: string;
  updatedAt: string;
  ownerDetails?: {
    _id?: string;
    name: string;
    email: string;
    phone?: string;
    role?: string;
    status?: string;
  } | null;
}

export interface ProductVariant {
  _id: string;
  name: string;
  sku?: string;
  options: Record<string, string>;
  optionSignature?: string;
  price: number;
  discountPrice?: number | null;
  stock: number;
  images: string[];
  isActive: boolean;
}

export interface Product {
  _id: string;
  business: string;
  name: string;
  shortDescription?: string;
  description?: string;
  brand?: string;
  price: number;
  discountPrice?: number | null;
  category: string;
  categoryId?: string | null;
  images: string[];
  attributes?: Record<string, string>;
  weight?: string;
  dimensions?: string;
  stock: number;
  lowStockThreshold?: number;
  trackInventory?: boolean;
  isAvailable: boolean;
  isDeleted?: boolean;
  deletedAt?: string | null;
  sku?: string;
  tags?: string[];
  hasVariants?: boolean;
  variantAttributes?: string[];
  variants?: ProductVariant[];
  minVariantPrice?: number | null;
  maxVariantPrice?: number | null;
  rating?: number;
  reviewCount?: number;
  businessName?: string;
  businessSlug?: string;
  businessCity?: string;
  businessState?: string;
  businessRating?: number;
  businessReviewCount?: number;
  activeOfferTitle?: string | null;
  activeOfferCode?: string | null;
  effectivePrice?: number;
  soldCount?: number;
  businessInfo?: {
    _id: string;
    name: string;
    slug: string;
    category: string;
    city: string;
    state: string;
    logo?: string;
    rating: number;
    reviewCount: number;
    pickupAvailable?: boolean;
    deliveryAvailable?: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface MerchantProductCounts {
  total: number;
  active: number;
  inactive: number;
  lowStock: number;
  outOfStock: number;
  archived: number;
}

export type InventoryMovementType =
  | 'initial_stock'
  | 'manual_addition'
  | 'manual_reduction'
  | 'inventory_correction'
  | 'order_reservation'
  | 'order_cancellation'
  | 'payment_failure_restock';

export type InventoryStockStatus =
  | 'in_stock'
  | 'low_stock'
  | 'out_of_stock'
  | 'inactive'
  | 'untracked';

export interface InventoryVariantItem {
  _id: string;
  name: string;
  sku: string;
  options: Record<string, string>;
  price: number;
  discountPrice?: number | null;
  stock: number;
  isActive: boolean;
  stockStatus: InventoryStockStatus;
}

export interface InventoryItem {
  _id: string;
  business: string;
  name: string;
  sku: string;
  brand?: string;
  category: string;
  image?: string;
  isAvailable: boolean;
  hasVariants: boolean;
  sourceOfTruth: 'variant' | 'product';
  trackInventory: boolean;
  currentStock: number;
  lowStockThreshold: number;
  stockStatus: InventoryStockStatus;
  variants: InventoryVariantItem[];
  updatedAt: string;
}

export interface InventorySummaryCounts {
  totalProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
  inactive: number;
  untracked: number;
  variantProducts: number;
  totalUnits: number;
}

export interface InventoryMovement {
  _id: string;
  business: string;
  product: string;
  productName: string;
  variantId?: string | null;
  variantName?: string;
  sku?: string;
  movementType: InventoryMovementType;
  quantityDelta: number;
  previousStock: number;
  newStock: number;
  reason?: string;
  orderId?: string | null;
  orderNumber?: string;
  actor: string;
  actorName?: string;
  actorRole: string;
  createdAt: string;
}

export interface InventoryAlertProduct {
  _id: string;
  name: string;
  sku?: string;
  category: string;
  image?: string;
  currentStock: number;
  lowStockThreshold: number;
  hasVariants: boolean;
  lowVariants: Array<{
    _id: string;
    name: string;
    sku?: string;
    stock: number;
  }>;
}

export interface InventoryAlertsData {
  outOfStockItems: InventoryAlertProduct[];
  lowStockItems: InventoryAlertProduct[];
  unreadAlertsCount: number;
}

export interface ProductSearchFacets {
  categories: string[];
  businesses: Array<{ _id: string; name: string; slug: string }>;
  hasRatings: boolean;
  hasOffers: boolean;
  priceRange: { min: number; max: number };
}

export interface ProductSearchSuggestions {
  products: Array<{
    _id: string;
    name: string;
    category: string;
    price: number;
    image?: string;
    businessName?: string;
  }>;
  categories: string[];
  businesses: Array<{ _id: string; name: string; slug: string; city?: string }>;
}

export interface Service {
  _id: string;
  business: string;
  name: string;
  description?: string;
  price: number;
  duration: string;
  category: string;
  isAvailable: boolean;
  image?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Offer {
  _id: string;
  business: string;
  title: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  scope?: 'storewide' | 'products' | 'categories';
  couponCode?: string;
  startDate?: string;
  endDate?: string;
  minimumOrder?: number;
  maximumDiscount?: number | null;
  usageLimit?: number | null;
  perCustomerLimit?: number | null;
  usedCount?: number;
  totalDiscountGiven?: number;
  applicableProducts?: string[];
  applicableCategories?: string[];
  lifecycleStatus?: 'active' | 'scheduled' | 'expired' | 'paused';
  isExhausted?: boolean;
  isCurrentlyValid?: boolean;
  ruleDescription?: string;
  isActive: boolean;
  businessName?: string;
  businessSlug?: string;
  businessCity?: string;
  businessLogo?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface OfferRedemptionItem {
  _id: string;
  offer: string;
  order: string;
  orderNumber: string;
  customerName: string;
  couponCode?: string;
  discountAmount: number;
  subtotalBeforeDiscount: number;
  finalTotal: number;
  createdAt: string;
}

export type OrderStatus =
  | 'Pending'
  | 'Accepted'
  | 'Preparing'
  | 'Ready'
  | 'Out for Delivery'
  | 'Completed'
  | 'Cancelled'
  | 'Rejected';

export interface OrderItem {
  product: string;
  variantId?: string | null;
  variantName?: string;
  variantOptions?: Record<string, string> | null;
  variantSku?: string;
  sku?: string;
  name: string;
  price: number;
  originalPrice?: number;
  lineSubtotal?: number;
  quantity: number;
  image?: string;
}

export interface OrderPricingSnapshot {
  currency: 'INR';
  itemSubtotal: number;
  discountAmount: number;
  deliveryCharge: number;
  taxAmount: number;
  taxConfigured: boolean;
  taxRatePercent: number | null;
  totalAmount: number;
  capturedAt?: string;
}

export interface OrderStatusHistoryEntry {
  previousStatus?: string | null;
  newStatus: string;
  actor: string;
  actorRole: string;
  reason?: string;
  timestamp: string;
}

export interface OrderPaymentHistoryEntry {
  previousStatus?: string | null;
  newStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  actor: string;
  actorRole: string;
  method: string;
  amount: number;
  currency?: string;
  reference?: string;
  reason?: string;
  timestamp: string;
}

export interface OrderSummaryCounts {
  totalOrders: number;
  newOrders: number;
  processingOrders: number;
  readyForPickupOrders: number;
  readyForDeliveryOrders: number;
  outForDeliveryOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  rejectedOrders: number;
}

export type DeliveryZoneType = 'pincode' | 'locality' | 'radius';
export type DeliveryPricingType = 'fixed' | 'distance_based';

export interface DeliveryZone {
  _id: string;
  business: string;
  name: string;
  description?: string;
  zoneType: DeliveryZoneType;
  postalCodes: string[];
  localities: string[];
  minRadiusKm: number;
  radiusKm: number | null;
  centerLatitude?: number | null;
  centerLongitude?: number | null;
  maxDistanceKm?: number | null;
  priority: number;
  pricingType: DeliveryPricingType;
  deliveryFee: number;
  baseFee: number;
  baseDistanceKm: number;
  perKmFee: number;
  additionalFee: number;
  minOrderAmount: number;
  freeDeliveryThreshold: number | null;
  estimatedTimeMin: number;
  estimatedTimeMax: number;
  color?: string;
  isActive: boolean;
  orderCount?: number;
  deliveryFeeTotal?: number;
  canDelete?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface OrderDeliverySnapshot {
  fulfillmentMethod: 'delivery' | 'pickup';
  pricingMode: 'zone_fixed' | 'zone_distance' | 'store_default_free' | 'store_default_fixed' | 'pickup_free';
  zoneId?: string | null;
  zoneName?: string;
  zoneType?: DeliveryZoneType | null;
  matchedBy?: string;
  baseDeliveryFee: number;
  additionalFee: number;
  finalDeliveryFee: number;
  freeDeliveryApplied: boolean;
  freeDeliveryThreshold?: number | null;
  minOrderAmount: number;
  distanceKm?: number | null;
  estimatedTimeMin?: number | null;
  estimatedTimeMax?: number | null;
  estimatedDeliveryTime: string;
  ruleDescription: string;
  capturedAt?: string;
}

export interface DeliveryEvaluation {
  deliverable: boolean;
  deliveryType: 'delivery' | 'pickup';
  businessId: string;
  businessName: string;
  pickupAvailable: boolean;
  deliveryAvailable: boolean;
  isStoreOpenNow: boolean;
  enforceZones: boolean;
  reasonCode: string;
  message: string;
  requiresCoordinatesHint: boolean;
  matchedZone: {
    _id: string;
    name: string;
    zoneType: DeliveryZoneType;
    pricingType: DeliveryPricingType;
    priority: number;
    estimatedDeliveryTime: string;
    minOrderAmount: number;
    freeDeliveryThreshold: number | null;
  } | null;
  matchedBy: string;
  distanceKm: number | null;
  pricingMode: OrderDeliverySnapshot['pricingMode'];
  baseDeliveryFee: number;
  additionalFee: number;
  finalDeliveryFee: number;
  freeDeliveryApplied: boolean;
  freeDeliveryThreshold: number | null;
  amountToFreeDelivery: number | null;
  effectiveMinOrder: number;
  meetsMinOrder: boolean;
  shortfallForMinOrder: number;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  estimatedDeliveryTime: string;
  ruleDescription: string;
  minimumOrder?: CheckoutMinimumOrderStatus;
  snapshot: OrderDeliverySnapshot;
}

export interface Order {
  _id: string;
  orderNumber: string;
  customer: string;
  customerName: string;
  business: string;
  businessName: string;
  items: OrderItem[];
  subtotal: number;
  discount: number;
  taxAmount?: number;
  deliveryFee?: number;
  deliveryZoneId?: string | null;
  deliveryZoneName?: string;
  deliverySnapshot?: OrderDeliverySnapshot | null;
  pricingSnapshot?: OrderPricingSnapshot | null;
  couponCode?: string | null;
  appliedOfferId?: string | null;
  appliedOfferTitle?: string;
  appliedOfferSnapshot?: {
    offerId: string;
    title: string;
    couponCode: string;
    discountType: 'percentage' | 'fixed';
    discountValue: number;
    scope: string;
    minimumOrder: number;
    maximumDiscount: number | null;
    description: string;
  } | null;
  totalAmount: number;
  deliveryType: 'delivery' | 'pickup';
  deliveryAddress?: {
    addressId?: string | null;
    fullName?: string;
    phone?: string;
    addressType?: string;
    label?: string;
    houseNumber?: string;
    street: string;
    area?: string;
    landmark?: string;
    city: string;
    state: string;
    postalCode: string;
    country?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  phone: string;
  notes?: string;
  paymentMethod: 'cod' | 'pay_at_store' | string;
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentReference?: string | null;
  paymentConfirmedBy?: string | null;
  paymentConfirmedAt?: string | null;
  paymentHistory?: OrderPaymentHistoryEntry[];
  orderStatus: OrderStatus;
  statusHistory?: OrderStatusHistoryEntry[];
  inventoryRestored?: boolean;
  inventoryRestoredAt?: string | null;
  inventoryRestoredReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewSummary {
  averageRating: number;
  totalReviews: number;
  verifiedCount: number;
  distribution: Array<{ stars: number; count: number; percentage: number }>;
  serviceAverageRating?: number;
  deliveryAverageRating?: number;
}

export interface ReviewEligibility {
  reviewType: 'business' | 'product';
  canReview: boolean;
  isOwner: boolean;
  reason?: string;
  existingReview: Review | null;
  verifiedPurchaseEligible: boolean;
  qualifyingOrderId?: string | null;
  purchasedVariant?: {
    variantId?: string | null;
    variantName?: string;
    variantOptions?: Record<string, string> | null;
  } | null;
}

export interface ReviewModerationHistoryEntry {
  previousStatus: string;
  newStatus: string;
  category?: string;
  reason?: string;
  moderator: string;
  moderatorRole?: string;
  timestamp: string;
}

export interface Review {
  _id: string;
  reviewType?: 'business' | 'product';
  customer: string;
  customerName: string;
  business: string;
  businessName?: string;
  product?: string | null;
  productName?: string;
  variantId?: string | null;
  variantName?: string;
  variantOptions?: Record<string, string> | null;
  order?: string | null;
  verifiedPurchase?: boolean;
  rating: number;
  customerServiceRating?: number | null;
  deliveryRating?: number | null;
  title?: string;
  comment: string;
  images?: string[];
  helpfulCount?: number;
  helpfulVotedByMe?: boolean;
  reportCount?: number;
  reports?: Array<{
    reporter?: string;
    reporterRole?: string;
    category: string;
    reason: string;
    reportedAt: string;
  }>;
  ownerResponse?: string | null;
  ownerRespondedAt?: string | null;
  ownerResponseEditedAt?: string | null;
  editedAt?: string | null;
  status?: 'published' | 'pending' | 'flagged' | 'rejected' | 'hidden';
  moderationCategory?: string;
  moderationReason?: string;
  moderatedBy?: string;
  moderatedAt?: string | null;
  moderationHistory?: ReviewModerationHistoryEntry[];
  isOwnReview?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Notification {
  _id: string;
  user: string;
  title: string;
  message: string;
  type: 'order' | 'review' | 'offer' | 'message' | 'inventory' | 'account' | 'general' | string;
  isRead: boolean;
  relatedId?: string;
  createdAt: string;
}

export interface Category {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  icon?: string;
  isActive: boolean;
  businessCount?: number;
  productCount?: number;
}

export interface BusinessMessage {
  _id: string;
  business: string;
  customer?: string;
  name: string;
  email: string;
  phone?: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export interface PlatformSetting {
  _id: string;
  key: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowMerchantOnboarding: boolean;
  requireManualBusinessApproval: boolean;
  supportEmail: string;
  defaultCommissionRate?: number | null;
  commissionBasis?: 'order_total' | 'product_subtotal_after_discount';
  payoutProviderConfigured?: boolean;
  payoutProviderName?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface AuditLogEntry {
  _id: string;
  actor: string;
  actorRole: string;
  actorEmail?: string;
  action: string;
  targetType: string;
  targetId?: string;
  details?: Record<string, any>;
  createdAt: string;
}

export type WishlistAvailabilityStatus =
  | 'in_stock'
  | 'out_of_stock'
  | 'unavailable'
  | 'store_unavailable'
  | 'deleted';

export interface WishlistEntry {
  _id: string;
  productId: string;
  addedAt: string;
  exists: boolean;
  isAvailable: boolean;
  isPurchasable: boolean;
  availabilityStatus: WishlistAvailabilityStatus;
  availabilityReason: string;
  product: Product | null;
}

export interface RecentlyViewedEntry {
  _id: string;
  productId: string;
  viewedAt: string;
  product: Product;
}

export type MerchantAnalyticsRange = '7d' | '30d' | '12m';

export type ExtendedAnalyticsRange =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'previous_month'
  | 'custom';

export interface AnalyticsOverviewData {
  businessId: string;
  businessName: string;
  timezone: string;
  dateRange: {
    range: ExtendedAnalyticsRange;
    startDate: string;
    endDate: string;
    daysCount: number;
  };
  definitions: {
    grossSales: string;
    netRevenue: string;
    pendingUnpaidNote: string;
    refundedNote: string;
    averageOrderValue: string;
  };
  overview: {
    totalOrders: number;
    grossSales: number;
    netRevenue: number;
    discountsApplied: number;
    refundedAmount: number;
    refundedOrdersCount: number;
    deliveryFeesCollected: number;
    unpaidCompletedOrdersCount: number;
    unpaidCompletedAmount: number;
    failedPaymentsCount: number;
    cancelledAmount: number;
    paidOrdersCount: number;
    avgOrderValue: number;
    completedOrdersCount: number;
    pendingOrdersCount: number;
    inProgressOrdersCount: number;
    cancelledOrdersCount: number;
    rejectedOrdersCount: number;
    totalProducts: number;
    activeProducts: number;
    inactiveProducts: number;
    inStockProducts: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    totalCustomers: number;
    lifetimeCustomers: number;
    lifetimeOrders: number;
    lifetimeNetRevenue: number;
    averageProductRating: number | null;
    productRatingCount: number;
    storeRating: number;
    storeReviewCount: number;
    totalOffersCreated: number;
    activeOffersCount: number;
    storeViews: number;
    totalServices: number;
    previousPeriodNetRevenue: number;
    previousPeriodOrders: number;
    revenueChangePercent: number | null;
    ordersChangePercent: number | null;
  };
}

export interface RevenueTrendPoint {
  key: string;
  label: string;
  placedOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  paidOrders: number;
  grossSales: number;
  discounts: number;
  refunds: number;
  netRevenue: number;
  deliveryFees: number;
  avgOrderValue: number;
}

export interface RevenueTrendsData {
  businessId: string;
  timezone: string;
  dateRange: { range: ExtendedAnalyticsRange; startDate: string; endDate: string };
  granularity: 'daily' | 'weekly' | 'monthly';
  activeSeries: RevenueTrendPoint[];
  dailySeries: RevenueTrendPoint[];
  weeklySeries: RevenueTrendPoint[];
  monthlySeries: RevenueTrendPoint[];
}

export interface ProductAnalyticsItem {
  productId: string;
  name: string;
  category: string;
  sku: string;
  unitsSold: number;
  ordersCount: number;
  grossRevenue: number;
  netRevenue: number;
  currentStock: number | null;
  stockStatus: string;
  hasVariants: boolean;
  trackedViews: number;
  conversionRate: number | null;
  variants: Array<{
    variantId: string;
    variantName: string;
    sku: string;
    unitsSold: number;
    grossRevenue: number;
    netRevenue: number;
    currentStock: number | null;
  }>;
}

export interface ProductAnalyticsData {
  businessId: string;
  timezone: string;
  dateRange: { range: ExtendedAnalyticsRange; startDate: string; endDate: string };
  categories: string[];
  hasAnyTrackedProductViews: boolean;
  bestSelling: ProductAnalyticsItem[];
  lowestSelling: ProductAnalyticsItem[];
  items: ProductAnalyticsItem[];
  pagination: PaginationMeta;
}

export interface OrderAnalyticsData {
  businessId: string;
  timezone: string;
  dateRange: { range: ExtendedAnalyticsRange; startDate: string; endDate: string };
  summary: {
    totalOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    rejectedOrders: number;
    activeOrders: number;
    paidOrders: number;
    netRevenue: number;
    avgOrderValue: number;
    completionRatePercent: number;
    cancellationRatePercent: number;
  };
  statusDistribution: Array<{ name: string; count: number }>;
  fulfillmentDistribution: Array<{
    type: 'pickup' | 'delivery';
    label: string;
    count: number;
    sharePercent: number;
    completedOrders: number;
    cancelledOrders: number;
    paidOrders: number;
    netRevenue: number;
    deliveryFeesCollected: number;
  }>;
  paymentStatusDistribution: Array<{ status: string; count: number; amount: number }>;
  paymentMethodDistribution: Array<{ method: string; count: number; paidAmount: number }>;
}

export interface CustomerAnalyticsData {
  businessId: string;
  timezone: string;
  dateRange: { range: ExtendedAnalyticsRange; startDate: string; endDate: string };
  summary: {
    totalUniqueCustomers: number;
    newCustomers: number;
    returningCustomers: number;
    lifetimeUniqueCustomers: number;
    lifetimeRepeatCustomers: number;
    repeatPurchaseRatePercent: number;
    avgOrderFrequency: number;
    lifetimeAvgOrderFrequency: number;
  };
  activityChart: Array<{
    key: string;
    date: string;
    newCustomers: number;
    returningCustomers: number;
  }>;
  topCustomers: Array<{
    customerRef: string;
    customerName: string;
    customerType: 'New' | 'Returning';
    ordersCount: number;
    paidOrdersCount: number;
    totalSpend: number;
    lifetimeOrders: number;
    lifetimeSpend: number;
    lastOrderAt: string;
  }>;
  pagination: PaginationMeta;
}

export interface InventoryAnalyticsData {
  businessId: string;
  timezone: string;
  dateRange: { range: ExtendedAnalyticsRange; startDate: string; endDate: string };
  sourceOfTruthNote: string;
  summary: {
    totalProducts: number;
    activeProducts: number;
    inactiveProducts: number;
    inStockProducts: number;
    lowStockProducts: number;
    outOfStockProducts: number;
    untrackedProducts: number;
    totalStockUnits: number;
  };
  lowStockItems: Array<any>;
  outOfStockItems: Array<any>;
  movementSummary: Array<{
    movementType: string;
    count: number;
    totalQuantityDelta: number;
  }>;
  fastMovingProducts: Array<{
    productId: string;
    name: string;
    category: string;
    sku: string;
    currentStock: number | null;
    stockStatus: string;
    unitsSold: number;
    salesValue: number;
  }>;
  slowMovingProducts: Array<{
    productId: string;
    name: string;
    category: string;
    sku: string;
    currentStock: number | null;
    stockStatus: string;
    unitsSold: number;
    salesValue: number;
  }>;
}

export interface OfferAnalyticsData {
  businessId: string;
  timezone: string;
  dateRange: { range: ExtendedAnalyticsRange; startDate: string; endDate: string };
  summary: {
    totalOffersCreated: number;
    activeOffersCount: number;
    scheduledOffersCount: number;
    pausedOffersCount: number;
    expiredOffersCount: number;
    successfulRedemptions: number;
    totalDiscountApplied: number;
    promotionalSales: number;
    nonPromotionalSales: number;
    totalStoreNetRevenue: number;
    promotionalSharePercent: number;
  };
  usageTrends: Array<{
    key: string;
    date: string;
    redemptions: number;
    discountAmount: number;
    promotionalSales: number;
  }>;
  offerBreakdown: Array<{
    offerId: string;
    title: string;
    couponCode: string;
    lifecycleStatus: string;
    discountType: string;
    discountValue: number;
    redemptions: number;
    discountAmount: number;
    promotionalSales: number;
  }>;
}

export interface LowStockVariantSummary {
  _id: string;
  name: string;
  sku?: string;
  stock: number;
}

export interface LowStockProductSummary {
  _id: string;
  name: string;
  sku?: string;
  category: string;
  stock: number;
  hasVariants?: boolean;
  isAvailable: boolean;
  lowVariants?: LowStockVariantSummary[];
}

export interface MerchantDashboardAnalytics {
  range: MerchantAnalyticsRange;
  lowStockThreshold: number;
  revenueDefinition: string;
  summary: {
    totalRevenue: number;
    confirmedPaidRevenue: number;
    refundedAmount: number;
    totalOrders: number;
    pendingOrdersCount: number;
    inProgressOrdersCount: number;
    completedOrdersCount: number;
    cancelledOrdersCount: number;
    rejectedOrdersCount: number;
    paidOrdersCount: number;
    refundedOrdersCount: number;
    failedPaymentsCount: number;
    avgOrderValue: number;
    totalProducts: number;
    activeProducts: number;
    inactiveProducts: number;
    outOfStockProducts: number;
    lowStockProducts: number;
    totalServices: number;
    activeOffersCount: number;
    totalCustomers: number;
    rating: number;
    reviewCount: number;
    averageProductRating: number | null;
    productRatingCount: number;
    storeViews: number;
    unreadNotificationsCount: number;
    periodRevenue: number;
    previousPeriodRevenue: number;
    revenueChangePercent: number | null;
    periodOrders: number;
    previousPeriodOrders: number;
    ordersChangePercent: number | null;
  };
  dailyTrends: Array<{
    key: string;
    date: string;
    orders: number;
    totalPlacedOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    revenue: number;
  }>;
  popularProducts: Array<{
    productId: string;
    name: string;
    quantity: number;
    revenue: number;
  }>;
  statusDistribution: Array<{
    name: string;
    count: number;
  }>;
  inventoryAlerts: {
    lowStockThreshold: number;
    lowStockItems: LowStockProductSummary[];
    outOfStockItems: LowStockProductSummary[];
  };
}

export interface PaginationMeta {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface MerchantOrderSummary {
  _id: string;
  orderNumber: string;
  customerName: string;
  business: string;
  businessName: string;
  itemCount: number;
  items: Array<{
    product: string;
    variantId?: string | null;
    variantName?: string;
    name: string;
    price: number;
    quantity: number;
  }>;
  subtotal: number;
  discount: number;
  totalAmount: number;
  deliveryType: 'delivery' | 'pickup';
  paymentMethod: 'cod' | 'pay_at_store';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  orderStatus: OrderStatus;
  createdAt: string;
  updatedAt: string;
}

export type EarningsDateRange =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'previous_month'
  | 'custom'
  | 'all';

export type SettlementStatus =
  | 'pending'
  | 'eligible'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'reversed';

export interface SettlementOrderRef {
  orderId: string;
  orderNumber: string;
  orderDate: string;
  grossEligibleAmount: number;
  refundAmount: number;
  commissionAmount: number;
  deductionAmount: number;
  netMerchantEarnings: number;
}

export interface SettlementDeductionItem {
  label: string;
  amount: number;
  reason?: string;
}

export interface SettlementHistoryEntry {
  previousStatus: SettlementStatus | null;
  newStatus: SettlementStatus;
  actor: string;
  actorRole: string;
  reference?: string;
  reason?: string;
  timestamp: string;
}

export interface SettlementRecord {
  _id: string;
  settlementNumber: string;
  business: string;
  businessName: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  orderIds: string[];
  orderReferences: SettlementOrderRef[];
  grossEligibleSales: number;
  refundsAndReversals: number;
  platformCommission: number;
  otherDeductions: number;
  deductionDetails: SettlementDeductionItem[];
  netSettlementAmount: number;
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  status: SettlementStatus;
  payoutProviderStatus: 'not_configured' | 'manual_reference_only' | 'gateway_verified';
  payoutReference: string;
  initiatedBy: string;
  initiatedAt: string;
  completedBy?: string | null;
  completedAt?: string | null;
  failureReason?: string;
  reversalReason?: string;
  notes?: string;
  statusHistory: SettlementHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface OrderEarningsBreakdownItem {
  orderId: string;
  orderNumber: string;
  orderDate: string;
  orderStatus: string;
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentMethod: string;
  paymentReference: string | null;
  deliveryType: string;
  isCollected: boolean;
  isUnpaidPending: boolean;
  isFailed: boolean;
  isCancelledOrRejected: boolean;
  itemSubtotal: number;
  discounts: number;
  deliveryCharges: number;
  taxes: number;
  orderTotal: number;
  grossEligibleSales: number;
  refundAmount: number;
  refundType: 'none' | 'partial' | 'full';
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  commissionSource: string;
  platformCommission: number;
  otherDeductions: number;
  netMerchantEarnings: number;
  settlementId: string | null;
  settlementStatus: string;
}

export interface MerchantEarningsSummaryData {
  businessId: string;
  businessName: string;
  timezone: string;
  dateRange: {
    range: EarningsDateRange;
    startDate: string | null;
    endDate: string | null;
  };
  commissionConfig: {
    configured: boolean;
    ratePercent: number | null;
    source: string;
    basis: 'order_total' | 'product_subtotal_after_discount';
    statusMessage: string;
  };
  payoutConfig: {
    providerConfigured: boolean;
    providerName: string | null;
    methodStatus: string;
    scheduleLabel: string;
    statusMessage: string;
  };
  formulaDescription: string;
  summary: {
    totalOrdersCount: number;
    placedOrderValue: number;
    eligibleOrdersCount: number;
    grossEligibleSales: number;
    collectedPayments: number;
    refundAmount: number;
    totalPlatformCommission: number;
    otherDeductions: number;
    netMerchantEarnings: number;
    unpaidPendingOrdersCount: number;
    unpaidPendingAmount: number;
    unpaidCompletedOrdersCount: number;
    unpaidCompletedAmount: number;
    failedOrdersCount: number;
    failedOrdersAmount: number;
    cancelledOrdersCount: number;
    cancelledOrdersAmount: number;
  };
  balances: {
    lifetimeGrossEligibleSales: number;
    lifetimeRefunds: number;
    lifetimeCommission: number;
    lifetimeOtherDeductions: number;
    lifetimeNetMerchantEarnings: number;
    availablePayableBalance: number;
    unsettledOrdersCount: number;
    pendingSettlementAmount: number;
    processingSettlementAmount: number;
    settledAmount: number;
    failedSettlementAmount: number;
    reversedSettlementAmount: number;
    totalSettlementsCount: number;
  };
  recentSettlements: SettlementRecord[];
}

export interface EarningsTrendPoint {
  key: string;
  date: string;
  grossEligibleSales: number;
  refundAmount: number;
  platformCommission: number;
  otherDeductions: number;
  netMerchantEarnings: number;
  eligibleOrders: number;
}

export interface MerchantEarningsTrendsData {
  businessId: string;
  timezone: string;
  dateRange: {
    range: string;
    startDate: string;
    endDate: string;
  };
  series: EarningsTrendPoint[];
}

export interface MerchantOrderEarningsData {
  businessId: string;
  timezone: string;
  dateRange: {
    range: string;
    startDate: string | null;
    endDate: string | null;
  };
  totals: {
    grossEligibleSales: number;
    refundAmount: number;
    platformCommission: number;
    otherDeductions: number;
    netMerchantEarnings: number;
  };
  items: OrderEarningsBreakdownItem[];
  pagination: PaginationMeta;
}

export interface CartPriceChangeItem {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  previousUnitPrice: number;
  currentUnitPrice: number;
  direction: 'increased' | 'decreased';
  quantity: number;
}

export interface CartConflictingStore {
  businessId: string;
  businessName: string;
  businessStatus: string;
  isActive: boolean;
  itemCount: number;
  items: Array<{
    productId: string;
    variantId: string | null;
    quantity: number;
    name: string;
    image: string;
  }>;
}

export type CartAvailabilityStatus =
  | 'in_stock'
  | 'limited_stock'
  | 'out_of_stock'
  | 'product_unavailable'
  | 'variant_unavailable'
  | 'exceeds_stock'
  | 'not_found';

export interface CartUnavailableItem {
  key: string;
  productId: string;
  variantId: string | null;
  name?: string;
  variantName?: string;
  reason: 'not_found' | 'unavailable' | 'variant_unavailable' | 'insufficient_stock';
  availabilityStatus?: CartAvailabilityStatus;
  availableStock?: number;
  requestedQuantity?: number;
  message: string;
}

export interface ValidatedCartItem {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  sku: string;
  originalUnitPrice: number;
  unitPrice: number;
  previousUnitPrice: number;
  priceChanged: boolean;
  quantity: number;
  effectiveQuantity: number;
  availableStock: number;
  maxAllowedQuantity?: number;
  trackInventory: boolean;
  isPurchasable?: boolean;
  stockInsufficient: boolean;
  availabilityStatus?: CartAvailabilityStatus;
  availabilityMessage?: string;
  lineSubtotal: number;
  productSnapshot: Product;
  variantSnapshot: ProductVariant | null;
}

export interface CartValidationResult {
  businessId: string;
  businessName: string;
  businessActive: boolean;
  currency: 'INR';
  items: ValidatedCartItem[];
  priceChanges: CartPriceChangeItem[];
  hasPriceChanges: boolean;
  unavailableItems: CartUnavailableItem[];
  hasUnavailableItems: boolean;
  subtotal: number;
  discount: number;
  couponCode: string | null;
  appliedOfferTitle: string | null;
  offerSnapshot: Order['appliedOfferSnapshot'] | null;
  couponRemovedReason: string | null;
  taxAmount: number;
  taxConfigured: boolean;
  taxRatePercent: number | null;
  totalBeforeDelivery: number;
}

export interface CheckoutMinimumOrderStatus {
  requiredMinimumAmount: number;
  requiredMinimumPaise: number;
  businessMinOrderAmount: number;
  zoneMinOrderAmount: number;
  zoneName: string | null;
  merchandiseSubtotal: number;
  discountAmount: number;
  eligibleMerchandiseSubtotal: number;
  eligibleMerchandisePaise: number;
  deliveryChargeExcluded: number;
  meetsMinOrder: boolean;
  shortfallAmount: number;
  shortfallPaise: number;
  hasMinimumOrder: boolean;
  message: string;
}

export interface CheckoutQuoteResult {
  businessId: string;
  businessName: string;
  deliveryType: 'delivery' | 'pickup';
  currency: 'INR';
  items: Array<{
    productId: string;
    variantId: string | null;
    variantName: string;
    variantOptions: Record<string, string> | null;
    variantSku: string;
    sku: string;
    name: string;
    unitPrice: number;
    originalUnitPrice: number;
    quantity: number;
    lineSubtotal: number;
    image: string;
    availableStock: number;
    trackInventory: boolean;
  }>;
  subtotal: number;
  discount: number;
  appliedCoupon: string | null;
  appliedOfferId: string | null;
  appliedOfferTitle: string;
  appliedOfferSnapshot: Order['appliedOfferSnapshot'] | null;
  deliveryFee: number;
  delivery: DeliveryEvaluation;
  minimumOrder?: CheckoutMinimumOrderStatus;
  taxAmount: number;
  taxConfigured: boolean;
  taxRatePercent: number | null;
  totalAmount: number;
  breakdown?: {
    itemSubtotal: number;
    discountAmount: number;
    deliveryCharge: number;
    taxAmount: number;
    finalPayableAmount: number;
  };
  priceChanges: Array<{
    productId: string;
    variantId: string | null;
    name: string;
    variantName: string;
    previousUnitPrice: number;
    currentUnitPrice: number;
    quantity: number;
  }>;
  hasPriceChanges: boolean;
}

export interface MerchantSettlementsData {
  businessId: string;
  timezone: string;
  items: SettlementRecord[];
  pagination: PaginationMeta;
}
