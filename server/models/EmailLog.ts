import mongoose, { Schema } from 'mongoose';

export type EmailDeliveryStatus =
  | 'sent'
  | 'failed'
  | 'unconfigured_preview'
  | 'suppressed';

export interface IEmailLog {
  _id: string;
  eventKey?: string;
  eventType: string;
  recipientRole: 'customer' | 'merchant' | 'superadmin' | 'admin' | 'general';
  recipientEmailMasked: string;
  recipientHash: string;
  relatedOrder?: string;
  subject: string;
  provider: string;
  status: EmailDeliveryStatus;
  attempts: number;
  providerMessageId?: string;
  error?: string;
  sentAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const EmailLogSchema = new Schema<IEmailLog>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    eventKey: { type: String, default: undefined, trim: true },
    eventType: { type: String, required: true, trim: true, maxlength: 80 },
    recipientRole: {
      type: String,
      enum: ['customer', 'merchant', 'superadmin', 'admin', 'general'],
      default: 'general',
    },
    recipientEmailMasked: { type: String, required: true, trim: true, maxlength: 160 },
    recipientHash: { type: String, required: true, trim: true, maxlength: 128 },
    relatedOrder: { type: String, default: '', trim: true },
    subject: { type: String, required: true, trim: true, maxlength: 240 },
    provider: { type: String, default: 'none', trim: true, maxlength: 40 },
    status: {
      type: String,
      enum: ['sent', 'failed', 'unconfigured_preview', 'suppressed'],
      required: true,
    },
    attempts: { type: Number, default: 1, min: 1 },
    providerMessageId: { type: String, default: '', trim: true, maxlength: 160 },
    error: { type: String, default: '', trim: true, maxlength: 400 },
    sentAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

EmailLogSchema.index({ eventKey: 1 }, { unique: true, sparse: true });
EmailLogSchema.index({ eventType: 1, createdAt: -1 });
EmailLogSchema.index({ relatedOrder: 1, createdAt: -1 });

export const EmailLog =
  mongoose.models.EmailLog ||
  mongoose.model<IEmailLog>('EmailLog', EmailLogSchema);
