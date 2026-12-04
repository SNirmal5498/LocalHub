import mongoose, { Schema } from 'mongoose';

export type CommissionCalculationBasis = 'order_total' | 'product_subtotal_after_discount';

export interface IPlatformSetting {
  _id: string;
  key: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowMerchantOnboarding: boolean;
  requireManualBusinessApproval: boolean;
  supportEmail: string;
  defaultCommissionRate?: number | null;
  commissionBasis?: CommissionCalculationBasis;
  payoutProviderConfigured?: boolean;
  payoutProviderName?: string;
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
    defaultCommissionRate: { type: Number, default: null, min: 0, max: 100 },
    commissionBasis: {
      type: String,
      enum: ['order_total', 'product_subtotal_after_discount'],
      default: 'order_total',
    },
    payoutProviderConfigured: { type: Boolean, default: false },
    payoutProviderName: { type: String, default: '', trim: true },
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
