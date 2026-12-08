import mongoose, { Schema } from 'mongoose';
import { LoyaltyRewardType } from './LoyaltyReward.js';

export interface ILoyaltyRedemption {
  _id: string;
  customer: string;
  rewardId?: string | null;
  rewardTitle: string;
  rewardType: LoyaltyRewardType | 'points_conversion';
  pointsSpent: number;
  rewardValue: number;
  discountType: 'fixed' | 'percentage';
  minimumOrder: number;
  maximumDiscount?: number | null;
  couponCode: string;
  offerId?: string | null;
  slotIndex?: number | null;
  status: 'active' | 'used' | 'expired' | 'revoked';
  expiresAt: Date;
  usedOnOrderId?: string | null;
  usedAt?: Date | null;
  transactionId?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyRedemptionSchema = new Schema<ILoyaltyRedemption>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    customer: { type: String, required: true, index: true },
    rewardId: { type: String, default: null, index: true },
    rewardTitle: { type: String, required: true, trim: true },
    rewardType: {
      type: String,
      enum: ['discount_coupon', 'fixed_checkout_discount', 'special_reward', 'points_conversion'],
      required: true,
    },
    pointsSpent: { type: Number, required: true, min: 1 },
    rewardValue: { type: Number, required: true, min: 1 },
    discountType: { type: String, enum: ['fixed', 'percentage'], default: 'fixed' },
    minimumOrder: { type: Number, default: 0, min: 0 },
    maximumDiscount: { type: Number, default: null },
    couponCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    offerId: { type: String, default: null, index: true },
    slotIndex: { type: Number, default: null },
    status: {
      type: String,
      enum: ['active', 'used', 'expired', 'revoked'],
      default: 'active',
      index: true,
    },
    expiresAt: { type: Date, required: true, index: true },
    usedOnOrderId: { type: String, default: null },
    usedAt: { type: Date, default: null },
    transactionId: { type: String, default: null },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

LoyaltyRedemptionSchema.index({ customer: 1, createdAt: -1 });
LoyaltyRedemptionSchema.index(
  { customer: 1, rewardId: 1, slotIndex: 1 },
  {
    name: 'unique_customer_loyalty_reward_slot',
    unique: true,
    partialFilterExpression: {
      rewardId: { $type: 'string' },
      slotIndex: { $gte: 1 },
    },
  }
);

export const LoyaltyRedemption =
  mongoose.models.LoyaltyRedemption ||
  mongoose.model<ILoyaltyRedemption>('LoyaltyRedemption', LoyaltyRedemptionSchema);
