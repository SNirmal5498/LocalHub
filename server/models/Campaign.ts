import mongoose, { Schema } from 'mongoose';

export const CAMPAIGN_TYPES = [
  'festival_promotion',
  'seasonal_sale',
  'new_customer_offer',
  'first_order_discount',
  'category_campaign',
  'business_campaign',
  'limited_time_offer',
] as const;

export type CampaignType = (typeof CAMPAIGN_TYPES)[number];

export const CAMPAIGN_STATUSES = [
  'draft',
  'active',
  'paused',
  'ended',
  'suspended',
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export type CampaignTargetScope = 'all' | 'businesses' | 'categories' | 'products';

export interface ICampaign {
  _id: string;
  slug: string;
  title: string;
  description: string;
  campaignType: CampaignType;
  bannerImage?: string;
  startDate: Date;
  endDate: Date;
  status: CampaignStatus;
  suspensionReason?: string;
  suspendedBy?: string | null;
  suspendedAt?: Date | null;
  targetScope: CampaignTargetScope;
  applicableBusinesses: string[];
  applicableCategories: string[];
  applicableProducts: string[];
  firstOrderOnly: boolean;
  newCustomerOnly: boolean;
  newCustomerWindowDays: number;
  createdBy: string;
  createdByName: string;
  createdByRole: string;
  updatedBy?: string | null;
  notifiedLaunchAt?: Date | null;
  notifiedEndingSoonAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const CampaignSchema = new Schema<ICampaign>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: '', trim: true, maxlength: 1500 },
    campaignType: {
      type: String,
      enum: CAMPAIGN_TYPES,
      required: true,
      index: true,
    },
    bannerImage: { type: String, default: '', trim: true },
    startDate: { type: Date, required: true, index: true },
    endDate: { type: Date, required: true, index: true },
    status: {
      type: String,
      enum: CAMPAIGN_STATUSES,
      default: 'draft',
      index: true,
    },
    suspensionReason: { type: String, default: '', trim: true, maxlength: 500 },
    suspendedBy: { type: String, default: null },
    suspendedAt: { type: Date, default: null },
    targetScope: {
      type: String,
      enum: ['all', 'businesses', 'categories', 'products'],
      default: 'all',
    },
    applicableBusinesses: { type: [String], default: [] },
    applicableCategories: { type: [String], default: [] },
    applicableProducts: { type: [String], default: [] },
    firstOrderOnly: { type: Boolean, default: false },
    newCustomerOnly: { type: Boolean, default: false },
    newCustomerWindowDays: { type: Number, default: 30, min: 1, max: 365 },
    createdBy: { type: String, required: true },
    createdByName: { type: String, required: true, trim: true },
    createdByRole: { type: String, required: true, trim: true },
    updatedBy: { type: String, default: null },
    notifiedLaunchAt: { type: Date, default: null },
    notifiedEndingSoonAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

CampaignSchema.index({ status: 1, startDate: 1, endDate: 1 });
CampaignSchema.index({ applicableBusinesses: 1, status: 1 });

export const Campaign =
  mongoose.models.Campaign || mongoose.model<ICampaign>('Campaign', CampaignSchema);
