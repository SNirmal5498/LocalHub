import mongoose, { Schema } from 'mongoose';

export interface IRateLimitBucket {
  key: string;
  count: number;
  resetAt: Date;
}

const RateLimitBucketSchema = new Schema<IRateLimitBucket>(
  {
    key: { type: String, required: true, unique: true, index: true },
    count: { type: Number, required: true, default: 1, min: 0 },
    resetAt: { type: Date, required: true },
  },
  { versionKey: false }
);

// MongoDB TTL automatically sweeps expired rate-limit windows in production deployments
RateLimitBucketSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimitBucket =
  mongoose.models.RateLimitBucket ||
  mongoose.model<IRateLimitBucket>('RateLimitBucket', RateLimitBucketSchema);
