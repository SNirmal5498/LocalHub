import crypto from 'node:crypto';
import {
  Business,
  Order,
  SupportTicket,
  SupportTicketMessage,
  User,
} from '../db/db.js';
import {
  ISupportAttachment,
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  SupportTicketCategory,
  SupportTicketPriority,
  SupportTicketStatus,
} from '../models/SupportTicket.js';
import { isAdminRole, isMerchantRole, isSuperAdminRole } from '../middleware/rbac.js';
import { validateVerificationDocumentPayload } from '../routes/upload.routes.js';
import { resolvePrivateAttachmentBuffer } from './secureUpload.service.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import { stripDisallowedControlChars } from '../utils/controlChars.js';

export class SupportTicketError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'SUPPORT_TICKET_ERROR') {
    super(message);
    this.name = 'SupportTicketError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export type SupportTicketViewerRole = 'superadmin' | 'customer' | 'merchant';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const MAX_SUBJECT_LENGTH = 180;
const MAX_DESCRIPTION_LENGTH = 3000;
const MAX_MESSAGE_LENGTH = 2000;

const CREATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_TICKETS_PER_WINDOW = 6;
const REPLY_WINDOW_MS = 60 * 1000;
const MAX_REPLIES_PER_WINDOW = 30;

const createRateBuckets = new Map<string, number[]>();
const replyRateBuckets = new Map<string, number[]>();

export function clearSupportTicketRateLimitsForTesting(): void {
  createRateBuckets.clear();
  replyRateBuckets.clear();
}

function hitRateBucket(
  buckets: Map<string, number[]>,
  userId: string,
  windowMs: number,
  maxAllowed: number
): boolean {
  const now = Date.now();
  const timestamps = (buckets.get(userId) || []).filter(ts => now - ts < windowMs);
  if (timestamps.length >= maxAllowed) {
    buckets.set(userId, timestamps);
    return false;
  }
  timestamps.push(now);
  buckets.set(userId, timestamps);
  return true;
}

const ALLOWED_TICKET_TRANSITIONS: Record<SupportTicketStatus, SupportTicketStatus[]> = {
  Open: ['In Progress', 'Waiting for Customer', 'Resolved', 'Closed'],
  'In Progress': ['Waiting for Customer', 'Resolved', 'Closed'],
  'Waiting for Customer': ['In Progress', 'Resolved', 'Closed'],
  Resolved: ['Closed', 'In Progress', 'Open'],
  Closed: ['Open', 'In Progress'],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeSupportText(
  raw: unknown,
  fieldLabel: string,
  minLen: number,
  maxLen: number
): string {
  if (typeof raw !== 'string') {
    throw new SupportTicketError(400, `${fieldLabel} must be a text string.`, 'INVALID_TEXT_INPUT');
  }
  if (raw.length > maxLen) {
    throw new SupportTicketError(
      400,
      `${fieldLabel} cannot exceed ${maxLen} characters.`,
      'TEXT_TOO_LONG'
    );
  }
  let clean = stripDisallowedControlChars(raw);
  clean = clean.replace(/<script\b[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<[^>]*>/g, '');
  clean = clean.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();

  if (clean.length < minLen) {
    throw new SupportTicketError(
      400,
      `${fieldLabel} must be at least ${minLen} valid characters.`,
      'INVALID_TEXT_INPUT'
    );
  }
  return clean;
}

function generateTicketRef(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SUP-${y}${m}${d}-${suffix}`;
}

function sanitizeAttachmentMetadata(attachments: any[] | undefined | null) {
  if (!Array.isArray(attachments)) return [];
  return attachments.map(att => {
    const plain = typeof att?.toObject === 'function' ? att.toObject() : { ...att };
    const { storageData: _strip, ...safe } = plain;
    return safe;
  });
}

function serializeTicketForViewer(ticketDoc: any, viewerRole: SupportTicketViewerRole) {
  const plain = typeof ticketDoc?.toObject === 'function' ? ticketDoc.toObject() : { ...ticketDoc };
  plain.attachments = sanitizeAttachmentMetadata(plain.attachments);
  plain.statusHistory = Array.isArray(plain.statusHistory) ? plain.statusHistory : [];

  if (viewerRole !== 'superadmin') {
    delete plain.internalNoteCount;
    plain.statusHistory = plain.statusHistory.map((h: any) => ({
      fromStatus: h.fromStatus || null,
      toStatus: h.toStatus,
      changedByRole: h.changedByRole,
      changedByName: h.changedByName,
      reason: h.reason || '',
      timestamp: h.timestamp,
    }));
  }
  return plain;
}

function serializeTicketMessage(msgDoc: any) {
  const plain = typeof msgDoc?.toObject === 'function' ? msgDoc.toObject() : { ...msgDoc };
  plain.attachments = sanitizeAttachmentMetadata(plain.attachments);
  return {
    _id: String(plain._id),
    ticket: String(plain.ticket),
    sender: String(plain.sender),
    senderRole: plain.senderRole,
    senderName: String(plain.senderName || ''),
    content: String(plain.content || ''),
    isInternal: Boolean(plain.isInternal),
    attachments: plain.attachments,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

function validateAndBuildAttachments(
  rawAttachments: unknown,
  uploader: { id: string; name: string; role: 'customer' | 'merchant' | 'superadmin' | 'admin' },
  maxCount: number
): ISupportAttachment[] {
  if (rawAttachments === undefined || rawAttachments === null) return [];
  if (!Array.isArray(rawAttachments)) {
    throw new SupportTicketError(400, 'Attachments must be an array.', 'INVALID_ATTACHMENTS');
  }
  if (rawAttachments.length > maxCount) {
    throw new SupportTicketError(
      400,
      `At most ${maxCount} attachment file(s) may be included.`,
      'TOO_MANY_ATTACHMENTS'
    );
  }
  const now = new Date();
  return rawAttachments.map((item, idx) => {
    const validated = validateVerificationDocumentPayload(item, { category: 'support' });
    if (!validated.valid) {
      throw new SupportTicketError(
        400,
        `Attachment #${idx + 1}: ${validated.message || 'Invalid file payload.'}`,
        'INVALID_ATTACHMENT_PAYLOAD'
      );
    }
    const { doc } = validated;
    return {
      attachmentId: `satt_${crypto.randomBytes(8).toString('hex')}`,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      storageProvider: 'private_db',
      storageData: doc.storageData,
      uploadedBy: String(uploader.id),
      uploadedByName: uploader.name,
      uploadedByRole: uploader.role,
      createdAt: now,
    };
  });
}

