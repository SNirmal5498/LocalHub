import mongoose, { Schema } from 'mongoose';

export const LOYALTY_TRANSACTION_TYPES = [
  'earn_order',
  'redeem_reward',
  'reverse_refund',
  'reverse_cancel',
  'referral_referrer_bonus',
  'referral_referee_bonus',
  'referral_clawback',
  'points_expired',
  'admin_credit',
  'admin_debit',
] as const;

export type LoyaltyTransactionType = (typeof LOYALTY_TRANSACTION_TYPES)[number];

export type LoyaltyTransactionSource =
  | 'order'
  | 'redemption'
  | 'referral'
  | 'expiry_job'
  | 'superadmin';

export interface ILoyaltyTransaction {
  _id: string;
  customer: string;
  type: LoyaltyTransactionType;
  pointsDelta: number;
  remainingPoints: number;
  balanceAfter: number;
  status: 'completed' | 'expired' | 'reversed';
  source: LoyaltyTransactionSource;
  orderId?: string | null;
  orderNumber?: string;
  rewardId?: string | null;
  redemptionId?: string | null;
  referralId?: string | null;
  couponCode?: string;
  expiresAt?: Date | null;
  expiredAt?: Date | null;
  reason: string;
  actorId?: string;
  actorRole?: string;
  idempotencyKey?: string;
  metadata?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

const LoyaltyTransactionSchema = new Schema<ILoyaltyTransaction>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    customer: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: LOYALTY_TRANSACTION_TYPES,
      required: true,
      index: true,
    },
    pointsDelta: { type: Number, required: true },
    remainingPoints: { type: Number, default: 0, min: 0 },
    balanceAfter: { type: Number, required: true },
    status: {
      type: String,
      enum: ['completed', 'expired', 'reversed'],
      default: 'completed',
      index: true,
    },
    source: {
      type: String,
      enum: ['order', 'redemption', 'referral', 'expiry_job', 'superadmin'],
      required: true,
    },
    orderId: { type: String, default: null, index: true },
    orderNumber: { type: String, default: '', trim: true },
    rewardId: { type: String, default: null },
    redemptionId: { type: String, default: null },
    referralId: { type: String, default: null, index: true },
    couponCode: { type: String, default: '', uppercase: true, trim: true },
    expiresAt: { type: Date, default: null, index: true },
    expiredAt: { type: Date, default: null },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    actorId: { type: String, default: 'system', trim: true },
    actorRole: { type: String, default: 'system', trim: true },
    idempotencyKey: { type: String, default: undefined, trim: true },
    metadata: { type: Schema.Types.Mixed, default: undefined },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

LoyaltyTransactionSchema.index({ customer: 1, createdAt: -1 });
LoyaltyTransactionSchema.index({ customer: 1, status: 1, expiresAt: 1 });
LoyaltyTransactionSchema.index(
  { idempotencyKey: 1 },
  {
    name: 'unique_loyalty_tx_idempotency',
    unique: true,
    sparse: true,
  }
);

export const LoyaltyTransaction =
  mongoose.models.LoyaltyTransaction ||
  mongoose.model<ILoyaltyTransaction>('LoyaltyTransaction', LoyaltyTransactionSchema);
