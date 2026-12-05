import mongoose, { Schema } from 'mongoose';
import { fromPaise, toPaise } from '../utils/currency.js';

export type BusinessStatus =
  | 'draft'
  | 'pending'
  | 'under_review'
  | 'active'
  | 'changes_requested'
  | 'rejected'
  | 'suspended';

export interface IBusinessDocument {
  _id: string;
  title: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: string;
  storageData?: string;
  uploadedAt: Date;
}

export interface IBusiness {
  _id: string;
  owner: string;
  name: string;
  slug: string;
  tagline?: string;
  logo?: string;
  coverImage?: string;
  description?: string;
  category: string;
  phone: string;
  email: string;
  website?: string;
  address: string;
  city: string;
  state: string;
  postalCode: string;
  country?: string;
  timezone?: string;
  latitude?: number | null;
  longitude?: number | null;
  applicantDetails?: {
    fullName?: string;
    email?: string;
    phone?: string;
  };
  registrationDetails?: {
    registrationNumber?: string;
    licenseType?: string;
    taxId?: string;
  };
  documents?: IBusinessDocument[];
  openingHours: {
    monday: { open: string; close: string; isClosed: boolean };
    tuesday: { open: string; close: string; isClosed: boolean };
    wednesday: { open: string; close: string; isClosed: boolean };
    thursday: { open: string; close: string; isClosed: boolean };
    friday: { open: string; close: string; isClosed: boolean };
    saturday: { open: string; close: string; isClosed: boolean };
    sunday: { open: string; close: string; isClosed: boolean };
  };
  isOpen?: boolean;
  status: BusinessStatus;
  statusReason?: string;
  submittedAt?: Date | null;
  reviewedAt?: Date | null;
  reviewedBy?: string | null;
  statusAudit?: Array<{
    status: string;
    reason?: string;
    changedBy: string;
    changedAt: Date;
  }>;
  rating: number;
  reviewCount: number;
  deliveryAvailable: boolean;
  pickupAvailable: boolean;
  minOrderAmount: number;
  minOrderAmountPaise?: number;
  deliveryConfig?: {
    enforceZones?: boolean;
    defaultDeliveryFee?: number;
    freeDeliveryThreshold?: number | null;
    estimatedTimeMin?: number;
    estimatedTimeMax?: number;
  };
  commissionRate?: number | null;
  settlementConfig?: {
    scheduleLabel?: string;
    minimumPayoutAmount?: number;
    payoutMethodStatus?: 'not_configured' | 'pending_verification' | 'verified';
    payoutAccountSummary?: string;
  };
  contactVisibility?: {
    showPhone?: boolean;
    showEmail?: boolean;
    showAddress?: boolean;
  };
  policies?: {
    returnPolicy?: string;
    cancellationPolicy?: string;
    deliveryInfo?: string;
  };
  isDeleted?: boolean;
  deletedAt?: Date | null;
  deletedBy?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const defaultDay = () => ({ open: '09:00', close: '18:00', isClosed: false });

const BusinessSchema = new Schema<IBusiness>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  owner: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true },
  slug: { type: String, required: true, unique: true, index: true },
  tagline: { type: String, default: '' },
  logo: { type: String, default: '' },
  coverImage: { type: String, default: '' },
  description: { type: String, default: '' },
  category: { type: String, required: true, index: true },
  phone: { type: String, required: true },
  email: { type: String, default: '' },
  website: { type: String, default: '' },
  address: { type: String, required: true },
  city: { type: String, required: true },
  state: { type: String, default: '' },
  postalCode: { type: String, default: '' },
  country: { type: String, default: 'India' },
  timezone: { type: String, default: 'Asia/Kolkata' },
  latitude: { type: Number, default: null },
  longitude: { type: Number, default: null },
  applicantDetails: {
    fullName: { type: String, default: '' },
    email: { type: String, default: '' },
    phone: { type: String, default: '' },
  },
  registrationDetails: {
    registrationNumber: { type: String, default: '' },
    licenseType: { type: String, default: '' },
    taxId: { type: String, default: '' },
  },
  documents: [
    {
      _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
      title: { type: String, required: true, trim: true },
      documentType: { type: String, default: 'business_license', trim: true },
      fileName: { type: String, required: true, trim: true },
      mimeType: { type: String, required: true, trim: true },
      sizeBytes: { type: Number, required: true },
      storageProvider: { type: String, default: 'private_db' },
      storageData: { type: String, required: true, select: false },
      uploadedAt: { type: Date, default: Date.now },
    },
  ],
  openingHours: {
    monday: { type: Object, default: defaultDay },
    tuesday: { type: Object, default: defaultDay },
    wednesday: { type: Object, default: defaultDay },
    thursday: { type: Object, default: defaultDay },
    friday: { type: Object, default: () => ({ open: '09:00', close: '19:00', isClosed: false }) },
    saturday: { type: Object, default: () => ({ open: '10:00', close: '19:00', isClosed: false }) },
    sunday: { type: Object, default: () => ({ open: '10:00', close: '16:00', isClosed: false }) },
  },
  status: {
    type: String,
    enum: ['draft', 'pending', 'under_review', 'active', 'changes_requested', 'rejected', 'suspended'],
    default: 'pending',
    index: true,
  },
  statusReason: { type: String, default: '' },
  submittedAt: { type: Date, default: null },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: String, default: null },
  statusAudit: [{
    status: { type: String, required: true },
    reason: { type: String, default: '' },
    changedBy: { type: String, default: 'admin' },
    changedAt: { type: Date, default: Date.now },
  }],
  rating: { type: Number, default: 0 },
  reviewCount: { type: Number, default: 0 },
  deliveryAvailable: { type: Boolean, default: true },
  pickupAvailable: { type: Boolean, default: true },
  minOrderAmount: { type: Number, default: 0, min: 0 },
  minOrderAmountPaise: { type: Number, default: 0, min: 0 },
  deliveryConfig: {
    enforceZones: { type: Boolean, default: false },
    defaultDeliveryFee: { type: Number, default: 0, min: 0 },
    freeDeliveryThreshold: { type: Number, default: null },
    estimatedTimeMin: { type: Number, default: 30, min: 5 },
    estimatedTimeMax: { type: Number, default: 45, min: 5 },
  },
  commissionRate: { type: Number, default: null, min: 0, max: 100 },
  settlementConfig: {
    scheduleLabel: { type: String, default: 'Manual Admin Settlement' },
    minimumPayoutAmount: { type: Number, default: 0, min: 0 },
    payoutMethodStatus: {
      type: String,
      enum: ['not_configured', 'pending_verification', 'verified'],
      default: 'not_configured',
    },
    payoutAccountSummary: { type: String, default: '' },
  },
  contactVisibility: {
    showPhone: { type: Boolean, default: true },
    showEmail: { type: Boolean, default: true },
    showAddress: { type: Boolean, default: true },
  },
  policies: {
    returnPolicy: { type: String, default: '' },
    cancellationPolicy: { type: String, default: '' },
    deliveryInfo: { type: String, default: '' },
  },
  isDeleted: { type: Boolean, default: false, index: true },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: String, default: null },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

BusinessSchema.pre('validate', function () {
  const doc = this as any;
  if (doc.isModified('minOrderAmountPaise') && !doc.isModified('minOrderAmount')) {
    const rawPaise = Number(doc.minOrderAmountPaise);
    if (Number.isFinite(rawPaise) && rawPaise >= 0) {
      const normalizedPaise = Math.round(rawPaise);
      doc.minOrderAmountPaise = normalizedPaise;
      doc.minOrderAmount = fromPaise(normalizedPaise);
    }
    return;
  }

  if (doc.minOrderAmount !== undefined && doc.minOrderAmount !== null) {
    const rawAmount = Number(doc.minOrderAmount);
    if (Number.isFinite(rawAmount) && rawAmount >= 0) {
      const normalizedPaise = toPaise(rawAmount);
      doc.minOrderAmountPaise = normalizedPaise;
      doc.minOrderAmount = fromPaise(normalizedPaise);
    }
  } else {
    doc.minOrderAmount = 0;
    doc.minOrderAmountPaise = 0;
  }
});

BusinessSchema.index({ status: 1, isDeleted: 1, rating: -1 });

export const Business = mongoose.models.Business || mongoose.model<IBusiness>('Business', BusinessSchema);
