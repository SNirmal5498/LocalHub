import mongoose, { Schema } from 'mongoose';

export type NotificationRecipientRole =
  | 'customer'
  | 'merchant'
  | 'admin'
  | 'superadmin'
  | 'delivery_person'
  | 'general';

export interface INotification {
  _id: string;
  user: string;
  recipientRole?: NotificationRecipientRole;
  title: string;
  message: string;
  type: string;
  eventType?: string;
  relatedId?: string;
  relatedOrder?: string;
  relatedBusiness?: string;
  eventKey?: string;
  metadata?: Record<string, any>;
  isRead: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    user: { type: String, required: true },
    recipientRole: {
      type: String,
      enum: ['customer', 'merchant', 'admin', 'superadmin', 'delivery_person', 'general'],
      default: 'general',
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    message: { type: String, required: true, trim: true, maxlength: 1000 },
    type: { type: String, default: 'general', trim: true, maxlength: 60 },
    eventType: { type: String, default: '', trim: true, maxlength: 80 },
    relatedId: { type: String, default: '' },
    relatedOrder: { type: String, default: '' },
    relatedBusiness: { type: String, default: '' },
    eventKey: { type: String, default: undefined, trim: true },
    metadata: { type: Schema.Types.Mixed, default: undefined },
    isRead: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

NotificationSchema.index({ user: 1, createdAt: -1 });
NotificationSchema.index({ user: 1, isRead: 1, createdAt: -1 });
NotificationSchema.index({ user: 1, type: 1, createdAt: -1 });
NotificationSchema.index({ user: 1, relatedOrder: 1, createdAt: -1 });
NotificationSchema.index({ eventKey: 1 }, { unique: true, sparse: true });

export const Notification =
  mongoose.models.Notification ||
  mongoose.model<INotification>('Notification', NotificationSchema);
