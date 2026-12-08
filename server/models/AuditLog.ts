import mongoose, { Schema } from 'mongoose';
import {
  extractBeforeAfterAndReason,
  getAuditCorrelationId,
  sanitizeAuditPayload,
} from '../utils/auditContext.js';

export const AUDIT_TARGET_TYPES = [
  'user',
  'business',
  'order',
  'platform_setting',
  'category',
  'review',
  'product',
  'dispute',
  'delivery_zone',
  'offer',
  'campaign',
  'settlement',
  'commission',
  'refund',
  'document',
  'order_conversation',
  'support_ticket',
  'return_request',
  'loyalty_account',
  'loyalty_reward',
  'referral',
  'loyalty_config',
  'system',
] as const;

export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

export interface IAuditLog {
  _id: string;
  eventId: string;
  actor: string;
  actorRole: string;
  actorEmail?: string;
  action: string;
  targetType: AuditTargetType;
  targetId?: string;
  reason?: string;
  previousValue?: Record<string, any> | any;
  newValue?: Record<string, any> | any;
  details?: Record<string, any>;
  correlationId?: string;
  idempotencyKey?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    _id: { type: String, default: () => new mongoose.Types.ObjectId().toString() },
    eventId: {
      type: String,
      unique: true,
      index: true,
      default: () => `aud_${new mongoose.Types.ObjectId().toString()}`,
    },
    actor: { type: String, required: true },
    actorRole: { type: String, required: true, index: true },
    actorEmail: { type: String, default: '' },
    action: { type: String, required: true },
    targetType: {
      type: String,
      enum: AUDIT_TARGET_TYPES,
      required: true,
    },
    targetId: { type: String, default: '', index: true },
    reason: { type: String, default: '', maxlength: 600 },
    previousValue: { type: Schema.Types.Mixed, default: undefined },
    newValue: { type: Schema.Types.Mixed, default: undefined },
    details: { type: Schema.Types.Mixed, default: {} },
    correlationId: { type: String, default: '' },
    idempotencyKey: { type: String, default: undefined },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  }
);

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ actor: 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });
AuditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
AuditLogSchema.index({ correlationId: 1, createdAt: -1 });
AuditLogSchema.index(
  { idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
  }
);

AuditLogSchema.pre('validate', function preValidateSanitize() {
  const doc = this as any;
  if (!doc.eventId) {
    doc.eventId = `aud_${doc._id || new mongoose.Types.ObjectId().toString()}`;
  }
  if (!doc.correlationId) {
    doc.correlationId = getAuditCorrelationId() || '';
  }

  if (doc.details && typeof doc.details === 'object') {
    const cleanDetails = sanitizeAuditPayload(doc.details);
    doc.details = cleanDetails;

    const extracted = extractBeforeAfterAndReason(cleanDetails);
    if (doc.previousValue === undefined && extracted.previousValue !== undefined) {
      doc.previousValue = extracted.previousValue;
    }
    if (doc.newValue === undefined && extracted.newValue !== undefined) {
      doc.newValue = extracted.newValue;
    }
    if ((!doc.reason || !String(doc.reason).trim()) && extracted.reason) {
      doc.reason = extracted.reason;
    }
  }

  if (doc.previousValue !== undefined) {
    doc.previousValue = sanitizeAuditPayload(doc.previousValue);
  }
  if (doc.newValue !== undefined) {
    doc.newValue = sanitizeAuditPayload(doc.newValue);
  }
  if (typeof doc.reason === 'string') {
    doc.reason = sanitizeAuditPayload(doc.reason);
  }
});

// Enforce append-only audit log integrity at the Mongoose middleware layer
function blockAuditMutation() {
  throw new Error('AuditLog records are strictly append-only and cannot be updated or deleted.');
}

AuditLogSchema.pre('updateOne', blockAuditMutation);
AuditLogSchema.pre('updateMany', blockAuditMutation);
AuditLogSchema.pre('findOneAndUpdate', blockAuditMutation);
AuditLogSchema.pre('findOneAndDelete', blockAuditMutation);
AuditLogSchema.pre('deleteOne', blockAuditMutation);
AuditLogSchema.pre('deleteMany', blockAuditMutation);

export const AuditLog =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>('AuditLog', AuditLogSchema);