async function resolveSupportActorViewerRole(
  ticket: any,
  actorId: string,
  actorRole: string
): Promise<SupportTicketViewerRole> {
  if (isSuperAdminRole(actorRole)) {
    return 'superadmin';
  }
  if (String(ticket.createdBy) === String(actorId)) {
    return ticket.createdByRole === 'merchant' ? 'merchant' : 'customer';
  }

  await createSafeAuditLog({
    actor: actorId,
    actorRole: actorRole || 'unknown',
    action: 'support_ticket.unauthorized_access_blocked',
    targetType: 'support_ticket',
    targetId: String(ticket._id),
    reason: 'Blocked non-owner attempt to read or modify support ticket.',
    details: { ticketRef: ticket.ticketRef },
  });

  throw new SupportTicketError(
    403,
    'Forbidden. You are not authorized to access or modify this support ticket.',
    'FORBIDDEN_TICKET_ACCESS'
  );
}

async function notifySuperAdminsTicketAlert(params: {
  title: string;
  message: string;
  eventType: string;
  ticketId: string;
  ticketRef: string;
  eventSubKey: string;
  specificAdminId?: string | null;
  excludeActorId?: string;
}) {
  try {
    let recipientIds: string[] = [];
    if (params.specificAdminId) {
      recipientIds = [String(params.specificAdminId)];
    } else {
      const superAdmins = await User.find({
        role: 'superadmin',
        status: { $ne: 'suspended' },
      })
        .select('_id')
        .limit(20)
        .lean();
      recipientIds = superAdmins.map(sa => String(sa._id));
    }

    const filtered = recipientIds.filter(
      id => !params.excludeActorId || id !== String(params.excludeActorId)
    );
    await Promise.allSettled(
      filtered.map(uid =>
        createSafeOrderNotification({
          userId: uid,
          recipientRole: 'superadmin',
          title: params.title,
          message: params.message,
          type: 'support',
          eventType: params.eventType,
          eventKey: `support_sa:${params.ticketId}:${uid}:${params.eventSubKey}`,
          metadata: {
            ticketId: params.ticketId,
            ticketRef: params.ticketRef,
          },
        })
      )
    );
  } catch (err) {
    console.warn('[Support Ticket SuperAdmin Notify Warning]:', err);
  }
}

async function notifyTicketParticipant(params: {
  userId: string;
  recipientRole: 'customer' | 'merchant';
  title: string;
  message: string;
  eventType: string;
  ticketId: string;
  ticketRef: string;
  eventSubKey: string;
}) {
  await createSafeOrderNotification({
    userId: String(params.userId),
    recipientRole: params.recipientRole,
    title: params.title,
    message: params.message,
    type: 'support',
    eventType: params.eventType,
    eventKey: `support_user:${params.ticketId}:${params.userId}:${params.eventSubKey}`,
    metadata: {
      ticketId: params.ticketId,
      ticketRef: params.ticketRef,
    },
  });
}

function buildDateRangeFilter(filters: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const range = typeof filters.range === 'string' ? filters.range.trim().toLowerCase() : 'all';
  const now = new Date();
  if (range === '7d') return { $gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) };
  if (range === '30d') return { $gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) };
  if (range === '90d') return { $gte: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) };

  const out: { $gte?: Date; $lte?: Date } = {};
  if (typeof filters.startDate === 'string' && filters.startDate.trim()) {
    const s = new Date(filters.startDate.trim());
    if (!Number.isNaN(s.getTime())) out.$gte = s;
  }
  if (typeof filters.endDate === 'string' && filters.endDate.trim()) {
    const e = new Date(filters.endDate.trim());
    if (!Number.isNaN(e.getTime())) {
      e.setHours(23, 59, 59, 999);
      out.$lte = e;
    }
  }
  return out.$gte || out.$lte ? out : null;
}

