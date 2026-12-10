export type UserRole = 'customer' | 'owner' | 'business_owner' | 'delivery_person' | 'admin' | 'superadmin';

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

export interface UserLegalConsent {
  termsAccepted?: boolean;
  termsVersion?: string;
  privacyAccepted?: boolean;
  privacyVersion?: string;
  acceptedAt?: string | null;
}

export interface User {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  assignedBusiness?: string | null;
  status?: 'active' | 'suspended' | 'disabled';
  profileImage?: string;
  favorites?: string[];
  addresses?: UserAddress[];
  ownedBusinessesSummary?: OwnedBusinessSummary;
  legalConsent?: UserLegalConsent;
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
  deliveryInstructions?: string;
  pickupAvailable?: boolean;
  pickupInstructions?: string;
  minOrderAmount?: number;
  minOrderAmountPaise?: number;
  deliveryConfig?: {
    enforceZones?: boolean;
    defaultDeliveryFee?: number;
    freeDeliveryThreshold?: number | null;
    estimatedTimeMin?: number | null;
    estimatedTimeMax?: number | null;
    thirdPartyDeliveryEnabled?: boolean;
  };
  paymentSettings?: {
    codEnabled?: boolean;
    payAtStoreEnabled?: boolean;
    allowCodWithThirdParty?: boolean;
    maxCodOrderAmount?: number | null;
    codInstructions?: string;
    payAtStoreInstructions?: string;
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
  moderationStatus?: 'approved' | 'pending_review' | 'hidden';
  moderationReason?: string;
  moderatedAt?: string | null;
  categoryIsInactive?: boolean;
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
  ownershipType?: 'merchant' | 'platform' | 'campaign';
  business?: string | null;
  campaign?: string | null;
  campaignTitle?: string | null;
  campaignStatus?: string | null;
  title: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  scope?: 'storewide' | 'products' | 'categories' | 'platform_wide' | 'businesses';
  couponCode?: string;
  startDate?: string;
  endDate?: string;
  minimumOrder?: number;
  maximumDiscount?: number | null;
  usageLimit?: number | null;
  perCustomerLimit?: number | null;
  usedCount?: number;
  totalDiscountGiven?: number;
  applicableBusinesses?: string[];
  applicableProducts?: string[];
  applicableCategories?: string[];
  firstOrderOnly?: boolean;
  newCustomerOnly?: boolean;
  newCustomerWindowDays?: number;
  restoreOnCancel?: boolean;
  restoreOnFullRefund?: boolean;
  isSuspendedByAdmin?: boolean;
  suspendedReason?: string;
  lifecycleStatus?: 'active' | 'scheduled' | 'expired' | 'paused' | 'suspended';
  isExhausted?: boolean;
  isCurrentlyValid?: boolean;
  ruleDescription?: string;
  isActive: boolean;
  businessName?: string | null;
  businessSlug?: string;
  businessCity?: string;
  businessLogo?: string;
  usedByMe?: number;
  remainingUsesForMe?: number | null;
  eligibleForCustomer?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface OfferRedemptionItem {
  _id: string;
  offer: string;
  ownershipType?: 'merchant' | 'platform' | 'campaign';
  order: string;
  orderNumber: string;
  customerName: string;
  couponCode?: string;
  offerTitle?: string;
  discountType?: 'percentage' | 'fixed';
  discountValue?: number;
  discountAmount: number;
  subtotalBeforeDiscount: number;
  finalTotal: number;
  status?: 'active' | 'restored';
  restoredAt?: string | null;
  restoredReason?: string;
  createdAt: string;
}

export type CampaignType =
  | 'festival_promotion'
  | 'seasonal_sale'
  | 'new_customer_offer'
  | 'first_order_discount'
  | 'category_campaign'
  | 'business_campaign'
  | 'limited_time_offer';

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'ended' | 'suspended';

export interface Campaign {
  _id: string;
  slug: string;
  title: string;
  description: string;
  campaignType: CampaignType;
  bannerImage?: string;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
  effectiveStatus?: string;
  suspensionReason?: string;
  targetScope: 'all' | 'businesses' | 'categories' | 'products';
  applicableBusinesses: string[];
  applicableCategories: string[];
  applicableProducts: string[];
  firstOrderOnly: boolean;
  newCustomerOnly: boolean;
  newCustomerWindowDays: number;
  createdByName?: string;
  notifiedLaunchAt?: string | null;
  notifiedEndingSoonAt?: string | null;
  performance?: {
    couponCount: number;
    activeCouponCount: number;
    totalRedemptions: number;
    totalDiscountGiven: number;
    grossOrderValue: number;
  };
  coupons?: Offer[];
  recentRedemptions?: Array<{
    _id: string;
    orderNumber: string;
    customerMasked: string;
    couponCode: string;
    offerTitle: string;
    discountAmount: number;
    subtotalBeforeDiscount: number;
    finalTotal: number;
    status: 'active' | 'restored';
    restoredAt?: string | null;
    createdAt: string;
  }>;
  createdAt: string;
  updatedAt?: string;
}

export interface CustomerAvailableCouponsResponse {
  campaigns: Array<{
    _id: string;
    title: string;
    description: string;
    campaignType: CampaignType;
    bannerImage?: string;
    startDate: string;
    endDate: string;
    targetScope: string;
    firstOrderOnly: boolean;
    newCustomerOnly: boolean;
    couponCodes: Array<{ couponCode: string; title: string; ruleDescription: string }>;
  }>;
  coupons: Offer[];
}

export interface CustomerRedemptionHistoryItem {
  _id: string;
  offerId: string;
  ownershipType: 'merchant' | 'platform' | 'campaign';
  businessId: string;
  businessName: string;
  orderId: string;
  orderNumber: string;
  couponCode: string;
  offerTitle: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  discountAmount: number;
  subtotalBeforeDiscount: number;
  finalTotal: number;
  status: 'active' | 'restored';
  restoredAt?: string | null;
  restoredReason?: string;
  createdAt: string;
}

export interface SuperAdminCampaignsResponse {
  campaigns: Campaign[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: {
    totalCampaigns: number;
    activeCampaigns: number;
    pausedOrSuspendedCampaigns: number;
  };
}

export interface SuperAdminCouponsResponse {
  coupons: Offer[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: {
    totalCoupons: number;
    platformOrCampaignCoupons: number;
    merchantCoupons: number;
    suspendedCoupons: number;
    totalRedemptions: number;
    totalSavings: number;
  };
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
  source?: string;
  reason?: string;
  timestamp: string;
}

export type ThirdPartyBookingStatus =
  | 'not_requested'
  | 'quote_fetched'
  | 'booking_pending'
  | 'booked'
  | 'pickup_assigned'
  | 'picked_up'
  | 'in_transit'
  | 'delayed'
  | 'delivered'
  | 'cancelled'
  | 'failed';

export type DeliveryFailureCategory = 'temporary' | 'final' | 'delayed';

export type DeliveryFailureCode =
  | 'merchant_cannot_fulfil'
  | 'no_delivery_partner'
  | 'third_party_booking_failed'
  | 'provider_cancelled_booking'
  | 'customer_unavailable'
  | 'delivery_attempt_failed'
  | 'delivery_delayed'
  | 'provider_cannot_complete'
  | 'cancelled_before_dispatch';

export type DeliveryFailureStatus =
  | 'none'
  | 'delayed'
  | 'temporary_failure'
  | 'retry_scheduled'
  | 'final_failure'
  | 'cancelled'
  | 'resolved';

export type ProviderCancellationStatus =
  | 'not_applicable'
  | 'accepted'
  | 'pending'
  | 'rejected'
  | 'unavailable';

export interface OrderDeliveryFailure {
  status: DeliveryFailureStatus;
  code: DeliveryFailureCode | null;
  codeLabel?: string;
  category: DeliveryFailureCategory | null;
  reason: string;
  note?: string;
  nextAction: string;
  source?: string;
  attemptCount: number;
  maxAttempts: number;
  retryCount: number;
  maxRetries: number;
  canRetry: boolean;
  requiresManualAction: boolean;
  providerCancellationStatus: ProviderCancellationStatus;
  providerCancellationMessage?: string;
  reportedAt?: string | null;
  lastAttemptAt?: string | null;
  lastRetryAt?: string | null;
  scheduledRetryFor?: string | null;
  resolvedAt?: string | null;
  cancelledAt?: string | null;
  history?: Array<{
    eventType: string;
    code: string;
    category: string;
    statusAfter: string;
    reason?: string;
    timestamp: string;
  }>;
}

export interface DeliveryProviderConfigStatus {
  configured: boolean;
  mode: 'disabled' | 'mock' | 'external';
  environment: 'sandbox' | 'production' | 'unconfigured';
  providerKey: string | null;
  providerLabel: string;
  isMockAdapter: boolean;
  missingEnvVars?: string[];
  setupRequired?: boolean;
  message: string;
}

export interface ThirdPartyQuotePreview {
  available: boolean;
  serviceable: boolean;
  configStatus: DeliveryProviderConfigStatus;
  providerKey?: string | null;
  providerLabel?: string;
  isMockAdapter?: boolean;
  quoteId?: string;
  currency?: 'INR';
  deliveryCharge?: number;
  estimatedTimeMin?: number | null;
  estimatedTimeMax?: number | null;
  estimatedDeliveryTime?: string;
  estimateAvailable?: boolean;
  estimateStatus?: string;
  estimateDisplay?: string;
  estimateDisclaimer?: string;
  isStoreOpenNow?: boolean;
  nextOperatingWindow?: string | null;
  quoteExpiresAt?: string;
  reasonCode?: string;
  message: string;
}

export interface OrderThirdPartyEvent {
  source: 'merchant' | 'provider_poll' | 'provider_webhook' | 'system';
  providerStatus: string;
  normalizedStatus: ThirdPartyBookingStatus;
  mappedOrderStatus?: string | null;
  note?: string;
  timestamp: string;
}

export interface OrderThirdPartyDelivery {
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  status: ThirdPartyBookingStatus;
  quoteId?: string | null;
  quotedCharge?: number | null;
  deliveryCharge?: number | null;
  currency?: 'INR' | string;
  bookingId?: string | null;
  trackingReference?: string | null;
  trackingUrl?: string | null;
  bookingAttemptCount?: number;
  quotedAt?: string | null;
  quoteExpiresAt?: string | null;
  bookedAt?: string | null;
  cancelledAt?: string | null;
  failedAt?: string | null;
  deliveredAt?: string | null;
  lastProviderStatus?: string;
  lastError?: string;
  events?: OrderThirdPartyEvent[];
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

export type PaymentAttemptStatus =
  | 'pending'
  | 'processing'
  | 'authorized'
  | 'successful'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'verification_required';

export interface OrderPaymentAttempt {
  attemptNumber: number;
  receiptReference: string;
  amount: number;
  currency: 'INR';
  status: PaymentAttemptStatus;
  providerMethod?: string;
  failureReason?: string;
  initiatedAt: string;
  expiresAt?: string | null;
  completedAt?: string | null;
}

export interface OrderPaymentGateway {
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  status: PaymentAttemptStatus;
  providerMethod?: string;
  amount: number;
  amountPaise?: number;
  currency: 'INR';
  verifiedAt?: string | null;
  verifiedSource?: string | null;
  reconciliationState?:
  | 'none'
  | 'verification_required'
  | 'paid_after_cancellation'
  | 'amount_mismatch'
  | 'provider_discrepancy';
  reconciliationNote?: string;
  reconciliationUpdatedAt?: string | null;
  attemptCount: number;
  maxAttempts: number;
  lastError?: string;
  activeProviderOrderId?: string | null;
  activeReceiptReference?: string | null;
  activeSessionExpiresAt?: string | null;
  providerOrderId?: string | null;
  providerPaymentId?: string | null;
  attempts?: OrderPaymentAttempt[];
}

export interface PaymentGatewayConfigStatus {
  configured: boolean;
  mode: 'disabled' | 'mock' | 'razorpay';
  environment: 'sandbox' | 'production' | 'unconfigured';
  providerKey: string | null;
  providerLabel: string;
  isMockAdapter: boolean;
  setupRequired: boolean;
  message: string;
}

export interface OnlinePaymentSession {
  idempotentReplay: boolean;
  orderId: string;
  orderNumber: string;
  businessName: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  receiptReference: string;
  providerKey: string;
  providerLabel: string;
  isMockAdapter: boolean;
  checkoutMode: 'mock_modal' | 'razorpay_checkout';
  publicKeyId?: string;
  providerOrderId: string;
  amount: number;
  amountPaise: number;
  currency: 'INR';
  status: PaymentAttemptStatus;
  attemptNumber: number;
  maxAttempts: number;
  expiresAt?: string | null;
}

export interface OrderSummaryCounts {
  totalOrders: number;
  newOrders: number;
  processingOrders: number;
  preparingOrders?: number;
  readyForPickupOrders: number;
  readyForDeliveryOrders: number;
  outForDeliveryOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  rejectedOrders: number;
}

export interface TrackingTimelineStage {
  key: string;
  backendStatus: string;
  label: string;
  state: 'completed' | 'current' | 'pending' | 'skipped' | 'cancelled' | 'rejected';
  timestamp: string | null;
  actorRole: string | null;
  source: string | null;
  note: string;
  otpVerified?: boolean;
}

export interface OrderTrackingPayload {
  orderId: string;
  _id: string;
  orderNumber: string;
  deliveryType: 'delivery' | 'pickup';
  deliveryFulfillmentMode?: 'merchant' | 'third_party' | null;
  orderStatus: OrderStatus;
  isTerminal: boolean;
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentMethod: string;
  business: {
    _id: string;
    name: string;
    phone?: string;
  };
  customerName?: string;
  phone?: string;
  items: Array<{
    product: string;
    variantId?: string | null;
    variantName?: string;
    variantOptions?: Record<string, string> | null;
    name: string;
    price: number;
    quantity: number;
    lineSubtotal: number;
    image?: string;
  }>;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  taxAmount: number;
  totalAmount: number;
  pickupDetails: {
    businessName: string;
    locationLine: string;
    address: string;
    city: string;
    state: string;
    postalCode: string;
    phone: string;
    openingHours?: Record<string, any> | null;
    pickupInstructions: string;
    readyForPickupAt: string | null;
    pickedUpAt: string | null;
    otpVerified: boolean;
    handover?: {
      completedAt: string | null;
      completedByName: string;
      verificationMethod: string;
      otpVerified: boolean;
      note: string;
    } | null;
    pickupOtp?: OrderPickupOtpInfo | null;
  } | null;
  deliveryDetails: {
    deliveryFulfillmentMode: 'merchant' | 'third_party';
    deliveryAddress: {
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
    } | null;
    dispatchLocationLine: string;
    deliveryInstructions: string;
    zoneName: string;
    dispatchedAt: string | null;
    outForDeliveryAt: string | null;
    deliveredAt: string | null;
    handover?: {
      completedAt: string | null;
      completedByName: string;
      note: string;
    } | null;
  } | null;
  assignedDeliveryPerson: {
    deliveryPersonId?: string;
    deliveryPersonName: string;
    deliveryPersonPhone?: string;
    assignedAt?: string | null;
  } | null;
  estimatedDeliveryRange: {
    estimatedTimeMin: number | null;
    estimatedTimeMax: number | null;
    estimatedDeliveryTime: string;
    estimateDisplay: string;
    estimateDisclaimer: string;
    isStoreOpenNow: boolean;
    nextOperatingWindow: string | null;
  } | null;
  thirdPartyDelivery?: OrderThirdPartyDelivery | null;
  deliveryFailure?: OrderDeliveryFailure | null;
  paymentGateway?: OrderPaymentGateway | null;
  liveLocationSupported: boolean;
  cancellationInfo: {
    orderStatus: OrderStatus;
    reason: string;
    cancelledAt: string | null;
    cancelledByRole: string | null;
    requestStatus: CancellationRequestStatus | null;
    requestReason: string;
  } | null;
  timeline: TrackingTimelineStage[];
  statusHistory: OrderStatusHistoryEntry[];
  lastStatusUpdateAt: string;
  createdAt: string | null;
  updatedAt: string | null;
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
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  color?: string;
  isActive: boolean;
  orderCount?: number;
  deliveryFeeTotal?: number;
  canDelete?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface DeliveryPersonnelMember {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  role: 'delivery_person';
  status: 'active' | 'suspended' | 'disabled';
  assignedBusiness: string;
  activeAssignedOrdersCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface OrderDeliveryDispatchSnapshot {
  businessName: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  latitude?: number | null;
  longitude?: number | null;
  deliveryInstructions: string;
  capturedAt?: string;
}

export interface OrderDeliveryAssignmentHistoryEntry {
  previousDeliveryPersonId?: string | null;
  previousDeliveryPersonName?: string;
  deliveryPersonId: string;
  deliveryPersonName: string;
  deliveryPersonPhone?: string;
  assignedBy: string;
  assignedByName?: string;
  assignedByRole: string;
  action: 'assigned' | 'reassigned';
  note?: string;
  assignedAt: string;
}

export interface OrderDeliveryAssignment {
  deliveryPersonId: string;
  deliveryPersonName: string;
  deliveryPersonPhone?: string;
  assignedBy: string;
  assignedByName?: string;
  assignedByRole: string;
  assignedAt: string;
  reassignmentCount?: number;
  history?: OrderDeliveryAssignmentHistoryEntry[];
}

export interface OrderDeliveryHandover {
  completedAt: string;
  completedBy: string;
  completedByName?: string;
  completedByRole: string;
  note?: string;
}

export interface OrderPickupSnapshot {
  businessName: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  phone: string;
  latitude?: number | null;
  longitude?: number | null;
  openingHours?: OpeningHours | null;
  pickupInstructions: string;
  capturedAt?: string;
}

export interface OrderPickupHandover {
  completedAt: string;
  completedBy: string;
  completedByName?: string;
  completedByRole: string;
  verificationMethod: 'merchant_confirmation' | 'otp';
  otpVerified: boolean;
  verifiedAt?: string | null;
  note?: string;
}

export type PickupOtpUiStatus =
  | 'not_generated'
  | 'active'
  | 'expired'
  | 'verified'
  | 'locked';

export interface OrderPickupOtpInfo {
  status: PickupOtpUiStatus;
  generatedAt: string | null;
  expiresAt: string | null;
  usedAt?: string | null;
  verifiedAt?: string | null;
  verifiedBy?: string | null;
  verifiedByName?: string | null;
  verifiedByRole?: string | null;
  attemptCount?: number;
  maxAttempts?: number;
  remainingAttempts?: number;
  lockedUntil?: string | null;
  resendCount?: number;
  maxResends?: number;
  lastResendAt?: string | null;
  nextResendAvailableAt?: string | null;
  delivery?: {
    channel: 'email' | 'sms' | 'in_app';
    status: 'not_configured' | 'sent' | 'failed';
    provider?: string | null;
    destinationHint?: string;
    attemptedAt?: string | null;
    deliveredAt?: string | null;
    error?: string;
  } | null;
}

export interface OrderDeliverySnapshot {
  fulfillmentMethod: 'delivery' | 'pickup';
  pricingMode: 'zone_fixed' | 'zone_distance' | 'store_default_free' | 'store_default_fixed' | 'pickup_free' | 'third_party_quote';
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
  estimateAvailable?: boolean;
  estimateStatus?: 'configured' | 'outside_operating_hours' | 'unconfigured';
  estimateDisplay?: string;
  estimateDisclaimer?: string;
  isStoreOpenNow?: boolean;
  nextOperatingWindow?: string | null;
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
    estimateAvailable?: boolean;
    estimateStatus?: 'configured' | 'outside_operating_hours' | 'unconfigured';
    estimateDisplay?: string;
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
  estimateAvailable: boolean;
  estimateStatus: 'configured' | 'outside_operating_hours' | 'unconfigured';
  estimateDisplay: string;
  estimateDisclaimer: string;
  nextOperatingWindow: string | null;
  ruleDescription: string;
  minimumOrder?: CheckoutMinimumOrderStatus;
  snapshot: OrderDeliverySnapshot;
}

export type CancellationRequestStatus = 'Requested' | 'Approved' | 'Rejected';

export interface CancellationRequestRecord {
  status: CancellationRequestStatus;
  reason: string;
  explanation?: string;
  requestedBy: string;
  requestedAt: string;
  reviewedBy?: string | null;
  reviewedByRole?: string | null;
  reviewedAt?: string | null;
  rejectionReason?: string;
  history?: Array<{
    previousStatus: CancellationRequestStatus | null;
    newStatus: CancellationRequestStatus;
    actor: string;
    actorRole: string;
    reason?: string;
    timestamp: string;
  }>;
}

export type RefundRequestStatus =
  | 'Requested'
  | 'Under Review'
  | 'Approved'
  | 'Rejected'
  | 'Processing'
  | 'Pending'
  | 'Processed'
  | 'Successful'
  | 'Failed'
  | 'Cancelled';

export interface RefundRequestRecord {
  refundId?: string | null;
  refundReference?: string;
  orderReference?: string;
  paymentReference?: string | null;
  status: RefundRequestStatus;
  reason: string;
  explanation?: string;
  merchantNote?: string;
  merchantNoteAt?: string | null;
  merchantNoteBy?: string | null;
  requestedAmount: number;
  approvedAmount?: number | null;
  refundedAmount?: number;
  currency?: 'INR' | string;
  refundType?: 'full' | 'partial';
  isMockAdapter?: boolean;
  providerKey?: string | null;
  requestedBy?: string;
  requestedAt: string;
  underReviewBy?: string | null;
  underReviewAt?: string | null;
  reviewedBy?: string | null;
  reviewedByRole?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string;
  rejectionReason?: string;
  initiatedBy?: string | null;
  initiatedAt?: string | null;
  processedBy?: string | null;
  processedAt?: string | null;
  failedAt?: string | null;
  failureReason?: string;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string;
  providerRefundReference?: string | null;
  providerRefundStatus?: string | null;
  providerTransactionDetails?: Record<string, any> | null;
  history?: Array<{
    previousStatus: RefundRequestStatus | null;
    newStatus: RefundRequestStatus;
    actor?: string;
    actorRole: string;
    amount?: number;
    reason?: string;
    reference?: string;
    timestamp: string;
  }>;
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
  deliveryFulfillmentMode?: 'merchant' | 'third_party' | null;
  thirdPartyDelivery?: OrderThirdPartyDelivery | null;
  deliveryDispatchSnapshot?: OrderDeliveryDispatchSnapshot | null;
  deliveryAssignment?: OrderDeliveryAssignment | null;
  dispatchedAt?: string | null;
  outForDeliveryAt?: string | null;
  deliveredAt?: string | null;
  deliveryHandover?: OrderDeliveryHandover | null;
  pickupSnapshot?: OrderPickupSnapshot | null;
  readyForPickupAt?: string | null;
  pickedUpAt?: string | null;
  pickupHandover?: OrderPickupHandover | null;
  pickupOtp?: OrderPickupOtpInfo | null;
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
  paymentMethod: 'cod' | 'pay_at_store' | 'online' | string;
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentReference?: string | null;
  paymentConfirmedBy?: string | null;
  paymentConfirmedAt?: string | null;
  paymentGateway?: OrderPaymentGateway | null;
  offlinePayment?: {
    paymentMethod: 'cod' | 'pay_at_store';
    collectionStatus:
      | 'pending_collection'
      | 'collection_confirmed'
      | 'failed'
      | 'cancelled'
      | 'refunded';
    outstandingAmount: number;
    collectedAmount: number;
    collectorId?: string | null;
    collectorName?: string;
    collectorRole?: string;
    collectionReference?: string;
    collectionNotes?: string;
    collectedAt?: string | null;
    issueReported?: boolean;
    issueCode?: string;
    issueReason?: string;
    issueReportedBy?: string | null;
    issueReportedByName?: string;
    issueReportedByRole?: string | null;
    issueReportedAt?: string | null;
    history?: Array<{
      eventType:
        | 'created'
        | 'collection_confirmed'
        | 'issue_reported'
        | 'failed'
        | 'cancelled'
        | 'refunded';
      previousStatus: string | null;
      newStatus: string;
      paymentMethod: 'cod' | 'pay_at_store';
      amount: number;
      currency: string;
      actor?: string;
      actorName?: string;
      actorRole: string;
      reference?: string;
      issueCode?: string;
      note?: string;
      timestamp: string;
    }>;
  } | null;
  paymentHistory?: OrderPaymentHistoryEntry[];
  orderStatus: OrderStatus;
  lastStatusUpdateAt?: string | null;
  latestStatusEntry?: OrderStatusHistoryEntry | null;
  statusHistory?: OrderStatusHistoryEntry[];
  inventoryRestored?: boolean;
  inventoryRestoredAt?: string | null;
  inventoryRestoredReason?: string;
  capturedAmount?: number;
  refundedAmount?: number;
  cancellationRequest?: CancellationRequestRecord | null;
  refundRequest?: RefundRequestRecord | null;
  refunds?: RefundRequestRecord[];
  deliveryFailure?: OrderDeliveryFailure | null;
  effectivePaymentStatus?: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  offlineCollectionStatus?: string | null;
  adminNotes?: Array<{
    _id?: string;
    note: string;
    actor: string;
    actorName?: string;
    actorEmail?: string;
    actorRole: string;
    createdAt: string;
  }>;
  investigation?: {
    isEscalated: boolean;
    priority: 'normal' | 'high' | 'critical';
    reason?: string;
    flaggedBy?: string | null;
    flaggedByEmail?: string;
    flaggedAt?: string | null;
    resolvedBy?: string | null;
    resolvedAt?: string | null;
    resolutionNote?: string;
    history?: Array<{
      action: 'escalated' | 'resolved' | 'reopened';
      priority?: 'normal' | 'high' | 'critical';
      reason: string;
      actor: string;
      actorEmail?: string;
      actorRole: string;
      timestamp: string;
    }>;
  } | null;
  productCount?: number;
  itemCount?: number;
  previewImage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReorderAddedItem {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  requestedQuantity: number;
  addedQuantity: number;
  finalCartQuantity: number;
  unitPrice: number;
  previousOrderPrice: number;
  priceChanged: boolean;
}

export interface ReorderUnavailableItem {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  requestedQuantity: number;
  reason: string;
  message: string;
}

export interface ReorderAdjustedItem {
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string;
  requestedQuantity: number;
  addedQuantity: number;
  availableStock: number | null;
  message: string;
}

export interface ReorderResponseData {
  orderId: string;
  orderNumber: string;
  businessId: string;
  businessName: string;
  cart: any;
  addedItems: ReorderAddedItem[];
  adjustedItems: ReorderAdjustedItem[];
  unavailableItems: ReorderUnavailableItem[];
  partialSuccess: boolean;
  allUnavailable: boolean;
  idempotentReplay?: boolean;
  redirectUrl: string;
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
  recipientRole?: 'customer' | 'merchant' | 'admin' | 'superadmin' | 'delivery_person' | 'general' | string;
  title: string;
  message: string;
  type: 'order' | 'review' | 'offer' | 'message' | 'inventory' | 'account' | 'general' | string;
  eventType?: string;
  isRead: boolean;
  relatedId?: string;
  relatedOrder?: string;
  relatedBusiness?: string;
  metadata?: Record<string, any>;
  createdAt: string;
  updatedAt?: string;
}

export interface NotificationsListResponse {
  items: Notification[];
  unreadCount: number;
  pagination: PaginationMeta;
}

export interface UserNotificationPreferences {
  smsTransactionalEnabled: boolean;
  whatsappTransactionalEnabled: boolean;
  smsMarketingOptIn: boolean;
  whatsappMarketingOptIn: boolean;
  inAppMessageAlertsEnabled?: boolean;
  promotionalCampaignOptIn?: boolean;
  consentRecordedAt: string | null;
  consentSource?: string;
  optedOutAt: string | null;
  updatedAt?: string | null;
}

export interface BusinessMessagingPreferences {
  businessId: string;
  smsOrderAlertsEnabled: boolean;
  whatsappOrderAlertsEnabled: boolean;
  preferredPhone: string;
  hasVerifiedStorePhone: boolean;
  storePhoneMasked: string;
  consentRecordedAt: string | null;
  optedOutAt: string | null;
  updatedAt?: string | null;
}

export interface MessagingChannelStatus {
  smsConfigured: boolean;
  smsPlatformEnabled: boolean;
  whatsappConfigured: boolean;
  whatsappPlatformEnabled: boolean;
}

export interface NotificationPreferencesResponse {
  userPreferences: UserNotificationPreferences;
  hasVerifiedPhone: boolean;
  phoneMasked: string;
  channelStatus?: MessagingChannelStatus;
  businessPreferences?: BusinessMessagingPreferences;
}

export interface MessagingDeliveryLogItem {
  _id: string;
  channel: 'sms' | 'whatsapp';
  notificationType: string;
  recipientRole: string;
  recipientPhoneMasked: string;
  relatedOrder?: string;
  relatedBusiness?: string;
  provider: string;
  providerMessageId?: string;
  templateName?: string;
  status:
    | 'queued'
    | 'sent'
    | 'delivered'
    | 'failed'
    | 'undelivered'
    | 'unconfigured_preview'
    | 'opted_out'
    | string;
  attempts: number;
  isPermanentFailure: boolean;
  errorCode?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface Category {
  _id: string;
  name: string;
  slug: string;
  description?: string;
  icon?: string;
  image?: string;
  isActive: boolean;
  businessCount?: number;
  productCount?: number;
  activeProductCount?: number;
  archivedProductCount?: number;
  totalReferencedProducts?: number;
  createdAt?: string;
  updatedAt?: string;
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

export interface OrderConversation {
  _id: string;
  order: string;
  orderNumber: string;
  business: string;
  businessName: string;
  customer: string;
  customerDisplayName: string;
  merchant: string;
  merchantDisplayName: string;
  orderStatusSnapshot: string;
  lastMessagePreview: string;
  lastMessageAt: string | null;
  lastMessageSenderRole: 'customer' | 'merchant' | null;
  unreadCount: number;
  customerUnreadCount: number;
  merchantUnreadCount: number;
  messageCount: number;
  canSend: boolean;
  readOnlyReason: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrderConversationMessageItem {
  _id: string;
  conversation: string;
  order: string;
  business: string;
  sender: string;
  senderRole: 'customer' | 'merchant';
  senderName: string;
  content: string;
  messageType: 'text';
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderConversationsListResponse {
  items: OrderConversation[];
  totalUnreadCount: number;
  pagination: PaginationMeta;
}

export interface OrderMessagesListResponse {
  viewerRole: 'customer' | 'merchant';
  conversation: OrderConversation;
  messages: OrderConversationMessageItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMoreOlder: boolean;
  };
}

export type SupportTicketCategory =
  | 'order_issue'
  | 'payment_issue'
  | 'refund_cancellation'
  | 'delivery_issue'
  | 'product_service'
  | 'account_login'
  | 'merchant_business'
  | 'technical_issue'
  | 'other';

export type SupportTicketPriority = 'low' | 'medium' | 'high' | 'urgent';

export type SupportTicketStatus =
  | 'Open'
  | 'In Progress'
  | 'Waiting for Customer'
  | 'Resolved'
  | 'Closed';

export interface SupportTicketAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy?: string;
  uploadedByName?: string;
  uploadedByRole?: string;
  createdAt: string;
}

export interface SupportTicketStatusHistoryEntry {
  fromStatus: SupportTicketStatus | null;
  toStatus: SupportTicketStatus;
  changedByRole: string;
  changedByName: string;
  reason?: string;
  timestamp: string;
}

export interface SupportTicket {
  _id: string;
  ticketRef: string;
  subject: string;
  description: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  createdBy: string;
  createdByRole: 'customer' | 'merchant';
  creatorDisplayName: string;
  relatedBusiness?: string | null;
  relatedBusinessName?: string;
  relatedOrder?: string | null;
  relatedOrderNumber?: string;
  assignedAdmin?: string | null;
  assignedAdminName?: string;
  assignedAt?: string | null;
  attachments: SupportTicketAttachment[];
  statusHistory: SupportTicketStatusHistoryEntry[];
  publicMessageCount: number;
  internalNoteCount?: number;
  lastActivityAt: string;
  lastPublicReplyAt?: string | null;
  lastPublicReplyRole?: string | null;
  resolvedByName?: string;
  resolvedAt?: string | null;
  resolutionSummary?: string;
  closedByName?: string;
  closedAt?: string | null;
  closedReason?: string;
  reopenCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface SupportTicketMessageItem {
  _id: string;
  ticket: string;
  sender: string;
  senderRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  senderName: string;
  content: string;
  isInternal: boolean;
  attachments: SupportTicketAttachment[];
  createdAt: string;
  updatedAt: string;
}

export interface SupportTicketListResponse {
  items: SupportTicket[];
  pagination: PaginationMeta;
}

export interface SupportTicketMessagesResponse {
  viewerRole: 'customer' | 'merchant' | 'superadmin';
  ticket: SupportTicket;
  messages: SupportTicketMessageItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMoreOlder: boolean;
  };
}

export interface SuperAdminSupportTicketsListResponse {
  summary: {
    totalTickets: number;
    openTickets: number;
    inProgressTickets: number;
    waitingCustomerTickets: number;
    resolvedTickets: number;
    closedTickets: number;
  };
  items: SupportTicket[];
  filterOptions: {
    admins: Array<{ _id: string; name: string; role: string }>;
  };
  pagination: PaginationMeta;
}

export type ReturnRequestReason =
  | 'Damaged product'
  | 'Wrong product received'
  | 'Missing item'
  | 'Product not as described'
  | 'Quality issue'
  | 'Other';

export type ReturnRequestStatus =
  | 'Requested'
  | 'Under Merchant Review'
  | 'Awaiting Customer Information'
  | 'Approved'
  | 'Rejected'
  | 'Return In Transit'
  | 'Returned to Merchant'
  | 'Under Dispute Review'
  | 'Refund Processing'
  | 'Refunded'
  | 'Closed';

export type ReturnRequestPriority = 'low' | 'medium' | 'high' | 'urgent';

export type ReturnResolutionOutcome =
  | 'none'
  | 'approved_refund'
  | 'partial_refund'
  | 'return_and_refund'
  | 'favor_customer'
  | 'favor_merchant'
  | 'rejected'
  | 'closed_no_action';

export interface ReturnRequestItem {
  product: string;
  variantId?: string | null;
  variantName?: string;
  name: string;
  unitPrice: number;
  quantity: number;
  requestedAmount: number;
  image?: string;
}

export interface ReturnAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'private_db';
  uploadedBy: string;
  uploadedByName: string;
  uploadedByRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  createdAt: string;
}

export interface ReturnMessage {
  messageId: string;
  senderId: string;
  senderName: string;
  senderRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  body: string;
  attachmentIds?: string[];
  createdAt: string;
}

export interface ReturnInternalNote {
  noteId: string;
  authorId: string;
  authorName: string;
  authorRole: 'superadmin' | 'admin';
  note: string;
  createdAt: string;
}

export interface ReturnStatusHistoryEntry {
  fromStatus: ReturnRequestStatus | null;
  toStatus: ReturnRequestStatus;
  changedBy: string;
  changedByName: string;
  changedByRole: string;
  reason?: string;
  note?: string;
  timestamp: string;
}

export interface ReturnOrderPaymentSummary {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentMethod: string;
  paymentStatus: string;
  paymentReference?: string | null;
  isOfflinePayment: boolean;
  offlineCollectionStatus?: string | null;
  totalAmount: number;
  subtotal: number;
  discount: number;
  taxAmount: number;
  deliveryFee: number;
  capturedAmount: number;
  refundedAmount: number;
  pendingOrProcessingRefundAmount: number;
  remainingRefundableAmount: number;
  availableToRequestAmount: number;
  refunds: Array<{
    refundId?: string;
    refundReference?: string;
    status: string;
    requestedAmount: number;
    approvedAmount?: number | null;
    refundedAmount?: number;
    providerRefundReference?: string | null;
    failureReason?: string;
    requestedAt: string;
    processedAt?: string | null;
  }>;
}

export interface ReturnRequest {
  _id: string;
  requestRef: string;
  order: string;
  orderNumber: string;
  business: string;
  businessName: string;
  customer: string;
  customerName: string;
  customerEmail?: string;
  merchantOwner: string;
  merchantName: string;
  items: ReturnRequestItem[];
  reason: ReturnRequestReason;
  description: string;
  priority: ReturnRequestPriority;
  status: ReturnRequestStatus;
  eligibleRefundAmount: number;
  approvedRefundAmount?: number | null;
  refundedAmount: number;
  linkedRefundId?: string | null;
  linkedRefundReference?: string | null;
  linkedDisputeId?: string | null;
  linkedDisputeNumber?: string | null;
  disputeRaised: boolean;
  disputeReason?: string;
  disputedAt?: string | null;
  infoRequestedByRole?: 'merchant' | 'superadmin' | 'admin' | null;
  infoRequestMessage?: string;
  infoRequestedAt?: string | null;
  customerLastRespondedAt?: string | null;
  returnTrackingNote?: string;
  inTransitAt?: string | null;
  receivedByMerchantAt?: string | null;
  receivedByMerchantName?: string;
  receivedConditionNote?: string;
  assignedAdmin?: string | null;
  assignedAdminName?: string;
  assignedAt?: string | null;
  resolutionOutcome: ReturnResolutionOutcome;
  resolutionReason?: string;
  resolutionNote?: string;
  resolvedByName?: string;
  resolvedAt?: string | null;
  rejectionReason?: string;
  rejectedByName?: string;
  rejectedByRole?: string;
  rejectedAt?: string | null;
  closedAt?: string | null;
  closedReason?: string;
  attachments: ReturnAttachment[];
  messages: ReturnMessage[];
  internalNotes?: ReturnInternalNote[];
  statusHistory: ReturnStatusHistoryEntry[];
  orderPaymentSummary?: ReturnOrderPaymentSummary | null;
  linkedDispute?: {
    _id: string;
    disputeNumber: string;
    status: string;
    priority: string;
    resolutionOutcome: string;
    resolvedAt?: string | null;
  } | null;
  lastActivityAt: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface ReturnEligibleOrderItem {
  product: string;
  variantId?: string | null;
  variantName?: string;
  name: string;
  image?: string;
  unitPrice: number;
  unitNetRefundEstimate: number;
  orderedQty: number;
  alreadyCommittedQty: number;
  remainingReturnableQty: number;
  returnWindowDays: number;
  returnDeadline?: string | null;
  eligible: boolean;
  ineligibleReason?: string | null;
  activeRequestId?: string | null;
  activeRequestRef?: string | null;
  activeRequestStatus?: string | null;
}

export interface ReturnEligibleOrder {
  _id: string;
  orderNumber: string;
  business: string;
  businessName: string;
  orderStatus: string;
  completedAt?: string | null;
  createdAt: string;
  paymentMethod: string;
  paymentStatus: string;
  totalAmount: number;
  availableRefundBalance: number;
  businessReturnPolicyText?: string;
  hasAnyEligibleItem: boolean;
  items: ReturnEligibleOrderItem[];
}

export interface SuperAdminReturnsListResponse {
  requests: ReturnRequest[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  stats: {
    total: number;
    requested: number;
    underMerchantReview: number;
    awaitingInfo: number;
    approved: number;
    inTransit: number;
    returnedToMerchant: number;
    underDispute: number;
    refundProcessing: number;
    refunded: number;
    rejected: number;
    closed: number;
    escalatedDisputes: number;
  };
}

export interface CartItem {
  product: Product;
  quantity: number;
}

export type CommissionBasisType =
  | 'order_total'
  | 'product_subtotal_after_discount'
  | 'subtotal_minus_discount_plus_tax';

export type CommissionRoundingType = 'half_up' | 'floor' | 'ceil';
export type CommissionRefundPolicyType =
  | 'proportional_reversal'
  | 'full_refund_only'
  | 'no_reversal'
  | 'pending_decision';

export interface PlatformSetting {
  _id: string;
  key: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowMerchantOnboarding: boolean;
  requireManualBusinessApproval: boolean;
  supportEmail: string;
  commissionEnabled?: boolean;
  defaultCommissionRate?: number | null;
  commissionBasis?: CommissionBasisType;
  commissionCurrency?: string;
  commissionRoundingMode?: CommissionRoundingType;
  commissionRefundPolicy?: CommissionRefundPolicyType;
  commissionEffectiveFrom?: string | null;
  scheduledCommissionConfig?: {
    commissionEnabled: boolean;
    defaultCommissionRate: number | null;
    commissionBasis: CommissionBasisType;
    commissionRoundingMode: CommissionRoundingType;
    commissionRefundPolicy: CommissionRefundPolicyType;
    effectiveFrom: string;
    scheduledBy?: string;
    scheduledByEmail?: string;
    scheduledAt?: string;
    reason?: string;
  } | null;
  razorpayRouteEnabled?: boolean;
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
  deliveryFulfillmentMode?: 'merchant' | 'third_party' | null;
  deliveryAssignment?: OrderDeliveryAssignment | null;
  thirdPartyDelivery?: OrderThirdPartyDelivery | null;
  deliveryFailure?: OrderDeliveryFailure | null;
  paymentMethod: 'cod' | 'pay_at_store';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  orderStatus: OrderStatus;
  lastStatusUpdateAt?: string | null;
  latestStatusEntry?: OrderStatusHistoryEntry | null;
  readyForPickupAt?: string | null;
  pickedUpAt?: string | null;
  outForDeliveryAt?: string | null;
  deliveredAt?: string | null;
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
  | 'under_review'
  | 'eligible'
  | 'approved'
  | 'on_hold'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'rejected'
  | 'reversed';

export type SettlementReconciliationStatus =
  | 'not_applicable'
  | 'unreconciled'
  | 'matched'
  | 'amount_mismatch'
  | 'missing_provider_ref'
  | 'duplicate_provider_ref'
  | 'failed_at_provider'
  | 'reversed_at_provider';

export interface SettlementReconciliationHistoryEntry {
  action: string;
  outcome: SettlementReconciliationStatus;
  providerReference?: string;
  expectedAmount?: number;
  providerAmount?: number | null;
  actor: string;
  note: string;
  timestamp: string;
}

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
  currency?: 'INR';
  orderIds: string[];
  commissionRecordIds?: string[];
  orderReferences: SettlementOrderRef[];
  grossEligibleSales: number;
  refundsAndReversals: number;
  platformCommission: number;
  commissionAdjustmentAmount?: number;
  otherDeductions: number;
  deductionDetails: SettlementDeductionItem[];
  netSettlementAmount: number;
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  status: SettlementStatus;
  providerMode?: 'internal_ledger' | 'mock_payout' | 'razorpay_route';
  payoutProviderStatus: 'not_configured' | 'manual_reference_only' | 'gateway_verified';
  payoutReference: string;
  providerPayoutId?: string;
  providerTransferStatus?: string;
  initiatedBy: string;
  initiatedAt: string;
  processedAt?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  rejectedBy?: string | null;
  rejectedAt?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  failureReason?: string;
  rejectionReason?: string;
  holdReason?: string;
  reversalReason?: string;
  notes?: string;
  retryOfSettlementId?: string | null;
  retryCount?: number;
  reconciliation?: {
    status: SettlementReconciliationStatus;
    expectedAmount: number;
    providerReportedAmount?: number | null;
    discrepancyAmount?: number;
    lastCheckedAt?: string | null;
    notes?: string;
    history?: SettlementReconciliationHistoryEntry[];
  };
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
  eligibleCommissionBase?: number;
  refundAmount: number;
  refundType: 'none' | 'partial' | 'full';
  commissionConfigured: boolean;
  commissionEnabled?: boolean;
  commissionRatePercent: number | null;
  commissionSource: string;
  commissionBasis?: CommissionBasisType;
  commissionRefundPolicy?: CommissionRefundPolicyType;
  grossPlatformCommission?: number;
  commissionAdjustment?: number;
  platformCommission: number;
  commissionStatus?:
  | 'pending_payment'
  | 'recorded'
  | 'adjusted'
  | 'reversed'
  | 'pending_config'
  | 'pending_decision'
  | 'disabled'
  | 'external_route';
  currency?: 'INR';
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
    enabled?: boolean;
    ratePercent: number | null;
    source: string;
    basis: CommissionBasisType;
    roundingMode?: CommissionRoundingType;
    refundPolicy?: CommissionRefundPolicyType;
    providerSettlementMode?: 'internal_ledger' | 'razorpay_route';
    razorpayRouteEnabled?: boolean;
    statusMessage: string;
  };
  payoutConfig: {
    providerConfigured: boolean;
    providerName: string | null;
    methodStatus: string;
    linkedAccountStatus?: string;
    scheduleLabel: string;
    statusMessage: string;
  };
  settlementEligibility?: MerchantSettlementEligibility;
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

export interface CommissionConfigHistoryItem {
  scope: 'platform_default' | 'category_rate' | 'business_override';
  targetId?: string | null;
  targetName?: string;
  previousConfig: Record<string, any>;
  newConfig: Record<string, any>;
  effectiveFrom?: string | null;
  changedBy: string;
  changedByEmail?: string;
  changedByRole: string;
  reason?: string;
  timestamp: string;
}

export interface AdminCommissionConfigOverview {
  config: {
    defaultCommissionRate: number | null;
    commissionEnabled: boolean;
    commissionBasis: CommissionBasisType;
    commissionCurrency: string;
    commissionRoundingMode: CommissionRoundingType;
    commissionRefundPolicy: CommissionRefundPolicyType;
    commissionEffectiveFrom?: string | null;
    scheduledCommissionConfig?: PlatformSetting['scheduledCommissionConfig'];
    razorpayRouteEnabled: boolean;
    payoutProviderConfigured: boolean;
    payoutProviderName: string;
    isConfigured: boolean;
    history: CommissionConfigHistoryItem[];
  };
  categories: Array<{
    _id: string;
    name: string;
    slug: string;
    commissionRate: number | null;
    isActive: boolean;
  }>;
  businesses: Array<{
    _id: string;
    name: string;
    category: string;
    commissionRate: number | null;
    settlementConfig?: Record<string, any>;
    approvalStatus: string;
    isActive: boolean;
  }>;
}

export interface AdminCommissionMerchantRow {
  businessId: string;
  businessName: string;
  category: string;
  configuredRate: number | null;
  orderCount: number;
  grossVolume: number;
  eligibleBase: number;
  grossCommission: number;
  commissionReversals: number;
  netCommission: number;
  commissionSettled?: number;
  commissionPendingSettlement?: number;
  refundedAmount: number;
  merchantNetEarnings: number;
  settledPaidAmount: number;
  unsettledPayableBalance: number;
}

export interface AdminCommissionLedgerEntry {
  _id: string;
  ledgerNumber: string;
  orderId: string;
  orderNumber: string;
  businessId: string;
  businessName: string;
  categoryName: string;
  entryType: 'commission' | 'refund_adjustment' | 'cancellation_adjustment' | 'manual_adjustment';
  status: string;
  idempotencyKey: string;
  paymentMethod: string;
  paymentReference: string;
  paymentStatus: 'paid' | 'refunded';
  refundReference: string;
  providerSettlementMode: 'internal_ledger' | 'razorpay_route';
  commissionSource: string;
  commissionBasis: CommissionBasisType;
  roundingMode: CommissionRoundingType;
  commissionRefundPolicy: CommissionRefundPolicyType;
  commissionRatePercent: number | null;
  currency: 'INR';
  grossOrderAmount: number;
  eligibleCommissionBaseAmount: number;
  platformCommissionAmount: number;
  merchantGrossAmount: number;
  merchantNetAmount: number;
  refundAmountAdjusted: number;
  reason: string;
  actor: string;
  actorRole: string;
  calculatedAt: string;
  createdAt: string;
}

export interface PlatformSettlementPolicy {
  configured: boolean;
  minSettlementAmount: number | null;
  settlementFrequency: 'manual' | 'daily' | 'weekly' | 'biweekly' | 'monthly' | null;
  requireOrderCompleted: boolean;
  refundHoldDays: number | null;
  requireMerchantVerified: boolean;
  requireSettlementAccountVerified: boolean;
  settlementProviderMode: 'disabled' | 'mock' | 'razorpay_route';
  razorpayRouteApproved: boolean;
  updatedBy?: string;
  updatedAt?: string | null;
}

export interface PayoutProviderConfigStatus {
  configured: boolean;
  mode: 'disabled' | 'mock' | 'razorpay_route';
  isMockAdapter: boolean;
  hasRazorpayCreds: boolean;
  routeApproved: boolean;
  message: string;
}

export interface SanitizedMerchantSettlementConfig {
  scheduleLabel: string;
  minimumPayoutAmount: number;
  settlementFrequency: string;
  holdPeriodDays: number | null;
  payoutMethodStatus: 'not_configured' | 'pending_verification' | 'verified';
  payoutAccountSummary: string;
  accountHolderName: string;
  maskedAccountNumber: string;
  bankName: string;
  hasLinkedAccount: boolean;
  linkedAccountMasked: string;
  linkedAccountStatus: 'not_configured' | 'pending_verification' | 'verified' | 'rejected';
  routeEligible: boolean;
}

export interface MerchantSettlementEligibility {
  configured: boolean;
  configurationRequired: boolean;
  missingRules: string[];
  providerStatus: PayoutProviderConfigStatus;
  settlementFrequency: string | null;
  minimumSettlementAmount: number | null;
  requireOrderCompleted: boolean;
  refundHoldDays: number | null;
  requireMerchantVerified: boolean;
  requireSettlementAccountVerified: boolean;
  merchantVerified: boolean;
  settlementAccountVerified: boolean;
  linkedAccountVerified: boolean;
  accountSummary: SanitizedMerchantSettlementConfig;
  eligibleOrdersCount: number;
  eligibleAmount: number;
  meetsMinimumThreshold: boolean;
  incompleteOrdersBlockedCount: number;
  holdPeriodBlockedCount: number;
  pendingAdjustmentsBlockedCount: number;
  pendingAdjustmentsAmount: number;
  expectedSettlementDate: string | null;
  isEligibleNow: boolean;
  blockingReasons: string[];
}

export interface AdminMerchantBalanceRow {
  businessId: string;
  businessName: string;
  category: string;
  businessStatus: string;
  grossTransactionAmount: number;
  platformCommission: number;
  refundDeductions: number;
  otherAdjustments: number;
  previouslySettledAmount: number;
  pendingSettlementAmount: number;
  processingSettlementAmount: number;
  failedSettlementAmount: number;
  currentPayableBalance: number;
  lifetimeNetEarnings: number;
  unsettledOrdersCount: number;
  eligibility: MerchantSettlementEligibility;
}

export interface AdminSettlementsDashboardData {
  summary: {
    totalBatches: number;
    pendingOrReviewAmount: number;
    approvedReadyAmount: number;
    processingAmount: number;
    successfulSettledAmount: number;
    failedAmount: number;
    totalMerchantPayableBalance: number;
    mismatchOrAlertCount: number;
  };
  configOverview: {
    policy: PlatformSettlementPolicy;
    providerStatus: PayoutProviderConfigStatus;
  };
  merchantBalances: AdminMerchantBalanceRow[];
  items: SettlementRecord[];
  pagination: PaginationMeta;
}

export interface AdminCommissionDashboardData {
  summary: {
    currency: string;
    orderCount: number;
    grossOrderVolume: number;
    totalEligibleTransactionValue: number;
    grossPlatformCommission: number;
    commissionAdjustmentsReversals: number;
    netPlatformCommissionEarned: number;
    commissionSettled?: number;
    commissionPendingSettlement?: number;
    totalRefundedAmount: number;
    totalMerchantNetEarnings: number;
    settledPayoutTotal: number;
    pendingSettlementTotal: number;
    unsettledMerchantPayable: number;
    unconfiguredOrPendingCount: number;
  };
  config: AdminCommissionConfigOverview['config'];
  categories: AdminCommissionConfigOverview['categories'];
  businesses: AdminCommissionConfigOverview['businesses'];
  byMerchant: AdminCommissionMerchantRow[];
  byDate: Array<{
    date: string;
    orderCount: number;
    eligibleVolume: number;
    grossCommission: number;
    netCommission: number;
    merchantNetEarnings: number;
  }>;
  orders: Array<
    OrderEarningsBreakdownItem & {
      businessId: string;
      businessName: string;
      categoryName: string;
    }
  >;
  ledgerEntries: AdminCommissionLedgerEntry[];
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
  deliveryFulfillmentMode?: 'merchant' | 'third_party' | null;
  thirdPartyQuote?: ThirdPartyQuotePreview | null;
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
  paymentOptions?: {
    online: {
      method: 'online';
      label: string;
      eligible: boolean;
      reasonCode: string | null;
      reason: string;
      dueTiming: string;
      instructions: string;
    };
    cod: {
      method: 'cod';
      label: string;
      eligible: boolean;
      reasonCode: string | null;
      reason: string;
      dueTiming: string;
      instructions: string;
      maxAmount?: number | null;
    };
    pay_at_store: {
      method: 'pay_at_store';
      label: string;
      eligible: boolean;
      reasonCode: string | null;
      reason: string;
      dueTiming: string;
      instructions: string;
    };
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

export interface AdminRefundManagementItem {
  refund: RefundRequestRecord;
  order: {
    _id: string;
    orderNumber: string;
    orderStatus: string;
    paymentMethod: string;
    paymentStatus: string;
    paymentReference: string | null;
    providerPaymentId: string | null;
    providerKey: string | null;
    isMockAdapter: boolean;
    customerName: string;
    businessId: string;
    businessName: string;
    totalAmount: number;
    capturedAmount: number;
    refundedAmount: number;
    remainingRefundableAmount: number;
    createdAt: string;
  };
}

export interface AdminRefundsSummary {
  totalRequests: number;
  pendingReview: number;
  awaitingInitiation: number;
  inProgress: number;
  completed: number;
  failedOrRejected: number;
  totalRefundedAmount: number;
}

export type FinancialDocumentType =
  | 'invoice'
  | 'payment_receipt'
  | 'refund_receipt'
  | 'credit_note';

export interface FinancialDocumentComplianceFlags {
  sellerAddressPresent: boolean;
  sellerTaxIdPresent: boolean;
  taxConfigured: boolean;
  missingFields: string[];
}

export interface FinancialDocumentFinancialSummary {
  itemSubtotal: number;
  discountAmount: number;
  couponCode?: string;
  deliveryCharge: number;
  taxAmount: number;
  taxRatePercent?: number | null;
  totalAmount: number;
  paidAmount: number;
  refundedAmount: number;
  adjustmentAmount?: number;
  netPaidAfterRefunds?: number;
}

export interface FinancialDocumentPaymentSummary {
  paymentMethod: string;
  paymentStatus: string;
  paymentReference?: string;
  providerOrderId?: string;
  verifiedAt?: string | null;
  isCashOrOffline?: boolean;
}

export interface FinancialDocumentRefundSummary {
  refundReference: string;
  refundType: 'none' | 'partial' | 'full';
  refundReason?: string;
  refundAmount: number;
  verifiedAt?: string | null;
}

export interface FinancialDocumentSellerSnapshot {
  businessName: string;
  legalAddress?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  phone?: string;
  email?: string;
  taxId?: string;
  licenseType?: string;
  registrationNumber?: string;
}

export interface FinancialDocumentCustomerSnapshot {
  customerName: string;
  billingAddressText?: string;
  phoneMasked?: string;
  deliveryType?: 'delivery' | 'pickup';
}

export interface FinancialDocumentRecord {
  _id: string;
  documentNumber: string;
  documentType: FinancialDocumentType;
  documentTitle: string;
  orderId: string;
  orderNumber: string;
  parentDocumentId?: string | null;
  parentDocumentNumber?: string;
  refundId?: string;
  refundReference?: string;
  issueDate: string;
  currency: string;
  isTaxInvoice: boolean;
  complianceFlags: FinancialDocumentComplianceFlags;
  sellerSnapshot?: FinancialDocumentSellerSnapshot;
  customerSnapshot?: FinancialDocumentCustomerSnapshot;
  financialSummary: FinancialDocumentFinancialSummary;
  paymentSummary: FinancialDocumentPaymentSummary;
  refundSummary?: FinancialDocumentRefundSummary | null;
  generationStatus: 'ready' | 'failed';
  lastGenerationError?: string;
  downloadCount: number;
  createdAt: string;
}

export interface OrderDocumentsResponse {
  orderId: string;
  orderNumber: string;
  paymentMethod: string;
  paymentStatus: string;
  eligibility: {
    invoiceAvailable: boolean;
    receiptAvailable: boolean;
    receiptUnavailableReason: string | null;
    settledRefundCount: number;
    hasPendingUnsettledRefund: boolean;
  };
  documents: FinancialDocumentRecord[];
}

export interface PlatformDocumentConfig {
  invoicePrefix: string;
  receiptPrefix: string;
  refundPrefix: string;
  creditNotePrefix: string;
  platformBrandName: string;
  platformSupportEmail: string;
}

export interface AdminDocumentsDashboardData {
  summary: {
    totalInvoices: number;
    totalReceipts: number;
    totalRefundAndCreditNotes: number;
    failedGenerationCount: number;
  };
  businesses: Array<{ _id: string; name: string }>;
  items: FinancialDocumentRecord[];
  pagination: PaginationMeta;
}

export type SuperAdminRangePreset =
  | 'all'
  | 'today'
  | '7d'
  | '30d'
  | 'this_month'
  | 'previous_month'
  | 'this_year'
  | 'custom';

export type SuperAdminGranularity = 'auto' | 'daily' | 'weekly' | 'monthly';

export type SuperAdminActivitySection =
  | 'all'
  | 'orders'
  | 'customers'
  | 'merchants'
  | 'approvals'
  | 'payments'
  | 'audit';

export interface SuperAdminDateRangeInfo {
  range: SuperAdminRangePreset;
  timezone: string;
  isAllTime: boolean;
  startDate: string | null;
  endDate: string | null;
  daysCount?: number | null;
}

export interface SuperAdminKpis {
  totalCustomers: number;
  allTimeCustomers: number;
  totalMerchants: number;
  allTimeMerchants: number;
  totalApprovedBusinesses: number;
  allTimeApprovedBusinesses: number;
  totalBusinesses: number;
  suspendedBusinesses: number;
  rejectedBusinesses: number;
  pendingBusinessApprovals: number;
  allTimePendingBusinessApprovals: number;
  totalProducts: number;
  activeProducts: number;
  allTimeProducts: number;
  totalOrders: number;
  pendingOrders: number;
  awaitingAcceptanceOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  paidOrdersCount: number;
  totalMarketplaceRevenue: number;
  grossCollectedRevenue: number;
  refundedAmount: number;
  averageOrderValue: number;
  unpaidPendingOrdersCount: number;
  unpaidPendingAmount: number;
  unpaidCompletedOrdersCount: number;
  unpaidCompletedAmount: number;
  failedPaymentOrdersCount: number;
  platformCommissionEarned: number;
  grossCommissionEarned: number;
  commissionReversals: number;
  pendingMerchantSettlements: number;
  pendingSettlementBatchesAmount: number;
  pendingSettlementBatchesCount: number;
  allTimePendingSettlementBatchesAmount: number;
  allTimePendingSettlementBatchesCount: number;
  unsettledPayableAmount: number;
  unsettledOrdersCount: number;
  completedSettlementsAmount: number;
  completedSettlementsCount: number;
  totalUsers: number;
  deliveryStaffCount: number;
  adminsCount: number;
}

export interface SuperAdminOverviewData {
  dateRange: SuperAdminDateRangeInfo;
  refreshedAt: string;
  definitions: {
    totalMarketplaceRevenue: string;
    platformCommissionEarned: string;
    pendingMerchantSettlements: string;
  };
  kpis: SuperAdminKpis;
  charts: {
    orderStatusDistribution: Array<{
      status: string;
      count: number;
      totalAmount: number;
      sharePercent: number;
    }>;
    paymentMethodBreakdown: Array<{
      paymentMethod: string;
      label: string;
      orderCount: number;
      paidOrdersCount: number;
      collectedRevenue: number;
      pendingCollectionCount: number;
      pendingCollectionAmount: number;
      failedOrdersCount: number;
      refundedAmount: number;
      sharePercent: number;
    }>;
    categoriesDistribution: Array<{ name: string; value: number }>;
  };
  topBusinesses: Array<{
    businessId: string;
    businessName: string;
    slug: string;
    category: string;
    city: string;
    status: string;
    rating: number;
    reviewCount: number;
    totalOrders: number;
    completedOrders: number;
    paidOrders: number;
    collectedRevenue: number;
    refundedAmount: number;
    commissionGenerated: number;
  }>;
  bestSellingProducts: Array<{
    productId: string;
    productName: string;
    category: string;
    sku: string;
    businessId: string;
    businessName: string;
    paidUnitsSold: number;
    totalUnitsOrdered: number;
    collectedRevenue: number;
    ordersCount: number;
    isAvailable: boolean;
  }>;
}

export interface SuperAdminTrendsData {
  dateRange: SuperAdminDateRangeInfo;
  granularity: 'daily' | 'weekly' | 'monthly';
  refreshedAt: string;
  ordersAndRevenue: Array<{
    key: string;
    label: string;
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    cancelledOrders: number;
    paidOrders: number;
    collectedRevenue: number;
    refundedAmount: number;
    platformCommission: number;
  }>;
  userGrowth: Array<{
    key: string;
    label: string;
    newCustomers: number;
    newMerchants: number;
    cumulativeCustomers: number;
    cumulativeMerchants: number;
  }>;
}

export interface SuperAdminActivityList<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface SuperAdminActivityData {
  dateRange: SuperAdminDateRangeInfo;
  refreshedAt: string;
  recentOrders: SuperAdminActivityList<{
    _id: string;
    orderNumber: string;
    businessId: string;
    businessName: string;
    customerLabel: string;
    orderStatus: string;
    paymentStatus: string;
    paymentMethod: string;
    deliveryType: string;
    totalAmount: number;
    createdAt: string;
  }>;
  recentCustomers: SuperAdminActivityList<{
    _id: string;
    name: string;
    maskedEmail: string;
    status: string;
    createdAt: string;
  }>;
  recentMerchants: SuperAdminActivityList<{
    _id: string;
    name: string;
    maskedEmail: string;
    status: string;
    storeCount: number;
    createdAt: string;
  }>;
  pendingApprovals: SuperAdminActivityList<{
    _id: string;
    name: string;
    slug: string;
    category: string;
    city: string;
    state: string;
    status: string;
    submittedAt: string;
    createdAt: string;
  }>;
  recentPayments: SuperAdminActivityList<{
    _id: string;
    orderNumber: string;
    businessId: string;
    businessName: string;
    paymentMethod: string;
    paymentStatus: string;
    offlineCollectionStatus?: string | null;
    totalAmount: number;
    refundedAmount: number;
    activityAt: string;
  }>;
  recentPlatformActivity: SuperAdminActivityList<{
    _id: string;
    actorRole: string;
    actorEmailMasked: string;
    action: string;
    targetType: string;
    targetId: string;
    createdAt: string;
  }>;
}

export type AccountStatus = 'active' | 'suspended' | 'disabled';

export type MerchantVerificationStatus =
  | 'verified'
  | 'pending_verification'
  | 'action_required'
  | 'unsubmitted';

export interface SuperAdminManagedUser {
  _id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  assignedBusiness?: string | null;
  status: AccountStatus;
  statusReason: string;
  statusUpdatedAt?: string | null;
  profileImage?: string;
  addressesCount: number;
  orderCount: number;
  businessCount: number;
  lastLoginAt?: string | null;
  lastActivityAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminUserListResponse {
  summary: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    disabledUsers: number;
    customers: number;
    merchants: number;
    deliveryStaff: number;
    admins: number;
  };
  items: SuperAdminManagedUser[];
  pagination: PaginationMeta;
}

export interface SuperAdminSafeOrderItem {
  _id: string;
  orderNumber: string;
  businessId: string;
  businessName: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  deliveryType: string;
  totalAmount: number;
  itemCount: number;
  createdAt: string;
}

export interface SuperAdminManagedBusinessSummary {
  _id: string;
  name: string;
  slug: string;
  category: string;
  phone?: string;
  email?: string;
  address?: string;
  city: string;
  state: string;
  postalCode?: string;
  status: string;
  statusReason: string;
  verificationStatus?: MerchantVerificationStatus;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  documentsCount: number;
  rating: number;
  reviewCount: number;
  productCount?: number;
  orderCount?: number;
  documents?: BusinessDocumentMeta[];
  applicantDetails?: {
    fullName?: string;
    email?: string;
    phone?: string;
  } | null;
  registrationDetails?: {
    registrationNumber?: string;
    licenseType?: string;
    taxId?: string;
  } | null;
  createdAt: string;
}

export interface SuperAdminUserDetailResponse {
  user: SuperAdminManagedUser & {
    addressesSummary: Array<{
      _id: string;
      addressType: string;
      label: string;
      city: string;
      state: string;
      postalCode: string;
      isDefault: boolean;
    }>;
  };
  ownedBusinesses: SuperAdminManagedBusinessSummary[];
  orders: {
    items: SuperAdminSafeOrderItem[];
    pagination: PaginationMeta;
  };
  auditLogs: Array<{
    _id: string;
    actorRole: string;
    actorEmail: string;
    action: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminManagedMerchant {
  _id: string;
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  accountStatus: AccountStatus;
  statusReason: string;
  verificationStatus: MerchantVerificationStatus;
  businessCount: number;
  primaryBusiness: SuperAdminManagedBusinessSummary | null;
  businesses: SuperAdminManagedBusinessSummary[];
  productCount: number;
  orderCount: number;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminMerchantListResponse {
  summary: {
    totalMerchants: number;
    activeAccounts: number;
    suspendedOrDisabledAccounts: number;
    verifiedMerchants: number;
    pendingVerificationMerchants: number;
  };
  items: SuperAdminManagedMerchant[];
  pagination: PaginationMeta;
}

export interface SuperAdminMerchantDetailResponse {
  merchant: SuperAdminManagedUser & {
    accountStatus: AccountStatus;
    verificationStatus: MerchantVerificationStatus;
  };
  businesses: SuperAdminManagedBusinessSummary[];
  products: {
    items: Array<{
      _id: string;
      businessId: string;
      businessName: string;
      name: string;
      category: string;
      price: number;
      discountPrice?: number | null;
      stock: number;
      isAvailable: boolean;
      sku: string;
      hasVariants: boolean;
      createdAt: string;
    }>;
    pagination: PaginationMeta;
  };
  orders: {
    items: SuperAdminSafeOrderItem[];
    pagination: PaginationMeta;
  };
  auditLogs: Array<{
    _id: string;
    actorRole: string;
    actorEmail: string;
    action: string;
    targetType: string;
    targetId: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export type SuperAdminBusinessModerationAction =
  | 'approve'
  | 'reject'
  | 'suspend'
  | 'reinstate'
  | 'mark_under_review'
  | 'request_changes'
  | 'reopen';

export interface SuperAdminBusinessCompletenessCheck {
  key: string;
  label: string;
  group: 'core' | 'verification';
  passed: boolean;
}

export interface SuperAdminBusinessCompleteness {
  complete: boolean;
  coreComplete: boolean;
  hasDocuments: boolean;
  hasRegistrationDetails: boolean;
  hasApplicantDetails: boolean;
  missingCoreFields: string[];
  missingVerificationFields: string[];
  missingFields: string[];
  passedCount: number;
  totalChecks: number;
  checks: SuperAdminBusinessCompletenessCheck[];
}

export interface SuperAdminBusinessApplicationItem {
  _id: string;
  name: string;
  slug: string;
  category: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  status: BusinessStatus;
  statusReason: string;
  verificationStatus: MerchantVerificationStatus;
  submittedAt?: string | null;
  effectiveSubmittedAt?: string | null;
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  createdAt: string;
  updatedAt: string;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  rating: number;
  reviewCount: number;
  applicantDetails: {
    fullName?: string;
    email?: string;
    phone?: string;
  };
  registrationDetails: {
    registrationNumber?: string;
    licenseType?: string;
    taxId?: string;
  };
  owner: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: AccountStatus | string;
  };
  documentsCount: number;
  documents: BusinessDocumentMeta[];
  statusAudit: Array<{
    status: string;
    reason?: string;
    changedBy: string;
    changedAt: string;
  }>;
  completeness: SuperAdminBusinessCompleteness;
  allowedActions: SuperAdminBusinessModerationAction[];
  productCount: number;
  orderCount: number;
}

export interface SuperAdminBusinessListResponse {
  businesses: SuperAdminBusinessApplicationItem[];
  pagination: PaginationMeta;
  summary: {
    total: number;
    pendingQueue: number;
    pending: number;
    underReview: number;
    changesRequested: number;
    active: number;
    rejected: number;
    suspended: number;
    draft: number;
  };
  categories: string[];
}

export interface SuperAdminBusinessDetailResponse {
  business: SuperAdminBusinessApplicationItem & {
    tagline?: string;
    description?: string;
    website?: string;
    logo?: string;
    coverImage?: string;
    minOrderAmount?: number;
    commissionRate?: number | null;
    paymentSettings?: Record<string, any>;
    settlementSummary?: {
      payoutMethodStatus: string;
      linkedAccountStatus: string;
      routeEligible: boolean;
      settlementFrequency: string;
      bankName?: string;
      maskedAccountNumber?: string;
    };
  };
  owner: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: string;
    statusReason: string;
    lastLoginAt?: string | null;
    createdAt: string;
  } | null;
  otherBusinessesByOwner: Array<{
    _id: string;
    name: string;
    slug: string;
    category: string;
    status: BusinessStatus;
    city: string;
    createdAt: string;
  }>;
  metrics: {
    totalProducts: number;
    availableProducts: number;
    totalOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    grossRevenue: number;
    reviewsCount: number;
  };
  auditLogs: Array<{
    _id: string;
    action: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminManagedOrderSummary extends Order {
  itemLineCount: number;
  itemCount: number;
  effectivePaymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  offlineCollectionStatus: string | null;
  customerInfo: {
    _id: string;
    name: string;
    email: string;
    phone: string;
  };
  businessInfo: {
    _id: string;
    name: string;
    slug: string;
    city: string;
    status: string;
  };
  merchantInfo: {
    _id: string;
    name: string;
    email: string;
    status: string;
  };
}

export interface SuperAdminOrderListResponse {
  orders: SuperAdminManagedOrderSummary[];
  pagination: PaginationMeta;
  summary: {
    totalOrders: number;
    pendingOrders: number;
    processingOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    awaitingPaymentOrders: number;
    awaitingFulfilmentOrders: number;
    escalatedOrders: number;
    pendingCancellationRequests: number;
    pendingRefundRequests: number;
  };
  filterOptions: {
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
    merchants: Array<{
      _id: string;
      name: string;
      email: string;
    }>;
  };
}

export interface SuperAdminOrderDetailResponse {
  order: SuperAdminManagedOrderSummary;
  customer: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  };
  business: {
    _id: string;
    name: string;
    slug: string;
    category: string;
    city: string;
    state: string;
    phone: string;
    status: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: string;
  } | null;
  auditLogs: Array<{
    _id: string;
    action: string;
    actor: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
  refundRequestCreated?: boolean;
}

export interface SuperAdminPaymentsSummary {
  totalCollectedPayments: number;
  netCollectedRevenue: number;
  pendingPayments: number;
  failedPayments: number;
  refundedAmount: number;
  totalPlatformCommission: number;
  totalMerchantEarnings: number;
  merchantPayableBalance: number;
  totalSettlementsCompleted: number;
  settlementsAwaitingProcessing: number;
  failedSettlementsAmount: number;
  codCollectedAmount: number;
  codPendingCollectionAmount: number;
  counts: {
    collectedTransactions: number;
    pendingPayments: number;
    failedPayments: number;
    refundedOrders: number;
    completedSettlements: number;
    awaitingSettlements: number;
    discrepancyCount: number;
    webhookFailureCount: number;
  };
  providerStatus: {
    paymentGateway: {
      configured: boolean;
      mode: string;
      providerLabel: string;
      isMockAdapter: boolean;
      message: string;
    };
    payoutProvider: {
      configured: boolean;
      mode: string;
      isMockAdapter: boolean;
      routeApproved: boolean;
      message: string;
    };
  };
}

export interface SuperAdminPaymentTransaction {
  _id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  businessId: string;
  businessName: string;
  merchantId: string;
  merchantName: string;
  merchantEmail: string;
  paymentMethod: string;
  amount: number;
  collectedAmount: number;
  refundedAmount: number;
  paymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  rawPaymentStatus: string;
  orderStatus: string;
  gatewayReference: string | null;
  paymentReference: string | null;
  gatewayProvider: string | null;
  gatewayStatus: string | null;
  reconciliationState: string;
  offlineCollectionStatus: string | null;
  collectorName: string | null;
  collectorRole: string | null;
  collectedAt: string | null;
  issueReported: boolean;
  settlementId: string | null;
  settlementStatus: string;
  transactionDate: string;
  createdAt: string;
}

export interface SuperAdminPaymentListResponse {
  transactions: SuperAdminPaymentTransaction[];
  summary: SuperAdminPaymentsSummary;
  pagination: PaginationMeta;
  filterOptions: {
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
  };
}

export interface SuperAdminPaymentDetailResponse {
  transaction: SuperAdminPaymentTransaction;
  customer: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  };
  business: {
    _id: string;
    name: string;
    category: string;
    city: string;
    status: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  } | null;
  financials: {
    subtotal: number;
    discount: number;
    taxAmount: number;
    deliveryFee: number;
    totalAmount: number;
    capturedAmount: number;
    refundedAmount: number;
    inFlightReservedRefundAmount: number;
    remainingRefundableAmount: number;
    currency: string;
  };
  paymentGateway: OrderPaymentGateway | null;
  offlinePayment: Order['offlinePayment'] | null;
  paymentHistory: OrderPaymentHistoryEntry[];
  refundRequest: RefundRequestRecord | null;
  refunds: RefundRequestRecord[];
  commissionBreakdown: OrderEarningsBreakdownItem;
  commissionRecords: Array<{
    _id: string;
    ledgerNumber: string;
    entryType: string;
    status: string;
    commissionRatePercent: number | null;
    commissionSource: string;
    commissionBasis: string;
    eligibleCommissionBaseAmount: number;
    platformCommissionAmount: number;
    merchantNetAmount: number;
    refundAmountAdjusted: number;
    reason: string;
    calculatedAt: string;
  }>;
  settlement: {
    _id: string;
    settlementNumber: string;
    status: string;
    netSettlementAmount: number;
    payoutReference: string;
    providerPayoutId: string;
    providerMode: string;
    reconciliationStatus: string;
    completedAt: string | null;
    initiatedAt: string | null;
  } | null;
  webhookEvents: Array<{
    _id: string;
    eventId: string;
    providerKey: string;
    eventType: string;
    normalizedStatus: string | null;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    amountPaise: number | null;
    currency: string;
    signatureVerified: boolean;
    processingStatus: string;
    deliveryCount: number;
    errorCode: string | null;
    errorMessage: string;
    receivedAt: string;
    processedAt: string | null;
  }>;
  auditLogs: Array<{
    _id: string;
    action: string;
    actor: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminCodReconciliationRecord {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  deliveryType: string;
  customerName: string;
  businessId: string;
  businessName: string;
  merchantName: string;
  paymentMethod: string;
  paymentStatus: string;
  orderAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
  collectionStatus: string;
  collectorName: string | null;
  collectorRole: string | null;
  collectionReference: string | null;
  collectedAt: string | null;
  issueReported: boolean;
  issueReason: string;
  settlementId: string | null;
  settlementStatus: string;
  reconciliationState: string;
  createdAt: string;
}

export interface SuperAdminCodReconciliationResponse {
  records: SuperAdminCodReconciliationRecord[];
  summary: {
    collectedCashTotal: number;
    pendingCollectionTotal: number;
    failedOrCancelledTotal: number;
    collectedCount: number;
    pendingCount: number;
    issueReportedCount: number;
    settledCashCount: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminWebhookEventRecord {
  _id: string;
  eventId: string;
  providerKey: string;
  sourceEndpoint: string;
  eventType: string;
  normalizedStatus: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  orderId: string | null;
  orderNumber: string | null;
  amountPaise: number | null;
  currency: string;
  method: string;
  signatureVerified: boolean;
  processingStatus: string;
  retryable: boolean;
  deliveryCount: number;
  attemptCount: number;
  errorCode: string | null;
  errorMessage: string;
  receivedAt: string;
  lastReceivedAt: string;
  processedAt: string | null;
  failedAt: string | null;
  history: Array<{
    status: string;
    note?: string;
    errorCode?: string | null;
    timestamp: string;
  }>;
}

export interface SuperAdminWebhookListResponse {
  events: SuperAdminWebhookEventRecord[];
  summary: {
    total: number;
    processed: number;
    duplicate: number;
    failed: number;
    unmatched: number;
    ignoredOutOfOrder: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminBusinessModerationResponse {
  business: SuperAdminBusinessApplicationItem;
  transition: {
    previousStatus: BusinessStatus;
    newStatus: BusinessStatus;
    isReinstatement: boolean;
  };
  notification: {
    inAppCreated: boolean;
    emailAttempted: boolean;
    emailSent: boolean;
    emailConfigured: boolean;
    emailProvider: string | null;
    emailError: string | null;
  };
}

export type SuperAdminProductModerationAction =
  | 'hide'
  | 'restore'
  | 'approve_review'
  | 'flag_review'
  | 'activate'
  | 'deactivate';

export interface SuperAdminManagedProduct {
  _id: string;
  name: string;
  shortDescription?: string;
  brand?: string;
  sku: string;
  category: string;
  categoryId?: string | null;
  categoryIsInactive: boolean;
  images: string[];
  price: number;
  discountPrice?: number | null;
  effectivePrice: number;
  stock: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock' | 'untracked';
  hasVariants: boolean;
  variantsCount: number;
  isAvailable: boolean;
  isDeleted: boolean;
  deletedAt?: string | null;
  moderationStatus: 'approved' | 'pending_review' | 'hidden';
  moderationReason: string;
  moderatedBy?: string | null;
  moderatedAt?: string | null;
  lifecycleStatus: 'active' | 'inactive' | 'hidden' | 'pending_review' | 'archived';
  rating: number;
  reviewCount: number;
  business: {
    _id: string;
    name: string;
    slug: string;
    status: string;
    city: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    status: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminProductListResponse {
  products: SuperAdminManagedProduct[];
  pagination: PaginationMeta;
  summary: {
    total: number;
    active: number;
    inactive: number;
    hidden: number;
    pendingReview: number;
    lowStock: number;
    outOfStock: number;
    archived: number;
  };
  filterOptions: {
    categories: Array<{
      _id: string;
      name: string;
      slug: string;
      isActive: boolean;
    }>;
    merchants: Array<{
      _id: string;
      name: string;
      email: string;
    }>;
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
  };
}

export interface SuperAdminProductDetailResponse {
  product: SuperAdminManagedProduct & {
    description: string;
    weight: string;
    dimensions: string;
    tags: string[];
    attributes: Record<string, string>;
    variantAttributes: string[];
    variants: ProductVariant[];
    moderationHistory: Array<{
      action: string;
      reason?: string;
      actor: string;
      actorEmail?: string;
      actorRole: string;
      createdAt: string;
    }>;
    referencedOrdersCount: number;
  };
  auditLogs: Array<{
    _id: string;
    action: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminManagedOrderSummary extends Order {
  itemLineCount: number;
  itemCount: number;
  effectivePaymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  offlineCollectionStatus: string | null;
  customerInfo: {
    _id: string;
    name: string;
    email: string;
    phone: string;
  };
  businessInfo: {
    _id: string;
    name: string;
    slug: string;
    city: string;
    status: string;
  };
  merchantInfo: {
    _id: string;
    name: string;
    email: string;
    status: string;
  };
}

export interface SuperAdminOrderListResponse {
  orders: SuperAdminManagedOrderSummary[];
  pagination: PaginationMeta;
  summary: {
    totalOrders: number;
    pendingOrders: number;
    processingOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    awaitingPaymentOrders: number;
    awaitingFulfilmentOrders: number;
    escalatedOrders: number;
    pendingCancellationRequests: number;
    pendingRefundRequests: number;
  };
  filterOptions: {
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
    merchants: Array<{
      _id: string;
      name: string;
      email: string;
    }>;
  };
}

export interface SuperAdminOrderDetailResponse {
  order: SuperAdminManagedOrderSummary;
  customer: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  };
  business: {
    _id: string;
    name: string;
    slug: string;
    category: string;
    city: string;
    state: string;
    phone: string;
    status: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: string;
  } | null;
  auditLogs: Array<{
    _id: string;
    action: string;
    actor: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
  refundRequestCreated?: boolean;
}

export interface SuperAdminPaymentsSummary {
  totalCollectedPayments: number;
  netCollectedRevenue: number;
  pendingPayments: number;
  failedPayments: number;
  refundedAmount: number;
  totalPlatformCommission: number;
  totalMerchantEarnings: number;
  merchantPayableBalance: number;
  totalSettlementsCompleted: number;
  settlementsAwaitingProcessing: number;
  failedSettlementsAmount: number;
  codCollectedAmount: number;
  codPendingCollectionAmount: number;
  counts: {
    collectedTransactions: number;
    pendingPayments: number;
    failedPayments: number;
    refundedOrders: number;
    completedSettlements: number;
    awaitingSettlements: number;
    discrepancyCount: number;
    webhookFailureCount: number;
  };
  providerStatus: {
    paymentGateway: {
      configured: boolean;
      mode: string;
      providerLabel: string;
      isMockAdapter: boolean;
      message: string;
    };
    payoutProvider: {
      configured: boolean;
      mode: string;
      isMockAdapter: boolean;
      routeApproved: boolean;
      message: string;
    };
  };
}

export interface SuperAdminPaymentTransaction {
  _id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  businessId: string;
  businessName: string;
  merchantId: string;
  merchantName: string;
  merchantEmail: string;
  paymentMethod: string;
  amount: number;
  collectedAmount: number;
  refundedAmount: number;
  paymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  rawPaymentStatus: string;
  orderStatus: string;
  gatewayReference: string | null;
  paymentReference: string | null;
  gatewayProvider: string | null;
  gatewayStatus: string | null;
  reconciliationState: string;
  offlineCollectionStatus: string | null;
  collectorName: string | null;
  collectorRole: string | null;
  collectedAt: string | null;
  issueReported: boolean;
  settlementId: string | null;
  settlementStatus: string;
  transactionDate: string;
  createdAt: string;
}

export interface SuperAdminPaymentListResponse {
  transactions: SuperAdminPaymentTransaction[];
  summary: SuperAdminPaymentsSummary;
  pagination: PaginationMeta;
  filterOptions: {
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
  };
}

export interface SuperAdminPaymentDetailResponse {
  transaction: SuperAdminPaymentTransaction;
  customer: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  };
  business: {
    _id: string;
    name: string;
    category: string;
    city: string;
    status: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  } | null;
  financials: {
    subtotal: number;
    discount: number;
    taxAmount: number;
    deliveryFee: number;
    totalAmount: number;
    capturedAmount: number;
    refundedAmount: number;
    inFlightReservedRefundAmount: number;
    remainingRefundableAmount: number;
    currency: string;
  };
  paymentGateway: OrderPaymentGateway | null;
  offlinePayment: Order['offlinePayment'] | null;
  paymentHistory: OrderPaymentHistoryEntry[];
  refundRequest: RefundRequestRecord | null;
  refunds: RefundRequestRecord[];
  commissionBreakdown: OrderEarningsBreakdownItem;
  commissionRecords: Array<{
    _id: string;
    ledgerNumber: string;
    entryType: string;
    status: string;
    commissionRatePercent: number | null;
    commissionSource: string;
    commissionBasis: string;
    eligibleCommissionBaseAmount: number;
    platformCommissionAmount: number;
    merchantNetAmount: number;
    refundAmountAdjusted: number;
    reason: string;
    calculatedAt: string;
  }>;
  settlement: {
    _id: string;
    settlementNumber: string;
    status: string;
    netSettlementAmount: number;
    payoutReference: string;
    providerPayoutId: string;
    providerMode: string;
    reconciliationStatus: string;
    completedAt: string | null;
    initiatedAt: string | null;
  } | null;
  webhookEvents: Array<{
    _id: string;
    eventId: string;
    providerKey: string;
    eventType: string;
    normalizedStatus: string | null;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    amountPaise: number | null;
    currency: string;
    signatureVerified: boolean;
    processingStatus: string;
    deliveryCount: number;
    errorCode: string | null;
    errorMessage: string;
    receivedAt: string;
    processedAt: string | null;
  }>;
  auditLogs: Array<{
    _id: string;
    action: string;
    actor: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminCodReconciliationRecord {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  deliveryType: string;
  customerName: string;
  businessId: string;
  businessName: string;
  merchantName: string;
  paymentMethod: string;
  paymentStatus: string;
  orderAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
  collectionStatus: string;
  collectorName: string | null;
  collectorRole: string | null;
  collectionReference: string | null;
  collectedAt: string | null;
  issueReported: boolean;
  issueReason: string;
  settlementId: string | null;
  settlementStatus: string;
  reconciliationState: string;
  createdAt: string;
}

export interface SuperAdminCodReconciliationResponse {
  records: SuperAdminCodReconciliationRecord[];
  summary: {
    collectedCashTotal: number;
    pendingCollectionTotal: number;
    failedOrCancelledTotal: number;
    collectedCount: number;
    pendingCount: number;
    issueReportedCount: number;
    settledCashCount: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminWebhookEventRecord {
  _id: string;
  eventId: string;
  providerKey: string;
  sourceEndpoint: string;
  eventType: string;
  normalizedStatus: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  orderId: string | null;
  orderNumber: string | null;
  amountPaise: number | null;
  currency: string;
  method: string;
  signatureVerified: boolean;
  processingStatus: string;
  retryable: boolean;
  deliveryCount: number;
  attemptCount: number;
  errorCode: string | null;
  errorMessage: string;
  receivedAt: string;
  lastReceivedAt: string;
  processedAt: string | null;
  failedAt: string | null;
  history: Array<{
    status: string;
    note?: string;
    errorCode?: string | null;
    timestamp: string;
  }>;
}

export interface SuperAdminWebhookListResponse {
  events: SuperAdminWebhookEventRecord[];
  summary: {
    total: number;
    processed: number;
    duplicate: number;
    failed: number;
    unmatched: number;
    ignoredOutOfOrder: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminCategoryItem {
  _id: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  image: string;
  commissionRate?: number | null;
  isActive: boolean;
  productCount: number;
  activeProductCount: number;
  archivedProductCount: number;
  totalReferencedProducts: number;
  businessCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminCategoryListResponse {
  categories: SuperAdminCategoryItem[];
  summary: {
    total: number;
    active: number;
    inactive: number;
    totalProductsAssociated: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminCategoryDetailResponse {
  category: SuperAdminCategoryItem;
  products: {
    items: Array<{
      _id: string;
      name: string;
      sku: string;
      price: number;
      discountPrice?: number | null;
      stock: number;
      images: string[];
      isAvailable: boolean;
      moderationStatus: string;
      lifecycleStatus: string;
      businessName: string;
      businessStatus: string;
      createdAt: string;
    }>;
    pagination: PaginationMeta;
  };
  auditLogs: Array<{
    _id: string;
    action: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminManagedOrderSummary extends Order {
  itemLineCount: number;
  itemCount: number;
  effectivePaymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  offlineCollectionStatus: string | null;
  customerInfo: {
    _id: string;
    name: string;
    email: string;
    phone: string;
  };
  businessInfo: {
    _id: string;
    name: string;
    slug: string;
    city: string;
    status: string;
  };
  merchantInfo: {
    _id: string;
    name: string;
    email: string;
    status: string;
  };
}

export interface SuperAdminOrderListResponse {
  orders: SuperAdminManagedOrderSummary[];
  pagination: PaginationMeta;
  summary: {
    totalOrders: number;
    pendingOrders: number;
    processingOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    awaitingPaymentOrders: number;
    awaitingFulfilmentOrders: number;
    escalatedOrders: number;
    pendingCancellationRequests: number;
    pendingRefundRequests: number;
  };
  filterOptions: {
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
    merchants: Array<{
      _id: string;
      name: string;
      email: string;
    }>;
  };
}

export interface SuperAdminOrderDetailResponse {
  order: SuperAdminManagedOrderSummary;
  customer: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  };
  business: {
    _id: string;
    name: string;
    slug: string;
    category: string;
    city: string;
    state: string;
    phone: string;
    status: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    role: string;
    status: string;
  } | null;
  auditLogs: Array<{
    _id: string;
    action: string;
    actor: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
  refundRequestCreated?: boolean;
}

export interface SuperAdminPaymentsSummary {
  totalCollectedPayments: number;
  netCollectedRevenue: number;
  pendingPayments: number;
  failedPayments: number;
  refundedAmount: number;
  totalPlatformCommission: number;
  totalMerchantEarnings: number;
  merchantPayableBalance: number;
  totalSettlementsCompleted: number;
  settlementsAwaitingProcessing: number;
  failedSettlementsAmount: number;
  codCollectedAmount: number;
  codPendingCollectionAmount: number;
  counts: {
    collectedTransactions: number;
    pendingPayments: number;
    failedPayments: number;
    refundedOrders: number;
    completedSettlements: number;
    awaitingSettlements: number;
    discrepancyCount: number;
    webhookFailureCount: number;
  };
  providerStatus: {
    paymentGateway: {
      configured: boolean;
      mode: string;
      providerLabel: string;
      isMockAdapter: boolean;
      message: string;
    };
    payoutProvider: {
      configured: boolean;
      mode: string;
      isMockAdapter: boolean;
      routeApproved: boolean;
      message: string;
    };
  };
}

export interface SuperAdminPaymentTransaction {
  _id: string;
  transactionId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  businessId: string;
  businessName: string;
  merchantId: string;
  merchantName: string;
  merchantEmail: string;
  paymentMethod: string;
  amount: number;
  collectedAmount: number;
  refundedAmount: number;
  paymentStatus: 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'failed';
  rawPaymentStatus: string;
  orderStatus: string;
  gatewayReference: string | null;
  paymentReference: string | null;
  gatewayProvider: string | null;
  gatewayStatus: string | null;
  reconciliationState: string;
  offlineCollectionStatus: string | null;
  collectorName: string | null;
  collectorRole: string | null;
  collectedAt: string | null;
  issueReported: boolean;
  settlementId: string | null;
  settlementStatus: string;
  transactionDate: string;
  createdAt: string;
}

export interface SuperAdminPaymentListResponse {
  transactions: SuperAdminPaymentTransaction[];
  summary: SuperAdminPaymentsSummary;
  pagination: PaginationMeta;
  filterOptions: {
    businesses: Array<{
      _id: string;
      name: string;
      status: string;
    }>;
  };
}

export interface SuperAdminPaymentDetailResponse {
  transaction: SuperAdminPaymentTransaction;
  customer: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  };
  business: {
    _id: string;
    name: string;
    category: string;
    city: string;
    status: string;
  };
  merchant: {
    _id: string;
    name: string;
    email: string;
    phone: string;
    status: string;
  } | null;
  financials: {
    subtotal: number;
    discount: number;
    taxAmount: number;
    deliveryFee: number;
    totalAmount: number;
    capturedAmount: number;
    refundedAmount: number;
    inFlightReservedRefundAmount: number;
    remainingRefundableAmount: number;
    currency: string;
  };
  paymentGateway: OrderPaymentGateway | null;
  offlinePayment: Order['offlinePayment'] | null;
  paymentHistory: OrderPaymentHistoryEntry[];
  refundRequest: RefundRequestRecord | null;
  refunds: RefundRequestRecord[];
  commissionBreakdown: OrderEarningsBreakdownItem;
  commissionRecords: Array<{
    _id: string;
    ledgerNumber: string;
    entryType: string;
    status: string;
    commissionRatePercent: number | null;
    commissionSource: string;
    commissionBasis: string;
    eligibleCommissionBaseAmount: number;
    platformCommissionAmount: number;
    merchantNetAmount: number;
    refundAmountAdjusted: number;
    reason: string;
    calculatedAt: string;
  }>;
  settlement: {
    _id: string;
    settlementNumber: string;
    status: string;
    netSettlementAmount: number;
    payoutReference: string;
    providerPayoutId: string;
    providerMode: string;
    reconciliationStatus: string;
    completedAt: string | null;
    initiatedAt: string | null;
  } | null;
  webhookEvents: Array<{
    _id: string;
    eventId: string;
    providerKey: string;
    eventType: string;
    normalizedStatus: string | null;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    amountPaise: number | null;
    currency: string;
    signatureVerified: boolean;
    processingStatus: string;
    deliveryCount: number;
    errorCode: string | null;
    errorMessage: string;
    receivedAt: string;
    processedAt: string | null;
  }>;
  auditLogs: Array<{
    _id: string;
    action: string;
    actor: string;
    actorRole: string;
    actorEmail: string;
    details: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminCodReconciliationRecord {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  deliveryType: string;
  customerName: string;
  businessId: string;
  businessName: string;
  merchantName: string;
  paymentMethod: string;
  paymentStatus: string;
  orderAmount: number;
  collectedAmount: number;
  outstandingAmount: number;
  collectionStatus: string;
  collectorName: string | null;
  collectorRole: string | null;
  collectionReference: string | null;
  collectedAt: string | null;
  issueReported: boolean;
  issueReason: string;
  settlementId: string | null;
  settlementStatus: string;
  reconciliationState: string;
  createdAt: string;
}

export interface SuperAdminCodReconciliationResponse {
  records: SuperAdminCodReconciliationRecord[];
  summary: {
    collectedCashTotal: number;
    pendingCollectionTotal: number;
    failedOrCancelledTotal: number;
    collectedCount: number;
    pendingCount: number;
    issueReportedCount: number;
    settledCashCount: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminWebhookEventRecord {
  _id: string;
  eventId: string;
  providerKey: string;
  sourceEndpoint: string;
  eventType: string;
  normalizedStatus: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  orderId: string | null;
  orderNumber: string | null;
  amountPaise: number | null;
  currency: string;
  method: string;
  signatureVerified: boolean;
  processingStatus: string;
  retryable: boolean;
  deliveryCount: number;
  attemptCount: number;
  errorCode: string | null;
  errorMessage: string;
  receivedAt: string;
  lastReceivedAt: string;
  processedAt: string | null;
  failedAt: string | null;
  history: Array<{
    status: string;
    note?: string;
    errorCode?: string | null;
    timestamp: string;
  }>;
}

export interface SuperAdminWebhookListResponse {
  events: SuperAdminWebhookEventRecord[];
  summary: {
    total: number;
    processed: number;
    duplicate: number;
    failed: number;
    unmatched: number;
    ignoredOutOfOrder: number;
  };
  pagination: PaginationMeta;
}

export interface SuperAdminReviewItem {
  _id: string;
  reviewType: 'product' | 'business';
  customer: string;
  customerName: string;
  customerEmail?: string;
  business: string;
  businessName: string;
  businessStatus?: string;
  merchantOwnerId?: string;
  merchantName: string;
  product?: string | null;
  productName?: string | null;
  order?: string | null;
  verifiedPurchase: boolean;
  rating: number;
  customerServiceRating?: number;
  deliveryRating?: number;
  title?: string;
  comment: string;
  imagesCount: number;
  status: 'published' | 'pending' | 'flagged' | 'rejected' | 'hidden';
  reportCount: number;
  moderationCategory?: string;
  moderationReason?: string;
  moderatedBy?: string;
  moderatedAt?: string;
  hasOwnerResponse?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminReviewsListResponse {
  items: SuperAdminReviewItem[];
  pagination: PaginationMeta;
  summary: {
    totalReviews: number;
    publishedReviews: number;
    flaggedOrReportedReviews: number;
    hiddenOrRejectedReviews: number;
    pendingReviews: number;
    verifiedPurchaseReviews: number;
    averagePublishedRating: number;
  };
  filterOptions: {
    businesses: Array<{ _id: string; name: string; status: string }>;
    moderationCategories: string[];
  };
}

export interface SuperAdminReviewDetailResponse {
  review: any;
  customer: { _id: string; name: string; email?: string; phone?: string; accountStatus?: string; createdAt?: string } | null;
  business: { _id: string; name: string; category?: string; status?: string; isVerified?: boolean; rating?: number; reviewCount?: number; owner?: string; email?: string; phone?: string } | null;
  merchantOwner: { _id: string; name: string; email?: string; phone?: string; status?: string } | null;
  product: { _id: string; name: string; sku?: string; price?: number; stock?: number; rating?: number; reviewCount?: number; isAvailable?: boolean; status?: string; images?: string[] } | null;
  order: { _id: string; orderNumber: string; orderStatus: string; paymentStatus: string; totalAmount: number; createdAt: string } | null;
  auditLogs: Array<{
    _id: string;
    actor: string;
    actorRole: string;
    actorEmail?: string;
    action: string;
    details?: Record<string, any>;
    createdAt: string;
  }>;
  moderationCategories: string[];
}

export type DisputeCategory =
  | 'product_not_received'
  | 'incorrect_or_damaged'
  | 'order_cancellation_issue'
  | 'refund_not_received'
  | 'payment_issue'
  | 'merchant_customer_complaint'
  | 'other';

export type DisputeStatus =
  | 'open'
  | 'under_review'
  | 'awaiting_customer'
  | 'awaiting_merchant'
  | 'resolved'
  | 'rejected'
  | 'closed';

export type DisputePriority = 'low' | 'medium' | 'high' | 'urgent';

export type DisputeResolutionOutcome =
  | 'none'
  | 'favor_customer'
  | 'favor_merchant'
  | 'mutual_resolution'
  | 'refund_initiated'
  | 'rejected'
  | 'no_action_needed';

export interface DisputeAttachmentInput {
  fileName: string;
  mimeType: string;
  dataUrl: string;
}

export interface DisputeAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedByName: string;
  uploadedByRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  createdAt: string;
}

export interface DisputeMessage {
  messageId: string;
  senderId: string;
  senderName: string;
  senderRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  body: string;
  attachmentIds?: string[];
  createdAt: string;
}

export interface DisputeInternalNote {
  noteId: string;
  authorId: string;
  authorName: string;
  authorRole: 'superadmin' | 'admin';
  note: string;
  createdAt: string;
}

export interface DisputeFinding {
  findingId: string;
  authorId: string;
  authorName: string;
  summary: string;
  visibility: 'internal' | 'participants';
  createdAt: string;
}

export interface DisputeStatusHistoryEntry {
  fromStatus: DisputeStatus | null;
  toStatus: DisputeStatus;
  changedBy: string;
  changedByName: string;
  changedByRole: string;
  reason?: string;
  notes?: string;
  timestamp: string;
}

export interface DisputeRecord {
  _id: string;
  disputeNumber: string;
  orderId: string;
  orderNumber: string;
  paymentReference?: string | null;
  paymentMethod?: string | null;
  paymentStatusAtFiling?: string | null;
  orderTotalAtFiling?: number;
  business: string;
  businessName: string;
  merchantOwner: string;
  merchantName: string;
  customer: string;
  customerName: string;
  customerEmail?: string;
  openedBy: string;
  openedByRole: 'customer' | 'superadmin' | 'admin';
  category: DisputeCategory;
  subject: string;
  description: string;
  status: DisputeStatus;
  priority: DisputePriority;
  assignedAdmin?: string | null;
  assignedAdminName?: string | null;
  assignedAt?: string | null;
  infoRequestedFrom?: 'customer' | 'merchant' | null;
  infoRequestMessage?: string | null;
  resolutionOutcome?: DisputeResolutionOutcome;
  resolutionReason?: string | null;
  resolutionNotes?: string | null;
  resolvedBy?: string | null;
  resolvedByName?: string | null;
  resolvedAt?: string | null;
  closedBy?: string | null;
  closedAt?: string | null;
  reopenCount: number;
  lastReopenedAt?: string | null;
  lastReopenReason?: string | null;
  linkedRefundId?: string | null;
  linkedRefundReference?: string | null;
  messages: DisputeMessage[];
  internalNotes?: DisputeInternalNote[];
  findings: DisputeFinding[];
  attachments: DisputeAttachment[];
  statusHistory: DisputeStatusHistoryEntry[];
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminDisputesListResponse {
  items: DisputeRecord[];
  pagination: PaginationMeta;
  summary: {
    totalDisputes: number;
    openDisputes: number;
    underReviewDisputes: number;
    awaitingParticipantDisputes: number;
    resolvedDisputes: number;
    rejectedDisputes: number;
    closedDisputes: number;
    unassignedActiveDisputes: number;
  };
  filterOptions: {
    admins: Array<{ _id: string; name: string; email?: string }>;
    businesses: Array<{ _id: string; name: string; status: string }>;
    categories: DisputeCategory[];
    statuses: DisputeStatus[];
    priorities: DisputePriority[];
    resolutionOutcomes: DisputeResolutionOutcome[];
  };
}

export interface ParticipantDisputesListResponse {
  items: DisputeRecord[];
  pagination: PaginationMeta;
}

export interface DisputeDetailResponse {
  dispute: DisputeRecord;
  orderSummary: {
    _id: string;
    orderNumber: string;
    orderStatus: string;
    fulfilmentMethod?: string;
    paymentMethod?: string;
    paymentStatus: string;
    paymentReference?: string | null;
    totalAmount: number;
    commissionAmount?: number;
    merchantEarnings?: number;
    settlementStatus?: string;
    items: any[];
    refundBalance?: {
      capturedAmount: number;
      refundedAmount: number;
      remainingRefundableAmount: number;
      availableToRequestAmount: number;
    };
    refunds?: Array<{
      refundId: string;
      refundReference: string;
      status: string;
      requestedAmount: number;
      approvedAmount?: number | null;
      refundedAmount?: number;
      reason: string;
      requestedAt: string;
      processedAt?: string | null;
    }>;
    createdAt: string;
  } | null;
  business?: { _id: string; name: string; status?: string; isVerified?: boolean; phone?: string; email?: string; owner?: string } | null;
  customer?: { _id: string; name: string; email?: string; phone?: string; accountStatus?: string } | null;
  merchantOwner?: { _id: string; name: string; email?: string; phone?: string; accountStatus?: string } | null;
  auditLogs?: Array<{
    _id: string;
    actor: string;
    actorRole: string;
    actorEmail?: string;
    action: string;
    details?: Record<string, any>;
    createdAt: string;
  }>;
  resolutionOutcomes?: DisputeResolutionOutcome[];
}

export interface PlatformDeliveryConfig {
  platformDeliveryEnabled: boolean;
  pickupEnabled: boolean;
  merchantDeliveryEnabled: boolean;
  thirdPartyDeliveryEnabled: boolean;
  enforceGlobalServiceAreas: boolean;
  defaultDeliveryCharge: number | null;
  minOrderAmountForDelivery: number;
  freeDeliveryThreshold: number | null;
  defaultEstimatedTimeMin: number | null;
  defaultEstimatedTimeMax: number | null;
  maxDeliveryDistanceKm: number | null;
  currency: 'INR';
  updatedBy?: string;
  updatedAt?: string | null;
}

export interface DeliveryProviderStatusInfo {
  configured: boolean;
  mode: 'disabled' | 'mock' | 'external';
  environment: 'unconfigured' | 'sandbox' | 'production';
  providerKey: string | null;
  providerLabel: string;
  isMockAdapter: boolean;
  missingEnvVars: string[];
  message: string;
}

export interface SuperAdminDeliveryOverviewResponse {
  deliveryConfig: PlatformDeliveryConfig;
  thirdPartyProvider: DeliveryProviderStatusInfo;
  summary: {
    totalPlatformZones: number;
    activePlatformZones: number;
    totalBusinessZones: number;
    totalBusinesses: number;
    deliveryEnabledBusinesses: number;
    pickupEnabledBusinesses: number;
    thirdPartyOptedInBusinesses: number;
    zoneEnforcedBusinesses: number;
  };
  auditLogs: Array<{
    _id: string;
    actor: string;
    actorRole: string;
    actorEmail?: string;
    action: string;
    targetType: string;
    targetId?: string;
    details?: Record<string, any>;
    createdAt: string;
  }>;
}

export interface SuperAdminDeliveryZoneItem {
  _id: string;
  scope: 'platform' | 'business';
  business: string | null;
  businessName: string;
  name: string;
  description: string;
  zoneType: 'pincode' | 'locality' | 'radius';
  postalCodes: string[];
  localities: string[];
  minRadiusKm: number;
  radiusKm: number | null;
  centerLatitude: number | null;
  centerLongitude: number | null;
  maxDistanceKm: number | null;
  priority: number;
  pricingType: 'fixed' | 'distance_based';
  deliveryFee: number;
  baseFee: number;
  baseDistanceKm: number;
  perKmFee: number;
  additionalFee: number;
  minOrderAmount: number;
  freeDeliveryThreshold: number | null;
  estimatedTimeMin: number | null;
  estimatedTimeMax: number | null;
  isActive: boolean;
  orderCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SuperAdminDeliveryZonesResponse {
  items: SuperAdminDeliveryZoneItem[];
  pagination: PaginationMeta;
  businesses: Array<{ _id: string; name: string; status: string }>;
}

export interface SuperAdminMerchantDeliveryItem {
  _id: string;
  name: string;
  city: string;
  state: string;
  status: string;
  isVerified: boolean;
  owner: { _id: string; name: string; email?: string; phone?: string } | null;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  minOrderAmount: number;
  deliveryConfig: {
    enforceZones: boolean;
    usePlatformDefaults: boolean;
    defaultDeliveryFee: number;
    freeDeliveryThreshold: number | null;
    estimatedTimeMin: number | null;
    estimatedTimeMax: number | null;
    thirdPartyDeliveryEnabled: boolean;
  };
  zoneSummary: {
    totalZones: number;
    activeZones: number;
    zoneNames: string[];
  };
  deliveryAdminControl: {
    lastOverrideBy?: string;
    lastOverrideEmail?: string;
    lastOverrideReason?: string;
    lastOverrideAt?: string | null;
  } | null;
}

export interface SuperAdminMerchantDeliveryListResponse {
  items: SuperAdminMerchantDeliveryItem[];
  pagination: PaginationMeta;
}

export interface SuperAdminReportsOverviewResponse {
  dateWindow: {
    range: string;
    timezone: string;
    startYmd: string | null;
    endInclusiveYmd: string | null;
    granularity: 'daily' | 'weekly' | 'monthly';
  };
  marketplace: {
    totalCustomersAllTime: number;
    totalMerchantsAllTime: number;
    newCustomersInRange: number;
    newMerchantsInRange: number;
    totalBusinesses: number;
    approvedBusinesses: number;
    totalProducts: number;
    activeProducts: number;
  };
  sales: {
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    cancelledOrders: number;
    paidOrdersCount: number;
    grossPlacedOrderValue: number;
    averageOrderValue: number;
  };
  financial: {
    collectedRevenueGross: number;
    refundedAmount: number;
    collectedRevenueNet: number;
    pendingPaymentsCount: number;
    pendingPaymentsAmount: number;
    failedPaymentsCount: number;
    failedPaymentsAmount: number;
    platformCommissionNet: number;
    platformCommissionGross: number;
    platformCommissionReversals: number;
    completedSettlementsAmount: number;
    completedSettlementsCount: number;
    pendingSettlementBatchesAmount: number;
    merchantPayableBalance: number;
  };
  charts: {
    salesTrends: Array<{
      dateKey: string;
      totalOrders: number;
      completedOrders: number;
      cancelledOrders: number;
      grossOrderValue: number;
      collectedRevenue: number;
      refundedAmount: number;
    }>;
    userGrowth: Array<{
      dateKey: string;
      newCustomers: number;
      newMerchants: number;
    }>;
    orderStatusDistribution: Array<{ status: string; count: number; totalValue: number }>;
    paymentStatusDistribution: Array<{ status: string; count: number; totalValue: number }>;
    paymentMethodReconciliation: Array<{
      paymentMethod: string;
      totalOrders: number;
      paidOrders: number;
      collectedAmount: number;
      pendingCount: number;
      pendingAmount: number;
      failedCount: number;
      failedAmount: number;
      refundedAmount: number;
    }>;
    categorySalesBreakdown: Array<{
      category: string;
      unitsSold: number;
      grossSales: number;
      collectedSales: number;
      orderCount: number;
    }>;
    merchantComparison: Array<{
      businessId: string;
      businessName: string;
      totalOrders: number;
      completedOrders: number;
      paidOrders: number;
      collectedRevenue: number;
      grossOrderValue: number;
    }>;
  };
  filterOptions: {
    businesses: Array<{ _id: string; name: string; category?: string; status: string }>;
    categories: string[];
  };
}

export interface SuperAdminSalesReportResponse {
  items: Array<{
    _id: string;
    orderNumber: string;
    businessId: string;
    businessName: string;
    customerDisplay: string;
    orderStatus: string;
    paymentMethod: string;
    paymentStatus: string;
    deliveryType: string;
    deliveryFee: number;
    totalAmount: number;
    refundedAmount: number;
    platformCommission: number;
    merchantNetEarnings: number;
    createdAt: string;
  }>;
  byBusiness: Array<{
    businessId: string;
    businessName: string;
    totalOrders: number;
    completedOrders: number;
    pendingOrders: number;
    cancelledOrders: number;
    collectedRevenue: number;
    refundedAmount: number;
  }>;
  pagination: PaginationMeta;
}

export interface SuperAdminFinancialReportResponse {
  paymentReconciliation: Array<{
    paymentMethod: string;
    totalOrders: number;
    paidOrdersCount: number;
    collectedAmount: number;
    pendingCollectionCount: number;
    pendingCollectionAmount: number;
    failedCount: number;
    failedAmount: number;
    refundedAmount: number;
  }>;
  settlements: Array<{
    _id: string;
    settlementNumber: string;
    businessName: string;
    grossOrderAmount: number;
    platformCommissionAmount: number;
    netSettlementAmount: number;
    status: string;
    payoutMode: string;
    createdAt: string;
    completedAt: string | null;
  }>;
  commissionByBusiness: Array<{
    businessId: string;
    businessName: string;
    entriesCount: number;
    grossCommission: number;
    reversals: number;
    netCommission: number;
  }>;
  refundedOrders: Array<{
    _id: string;
    orderNumber: string;
    businessName: string;
    paymentMethod: string;
    paymentStatus: string;
    totalAmount: number;
    refundedAmount: number;
    createdAt: string;
  }>;
}

export interface SuperAdminProductsReportResponse {
  bestSellingProducts: Array<{
    productId: string;
    productName: string;
    sku?: string;
    category: string;
    businessName: string;
    currentStock?: number;
    unitsSold: number;
    grossSales: number;
    collectedSales: number;
  }>;
  lowStockProducts: Array<{
    _id: string;
    name: string;
    sku?: string;
    category?: string;
    price: number;
    stock: number;
    businessName: string;
  }>;
  outOfStockProducts: Array<{
    _id: string;
    name: string;
    sku?: string;
    category?: string;
    price: number;
    stock: number;
    businessName: string;
  }>;
  categoryInventorySummary: Array<{
    category: string;
    totalProducts: number;
    activeProducts: number;
    outOfStockCount: number;
    lowStockCount: number;
    avgPrice: number;
  }>;
  listingActivity: {
    newlyListedCount: number;
    availableNewlyListed: number;
  };
}

export interface SuperAdminMerchantPerformanceReportResponse {
  items: Array<{
    _id: string;
    businessName: string;
    category?: string;
    city?: string;
    status: string;
    isVerified: boolean;
    ownerName: string;
    rating: number;
    reviewCount: number;
    totalOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    paidOrders: number;
    grossOrderValue: number;
    collectedRevenue: number;
    platformCommission: number;
    averageOrderValue: number;
    fulfilmentRatePercent: number | null;
  }>;
  pagination: PaginationMeta;
}

export interface SuperAdminAuditLogRecord {
  _id: string;
  eventId: string;
  actor: string;
  actorName: string;
  actorRole: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  previousValue?: any;
  newValue?: any;
  details: Record<string, any>;
  correlationId: string;
  createdAt: string;
}

export interface SuperAdminAuditLogsListResponse {
  items: SuperAdminAuditLogRecord[];
  pagination: PaginationMeta;
  dateWindow: {
    range: string;
    timezone: string;
    startYmd: string | null;
    endInclusiveYmd: string | null;
  };
  filterOptions: {
    targetTypes: string[];
    actions: string[];
    admins: Array<{ _id: string; name: string; email?: string; role: string }>;
  };
}

export interface SuperAdminAuditLogDetailResponse {
  event: SuperAdminAuditLogRecord;
  actorDetails: { _id: string; name: string; email?: string; role: string; status?: string } | null;
}

export type PlatformSettingsSectionKey =
  | 'general'
  | 'marketplace'
  | 'commission_financial'
  | 'notifications'
  | 'security';

export interface PublicPlatformSettings {
  platformName: string;
  platformDescription: string;
  platformLogo: string;
  supportEmail: string;
  supportPhone: string;
  publicWebsiteUrl: string;
  defaultLanguage: string;
  defaultTimezone: string;
  defaultCurrency: 'INR';
  currencySymbol: string;
  dateFormat: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY';
  timeFormat: '12h' | '24h';
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowCustomerRegistrations: boolean;
  allowMerchantRegistrations: boolean;
  allowMerchantOnboarding: boolean;
  allowNewBusinessListings: boolean;
  requireManualBusinessApproval: boolean;
  allowProductReviews: boolean;
  allowCustomerReviews: boolean;
  featuredListingEnabled: boolean;
}

export interface PlatformSettingsAuditEntry {
  _id: string;
  eventId: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  previousValue?: Record<string, any>;
  newValue?: Record<string, any>;
  details?: Record<string, any>;
  correlationId: string;
  createdAt: string;
}

export interface SuperAdminPlatformSettingsOverview {
  settings: {
    _id: string;
    key: string;
    maintenanceMode: boolean;
    allowNewRegistrations: boolean;
    allowMerchantOnboarding: boolean;
    requireManualBusinessApproval: boolean;
    supportEmail: string;
    generalConfig: {
      platformName: string;
      platformDescription: string;
      platformLogo: string;
      supportEmail: string;
      supportPhone: string;
      publicWebsiteUrl: string;
      defaultLanguage: string;
      defaultTimezone: string;
      defaultCurrency: 'INR';
      dateFormat: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY';
      timeFormat: '12h' | '24h';
    };
    marketplaceConfig: {
      allowCustomerRegistrations: boolean;
      allowMerchantRegistrations: boolean;
      allowNewBusinessListings: boolean;
      allowProductReviews: boolean;
      allowCustomerReviews: boolean;
      reviewsAutoPublish: boolean;
      featuredListingEnabled: boolean;
    };
    notificationConfig: {
      inAppEnabled: boolean;
      emailEnabled: boolean;
      smsEnabled: boolean;
      whatsappEnabled: boolean;
      orderStatusEmailsEnabled: boolean;
      disputeAlertEmailsEnabled: boolean;
      businessApprovalEmailsEnabled: boolean;
    };
    securityConfig: {
      minPasswordLength: number;
      requireUppercaseInPassword: boolean;
      requireNumberOrSymbolInPassword: boolean;
      passwordResetExpiryMinutes: number;
      sessionTimeoutWarningEnabled: boolean;
      requireStrongAdminPasswords: boolean;
    };
    commissionDefaults: {
      commissionEnabled: boolean;
      defaultCommissionRate: number | null;
      commissionBasis: 'order_total' | 'product_subtotal_after_discount' | 'subtotal_minus_discount_plus_tax';
      commissionCurrency: 'INR';
      commissionRoundingMode: 'half_up' | 'floor' | 'ceil';
      commissionRefundPolicy: 'proportional_reversal' | 'full_refund_only' | 'no_reversal' | 'pending_decision';
      commissionEffectiveFrom: string | null;
      scheduledCommissionConfig: Record<string, any> | null;
      razorpayRouteEnabled: boolean;
      categoryOverrideCount: number;
      businessOverrideCount: number;
      taxConfiguration: {
        taxConfigured: boolean;
        defaultTaxRatePercent: number | null;
        status: 'not_configured';
        note: string;
      };
    };
    deliveryDefaultsSummary: {
      platformDeliveryEnabled: boolean;
      pickupEnabled: boolean;
      merchantDeliveryEnabled: boolean;
      thirdPartyDeliveryEnabled: boolean;
      enforceGlobalServiceAreas: boolean;
      defaultDeliveryCharge: number | null;
      minOrderAmountForDelivery: number;
      freeDeliveryThreshold: number | null;
      defaultEstimatedTimeMin: number | null;
      defaultEstimatedTimeMax: number | null;
      maxDeliveryDistanceKm: number | null;
      currency: 'INR';
      activePlatformZones: number;
      totalPlatformZones: number;
      thirdPartyProviderConfigured: boolean;
      manageEndpoint: string;
    };
    settingsVersion: number;
    updatedBy?: string;
    updatedByEmail?: string;
    updatedByRole?: string;
    lastUpdatedAt?: string | null;
  };
  integrations: {
    notifications: {
      inApp: { configured: boolean; status: 'active'; provider: string; note: string };
      email: { configured: boolean; status: 'configured' | 'not_configured'; provider: string; note: string };
      sms: { configured: boolean; status: 'not_configured'; provider: string; note: string };
      whatsapp: { configured: boolean; status: 'not_configured'; provider: string; note: string };
    };
    securityPosture: {
      jwtAccessTokenTtl: string;
      jwtRefreshTokenTtl: string;
      jwtSecretConfigured: boolean;
      refreshSecretConfigured: boolean;
      paymentGatewayMode: string;
      webhookSignatureVerificationConfigured: boolean;
      rbacEnforcedOnBackend: boolean;
      superAdminRouteIsolation: boolean;
      immutableAuditLogs: boolean;
      adminLockoutProtection: string;
      secretsExposureNote: string;
    };
  };
  recentChangeHistory: PlatformSettingsAuditEntry[];
}

export type LoyaltyTierKey = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface LoyaltyTierConfig {
  key: LoyaltyTierKey;
  name: string;
  description: string;
  minQualifyingPoints: number;
  minQualifyingSpend: number;
  bonusEarnMultiplier: number;
  badgeColor: string;
  benefits: string[];
}

export interface LoyaltyConfig {
  enabled: boolean;
  pointsPerAmount: number;
  amountStep: number;
  roundingMode: 'floor' | 'round' | 'ceil';
  qualifyingOrderStatuses: string[];
  minOrderAmountForPoints: number;
  maxPointsPerOrder: number | null;
  includeTaxAndDelivery: boolean;
  pointsToInrRate: number;
  minRedemptionPoints: number;
  maxRedemptionPointsPerReward: number;
  rewardValidityDays: number;
  pointsExpiryDays: number | null;
  expiryReminderDays: number;
  reversePointsOnRefundOrCancel: boolean;
  clawbackShortfallPolicy: 'clamp_zero' | 'allow_negative';
  tierEvaluationWindowDays: number | null;
  tierDowngradePolicy: 'never_downgrade' | 'rolling_window_step_down';
  tiers: LoyaltyTierConfig[];
}

export interface ReferralConfig {
  enabled: boolean;
  referrerRewardPoints: number;
  refereeRewardPoints: number;
  qualifyingAction: 'first_completed_paid_order';
  minQualifyingOrderAmount: number;
  maxSuccessfulReferralsPerUser: number | null;
  rewardClaimWindowDays: number;
  campaignExpiresAt: string | null;
  reverseOnQualifyingOrderRefund: boolean;
  suspiciousDailyReferralThreshold: number;
}

export interface CustomerLoyaltySummary {
  account: {
    _id: string;
    customer: string;
    referralCode: string;
    availablePoints: number;
    lifetimePointsEarned: number;
    lifetimePointsRedeemed: number;
    lifetimePointsExpired: number;
    lifetimePointsReversed: number;
    qualifyingSpendTotal: number;
    currentTier: LoyaltyTierKey;
    highestTierReached: LoyaltyTierKey;
    tierUpdatedAt?: string | null;
  };
  expiry: {
    pointsExpiryDays: number | null;
    pointsExpiringSoon: number;
    nextExpiryDate: string | null;
  };
  tier: {
    current: LoyaltyTierConfig;
    next: LoyaltyTierConfig | null;
    allTiers: LoyaltyTierConfig[];
    qualifyingPointsInWindow: number;
    qualifyingSpendInWindow: number;
    pointsNeededForNextTier: number;
    spendNeededForNextTier: number;
    evaluationWindowDays: number | null;
    downgradePolicy: string;
  };
  programConfig: {
    loyaltyEnabled: boolean;
    referralEnabled: boolean;
    pointsPerAmount: number;
    amountStep: number;
    minOrderAmountForPoints: number;
    pointsToInrRate: number;
    minRedemptionPoints: number;
    maxRedemptionPointsPerReward: number;
    rewardValidityDays: number;
    reversePointsOnRefundOrCancel: boolean;
    clawbackShortfallPolicy: string;
    qualifyingOrderStatuses: string[];
  };
  activeVouchers: Array<{
    _id: string;
    rewardTitle: string;
    rewardType: string;
    pointsSpent: number;
    rewardValue: number;
    discountType: 'fixed' | 'percentage';
    minimumOrder: number;
    couponCode: string;
    expiresAt: string;
    status: string;
  }>;
}

export interface LoyaltyRewardItem {
  _id: string;
  title: string;
  description: string;
  rewardType: 'discount_coupon' | 'fixed_checkout_discount' | 'special_reward';
  pointsRequired: number;
  rewardValue: number;
  discountType: 'fixed' | 'percentage';
  minimumOrder: number;
  maximumDiscount?: number | null;
  validityDays: number;
  maxRedemptionsPerCustomer?: number | null;
  totalQuota?: number | null;
  redeemedCount: number;
  minTierRequired: LoyaltyTierKey;
  isActive: boolean;
  usedByCustomer?: number;
  tierEligible?: boolean;
  customerLimitReached?: boolean;
  globalExhausted?: boolean;
  canRedeemNow?: boolean;
}

export interface LoyaltyTransactionItem {
  _id: string;
  type: string;
  pointsDelta: number;
  balanceAfter: number;
  status: 'completed' | 'expired' | 'reversed';
  source: string;
  orderNumber?: string;
  couponCode?: string;
  expiresAt?: string | null;
  reason: string;
  createdAt: string;
}

export interface CustomerReferralSummary {
  referralCode: string;
  sharePath: string;
  config: {
    enabled: boolean;
    referrerRewardPoints: number;
    refereeRewardPoints: number;
    qualifyingAction: string;
    minQualifyingOrderAmount: number;
    maxSuccessfulReferralsPerUser: number | null;
    rewardClaimWindowDays: number;
    campaignExpiresAt: string | null;
  };
  stats: {
    totalReferred: number;
    pendingCount: number;
    rewardedCount: number;
    reversedCount: number;
    totalPointsEarnedFromReferrals: number;
    remainingQuota: number | null;
  };
  incomingReferral?: {
    status: string;
    referralCodeUsed: string;
    refereePointsAwarded: number;
    qualifyingOrderNumber?: string;
    rewardedAt?: string | null;
    expiresAt?: string | null;
  } | null;
  referrals: Array<{
    _id: string;
    referredDisplayName: string;
    status: string;
    referrerPointsAwarded: number;
    qualifyingOrderAmount: number;
    qualifiedAt?: string | null;
    rewardedAt?: string | null;
    expiresAt?: string | null;
    createdAt: string;
  }>;
}

