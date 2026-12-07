import crypto from 'node:crypto';
import {
  AuditLog,
  Business,
  Dispute,
  Notification,
  Order,
  User,
} from '../db/db.js';
import {
  ACTIVE_DISPUTE_STATUSES,
  DISPUTE_CATEGORIES,
  DISPUTE_PRIORITIES,
  DISPUTE_RESOLUTION_OUTCOMES,
  DISPUTE_STATUSES,
  DisputeCategory,
  DisputePriority,
  DisputeResolutionOutcome,
  DisputeStatus,
  IDisputeAttachment,
} from '../models/Dispute.js';
import { isSuperAdminRole } from '../middleware/rbac.js';
import { validateVerificationDocumentPayload } from '../routes/upload.routes.js';
import {
  CancellationRefundError,
  submitDisputeRefundRequest,
} from './cancellationRefund.service.js';
import { computeRefundBalanceSummary, getNormalizedRefundListForOrder } from './payment.service.js';

export class DisputeError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'DISPUTE_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'DisputeError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export type DisputeViewerRole = 'superadmin' | 'customer' | 'merchant';

const ALLOWED_TRANSITIONS: Record<DisputeStatus, DisputeStatus[]> = {
  open: ['under_review', 'awaiting_customer', 'awaiting_merchant', 'resolved', 'rejected', 'closed'],
  under_review: ['awaiting_customer', 'awaiting_merchant', 'resolved', 'rejected', 'closed'],
  awaiting_customer: ['under_review', 'awaiting_merchant', 'resolved', 'rejected', 'closed'],
  awaiting_merchant: ['under_review', 'awaiting_customer', 'resolved', 'rejected', 'closed'],
  resolved: ['closed', 'under_review'],
  rejected: ['closed', 'under_review'],
  closed: ['under_review'],
};

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

function generateDisputeNumber(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `DSP-${y}${m}${d}-${suffix}`;
}

function buildDateRangeFilter(filters: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}): { $gte?: Date; $lte?: Date } | null {
  const range = typeof filters.range === 'string' ? filters.range.trim().toLowerCase() : 'all';
  const now = new Date();
  if (range === '7d') return { $gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) };
  if (range === '30d') return { $gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000) };
  if (range === '90d') return { $gte: new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000) };

  const out: { $gte?: Date; $lte?: Date } = {};
  if (typeof filters.startDate === 'string' && filters.startDate.trim()) {
    const start = new Date(filters.startDate.trim());
    if (!Number.isNaN(start.getTime())) out.$gte = start;
  }
  if (typeof filters.endDate === 'string' && filters.endDate.trim()) {
    const end = new Date(filters.endDate.trim());
    if (!Number.isNaN(end.getTime())) {
      end.setHours(23, 59, 59, 999);
      out.$lte = end;
    }
  }
  return out.$gte || out.$lte ? out : null;
}

function sanitizeAttachments(attachments: any[] | undefined | null) {
  if (!Array.isArray(attachments)) return [];
  return attachments.map((att) => {
    const plain = typeof att?.toObject === 'function' ? att.toObject() : { ...att };
    const { storageData: _strip, ...safe } = plain;
    return safe;
  });
}

export function serializeDisputeForViewer(disputeDoc: any, viewerRole: DisputeViewerRole) {
  const plain =
    typeof disputeDoc?.toObject === 'function' ? disputeDoc.toObject() : { ...disputeDoc };

  plain.attachments = sanitizeAttachments(plain.attachments);

  if (viewerRole !== 'superadmin') {
    delete plain.internalNotes;
    plain.findings = Array.isArray(plain.findings)
      ? plain.findings.filter((f: any) => f?.visibility === 'participants')
      : [];
  } else {
    plain.internalNotes = Array.isArray(plain.internalNotes) ? plain.internalNotes : [];
    plain.findings = Array.isArray(plain.findings) ? plain.findings : [];
  }

  plain.messages = Array.isArray(plain.messages) ? plain.messages : [];
  plain.statusHistory = Array.isArray(plain.statusHistory) ? plain.statusHistory : [];
  return plain;
}

async function resolveViewerRoleForDispute(
  dispute: any,
  actorId: string,
  actorRole: string
): Promise<DisputeViewerRole> {
  if (isSuperAdminRole(actorRole)) {
    return 'superadmin';
  }
  if (String(dispute.customer) === String(actorId)) {
    return 'customer';
  }
  if (String(dispute.merchantOwner) === String(actorId)) {
    return 'merchant';
  }
  const business = await Business.findById(dispute.business).select('owner').lean();
  if (business && String(business.owner) === String(actorId)) {
    return 'merchant';
  }

  throw new DisputeError(
    403,
    'Forbidden. You are not authorized to access or modify this dispute.',
    'FORBIDDEN_DISPUTE_ACCESS'
  );
}