export async function createSupportTicket(params: {
  actorId: string;
  actorRole: string;
  actorName?: string;
  actorEmail?: string;
  subject: unknown;
  description: unknown;
  category: unknown;
  priority?: unknown;
  relatedOrderId?: unknown;
  relatedBusinessId?: unknown;
  attachments?: unknown;
}) {
  if (isAdminRole(params.actorRole) || params.actorRole === 'delivery_person') {
    throw new SupportTicketError(
      403,
      'Support tickets can only be opened by customer and merchant accounts.',
      'FORBIDDEN_TICKET_ROLE'
    );
  }

  const creatorRole: 'customer' | 'merchant' = isMerchantRole(params.actorRole)
    ? 'merchant'
    : 'customer';

  if (!hitRateBucket(createRateBuckets, String(params.actorId), CREATE_WINDOW_MS, MAX_TICKETS_PER_WINDOW)) {
    throw new SupportTicketError(
      429,
      'Too many support tickets submitted recently. Please wait a few minutes or reply to an existing ticket.',
      'RATE_LIMIT_EXCEEDED'
    );
  }

  const subject = sanitizeSupportText(params.subject, 'Subject', 5, MAX_SUBJECT_LENGTH);
  const description = sanitizeSupportText(
    params.description,
    'Description',
    15,
    MAX_DESCRIPTION_LENGTH
  );

  const cleanCategory = typeof params.category === 'string' ? params.category.trim() : '';
  if (!(SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(cleanCategory)) {
    throw new SupportTicketError(400, 'Please select a valid support ticket category.', 'INVALID_CATEGORY');
  }

  let priority: SupportTicketPriority = 'medium';
  if (params.priority !== undefined && params.priority !== null && params.priority !== '') {
    const rawPri = typeof params.priority === 'string' ? params.priority.trim().toLowerCase() : '';
    if (!['low', 'medium', 'high'].includes(rawPri)) {
      throw new SupportTicketError(
        400,
        'Initial ticket priority must be low, medium, or high.',
        'INVALID_PRIORITY'
      );
    }
    priority = rawPri as SupportTicketPriority;
  }

  let resolvedOrderId: string | null = null;
  let resolvedOrderNumber = '';
  let resolvedBusinessId: string | null = null;
  let resolvedBusinessName = '';

  if (typeof params.relatedBusinessId === 'string' && params.relatedBusinessId.trim()) {
    const cleanBiz = params.relatedBusinessId.trim();
    if (!VALID_ID_RE.test(cleanBiz)) {
      throw new SupportTicketError(400, 'Invalid related business ID.', 'INVALID_BUSINESS_ID');
    }
    const biz: any = await Business.findById(cleanBiz).select('_id name owner isDeleted').lean();
    if (!biz || biz.isDeleted) {
      throw new SupportTicketError(404, 'Related business not found.', 'BUSINESS_NOT_FOUND');
    }
    if (creatorRole === 'merchant' && String(biz.owner) !== String(params.actorId)) {
      throw new SupportTicketError(
        403,
        'Forbidden. You cannot open merchant tickets on behalf of another store.',
        'FORBIDDEN_BUSINESS_ACCESS'
      );
    }
    resolvedBusinessId = String(biz._id);
    resolvedBusinessName = String(biz.name || '');
  }

  if (typeof params.relatedOrderId === 'string' && params.relatedOrderId.trim()) {
    const cleanOrderId = params.relatedOrderId.trim();
    if (!VALID_ID_RE.test(cleanOrderId)) {
      throw new SupportTicketError(400, 'Invalid related order ID.', 'INVALID_ORDER_ID');
    }
    const order: any = await Order.findById(cleanOrderId)
      .select('_id orderNumber customer business businessName')
      .lean();
    if (!order) {
      throw new SupportTicketError(404, 'Related order not found.', 'ORDER_NOT_FOUND');
    }
    if (creatorRole === 'customer') {
      if (String(order.customer) !== String(params.actorId)) {
        throw new SupportTicketError(
          403,
          'Forbidden. You can only link orders that belong to your account.',
          'FORBIDDEN_ORDER_LINK'
        );
      }
      resolvedBusinessId = order.business ? String(order.business) : resolvedBusinessId;
      resolvedBusinessName = String(order.businessName || resolvedBusinessName || '');
    } else {
      const biz: any = await Business.findById(String(order.business))
        .select('_id name owner isDeleted')
        .lean();
      if (!biz || biz.isDeleted || String(biz.owner) !== String(params.actorId)) {
        throw new SupportTicketError(
          403,
          'Forbidden. You can only link orders placed with your own business.',
          'FORBIDDEN_ORDER_LINK'
        );
      }
      resolvedBusinessId = String(biz._id);
      resolvedBusinessName = String(biz.name || '');
    }
    resolvedOrderId = String(order._id);
    resolvedOrderNumber = String(order.orderNumber || order._id);
  }

  const creatorUser: any = await User.findById(String(params.actorId))
    .select('name')
    .lean()
    .catch(() => null);
  const displayName = String(creatorUser?.name || params.actorName || (creatorRole === 'merchant' ? 'Merchant' : 'Customer')).trim().slice(0, 120);

  const builtAttachments = validateAndBuildAttachments(
    params.attachments,
    { id: String(params.actorId), name: displayName, role: creatorRole },
    3
  );

  const now = new Date();
  const ticketRef = generateTicketRef();

  const created = await SupportTicket.create({
    ticketRef,
    subject,
    description,
    category: cleanCategory as SupportTicketCategory,
    priority,
    status: 'Open',
    createdBy: String(params.actorId),
    createdByRole: creatorRole,
    creatorDisplayName: displayName,
    relatedBusiness: resolvedBusinessId,
    relatedBusinessName: resolvedBusinessName,
    relatedOrder: resolvedOrderId,
    relatedOrderNumber: resolvedOrderNumber,
    attachments: builtAttachments,
    statusHistory: [
      {
        fromStatus: null,
        toStatus: 'Open',
        changedBy: String(params.actorId),
        changedByRole: creatorRole,
        changedByName: displayName,
        reason: 'Ticket submitted cleanly.',
        timestamp: now,
      },
    ],
    lastActivityAt: now,
    publicMessageCount: 0,
    internalNoteCount: 0,
    version: 1,
  });

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: creatorRole,
    actorEmail: params.actorEmail || '',
    action: 'support_ticket.created',
    targetType: 'support_ticket',
    targetId: String(created._id),
    reason: 'New support ticket filed.',
    details: {
      ticketRef,
      category: cleanCategory,
      priority,
      relatedOrderNumber: resolvedOrderNumber || null,
    },
  });

  await Promise.allSettled([
    notifyTicketParticipant({
      userId: String(params.actorId),
      recipientRole: creatorRole,
      title: `Support Ticket ${ticketRef} Created`,
      message: `Your support request "${subject}" has been logged with status Open. Our support team will respond shortly.`,
      eventType: 'support_ticket_created',
      ticketId: String(created._id),
      ticketRef,
      eventSubKey: 'created_confirm',
    }),
    notifySuperAdminsTicketAlert({
      title: `New Support Ticket ${ticketRef} (${priority.toUpperCase()})`,
      message: `${displayName} (${creatorRole}) submitted "${subject}" under ${cleanCategory.replace(/_/g, ' ')}.`,
      eventType: 'support_ticket_created',
      ticketId: String(created._id),
      ticketRef,
      eventSubKey: 'sa_created',
    }),
  ]);

  return serializeTicketForViewer(created, creatorRole);
}

