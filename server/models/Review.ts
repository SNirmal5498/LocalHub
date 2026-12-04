import mongoose, { Schema } from 'mongoose';

export type ReviewType = 'business' | 'product';
export type ReviewStatus = 'published' | 'pending' | 'flagged' | 'rejected' | 'hidden';
export type ModerationCategory =
  | 'spam'
  | 'abuse'
  | 'threats'
  | 'personal_info'
  | 'irrelevant'
  | 'policy_compliant'
  | 'other'
  | '';

export interface IReviewModerationHistoryEntry {
  previousStatus: string;
  newStatus: string;
  category?: string;
  reason?: string;
  moderator: string;
  moderatorRole: string;
  timestamp: Date;
}

export interface IReviewReportEntry {
  reporter: string;
  reporterRole: string;
  category: string;
  reason: string;
  reportedAt: Date;
}

export interface IReview {
  _id: string;
  reviewType: ReviewType;
  customer: string;
  customerName: string;
  business: string;
  product?: string | null;
  variantId?: string | null;
  variantName?: string;
  variantOptions?: Record<string, string> | null;
  order?: string | null;
  verifiedPurchase: boolean;
  rating: number;
  customerServiceRating?: number | null;
  deliveryRating?: number | null;
  title?: string;
  comment: string;
  images?: string[];
  helpfulVotes?: string[];
  helpfulCount: number;
  reports?: IReviewReportEntry[];
  reportCount: number;
  ownerResponse?: string | {
    text: string;
    respondedAt?: string;
  } | null;
  ownerRespondedAt?: Date | null;
  ownerResponseEditedAt?: Date | null;
  editedAt?: Date | null;
  status: ReviewStatus;
  moderationCategory?: ModerationCategory;
  moderationReason?: string;
  moderatedBy?: string;
  moderatedAt?: Date | null;
  moderationHistory?: IReviewModerationHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

const ReviewSchema = new Schema<IReview>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    reviewType: {
      type: String,
      enum: ['business', 'product'],
      default: 'business',
      index: true,
    },
    customer: { type: String, required: true, index: true },
    customerName: { type: String, required: true, trim: true },
    business: { type: String, required: true, index: true },
    product: { type: String, default: null, index: true },
    variantId: { type: String, default: null },
    variantName: { type: String, default: '' },
    variantOptions: { type: Schema.Types.Mixed, default: null },
    order: { type: String, default: null },
    verifiedPurchase: { type: Boolean, default: false, index: true },
    rating: {
      type: Number,
      required: true,
      min: [1, 'Rating must be between 1 and 5'],
      max: [5, 'Rating must be between 1 and 5'],
      validate: {
        validator: Number.isInteger,
        message: 'Rating must be a whole number from 1 to 5',
      },
    },
    customerServiceRating: {
      type: Number,
      default: null,
      min: 1,
      max: 5,
    },
    deliveryRating: {
      type: Number,
      default: null,
      min: 1,
      max: 5,
    },
    title: { type: String, default: '', trim: true, maxlength: 120 },
    comment: { type: String, required: true, trim: true, maxlength: 2000 },
    images: { type: [String], default: [] },
    helpfulVotes: { type: [String], default: [] },
    helpfulCount: { type: Number, default: 0, min: 0 },
    reports: {
      type: [
        {
          reporter: { type: String, required: true },
          reporterRole: { type: String, default: 'customer' },
          category: { type: String, default: 'other' },
          reason: { type: String, default: '' },
          reportedAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    reportCount: { type: Number, default: 0, min: 0 },
    ownerResponse: {
      type: Schema.Types.Mixed,
      default: null,
    },
    ownerRespondedAt: { type: Date, default: null },
    ownerResponseEditedAt: { type: Date, default: null },
    editedAt: { type: Date, default: null },
    status: {
      type: String,
      enum: ['published', 'pending', 'flagged', 'rejected', 'hidden'],
      default: 'published',
      index: true,
    },
    moderationCategory: { type: String, default: '' },
    moderationReason: { type: String, default: '' },
    moderatedBy: { type: String, default: '' },
    moderatedAt: { type: Date, default: null },
    moderationHistory: {
      type: [
        {
          previousStatus: { type: String, required: true },
          newStatus: { type: String, required: true },
          category: { type: String, default: '' },
          reason: { type: String, default: '' },
          moderator: { type: String, required: true },
          moderatorRole: { type: String, default: 'admin' },
          timestamp: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

ReviewSchema.index({ business: 1, status: 1, createdAt: -1 });
ReviewSchema.index({ product: 1, reviewType: 1, status: 1, createdAt: -1 });
ReviewSchema.index({ business: 1, reviewType: 1, status: 1, createdAt: -1 });

// Enforce at most one active/historical review per customer per product & per store
ReviewSchema.index(
  { customer: 1, product: 1 },
  {
    name: 'unique_customer_product_review',
    unique: true,
    partialFilterExpression: { reviewType: 'product', product: { $type: 'string' } },
  }
);
ReviewSchema.index(
  { customer: 1, business: 1 },
  {
    name: 'unique_customer_business_review',
    unique: true,
    partialFilterExpression: { reviewType: 'business' },
  }
);

export const Review =
  mongoose.models.Review || mongoose.model<IReview>('Review', ReviewSchema);
