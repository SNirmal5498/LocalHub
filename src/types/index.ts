export type UserRole = 'customer' | 'owner' | 'business_owner' | 'admin' | 'superadmin';

export type AddressType = 'Home' | 'Work' | 'Other';

export interface UserAddress {
  _id?: string;
  fullName: string;
  phone: string;
  houseNumber: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  landmark?: string;
  addressType: AddressType;
  label?: string;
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
  description?: string;
  price: number;
  discountPrice?: number | null;
  category: string;
  images: string[];
  stock: number;
  isAvailable: boolean;
  sku?: string;
  tags?: string[];
  hasVariants?: boolean;
  variantAttributes?: string[];
  variants?: ProductVariant[];
  minVariantPrice?: number | null;
  maxVariantPrice?: number | null;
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
  couponCode?: string;
  startDate?: string;
  endDate?: string;
  minimumOrder?: number;
  maximumDiscount?: number | null;
  applicableProducts?: string[];
  isActive: boolean;
  businessName?: string;
  businessSlug?: string;
  businessCity?: string;
  businessLogo?: string;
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
  name: string;
  price: number;
  quantity: number;
  image?: string;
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
  couponCode?: string | null;
  totalAmount: number;
  deliveryType: 'delivery' | 'pickup';
  deliveryAddress?: {
    street: string;
    city: string;
    state: string;
    postalCode: string;
  } | null;
  phone: string;
  notes?: string;
  paymentMethod: 'cod' | 'pay_at_store';
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  orderStatus: OrderStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Review {
  _id: string;
  customer: string;
  customerName: string;
  business: string;
  businessName?: string;
  order?: string | null;
  rating: number;
  comment: string;
  ownerResponse?: string | null;
  status?: 'published' | 'hidden' | 'flagged';
  moderationReason?: string;
  moderatedBy?: string;
  moderatedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Notification {
  _id: string;
  user: string;
  title: string;
  message: string;
  type: 'order' | 'review' | 'offer' | 'message';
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
