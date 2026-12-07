import mongoose, { Schema } from 'mongoose';

export const DISPUTE_CATEGORIES = [
  'product_not_received',
  'incorrect_or_damaged',
  'order_cancellation_issue',
  'refund_not_received',
  'payment_issue',
  'merchant_customer_complaint',
  'other',
] as const;

export type DisputeCategory = (typeof DISPUTE_CATEGORIES)[number];

export const DISPUTE_STATUSES = [
  'open',
  'under_review',
  'awaiting_customer',
  'awaiting_merchant',
  'resolved',
  'rejected',
  'closed',
] as const;

export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export const ACTIVE_DISPUTE_STATUSES: DisputeStatus[] = [
  'open',
  'under_review',
  'awaiting_customer',
  'awaiting_merchant',
];

export const DISPUTE_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type DisputePriority = (typeof DISPUTE_PRIORITIES)[number];

export const DISPUTE_RESOLUTION_OUTCOMES = [
  'none',
  'favor_customer',
  'favor_merchant',
  'mutual_resolution',
  'refund_initiated',
  'rejected',
  'no_action_needed',
] as const;

export type DisputeResolutionOutcome = (typeof DISPUTE_RESOLUTION_OUTCOMES)[number];

export interface IDisputeMessage {
  messageId: string;
  senderId: string;
  senderName: string;
  senderRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  body: string;
  attachmentIds?: string[];
  createdAt: Date;
}

export interface IDisputeInternalNote {
  noteId: string;
  authorId: string;
  authorName: string;
  authorRole: 'superadmin' | 'admin';
  note: string;
  createdAt: Date;
}

export interface IDisputeFinding {
  findingId: string;
  authorId: string;
  authorName: string;
  summary: string;
  visibility: 'internal' | 'participants';
  createdAt: Date;
}

export interface IDisputeAttachment {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  storageProvider: 'private_db';
  storageData?: string;
  uploadedBy: string;
  uploadedByName: string;
  uploadedByRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  createdAt: Date;
}

export interface IDisputeStatusHistoryEntry {
  fromStatus: DisputeStatus | null;
  toStatus: DisputeStatus;
  changedBy: string;
  changedByName: string;
  changedByRole: string;
  reason?: string;
  notes?: string;
  timestamp: Date;
}

