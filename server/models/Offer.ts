import mongoose, { Schema } from 'mongoose';

export type OfferScope = 'storewide' | 'products' | 'categories' | 'platform_wide' | 'businesses';
export type CouponOwnershipType = 'merchant' | 'platform' | 'campaign';

export interface IOffer {
  _id: string;
  ownershipType: CouponOwnershipType;
  business?: string | null;
  campaign?: string | null;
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
  applicableBusinesses?: string[];
  applicableProducts?: string[];
  applicableCategories?: string[];
  restrictedToCustomerId?: string | null;
  firstOrderOnly?: boolean;
  newCustomerOnly?: boolean;
  newCustomerWindowDays?: number | null;
  restoreOnCancel?: boolean;
  restoreOnFullRefund?: boolean;
  isSuspendedByAdmin?: boolean;
  suspendedReason?: string;
  suspendedBy?: string | null;
  suspendedAt?: Date | null;
  createdBy?: string | null;
  createdByName?: string;
  createdByRole?: string;
  updatedBy?: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const OfferSchema = new Schema<IOffer>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  ownershipType: {
    type: String,
    enum: ['merchant', 'platform', 'campaign'],
    default: 'merchant',
    index: true,
  },
  business: { type: String, default: null, index: true },
  campaign: { type: String, default: null, index: true },
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  discountType: { type: String, enum: ['percentage', 'fixed'], required: true },
  discountValue: { type: Number, required: true, min: [0.01, 'Discount value must be greater than 0'] },
  scope: {
    type: String,
    enum: ['storewide', 'products', 'categories', 'platform_wide', 'businesses'],
    default: 'storewide',
  },
  couponCode: { type: String, uppercase: true, trim: true, default: '' },
  startDate: { type: String },
  endDate: { type: String },
  minimumOrder: { type: Number, default: 0, min: [0, 'Minimum order cannot be negative'] },
  maximumDiscount: { type: Number, default: null },
  usageLimit: { type: Number, default: null },
  perCustomerLimit: { type: Number, default: null },
  usedCount: { type: Number, default: 0, min: 0 },
  totalDiscountGiven: { type: Number, default: 0, min: 0 },
  applicableBusinesses: [{ type: String }],
  applicableProducts: [{ type: String }],
  applicableCategories: [{ type: String }],
  restrictedToCustomerId: { type: String, default: null, index: true },
  firstOrderOnly: { type: Boolean, default: false },
  newCustomerOnly: { type: Boolean, default: false },
  newCustomerWindowDays: { type: Number, default: 30, min: 1, max: 365 },
  restoreOnCancel: { type: Boolean, default: false },
  restoreOnFullRefund: { type: Boolean, default: false },
  isSuspendedByAdmin: { type: Boolean, default: false, index: true },
  suspendedReason: { type: String, default: '', trim: true },
  suspendedBy: { type: String, default: null },
  suspendedAt: { type: Date, default: null },
  createdBy: { type: String, default: null },
  createdByName: { type: String, default: '' },
  createdByRole: { type: String, default: '' },
  updatedBy: { type: String, default: null },
  isActive: { type: Boolean, default: true },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

OfferSchema.index({ business: 1, createdAt: -1 });
OfferSchema.index({ business: 1, isActive: 1, startDate: 1, endDate: 1 });
OfferSchema.index({ ownershipType: 1, isActive: 1, isSuspendedByAdmin: 1, startDate: 1, endDate: 1 });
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
OfferSchema.index(
  { couponCode: 1 },
  {
    name: 'unique_active_platform_campaign_coupon',
    unique: true,
    partialFilterExpression: {
      isActive: true,
      couponCode: { $gt: '' },
      ownershipType: { $in: ['platform', 'campaign'] },
    },
  }
);

export const Offer = mongoose.models.Offer || mongoose.model<IOffer>('Offer', OfferSchema);