export async function listMySupportTickets(params: {
  actorId: string;
  actorRole: string;
  search?: unknown;
  status?: unknown;
  category?: unknown;
  priority?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (isAdminRole(params.actorRole) || params.actorRole === 'delivery_person') {
    throw new SupportTicketError(
      403,
      'Forbidden. Use the SuperAdmin support tickets portal to manage tickets.',
      'FORBIDDEN_TICKET_ROLE'
    );
  }

  const viewerRole: SupportTicketViewerRole = isMerchantRole(params.actorRole)
    ? 'merchant'
    : 'customer';
  const page = Math.max(1, Math.min(200, Number(params.page || 1) || 1));
  const limit = Math.max(1, Math.min(50, Number(params.limit || 15) || 15));
  const skip = (page - 1) * limit;

  const query: Record<string, any> = { createdBy: String(params.actorId) };
  if (
    typeof params.status === 'string' &&
    params.status !== 'all' &&
    (SUPPORT_TICKET_STATUSES as readonly string[]).includes(params.status.trim())
  ) {
    query.status = params.status.trim();
  }
  if (
    typeof params.category === 'string' &&
    params.category !== 'all' &&
    (SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(params.category.trim())
  ) {
    query.category = params.category.trim();
  }
  if (
    typeof params.priority === 'string' &&
    params.priority !== 'all' &&
    (SUPPORT_TICKET_PRIORITIES as readonly string[]).includes(params.priority.trim())
  ) {
    query.priority = params.priority.trim();
  }
  const cleanSearch = typeof params.search === 'string' ? params.search.trim().slice(0, 100) : '';
  if (cleanSearch) {
    const rx = new RegExp(escapeRegExp(cleanSearch), 'i');
    query.$or = [
      { ticketRef: rx },
      { subject: rx },
      { relatedOrderNumber: rx },
      { relatedBusinessName: rx },
    ];
  }

  const [docs, total] = await Promise.all([
    SupportTicket.find(query)
      .sort({ lastActivityAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SupportTicket.countDocuments(query),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items: docs.map(d => serializeTicketForViewer(d, viewerRole)),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}

export async function getSupportTicketDetailAuthorized(params: {
  ticketId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID format.', 'INVALID_TICKET_ID');
  }

  const ticket: any = await SupportTicket.findById(cleanId).lean();
  if (!ticket) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const viewerRole = await resolveSupportActorViewerRole(ticket, params.actorId, params.actorRole);
  return {
    viewerRole,
    ticket: serializeTicketForViewer(ticket, viewerRole),
  };
}

export async function listSupportTicketMessagesAuthorized(params: {
  ticketId: unknown;
  actorId: string;
  actorRole: string;
  page?: unknown;
  limit?: unknown;
}) {
  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID format.', 'INVALID_TICKET_ID');
  }

  const ticket: any = await SupportTicket.findById(cleanId).lean();
  if (!ticket) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const viewerRole = await resolveSupportActorViewerRole(ticket, params.actorId, params.actorRole);
  const page = Math.max(1, Math.min(200, Number(params.page || 1) || 1));
  const limit = Math.max(1, Math.min(100, Number(params.limit || 25) || 25));
  const skip = (page - 1) * limit;

  // Enforce strict isolation: internal administrator notes are NEVER returned to non-SuperAdmins
  const msgFilter: Record<string, any> = { ticket: String(ticket._id) };
  if (viewerRole !== 'superadmin') {
    msgFilter.isInternal = false;
  }

  const [newestSlice, total] = await Promise.all([
    SupportTicketMessage.find(msgFilter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    SupportTicketMessage.countDocuments(msgFilter),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    viewerRole,
    ticket: serializeTicketForViewer(ticket, viewerRole),
    messages: newestSlice.reverse().map(serializeTicketMessage),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMoreOlder: page < totalPages,
    },
  };
}

export async function replyToSupportTicket(params: {
  ticketId: unknown;
  actorId: string;
  actorRole: string;
  actorName?: string;
  actorEmail?: string;
  content: unknown;
  isInternal?: unknown;
  nextStatus?: unknown;
  attachments?: unknown;
}) {
  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID format.', 'INVALID_TICKET_ID');
  }

  const ticket: any = await SupportTicket.findById(cleanId).lean();
  if (!ticket) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const viewerRole = await resolveSupportActorViewerRole(ticket, params.actorId, params.actorRole);
  const isInternal = Boolean(params.isInternal);
  if (isInternal && viewerRole !== 'superadmin') {
    throw new SupportTicketError(
      403,
      'Forbidden. Only support administrators may record internal notes.',
      'FORBIDDEN_INTERNAL_NOTE'
    );
  }

  if (!isInternal && ticket.status === 'Closed') {
    throw new SupportTicketError(
      409,
      'This ticket is Closed. Reopening through an authorized action is required before adding new replies.',
      'TICKET_CLOSED'
    );
  }

  if (!hitRateBucket(replyRateBuckets, String(params.actorId), REPLY_WINDOW_MS, MAX_REPLIES_PER_WINDOW)) {
    throw new SupportTicketError(
      429,
      'You are sending replies too quickly. Please wait a moment and try again.',
      'RATE_LIMIT_EXCEEDED'
    );
  }

  const content = sanitizeSupportText(params.content, 'Reply message', 2, MAX_MESSAGE_LENGTH);
  const actorUser: any = await User.findById(String(params.actorId))
    .select('name')
    .lean()
    .catch(() => null);
  const senderDisplayName =
    viewerRole === 'superadmin'
      ? String(actorUser?.name || params.actorName || 'Platform Support').trim().slice(0, 120)
      : String(actorUser?.name || params.actorName || ticket.creatorDisplayName || 'User')
          .trim()
          .slice(0, 120);

  const builtAttachments = isInternal
    ? []
    : validateAndBuildAttachments(
        params.attachments,
        { id: String(params.actorId), name: senderDisplayName, role: viewerRole },
        2
      );

  const now = new Date();
  let autoNextStatus: SupportTicketStatus = ticket.status;
  let statusChanged = false;

  if (!isInternal) {
    if (viewerRole === 'superadmin') {
      if (typeof params.nextStatus === 'string' && params.nextStatus.trim()) {
        const requested = params.nextStatus.trim() as SupportTicketStatus;
        if (
          requested !== ticket.status &&
          ALLOWED_TICKET_TRANSITIONS[ticket.status as SupportTicketStatus]?.includes(requested)
        ) {
          autoNextStatus = requested;
          statusChanged = true;
        }
      } else if (ticket.status === 'Open') {
        autoNextStatus = 'In Progress';
        statusChanged = true;
      }
    } else if (ticket.status === 'Waiting for Customer') {
      autoNextStatus = 'In Progress';
      statusChanged = true;
    }
  }

  const ticketCondition: Record<string, any> = {
    _id: String(ticket._id),
    version: ticket.version || 1,
    ...(isInternal ? {} : { status: { $ne: 'Closed' } }),
  };

  const updateFields: Record<string, any> = {
    lastActivityAt: now,
    ...(!isInternal
      ? {
          lastPublicReplyAt: now,
          lastPublicReplyRole: viewerRole,
          ...(statusChanged ? { status: autoNextStatus } : {}),
        }
      : {}),
  };

  if (statusChanged && autoNextStatus === 'Resolved') {
    updateFields.resolvedBy = String(params.actorId);
    updateFields.resolvedByName = senderDisplayName;
    updateFields.resolvedAt = now;
  }

  const ticketUpdate: Record<string, any> = {
    $set: updateFields,
    $inc: {
      version: 1,
      ...(isInternal ? { internalNoteCount: 1 } : { publicMessageCount: 1 }),
    },
  };

  if (statusChanged) {
    ticketUpdate.$push = {
      statusHistory: {
        fromStatus: ticket.status,
        toStatus: autoNextStatus,
        changedBy: String(params.actorId),
        changedByRole: viewerRole,
        changedByName: senderDisplayName,
        reason: viewerRole === 'superadmin' ? 'Support response posted.' : 'Requester replied.',
        timestamp: now,
      },
    };
  }

  const lockedUpdated: any = await SupportTicket.findOneAndUpdate(
    ticketCondition,
    ticketUpdate,
    { returnDocument: 'after' }
  ).lean();

  if (!lockedUpdated) {
    throw new SupportTicketError(
      409,
      'Ticket state changed concurrently (or was closed). Please refresh and try again.',
      'CONCURRENT_TICKET_UPDATE'
    );
  }

  const createdMsg = await SupportTicketMessage.create({
    ticket: String(ticket._id),
    sender: String(params.actorId),
    senderRole: viewerRole,
    senderName: senderDisplayName,
    content,
    isInternal,
    attachments: builtAttachments,
  });

  if (isInternal) {
    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: viewerRole,
      actorEmail: params.actorEmail || '',
      action: 'support_ticket.internal_note_added',
      targetType: 'support_ticket',
      targetId: String(ticket._id),
      reason: 'Internal support administration note recorded.',
      details: { ticketRef: ticket.ticketRef },
    });
  } else if (viewerRole === 'superadmin') {
    await notifyTicketParticipant({
      userId: String(ticket.createdBy),
      recipientRole: ticket.createdByRole,
      title: `Support Reply on Ticket ${ticket.ticketRef}`,
      message: `LocalHub Support replied to your ticket "${ticket.subject}"${
        statusChanged ? ` (Status: ${autoNextStatus})` : ''
      }.`,
      eventType: 'support_ticket_replied',
      ticketId: String(ticket._id),
      ticketRef: ticket.ticketRef,
      eventSubKey: `sa_reply_${String(createdMsg._id)}`,
    });
  } else {
    await notifySuperAdminsTicketAlert({
      title: `New Reply on Ticket ${ticket.ticketRef}`,
      message: `${senderDisplayName} (${viewerRole}) replied to "${ticket.subject}".`,
      eventType: 'support_ticket_replied',
      ticketId: String(ticket._id),
      ticketRef: ticket.ticketRef,
      eventSubKey: `user_reply_${String(createdMsg._id)}`,
      specificAdminId: ticket.assignedAdmin || null,
      excludeActorId: String(params.actorId),
    });
  }

  return {
    ticket: serializeTicketForViewer(lockedUpdated, viewerRole),
    message: serializeTicketMessage(createdMsg),
  };
}

export async function updateSupportTicketPermittedFields(params: {
  ticketId: unknown;
  actorId: string;
  actorRole: string;
  body: Record<string, any>;
}) {
  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID format.', 'INVALID_TICKET_ID');
  }

  for (const forbidden of [
    'status',
    'priority',
    'assignedAdmin',
    'assignedAdminName',
    'ticketRef',
    'createdBy',
    'createdByRole',
    'internalNotes',
    'isInternal',
    'resolutionSummary',
  ]) {
    if (params.body?.[forbidden] !== undefined) {
      throw new SupportTicketError(
        403,
        `Forbidden field "${forbidden}" cannot be modified by ticket creator.`,
        'FORBIDDEN_ADMIN_FIELD'
      );
    }
  }

  const ticket: any = await SupportTicket.findById(cleanId).lean();
  if (!ticket) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const viewerRole = await resolveSupportActorViewerRole(ticket, params.actorId, params.actorRole);
  if (viewerRole === 'superadmin') {
    throw new SupportTicketError(
      400,
      'Use dedicated SuperAdmin endpoints for ticket administration.',
      'USE_SUPERADMIN_ENDPOINT'
    );
  }

  if (ticket.status !== 'Open') {
    throw new SupportTicketError(
      409,
      `Ticket details can only be edited while status is Open (current status: ${ticket.status}). Post a reply instead.`,
      'TICKET_EDIT_LOCKED'
    );
  }

  const updates: Record<string, any> = { lastActivityAt: new Date() };
  if (params.body?.subject !== undefined) {
    updates.subject = sanitizeSupportText(params.body.subject, 'Subject', 5, MAX_SUBJECT_LENGTH);
  }
  if (params.body?.description !== undefined) {
    updates.description = sanitizeSupportText(
      params.body.description,
      'Description',
      15,
      MAX_DESCRIPTION_LENGTH
    );
  }

  const updated = await SupportTicket.findOneAndUpdate(
    { _id: cleanId, status: 'Open', version: ticket.version || 1 },
    { $set: updates, $inc: { version: 1 } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new SupportTicketError(
      409,
      'Ticket status changed concurrently. Please refresh.',
      'CONCURRENT_TICKET_UPDATE'
    );
  }

  return serializeTicketForViewer(updated, viewerRole);
}

export async function closeSupportTicketByCreator(params: {
  ticketId: unknown;
  actorId: string;
  actorRole: string;
  actorName?: string;
  reason?: unknown;
}) {
  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID format.', 'INVALID_TICKET_ID');
  }

  const ticket: any = await SupportTicket.findById(cleanId).lean();
  if (!ticket) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const viewerRole = await resolveSupportActorViewerRole(ticket, params.actorId, params.actorRole);
  if (viewerRole === 'superadmin') {
    return updateSuperAdminSupportTicketStatus({
      ticketId: cleanId,
      actorId: params.actorId,
      actorRole: params.actorRole,
      targetStatus: 'Closed',
      reason: params.reason || 'Closed by SuperAdmin.',
    });
  }

  if (ticket.status !== 'Resolved') {
    throw new SupportTicketError(
      409,
      `Only Resolved support tickets can be closed by the requester (current status: ${ticket.status}).`,
      'TICKET_MUST_BE_RESOLVED_FIRST'
    );
  }

  const cleanReason =
    typeof params.reason === 'string' && params.reason.trim()
      ? params.reason.trim().slice(0, 400)
      : 'Confirmed resolved and closed by requester.';
  const now = new Date();
  const actorName = params.actorName || ticket.creatorDisplayName || 'Requester';

  const updated: any = await SupportTicket.findOneAndUpdate(
    { _id: cleanId, status: 'Resolved', version: ticket.version || 1 },
    {
      $set: {
        status: 'Closed',
        closedBy: String(params.actorId),
        closedByName: actorName,
        closedAt: now,
        closedReason: cleanReason,
        lastActivityAt: now,
      },
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          fromStatus: 'Resolved',
          toStatus: 'Closed',
          changedBy: String(params.actorId),
          changedByRole: viewerRole,
          changedByName: actorName,
          reason: cleanReason,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new SupportTicketError(
      409,
      'Ticket status changed concurrently. Please refresh.',
      'CONCURRENT_TICKET_UPDATE'
    );
  }

  await notifySuperAdminsTicketAlert({
    title: `Ticket Closed: ${ticket.ticketRef}`,
    message: `${actorName} (${viewerRole}) confirmed resolution and closed ticket ${ticket.ticketRef}.`,
    eventType: 'support_ticket_closed',
    ticketId: cleanId,
    ticketRef: ticket.ticketRef,
    eventSubKey: `closed_v${updated.version}`,
    specificAdminId: ticket.assignedAdmin || null,
  });

  return serializeTicketForViewer(updated, viewerRole);
}

export async function getSupportTicketAttachmentAuthorized(params: {
  ticketId: unknown;
  attachmentId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const cleanTicketId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  const cleanAttachmentId =
    typeof params.attachmentId === 'string' ? params.attachmentId.trim() : '';
  if (!cleanTicketId || !VALID_ID_RE.test(cleanTicketId) || !cleanAttachmentId) {
    throw new SupportTicketError(400, 'Invalid attachment request.', 'INVALID_ATTACHMENT_REQUEST');
  }

  const ticket: any = await SupportTicket.findById(cleanTicketId).lean();
  if (!ticket) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const viewerRole = await resolveSupportActorViewerRole(ticket, params.actorId, params.actorRole);

  let found: ISupportAttachment | undefined = Array.isArray(ticket.attachments)
    ? ticket.attachments.find((a: any) => a?.attachmentId === cleanAttachmentId)
    : undefined;

  if (!found) {
    const msgFilter: Record<string, any> = {
      ticket: cleanTicketId,
      'attachments.attachmentId': cleanAttachmentId,
    };
    if (viewerRole !== 'superadmin') {
      msgFilter.isInternal = false;
    }
    const msg: any = await SupportTicketMessage.findOne(msgFilter).lean();
    found = Array.isArray(msg?.attachments)
      ? msg.attachments.find((a: any) => a?.attachmentId === cleanAttachmentId)
      : undefined;
  }

  if (!found || !found.storageData) {
    throw new SupportTicketError(404, 'Ticket attachment not found.', 'ATTACHMENT_NOT_FOUND');
  }

  const buffer = await resolvePrivateAttachmentBuffer(found.storageData);
  if (!buffer) {
    throw new SupportTicketError(500, 'Corrupted attachment storage encoding.', 'ATTACHMENT_CORRUPTED');
  }
  return {
    fileName: found.fileName,
    mimeType: found.mimeType,
    sizeBytes: found.sizeBytes,
    buffer,
  };
}

// ===========================================================================
// SUPERADMIN SUPPORT TICKET MANAGEMENT OPERATIONS
// ===========================================================================

export async function listSuperAdminSupportTickets(filters: {
  viewerId?: string;
  actorRole: string;
  q?: unknown;
  status?: unknown;
  category?: unknown;
  priority?: unknown;
  assignedAdmin?: unknown;
  createdByRole?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (!isSuperAdminRole(filters.actorRole)) {
    throw new SupportTicketError(
      403,
      'Forbidden. SuperAdmin privileges are required to list all support tickets.',
      'FORBIDDEN_SUPERADMIN_ONLY'
    );
  }

  const page = Math.max(1, Math.min(200, Number(filters.page || 1) || 1));
  const limit = Math.max(1, Math.min(50, Number(filters.limit || 15) || 15));
  const skip = (page - 1) * limit;

  const query: Record<string, any> = {};

  if (
    typeof filters.status === 'string' &&
    filters.status !== 'all' &&
    (SUPPORT_TICKET_STATUSES as readonly string[]).includes(filters.status.trim())
  ) {
    query.status = filters.status.trim();
  }

  if (
    typeof filters.category === 'string' &&
    filters.category !== 'all' &&
    (SUPPORT_TICKET_CATEGORIES as readonly string[]).includes(filters.category.trim())
  ) {
    query.category = filters.category.trim();
  }

  if (
    typeof filters.priority === 'string' &&
    filters.priority !== 'all' &&
    (SUPPORT_TICKET_PRIORITIES as readonly string[]).includes(filters.priority.trim())
  ) {
    query.priority = filters.priority.trim();
  }

  if (
    typeof filters.createdByRole === 'string' &&
    ['customer', 'merchant'].includes(filters.createdByRole.trim())
  ) {
    query.createdByRole = filters.createdByRole.trim();
  }

  if (typeof filters.assignedAdmin === 'string' && filters.assignedAdmin !== 'all') {
    const cleanAssigned = filters.assignedAdmin.trim();
    if (cleanAssigned === 'unassigned') {
      query.assignedAdmin = null;
    } else if (cleanAssigned === 'mine' && filters.viewerId) {
      query.assignedAdmin = String(filters.viewerId);
    } else if (cleanAssigned) {
      query.assignedAdmin = cleanAssigned;
    }
  }

  const createdRange = buildDateRangeFilter(filters);
  if (createdRange) {
    query.createdAt = createdRange;
  }

  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
  if (q) {
    const rx = new RegExp(escapeRegExp(q), 'i');
    const matchedUsers = await User.find({
      $or: [{ name: rx }, { email: rx }],
    })
      .select('_id')
      .limit(25)
      .lean();
    const userIds = matchedUsers.map(u => String(u._id));
    query.$or = [
      { ticketRef: rx },
      { subject: rx },
      { creatorDisplayName: rx },
      { relatedOrderNumber: rx },
      { relatedBusinessName: rx },
      ...(userIds.length > 0 ? [{ createdBy: { $in: userIds } }] : []),
    ];
  }

  const sortParam = typeof filters.sort === 'string' ? filters.sort.trim() : 'newest';
  const sortObj: Record<string, 1 | -1> =
    sortParam === 'oldest'
      ? { createdAt: 1 }
      : sortParam === 'last_activity'
        ? { lastActivityAt: -1, createdAt: -1 }
        : { createdAt: -1 };

  const [docs, total, summaryAgg, admins] = await Promise.all([
    SupportTicket.find(query).sort(sortObj).skip(skip).limit(limit).lean(),
    SupportTicket.countDocuments(query),
    SupportTicket.aggregate([
      {
        $group: {
          _id: null,
          totalTickets: { $sum: 1 },
          openTickets: { $sum: { $cond: [{ $eq: ['$status', 'Open'] }, 1, 0] } },
          inProgressTickets: { $sum: { $cond: [{ $eq: ['$status', 'In Progress'] }, 1, 0] } },
          waitingCustomerTickets: {
            $sum: { $cond: [{ $eq: ['$status', 'Waiting for Customer'] }, 1, 0] },
          },
          resolvedTickets: { $sum: { $cond: [{ $eq: ['$status', 'Resolved'] }, 1, 0] } },
          closedTickets: { $sum: { $cond: [{ $eq: ['$status', 'Closed'] }, 1, 0] } },
        },
      },
    ]),
    User.find({
      role: { $in: ['superadmin', 'admin'] },
      status: { $ne: 'suspended' },
    })
      .select('_id name role')
      .limit(50)
      .lean(),
  ]);

  const rawSummary = summaryAgg[0] || {
    totalTickets: 0,
    openTickets: 0,
    inProgressTickets: 0,
    waitingCustomerTickets: 0,
    resolvedTickets: 0,
    closedTickets: 0,
  };
  const { _id: _ignore, ...summary } = rawSummary;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    summary,
    items: docs.map(d => serializeTicketForViewer(d, 'superadmin')),
    filterOptions: {
      admins: admins.map(a => ({
        _id: String(a._id),
        name: String(a.name || a.role),
        role: a.role,
      })),
    },
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
  };
}

export async function assignSupportTicketAdmin(params: {
  ticketId: unknown;
  assignedAdminId: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new SupportTicketError(403, 'Forbidden. SuperAdmin access required.', 'FORBIDDEN_SUPERADMIN_ONLY');
  }

  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID.', 'INVALID_TICKET_ID');
  }

  const targetAdminId =
    typeof params.assignedAdminId === 'string' && params.assignedAdminId.trim()
      ? params.assignedAdminId.trim()
      : null;

  let assigneeName = '';
  if (targetAdminId) {
    if (!VALID_ID_RE.test(targetAdminId)) {
      throw new SupportTicketError(400, 'Invalid administrator ID.', 'INVALID_ADMIN_ID');
    }
    const adminUser: any = await User.findById(targetAdminId).select('_id name role status').lean();
    if (!adminUser || !isAdminRole(adminUser.role) || adminUser.status === 'suspended') {
      throw new SupportTicketError(
        400,
        'Target assignee must be an active authorized support administrator.',
        'INVALID_ASSIGNEE'
      );
    }
    assigneeName = String(adminUser.name || 'Support Admin');
  }

  const existing: any = await SupportTicket.findById(cleanId).lean();
  if (!existing) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const now = new Date();
  const updated: any = await SupportTicket.findOneAndUpdate(
    { _id: cleanId },
    {
      $set: {
        assignedAdmin: targetAdminId,
        assignedAdminName: assigneeName,
        assignedAt: targetAdminId ? now : null,
        lastActivityAt: now,
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  ).lean();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: 'superadmin',
    actorEmail: params.actorEmail || '',
    action: 'support_ticket.assigned',
    targetType: 'support_ticket',
    targetId: cleanId,
    reason: targetAdminId ? `Assigned to ${assigneeName}` : 'Unassigned support administrator',
    previousValue: { assignedAdmin: existing.assignedAdmin || null },
    newValue: { assignedAdmin: targetAdminId },
    details: { ticketRef: existing.ticketRef },
  });

  if (targetAdminId && targetAdminId !== String(params.actorId)) {
    await notifySuperAdminsTicketAlert({
      title: `Ticket Assigned: ${existing.ticketRef}`,
      message: `You have been assigned to handle ticket "${existing.subject}".`,
      eventType: 'support_ticket_assigned',
      ticketId: cleanId,
      ticketRef: existing.ticketRef,
      eventSubKey: `assign_${targetAdminId}_v${updated.version}`,
      specificAdminId: targetAdminId,
    });
  }

  return serializeTicketForViewer(updated, 'superadmin');
}

export async function updateSupportTicketPriority(params: {
  ticketId: unknown;
  priority: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new SupportTicketError(403, 'Forbidden. SuperAdmin access required.', 'FORBIDDEN_SUPERADMIN_ONLY');
  }

  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID.', 'INVALID_TICKET_ID');
  }

  const nextPriority = typeof params.priority === 'string' ? params.priority.trim().toLowerCase() : '';
  if (!(SUPPORT_TICKET_PRIORITIES as readonly string[]).includes(nextPriority)) {
    throw new SupportTicketError(
      400,
      'Priority must be low, medium, high, or urgent.',
      'INVALID_PRIORITY'
    );
  }

  const existing: any = await SupportTicket.findById(cleanId).lean();
  if (!existing) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }
  if (existing.priority === nextPriority) {
    return serializeTicketForViewer(existing, 'superadmin');
  }

  const updated: any = await SupportTicket.findOneAndUpdate(
    { _id: cleanId },
    { $set: { priority: nextPriority, lastActivityAt: new Date() }, $inc: { version: 1 } },
    { returnDocument: 'after' }
  ).lean();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: 'superadmin',
    actorEmail: params.actorEmail || '',
    action: 'support_ticket.priority_updated',
    targetType: 'support_ticket',
    targetId: cleanId,
    previousValue: { priority: existing.priority },
    newValue: { priority: nextPriority },
    details: { ticketRef: existing.ticketRef },
  });

  if (nextPriority === 'high' || nextPriority === 'urgent') {
    await notifyTicketParticipant({
      userId: String(existing.createdBy),
      recipientRole: existing.createdByRole,
      title: `Ticket ${existing.ticketRef} Priority Escalated`,
      message: `Your support ticket "${existing.subject}" priority has been updated to ${nextPriority.toUpperCase()}.`,
      eventType: 'support_ticket_priority_updated',
      ticketId: cleanId,
      ticketRef: existing.ticketRef,
      eventSubKey: `pri_${nextPriority}_v${updated.version}`,
    });
  }

  return serializeTicketForViewer(updated, 'superadmin');
}