export interface IDispute {
  _id: string;
  disputeNumber: string;
  orderId: string;
  orderNumber: string;
  paymentReference?: string | null;
  paymentMethod?: string | null;
  paymentStatusAtFiling?: string | null;
  orderTotalAtFiling?: number;
  business: string;
  businessName: string;
  merchantOwner: string;
  merchantName: string;
  customer: string;
  customerName: string;
  customerEmail?: string;
  openedBy: string;
  openedByRole: 'customer' | 'superadmin' | 'admin';
  category: DisputeCategory;
  subject: string;
  description: string;
  status: DisputeStatus;
  priority: DisputePriority;
  assignedAdmin?: string | null;
  assignedAdminName?: string | null;
  assignedAt?: Date | null;
  infoRequestedFrom?: 'customer' | 'merchant' | null;
  infoRequestMessage?: string | null;
  resolutionOutcome?: DisputeResolutionOutcome;
  resolutionReason?: string | null;
  resolutionNotes?: string | null;
  resolvedBy?: string | null;
  resolvedByName?: string | null;
  resolvedAt?: Date | null;
  closedBy?: string | null;
  closedAt?: Date | null;
  reopenCount: number;
  lastReopenedAt?: Date | null;
  lastReopenReason?: string | null;
  linkedRefundId?: string | null;
  linkedRefundReference?: string | null;
  messages: IDisputeMessage[];
  internalNotes: IDisputeInternalNote[];
  findings: IDisputeFinding[];
  attachments: IDisputeAttachment[];
  statusHistory: IDisputeStatusHistoryEntry[];
  lastActivityAt: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const DisputeMessageSchema = new Schema<IDisputeMessage>(
  {
    messageId: { type: String, required: true },
    senderId: { type: String, required: true },
    senderName: { type: String, required: true, trim: true },
    senderRole: {
      type: String,
      enum: ['customer', 'merchant', 'superadmin', 'admin'],
      required: true,
    },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
    attachmentIds: [{ type: String }],
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const DisputeInternalNoteSchema = new Schema<IDisputeInternalNote>(
  {
    noteId: { type: String, required: true },
    authorId: { type: String, required: true },
    authorName: { type: String, required: true, trim: true },
    authorRole: { type: String, enum: ['superadmin', 'admin'], required: true },
    note: { type: String, required: true, trim: true, maxlength: 2000 },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const DisputeFindingSchema = new Schema<IDisputeFinding>(
  {
    findingId: { type: String, required: true },
    authorId: { type: String, required: true },
    authorName: { type: String, required: true, trim: true },
    summary: { type: String, required: true, trim: true, maxlength: 2000 },
    visibility: {
      type: String,
      enum: ['internal', 'participants'],
      default: 'internal',
    },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const DisputeAttachmentSchema = new Schema<IDisputeAttachment>(
  {
    attachmentId: { type: String, required: true },
    fileName: { type: String, required: true, trim: true, maxlength: 180 },
    mimeType: { type: String, required: true, trim: true, maxlength: 80 },
    sizeBytes: { type: Number, required: true, min: 1 },
    storageProvider: { type: String, enum: ['private_db'], default: 'private_db' },
    storageData: { type: String, select: false },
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

const DisputeStatusHistorySchema = new Schema<IDisputeStatusHistoryEntry>(
  {
    fromStatus: { type: String, enum: [...DISPUTE_STATUSES, null], default: null },
    toStatus: { type: String, enum: DISPUTE_STATUSES, required: true },
    changedBy: { type: String, required: true },
    changedByName: { type: String, required: true, trim: true },
    changedByRole: { type: String, required: true, trim: true },
    reason: { type: String, trim: true, maxlength: 600 },
    notes: { type: String, trim: true, maxlength: 1500 },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const DisputeSchema = new Schema<IDispute>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    disputeNumber: { type: String, required: true, unique: true, trim: true, index: true },
    orderId: { type: String, ref: 'Order', required: true, index: true },
    orderNumber: { type: String, required: true, trim: true, index: true },
    paymentReference: { type: String, default: null },
    paymentMethod: { type: String, default: null },
    paymentStatusAtFiling: { type: String, default: null },
    orderTotalAtFiling: { type: Number, default: 0 },
    business: { type: String, ref: 'Business', required: true, index: true },
    businessName: { type: String, required: true, trim: true },
    merchantOwner: { type: String, ref: 'User', required: true, index: true },
    merchantName: { type: String, required: true, trim: true },
    customer: { type: String, ref: 'User', required: true, index: true },
    customerName: { type: String, required: true, trim: true },
    customerEmail: { type: String, trim: true },
    openedBy: { type: String, ref: 'User', required: true },
    openedByRole: {
      type: String,
      enum: ['customer', 'superadmin', 'admin'],
      required: true,
      default: 'customer',
    },
    category: { type: String, enum: DISPUTE_CATEGORIES, required: true, index: true },
    subject: { type: String, required: true, trim: true, maxlength: 180 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
    status: {
      type: String,
      enum: DISPUTE_STATUSES,
      default: 'open',
      index: true,
    },
    priority: {
      type: String,
      enum: DISPUTE_PRIORITIES,
      default: 'medium',
      index: true,
    },
    assignedAdmin: { type: String, ref: 'User', default: null, index: true },
    assignedAdminName: { type: String, default: null },
    assignedAt: { type: Date, default: null },
    infoRequestedFrom: {
      type: String,
      enum: ['customer', 'merchant', null],
      default: null,
    },
    infoRequestMessage: { type: String, default: null, maxlength: 1000 },
    resolutionOutcome: {
      type: String,
      enum: DISPUTE_RESOLUTION_OUTCOMES,
      default: 'none',
    },
    resolutionReason: { type: String, default: null, maxlength: 1000 },
    resolutionNotes: { type: String, default: null, maxlength: 2000 },
    resolvedBy: { type: String, ref: 'User', default: null },
    resolvedByName: { type: String, default: null },
    resolvedAt: { type: Date, default: null },
    closedBy: { type: String, ref: 'User', default: null },
    closedAt: { type: Date, default: null },
    reopenCount: { type: Number, default: 0 },
    lastReopenedAt: { type: Date, default: null },
    lastReopenReason: { type: String, default: null, maxlength: 600 },
    linkedRefundId: { type: String, default: null },
    linkedRefundReference: { type: String, default: null },
    messages: { type: [DisputeMessageSchema], default: [] },
    internalNotes: { type: [DisputeInternalNoteSchema], default: [] },
    findings: { type: [DisputeFindingSchema], default: [] },
    attachments: { type: [DisputeAttachmentSchema], default: [] },
    statusHistory: { type: [DisputeStatusHistorySchema], default: [] },
    lastActivityAt: { type: Date, default: Date.now, index: true },
    version: { type: Number, default: 1 },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc: any, ret: any) => {
        if (Array.isArray(ret.attachments)) {
          ret.attachments = ret.attachments.map((att: any) => {
            if (att && typeof att === 'object') {
              const { storageData: _ignored, ...safeAtt } = att;
              return safeAtt;
            }
            return att;
          });
        }
        return ret;
      },
    },
  }
);

DisputeSchema.index({ status: 1, createdAt: -1 });
DisputeSchema.index({ customer: 1, createdAt: -1 });
DisputeSchema.index({ merchantOwner: 1, createdAt: -1 });
DisputeSchema.index({ business: 1, createdAt: -1 });
DisputeSchema.index({ assignedAdmin: 1, status: 1, lastActivityAt: -1 });
DisputeSchema.index(
  { orderId: 1, category: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ['open', 'under_review', 'awaiting_customer', 'awaiting_merchant'] },
    },
  }
);

export const Dispute =
  mongoose.models.Dispute || mongoose.model<IDispute>('Dispute', DisputeSchema);
