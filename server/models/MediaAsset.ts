import mongoose, { Schema } from 'mongoose';

export type MediaAssetCategory =
  | 'profile'
  | 'product'
  | 'business'
  | 'review'
  | 'category'
  | 'campaign'
  | 'platform'
  | 'document'
  | 'support'
  | 'return'
  | 'dispute';

export type MediaAssetAccessType = 'public' | 'authenticated' | 'private_db';

export type MediaAssetProvider =
  | 'cloudinary'
  | 'cloudinary_authenticated'
  | 'local_data_url'
  | 'external_url'
  | 'private_db';

export type MediaAssetStatus = 'staged' | 'attached' | 'deleted';

export interface IMediaAsset {
  _id: string;
  publicId: string;
  url: string;
  originalUrl?: string;
  ownerId: string;
  ownerRole: string;
  businessId?: string;
  category: MediaAssetCategory;
  folder: string;
  resourceType: 'image' | 'raw';
  accessType: MediaAssetAccessType;
  provider: MediaAssetProvider;
  fileName?: string;
  mimeType?: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
  format?: string;
  status: MediaAssetStatus;
  attachedEntityType?: string;
  attachedEntityId?: string;
  deletedAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const MediaAssetSchema = new Schema<IMediaAsset>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    publicId: { type: String, required: true, unique: true, index: true },
    url: { type: String, required: true, index: true },
    originalUrl: { type: String, default: '' },
    ownerId: { type: String, required: true, index: true },
    ownerRole: { type: String, required: true, default: 'customer' },
    businessId: { type: String, default: '', index: true },
    category: {
      type: String,
      enum: [
        'profile',
        'product',
        'business',
        'review',
        'category',
        'campaign',
        'platform',
        'document',
        'support',
        'return',
        'dispute',
      ],
      required: true,
      index: true,
    },
    folder: { type: String, required: true },
    resourceType: { type: String, enum: ['image', 'raw'], default: 'image' },
    accessType: {
      type: String,
      enum: ['public', 'authenticated', 'private_db'],
      default: 'public',
    },
    provider: {
      type: String,
      enum: [
        'cloudinary',
        'cloudinary_authenticated',
        'local_data_url',
        'external_url',
        'private_db',
      ],
      required: true,
    },
    fileName: { type: String, default: '' },
    mimeType: { type: String, default: '' },
    sizeBytes: { type: Number, default: 0, min: 0 },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    format: { type: String, default: '' },
    status: {
      type: String,
      enum: ['staged', 'attached', 'deleted'],
      default: 'staged',
      index: true,
    },
    attachedEntityType: { type: String, default: '' },
    attachedEntityId: { type: String, default: '' },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

MediaAssetSchema.index({ ownerId: 1, status: 1, createdAt: -1 });

export const MediaAsset =
  mongoose.models.MediaAsset || mongoose.model<IMediaAsset>('MediaAsset', MediaAssetSchema);
