import mongoose, { Schema } from 'mongoose';
import { LoyaltyTierKey } from './LoyaltyAccount.js';

export const LOYALTY_REWARD_TYPES = [
  'discount_coupon',
  'fixed_checkout_discount',
  'special_reward',
] as const;

export type LoyaltyRewardType = (typeof LOYALTY_REWARD_TYPES)[number];

export interface ILoyaltyReward {
  _id: string;
  title: string;
  description: string;
  rewardType: LoyaltyRewardType;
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
  isDefaultSeeded?: boolean;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyRewardSchema = new Schema<ILoyaltyReward>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: '', trim: true, maxlength: 500 },
    rewardType: {
      type: String,
      enum: LOYALTY_REWARD_TYPES,
      default: 'discount_coupon',
      required: true,
    },
    pointsRequired: { type: Number, required: true, min: 1 },
    rewardValue: { type: Number, required: true, min: 1 },
    discountType: {
      type: String,
      enum: ['fixed', 'percentage'],
      default: 'fixed',
    },
    minimumOrder: { type: Number, default: 0, min: 0 },
    maximumDiscount: { type: Number, default: null },
    validityDays: { type: Number, default: 30, min: 1, max: 365 },
    maxRedemptionsPerCustomer: { type: Number, default: null, min: 1 },
    totalQuota: { type: Number, default: null, min: 1 },
    redeemedCount: { type: Number, default: 0, min: 0 },
    minTierRequired: {
      type: String,
      enum: ['bronze', 'silver', 'gold', 'platinum'],
      default: 'bronze',
    },
    isActive: { type: Boolean, default: true, index: true },
    isDefaultSeeded: { type: Boolean, default: false },
    createdBy: { type: String, default: null },
    updatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

LoyaltyRewardSchema.index({ isActive: 1, pointsRequired: 1 });

export const LoyaltyReward =
  mongoose.models.LoyaltyReward ||
  mongoose.model<ILoyaltyReward>('LoyaltyReward', LoyaltyRewardSchema);
