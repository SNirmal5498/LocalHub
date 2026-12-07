import mongoose, { Schema } from 'mongoose';

export const RETURN_REQUEST_REASONS = [
  'Damaged product',
  'Wrong product received',
  'Missing item',
  'Product not as described',
  'Quality issue',
  'Other',
] as const;

export type ReturnRequestReason = (typeof RETURN_REQUEST_REASONS)[number];

export const RETURN_REQUEST_STATUSES = [
  'Requested',
  'Under Merchant Review',
  'Awaiting Customer Information',
  'Approved',
  'Rejected',
  'Return In Transit',
  'Returned to Merchant',
  'Under Dispute Review',
  'Refund Processing',
  'Refunded',
  'Closed',
] as const;

export type ReturnRequestStatus = (typeof RETURN_REQUEST_STATUSES)[number];

export const ACTIVE_RETURN_REQUEST_STATUSES: ReturnRequestStatus[] = [
  'Requested',
  'Under Merchant Review',
  'Awaiting Customer Information',
  'Approved',
  'Return In Transit',
  'Returned to Merchant',
  'Under Dispute Review',
  'Refund Processing',
];

export const RETURN_REQUEST_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type ReturnRequestPriority = (typeof RETURN_REQUEST_PRIORITIES)[number];

export const RETURN_RESOLUTION_OUTCOMES = [
  'none',
  'approved_refund',
  'partial_refund',
  'return_and_refund',
  'favor_customer',
  'favor_merchant',
  'rejected',
  'closed_no_action',
] as const;

export type ReturnResolutionOutcome = (typeof RETURN_RESOLUTION_OUTCOMES)[number];

export interface IReturnRequestItem {
  product: string;
  variantId?: string | null;
  variantName?: string;
  name: string;
  unitPrice: number;
  quantity: number;
  requestedAmount: number;
  image?: string;
}

