import mongoose, { Schema } from 'mongoose';
import {
  CommissionCalculationBasis,
  CommissionRefundPolicy,
  CommissionRoundingMode,
} from './PlatformSetting.js';

export type CommissionEntryType =
  | 'commission'
  | 'refund_adjustment'
  | 'cancellation_adjustment'
  | 'manual_adjustment';

export type CommissionLedgerStatus =
  | 'recorded'
  | 'adjusted'
  | 'reversed'
  | 'pending_config'
  | 'pending_decision'
  | 'disabled'
  | 'external_route';

export interface ICommissionRecord {
  _id: string;
  ledgerNumber: string;
  entryType: CommissionEntryType;
  status: CommissionLedgerStatus;
  idempotencyKey: string;
  orderId: string;
  orderNumber: string;
  businessId: string;
  businessName: string;
  categoryName: string;
  paymentMethod: string;
  paymentReference: string;
  paymentStatus: 'paid' | 'refunded';
  refundReference: string;
  commissionConfigured: boolean;
  commissionEnabled: boolean;
  commissionSource: 'business_override' | 'category_rate' | 'platform_default' | 'unconfigured' | 'disabled';
  commissionBasis: CommissionCalculationBasis;
  commissionRatePercent: number | null;
  roundingMode: CommissionRoundingMode;
  commissionRefundPolicy: CommissionRefundPolicy;
  providerSettlementMode: 'internal_ledger' | 'razorpay_route';
  currency: 'INR';
  itemSubtotal: number;
  discountAmount: number;
  deliveryFee: number;
  taxAmount: number;
  grossOrderAmount: number;
  eligibleCommissionBaseAmount: number;
  platformCommissionAmount: number;
  merchantGrossAmount: number;
  merchantNetAmount: number;
  refundAmountAdjusted: number;
  reason: string;
  actor: string;
  actorRole: string;
  calculatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const CommissionRecordSchema = new Schema<ICommissionRecord>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    ledgerNumber: { type: String, required: true, unique: true, index: true },
    entryType: {
      type: String,
      enum: ['commission', 'refund_adjustment', 'cancellation_adjustment', 'manual_adjustment'],
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['recorded', 'adjusted', 'reversed', 'pending_config', 'pending_decision', 'disabled', 'external_route'],
      required: true,
    },
    idempotencyKey: { type: String, required: true, unique: true },
    orderId: { type: String, required: true, index: true },
    orderNumber: { type: String, required: true, index: true },
    businessId: { type: String, required: true, index: true },
    businessName: { type: String, required: true },
    categoryName: { type: String, default: '' },
    paymentMethod: { type: String, required: true },
    paymentReference: { type: String, default: '' },
    paymentStatus: { type: String, enum: ['paid', 'refunded'], required: true },
    refundReference: { type: String, default: '' },
    commissionConfigured: { type: Boolean, required: true },
    commissionEnabled: { type: Boolean, default: true },
    commissionSource: {
      type: String,
      enum: ['business_override', 'category_rate', 'platform_default', 'unconfigured', 'disabled'],
      required: true,
    },
    commissionBasis: {
      type: String,
      enum: ['order_total', 'product_subtotal_after_discount', 'subtotal_minus_discount_plus_tax'],
      required: true,
    },
    commissionRatePercent: { type: Number, default: null },
    roundingMode: {
      type: String,
      enum: ['half_up', 'floor', 'ceil'],
      default: 'half_up',
    },
    commissionRefundPolicy: {
      type: String,
      enum: ['proportional_reversal', 'full_refund_only', 'no_reversal', 'pending_decision'],
      default: 'proportional_reversal',
    },
    providerSettlementMode: {
      type: String,
      enum: ['internal_ledger', 'razorpay_route'],
      default: 'internal_ledger',
    },
    currency: { type: String, default: 'INR' },
    itemSubtotal: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    deliveryFee: { type: Number, default: 0, min: 0 },
    taxAmount: { type: Number, default: 0, min: 0 },
    grossOrderAmount: { type: Number, required: true, min: 0 },
    eligibleCommissionBaseAmount: { type: Number, required: true },
    platformCommissionAmount: { type: Number, required: true },
    merchantGrossAmount: { type: Number, required: true },
    merchantNetAmount: { type: Number, required: true },
    refundAmountAdjusted: { type: Number, default: 0 },
    reason: { type: String, default: '' },
    actor: { type: String, default: 'system' },
    actorRole: { type: String, default: 'system' },
    calculatedAt: { type: Date, required: true, default: Date.now, index: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

CommissionRecordSchema.index({ businessId: 1, calculatedAt: -1 });
CommissionRecordSchema.index({ orderId: 1, entryType: 1, createdAt: 1 });
CommissionRecordSchema.index({ entryType: 1, calculatedAt: -1 });

export const CommissionRecord =
  mongoose.models.CommissionRecord ||
  mongoose.model<ICommissionRecord>('CommissionRecord', CommissionRecordSchema);
