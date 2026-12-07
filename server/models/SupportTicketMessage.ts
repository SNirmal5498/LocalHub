import mongoose, { Schema } from 'mongoose';
import type { ISupportAttachment } from './SupportTicket.js';

export type SupportTicketMessageSenderRole =
  | 'customer'
  | 'merchant'
  | 'superadmin'
  | 'admin';

export interface ISupportTicketMessage {
  _id: string;
  ticket: string;
  sender: string;
  senderRole: SupportTicketMessageSenderRole;
  senderName: string;
  content: string;
  isInternal: boolean;
  attachments: ISupportAttachment[];
  createdAt: Date;
  updatedAt: Date;
}

const SupportMsgAttachmentSchema = new Schema<ISupportAttachment>(
  {
    attachmentId: { type: String, required: true },
    fileName: { type: String, required: true, trim: true, maxlength: 180 },
    mimeType: { type: String, required: true, trim: true, maxlength: 80 },
    sizeBytes: { type: Number, required: true, min: 1 },
    storageProvider: { type: String, enum: ['private_db'], default: 'private_db' },
    storageData: { type: String, required: true },
    uploadedBy: { type: String, required: true },
    uploadedByName: { type: String, required: true, trim: true },
    uploadedByRole: {
      type: String,
      enum: ['customer', 'merchant', 'superadmin', 'admin'],
      required: true,
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const SupportTicketMessageSchema = new Schema<ISupportTicketMessage>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    ticket: { type: String, required: true, trim: true, index: true },
    sender: { type: String, required: true, trim: true, index: true },
    senderRole: {
      type: String,
      enum: ['customer', 'merchant', 'superadmin', 'admin'],
      required: true,
    },
    senderName: { type: String, required: true, trim: true, maxlength: 120 },
    content: { type: String, required: true, trim: true, maxlength: 2000 },
    isInternal: { type: Boolean, default: false, index: true },
    attachments: { type: [SupportMsgAttachmentSchema], default: [] },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc: any, ret: any) => {
        if (Array.isArray(ret.attachments)) {
          ret.attachments = ret.attachments.map((att: any) => {
            if (att && typeof att === 'object') {
              const { storageData: _strip, ...safe } = att;
              return safe;
            }
            return att;
          });
        }
        return ret;
      },
    },
  }
);

SupportTicketMessageSchema.index({ ticket: 1, isInternal: 1, createdAt: -1, _id: -1 });
SupportTicketMessageSchema.index({ ticket: 1, createdAt: -1, _id: -1 });

export const SupportTicketMessage =
  mongoose.models.SupportTicketMessage ||
  mongoose.model<ISupportTicketMessage>(
    'SupportTicketMessage',
    SupportTicketMessageSchema
  );
