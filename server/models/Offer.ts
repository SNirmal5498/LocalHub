import mongoose, { Schema } from 'mongoose';

export type OfferScope = 'storewide' | 'products' | 'categories';

export interface IOffer {
  _id: string;
  business: string;
  title: string;
  description?: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  scope: OfferScope;
  couponCode?: string;
  startDate?: string;
  endDate?: string;
  minimumOrder?: number;
  maximumDiscount?: number | null;
  usageLimit?: number | null;
  perCustomerLimit?: number | null;
  usedCount: number;
  totalDiscountGiven: number;
  applicableProducts?: string[];
  applicableCategories?: string[];
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const OfferSchema = new Schema<IOffer>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  business: { type: String, required: true, index: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  discountType: { type: String, enum: ['percentage', 'fixed'], required: true },
  discountValue: { type: Number, required: true, min: [0.01, 'Discount value must be greater than 0'] },
  scope: { type: String, enum: ['storewide', 'products', 'categories'], default: 'storewide' },
  couponCode: { type: String, uppercase: true, trim: true, default: '' },
  startDate: { type: String },
  endDate: { type: String },
  minimumOrder: { type: Number, default: 0, min: [0, 'Minimum order cannot be negative'] },
  maximumDiscount: { type: Number, default: null },
  usageLimit: { type: Number, default: null },
  perCustomerLimit: { type: Number, default: null },
  usedCount: { type: Number, default: 0, min: 0 },
  totalDiscountGiven: { type: Number, default: 0, min: 0 },
  applicableProducts: [{ type: String }],
  applicableCategories: [{ type: String }],
  isActive: { type: Boolean, default: true },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

OfferSchema.index({ business: 1, isActive: 1, startDate: 1, endDate: 1 });
OfferSchema.index(
  { business: 1, couponCode: 1 },
  {
    name: 'unique_active_coupon_per_business',
    unique: true,
    partialFilterExpression: {
      isActive: true,
      couponCode: { $gt: '' },
    },
  }
);

export const Offer = mongoose.models.Offer || mongoose.model<IOffer>('Offer', OfferSchema);
