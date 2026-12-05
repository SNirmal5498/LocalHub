import mongoose, { Schema } from 'mongoose';

export interface ICartItem {
  productId: string;
  variantId?: string | null;
  /** Informational store snapshot captured on write; never trusted over MongoDB Product.business. */
  businessId?: string | null;
  quantity: number;
  addedUnitPrice?: number | null;
  addedAt: Date;
}

export interface ICart {
  _id: string;
  customer: string;
  businessId?: string | null;
  businessName?: string | null;
  couponCode?: string | null;
  items: ICartItem[];
  createdAt: Date;
  updatedAt: Date;
}

const CartItemSchema = new Schema<ICartItem>(
  {
    productId: { type: String, required: true, trim: true },
    variantId: { type: String, default: null },
    businessId: { type: String, default: null },
    quantity: {
      type: Number,
      required: true,
      min: [1, 'Cart item quantity must be at least 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Cart item quantity must be a whole integer',
      },
    },
    addedUnitPrice: { type: Number, default: null },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const CartSchema = new Schema<ICart>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    customer: { type: String, required: true, unique: true, index: true },
    businessId: { type: String, default: null, index: true },
    businessName: { type: String, default: null },
    couponCode: { type: String, default: null },
    items: { type: [CartItemSchema], default: [] },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

CartSchema.pre('save', function () {
  if (!Array.isArray(this.items) || this.items.length === 0) {
    this.businessId = null;
    this.businessName = null;
    this.couponCode = null;
  }
});

export const Cart = mongoose.models.Cart || mongoose.model<ICart>('Cart', CartSchema);