export async function updateSuperAdminSupportTicketStatus(params: {
  ticketId: unknown;
  targetStatus: unknown;
  reason?: unknown;
  resolutionSummary?: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new SupportTicketError(403, 'Forbidden. SuperAdmin access required.', 'FORBIDDEN_SUPERADMIN_ONLY');
  }

  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID.', 'INVALID_TICKET_ID');
  }

  const nextStatus = typeof params.targetStatus === 'string' ? params.targetStatus.trim() : '';
  if (!(SUPPORT_TICKET_STATUSES as readonly string[]).includes(nextStatus)) {
    throw new SupportTicketError(400, 'Invalid support ticket status.', 'INVALID_STATUS');
  }

  const existing: any = await SupportTicket.findById(cleanId).lean();
  if (!existing) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }

  const typedNext = nextStatus as SupportTicketStatus;
  if (existing.status === typedNext) {
    throw new SupportTicketError(400, `Ticket is already in "${typedNext}" status.`, 'SAME_STATUS');
  }
  const allowed = ALLOWED_TICKET_TRANSITIONS[existing.status as SupportTicketStatus] || [];
  if (!allowed.includes(typedNext)) {
    throw new SupportTicketError(
      400,
      `Invalid status transition from "${existing.status}" to "${typedNext}".`,
      'INVALID_STATUS_TRANSITION'
    );
  }

  const adminUser: any = await User.findById(String(params.actorId)).select('name').lean().catch(() => null);
  const adminName = String(adminUser?.name || 'SuperAdmin');
  const cleanReason =
    typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';
  const cleanSummary =
    typeof params.resolutionSummary === 'string' ? params.resolutionSummary.trim().slice(0, 1000) : '';
  const now = new Date();

  const setPatch: Record<string, any> = {
    status: typedNext,
    lastActivityAt: now,
  };
  if (typedNext === 'Resolved') {
    setPatch.resolvedBy = String(params.actorId);
    setPatch.resolvedByName = adminName;
    setPatch.resolvedAt = now;
    if (cleanSummary || cleanReason) {
      setPatch.resolutionSummary = cleanSummary || cleanReason;
    }
  } else if (typedNext === 'Closed') {
    setPatch.closedBy = String(params.actorId);
    setPatch.closedByName = adminName;
    setPatch.closedAt = now;
    setPatch.closedReason = cleanReason || cleanSummary || 'Closed by administrator.';
  } else if (existing.status === 'Closed') {
    setPatch.lastReopenedAt = now;
  }

  const updateDoc: Record<string, any> = {
    $set: setPatch,
    $inc: {
      version: 1,
      ...(existing.status === 'Closed' ? { reopenCount: 1 } : {}),
    },
    $push: {
      statusHistory: {
        fromStatus: existing.status,
        toStatus: typedNext,
        changedBy: String(params.actorId),
        changedByRole: 'superadmin',
        changedByName: adminName,
        reason: cleanReason || cleanSummary || `Status changed to ${typedNext}.`,
        timestamp: now,
      },
    },
  };

  const updated: any = await SupportTicket.findOneAndUpdate(
    { _id: cleanId, version: existing.version || 1 },
    updateDoc,
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new SupportTicketError(
      409,
      'Ticket was concurrently modified. Please refresh and retry.',
      'CONCURRENT_TICKET_UPDATE'
    );
  }

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: 'superadmin',
    actorEmail: params.actorEmail || '',
    action: 'support_ticket.status_updated',
    targetType: 'support_ticket',
    targetId: cleanId,
    reason: cleanReason || `Status changed to ${typedNext}`,
    previousValue: { status: existing.status },
    newValue: { status: typedNext },
    details: { ticketRef: existing.ticketRef },
  });

  await notifyTicketParticipant({
    userId: String(existing.createdBy),
    recipientRole: existing.createdByRole,
    title:
      typedNext === 'Resolved'
        ? `Ticket Resolved: ${existing.ticketRef}`
        : typedNext === 'Closed'
          ? `Ticket Closed: ${existing.ticketRef}`
          : `Ticket ${existing.ticketRef} Status Updated: ${typedNext}`,
    message: `Your support ticket "${existing.subject}" is now "${typedNext}"${
      cleanSummary || cleanReason ? ` (${cleanSummary || cleanReason})` : '.'
    }`,
    eventType:
      typedNext === 'Resolved'
        ? 'support_ticket_resolved'
        : typedNext === 'Closed'
          ? 'support_ticket_closed'
          : 'support_ticket_status_updated',
    ticketId: cleanId,
    ticketRef: existing.ticketRef,
    eventSubKey: `status_${typedNext}_v${updated.version}`,
  });

  return serializeTicketForViewer(updated, 'superadmin');
}

