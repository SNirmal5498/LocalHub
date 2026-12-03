import mongoose, { Schema } from 'mongoose';

export interface IAuditLog {
  _id: string;
  actor: string;
  actorRole: string;
  actorEmail?: string;
  action: string;
  targetType: 'user' | 'business' | 'order' | 'platform_setting' | 'category' | 'review';
  targetId?: string;
  details?: Record<string, any>;
  createdAt: Date;
  updatedAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    actor: { type: String, required: true, index: true },
    actorRole: { type: String, required: true },
    actorEmail: { type: String, default: '' },
    action: { type: String, required: true, index: true },
    targetType: {
      type: String,
      enum: ['user', 'business', 'order', 'platform_setting', 'category', 'review'],
      required: true,
    },
    targetId: { type: String, default: '' },
    details: { type: Schema.Types.Mixed, default: {} },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

export const AuditLog =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);
