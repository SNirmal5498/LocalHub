import mongoose, { Schema } from 'mongoose';

export interface IRefreshToken {
  _id: string;
  user: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt?: Date | null;
  replacedByHash?: string | null;
  revokedReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const RefreshTokenSchema = new Schema<IRefreshToken>({
  _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
  user: { type: String, required: true, index: true },
  familyId: { type: String, required: true, index: true },
  tokenHash: { type: String, required: true, unique: true, index: true },
  expiresAt: { type: Date, required: true, index: true },
  revokedAt: { type: Date, default: null },
  replacedByHash: { type: String, default: null },
  revokedReason: { type: String, default: '' },
}, {
  timestamps: true,
});

export const RefreshToken =
  mongoose.models.RefreshToken || mongoose.model<IRefreshToken>('RefreshToken', RefreshTokenSchema);
