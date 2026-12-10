import mongoose, { Schema } from 'mongoose';

export type UserStatus = 'active' | 'suspended' | 'disabled';

export interface IUserAddress {
  _id?: string;
  fullName: string;
  phone: string;
  houseNumber: string;
  street: string;
  area?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  landmark?: string;
  addressType: 'Home' | 'Work' | 'Other';
  label?: string;
  latitude?: number | null;
  longitude?: number | null;
  isDefault?: boolean;
}

export interface IUserLegalConsent {
  termsAccepted: boolean;
  termsVersion: string;
  privacyAccepted: boolean;
  privacyVersion: string;
  acceptedAt?: Date | null;
}

export interface IUserNotificationPreferences {
  smsTransactionalEnabled: boolean;
  whatsappTransactionalEnabled: boolean;
  smsMarketingOptIn: boolean;
  whatsappMarketingOptIn: boolean;
  inAppMessageAlertsEnabled?: boolean;
  promotionalCampaignOptIn?: boolean;
  consentRecordedAt?: Date | null;
  consentSource?: string;
  optedOutAt?: Date | null;
  updatedAt?: Date | null;
}

export interface IUser {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  password: string;
  role: 'customer' | 'owner' | 'business_owner' | 'delivery_person' | 'admin' | 'superadmin';
  assignedBusiness?: string | null;
  status?: UserStatus;
  statusReason?: string;
  statusUpdatedAt?: Date | null;
  lastLoginAt?: Date | null;
  profileImage?: string;
  favorites: string[];
  addresses?: IUserAddress[];
  tokenVersion?: number;
  passwordResetTokenHash?: string | null;
  passwordResetExpiresAt?: Date | null;
  passwordChangedAt?: Date | null;
  notificationPreferences?: IUserNotificationPreferences;
  legalConsent?: IUserLegalConsent;
  createdAt: Date;
  updatedAt: Date;
}

const AddressSchema = new Schema<IUserAddress>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    houseNumber: { type: String, required: true, trim: true },
    street: { type: String, required: true, trim: true },
    area: { type: String, default: '', trim: true },
    city: { type: String, required: true, trim: true },
    state: { type: String, required: true, trim: true },
    postalCode: { type: String, required: true, trim: true },
    country: { type: String, required: true, default: 'India', trim: true },
    landmark: { type: String, default: '', trim: true },
    addressType: { type: String, enum: ['Home', 'Work', 'Other'], default: 'Home' },
    label: { type: String, default: '', trim: true },
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    isDefault: { type: Boolean, default: false },
  },
  { _id: false }
);

const UserSchema = new Schema<IUser>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, default: '' },
  password: { type: String, required: true, select: false },
  role: {
    type: String,
    enum: ['customer', 'owner', 'business_owner', 'delivery_person', 'admin', 'superadmin'],
    default: 'customer',
  },
  assignedBusiness: { type: String, default: null, index: true },
  status: { type: String, enum: ['active', 'suspended', 'disabled'], default: 'active' },
  statusReason: { type: String, default: '', trim: true },
  statusUpdatedAt: { type: Date, default: null },
  lastLoginAt: { type: Date, default: null },
  profileImage: { type: String, default: '' },
  favorites: [{ type: String }],
  addresses: { type: [AddressSchema], default: [] },
  tokenVersion: { type: Number, default: 0 },
  passwordResetTokenHash: { type: String, default: null, select: false, index: true },
  passwordResetExpiresAt: { type: Date, default: null, select: false },
  passwordChangedAt: { type: Date, default: null },
  notificationPreferences: {
    smsTransactionalEnabled: { type: Boolean, default: false },
    whatsappTransactionalEnabled: { type: Boolean, default: false },
    smsMarketingOptIn: { type: Boolean, default: false },
    whatsappMarketingOptIn: { type: Boolean, default: false },
    inAppMessageAlertsEnabled: { type: Boolean, default: true },
    promotionalCampaignOptIn: { type: Boolean, default: false },
    consentRecordedAt: { type: Date, default: null },
    consentSource: { type: String, default: '', trim: true },
    optedOutAt: { type: Date, default: null },
    updatedAt: { type: Date, default: null },
  },
  legalConsent: {
    termsAccepted: { type: Boolean, default: false },
    termsVersion: { type: String, default: '', trim: true },
    privacyAccepted: { type: Boolean, default: false },
    privacyVersion: { type: String, default: '', trim: true },
    acceptedAt: { type: Date, default: null },
  },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

UserSchema.index({ role: 1, status: 1, createdAt: -1 });
UserSchema.index({ status: 1, createdAt: -1 });

export const User = mongoose.models.User || mongoose.model<IUser>('User', UserSchema);
