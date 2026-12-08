import mongoose, { Schema } from 'mongoose';

export const REFERRAL_STATUSES = [
  'pending',
  'qualified',
  'rewarded',
  'reversed',
  'rejected',
  'expired',
] as const;

export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export interface IReferralRecord {
  _id: string;
  referrerCustomer: string;
  referredCustomer: string;
  referralCodeUsed: string;
  status: ReferralStatus;
  qualifyingOrderId?: string | null;
  qualifyingOrderNumber?: string;
  qualifyingOrderAmount: number;
  qualifiedAt?: Date | null;
  referrerPointsAwarded: number;
  refereePointsAwarded: number;
  referrerTransactionId?: string | null;
  refereeTransactionId?: string | null;
  rewardedAt?: Date | null;
  reversedAt?: Date | null;
  reversalReason?: string;
  expiresAt?: Date | null;
  suspiciousFlags: string[];
  isFlaggedForReview: boolean;
  adminReviewStatus: 'none' | 'under_review' | 'cleared' | 'confirmed_abuse';
  adminReviewNote?: string;
  reviewedBy?: string | null;
  reviewedAt?: Date | null;
  signupIpHash?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ReferralRecordSchema = new Schema<IReferralRecord>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    referrerCustomer: { type: String, required: true, index: true },
    referredCustomer: { type: String, required: true, unique: true, index: true },
    referralCodeUsed: { type: String, required: true, uppercase: true, trim: true, index: true },
    status: {
      type: String,
      enum: REFERRAL_STATUSES,
      default: 'pending',
      index: true,
    },
    qualifyingOrderId: { type: String, default: null, index: true },
    qualifyingOrderNumber: { type: String, default: '', trim: true },
    qualifyingOrderAmount: { type: Number, default: 0, min: 0 },
    qualifiedAt: { type: Date, default: null },
    referrerPointsAwarded: { type: Number, default: 0, min: 0 },
    refereePointsAwarded: { type: Number, default: 0, min: 0 },
    referrerTransactionId: { type: String, default: null },
    refereeTransactionId: { type: String, default: null },
    rewardedAt: { type: Date, default: null },
    reversedAt: { type: Date, default: null },
    reversalReason: { type: String, default: '', trim: true },
    expiresAt: { type: Date, default: null, index: true },
    suspiciousFlags: { type: [String], default: [] },
    isFlaggedForReview: { type: Boolean, default: false, index: true },
    adminReviewStatus: {
      type: String,
      enum: ['none', 'under_review', 'cleared', 'confirmed_abuse'],
      default: 'none',
    },
    adminReviewNote: { type: String, default: '', trim: true },
    reviewedBy: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
    signupIpHash: { type: String, default: '', trim: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

ReferralRecordSchema.index({ referrerCustomer: 1, status: 1, createdAt: -1 });
ReferralRecordSchema.index({ referrerCustomer: 1, createdAt: -1 });
ReferralRecordSchema.index({ status: 1, isFlaggedForReview: 1, createdAt: -1 });

export const ReferralRecord =
  mongoose.models.ReferralRecord ||
  mongoose.model<IReferralRecord>('ReferralRecord', ReferralRecordSchema);
