import mongoose, { Schema } from 'mongoose';

export type CommissionCalculationBasis =
  | 'order_total'
  | 'product_subtotal_after_discount'
  | 'subtotal_minus_discount_plus_tax';

export type CommissionRoundingMode = 'half_up' | 'floor' | 'ceil';

export type CommissionRefundPolicy =
  | 'proportional_reversal'
  | 'full_refund_only'
  | 'no_reversal'
  | 'pending_decision';

export interface IScheduledCommissionConfig {
  commissionEnabled: boolean;
  defaultCommissionRate: number | null;
  commissionBasis: CommissionCalculationBasis;
  commissionRoundingMode: CommissionRoundingMode;
  commissionRefundPolicy: CommissionRefundPolicy;
  effectiveFrom: Date;
  scheduledBy: string;
  scheduledByEmail?: string;
  scheduledAt: Date;
  reason?: string;
}

export interface ICommissionConfigHistoryEntry {
  scope: 'platform_default' | 'category_rate' | 'business_override';
  targetId?: string | null;
  targetName?: string;
  previousConfig: Record<string, any>;
  newConfig: Record<string, any>;
  effectiveFrom?: Date | null;
  changedBy: string;
  changedByEmail?: string;
  changedByRole: string;
  reason?: string;
  timestamp: Date;
}

export type SettlementFrequencyType = 'manual' | 'daily' | 'weekly' | 'biweekly' | 'monthly';
export type SettlementProviderMode = 'disabled' | 'mock' | 'razorpay_route';

export interface IPlatformSettlementConfig {
  configured: boolean;
  minSettlementAmount: number | null;
  settlementFrequency: SettlementFrequencyType | null;
  requireOrderCompleted: boolean;
  refundHoldDays: number | null;
  requireMerchantVerified: boolean;
  requireSettlementAccountVerified: boolean;
  settlementProviderMode: SettlementProviderMode;
  razorpayRouteApproved: boolean;
  updatedBy?: string;
  updatedAt?: Date | null;
}

export interface IPlatformDocumentConfig {
  invoicePrefix: string;
  receiptPrefix: string;
  refundPrefix: string;
  creditNotePrefix: string;
  platformBrandName: string;
  platformSupportEmail: string;
}

export interface IPlatformSetting {
  _id: string;
  key: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowMerchantOnboarding: boolean;
  requireManualBusinessApproval: boolean;
  supportEmail: string;
  commissionEnabled?: boolean;
  defaultCommissionRate?: number | null;
  commissionBasis?: CommissionCalculationBasis;
  commissionCurrency?: string;
  commissionRoundingMode?: CommissionRoundingMode;
  commissionRefundPolicy?: CommissionRefundPolicy;
  commissionEffectiveFrom?: Date | null;
  scheduledCommissionConfig?: IScheduledCommissionConfig | null;
  razorpayRouteEnabled?: boolean;
  commissionConfigHistory?: ICommissionConfigHistoryEntry[];
  payoutProviderConfigured?: boolean;
  payoutProviderName?: string;
  settlementConfig?: IPlatformSettlementConfig;
  documentConfig?: IPlatformDocumentConfig;
  updatedBy?: string;
  updatedAt: Date;
  createdAt: Date;
}

const PlatformSettingSchema = new Schema<IPlatformSetting>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    key: { type: String, required: true, unique: true, default: 'global' },
    maintenanceMode: { type: Boolean, default: false },
    allowNewRegistrations: { type: Boolean, default: true },
    allowMerchantOnboarding: { type: Boolean, default: true },
    requireManualBusinessApproval: { type: Boolean, default: true },
    supportEmail: { type: String, default: 'support@localhub.platform', trim: true },
    commissionEnabled: { type: Boolean, default: true },
    defaultCommissionRate: { type: Number, default: null, min: 0, max: 100 },
    commissionBasis: {
      type: String,
      enum: ['order_total', 'product_subtotal_after_discount', 'subtotal_minus_discount_plus_tax'],
      default: 'order_total',
    },
    commissionCurrency: { type: String, default: 'INR', trim: true },
    commissionRoundingMode: {
      type: String,
      enum: ['half_up', 'floor', 'ceil'],
      default: 'half_up',
    },
    commissionRefundPolicy: {
      type: String,
      enum: ['proportional_reversal', 'full_refund_only', 'no_reversal', 'pending_decision'],
      default: 'proportional_reversal',
    },
    commissionEffectiveFrom: { type: Date, default: null },
    scheduledCommissionConfig: {
      type: Schema.Types.Mixed,
      default: null,
    },
    razorpayRouteEnabled: { type: Boolean, default: false },
    commissionConfigHistory: {
      type: [
        {
          scope: {
            type: String,
            enum: ['platform_default', 'category_rate', 'business_override'],
            required: true,
          },
          targetId: { type: String, default: null },
          targetName: { type: String, default: '' },
          previousConfig: { type: Schema.Types.Mixed, default: {} },
          newConfig: { type: Schema.Types.Mixed, default: {} },
          effectiveFrom: { type: Date, default: null },
          changedBy: { type: String, required: true },
          changedByEmail: { type: String, default: '' },
          changedByRole: { type: String, required: true },
          reason: { type: String, default: '' },
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    payoutProviderConfigured: { type: Boolean, default: false },
    payoutProviderName: { type: String, default: '', trim: true },
    settlementConfig: {
      configured: { type: Boolean, default: false },
      minSettlementAmount: { type: Number, default: null, min: 0 },
      settlementFrequency: {
        type: String,
        enum: ['manual', 'daily', 'weekly', 'biweekly', 'monthly', null],
        default: null,
      },
      requireOrderCompleted: { type: Boolean, default: false },
      refundHoldDays: { type: Number, default: null, min: 0, max: 365 },
      requireMerchantVerified: { type: Boolean, default: false },
      requireSettlementAccountVerified: { type: Boolean, default: false },
      settlementProviderMode: {
        type: String,
        enum: ['disabled', 'mock', 'razorpay_route'],
        default: 'disabled',
      },
      razorpayRouteApproved: { type: Boolean, default: false },
      updatedBy: { type: String, default: '' },
      updatedAt: { type: Date, default: null },
    },
    documentConfig: {
      invoicePrefix: { type: String, default: 'LH-INV', trim: true },
      receiptPrefix: { type: String, default: 'LH-RCT', trim: true },
      refundPrefix: { type: String, default: 'LH-RFN', trim: true },
      creditNotePrefix: { type: String, default: 'LH-CN', trim: true },
      platformBrandName: { type: String, default: 'LocalHub Marketplace', trim: true },
      platformSupportEmail: { type: String, default: 'support@localhub.platform', trim: true },
    },
    updatedBy: { type: String, default: '' },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

export const PlatformSetting =
  mongoose.models.PlatformSetting ||
  mongoose.model<IPlatformSetting>('PlatformSetting', PlatformSettingSchema);
