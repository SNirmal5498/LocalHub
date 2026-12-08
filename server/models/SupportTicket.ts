import mongoose, { Schema } from 'mongoose';

export const SUPPORT_TICKET_CATEGORIES = [
  'order_issue',
  'payment_issue',
  'refund_cancellation',
  'delivery_issue',
  'product_service',
  'account_login',
  'merchant_business',
  'technical_issue',
  'other',
] as const;

export type SupportTicketCategory = (typeof SUPPORT_TICKET_CATEGORIES)[number];

export const SUPPORT_TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type SupportTicketPriority = (typeof SUPPORT_TICKET_PRIORITIES)[number];

export const SUPPORT_TICKET_STATUSES = [
  'Open',
  'In Progress',
  'Waiting for Customer',
  'Resolved',
  'Closed',
] as const;

export type SupportTicketStatus = (typeof SUPPORT_TICKET_STATUSES)[number];

export interface ISupportAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'private_db';
  storageData: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedByRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  createdAt: Date;
}

export interface ISupportStatusHistoryEntry {
  fromStatus: SupportTicketStatus | null;
  toStatus: SupportTicketStatus;
  changedBy: string;
  changedByRole: string;
  changedByName: string;
  reason?: string;
  timestamp: Date;
}

export interface ISupportTicket {
  _id: string;
  ticketRef: string;
  subject: string;
  description: string;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  createdBy: string;
  createdByRole: 'customer' | 'merchant';
  creatorDisplayName: string;
  relatedBusiness?: string | null;
  relatedBusinessName?: string;
  relatedOrder?: string | null;
  relatedOrderNumber?: string;
  assignedAdmin?: string | null;
  assignedAdminName?: string;
  assignedAt?: Date | null;
  attachments: ISupportAttachment[];
  statusHistory: ISupportStatusHistoryEntry[];
  publicMessageCount: number;
  internalNoteCount: number;
  lastActivityAt: Date;
  lastPublicReplyAt?: Date | null;
  lastPublicReplyRole?: 'customer' | 'merchant' | 'superadmin' | 'admin' | null;
  resolvedBy?: string | null;
  resolvedByName?: string;
  resolvedAt?: Date | null;
  resolutionSummary?: string;
  closedBy?: string | null;
  closedByName?: string;
  closedAt?: Date | null;
  closedReason?: string;
  reopenCount: number;
  lastReopenedAt?: Date | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const SupportAttachmentSchema = new Schema<ISupportAttachment>(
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

const SupportStatusHistorySchema = new Schema<ISupportStatusHistoryEntry>(
  {
    fromStatus: { type: String, enum: [...SUPPORT_TICKET_STATUSES, null], default: null },
    toStatus: { type: String, enum: SUPPORT_TICKET_STATUSES, required: true },
    changedBy: { type: String, required: true },
    changedByRole: { type: String, required: true },
    changedByName: { type: String, required: true },
    reason: { type: String, default: '', maxlength: 600 },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const SupportTicketSchema = new Schema<ISupportTicket>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    ticketRef: { type: String, required: true, unique: true, index: true, trim: true },
    subject: { type: String, required: true, trim: true, maxlength: 180 },
    description: { type: String, required: true, trim: true, maxlength: 3000 },
    category: {
      type: String,
      enum: SUPPORT_TICKET_CATEGORIES,
      required: true,
      index: true,
    },
    priority: {
      type: String,
      enum: SUPPORT_TICKET_PRIORITIES,
      default: 'medium',
      index: true,
    },
    status: {
      type: String,
      enum: SUPPORT_TICKET_STATUSES,
      default: 'Open',
    },
    createdBy: { type: String, required: true },
    createdByRole: {
      type: String,
      enum: ['customer', 'merchant'],
      required: true,
      index: true,
    },
    creatorDisplayName: { type: String, required: true, trim: true, maxlength: 120 },
    relatedBusiness: { type: String, default: null },
    relatedBusinessName: { type: String, default: '', trim: true, maxlength: 160 },
    relatedOrder: { type: String, default: null, index: true },
    relatedOrderNumber: { type: String, default: '', trim: true, maxlength: 80 },
    assignedAdmin: { type: String, default: null },
    assignedAdminName: { type: String, default: '', trim: true, maxlength: 120 },
    assignedAt: { type: Date, default: null },
    attachments: { type: [SupportAttachmentSchema], default: [] },
    statusHistory: { type: [SupportStatusHistorySchema], default: [] },
    publicMessageCount: { type: Number, default: 0, min: 0 },
    internalNoteCount: { type: Number, default: 0, min: 0 },
    lastActivityAt: { type: Date, default: Date.now },
    lastPublicReplyAt: { type: Date, default: null },
    lastPublicReplyRole: {
      type: String,
      enum: ['customer', 'merchant', 'superadmin', 'admin', null],
      default: null,
    },
    resolvedBy: { type: String, default: null },
    resolvedByName: { type: String, default: '', trim: true },
    resolvedAt: { type: Date, default: null },
    resolutionSummary: { type: String, default: '', trim: true, maxlength: 1000 },
    closedBy: { type: String, default: null },
    closedByName: { type: String, default: '', trim: true },
    closedAt: { type: Date, default: null },
    closedReason: { type: String, default: '', trim: true, maxlength: 600 },
    reopenCount: { type: Number, default: 0, min: 0 },
    lastReopenedAt: { type: Date, default: null },
    version: { type: Number, default: 1, min: 1 },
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

SupportTicketSchema.index({ createdBy: 1, createdAt: -1 });
SupportTicketSchema.index({ relatedBusiness: 1, createdAt: -1 });
SupportTicketSchema.index({ status: 1, priority: 1, createdAt: -1 });
SupportTicketSchema.index({ status: 1, lastActivityAt: -1, createdAt: -1 });
SupportTicketSchema.index({ lastActivityAt: -1, createdAt: -1 });
SupportTicketSchema.index({ assignedAdmin: 1, status: 1, lastActivityAt: -1 });

export const SupportTicket =
  mongoose.models.SupportTicket ||
  mongoose.model<ISupportTicket>('SupportTicket', SupportTicketSchema);
