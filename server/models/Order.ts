import mongoose, { Schema, Document } from 'mongoose';

export interface IOrderItem {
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
  couponCode?: string | null;
  totalAmount: number;
  deliveryType: 'delivery' | 'pickup';
  deliveryAddress?: {
    street?: string;
    city?: string;
    state?: string;
    postalCode?: string;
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
    name: { type: String, required: true },
    price: { type: Number, required: true, min: [0, 'Item price cannot be negative'] },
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
  couponCode: { type: String, default: null },
  totalAmount: { type: Number, required: true, min: [0, 'Total amount cannot be negative'] },
  deliveryType: { type: String, enum: ['delivery', 'pickup'], default: 'pickup' },
  deliveryAddress: {
    street: String,
    city: String,
    state: String,
    postalCode: String,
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
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

export const Order = mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema);
