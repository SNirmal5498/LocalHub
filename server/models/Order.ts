import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderItem {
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

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

export interface IOrderPaymentHistoryEntry {
  previousStatus: string | null;
  newStatus: PaymentStatus;
  actor: string;
  actorRole: string;
  method: string;
  amount: number;
  currency: string;
  reference?: string;
  reason?: string;
  timestamp: Date;
}

export interface IOrderStatusHistoryEntry {
  previousStatus: string | null;
  newStatus: string;
  actor: string;
  actorRole: string;
  reason?: string;
  timestamp: Date;
}

export interface IOrderDeliverySnapshot {
  fulfillmentMethod: 'delivery' | 'pickup';
  pricingMode: 'zone_fixed' | 'zone_distance' | 'store_default_free' | 'store_default_fixed' | 'pickup_free';
  zoneId?: string | null;
  zoneName?: string;
  zoneType?: 'pincode' | 'locality' | 'radius' | null;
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
  capturedAt: Date;
}

export interface IOrderFinancialSnapshot {
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  commissionSource: 'business_override' | 'platform_default' | 'unconfigured';
  commissionBasis: 'order_total' | 'product_subtotal_after_discount';
  commissionBaseAmount: number;
  platformCommissionAmount: number;
  taxAmount: number;
  otherDeductionsAmount: number;
  capturedAt: Date;
}

export interface IOrderPricingSnapshot {
  currency: 'INR';
  itemSubtotal: number;
  discountAmount: number;
  deliveryCharge: number;
  taxAmount: number;
  taxConfigured: boolean;
  taxRatePercent: number | null;
  totalAmount: number;
  capturedAt: Date;
}

export interface IOrder {
  _id: string;
  orderNumber: string;
  customer: string;
  customerName: string;
  business: string;
  businessName: string;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  taxAmount?: number;
  deliveryFee: number;
  refundedAmount?: number;
  deliveryZoneId?: string | null;
  deliveryZoneName?: string;
  deliverySnapshot?: IOrderDeliverySnapshot | null;
  pricingSnapshot?: IOrderPricingSnapshot | null;
  financialSnapshot?: IOrderFinancialSnapshot | null;
  settlementId?: string | null;
  settlementStatus?: 'unsettled' | 'pending' | 'eligible' | 'processing' | 'completed' | 'failed' | 'reversed' | null;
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
    street?: string;
    area?: string;
    landmark?: string;
    city?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    latitude?: number | null;
    longitude?: number | null;
  } | null;
  phone: string;
  notes?: string;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  paymentReference?: string | null;
  paymentConfirmedBy?: string | null;
  paymentConfirmedAt?: Date | null;
  paymentHistory?: IOrderPaymentHistoryEntry[];
  orderStatus: 'Pending' | 'Accepted' | 'Preparing' | 'Ready' | 'Out for Delivery' | 'Completed' | 'Cancelled' | 'Rejected';
  statusHistory?: IOrderStatusHistoryEntry[];
  inventoryRestored?: boolean;
  inventoryRestoredAt?: Date | null;
  inventoryRestoredReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrderSchema = new Schema<IOrder>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  orderNumber: { type: String, required: true, unique: true, index: true },
  customer: { type: String, required: true, index: true },
  customerName: { type: String, required: true },
  business: { type: String, required: true, index: true },
  businessName: { type: String, required: true },
  items: [{
    product: { type: String, required: true },
    variantId: { type: String, default: null },
    variantName: { type: String, default: '' },
    variantOptions: { type: Schema.Types.Mixed, default: null },
    variantSku: { type: String, default: '' },
    sku: { type: String, default: '' },
    name: { type: String, required: true },
    price: { type: Number, required: true, min: [0, 'Item price cannot be negative'] },
    originalPrice: { type: Number, default: null, min: [0, 'Original price cannot be negative'] },
    lineSubtotal: { type: Number, default: null, min: [0, 'Line subtotal cannot be negative'] },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Quantity must be at least 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Quantity must be a whole integer',
      },
    },
    image: { type: String, default: '' },
  }],
  subtotal: { type: Number, required: true, min: [0, 'Subtotal cannot be negative'] },
  discount: { type: Number, default: 0, min: [0, 'Discount cannot be negative'] },
  taxAmount: { type: Number, default: 0, min: [0, 'Tax amount cannot be negative'] },
  deliveryFee: { type: Number, default: 0, min: [0, 'Delivery fee cannot be negative'] },
  refundedAmount: { type: Number, default: 0, min: [0, 'Refunded amount cannot be negative'] },
  deliveryZoneId: { type: String, default: null, index: true },
  deliveryZoneName: { type: String, default: '' },
  deliverySnapshot: { type: Schema.Types.Mixed, default: null },
  pricingSnapshot: { type: Schema.Types.Mixed, default: null },
  financialSnapshot: { type: Schema.Types.Mixed, default: null },
  settlementId: { type: String, default: null, index: true },
  settlementStatus: {
    type: String,
    enum: ['unsettled', 'pending', 'eligible', 'processing', 'completed', 'failed', 'reversed', null],
    default: 'unsettled',
  },
  couponCode: { type: String, default: null },
  appliedOfferId: { type: String, default: null },
  appliedOfferTitle: { type: String, default: '' },
  appliedOfferSnapshot: { type: Schema.Types.Mixed, default: null },
  totalAmount: { type: Number, required: true, min: [0, 'Total amount cannot be negative'] },
  deliveryType: { type: String, enum: ['delivery', 'pickup'], default: 'pickup' },
  deliveryAddress: {
    addressId: { type: String, default: null },
    fullName: String,
    phone: String,
    addressType: String,
    label: String,
    houseNumber: String,
    street: String,
    area: String,
    landmark: String,
    city: String,
    state: String,
    postalCode: String,
    country: String,
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
  },
  phone: { type: String, default: '' },
  notes: { type: String, default: '' },
  paymentMethod: { type: String, default: 'cod' },
  paymentStatus: { type: String, enum: ['pending', 'paid', 'failed', 'refunded'], default: 'pending' },
  paymentReference: { type: String, default: null },
  paymentConfirmedBy: { type: String, default: null },
  paymentConfirmedAt: { type: Date, default: null },
  paymentHistory: [{
    previousStatus: { type: String, default: null },
    newStatus: { type: String, enum: ['pending', 'paid', 'failed', 'refunded'], required: true },
    actor: { type: String, required: true },
    actorRole: { type: String, required: true },
    method: { type: String, required: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'INR' },
    reference: { type: String, default: '' },
    reason: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  }],
  orderStatus: {
    type: String,
    enum: ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed', 'Cancelled', 'Rejected'],
    default: 'Pending',
    index: true,
  },
  statusHistory: [{
    previousStatus: { type: String, default: null },
    newStatus: { type: String, required: true },
    actor: { type: String, required: true },
    actorRole: { type: String, required: true },
    reason: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  }],
  inventoryRestored: { type: Boolean, default: false },
  inventoryRestoredAt: { type: Date, default: null },
  inventoryRestoredReason: { type: String, default: '' },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

OrderSchema.index({ business: 1, createdAt: -1 });
OrderSchema.index({ business: 1, paymentStatus: 1, orderStatus: 1, createdAt: -1 });
OrderSchema.index({ business: 1, customer: 1, createdAt: -1 });

export const Order = mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema);
