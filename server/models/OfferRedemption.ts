import mongoose, { Schema } from 'mongoose';
import { CouponOwnershipType } from './Offer.js';

export type OfferRedemptionStatus = 'active' | 'restored';

export interface IOfferRedemption {
  _id: string;
  offer: string;
  ownershipType: CouponOwnershipType;
  campaign?: string | null;
  business: string;
  customer: string;
  customerName: string;
  order: string;
  orderNumber: string;
  couponCode?: string;
  offerTitle: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  discountAmount: number;
  subtotalBeforeDiscount: number;
  finalTotal: number;
  slotIndex?: number | null;
  status: OfferRedemptionStatus;
  restoredAt?: Date | null;
  restoredReason?: string;
  restoredBy?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const OfferRedemptionSchema = new Schema<IOfferRedemption>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  offer: { type: String, required: true, index: true },
  ownershipType: {
    type: String,
    enum: ['merchant', 'platform', 'campaign'],
    default: 'merchant',
    index: true,
  },
  campaign: { type: String, default: null, index: true },
  business: { type: String, required: true, index: true },
  customer: { type: String, required: true },
  customerName: { type: String, default: 'Customer' },
  order: { type: String, required: true, unique: true },
  orderNumber: { type: String, required: true },
  couponCode: { type: String, default: '' },
  offerTitle: { type: String, required: true },
  discountType: { type: String, enum: ['percentage', 'fixed'], required: true },
  discountValue: { type: Number, required: true },
  discountAmount: { type: Number, required: true, min: 0 },
  subtotalBeforeDiscount: { type: Number, required: true, min: 0 },
  finalTotal: { type: Number, required: true, min: 0 },
  slotIndex: { type: Number, default: null },
  status: {
    type: String,
    enum: ['active', 'restored'],
    default: 'active',
    index: true,
  },
  restoredAt: { type: Date, default: null },
  restoredReason: { type: String, default: '' },
  restoredBy: { type: String, default: null },
}, {
  timestamps: true,
});

OfferRedemptionSchema.index({ offer: 1, customer: 1, status: 1 });
OfferRedemptionSchema.index({ customer: 1, status: 1, createdAt: -1 });
OfferRedemptionSchema.index({ business: 1, createdAt: -1 });
OfferRedemptionSchema.index({ campaign: 1, createdAt: -1 });
OfferRedemptionSchema.index(
  { offer: 1, customer: 1, slotIndex: 1 },
  {
    name: 'unique_per_customer_offer_slot',
    unique: true,
    partialFilterExpression: {
      slotIndex: { $gte: 1 },
    },
  }
);

export const OfferRedemption =
  mongoose.models.OfferRedemption ||
  mongoose.model<IOfferRedemption>('OfferRedemption', OfferRedemptionSchema);
