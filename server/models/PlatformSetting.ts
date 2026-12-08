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

export interface IPlatformGeneralConfig {
  platformName: string;
  platformDescription: string;
  platformLogo: string;
  supportPhone: string;
  publicWebsiteUrl: string;
  defaultLanguage: string;
  defaultTimezone: string;
  defaultCurrency: 'INR';
  dateFormat: 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY';
  timeFormat: '12h' | '24h';
}

export interface IPlatformMarketplaceConfig {
  allowCustomerRegistrations: boolean;
  allowMerchantRegistrations: boolean;
  allowNewBusinessListings: boolean;
  allowProductReviews: boolean;
  allowCustomerReviews: boolean;
  reviewsAutoPublish: boolean;
  featuredListingEnabled: boolean;
  returnsEnabled?: boolean;
  defaultReturnWindowDays?: number;
}

export interface IPlatformNotificationConfig {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  orderStatusEmailsEnabled: boolean;
  disputeAlertEmailsEnabled: boolean;
  businessApprovalEmailsEnabled: boolean;
}

export interface IPlatformSecurityConfig {
  minPasswordLength: number;
  requireUppercaseInPassword: boolean;
  requireNumberOrSymbolInPassword: boolean;
  passwordResetExpiryMinutes: number;
  sessionTimeoutWarningEnabled: boolean;
  requireStrongAdminPasswords: boolean;
}

export interface IPlatformDeliveryConfig {
  platformDeliveryEnabled: boolean;
  pickupEnabled: boolean;
  merchantDeliveryEnabled: boolean;
  thirdPartyDeliveryEnabled: boolean;
  enforceGlobalServiceAreas: boolean;
  defaultDeliveryCharge: number | null;
  minOrderAmountForDelivery: number;
  freeDeliveryThreshold: number | null;
  defaultEstimatedTimeMin: number | null;
  defaultEstimatedTimeMax: number | null;
  maxDeliveryDistanceKm: number | null;
  currency: 'INR';
  updatedBy?: string;
  updatedAt?: Date | null;
}

export type LoyaltyTierKeySetting = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface IPlatformLoyaltyTierConfig {
  key: LoyaltyTierKeySetting;
  name: string;
  description: string;
  minQualifyingPoints: number;
  minQualifyingSpend: number;
  bonusEarnMultiplier: number;
  badgeColor: string;
  benefits: string[];
}

export interface IPlatformLoyaltyConfig {
  enabled: boolean;
  pointsPerAmount: number;
  amountStep: number;
  roundingMode: 'floor' | 'round' | 'ceil';
  qualifyingOrderStatuses: string[];
  minOrderAmountForPoints: number;
  maxPointsPerOrder: number | null;
  includeTaxAndDelivery: boolean;
  pointsToInrRate: number;
  minRedemptionPoints: number;
  maxRedemptionPointsPerReward: number;
  rewardValidityDays: number;
  pointsExpiryDays: number | null;
  expiryReminderDays: number;
  reversePointsOnRefundOrCancel: boolean;
  clawbackShortfallPolicy: 'clamp_zero' | 'allow_negative';
  tierEvaluationWindowDays: number | null;
  tierDowngradePolicy: 'never_downgrade' | 'rolling_window_step_down';
  tiers: IPlatformLoyaltyTierConfig[];
  updatedBy?: string;
  updatedAt?: Date | null;
}