export interface IReturnAttachment {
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

export interface IReturnMessage {
  messageId: string;
  senderId: string;
  senderName: string;
  senderRole: 'customer' | 'merchant' | 'superadmin' | 'admin';
  body: string;
  attachmentIds?: string[];
  createdAt: Date;
}

export interface IReturnInternalNote {
  noteId: string;
  authorId: string;
  authorName: string;
  authorRole: 'superadmin' | 'admin';
  note: string;
  createdAt: Date;
}

export interface IReturnStatusHistoryEntry {
  fromStatus: ReturnRequestStatus | null;
  toStatus: ReturnRequestStatus;
  changedBy: string;
  changedByName: string;
  changedByRole: string;
  reason?: string;
  note?: string;
  timestamp: Date;
}

export interface IReturnRequest {
  _id: string;
  requestRef: string;
  order: string;
  orderNumber: string;
  business: string;
  businessName: string;
  customer: string;
  customerName: string;
  customerEmail?: string;
  merchantOwner: string;
  merchantName: string;
  items: IReturnRequestItem[];
  reason: ReturnRequestReason;
  description: string;
  priority: ReturnRequestPriority;
  status: ReturnRequestStatus;
  eligibleRefundAmount: number;
  approvedRefundAmount?: number | null;
  refundedAmount: number;
  linkedRefundId?: string | null;
  linkedRefundReference?: string | null;
  linkedDisputeId?: string | null;
  linkedDisputeNumber?: string | null;
  disputeRaised: boolean;
  disputeReason?: string;
  disputedBy?: string | null;
  disputedAt?: Date | null;
  infoRequestedByRole?: 'merchant' | 'superadmin' | 'admin' | null;
  infoRequestMessage?: string;
  infoRequestedAt?: Date | null;
  customerLastRespondedAt?: Date | null;
  returnTrackingNote?: string;
  inTransitAt?: Date | null;
  receivedByMerchantAt?: Date | null;
  receivedByMerchantId?: string | null;
  receivedByMerchantName?: string;
  receivedConditionNote?: string;
  assignedAdmin?: string | null;
  assignedAdminName?: string;
  assignedAt?: Date | null;
  resolutionOutcome: ReturnResolutionOutcome;
  resolutionReason?: string;
  resolutionNote?: string;
  resolvedBy?: string | null;
  resolvedByName?: string;
  resolvedAt?: Date | null;
  rejectionReason?: string;
  rejectedBy?: string | null;
  rejectedByName?: string;
  rejectedByRole?: string;
  rejectedAt?: Date | null;
  closedBy?: string | null;
  closedAt?: Date | null;
  closedReason?: string;
  attachments: IReturnAttachment[];
  messages: IReturnMessage[];
  internalNotes: IReturnInternalNote[];
  statusHistory: IReturnStatusHistoryEntry[];
  lastActivityAt: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const ReturnRequestItemSchema = new Schema<IReturnRequestItem>(
  {
    product: { type: String, required: true },
    variantId: { type: String, default: null },
    variantName: { type: String, default: '' },
    name: { type: String, required: true, trim: true, maxlength: 240 },
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    requestedAmount: { type: Number, required: true, min: 0 },
    image: { type: String, default: '' },
  },
  { _id: false }
);

const ReturnAttachmentSchema = new Schema<IReturnAttachment>(
  {
    attachmentId: { type: String, required: true },
    fileName: { type: String, required: true, trim: true, maxlength: 240 },
    mimeType: { type: String, required: true, trim: true, maxlength: 100 },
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

const ReturnMessageSchema = new Schema<IReturnMessage>(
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

const ReturnInternalNoteSchema = new Schema<IReturnInternalNote>(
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

const ReturnStatusHistorySchema = new Schema<IReturnStatusHistoryEntry>(
  {
    fromStatus: {
      type: String,
      enum: [...RETURN_REQUEST_STATUSES, null],
      default: null,
    },
    toStatus: {
      type: String,
      enum: RETURN_REQUEST_STATUSES,
      required: true,
    },
    changedBy: { type: String, required: true },
    changedByName: { type: String, required: true, trim: true },
    changedByRole: { type: String, required: true, trim: true },
    reason: { type: String, default: '' },
    note: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const ReturnRequestSchema = new Schema<IReturnRequest>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    requestRef: { type: String, required: true, unique: true, trim: true, index: true },
    order: { type: String, required: true, index: true },
    orderNumber: { type: String, required: true, trim: true, index: true },
    business: { type: String, required: true, index: true },
    businessName: { type: String, required: true, trim: true },
    customer: { type: String, required: true, index: true },
    customerName: { type: String, required: true, trim: true },
    customerEmail: { type: String, default: '', trim: true },
    merchantOwner: { type: String, required: true, index: true },
    merchantName: { type: String, required: true, trim: true },
    items: { type: [ReturnRequestItemSchema], required: true },
    reason: {
      type: String,
      enum: RETURN_REQUEST_REASONS,
      required: true,
      index: true,
    },
    description: { type: String, required: true, trim: true, maxlength: 3000 },
    priority: {
      type: String,
      enum: RETURN_REQUEST_PRIORITIES,
      default: 'medium',
      index: true,
    },
    status: {
      type: String,
      enum: RETURN_REQUEST_STATUSES,
      default: 'Requested',
      index: true,
    },
    eligibleRefundAmount: { type: Number, required: true, min: 0 },
    approvedRefundAmount: { type: Number, default: null, min: 0 },
    refundedAmount: { type: Number, default: 0, min: 0 },
    linkedRefundId: { type: String, default: null, index: true },
    linkedRefundReference: { type: String, default: null },
    linkedDisputeId: { type: String, default: null, index: true },
    linkedDisputeNumber: { type: String, default: null },
    disputeRaised: { type: Boolean, default: false, index: true },
    disputeReason: { type: String, default: '', trim: true },
    disputedBy: { type: String, default: null },
    disputedAt: { type: Date, default: null },
    infoRequestedByRole: {
      type: String,
      enum: ['merchant', 'superadmin', 'admin', null],
      default: null,
    },
    infoRequestMessage: { type: String, default: '', trim: true },
    infoRequestedAt: { type: Date, default: null },
    customerLastRespondedAt: { type: Date, default: null },
    returnTrackingNote: { type: String, default: '', trim: true },
    inTransitAt: { type: Date, default: null },
    receivedByMerchantAt: { type: Date, default: null },
    receivedByMerchantId: { type: String, default: null },
    receivedByMerchantName: { type: String, default: '' },
    receivedConditionNote: { type: String, default: '', trim: true },
    assignedAdmin: { type: String, default: null, index: true },
    assignedAdminName: { type: String, default: '', trim: true },
    assignedAt: { type: Date, default: null },
    resolutionOutcome: {
      type: String,
      enum: RETURN_RESOLUTION_OUTCOMES,
      default: 'none',
    },
    resolutionReason: { type: String, default: '', trim: true },
    resolutionNote: { type: String, default: '', trim: true },
    resolvedBy: { type: String, default: null },
    resolvedByName: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: '', trim: true },
    rejectedBy: { type: String, default: null },
    rejectedByName: { type: String, default: '' },
    rejectedByRole: { type: String, default: '' },
    rejectedAt: { type: Date, default: null },
    closedBy: { type: String, default: null },
    closedAt: { type: Date, default: null },
    closedReason: { type: String, default: '', trim: true },
    attachments: { type: [ReturnAttachmentSchema], default: [] },
    messages: { type: [ReturnMessageSchema], default: [] },
    internalNotes: { type: [ReturnInternalNoteSchema], default: [] },
    statusHistory: { type: [ReturnStatusHistorySchema], default: [] },
    lastActivityAt: { type: Date, default: Date.now, index: true },
    version: { type: Number, default: 1, min: 1 },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

ReturnRequestSchema.index({ order: 1, status: 1, createdAt: -1 });
ReturnRequestSchema.index({ customer: 1, createdAt: -1 });
ReturnRequestSchema.index({ business: 1, status: 1, createdAt: -1 });
ReturnRequestSchema.index({ merchantOwner: 1, status: 1, createdAt: -1 });
ReturnRequestSchema.index({ status: 1, priority: 1, lastActivityAt: -1 });

export const ReturnRequest =
  mongoose.models.ReturnRequest ||
  mongoose.model<IReturnRequest>('ReturnRequest', ReturnRequestSchema);