function validateAndBuildAttachments(
  rawAttachments: unknown,
  uploader: { id: string; name: string; role: 'customer' | 'merchant' | 'superadmin' | 'admin' }
): IDisputeAttachment[] {
  if (rawAttachments === undefined || rawAttachments === null) return [];
  if (!Array.isArray(rawAttachments)) {
    throw new DisputeError(400, 'Attachments must be an array.', 'INVALID_ATTACHMENTS');
  }
  if (rawAttachments.length > 3) {
    throw new DisputeError(400, 'You can upload at most 3 files per submission.', 'TOO_MANY_ATTACHMENTS');
  }

  const now = new Date();
  return rawAttachments.map((rawItem, idx) => {
    const validated = validateVerificationDocumentPayload(rawItem);
    if (!validated.valid) {
      throw new DisputeError(
        400,
        `Attachment #${idx + 1}: ${validated.message || 'Invalid file.'}`,
        'INVALID_ATTACHMENT_PAYLOAD'
      );
    }
    const { doc } = validated;
    return {
      attachmentId: `datt_${crypto.randomBytes(8).toString('hex')}`,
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

async function notifySuperAdmins(params: {
  title: string;
  message: string;
  link: string;
  excludeUserId?: string;
}) {
  try {
    const superAdmins = await User.find({ role: 'superadmin', status: 'active' })
      .select('_id')
      .lean();
    const recipients = superAdmins
      .map((u: any) => String(u._id))
      .filter((id: string) => id && id !== params.excludeUserId);
    if (recipients.length === 0) return;

    await Notification.insertMany(
      recipients.map((userId) => ({
        user: userId,
        title: params.title,
        message: params.message,
        type: 'dispute',
        link: params.link,
        isRead: false,
      }))
    );
  } catch (err) {
    console.warn('Non-blocking superadmin dispute notification error:', err);
  }
}

async function notifyUserSafe(params: {
  userId: string | null | undefined;
  title: string;
  message: string;
  link: string;
}) {
  if (!params.userId) return;
  try {
    await Notification.create({
      user: String(params.userId),
      title: params.title,
      message: params.message,
      type: 'dispute',
      link: params.link,
      isRead: false,
    });
  } catch (err) {
    console.warn('Non-blocking user dispute notification error:', err);
  }
}

export async function createCustomerDispute(params: {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  orderId: unknown;
  category: unknown;
  subject: unknown;
  description: unknown;
  priority?: unknown;
  attachments?: unknown;
}) {
  const cleanOrderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!cleanOrderId || !VALID_ID_RE.test(cleanOrderId)) {
    throw new DisputeError(400, 'Invalid order ID.', 'INVALID_ORDER_ID');
  }

  const category = typeof params.category === 'string' ? params.category.trim() : '';
  if (!(DISPUTE_CATEGORIES as readonly string[]).includes(category)) {
    throw new DisputeError(400, 'Invalid dispute category.', 'INVALID_DISPUTE_CATEGORY');
  }

  const subject = typeof params.subject === 'string' ? params.subject.trim().slice(0, 180) : '';
  if (subject.length < 4) {
    throw new DisputeError(400, 'Dispute subject must be at least 4 characters.', 'INVALID_SUBJECT');
  }

  const description =
    typeof params.description === 'string' ? params.description.trim().slice(0, 2000) : '';
  if (description.length < 10) {
    throw new DisputeError(
      400,
      'Please provide at least 10 characters explaining the issue.',
      'INVALID_DESCRIPTION'
    );
  }

  const requestedPriority =
    typeof params.priority === 'string' &&
    (DISPUTE_PRIORITIES as readonly string[]).includes(params.priority.trim())
      ? (params.priority.trim() as DisputePriority)
      : 'medium';

  const order = await Order.findById(cleanOrderId).lean();
  if (!order) {
    throw new DisputeError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  if (String(order.customer) !== String(params.actorId)) {
    throw new DisputeError(
      403,
      'Forbidden. You can only file disputes for your own orders.',
      'FORBIDDEN_ORDER_DISPUTE'
    );
  }

  const existingActive = await Dispute.findOne({
    orderId: String(order._id),
    category: category as DisputeCategory,
    status: { $in: ACTIVE_DISPUTE_STATUSES },
  }).lean();

  if (existingActive) {
    throw new DisputeError(
      409,
      `An active dispute (${existingActive.disputeNumber}) already exists for this order and category.`,
      'DUPLICATE_ACTIVE_DISPUTE',
      { existingDisputeId: String(existingActive._id), disputeNumber: existingActive.disputeNumber }
    );
  }

  const [customerUser, business] = await Promise.all([
    User.findById(params.actorId).select('_id name email').lean(),
    Business.findById(order.business).select('_id name owner').lean(),
  ]);

  if (!business) {
    throw new DisputeError(404, 'Associated business not found for this order.', 'BUSINESS_NOT_FOUND');
  }

  const merchantUser = await User.findById(business.owner).select('_id name').lean();
  const customerName = customerUser?.name || order.customerName || 'Customer';
  const merchantName = merchantUser?.name || 'Merchant';

  const attachments = validateAndBuildAttachments(params.attachments, {
    id: String(params.actorId),
    name: customerName,
    role: 'customer',
  });

  const now = new Date();
  const disputeNumber = generateDisputeNumber();

  let createdDispute: any;
  try {
    createdDispute = await Dispute.create({
      disputeNumber,
      orderId: String(order._id),
      orderNumber: String(order.orderNumber || order._id),
      paymentReference:
        order.paymentGateway?.providerPaymentId || order.paymentReference || null,
      paymentMethod: order.paymentMethod || null,
      paymentStatusAtFiling: order.paymentStatus || null,
      orderTotalAtFiling: Number(order.totalAmount || 0),
      business: String(business._id),
      businessName: business.name || order.businessName || 'Merchant Store',
      merchantOwner: String(business.owner),
      merchantName,
      customer: String(order.customer),
      customerName,
      customerEmail: customerUser?.email || params.actorEmail || '',
      openedBy: String(params.actorId),
      openedByRole: 'customer',
      category: category as DisputeCategory,
      subject,
      description,
      status: 'open',
      priority: requestedPriority,
      attachments,
      messages: [
        {
          messageId: `dmsg_${crypto.randomBytes(6).toString('hex')}`,
          senderId: String(params.actorId),
          senderName: customerName,
          senderRole: 'customer',
          body: description,
          attachmentIds: attachments.map((a) => a.attachmentId),
          createdAt: now,
        },
      ],
      statusHistory: [
        {
          fromStatus: null,
          toStatus: 'open',
          changedBy: String(params.actorId),
          changedByName: customerName,
          changedByRole: 'customer',
          reason: `Dispute filed (${category.replace(/_/g, ' ')})`,
          timestamp: now,
        },
      ],
      lastActivityAt: now,
      version: 1,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new DisputeError(
        409,
        'An active dispute already exists for this order and category.',
        'DUPLICATE_ACTIVE_DISPUTE'
      );
    }
    throw err;
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'customer'),
    actorEmail: String(params.actorEmail || customerUser?.email || ''),
    action: 'dispute.created',
    targetType: 'dispute',
    targetId: String(createdDispute._id),
    details: {
      disputeNumber: createdDispute.disputeNumber,
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      businessId: String(business._id),
      category,
      priority: requestedPriority,
    },
  });

  await Promise.all([
    notifySuperAdmins({
      title: `New Dispute Filed: ${createdDispute.disputeNumber}`,
      message: `${customerName} filed a ${category.replace(/_/g, ' ')} dispute on Order #${order.orderNumber} (${business.name}).`,
      link: `/admin/disputes?disputeId=${createdDispute._id}`,
    }),
    notifyUserSafe({
      userId: String(business.owner),
      title: `Order Dispute Opened: #${order.orderNumber}`,
      message: `${customerName} opened dispute ${createdDispute.disputeNumber} (${subject}). Please review the order details and respond if requested.`,
      link: '/business/orders',
    }),
  ]);

  return serializeDisputeForViewer(createdDispute, 'customer');
}

export async function listDisputesForParticipant(params: {
  actorId: string;
  role: 'customer' | 'merchant';
  orderId?: unknown;
  status?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(params.page, 1, 1000);
  const limit = parsePositiveInt(params.limit, 20, 50);
  const skip = (page - 1) * limit;

  const query: Record<string, any> = {};
  if (params.role === 'customer') {
    query.customer = String(params.actorId);
  } else {
    const ownedBusinesses = await Business.find({ owner: String(params.actorId) })
      .select('_id')
      .lean();
    const businessIds = ownedBusinesses.map((b: any) => String(b._id));
    query.$or = [
      { merchantOwner: String(params.actorId) },
      ...(businessIds.length > 0 ? [{ business: { $in: businessIds } }] : []),
    ];
  }

  if (typeof params.orderId === 'string' && params.orderId.trim()) {
    query.orderId = params.orderId.trim();
  }
  if (
    typeof params.status === 'string' &&
    params.status !== 'all' &&
    (DISPUTE_STATUSES as readonly string[]).includes(params.status.trim())
  ) {
    query.status = params.status.trim();
  }

  const [docs, total] = await Promise.all([
    Dispute.find(query).sort({ lastActivityAt: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    Dispute.countDocuments(query),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items: docs.map((d: any) => serializeDisputeForViewer(d, params.role)),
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

export async function listSuperAdminDisputes(filters: {
  q?: unknown;
  status?: unknown;
  category?: unknown;
  priority?: unknown;
  assignedAdmin?: unknown;
  businessId?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
  viewerId?: string;
}) {
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 15, 50);
  const skip = (page - 1) * limit;

  const query: Record<string, any> = {};

  if (typeof filters.status === 'string' && filters.status !== 'all') {
    const s = filters.status.trim();
    if (s === 'active') {
      query.status = { $in: ACTIVE_DISPUTE_STATUSES };
    } else if (s === 'awaiting_participant') {
      query.status = { $in: ['awaiting_customer', 'awaiting_merchant'] };
    } else if ((DISPUTE_STATUSES as readonly string[]).includes(s)) {
      query.status = s;
    }
  }

  if (
    typeof filters.category === 'string' &&
    filters.category !== 'all' &&
    (DISPUTE_CATEGORIES as readonly string[]).includes(filters.category.trim())
  ) {
    query.category = filters.category.trim();
  }

  if (
    typeof filters.priority === 'string' &&
    filters.priority !== 'all' &&
    (DISPUTE_PRIORITIES as readonly string[]).includes(filters.priority.trim())
  ) {
    query.priority = filters.priority.trim();
  }

  if (typeof filters.assignedAdmin === 'string' && filters.assignedAdmin !== 'all') {
    const a = filters.assignedAdmin.trim();
    if (a === 'unassigned') {
      query.assignedAdmin = null;
    } else if (a === 'mine' && filters.viewerId) {
      query.assignedAdmin = String(filters.viewerId);
    } else if (a) {
      query.assignedAdmin = a;
    }
  }

  if (typeof filters.businessId === 'string' && filters.businessId !== 'all' && filters.businessId.trim()) {
    query.business = filters.businessId.trim();
  }

  const createdRange = buildDateRangeFilter(filters);
  if (createdRange) {
    query.createdAt = createdRange;
  }

  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 120) : '';
  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    query.$or = [
      { _id: rx },
      { disputeNumber: rx },
      { orderNumber: rx },
      { orderId: rx },
      { customerName: rx },
      { customerEmail: rx },
      { merchantName: rx },
      { businessName: rx },
      { subject: rx },
    ];
  }

  const sortParam = typeof filters.sort === 'string' ? filters.sort.trim() : 'newest';
  const sortObj = ((): Record<string, 1 | -1> => {
    switch (sortParam) {
      case 'oldest':
        return { createdAt: 1 };
      case 'last_activity':
        return { lastActivityAt: -1, createdAt: -1 };
      case 'priority':
        return { lastActivityAt: -1 };
      case 'newest':
      default:
        return { createdAt: -1 };
    }
  })();

  const [docs, total, summaryAgg, admins, businesses] = await Promise.all([
    Dispute.find(query).sort(sortObj).skip(skip).limit(limit).lean(),
    Dispute.countDocuments(query),
    Dispute.aggregate([
      {
        $group: {
          _id: null,
          totalDisputes: { $sum: 1 },
          openDisputes: { $sum: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } },
          underReviewDisputes: { $sum: { $cond: [{ $eq: ['$status', 'under_review'] }, 1, 0] } },
          awaitingParticipantDisputes: {
            $sum: { $cond: [{ $in: ['$status', ['awaiting_customer', 'awaiting_merchant']] }, 1, 0] },
          },
          resolvedDisputes: { $sum: { $cond: [{ $eq: ['$status', 'resolved'] }, 1, 0] } },
          rejectedDisputes: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
          closedDisputes: { $sum: { $cond: [{ $eq: ['$status', 'closed'] }, 1, 0] } },
          unassignedActiveDisputes: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $in: ['$status', ACTIVE_DISPUTE_STATUSES] },
                    { $eq: [{ $ifNull: ['$assignedAdmin', null] }, null] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    User.find({ role: 'superadmin', status: 'active' })
      .select('_id name email')
      .sort({ name: 1 })
      .lean(),
    Business.find({ isDeleted: { $ne: true } })
      .select('_id name status')
      .sort({ name: 1 })
      .lean(),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const summaryDoc = summaryAgg[0] || {};

  return {
    items: docs.map((d: any) => serializeDisputeForViewer(d, 'superadmin')),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    summary: {
      totalDisputes: summaryDoc.totalDisputes || 0,
      openDisputes: summaryDoc.openDisputes || 0,
      underReviewDisputes: summaryDoc.underReviewDisputes || 0,
      awaitingParticipantDisputes: summaryDoc.awaitingParticipantDisputes || 0,
      resolvedDisputes: summaryDoc.resolvedDisputes || 0,
      rejectedDisputes: summaryDoc.rejectedDisputes || 0,
      closedDisputes: summaryDoc.closedDisputes || 0,
      unassignedActiveDisputes: summaryDoc.unassignedActiveDisputes || 0,
    },
    filterOptions: {
      admins: admins.map((a: any) => ({ _id: String(a._id), name: a.name, email: a.email })),
      businesses: businesses.map((b: any) => ({ _id: String(b._id), name: b.name, status: b.status })),
      categories: [...DISPUTE_CATEGORIES],
      statuses: [...DISPUTE_STATUSES],
      priorities: [...DISPUTE_PRIORITIES],
      resolutionOutcomes: [...DISPUTE_RESOLUTION_OUTCOMES],
    },
  };
}

export async function getDisputeDetailAuthorized(params: {
  disputeId: string;
  actorId: string;
  actorRole: string;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID format.', 'INVALID_DISPUTE_ID');
  }

  const dispute = await Dispute.findById(cleanId).lean();
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  const viewerRole = await resolveViewerRoleForDispute(dispute, params.actorId, params.actorRole);
  const serialized = serializeDisputeForViewer(dispute, viewerRole);

  const [order, business] = await Promise.all([
    Order.findById(dispute.orderId).lean(),
    Business.findById(dispute.business).select('_id name status isVerified phone email owner').lean(),
  ]);

  let orderSummary: any = null;
  if (order) {
    const refunds = getNormalizedRefundListForOrder(order);
    const refundBalance = computeRefundBalanceSummary(order);
    orderSummary = {
      _id: String(order._id),
      orderNumber: order.orderNumber,
      orderStatus: order.orderStatus,
      fulfilmentMethod: order.deliveryType || order.fulfilmentMethod || 'delivery',
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      paymentReference: order.paymentGateway?.providerPaymentId || order.paymentReference || null,
      totalAmount: Number(order.totalAmount || 0),
      items: Array.isArray(order.items) ? order.items : [],
      refundBalance,
      refunds: refunds.map((r) => ({
        refundId: r.refundId,
        refundReference: r.refundReference,
        status: r.status,
        requestedAmount: r.requestedAmount,
        approvedAmount: r.approvedAmount,
        refundedAmount: r.refundedAmount,
        reason: r.reason,
        requestedAt: r.requestedAt,
        processedAt: r.processedAt,
      })),
      createdAt: order.createdAt,
      ...(viewerRole === 'superadmin'
        ? {
            commissionAmount: Number(
              order.financialSnapshot?.platformCommissionAmount ?? order.commissionAmount ?? 0
            ),
            merchantEarnings: Number(
              order.financialSnapshot?.merchantNetEarningsAmount ?? order.merchantEarnings ?? 0
            ),
            settlementStatus: order.settlementStatus || 'pending',
          }
        : {}),
    };
  }

  if (viewerRole !== 'superadmin') {
    return {
      dispute: serialized,
      orderSummary,
      business: business ? { _id: String(business._id), name: business.name } : null,
    };
  }

  const [customer, merchantOwner, auditLogs] = await Promise.all([
    User.findById(dispute.customer).select('_id name email phone status').lean(),
    User.findById(dispute.merchantOwner).select('_id name email phone status').lean(),
    AuditLog.find({ targetType: 'dispute', targetId: String(dispute._id) })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);

  return {
    dispute: serialized,
    orderSummary,
    business: business || null,
    customer: customer || null,
    merchantOwner: merchantOwner || null,
    auditLogs,
    resolutionOutcomes: [...DISPUTE_RESOLUTION_OUTCOMES],
  };
}

export async function getDisputeAttachmentAuthorized(params: {
  disputeId: string;
  attachmentId: string;
  actorId: string;
  actorRole: string;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  const cleanAttId = typeof params.attachmentId === 'string' ? params.attachmentId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId) || !cleanAttId || !VALID_ID_RE.test(cleanAttId)) {
    throw new DisputeError(400, 'Invalid dispute or attachment identifier.', 'INVALID_ID');
  }

  const dispute = await Dispute.findById(cleanId).select('+attachments.storageData').lean();
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  await resolveViewerRoleForDispute(dispute, params.actorId, params.actorRole);

  const attachment = Array.isArray(dispute.attachments)
    ? dispute.attachments.find((a: any) => String(a.attachmentId) === cleanAttId)
    : null;
  if (!attachment || !attachment.storageData) {
    throw new DisputeError(404, 'Dispute attachment not found.', 'ATTACHMENT_NOT_FOUND');
  }

  const commaIdx = attachment.storageData.indexOf(',');
  if (commaIdx === -1) {
    throw new DisputeError(500, 'Stored attachment data is malformed.', 'MALFORMED_ATTACHMENT');
  }
  const base64Body = attachment.storageData.slice(commaIdx + 1);
  const buffer = Buffer.from(base64Body, 'base64');

  return {
    fileName: attachment.fileName || 'evidence',
    mimeType: attachment.mimeType || 'application/octet-stream',
    buffer,
  };
}

export async function addDisputeParticipantMessage(params: {
  disputeId: string;
  actorId: string;
  actorRole: string;
  actorName?: string;
  actorEmail?: string;
  body: unknown;
  attachments?: unknown;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID.', 'INVALID_DISPUTE_ID');
  }

  const cleanBody = typeof params.body === 'string' ? params.body.trim().slice(0, 2000) : '';
  if (cleanBody.length < 2) {
    throw new DisputeError(400, 'Message cannot be empty (minimum 2 characters).', 'INVALID_MESSAGE');
  }

  const dispute = await Dispute.findById(cleanId);
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  const viewerRole = await resolveViewerRoleForDispute(dispute, params.actorId, params.actorRole);

  if (
    viewerRole !== 'superadmin' &&
    ['resolved', 'rejected', 'closed'].includes(dispute.status)
  ) {
    throw new DisputeError(
      400,
      `Dispute is currently "${dispute.status}" and no longer accepts replies unless reopened by an administrator.`,
      'DISPUTE_CLOSED_FOR_REPLIES'
    );
  }

  const actorDoc = await User.findById(params.actorId).select('name email').lean();
  const senderName =
    actorDoc?.name || params.actorName || (viewerRole === 'superadmin' ? 'Platform SuperAdmin' : 'Participant');

  const senderRole: 'customer' | 'merchant' | 'superadmin' =
    viewerRole === 'superadmin' ? 'superadmin' : viewerRole;

  const newAttachments = validateAndBuildAttachments(params.attachments, {
    id: String(params.actorId),
    name: senderName,
    role: senderRole,
  });

  const now = new Date();
  const messageEntry = {
    messageId: `dmsg_${crypto.randomBytes(6).toString('hex')}`,
    senderId: String(params.actorId),
    senderName,
    senderRole,
    body: cleanBody,
    attachmentIds: newAttachments.map((a) => a.attachmentId),
    createdAt: now,
  };

  let statusChangedTo: DisputeStatus | null = null;
  const previousStatus = dispute.status;

  if (viewerRole === 'customer' && dispute.status === 'awaiting_customer') {
    statusChangedTo = 'under_review';
  } else if (viewerRole === 'merchant' && dispute.status === 'awaiting_merchant') {
    statusChangedTo = 'under_review';
  }

  const setPatch: Record<string, any> = {
    lastActivityAt: now,
  };
  if (statusChangedTo) {
    setPatch.status = statusChangedTo;
    setPatch.infoRequestedFrom = null;
    setPatch.infoRequestMessage = null;
  }

  const pushPatch: Record<string, any> = {
    messages: messageEntry,
  };
  if (newAttachments.length > 0) {
    pushPatch.attachments = { $each: newAttachments };
  }
  if (statusChangedTo) {
    pushPatch.statusHistory = {
      fromStatus: previousStatus,
      toStatus: statusChangedTo,
      changedBy: String(params.actorId),
      changedByName: senderName,
      changedByRole: senderRole,
      reason: `Requested information submitted by ${viewerRole}`,
      timestamp: now,
    };
  }

  const updated = await Dispute.findOneAndUpdate(
    { _id: dispute._id, version: dispute.version },
    { $set: setPatch, $push: pushPatch, $inc: { version: 1 } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DisputeError(409, 'Dispute was updated concurrently. Please refresh.', 'DISPUTE_CONFLICT');
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || senderRole),
    actorEmail: String(params.actorEmail || actorDoc?.email || ''),
    action: 'dispute.message_posted',
    targetType: 'dispute',
    targetId: String(updated._id),
    details: {
      disputeNumber: updated.disputeNumber,
      senderRole,
      attachmentsAdded: newAttachments.length,
      statusChangedTo,
    },
  });

  if (viewerRole === 'customer') {
    await Promise.all([
      notifySuperAdmins({
        title: `Dispute Update: ${updated.disputeNumber}`,
        message: `Customer ${senderName} replied on dispute ${updated.disputeNumber} (Order #${updated.orderNumber}).`,
        link: `/admin/disputes?disputeId=${updated._id}`,
      }),
      notifyUserSafe({
        userId: updated.merchantOwner,
        title: `Dispute Reply: ${updated.disputeNumber}`,
        message: `Customer ${senderName} posted a message on dispute ${updated.disputeNumber} (Order #${updated.orderNumber}).`,
        link: '/business/orders',
      }),
    ]);
  } else if (viewerRole === 'merchant') {
    await Promise.all([
      notifySuperAdmins({
        title: `Merchant Replied: ${updated.disputeNumber}`,
        message: `Merchant ${senderName} responded on dispute ${updated.disputeNumber} (Order #${updated.orderNumber}).`,
        link: `/admin/disputes?disputeId=${updated._id}`,
      }),
      notifyUserSafe({
        userId: updated.customer,
        title: `Merchant Responded on Dispute ${updated.disputeNumber}`,
        message: `${updated.businessName} posted a response on dispute ${updated.disputeNumber} (Order #${updated.orderNumber}).`,
        link: `/orders/${updated.orderId}`,
      }),
    ]);
  } else {
    await Promise.all([
      notifyUserSafe({
        userId: updated.customer,
        title: `Platform Update: Dispute ${updated.disputeNumber}`,
        message: `Support administrator posted an update on dispute ${updated.disputeNumber}.`,
        link: `/orders/${updated.orderId}`,
      }),
      notifyUserSafe({
        userId: updated.merchantOwner,
        title: `Platform Update: Dispute ${updated.disputeNumber}`,
        message: `Support administrator posted an update on dispute ${updated.disputeNumber} (Order #${updated.orderNumber}).`,
        link: '/business/orders',
      }),
    ]);
  }

  return serializeDisputeForViewer(updated, viewerRole);
}

export async function assignDisputeAdmin(params: {
  disputeId: string;
  assignedAdminId: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID.', 'INVALID_DISPUTE_ID');
  }

  const targetAdminId =
    typeof params.assignedAdminId === 'string' && params.assignedAdminId.trim()
      ? params.assignedAdminId.trim()
      : null;

  const dispute = await Dispute.findById(cleanId);
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  let assigneeName: string | null = null;
  if (targetAdminId) {
    const adminUser = await User.findById(targetAdminId).select('_id name role status').lean();
    if (!adminUser || !isSuperAdminRole(adminUser.role) || adminUser.status !== 'active') {
      throw new DisputeError(
        400,
        'Assignee must be an active SuperAdmin user.',
        'INVALID_ASSIGNEE'
      );
    }
    assigneeName = adminUser.name;
  }

  const now = new Date();
  const updated = await Dispute.findOneAndUpdate(
    { _id: dispute._id, version: dispute.version },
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
  );

  if (!updated) {
    throw new DisputeError(409, 'Dispute was modified concurrently.', 'DISPUTE_CONFLICT');
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || ''),
    action: targetAdminId ? 'dispute.assigned' : 'dispute.unassigned',
    targetType: 'dispute',
    targetId: String(updated._id),
    details: {
      disputeNumber: updated.disputeNumber,
      assignedAdmin: targetAdminId,
      assignedAdminName: assigneeName,
    },
  });

  if (targetAdminId && targetAdminId !== String(params.actorId)) {
    await notifyUserSafe({
      userId: targetAdminId,
      title: `Dispute Assigned: ${updated.disputeNumber}`,
      message: `You have been assigned to investigate dispute ${updated.disputeNumber} (Order #${updated.orderNumber}).`,
      link: `/admin/disputes?disputeId=${updated._id}`,
    });
  }

  return serializeDisputeForViewer(updated, 'superadmin');
}

export async function addDisputeInternalNote(params: {
  disputeId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  note: unknown;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  const cleanNote = typeof params.note === 'string' ? params.note.trim().slice(0, 2000) : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID.', 'INVALID_DISPUTE_ID');
  }
  if (cleanNote.length < 3) {
    throw new DisputeError(400, 'Internal note must be at least 3 characters.', 'INVALID_NOTE');
  }

  const [dispute, actorUser] = await Promise.all([
    Dispute.findById(cleanId),
    User.findById(params.actorId).select('name email').lean(),
  ]);
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  const now = new Date();
  const noteEntry = {
    noteId: `dnote_${crypto.randomBytes(6).toString('hex')}`,
    authorId: String(params.actorId),
    authorName: actorUser?.name || 'SuperAdmin',
    authorRole: 'superadmin' as const,
    note: cleanNote,
    createdAt: now,
  };

  const updated = await Dispute.findOneAndUpdate(
    { _id: dispute._id, version: dispute.version },
    {
      $set: { lastActivityAt: now },
      $push: { internalNotes: noteEntry },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DisputeError(409, 'Dispute was updated concurrently.', 'DISPUTE_CONFLICT');
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || actorUser?.email || ''),
    action: 'dispute.internal_note_added',
    targetType: 'dispute',
    targetId: String(updated._id),
    details: {
      disputeNumber: updated.disputeNumber,
      noteId: noteEntry.noteId,
    },
  });

  return serializeDisputeForViewer(updated, 'superadmin');
}

export async function addDisputeFinding(params: {
  disputeId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  summary: unknown;
  visibility?: unknown;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  const cleanSummary = typeof params.summary === 'string' ? params.summary.trim().slice(0, 2000) : '';
  const visibility = params.visibility === 'participants' ? 'participants' : 'internal';

  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID.', 'INVALID_DISPUTE_ID');
  }
  if (cleanSummary.length < 5) {
    throw new DisputeError(
      400,
      'Investigation finding summary must be at least 5 characters.',
      'INVALID_FINDING'
    );
  }

  const [dispute, actorUser] = await Promise.all([
    Dispute.findById(cleanId),
    User.findById(params.actorId).select('name email').lean(),
  ]);
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  const now = new Date();
  const findingEntry = {
    findingId: `dfind_${crypto.randomBytes(6).toString('hex')}`,
    authorId: String(params.actorId),
    authorName: actorUser?.name || 'SuperAdmin',
    summary: cleanSummary,
    visibility,
    createdAt: now,
  };

  const updated = await Dispute.findOneAndUpdate(
    { _id: dispute._id, version: dispute.version },
    {
      $set: { lastActivityAt: now },
      $push: { findings: findingEntry },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DisputeError(409, 'Dispute was updated concurrently.', 'DISPUTE_CONFLICT');
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || actorUser?.email || ''),
    action: 'dispute.finding_recorded',
    targetType: 'dispute',
    targetId: String(updated._id),
    details: {
      disputeNumber: updated.disputeNumber,
      findingId: findingEntry.findingId,
      visibility,
    },
  });

  return serializeDisputeForViewer(updated, 'superadmin');
}

export async function transitionDisputeStatus(params: {
  disputeId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  targetStatus: unknown;
  reason?: unknown;
  notes?: unknown;
  priority?: unknown;
  resolutionOutcome?: unknown;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID.', 'INVALID_DISPUTE_ID');
  }

  const targetStatus =
    typeof params.targetStatus === 'string' ? params.targetStatus.trim().toLowerCase() : '';
  if (!(DISPUTE_STATUSES as readonly string[]).includes(targetStatus)) {
    throw new DisputeError(400, 'Invalid target dispute status.', 'INVALID_DISPUTE_STATUS');
  }

  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 1000) : '';
  const cleanNotes = typeof params.notes === 'string' ? params.notes.trim().slice(0, 2000) : '';

  const [dispute, actorUser] = await Promise.all([
    Dispute.findById(cleanId),
    User.findById(params.actorId).select('name email').lean(),
  ]);
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  const currentStatus = dispute.status as DisputeStatus;
  if (currentStatus === targetStatus) {
    throw new DisputeError(
      409,
      `Dispute is already in "${targetStatus}" status.`,
      'DUPLICATE_DISPUTE_STATUS'
    );
  }

  const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
  if (!allowed.includes(targetStatus as DisputeStatus)) {
    throw new DisputeError(
      400,
      `Invalid transition from "${currentStatus}" to "${targetStatus}".`,
      'INVALID_STATUS_TRANSITION'
    );
  }

  const isReopen =
    ['resolved', 'rejected', 'closed'].includes(currentStatus) && targetStatus === 'under_review';

  if (
    (targetStatus === 'resolved' || targetStatus === 'rejected') &&
    cleanReason.length < 5
  ) {
    throw new DisputeError(
      400,
      'A resolution or rejection reason (at least 5 characters) is mandatory.',
      'RESOLUTION_REASON_REQUIRED'
    );
  }

  if (
    (targetStatus === 'awaiting_customer' || targetStatus === 'awaiting_merchant') &&
    cleanReason.length < 5
  ) {
    throw new DisputeError(
      400,
      'Please specify what additional information or evidence is required (at least 5 characters).',
      'INFO_REQUEST_REASON_REQUIRED'
    );
  }

  if (isReopen && cleanReason.length < 5) {
    throw new DisputeError(
      400,
      'An explicit explanation (at least 5 characters) is required to reopen a resolved/closed dispute.',
      'REOPEN_REASON_REQUIRED'
    );
  }

  const now = new Date();
  const actorName = actorUser?.name || 'Platform SuperAdmin';

  const setPatch: Record<string, any> = {
    status: targetStatus,
    lastActivityAt: now,
  };

  if (
    typeof params.priority === 'string' &&
    (DISPUTE_PRIORITIES as readonly string[]).includes(params.priority.trim())
  ) {
    setPatch.priority = params.priority.trim();
  }

  if (targetStatus === 'awaiting_customer') {
    setPatch.infoRequestedFrom = 'customer';
    setPatch.infoRequestMessage = cleanReason;
  } else if (targetStatus === 'awaiting_merchant') {
    setPatch.infoRequestedFrom = 'merchant';
    setPatch.infoRequestMessage = cleanReason;
  } else {
    setPatch.infoRequestedFrom = null;
    setPatch.infoRequestMessage = null;
  }

  if (targetStatus === 'resolved' || targetStatus === 'rejected') {
    const requestedOutcome =
      typeof params.resolutionOutcome === 'string' &&
      (DISPUTE_RESOLUTION_OUTCOMES as readonly string[]).includes(params.resolutionOutcome.trim())
        ? (params.resolutionOutcome.trim() as DisputeResolutionOutcome)
        : targetStatus === 'rejected'
          ? 'rejected'
          : 'mutual_resolution';
    setPatch.resolutionOutcome = requestedOutcome;
    setPatch.resolutionReason = cleanReason;
    if (cleanNotes) setPatch.resolutionNotes = cleanNotes;
    setPatch.resolvedBy = String(params.actorId);
    setPatch.resolvedByName = actorName;
    setPatch.resolvedAt = now;
  } else if (targetStatus === 'closed') {
    setPatch.closedBy = String(params.actorId);
    setPatch.closedAt = now;
    if (cleanReason && !dispute.resolutionReason) {
      setPatch.resolutionReason = cleanReason;
    }
  } else if (isReopen) {
    setPatch.reopenCount = (dispute.reopenCount || 0) + 1;
    setPatch.lastReopenedAt = now;
    setPatch.lastReopenReason = cleanReason;
  }

  const historyEntry = {
    fromStatus: currentStatus,
    toStatus: targetStatus as DisputeStatus,
    changedBy: String(params.actorId),
    changedByName: actorName,
    changedByRole: String(params.actorRole || 'superadmin'),
    reason: cleanReason || (targetStatus === 'under_review' ? 'Investigation started' : 'Status updated'),
    notes: cleanNotes || undefined,
    timestamp: now,
  };

  const updated = await Dispute.findOneAndUpdate(
    { _id: dispute._id, version: dispute.version },
    {
      $set: setPatch,
      $push: { statusHistory: historyEntry },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DisputeError(409, 'Dispute was updated concurrently. Please refresh.', 'DISPUTE_CONFLICT');
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || actorUser?.email || ''),
    action: isReopen ? 'dispute.reopened' : `dispute.status_${targetStatus}`,
    targetType: 'dispute',
    targetId: String(updated._id),
    details: {
      disputeNumber: updated.disputeNumber,
      orderId: updated.orderId,
      fromStatus: currentStatus,
      toStatus: targetStatus,
      reason: historyEntry.reason,
      resolutionOutcome: updated.resolutionOutcome,
    },
  });

  if (targetStatus === 'awaiting_customer') {
    await notifyUserSafe({
      userId: updated.customer,
      title: `Action Needed: Dispute ${updated.disputeNumber}`,
      message: `Administrator requested more details from you for Order #${updated.orderNumber}: ${cleanReason}`,
      link: `/orders/${updated.orderId}`,
    });
  } else if (targetStatus === 'awaiting_merchant') {
    await notifyUserSafe({
      userId: updated.merchantOwner,
      title: `Merchant Response Needed: Dispute ${updated.disputeNumber}`,
      message: `Administrator requested details from your store regarding Order #${updated.orderNumber}: ${cleanReason}`,
      link: '/business/orders',
    });
  } else if (['resolved', 'rejected', 'closed'].includes(targetStatus) || isReopen) {
    const label = isReopen ? 'Reopened' : targetStatus.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    await Promise.all([
      notifyUserSafe({
        userId: updated.customer,
        title: `Dispute ${label}: ${updated.disputeNumber}`,
        message: `Your dispute on Order #${updated.orderNumber} is now ${label.toLowerCase()}${cleanReason ? `: ${cleanReason}` : '.'}`,
        link: `/orders/${updated.orderId}`,
      }),
      notifyUserSafe({
        userId: updated.merchantOwner,
        title: `Dispute ${label}: ${updated.disputeNumber}`,
        message: `Dispute ${updated.disputeNumber} on Order #${updated.orderNumber} is now ${label.toLowerCase()}${cleanReason ? `: ${cleanReason}` : '.'}`,
        link: '/business/orders',
      }),
    ]);
  }

  return serializeDisputeForViewer(updated, 'superadmin');
}

export async function initiateDisputeRefund(params: {
  disputeId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  mode?: 'initiate' | 'link_existing';
  existingRefundId?: unknown;
  requestedAmount?: unknown;
  reason?: unknown;
  explanation?: unknown;
}) {
  const cleanId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  if (!cleanId || !VALID_ID_RE.test(cleanId)) {
    throw new DisputeError(400, 'Invalid dispute ID.', 'INVALID_DISPUTE_ID');
  }

  const dispute = await Dispute.findById(cleanId);
  if (!dispute) {
    throw new DisputeError(404, 'Dispute not found.', 'DISPUTE_NOT_FOUND');
  }

  if (dispute.linkedRefundId) {
    throw new DisputeError(
      409,
      `Dispute is already linked to refund ${dispute.linkedRefundReference || dispute.linkedRefundId}. Manage payout progress in Payments & Refunds instead of creating duplicates.`,
      'DISPUTE_REFUND_ALREADY_LINKED'
    );
  }

  let result;
  try {
    result = await submitDisputeRefundRequest({
      orderId: dispute.orderId,
      disputeId: String(dispute._id),
      disputeNumber: dispute.disputeNumber,
      actorId: params.actorId,
      actorRole: params.actorRole,
      mode: params.mode,
      existingRefundId: params.existingRefundId,
      requestedAmount: params.requestedAmount,
      reason: params.reason || 'Approved return or dispute',
      explanation: params.explanation || `Dispute ${dispute.disputeNumber}`,
    });
  } catch (err: any) {
    if (err instanceof CancellationRefundError) {
      throw new DisputeError(err.statusCode, err.message, err.code, err.details);
    }
    throw err;
  }

  const actorUser = await User.findById(params.actorId).select('name email').lean();
  const actorName = actorUser?.name || 'Platform SuperAdmin';
  const now = new Date();

  const updated = await Dispute.findOneAndUpdate(
    { _id: dispute._id, version: dispute.version },
    {
      $set: {
        linkedRefundId: result.refund.refundId,
        linkedRefundReference: result.refund.refundReference,
        lastActivityAt: now,
      },
      $push: {
        findings: {
          findingId: `dfind_${crypto.randomBytes(6).toString('hex')}`,
          authorId: String(params.actorId),
          authorName: actorName,
          summary: result.linkedExisting
            ? `Linked existing refund ${result.refund.refundReference} (status: ${result.refund.status}, amount: ₹${Number(result.refund.requestedAmount || 0).toFixed(2)}).`
            : `Queued refund request ${result.refund.refundReference} for ₹${Number(result.refund.requestedAmount || 0).toFixed(2)} (status: Requested — pending verified payout processing).`,
          visibility: 'participants',
          createdAt: now,
        },
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new DisputeError(409, 'Dispute updated concurrently while linking refund.', 'DISPUTE_CONFLICT');
  }

  await AuditLog.create({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'superadmin'),
    actorEmail: String(params.actorEmail || actorUser?.email || ''),
    action: result.linkedExisting ? 'dispute.refund_linked' : 'dispute.refund_initiated',
    targetType: 'dispute',
    targetId: String(updated._id),
    details: {
      disputeNumber: updated.disputeNumber,
      orderId: updated.orderId,
      orderNumber: updated.orderNumber,
      refundId: result.refund.refundId,
      refundReference: result.refund.refundReference,
      refundStatus: result.refund.status,
      requestedAmount: result.refund.requestedAmount,
    },
  });

  return {
    dispute: serializeDisputeForViewer(updated, 'superadmin'),
    refund: result.refund,
    linkedExisting: result.linkedExisting,
    balanceSummary: result.balanceSummary,
  };
}
