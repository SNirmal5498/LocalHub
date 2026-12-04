import mongoose, { Schema } from 'mongoose';

export interface IWishlistItem {
  _id: string;
  user: string;
  product: string;
  createdAt: Date;
  updatedAt: Date;
}

const WishlistSchema = new Schema<IWishlistItem>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    user: { type: String, required: true, index: true },
    product: { type: String, required: true, index: true },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

// Prevent duplicate product entries per customer & accelerate newest-first queries
WishlistSchema.index({ user: 1, product: 1 }, { unique: true });
WishlistSchema.index({ user: 1, createdAt: -1 });

export const Wishlist =
  mongoose.models.Wishlist || mongoose.model<IWishlistItem>('Wishlist', WishlistSchema);