export interface IPlatformReferralConfig {
  enabled: boolean;
  referrerRewardPoints: number;
  refereeRewardPoints: number;
  qualifyingAction: 'first_completed_paid_order';
  minQualifyingOrderAmount: number;
  maxSuccessfulReferralsPerUser: number | null;
  rewardClaimWindowDays: number;
  campaignExpiresAt: Date | null;
  reverseOnQualifyingOrderRefund: boolean;
  suspiciousDailyReferralThreshold: number;
  updatedBy?: string;
  updatedAt?: Date | null;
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
  deliveryConfig?: IPlatformDeliveryConfig;
  generalConfig?: IPlatformGeneralConfig;
  marketplaceConfig?: IPlatformMarketplaceConfig;
  notificationConfig?: IPlatformNotificationConfig;
  securityConfig?: IPlatformSecurityConfig;
  loyaltyConfig?: IPlatformLoyaltyConfig;
  referralConfig?: IPlatformReferralConfig;
  settingsVersion: number;
  updatedBy?: string;
  updatedByEmail?: string;
  updatedByRole?: string;
  lastUpdatedAt?: Date | null;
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
    deliveryConfig: {
      platformDeliveryEnabled: { type: Boolean, default: true },
      pickupEnabled: { type: Boolean, default: true },
      merchantDeliveryEnabled: { type: Boolean, default: true },
      thirdPartyDeliveryEnabled: { type: Boolean, default: true },
      enforceGlobalServiceAreas: { type: Boolean, default: false },
      defaultDeliveryCharge: { type: Number, default: null, min: 0 },
      minOrderAmountForDelivery: { type: Number, default: 0, min: 0 },
      freeDeliveryThreshold: { type: Number, default: null, min: 0 },
      defaultEstimatedTimeMin: { type: Number, default: null, min: 5, max: 1440 },
      defaultEstimatedTimeMax: { type: Number, default: null, min: 5, max: 1440 },
      maxDeliveryDistanceKm: { type: Number, default: null, min: 0 },
      currency: { type: String, default: 'INR', trim: true },
      updatedBy: { type: String, default: '' },
      updatedAt: { type: Date, default: null },
    },
    generalConfig: {
      platformName: { type: String, default: 'LocalHub', trim: true },
      platformDescription: {
        type: String,
        default:
          'Empowering local bakeries, independent repair workshops, apparel boutiques, and neighbourhood artisans with turnkey digital storefronts.',
        trim: true,
      },
      platformLogo: { type: String, default: '', trim: true },
      supportPhone: { type: String, default: '', trim: true },
      publicWebsiteUrl: { type: String, default: '', trim: true },
      defaultLanguage: { type: String, default: 'en-IN', trim: true },
      defaultTimezone: { type: String, default: 'Asia/Kolkata', trim: true },
      defaultCurrency: { type: String, enum: ['INR'], default: 'INR', trim: true },
      dateFormat: { type: String, enum: ['DD/MM/YYYY', 'YYYY-MM-DD', 'MMM D, YYYY'], default: 'DD/MM/YYYY' },
      timeFormat: { type: String, enum: ['12h', '24h'], default: '12h' },
    },
    marketplaceConfig: {
      allowCustomerRegistrations: { type: Boolean, default: true },
      allowMerchantRegistrations: { type: Boolean, default: true },
      allowNewBusinessListings: { type: Boolean, default: true },
      allowProductReviews: { type: Boolean, default: true },
      allowCustomerReviews: { type: Boolean, default: true },
      reviewsAutoPublish: { type: Boolean, default: true },
      featuredListingEnabled: { type: Boolean, default: true },
      returnsEnabled: { type: Boolean, default: true },
      defaultReturnWindowDays: { type: Number, default: 7, min: 1, max: 90 },
    },
    notificationConfig: {
      inAppEnabled: { type: Boolean, default: true },
      emailEnabled: { type: Boolean, default: true },
      smsEnabled: { type: Boolean, default: false },
      whatsappEnabled: { type: Boolean, default: false },
      orderStatusEmailsEnabled: { type: Boolean, default: true },
      disputeAlertEmailsEnabled: { type: Boolean, default: true },
      businessApprovalEmailsEnabled: { type: Boolean, default: true },
    },
    securityConfig: {
      minPasswordLength: { type: Number, default: 8, min: 8, max: 64 },
      requireUppercaseInPassword: { type: Boolean, default: false },
      requireNumberOrSymbolInPassword: { type: Boolean, default: true },
      passwordResetExpiryMinutes: { type: Number, default: 20, min: 5, max: 120 },
      sessionTimeoutWarningEnabled: { type: Boolean, default: true },
      requireStrongAdminPasswords: { type: Boolean, default: true },
    },
    loyaltyConfig: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    referralConfig: {
      type: Schema.Types.Mixed,
      default: undefined,
    },
    settingsVersion: { type: Number, default: 1, min: 1 },
    updatedBy: { type: String, default: '' },
    updatedByEmail: { type: String, default: '' },
    updatedByRole: { type: String, default: '' },
    lastUpdatedAt: { type: Date, default: null },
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
