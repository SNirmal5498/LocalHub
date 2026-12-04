import mongoose, { Schema } from 'mongoose';

export interface IRecentlyViewed {
  _id: string;
  user: string;
  product: string;
  viewedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const RecentlyViewedSchema = new Schema<IRecentlyViewed>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    user: { type: String, required: true, index: true },
    product: { type: String, required: true, index: true },
    viewedAt: { type: Date, required: true, default: Date.now },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Prevent duplicates per customer/product and support fast newest-first trimming/reads
RecentlyViewedSchema.index({ user: 1, product: 1 }, { unique: true });
RecentlyViewedSchema.index({ user: 1, viewedAt: -1 });

export const RecentlyViewed =
  mongoose.models.RecentlyViewed ||
  mongoose.model<IRecentlyViewed>('RecentlyViewed', RecentlyViewedSchema);
