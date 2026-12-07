import mongoose, { Schema } from 'mongoose';

export type MessagingChannel = 'sms' | 'whatsapp';

export type MessagingDeliveryStatus =
  | 'queued'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'undelivered'
  | 'unconfigured_preview'
  | 'opted_out';

export interface IMessagingDeliveryLog {
  _id: string;
  eventKey?: string;
  channel: MessagingChannel;
  notificationType: string;
  recipient: string;
  recipientRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  recipientPhoneMasked: string;
  recipientPhoneHash: string;
  relatedOrder?: string;
  relatedBusiness?: string;
  provider: string;
  providerMessageId?: string;
  templateName?: string;
  status: MessagingDeliveryStatus;
  attempts: number;
  isPermanentFailure: boolean;
  errorCode?: string;
  errorMessage?: string;
  statusHistory: Array<{
    status: MessagingDeliveryStatus;
    timestamp: Date;
    source: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

const MessagingDeliveryLogSchema = new Schema<IMessagingDeliveryLog>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    eventKey: { type: String, default: undefined, trim: true },
    channel: {
      type: String,
      enum: ['sms', 'whatsapp'],
      required: true,
      index: true,
    },
    notificationType: { type: String, required: true, trim: true, maxlength: 80 },
    recipient: { type: String, required: true, index: true },
    recipientRole: {
      type: String,
      enum: ['customer', 'merchant', 'superadmin', 'admin'],
      required: true,
    },
    recipientPhoneMasked: { type: String, required: true, trim: true, maxlength: 60 },
    recipientPhoneHash: { type: String, required: true, trim: true, maxlength: 128 },
    relatedOrder: { type: String, default: '', trim: true },
    relatedBusiness: { type: String, default: '', trim: true },
    provider: { type: String, default: 'none', trim: true, maxlength: 40 },
    providerMessageId: { type: String, default: '', trim: true },
    templateName: { type: String, default: '', trim: true, maxlength: 120 },
    status: {
      type: String,
      enum: [
        'queued',
        'sent',
        'delivered',
        'failed',
        'undelivered',
        'unconfigured_preview',
        'opted_out',
      ],
      required: true,
    },
    attempts: { type: Number, default: 1, min: 1 },
    isPermanentFailure: { type: Boolean, default: false },
    errorCode: { type: String, default: '', trim: true, maxlength: 80 },
    errorMessage: { type: String, default: '', trim: true, maxlength: 300 },
    statusHistory: {
      type: [
        {
          status: { type: String, required: true },
          timestamp: { type: Date, default: Date.now },
          source: { type: String, default: 'dispatcher' },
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

MessagingDeliveryLogSchema.index({ eventKey: 1 }, { unique: true, sparse: true });
MessagingDeliveryLogSchema.index({ providerMessageId: 1 }, { sparse: true });
MessagingDeliveryLogSchema.index({ recipient: 1, createdAt: -1 });
MessagingDeliveryLogSchema.index({ relatedOrder: 1, createdAt: -1 });

export const MessagingDeliveryLog =
  mongoose.models.MessagingDeliveryLog ||
  mongoose.model<IMessagingDeliveryLog>('MessagingDeliveryLog', MessagingDeliveryLogSchema);
