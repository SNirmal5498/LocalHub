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