export async function reopenSupportTicketByAdmin(params: {
  ticketId: unknown;
  reason?: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new SupportTicketError(
      403,
      'Forbidden. Only an authorized SuperAdmin can reopen a closed support ticket.',
      'FORBIDDEN_REOPEN'
    );
  }

  const cleanId = typeof params.ticketId === 'string' ? params.ticketId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new SupportTicketError(400, 'Invalid support ticket ID.', 'INVALID_TICKET_ID');
  }

  const existing: any = await SupportTicket.findById(cleanId).lean();
  if (!existing) {
    throw new SupportTicketError(404, 'Support ticket not found.', 'TICKET_NOT_FOUND');
  }
  if (!['Closed', 'Resolved'].includes(existing.status)) {
    throw new SupportTicketError(
      409,
      `Ticket is already active (${existing.status}) and does not need reopening.`,
      'TICKET_ALREADY_ACTIVE'
    );
  }

  const reason =
    typeof params.reason === 'string' && params.reason.trim().length >= 5
      ? params.reason.trim().slice(0, 500)
      : 'Ticket reopened for further investigation by support administration.';

  return updateSuperAdminSupportTicketStatus({
    ticketId: cleanId,
    targetStatus: existing.status === 'Closed' ? 'Open' : 'In Progress',
    reason,
    actorId: params.actorId,
    actorRole: params.actorRole,
    actorEmail: params.actorEmail,
  });
}
