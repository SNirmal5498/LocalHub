import mongoose, { Schema } from 'mongoose';

export type LoyaltyTierKey = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface ILoyaltyAccount {
  _id: string;
  customer: string;
  referralCode: string;
  availablePoints: number;
  lifetimePointsEarned: number;
  lifetimePointsRedeemed: number;
  lifetimePointsExpired: number;
  lifetimePointsReversed: number;
  qualifyingSpendTotal: number;
  currentTier: LoyaltyTierKey;
  highestTierReached: LoyaltyTierKey;
  tierUpdatedAt?: Date | null;
  tierEvaluatedAt?: Date | null;
  referredByUserId?: string | null;
  referralCodeUsedAtSignup?: string;
  expiryReminderSentKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyAccountSchema = new Schema<ILoyaltyAccount>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    customer: { type: String, required: true, unique: true, index: true },
    referralCode: { type: String, required: true, uppercase: true, trim: true },
    availablePoints: { type: Number, default: 0 },
    lifetimePointsEarned: { type: Number, default: 0, min: 0 },
    lifetimePointsRedeemed: { type: Number, default: 0, min: 0 },
    lifetimePointsExpired: { type: Number, default: 0, min: 0 },
    lifetimePointsReversed: { type: Number, default: 0, min: 0 },
    qualifyingSpendTotal: { type: Number, default: 0, min: 0 },
    currentTier: {
      type: String,
      enum: ['bronze', 'silver', 'gold', 'platinum'],
      default: 'bronze',
      index: true,
    },
    highestTierReached: {
      type: String,
      enum: ['bronze', 'silver', 'gold', 'platinum'],
      default: 'bronze',
    },
    tierUpdatedAt: { type: Date, default: null },
    tierEvaluatedAt: { type: Date, default: null },
    referredByUserId: { type: String, default: null, index: true },
    referralCodeUsedAtSignup: { type: String, default: '', uppercase: true, trim: true },
    expiryReminderSentKey: { type: String, default: '', trim: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

LoyaltyAccountSchema.index(
  { referralCode: 1 },
  {
    name: 'unique_customer_referral_code',
    unique: true,
    partialFilterExpression: { referralCode: { $gt: '' } },
  }
);

export const LoyaltyAccount =
  mongoose.models.LoyaltyAccount ||
  mongoose.model<ILoyaltyAccount>('LoyaltyAccount', LoyaltyAccountSchema);
