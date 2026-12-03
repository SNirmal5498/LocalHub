import mongoose, { Schema } from 'mongoose';

export interface IPlatformSetting {
  _id: string;
  key: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  allowMerchantOnboarding: boolean;
  requireManualBusinessApproval: boolean;
  supportEmail: string;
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
