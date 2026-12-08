import crypto from 'node:crypto';
import {
  AuditLog,
  Business,
  Dispute,
  Order,
  Product,
  ReturnRequest,
  User,
} from '../db/db.js';
import {
  ACTIVE_DISPUTE_STATUSES,
  DisputeCategory,
} from '../models/Dispute.js';
import {
  ACTIVE_RETURN_REQUEST_STATUSES,
  IReturnAttachment,
  IReturnInternalNote,
  IReturnMessage,
  IReturnRequest,
  IReturnRequestItem,
  IReturnStatusHistoryEntry,
  RETURN_REQUEST_PRIORITIES,
  RETURN_REQUEST_REASONS,
  RETURN_REQUEST_STATUSES,
  RETURN_RESOLUTION_OUTCOMES,
  ReturnRequestPriority,
  ReturnRequestReason,
  ReturnRequestStatus,
  ReturnResolutionOutcome,
} from '../models/ReturnRequest.js';
import { isAdminRole, isMerchantRole, isSuperAdminRole } from '../middleware/rbac.js';
import { validateVerificationDocumentPayload } from '../routes/upload.routes.js';
import { resolvePrivateAttachmentBuffer } from './secureUpload.service.js';
import { createSafeAuditLog } from './auditLog.service.js';
import {
  CancellationRefundError,
  processVerifiedRefundRequest,
  reviewRefundRequest,
  submitDisputeRefundRequest,
  syncAdminRefundStatusFromProvider,
} from './cancellationRefund.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import {
  computeRefundBalanceSummary,
  getNormalizedRefundListForOrder,
  SUPPORTED_OFFLINE_METHODS,
} from './payment.service.js';
import { getEffectivePlatformSettings } from './superAdminPlatformSettings.service.js';

export class ReturnDisputeError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'RETURN_DISPUTE_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'ReturnDisputeError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export type ReturnViewerRole = 'superadmin' | 'customer' | 'merchant';

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const MAX_ATTACHMENTS_PER_ACTION = 5;
const MAX_TOTAL_ATTACHMENTS = 12;

function toPaise(amount: number): number {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

function fromPaise(paise: number): number {
  if (!Number.isFinite(paise) || paise <= 0) return 0;
  return Math.round(paise) / 100;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

function sanitizeText(raw: unknown, maxLen: number, fieldName: string, minLen = 0): string {
  const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').trim() : '';
  if (minLen > 0 && text.length < minLen) {
    throw new ReturnDisputeError(
      400,
      `${fieldName} must be at least ${minLen} characters long.`,
      'VALIDATION_ERROR'
    );
  }
  return text.slice(0, maxLen);
}

function generateReturnRef(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RET-${y}${m}${d}-${suffix}`;
}

function generateDisputeNumber(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `DSP-${y}${m}${d}-${suffix}`;
}

function buildItemKey(productId: unknown, variantId?: unknown): string {
  const p = String(productId || '').trim();
  const v = variantId ? String(variantId).trim() : '';
  return `${p}::${v}`;
}

function buildDateRangeFilter(filters: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}): Record<string, Date> | null {
  const now = new Date();
  if (filters.startDate || filters.endDate) {
    const cond: Record<string, Date> = {};
    if (filters.startDate) {
      const start = new Date(String(filters.startDate));
      if (!Number.isNaN(start.getTime())) cond.$gte = start;
    }
    if (filters.endDate) {
      const end = new Date(String(filters.endDate));
      if (!Number.isNaN(end.getTime())) {
        end.setHours(23, 59, 59, 999);
        cond.$lte = end;
      }
    }
    return Object.keys(cond).length > 0 ? cond : null;
  }

  const range = typeof filters.range === 'string' ? filters.range : '';
  const daysMap: Record<string, number> = { '7d': 7, '30d': 30, '90d': 90 };
  const days = daysMap[range];
  if (!days) return null;
  return { $gte: new Date(now.getTime() - days * 86_400_000) };
}

function validateAndBuildAttachments(
  rawList: unknown,
  uploader: { id: string; name: string; role: 'customer' | 'merchant' | 'superadmin' | 'admin' },
  existingCount = 0
): IReturnAttachment[] {
  if (rawList === undefined || rawList === null) return [];
  if (!Array.isArray(rawList)) {
    throw new ReturnDisputeError(400, 'attachments must be an array.', 'INVALID_ATTACHMENTS');
  }
  if (rawList.length > MAX_ATTACHMENTS_PER_ACTION) {
    throw new ReturnDisputeError(
      400,
      `At most ${MAX_ATTACHMENTS_PER_ACTION} supporting files may be uploaded at once.`,
      'TOO_MANY_ATTACHMENTS'
    );
  }
  if (existingCount + rawList.length > MAX_TOTAL_ATTACHMENTS) {
    throw new ReturnDisputeError(
      400,
      `At most ${MAX_TOTAL_ATTACHMENTS} supporting files are allowed per return request.`,
      'MAX_ATTACHMENTS_REACHED'
    );
  }

  const now = new Date();
  const built: IReturnAttachment[] = [];
  for (const item of rawList) {
    const validated = validateVerificationDocumentPayload(item, { category: 'return' });
    if (!validated.valid) {
      throw new ReturnDisputeError(400, validated.message, 'INVALID_ATTACHMENT_PAYLOAD');
    }
    const { doc } = validated;
    built.push({
      attachmentId: `ratt_${crypto.randomBytes(6).toString('hex')}`,
      fileName: doc.fileName,
      mimeType: doc.mimeType,
      sizeBytes: doc.sizeBytes,
      storageProvider: 'private_db',
      storageData: doc.storageData,
      uploadedBy: uploader.id,
      uploadedByName: uploader.name,
      uploadedByRole: uploader.role,
      createdAt: now,
    });
  }
  return built;
}

export function resolveOrderCompletedTimestamp(order: any): Date | null {
  if (!order || order.orderStatus !== 'Completed') return null;

  if (order.deliveryHandover?.completedAt) {
    const d = new Date(order.deliveryHandover.completedAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (order.pickupHandover?.completedAt) {
    const d = new Date(order.pickupHandover.completedAt);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (Array.isArray(order.statusHistory)) {
    for (let i = order.statusHistory.length - 1; i >= 0; i--) {
      const entry = order.statusHistory[i];
      if (entry?.newStatus === 'Completed' && entry?.timestamp) {
        const d = new Date(entry.timestamp);
        if (!Number.isNaN(d.getTime())) return d;
      }
    }
  }
  const fallback = order.lastStatusUpdateAt || order.updatedAt || order.createdAt;
  if (fallback) {
    const d = new Date(fallback);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

function mapReasonToDisputeCategory(reason: ReturnRequestReason): DisputeCategory {
  if (reason === 'Missing item') return 'product_not_received';
  if (
    reason === 'Damaged product' ||
    reason === 'Wrong product received' ||
    reason === 'Product not as described' ||
    reason === 'Quality issue'
  ) {
    return 'incorrect_or_damaged';
  }
  return 'merchant_customer_complaint';
}

function isOfflinePaymentMethod(method: unknown): boolean {
  return SUPPORTED_OFFLINE_METHODS.includes(String(method || '').toLowerCase() as any);
}

function isRefundCompletedStatus(status: unknown): boolean {
  return status === 'Successful' || status === 'Processed';
}

function isRefundInFlightStatus(status: unknown): boolean {
  return status === 'Processing' || status === 'Pending';
}

function buildSafeAttachmentList(attachments: IReturnAttachment[] | undefined): Omit<IReturnAttachment, 'storageData'>[] {
  if (!Array.isArray(attachments)) return [];
  return attachments.map((att) => ({
    attachmentId: att.attachmentId,
    fileName: att.fileName,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    storageProvider: 'private_db',
    uploadedBy: att.uploadedBy,
    uploadedByName: att.uploadedByName,
    uploadedByRole: att.uploadedByRole,
    createdAt: att.createdAt,
  }));
}

export function serializeReturnRequestForViewer(
  doc: any,
  viewer: ReturnViewerRole,
  extra?: {
    orderPaymentSummary?: Record<string, any> | null;
    linkedDispute?: Record<string, any> | null;
  }
) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const safe: Record<string, any> = {
    _id: String(plain._id),
    requestRef: String(plain.requestRef),
    order: String(plain.order),
    orderNumber: String(plain.orderNumber),
    business: String(plain.business),
    businessName: String(plain.businessName),
    customer: String(plain.customer),
    customerName: String(plain.customerName),
    ...(viewer === 'superadmin' && plain.customerEmail ? { customerEmail: plain.customerEmail } : {}),
    merchantOwner: String(plain.merchantOwner),
    merchantName: String(plain.merchantName),
    items: Array.isArray(plain.items) ? plain.items : [],
    reason: plain.reason,
    description: plain.description,
    priority: plain.priority || 'medium',
    status: plain.status,
    eligibleRefundAmount: Number(plain.eligibleRefundAmount || 0),
    approvedRefundAmount:
      plain.approvedRefundAmount !== undefined && plain.approvedRefundAmount !== null
        ? Number(plain.approvedRefundAmount)
        : null,
    refundedAmount: Number(plain.refundedAmount || 0),
    linkedRefundId: plain.linkedRefundId || null,
    linkedRefundReference: plain.linkedRefundReference || null,
    linkedDisputeId: plain.linkedDisputeId || null,
    linkedDisputeNumber: plain.linkedDisputeNumber || null,
    disputeRaised: Boolean(plain.disputeRaised),
    disputeReason: plain.disputeReason || '',
    disputedAt: plain.disputedAt || null,
    infoRequestedByRole: plain.infoRequestedByRole || null,
    infoRequestMessage: plain.infoRequestMessage || '',
    infoRequestedAt: plain.infoRequestedAt || null,
    customerLastRespondedAt: plain.customerLastRespondedAt || null,
    returnTrackingNote: plain.returnTrackingNote || '',
    inTransitAt: plain.inTransitAt || null,
    receivedByMerchantAt: plain.receivedByMerchantAt || null,
    receivedByMerchantName: plain.receivedByMerchantName || '',
    receivedConditionNote: plain.receivedConditionNote || '',
    assignedAdmin: plain.assignedAdmin || null,
    assignedAdminName: plain.assignedAdminName || '',
    assignedAt: plain.assignedAt || null,
    resolutionOutcome: plain.resolutionOutcome || 'none',
    resolutionReason: plain.resolutionReason || '',
    resolutionNote: plain.resolutionNote || '',
    resolvedByName: plain.resolvedByName || '',
    resolvedAt: plain.resolvedAt || null,
    rejectionReason: plain.rejectionReason || '',
    rejectedByName: plain.rejectedByName || '',
    rejectedByRole: plain.rejectedByRole || '',
    rejectedAt: plain.rejectedAt || null,
    closedAt: plain.closedAt || null,
    closedReason: plain.closedReason || '',
    attachments: buildSafeAttachmentList(plain.attachments),
    messages: Array.isArray(plain.messages) ? plain.messages : [],
    statusHistory: Array.isArray(plain.statusHistory) ? plain.statusHistory : [],
    lastActivityAt: plain.lastActivityAt || plain.updatedAt || plain.createdAt,
    version: Number(plain.version || 1),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };

  if (viewer === 'superadmin') {
    safe.internalNotes = Array.isArray(plain.internalNotes) ? plain.internalNotes : [];
  }
  if (extra?.orderPaymentSummary) {
    safe.orderPaymentSummary = extra.orderPaymentSummary;
  }
  if (extra?.linkedDispute) {
    safe.linkedDispute = extra.linkedDispute;
  }

  return safe;
}

function buildOrderPaymentSummary(order: any) {
  const balance = computeRefundBalanceSummary(order);
  const refunds = getNormalizedRefundListForOrder(order);
  return {
    orderId: String(order._id),
    orderNumber: String(order.orderNumber || order._id),
    orderStatus: String(order.orderStatus),
    paymentMethod: String(order.paymentMethod || ''),
    paymentStatus: String(order.paymentStatus || ''),
    paymentReference: order.paymentGateway?.providerPaymentId || order.paymentReference || null,
    isOfflinePayment: isOfflinePaymentMethod(order.paymentMethod),
    offlineCollectionStatus: order.offlinePayment?.collectionStatus || null,
    totalAmount: Number(order.totalAmount || 0),
    subtotal: Number(order.subtotal || 0),
    discount: Number(order.discount || 0),
    taxAmount: Number(order.taxAmount || 0),
    deliveryFee: Number(order.deliveryFee || 0),
    capturedAmount: balance.capturedAmount,
    refundedAmount: balance.refundedAmount,
    pendingOrProcessingRefundAmount: balance.inFlightReservedAmount,
    remainingRefundableAmount: balance.remainingRefundableAmount,
    availableToRequestAmount: balance.availableToRequestAmount,
    refunds: refunds.map((r) => ({
      refundId: r.refundId,
      refundReference: r.refundReference,
      status: r.status,
      requestedAmount: r.requestedAmount,
      approvedAmount: r.approvedAmount ?? null,
      refundedAmount: r.refundedAmount ?? 0,
      providerRefundReference: r.providerRefundReference || null,
      failureReason: r.failureReason || '',
      requestedAt: r.requestedAt,
      processedAt: r.processedAt || null,
    })),
  };
}

async function computeOrderEligibilitySnapshot(params: {
  order: any;
  business: any;
  productsMap: Map<string, any>;
  existingRequests: IReturnRequest[];
  platformReturnsEnabled: boolean;
  platformReturnWindowDays: number;
}) {
  const {
    order,
    business,
    productsMap,
    existingRequests,
    platformReturnsEnabled,
    platformReturnWindowDays,
  } = params;

  const completedAt = resolveOrderCompletedTimestamp(order);
  const orderItems: any[] = Array.isArray(order.items) ? order.items : [];
  const itemSubtotalPaise = orderItems.reduce((sum, item) => {
    const linePaise = toPaise(
      item?.lineSubtotal !== undefined && item?.lineSubtotal !== null
        ? item.lineSubtotal
        : Number(item?.price || 0) * Math.max(1, Number(item?.quantity || 1))
    );
    return sum + linePaise;
  }, 0);

  const netMerchandisePaise = Math.max(
    0,
    toPaise(order.subtotal || 0) - toPaise(order.discount || 0) + toPaise(order.taxAmount || 0)
  );
  const fallbackMerchandisePaise = Math.max(
    0,
    toPaise(order.totalAmount || 0) - toPaise(order.deliveryFee || 0)
  );
  const netMerchandiseBasePaise =
    netMerchandisePaise > 0 ? netMerchandisePaise : fallbackMerchandisePaise;
  const paymentBalance = computeRefundBalanceSummary(order);

  const activeByKey = new Map<string, IReturnRequest>();
  const committedQtyByKey = new Map<string, number>();

  for (const ret of existingRequests) {
    const isActive = ACTIVE_RETURN_REQUEST_STATUSES.includes(ret.status as ReturnRequestStatus);
    const isCommitted = isActive || ret.status === 'Refunded';
    if (!isCommitted || !Array.isArray(ret.items)) continue;
    for (const ri of ret.items) {
      const key = buildItemKey(ri.product, ri.variantId);
      if (isActive && !activeByKey.has(key)) {
        activeByKey.set(key, ret);
      }
      committedQtyByKey.set(key, (committedQtyByKey.get(key) || 0) + Number(ri.quantity || 0));
    }
  }

  const businessReturnsEnabled = business?.policies?.returnsEnabled !== false;
  const businessWindowDays =
    typeof business?.policies?.returnWindowDays === 'number'
      ? business.policies.returnWindowDays
      : null;

  const nowMs = Date.now();
  const items = orderItems.map((item) => {
    const key = buildItemKey(item.product, item.variantId);
    const prod = productsMap.get(String(item.product || ''));
    const orderedQty = Math.max(1, Number(item.quantity || 1));
    const committedQty = committedQtyByKey.get(key) || 0;
    const remainingQty = Math.max(0, orderedQty - committedQty);
    const activeReq = activeByKey.get(key) || null;

    const productReturnable = prod?.isReturnable !== false;
    const effectiveWindowDays =
      typeof prod?.returnWindowDays === 'number'
        ? prod.returnWindowDays
        : businessWindowDays !== null
          ? businessWindowDays
          : platformReturnWindowDays;

    const returnDeadline =
      completedAt && effectiveWindowDays > 0
        ? new Date(completedAt.getTime() + effectiveWindowDays * 86_400_000)
        : completedAt;

    let eligible = true;
    let ineligibleReason: string | null = null;

    if (order.orderStatus !== 'Completed' || !completedAt) {
      eligible = false;
      ineligibleReason = 'ORDER_NOT_COMPLETED';
    } else if (!platformReturnsEnabled) {
      eligible = false;
      ineligibleReason = 'RETURNS_DISABLED_PLATFORM';
    } else if (!businessReturnsEnabled) {
      eligible = false;
      ineligibleReason = 'RETURNS_DISABLED_BUSINESS';
    } else if (!productReturnable) {
      eligible = false;
      ineligibleReason = 'ITEM_NOT_RETURNABLE';
    } else if (effectiveWindowDays <= 0 || (returnDeadline && nowMs > returnDeadline.getTime())) {
      eligible = false;
      ineligibleReason = 'RETURN_WINDOW_EXPIRED';
    } else if (activeReq) {
      eligible = false;
      ineligibleReason = 'ALREADY_ACTIVE_RETURN';
    } else if (remainingQty <= 0) {
      eligible = false;
      ineligibleReason = 'FULLY_RETURNED';
    }

    const lineGrossPaise = toPaise(
      item?.lineSubtotal !== undefined && item?.lineSubtotal !== null
        ? item.lineSubtotal
        : Number(item?.price || 0) * orderedQty
    );
    const lineNetSharePaise =
      itemSubtotalPaise > 0
        ? Math.round((lineGrossPaise / itemSubtotalPaise) * netMerchandiseBasePaise)
        : lineGrossPaise;
    const unitNetPaise = Math.round(lineNetSharePaise / orderedQty);

    return {
      product: String(item.product),
      variantId: item.variantId ? String(item.variantId) : null,
      variantName: item.variantName || '',
      name: String(item.name || prod?.name || 'Item'),
      image: item.image || (Array.isArray(prod?.images) ? prod.images[0] : '') || '',
      unitPrice: Number(item.price || 0),
      unitNetRefundEstimate: fromPaise(unitNetPaise),
      orderedQty,
      alreadyCommittedQty: committedQty,
      remainingReturnableQty: remainingQty,
      returnWindowDays: effectiveWindowDays,
      returnDeadline,
      eligible,
      ineligibleReason,
      activeRequestId: activeReq ? String(activeReq._id) : null,
      activeRequestRef: activeReq ? String(activeReq.requestRef) : null,
      activeRequestStatus: activeReq ? activeReq.status : null,
    };
  });

  return {
    _id: String(order._id),
    orderNumber: String(order.orderNumber || order._id),
    business: String(order.business),
    businessName: String(business?.name || order.businessName || 'Store'),
    orderStatus: String(order.orderStatus),
    completedAt,
    createdAt: order.createdAt,
    paymentMethod: String(order.paymentMethod || ''),
    paymentStatus: String(order.paymentStatus || ''),
    totalAmount: Number(order.totalAmount || 0),
    availableRefundBalance: paymentBalance.availableToRequestAmount,
    businessReturnPolicyText: String(business?.policies?.returnPolicy || ''),
    hasAnyEligibleItem: items.some((i) => i.eligible),
    items,
  };
}

async function resolveSuperAdminIds(): Promise<string[]> {
  const admins = await User.find({ role: 'superadmin', isActive: true }).select('_id').lean();
  return admins.map((a: any) => String(a._id));
}

async function dispatchReturnNotifications(params: {
  ret: IReturnRequest;
  eventTag: string;
  customerNotice?: { title: string; message: string; eventType: string } | null;
  merchantNotice?: { title: string; message: string; eventType: string } | null;
  superAdminNotice?: { title: string; message: string; eventType: string } | null;
}) {
  const { ret, eventTag, customerNotice, merchantNotice, superAdminNotice } = params;
  const tasks: Promise<any>[] = [];

  const baseMetadata = {
    returnRequestId: String(ret._id),
    requestRef: String(ret.requestRef),
    orderId: String(ret.order),
    orderNumber: String(ret.orderNumber),
    status: String(ret.status),
  };

  if (customerNotice && ret.customer) {
    tasks.push(
      createSafeOrderNotification({
        userId: String(ret.customer),
        recipientRole: 'customer',
        title: customerNotice.title,
        message: customerNotice.message,
        type: 'return',
        eventType: customerNotice.eventType,
        orderId: String(ret.order),
        businessId: String(ret.business),
        eventKey: `ret:${ret._id}:cust:${eventTag}`,
        metadata: baseMetadata,
      })
    );
  }

  if (merchantNotice && ret.merchantOwner) {
    tasks.push(
      createSafeOrderNotification({
        userId: String(ret.merchantOwner),
        recipientRole: 'merchant',
        title: merchantNotice.title,
        message: merchantNotice.message,
        type: 'return',
        eventType: merchantNotice.eventType,
        orderId: String(ret.order),
        businessId: String(ret.business),
        eventKey: `ret:${ret._id}:merch:${eventTag}`,
        metadata: baseMetadata,
      })
    );
  }

  if (superAdminNotice) {
    const adminIds = await resolveSuperAdminIds();
    for (const adminId of adminIds) {
      tasks.push(
        createSafeOrderNotification({
          userId: adminId,
          recipientRole: 'superadmin',
          title: superAdminNotice.title,
          message: superAdminNotice.message,
          type: 'return',
          eventType: superAdminNotice.eventType,
          orderId: String(ret.order),
          businessId: String(ret.business),
          eventKey: `ret:${ret._id}:adm:${adminId}:${eventTag}`,
          metadata: baseMetadata,
        })
      );
    }
  }

  await Promise.allSettled(tasks);
}

async function resolveViewerForReturnRequest(
  returnIdRaw: unknown,
  actorId: string,
  actorRole: string
): Promise<{ doc: any; viewer: ReturnViewerRole; business?: any }> {
  const cleanId = typeof returnIdRaw === 'string' ? returnIdRaw.trim() : '';
  if (!VALID_ID_RE.test(cleanId)) {
    throw new ReturnDisputeError(400, 'Invalid return request ID format.', 'INVALID_RETURN_ID');
  }

  const doc = await ReturnRequest.findById(cleanId);
  if (!doc) {
    throw new ReturnDisputeError(404, 'Return request not found.', 'RETURN_REQUEST_NOT_FOUND');
  }

  if (isSuperAdminRole(actorRole)) {
    return { doc, viewer: 'superadmin' };
  }

  if (String(doc.customer) === String(actorId)) {
    return { doc, viewer: 'customer' };
  }

  if (isMerchantRole(actorRole)) {
    const ownedBusiness = await Business.findOne({
      _id: doc.business,
      owner: String(actorId),
      isDeleted: { $ne: true },
    })
      .select('_id name owner')
      .lean();
    if (ownedBusiness || String(doc.merchantOwner) === String(actorId)) {
      return { doc, viewer: 'merchant', business: ownedBusiness || undefined };
    }
  }

  throw new ReturnDisputeError(
    403,
    'Forbidden. You do not have access to this return request.',
    'FORBIDDEN_RETURN_ACCESS'
  );
}

export async function getCustomerReturnEligibleOrders(params: {
  actorId: string;
  actorRole: string;
}) {
  if (!params.actorId) {
    throw new ReturnDisputeError(401, 'Authentication required.', 'UNAUTHORIZED');
  }

  const [orders, settings] = await Promise.all([
    Order.find({
      customer: String(params.actorId),
      orderStatus: 'Completed',
    })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    getEffectivePlatformSettings(),
  ]);

  const platformReturnsEnabled = settings.marketplaceConfig.returnsEnabled !== false;
  const platformReturnWindowDays = settings.marketplaceConfig.defaultReturnWindowDays ?? 7;

  if (orders.length === 0) {
    return {
      orders: [],
      platformPolicy: {
        returnsEnabled: platformReturnsEnabled,
        defaultReturnWindowDays: platformReturnWindowDays,
      },
    };
  }

  const orderIds = orders.map((o: any) => String(o._id));
  const businessIds = Array.from(new Set(orders.map((o: any) => String(o.business)).filter(Boolean)));
  const productIds = Array.from(
    new Set(
      orders.flatMap((o: any) =>
        Array.isArray(o.items) ? o.items.map((i: any) => String(i.product || '')).filter(Boolean) : []
      )
    )
  );

  const [businesses, products, existingRequests] = await Promise.all([
    Business.find({ _id: { $in: businessIds } })
      .select('_id name policies')
      .lean(),
    Product.find({ _id: { $in: productIds } })
      .select('_id name images isReturnable returnWindowDays')
      .lean(),
    ReturnRequest.find({
      order: { $in: orderIds },
      status: { $nin: ['Rejected', 'Closed'] },
    }).lean(),
  ]);

  const businessMap = new Map(businesses.map((b: any) => [String(b._id), b]));
  const productMap = new Map(products.map((p: any) => [String(p._id), p]));
  const reqsByOrder = new Map<string, IReturnRequest[]>();
  for (const r of existingRequests) {
    const key = String(r.order);
    if (!reqsByOrder.has(key)) reqsByOrder.set(key, []);
    reqsByOrder.get(key)!.push(r as IReturnRequest);
  }

  const enriched = await Promise.all(
    orders.map((order: any) =>
      computeOrderEligibilitySnapshot({
        order,
        business: businessMap.get(String(order.business)) || null,
        productsMap: productMap,
        existingRequests: reqsByOrder.get(String(order._id)) || [],
        platformReturnsEnabled,
        platformReturnWindowDays,
      })
    )
  );

  return {
    orders: enriched,
    platformPolicy: {
      returnsEnabled: platformReturnsEnabled,
      defaultReturnWindowDays: platformReturnWindowDays,
    },
  };
}

export async function createCustomerReturnRequest(params: {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  orderId: unknown;
  items: unknown;
  reason: unknown;
  description: unknown;
  priority?: unknown;
  attachments?: unknown;
}) {
  const orderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!VALID_ID_RE.test(orderId)) {
    throw new ReturnDisputeError(400, 'Invalid orderId.', 'INVALID_ORDER_ID');
  }

  const reason = typeof params.reason === 'string' ? params.reason.trim() : '';
  if (!RETURN_REQUEST_REASONS.includes(reason as ReturnRequestReason)) {
    throw new ReturnDisputeError(
      400,
      `Reason must be one of: ${RETURN_REQUEST_REASONS.join(', ')}.`,
      'INVALID_RETURN_REASON'
    );
  }

  const description = sanitizeText(params.description, 3000, 'Return description', 10);

  let priority: ReturnRequestPriority = 'medium';
  if (params.priority !== undefined) {
    const rawPri = String(params.priority).trim().toLowerCase();
    if (rawPri === 'low' || rawPri === 'medium' || rawPri === 'high') {
      priority = rawPri;
    } else {
      throw new ReturnDisputeError(
        400,
        'Customers may set priority to low, medium, or high.',
        'INVALID_PRIORITY'
      );
    }
  }

  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new ReturnDisputeError(
      400,
      'At least one order item must be selected for return.',
      'ITEMS_REQUIRED'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new ReturnDisputeError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }
  if (String(order.customer) !== String(params.actorId)) {
    throw new ReturnDisputeError(
      403,
      'Forbidden. You can only request returns for your own orders.',
      'FORBIDDEN_ORDER_ACCESS'
    );
  }
  if (order.orderStatus !== 'Completed') {
    throw new ReturnDisputeError(
      400,
      `Returns are only permitted once an order is Completed / Delivered (current status: ${order.orderStatus}).`,
      'ORDER_NOT_DELIVERED'
    );
  }

  const [customerUser, business, settings, existingRequests] = await Promise.all([
    User.findById(params.actorId).select('_id name email').lean(),
    Business.findById(order.business).select('_id name owner policies').lean(),
    getEffectivePlatformSettings(),
    ReturnRequest.find({
      order: String(order._id),
      status: { $nin: ['Rejected', 'Closed'] },
    }).lean(),
  ]);

  if (!business) {
    throw new ReturnDisputeError(404, 'Associated store not found.', 'BUSINESS_NOT_FOUND');
  }

  const platformReturnsEnabled = settings.marketplaceConfig.returnsEnabled !== false;
  if (!platformReturnsEnabled) {
    throw new ReturnDisputeError(
      403,
      'Product returns are currently disabled in platform marketplace settings.',
      'RETURNS_DISABLED_PLATFORM'
    );
  }

  const productIds = Array.from(
    new Set((order.items || []).map((i: any) => String(i.product || '')).filter(Boolean))
  );
  const products = await Product.find({ _id: { $in: productIds } })
    .select('_id name images isReturnable returnWindowDays')
    .lean();
  const productsMap = new Map(products.map((p: any) => [String(p._id), p]));

  const eligibility = await computeOrderEligibilitySnapshot({
    order,
    business,
    productsMap,
    existingRequests: existingRequests as IReturnRequest[],
    platformReturnsEnabled,
    platformReturnWindowDays: settings.marketplaceConfig.defaultReturnWindowDays ?? 7,
  });

  const eligibleItemMap = new Map(
    eligibility.items.map((it) => [buildItemKey(it.product, it.variantId), it])
  );

  const selectedItems: IReturnRequestItem[] = [];
  const seenKeys = new Set<string>();
  let totalRequestedPaise = 0;

  for (const rawItem of params.items) {
    if (!rawItem || typeof rawItem !== 'object') {
      throw new ReturnDisputeError(400, 'Invalid return item entry.', 'INVALID_RETURN_ITEM');
    }
    const productId = String((rawItem as any).product || (rawItem as any).productId || '').trim();
    const variantId = (rawItem as any).variantId ? String((rawItem as any).variantId).trim() : null;
    const key = buildItemKey(productId, variantId);

    if (seenKeys.has(key)) {
      throw new ReturnDisputeError(
        400,
        'Duplicate item entries in the same return request payload are not allowed.',
        'DUPLICATE_ITEM_SELECTION'
      );
    }
    seenKeys.add(key);

    const eligibleInfo = eligibleItemMap.get(key);
    if (!eligibleInfo) {
      throw new ReturnDisputeError(
        400,
        'Selected product/variant does not belong to this order.',
        'ITEM_NOT_IN_ORDER'
      );
    }

    if (!eligibleInfo.eligible) {
      if (eligibleInfo.ineligibleReason === 'ALREADY_ACTIVE_RETURN') {
        throw new ReturnDisputeError(
          409,
          `An active return request (${eligibleInfo.activeRequestRef}) already exists for "${eligibleInfo.name}".`,
          'DUPLICATE_ACTIVE_RETURN_ITEM'
        );
      }
      if (eligibleInfo.ineligibleReason === 'RETURN_WINDOW_EXPIRED') {
        throw new ReturnDisputeError(
          400,
          `Return window (${eligibleInfo.returnWindowDays} days) has expired for "${eligibleInfo.name}".`,
          'RETURN_WINDOW_EXPIRED'
        );
      }
      if (eligibleInfo.ineligibleReason === 'ITEM_NOT_RETURNABLE') {
        throw new ReturnDisputeError(
          400,
          `"${eligibleInfo.name}" is marked non-returnable by policy.`,
          'ITEM_NOT_RETURNABLE'
        );
      }
      if (eligibleInfo.ineligibleReason === 'RETURNS_DISABLED_BUSINESS') {
        throw new ReturnDisputeError(
          403,
          'This business does not accept return requests under its store policy.',
          'RETURNS_DISABLED_BUSINESS'
        );
      }
      throw new ReturnDisputeError(
        400,
        `"${eligibleInfo.name}" is not eligible for return (${eligibleInfo.ineligibleReason}).`,
        eligibleInfo.ineligibleReason || 'ITEM_NOT_ELIGIBLE'
      );
    }

    const qty = Number((rawItem as any).quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > eligibleInfo.remainingReturnableQty) {
      throw new ReturnDisputeError(
        400,
        `Invalid return quantity for "${eligibleInfo.name}". Available quantity: ${eligibleInfo.remainingReturnableQty}.`,
        'INVALID_RETURN_QUANTITY'
      );
    }

    const itemPaise = toPaise(eligibleInfo.unitNetRefundEstimate) * qty;
    totalRequestedPaise += itemPaise;
    selectedItems.push({
      product: eligibleInfo.product,
      variantId: eligibleInfo.variantId,
      variantName: eligibleInfo.variantName,
      name: eligibleInfo.name,
      unitPrice: eligibleInfo.unitPrice,
      quantity: qty,
      requestedAmount: fromPaise(itemPaise),
      image: eligibleInfo.image,
    });
  }

  const paymentSummary = computeRefundBalanceSummary(order);
  const cappedEligiblePaise =
    order.paymentStatus === 'paid' && paymentSummary.availableToRequestPaise > 0
      ? Math.min(totalRequestedPaise, paymentSummary.availableToRequestPaise)
      : 0;
  const eligibleRefundAmount = fromPaise(cappedEligiblePaise);

  const merchantUser = await User.findById(business.owner).select('_id name').lean();
  const customerName = customerUser?.name || order.customerName || 'Customer';
  const merchantName = merchantUser?.name || 'Merchant';

  const attachments = validateAndBuildAttachments(params.attachments, {
    id: String(params.actorId),
    name: customerName,
    role: 'customer',
  });

  const now = new Date();
  const requestRef = generateReturnRef();

  const created = await ReturnRequest.create({
    requestRef,
    order: String(order._id),
    orderNumber: String(order.orderNumber || order._id),
    business: String(business._id),
    businessName: String(business.name || order.businessName || 'Store'),
    customer: String(order.customer),
    customerName,
    customerEmail: customerUser?.email || params.actorEmail || '',
    merchantOwner: String(business.owner),
    merchantName,
    items: selectedItems,
    reason: reason as ReturnRequestReason,
    description,
    priority,
    status: 'Requested',
    eligibleRefundAmount,
    approvedRefundAmount: null,
    refundedAmount: 0,
    attachments,
    messages: [
      {
        messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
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
        toStatus: 'Requested',
        changedBy: String(params.actorId),
        changedByName: customerName,
        changedByRole: 'customer',
        reason: `Return requested (${reason})`,
        timestamp: now,
      },
    ],
    lastActivityAt: now,
    version: 1,
  });

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'customer'),
    actorEmail: String(params.actorEmail || customerUser?.email || ''),
    action: 'return_request.created',
    targetType: 'return_request',
    targetId: String(created._id),
    details: {
      requestRef: created.requestRef,
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      businessId: String(business._id),
      reason,
      itemCount: selectedItems.length,
      eligibleRefundAmount,
    },
  });

  await dispatchReturnNotifications({
    ret: created,
    eventTag: 'created',
    merchantNotice: {
      title: `New Return Request ${created.requestRef}`,
      message: `${customerName} submitted a return request for Order #${created.orderNumber} (${reason}).`,
      eventType: 'return_requested',
    },
  });

  return serializeReturnRequestForViewer(created, 'customer', {
    orderPaymentSummary: buildOrderPaymentSummary(order),
  });
}

export async function listCustomerReturnRequests(params: {
  actorId: string;
  status?: unknown;
  reason?: unknown;
  q?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const page = parsePositiveInt(params.page, 1, 500);
  const limit = parsePositiveInt(params.limit, 15, 50);
  const query: Record<string, any> = { customer: String(params.actorId) };

  if (
    typeof params.status === 'string' &&
    RETURN_REQUEST_STATUSES.includes(params.status as ReturnRequestStatus)
  ) {
    query.status = params.status;
  }
  if (
    typeof params.reason === 'string' &&
    RETURN_REQUEST_REASONS.includes(params.reason as ReturnRequestReason)
  ) {
    query.reason = params.reason;
  }
  if (typeof params.q === 'string' && params.q.trim()) {
    const rx = new RegExp(escapeRegex(params.q.trim().slice(0, 80)), 'i');
    query.$or = [{ requestRef: rx }, { orderNumber: rx }, { businessName: rx }];
  }

  const [docs, total] = await Promise.all([
    ReturnRequest.find(query)
      .sort({ lastActivityAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ReturnRequest.countDocuments(query),
  ]);

  return {
    requests: docs.map((d) => serializeReturnRequestForViewer(d, 'customer')),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function listMerchantReturnRequests(params: {
  actorId: string;
  actorRole: string;
  businessId?: unknown;
  status?: unknown;
  reason?: unknown;
  q?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (!isMerchantRole(params.actorRole) && !isAdminRole(params.actorRole)) {
    throw new ReturnDisputeError(403, 'Forbidden. Merchant access required.', 'FORBIDDEN');
  }

  const businesses = await Business.find({
    owner: String(params.actorId),
    isDeleted: { $ne: true },
  })
    .select('_id name')
    .lean();

  const ownedIds = businesses.map((b: any) => String(b._id));
  if (ownedIds.length === 0) {
    return { requests: [], total: 0, page: 1, limit: 15, totalPages: 1, businesses: [] };
  }

  let targetBusinessIds = ownedIds;
  if (typeof params.businessId === 'string' && params.businessId.trim()) {
    const reqBid = params.businessId.trim();
    if (!ownedIds.includes(reqBid)) {
      throw new ReturnDisputeError(
        403,
        'Forbidden. You do not own this business.',
        'FORBIDDEN_BUSINESS_ACCESS'
      );
    }
    targetBusinessIds = [reqBid];
  }

  const page = parsePositiveInt(params.page, 1, 500);
  const limit = parsePositiveInt(params.limit, 15, 50);
  const query: Record<string, any> = { business: { $in: targetBusinessIds } };

  if (
    typeof params.status === 'string' &&
    RETURN_REQUEST_STATUSES.includes(params.status as ReturnRequestStatus)
  ) {
    query.status = params.status;
  }
  if (
    typeof params.reason === 'string' &&
    RETURN_REQUEST_REASONS.includes(params.reason as ReturnRequestReason)
  ) {
    query.reason = params.reason;
  }
  const dateFilter = buildDateRangeFilter(params);
  if (dateFilter) {
    query.createdAt = dateFilter;
  }
  if (typeof params.q === 'string' && params.q.trim()) {
    const rx = new RegExp(escapeRegex(params.q.trim().slice(0, 80)), 'i');
    query.$or = [{ requestRef: rx }, { orderNumber: rx }, { customerName: rx }];
  }

  const [docs, total] = await Promise.all([
    ReturnRequest.find(query)
      .sort({ lastActivityAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ReturnRequest.countDocuments(query),
  ]);

  return {
    requests: docs.map((d) => serializeReturnRequestForViewer(d, 'merchant')),
    businesses: businesses.map((b: any) => ({ _id: String(b._id), name: b.name })),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function listSuperAdminReturnRequests(params: {
  actorId: string;
  actorRole: string;
  status?: unknown;
  reason?: unknown;
  priority?: unknown;
  disputeOnly?: unknown;
  q?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new ReturnDisputeError(403, 'Forbidden. SuperAdmin access required.', 'FORBIDDEN');
  }

  const page = parsePositiveInt(params.page, 1, 500);
  const limit = parsePositiveInt(params.limit, 20, 100);
  const query: Record<string, any> = {};

  if (
    typeof params.status === 'string' &&
    RETURN_REQUEST_STATUSES.includes(params.status as ReturnRequestStatus)
  ) {
    query.status = params.status;
  }
  if (
    typeof params.reason === 'string' &&
    RETURN_REQUEST_REASONS.includes(params.reason as ReturnRequestReason)
  ) {
    query.reason = params.reason;
  }
  if (
    typeof params.priority === 'string' &&
    RETURN_REQUEST_PRIORITIES.includes(params.priority as ReturnRequestPriority)
  ) {
    query.priority = params.priority;
  }
  if (params.disputeOnly === 'true' || params.disputeOnly === true) {
    query.$or = [{ disputeRaised: true }, { status: 'Under Dispute Review' }];
  }
  const dateFilter = buildDateRangeFilter(params);
  if (dateFilter) {
    query.createdAt = dateFilter;
  }
  if (typeof params.q === 'string' && params.q.trim()) {
    const rx = new RegExp(escapeRegex(params.q.trim().slice(0, 80)), 'i');
    const searchOr = [
      { requestRef: rx },
      { order: rx },
      { orderNumber: rx },
      { customerName: rx },
      { merchantName: rx },
      { businessName: rx },
      { linkedDisputeNumber: rx },
    ];
    if (query.$or) {
      query.$and = [{ $or: query.$or }, { $or: searchOr }];
      delete query.$or;
    } else {
      query.$or = searchOr;
    }
  }

  const [docs, total, allCounts] = await Promise.all([
    ReturnRequest.find(query)
      .sort({ lastActivityAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ReturnRequest.countDocuments(query),
    ReturnRequest.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          disputes: { $sum: { $cond: ['$disputeRaised', 1, 0] } },
        },
      },
    ]),
  ]);

  const countMap = new Map<string, number>();
  let totalAll = 0;
  let escalatedDisputes = 0;
  for (const row of allCounts) {
    countMap.set(String(row._id), Number(row.count || 0));
    totalAll += Number(row.count || 0);
    escalatedDisputes += Number(row.disputes || 0);
  }

  return {
    requests: docs.map((d) => serializeReturnRequestForViewer(d, 'superadmin')),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    stats: {
      total: totalAll,
      requested: countMap.get('Requested') || 0,
      underMerchantReview: countMap.get('Under Merchant Review') || 0,
      awaitingInfo: countMap.get('Awaiting Customer Information') || 0,
      approved: countMap.get('Approved') || 0,
      inTransit: countMap.get('Return In Transit') || 0,
      returnedToMerchant: countMap.get('Returned to Merchant') || 0,
      underDispute: countMap.get('Under Dispute Review') || 0,
      refundProcessing: countMap.get('Refund Processing') || 0,
      refunded: countMap.get('Refunded') || 0,
      rejected: countMap.get('Rejected') || 0,
      closed: countMap.get('Closed') || 0,
      escalatedDisputes,
    },
  };
}

export async function getReturnRequestDetailAuthorized(params: {
  returnId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { doc, viewer } = await resolveViewerForReturnRequest(
    params.returnId,
    params.actorId,
    params.actorRole
  );

  const [order, linkedDispute] = await Promise.all([
    Order.findById(doc.order).lean(),
    doc.linkedDisputeId
      ? Dispute.findById(doc.linkedDisputeId)
          .select('_id disputeNumber status priority resolutionOutcome resolvedAt')
          .lean()
      : Promise.resolve(null),
  ]);

  const orderPaymentSummary = order ? buildOrderPaymentSummary(order) : null;
  const disputeSummary = linkedDispute
    ? {
        _id: String(linkedDispute._id),
        disputeNumber: linkedDispute.disputeNumber,
        status: linkedDispute.status,
        priority: linkedDispute.priority,
        resolutionOutcome: linkedDispute.resolutionOutcome || 'none',
        resolvedAt: linkedDispute.resolvedAt || null,
      }
    : null;

  return serializeReturnRequestForViewer(doc, viewer, {
    orderPaymentSummary,
    linkedDispute: disputeSummary,
  });
}

export async function getReturnAttachmentAuthorized(params: {
  returnId: unknown;
  attachmentId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { doc } = await resolveViewerForReturnRequest(
    params.returnId,
    params.actorId,
    params.actorRole
  );
  const attId = typeof params.attachmentId === 'string' ? params.attachmentId.trim() : '';
  const attachment = (doc.attachments || []).find((a: any) => a.attachmentId === attId);
  if (!attachment || !attachment.storageData) {
    throw new ReturnDisputeError(404, 'Return evidence file not found.', 'ATTACHMENT_NOT_FOUND');
  }

  const buffer = await resolvePrivateAttachmentBuffer(attachment.storageData);
  if (!buffer) {
    throw new ReturnDisputeError(500, 'Stored return evidence payload is corrupted.', 'ATTACHMENT_CORRUPTED');
  }

  return {
    fileName: attachment.fileName || 'evidence',
    mimeType: attachment.mimeType || 'application/octet-stream',
    sizeBytes: buffer.length,
    buffer,
  };
}

export async function customerRespondOrUpdateReturn(params: {
  returnId: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  action: unknown;
  message?: unknown;
  trackingNote?: unknown;
  reason?: unknown;
  attachments?: unknown;
}) {
  const { doc, viewer } = await resolveViewerForReturnRequest(
    params.returnId,
    params.actorId,
    params.actorRole
  );
  if (viewer !== 'customer') {
    throw new ReturnDisputeError(
      403,
      'Forbidden. Only the customer who opened this return may perform this action.',
      'FORBIDDEN_CUSTOMER_ACTION'
    );
  }

  const action = String(params.action || '').trim();
  const allowedActions = ['respond_info', 'mark_in_transit', 'open_dispute', 'add_message', 'close'];
  if (!allowedActions.includes(action)) {
    throw new ReturnDisputeError(400, `Unsupported customer action: ${action}.`, 'INVALID_ACTION');
  }

  const customerUser = await User.findById(params.actorId).select('_id name email').lean();
  const actorName = customerUser?.name || doc.customerName || 'Customer';
  const now = new Date();
  const attachments = validateAndBuildAttachments(
    params.attachments,
    { id: String(params.actorId), name: actorName, role: 'customer' },
    (doc.attachments || []).length
  );

  const prevStatus = doc.status as ReturnRequestStatus;
  let nextStatus: ReturnRequestStatus = prevStatus;
  let historyReason = '';
  let eventTag = '';

  if (action === 'add_message' || action === 'respond_info') {
    if (action === 'respond_info' && prevStatus !== 'Awaiting Customer Information') {
      throw new ReturnDisputeError(
        400,
        'Information response is only allowed when additional information was requested.',
        'INVALID_TRANSITION'
      );
    }
    if (
      prevStatus === 'Closed' ||
      prevStatus === 'Refunded' ||
      prevStatus === 'Refund Processing'
    ) {
      throw new ReturnDisputeError(
        400,
        `Cannot reply once return status is "${prevStatus}".`,
        'RETURN_FINALIZED'
      );
    }
    const cleanMsg = sanitizeText(params.message, 2000, 'Message', attachments.length > 0 ? 0 : 2);
    const bodyText = cleanMsg || `Uploaded ${attachments.length} supporting file(s).`;

    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'customer',
      body: bodyText,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);

    if (prevStatus === 'Awaiting Customer Information') {
      const requestedByAdmin =
        doc.infoRequestedByRole === 'superadmin' ||
        doc.infoRequestedByRole === 'admin' ||
        doc.disputeRaised;
      nextStatus = requestedByAdmin ? 'Under Dispute Review' : 'Under Merchant Review';
      doc.status = nextStatus;
      doc.customerLastRespondedAt = now;
      historyReason = 'Customer provided requested information';
      eventTag = `cust_info_${doc.messages.length}`;
    } else {
      doc.customerLastRespondedAt = now;
      eventTag = `cust_msg_${doc.messages.length}`;
    }
  } else if (action === 'mark_in_transit') {
    if (prevStatus !== 'Approved') {
      throw new ReturnDisputeError(
        400,
        'Return can only be marked In Transit once Approved by the merchant or SuperAdmin.',
        'INVALID_TRANSITION'
      );
    }
    const note = sanitizeText(params.trackingNote || params.message || 'Handed over / shipped back', 500, 'Tracking note');
    nextStatus = 'Return In Transit';
    doc.status = nextStatus;
    doc.returnTrackingNote = note;
    doc.inTransitAt = now;
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'customer',
      body: `Return marked In Transit: ${note}`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    historyReason = note;
    eventTag = 'in_transit';
  } else if (action === 'open_dispute') {
    if (
      prevStatus === 'Under Dispute Review' ||
      prevStatus === 'Refund Processing' ||
      prevStatus === 'Refunded' ||
      prevStatus === 'Closed'
    ) {
      throw new ReturnDisputeError(
        400,
        `Cannot open a dispute when return status is "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const disputeReason = sanitizeText(params.reason || params.message, 1500, 'Dispute reason', 8);
    nextStatus = 'Under Dispute Review';
    doc.status = nextStatus;
    doc.disputeRaised = true;
    doc.disputeReason = disputeReason;
    doc.disputedBy = String(params.actorId);
    doc.disputedAt = now;
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'customer',
      body: `Escalated return to Platform Dispute Review: ${disputeReason}`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);

    // Create or link Dispute document cleanly for integrated SuperAdmin Dispute console
    if (!doc.linkedDisputeId) {
      const order = await Order.findById(doc.order).lean();
      const mappedCategory = mapReasonToDisputeCategory(doc.reason as ReturnRequestReason);
      const disputeNumber = generateDisputeNumber();
      let linkedDispute: any = null;
      try {
        linkedDispute = await Dispute.create({
          disputeNumber,
          orderId: String(doc.order),
          orderNumber: String(doc.orderNumber),
          paymentReference:
            order?.paymentGateway?.providerPaymentId || order?.paymentReference || null,
          paymentMethod: order?.paymentMethod || null,
          paymentStatusAtFiling: order?.paymentStatus || null,
          orderTotalAtFiling: Number(order?.totalAmount || 0),
          business: String(doc.business),
          businessName: doc.businessName,
          merchantOwner: String(doc.merchantOwner),
          merchantName: doc.merchantName,
          customer: String(doc.customer),
          customerName: doc.customerName,
          customerEmail: doc.customerEmail || '',
          openedBy: String(params.actorId),
          openedByRole: 'customer',
          category: mappedCategory,
          subject: `Return Dispute ${doc.requestRef}: ${doc.reason}`,
          description: disputeReason,
          status: 'open',
          priority: doc.priority || 'high',
          messages: [
            {
              messageId: `dmsg_${crypto.randomBytes(6).toString('hex')}`,
              senderId: String(params.actorId),
              senderName: actorName,
              senderRole: 'customer',
              body: `Linked Return Request ${doc.requestRef}: ${disputeReason}`,
              createdAt: now,
            },
          ],
          statusHistory: [
            {
              fromStatus: null,
              toStatus: 'open',
              changedBy: String(params.actorId),
              changedByName: actorName,
              changedByRole: 'customer',
              reason: `Escalated from return request ${doc.requestRef}`,
              timestamp: now,
            },
          ],
          lastActivityAt: now,
          version: 1,
        });
      } catch (err: any) {
        if (err?.code === 11000) {
          linkedDispute = await Dispute.findOne({
            orderId: String(doc.order),
            category: mappedCategory,
            status: { $in: ACTIVE_DISPUTE_STATUSES },
          });
          if (linkedDispute) {
            linkedDispute.messages.push({
              messageId: `dmsg_${crypto.randomBytes(6).toString('hex')}`,
              senderId: String(params.actorId),
              senderName: actorName,
              senderRole: 'customer',
              body: `Return Request ${doc.requestRef} escalated into dispute: ${disputeReason}`,
              createdAt: now,
            });
            linkedDispute.lastActivityAt = now;
            await linkedDispute.save();
          }
        }
      }

      if (linkedDispute) {
        doc.linkedDisputeId = String(linkedDispute._id);
        doc.linkedDisputeNumber = String(linkedDispute.disputeNumber);
      }
    }

    historyReason = `Dispute opened: ${disputeReason.slice(0, 200)}`;
    eventTag = 'dispute_opened';
  } else if (action === 'close') {
    if (
      !['Requested', 'Under Merchant Review', 'Awaiting Customer Information', 'Rejected'].includes(
        prevStatus
      )
    ) {
      throw new ReturnDisputeError(
        400,
        `Return request cannot be withdrawn while in status "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const reason = sanitizeText(params.reason || 'Withdrawn by customer', 500, 'Close reason');
    nextStatus = 'Closed';
    doc.status = nextStatus;
    doc.closedBy = String(params.actorId);
    doc.closedAt = now;
    doc.closedReason = reason;
    historyReason = reason;
    eventTag = 'closed_customer';
  }

  if (nextStatus !== prevStatus) {
    doc.statusHistory.push({
      fromStatus: prevStatus,
      toStatus: nextStatus,
      changedBy: String(params.actorId),
      changedByName: actorName,
      changedByRole: 'customer',
      reason: historyReason,
      timestamp: now,
    } as IReturnStatusHistoryEntry);
  }
  doc.lastActivityAt = now;
  doc.version = Number(doc.version || 1) + 1;

  await doc.save();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: 'customer',
    actorEmail: String(params.actorEmail || customerUser?.email || ''),
    action: `return_request.${action}`,
    targetType: 'return_request',
    targetId: String(doc._id),
    details: {
      requestRef: doc.requestRef,
      orderId: String(doc.order),
      previousStatus: prevStatus,
      newStatus: nextStatus,
      linkedDisputeNumber: doc.linkedDisputeNumber || null,
    },
  });

  if (action === 'open_dispute') {
    await dispatchReturnNotifications({
      ret: doc,
      eventTag,
      merchantNotice: {
        title: `Return Dispute Escalated: ${doc.requestRef}`,
        message: `${actorName} escalated return ${doc.requestRef} (Order #${doc.orderNumber}) to SuperAdmin dispute review.`,
        eventType: 'return_disputed',
      },
      superAdminNotice: {
        title: `Return Dispute Opened: ${doc.requestRef}`,
        message: `${actorName} escalated return ${doc.requestRef} for Order #${doc.orderNumber} (${doc.businessName}). Review required.`,
        eventType: 'return_disputed',
      },
    });
  } else {
    await dispatchReturnNotifications({
      ret: doc,
      eventTag,
      merchantNotice: {
        title: `Return Update: ${doc.requestRef}`,
        message: `${actorName} updated return ${doc.requestRef} (Order #${doc.orderNumber}): ${nextStatus}.`,
        eventType: 'return_customer_update',
      },
      ...(doc.disputeRaised && doc.assignedAdmin
        ? {
            superAdminNotice: {
              title: `Disputed Return Updated: ${doc.requestRef}`,
              message: `${actorName} responded on disputed return ${doc.requestRef} (Order #${doc.orderNumber}).`,
              eventType: 'return_customer_update',
            },
          }
        : {}),
    });
  }

  return getReturnRequestDetailAuthorized({
    returnId: String(doc._id),
    actorId: params.actorId,
    actorRole: params.actorRole,
  });
}

export async function merchantReviewReturnRequest(params: {
  returnId: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  action: unknown;
  reason?: unknown;
  note?: unknown;
  message?: unknown;
  trackingNote?: unknown;
  attachments?: unknown;
}) {
  const { doc, viewer } = await resolveViewerForReturnRequest(
    params.returnId,
    params.actorId,
    params.actorRole
  );
  if (viewer !== 'merchant') {
    throw new ReturnDisputeError(
      403,
      'Forbidden. Only the store merchant owning this order can perform this merchant review.',
      'FORBIDDEN_MERCHANT_ACTION'
    );
  }

  const action = String(params.action || '').trim();
  const allowedActions = [
    'start_review',
    'request_info',
    'approve',
    'reject',
    'confirm_received',
    'add_message',
  ];
  if (!allowedActions.includes(action)) {
    throw new ReturnDisputeError(400, `Unsupported merchant action: ${action}.`, 'INVALID_ACTION');
  }

  const merchantUser = await User.findById(params.actorId).select('_id name email').lean();
  const actorName = merchantUser?.name || doc.merchantName || 'Merchant';
  const now = new Date();
  const attachments = validateAndBuildAttachments(
    params.attachments,
    { id: String(params.actorId), name: actorName, role: 'merchant' },
    (doc.attachments || []).length
  );

  const prevStatus = doc.status as ReturnRequestStatus;
  let nextStatus: ReturnRequestStatus = prevStatus;
  let historyReason = '';
  let historyNote = '';
  let eventTag = '';
  let customerTitle = '';
  let customerMessage = '';
  let customerEventType = 'return_merchant_update';
  let notifyAdminsOnReceipt = false;

  if (action === 'start_review') {
    if (prevStatus !== 'Requested') {
      throw new ReturnDisputeError(
        400,
        `Return can only move to Under Merchant Review from Requested (current: ${prevStatus}).`,
        'INVALID_TRANSITION'
      );
    }
    nextStatus = 'Under Merchant Review';
    doc.status = nextStatus;
    historyReason = 'Merchant began reviewing return request';
    eventTag = 'merchant_review';
    customerTitle = `Return Under Review: ${doc.requestRef}`;
    customerMessage = `${doc.businessName} is reviewing your return request ${doc.requestRef} for Order #${doc.orderNumber}.`;
  } else if (action === 'request_info') {
    if (!['Requested', 'Under Merchant Review', 'Returned to Merchant'].includes(prevStatus)) {
      throw new ReturnDisputeError(
        400,
        `Cannot request additional information from status "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const infoMsg = sanitizeText(params.message || params.reason, 1500, 'Information request', 5);
    nextStatus = 'Awaiting Customer Information';
    doc.status = nextStatus;
    doc.infoRequestedByRole = 'merchant';
    doc.infoRequestMessage = infoMsg;
    doc.infoRequestedAt = now;
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'merchant',
      body: `Additional information requested: ${infoMsg}`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    historyReason = infoMsg.slice(0, 200);
    eventTag = `merchant_req_info_${doc.messages.length}`;
    customerTitle = `Info Requested for Return ${doc.requestRef}`;
    customerMessage = `${doc.businessName} requested details on return ${doc.requestRef}: ${infoMsg.slice(0, 140)}`;
    customerEventType = 'return_info_requested';
  } else if (action === 'approve') {
    if (!['Requested', 'Under Merchant Review', 'Awaiting Customer Information'].includes(prevStatus)) {
      throw new ReturnDisputeError(
        400,
        `Cannot approve return request from status "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const note = sanitizeText(params.note || params.trackingNote || params.message || '', 800, 'Approval instructions');
    nextStatus = 'Approved';
    doc.status = nextStatus;
    if (note) {
      doc.returnTrackingNote = note;
      doc.messages.push({
        messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
        senderId: String(params.actorId),
        senderName: actorName,
        senderRole: 'merchant',
        body: `Return approved by merchant: ${note}`,
        attachmentIds: attachments.map((a) => a.attachmentId),
        createdAt: now,
      } as IReturnMessage);
    }
    if (attachments.length > 0) doc.attachments.push(...attachments);
    // CRITICAL: Approving return NEVER marks order paymentStatus = 'refunded' or settled!
    historyReason = 'Merchant approved return request (awaiting return / verified refund settlement)';
    historyNote = note;
    eventTag = 'merchant_approved';
    customerTitle = `Return Approved: ${doc.requestRef}`;
    customerMessage = `${doc.businessName} approved your return request ${doc.requestRef} for Order #${doc.orderNumber}.`;
    customerEventType = 'return_approved';
  } else if (action === 'reject') {
    if (
      ![
        'Requested',
        'Under Merchant Review',
        'Awaiting Customer Information',
        'Returned to Merchant',
      ].includes(prevStatus)
    ) {
      throw new ReturnDisputeError(
        400,
        `Cannot reject return request from status "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const rejectionReason = sanitizeText(params.reason || params.message, 1500, 'Rejection reason', 5);
    nextStatus = 'Rejected';
    doc.status = nextStatus;
    doc.rejectionReason = rejectionReason;
    doc.rejectedBy = String(params.actorId);
    doc.rejectedByName = actorName;
    doc.rejectedByRole = 'merchant';
    doc.rejectedAt = now;
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'merchant',
      body: `Return rejected by merchant: ${rejectionReason}`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    historyReason = rejectionReason;
    eventTag = 'merchant_rejected';
    customerTitle = `Return Rejected: ${doc.requestRef}`;
    customerMessage = `${doc.businessName} rejected return ${doc.requestRef} (${rejectionReason.slice(0, 120)}). You can open a dispute if you disagree.`;
    customerEventType = 'return_rejected';
  } else if (action === 'confirm_received') {
    if (!['Approved', 'Return In Transit'].includes(prevStatus)) {
      throw new ReturnDisputeError(
        400,
        'Returned item receipt can only be confirmed when return status is Approved or Return In Transit.',
        'INVALID_TRANSITION'
      );
    }
    const conditionNote = sanitizeText(
      params.note || params.message || 'Returned item received and inspected by store.',
      800,
      'Inspection note'
    );
    nextStatus = 'Returned to Merchant';
    doc.status = nextStatus;
    doc.receivedByMerchantAt = now;
    doc.receivedByMerchantId = String(params.actorId);
    doc.receivedByMerchantName = actorName;
    doc.receivedConditionNote = conditionNote;
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'merchant',
      body: `Merchant confirmed returned item receipt: ${conditionNote}`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    historyReason = conditionNote;
    eventTag = 'returned_to_merchant';
    customerTitle = `Returned Item Received: ${doc.requestRef}`;
    customerMessage = `${doc.businessName} confirmed receipt of returned item(s) for ${doc.requestRef}. Eligible refund processing can now proceed.`;
    customerEventType = 'return_received_by_merchant';
    notifyAdminsOnReceipt = true;
  } else if (action === 'add_message') {
    if (['Closed', 'Refunded'].includes(prevStatus)) {
      throw new ReturnDisputeError(
        400,
        `Cannot send messages once return status is "${prevStatus}".`,
        'RETURN_FINALIZED'
      );
    }
    const bodyText = sanitizeText(
      params.message,
      2000,
      'Message',
      attachments.length > 0 ? 0 : 2
    );
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'merchant',
      body: bodyText || `Uploaded ${attachments.length} evidence file(s).`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    eventTag = `merch_msg_${doc.messages.length}`;
    customerTitle = `Merchant Reply on Return ${doc.requestRef}`;
    customerMessage = `${doc.businessName} replied on return ${doc.requestRef}: ${(bodyText || 'Attached evidence').slice(0, 120)}`;
  }

  if (nextStatus !== prevStatus) {
    doc.statusHistory.push({
      fromStatus: prevStatus,
      toStatus: nextStatus,
      changedBy: String(params.actorId),
      changedByName: actorName,
      changedByRole: 'merchant',
      reason: historyReason,
      note: historyNote,
      timestamp: now,
    } as IReturnStatusHistoryEntry);
  }
  doc.lastActivityAt = now;
  doc.version = Number(doc.version || 1) + 1;

  await doc.save();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole || 'business_owner'),
    actorEmail: String(params.actorEmail || merchantUser?.email || ''),
    action: `return_request.merchant_${action}`,
    targetType: 'return_request',
    targetId: String(doc._id),
    details: {
      requestRef: doc.requestRef,
      orderId: String(doc.order),
      previousStatus: prevStatus,
      newStatus: nextStatus,
      reason: historyReason || undefined,
    },
  });

  await dispatchReturnNotifications({
    ret: doc,
    eventTag,
    customerNotice: {
      title: customerTitle,
      message: customerMessage,
      eventType: customerEventType,
    },
    ...(notifyAdminsOnReceipt
      ? {
          superAdminNotice: {
            title: `Return Received by Merchant: ${doc.requestRef}`,
            message: `${doc.businessName} confirmed returned item receipt for ${doc.requestRef} (Order #${doc.orderNumber}). Ready for verified refund payout if applicable.`,
            eventType: 'return_received_by_merchant',
          },
        }
      : {}),
  });

  return getReturnRequestDetailAuthorized({
    returnId: String(doc._id),
    actorId: params.actorId,
    actorRole: params.actorRole,
  });
}

async function applySyncedReturnStateFromRefund(params: {
  doc: any;
  order: any;
  refund: any;
  actorId: string;
  actorName: string;
  actorRole: string;
  eventSource: string;
}) {
  const { doc, order, refund, actorId, actorName, actorRole, eventSource } = params;
  const prevStatus = doc.status as ReturnRequestStatus;
  const now = new Date();
  let changed = false;
  let eventTag = '';
  let notifyCustomer: { title: string; message: string; eventType: string } | null = null;
  let notifyMerchant: { title: string; message: string; eventType: string } | null = null;
  let notifyAdmin: { title: string; message: string; eventType: string } | null = null;

  if (isRefundCompletedStatus(refund.status)) {
    const settledAmt = Number(
      refund.refundedAmount ?? refund.approvedAmount ?? refund.requestedAmount ?? 0
    );
    if (prevStatus !== 'Refunded') {
      doc.status = 'Refunded';
      doc.refundedAmount = settledAmt;
      doc.approvedRefundAmount = Number(refund.approvedAmount ?? settledAmt);
      doc.linkedRefundId = String(refund.refundId || doc.linkedRefundId || '');
      doc.linkedRefundReference = String(refund.refundReference || doc.linkedRefundReference || '');
      if (!doc.resolvedAt) {
        doc.resolvedBy = actorId;
        doc.resolvedByName = actorName;
        doc.resolvedAt = now;
        if (doc.resolutionOutcome === 'none') {
          doc.resolutionOutcome =
            settledAmt >= Number(order.totalAmount || settledAmt)
              ? 'approved_refund'
              : 'partial_refund';
        }
      }
      doc.statusHistory.push({
        fromStatus: prevStatus,
        toStatus: 'Refunded',
        changedBy: actorId,
        changedByName: actorName,
        changedByRole: actorRole,
        reason: `Verified refund settled via ${eventSource} (Ref: ${refund.providerRefundReference || refund.refundReference})`,
        timestamp: now,
      } as IReturnStatusHistoryEntry);
      changed = true;
      eventTag = `refund_settled_${refund.refundId || 'ref'}`;
      notifyCustomer = {
        title: `Refund Completed for Return ${doc.requestRef}`,
        message: `Your verified refund of ₹${settledAmt.toFixed(2)} for return ${doc.requestRef} (Order #${doc.orderNumber}) has settled.`,
        eventType: 'return_refunded',
      };
      notifyMerchant = {
        title: `Return Refund Settled: ${doc.requestRef}`,
        message: `Verified refund of ₹${settledAmt.toFixed(2)} settled for return ${doc.requestRef} (Order #${doc.orderNumber}).`,
        eventType: 'return_refunded',
      };
    }
  } else if (isRefundInFlightStatus(refund.status)) {
    if (prevStatus !== 'Refund Processing' && prevStatus !== 'Refunded') {
      doc.status = 'Refund Processing';
      doc.approvedRefundAmount = Number(
        refund.approvedAmount ?? refund.requestedAmount ?? doc.eligibleRefundAmount
      );
      doc.linkedRefundId = String(refund.refundId || doc.linkedRefundId || '');
      doc.linkedRefundReference = String(refund.refundReference || doc.linkedRefundReference || '');
      doc.statusHistory.push({
        fromStatus: prevStatus,
        toStatus: 'Refund Processing',
        changedBy: actorId,
        changedByName: actorName,
        changedByRole: actorRole,
        reason: `Gateway refund initiated (${refund.status}) via ${eventSource}`,
        timestamp: now,
      } as IReturnStatusHistoryEntry);
      changed = true;
      eventTag = `refund_processing_${refund.refundId || 'ref'}`;
      notifyCustomer = {
        title: `Refund Processing for Return ${doc.requestRef}`,
        message: `Your ₹${Number(doc.approvedRefundAmount || 0).toFixed(2)} refund (${refund.refundReference}) for return ${doc.requestRef} is processing with the payment provider.`,
        eventType: 'return_refund_processing',
      };
    }
  } else if (refund.status === 'Failed') {
    const revertStatus: ReturnRequestStatus = doc.disputeRaised
      ? 'Under Dispute Review'
      : doc.receivedByMerchantAt
        ? 'Returned to Merchant'
        : 'Under Dispute Review';
    if (prevStatus === 'Refund Processing' || prevStatus !== revertStatus) {
      doc.status = revertStatus;
      doc.statusHistory.push({
        fromStatus: prevStatus,
        toStatus: revertStatus,
        changedBy: actorId,
        changedByName: actorName,
        changedByRole: actorRole,
        reason: `Refund failed via ${eventSource}: ${refund.failureReason || 'Provider refund failed'}`,
        timestamp: now,
      } as IReturnStatusHistoryEntry);
      changed = true;
      eventTag = `refund_failed_${Date.now()}`;
      notifyCustomer = {
        title: `Return Refund Issue: ${doc.requestRef}`,
        message: `Refund processing for return ${doc.requestRef} failed (${refund.failureReason || 'gateway error'}). SuperAdmin review is active to retry cleanly.`,
        eventType: 'return_refund_failed',
      };
      notifyAdmin = {
        title: `Return Refund Failed: ${doc.requestRef}`,
        message: `Gateway refund ${refund.refundReference} for return ${doc.requestRef} failed (${refund.failureReason || 'error'}). Retry or review required.`,
        eventType: 'return_refund_failed',
      };
    }
  }

  if (changed) {
    doc.lastActivityAt = now;
    doc.version = Number(doc.version || 1) + 1;
    await doc.save();

    await dispatchReturnNotifications({
      ret: doc,
      eventTag,
      customerNotice: notifyCustomer,
      merchantNotice: notifyMerchant,
      superAdminNotice: notifyAdmin,
    });
  }

  return doc;
}

export async function syncLinkedReturnRequestsForOrderRefund(params: {
  order: any;
  refund: any;
  actorId?: string;
  actorName?: string;
  actorRole?: string;
  eventSource?: string;
}) {
  const { order, refund } = params;
  if (!order || !refund) return;

  const queryOr: Record<string, any>[] = [];
  if (refund.refundId) queryOr.push({ linkedRefundId: String(refund.refundId) });
  if (refund.refundReference) queryOr.push({ linkedRefundReference: String(refund.refundReference) });
  if (queryOr.length === 0) return;

  const linkedReturns = await ReturnRequest.find({
    order: String(order._id),
    $or: queryOr,
  });

  for (const retDoc of linkedReturns) {
    await applySyncedReturnStateFromRefund({
      doc: retDoc,
      order,
      refund,
      actorId: params.actorId || 'system',
      actorName: params.actorName || 'Payment Gateway',
      actorRole: params.actorRole || 'system',
      eventSource: params.eventSource || 'gateway_sync',
    });
  }
}

async function syncLinkedDisputeRecordIfPresent(params: {
  ret: any;
  outcome: ReturnResolutionOutcome;
  reason: string;
  actorId: string;
  actorName: string;
  actorRole: string;
}) {
  if (!params.ret.linkedDisputeId) return;
  try {
    const dispute = await Dispute.findById(params.ret.linkedDisputeId);
    if (!dispute || ['resolved', 'rejected', 'closed'].includes(dispute.status)) return;

    const now = new Date();
    const mappedDisputeStatus =
      params.outcome === 'rejected' || params.outcome === 'favor_merchant'
        ? 'rejected'
        : 'resolved';
    const mappedDisputeOutcome =
      params.outcome === 'approved_refund' ||
      params.outcome === 'partial_refund' ||
      params.outcome === 'return_and_refund'
        ? 'refund_initiated'
        : params.outcome === 'favor_customer'
          ? 'favor_customer'
          : params.outcome === 'favor_merchant'
            ? 'favor_merchant'
            : params.outcome === 'rejected'
              ? 'rejected'
              : 'no_action_needed';

    const prevDisputeStatus = dispute.status;
    dispute.status = mappedDisputeStatus;
    dispute.resolutionOutcome = mappedDisputeOutcome as any;
    dispute.resolutionReason = params.reason;
    dispute.resolvedBy = params.actorId;
    dispute.resolvedByName = params.actorName;
    dispute.resolvedAt = now;
    if (params.ret.linkedRefundId) dispute.linkedRefundId = params.ret.linkedRefundId;
    if (params.ret.linkedRefundReference) {
      dispute.linkedRefundReference = params.ret.linkedRefundReference;
    }
    dispute.statusHistory.push({
      fromStatus: prevDisputeStatus,
      toStatus: mappedDisputeStatus,
      changedBy: params.actorId,
      changedByName: params.actorName,
      changedByRole: params.actorRole,
      reason: `Synchronized from Return ${params.ret.requestRef}: ${params.reason}`,
      timestamp: now,
    });
    dispute.lastActivityAt = now;
    await dispute.save();
  } catch (err) {
    console.warn('[ReturnDispute Warning] Unable to sync linked Dispute record:', err);
  }
}

export async function superAdminInterveneReturnRequest(params: {
  returnId: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  action: unknown;
  priority?: unknown;
  assignedAdminId?: unknown;
  note?: unknown;
  message?: unknown;
  outcome?: unknown;
  reason?: unknown;
  approvedRefundAmount?: unknown;
  executeRefund?: unknown;
  manualOfflineConfirmed?: unknown;
  manualRefundReference?: unknown;
  retry?: unknown;
  attachments?: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new ReturnDisputeError(
      403,
      'Forbidden. SuperAdmin authorization is required for returns & disputes intervention.',
      'FORBIDDEN_SUPERADMIN_ONLY'
    );
  }

  const { doc } = await resolveViewerForReturnRequest(
    params.returnId,
    params.actorId,
    params.actorRole
  );
  const action = String(params.action || '').trim();
  const allowedActions = [
    'assign_admin',
    'update_priority',
    'add_internal_note',
    'add_message',
    'request_info',
    'move_to_dispute_review',
    'resolve',
    'execute_refund',
    'sync_refund',
    'close',
  ];
  if (!allowedActions.includes(action)) {
    throw new ReturnDisputeError(400, `Unsupported SuperAdmin action: ${action}.`, 'INVALID_ACTION');
  }

  const adminUser = await User.findById(params.actorId).select('_id name email').lean();
  const actorName = adminUser?.name || 'SuperAdmin';
  const now = new Date();
  const prevStatus = doc.status as ReturnRequestStatus;

  if (action === 'add_internal_note') {
    const cleanNote = sanitizeText(params.note, 2000, 'Internal note', 3);
    doc.internalNotes.push({
      noteId: `rin_${crypto.randomBytes(6).toString('hex')}`,
      authorId: String(params.actorId),
      authorName: actorName,
      authorRole: 'superadmin',
      note: cleanNote,
      createdAt: now,
    } as IReturnInternalNote);
    doc.lastActivityAt = now;
    await doc.save();

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.internal_note_added',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: { requestRef: doc.requestRef, orderId: String(doc.order) },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (action === 'assign_admin') {
    const targetAdminId =
      typeof params.assignedAdminId === 'string' && params.assignedAdminId.trim()
        ? params.assignedAdminId.trim()
        : String(params.actorId);
    const targetAdmin = await User.findOne({ _id: targetAdminId, role: 'superadmin' })
      .select('_id name')
      .lean();
    if (!targetAdmin) {
      throw new ReturnDisputeError(404, 'Target SuperAdmin user not found.', 'ADMIN_NOT_FOUND');
    }
    doc.assignedAdmin = String(targetAdmin._id);
    doc.assignedAdminName = targetAdmin.name || 'SuperAdmin';
    doc.assignedAt = now;
    if (
      params.priority !== undefined &&
      RETURN_REQUEST_PRIORITIES.includes(String(params.priority) as ReturnRequestPriority)
    ) {
      doc.priority = String(params.priority) as ReturnRequestPriority;
    }
    doc.lastActivityAt = now;
    await doc.save();

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.assigned',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: {
        requestRef: doc.requestRef,
        assignedAdminId: doc.assignedAdmin,
        assignedAdminName: doc.assignedAdminName,
      },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (action === 'update_priority') {
    const pri = String(params.priority || '').trim().toLowerCase();
    if (!RETURN_REQUEST_PRIORITIES.includes(pri as ReturnRequestPriority)) {
      throw new ReturnDisputeError(
        400,
        `Priority must be one of: ${RETURN_REQUEST_PRIORITIES.join(', ')}.`,
        'INVALID_PRIORITY'
      );
    }
    const previousPriority = doc.priority;
    doc.priority = pri as ReturnRequestPriority;
    doc.lastActivityAt = now;
    await doc.save();

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.priority_updated',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: { requestRef: doc.requestRef, previousPriority, newPriority: pri },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  const attachments = validateAndBuildAttachments(
    params.attachments,
    { id: String(params.actorId), name: actorName, role: 'superadmin' },
    (doc.attachments || []).length
  );

  if (action === 'add_message') {
    const bodyText = sanitizeText(
      params.message,
      2000,
      'Message',
      attachments.length > 0 ? 0 : 2
    );
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'superadmin',
      body: bodyText || `Attached ${attachments.length} file(s).`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    doc.lastActivityAt = now;
    await doc.save();

    await dispatchReturnNotifications({
      ret: doc,
      eventTag: `adm_msg_${doc.messages.length}`,
      customerNotice: {
        title: `Platform Support Update: ${doc.requestRef}`,
        message: `SuperAdmin posted a message on return ${doc.requestRef}: ${(bodyText || 'Attachment added').slice(0, 120)}`,
        eventType: 'return_admin_message',
      },
      merchantNotice: {
        title: `Platform Admin Update: ${doc.requestRef}`,
        message: `SuperAdmin posted an update on return ${doc.requestRef} (Order #${doc.orderNumber}).`,
        eventType: 'return_admin_message',
      },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (action === 'request_info') {
    if (['Closed', 'Refunded', 'Refund Processing'].includes(prevStatus)) {
      throw new ReturnDisputeError(
        400,
        `Cannot request info while status is "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const infoMsg = sanitizeText(params.message || params.reason, 1500, 'Information request', 5);
    doc.status = 'Awaiting Customer Information';
    doc.infoRequestedByRole = 'superadmin';
    doc.infoRequestMessage = infoMsg;
    doc.infoRequestedAt = now;
    if (attachments.length > 0) doc.attachments.push(...attachments);
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'superadmin',
      body: `SuperAdmin requested information: ${infoMsg}`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    doc.statusHistory.push({
      fromStatus: prevStatus,
      toStatus: 'Awaiting Customer Information',
      changedBy: String(params.actorId),
      changedByName: actorName,
      changedByRole: 'superadmin',
      reason: infoMsg.slice(0, 200),
      timestamp: now,
    } as IReturnStatusHistoryEntry);
    doc.lastActivityAt = now;
    doc.version = Number(doc.version || 1) + 1;
    await doc.save();

    await dispatchReturnNotifications({
      ret: doc,
      eventTag: `adm_req_info_${doc.messages.length}`,
      customerNotice: {
        title: `Information Requested by Admin: ${doc.requestRef}`,
        message: `SuperAdmin requested more details for return ${doc.requestRef}: ${infoMsg.slice(0, 140)}`,
        eventType: 'return_info_requested',
      },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (action === 'move_to_dispute_review') {
    if (['Refund Processing', 'Refunded', 'Closed'].includes(prevStatus)) {
      throw new ReturnDisputeError(
        400,
        `Cannot move to dispute review from "${prevStatus}".`,
        'INVALID_TRANSITION'
      );
    }
    const reason = sanitizeText(params.reason || 'Escalated for SuperAdmin dispute review', 800, 'Review reason');
    doc.status = 'Under Dispute Review';
    doc.disputeRaised = true;
    if (!doc.disputeReason) doc.disputeReason = reason;
    if (!doc.disputedAt) doc.disputedAt = now;
    doc.assignedAdmin = doc.assignedAdmin || String(params.actorId);
    doc.assignedAdminName = doc.assignedAdminName || actorName;
    doc.assignedAt = doc.assignedAt || now;
    doc.statusHistory.push({
      fromStatus: prevStatus,
      toStatus: 'Under Dispute Review',
      changedBy: String(params.actorId),
      changedByName: actorName,
      changedByRole: 'superadmin',
      reason,
      timestamp: now,
    } as IReturnStatusHistoryEntry);
    doc.lastActivityAt = now;
    doc.version = Number(doc.version || 1) + 1;
    await doc.save();

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.dispute_review_started',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: { requestRef: doc.requestRef, previousStatus: prevStatus, reason },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (action === 'sync_refund') {
    if (!doc.linkedRefundId) {
      throw new ReturnDisputeError(
        400,
        'No linked refund transaction exists on this return request yet.',
        'MISSING_LINKED_REFUND'
      );
    }
    try {
      const syncResult = await syncAdminRefundStatusFromProvider({
        refundId: doc.linkedRefundId,
        orderId: String(doc.order),
        actorId: String(params.actorId),
        actorRole: String(params.actorRole),
      });
      await syncLinkedReturnRequestsForOrderRefund({
        order: syncResult.order,
        refund: syncResult.refund,
        actorId: String(params.actorId),
        actorName,
        actorRole: 'superadmin',
        eventSource: 'provider_poll',
      });
    } catch (err: any) {
      if (err instanceof CancellationRefundError) {
        throw new ReturnDisputeError(err.statusCode, err.message, err.code, err.details);
      }
      throw err;
    }

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  if (action === 'close') {
    if (prevStatus === 'Refund Processing') {
      throw new ReturnDisputeError(
        409,
        'Cannot close a return request while a gateway refund is still Refund Processing.',
        'REFUND_STILL_PROCESSING'
      );
    }
    const reason = sanitizeText(params.reason || 'Closed by SuperAdmin', 800, 'Close reason');
    doc.status = 'Closed';
    doc.closedBy = String(params.actorId);
    doc.closedAt = now;
    doc.closedReason = reason;
    doc.statusHistory.push({
      fromStatus: prevStatus,
      toStatus: 'Closed',
      changedBy: String(params.actorId),
      changedByName: actorName,
      changedByRole: 'superadmin',
      reason,
      timestamp: now,
    } as IReturnStatusHistoryEntry);
    doc.lastActivityAt = now;
    doc.version = Number(doc.version || 1) + 1;
    await doc.save();

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.closed',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: { requestRef: doc.requestRef, previousStatus: prevStatus, reason },
    });

    return getReturnRequestDetailAuthorized({
      returnId: String(doc._id),
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  const order = await Order.findById(doc.order);
  if (!order) {
    throw new ReturnDisputeError(404, 'Associated order not found.', 'ORDER_NOT_FOUND');
  }
  const paymentBalance = computeRefundBalanceSummary(order);

  if (action === 'resolve') {
    if (prevStatus === 'Refunded' || prevStatus === 'Closed' || prevStatus === 'Refund Processing') {
      throw new ReturnDisputeError(
        400,
        `Return request is already in status "${prevStatus}" and cannot be re-resolved.`,
        'INVALID_TRANSITION'
      );
    }

    const outcome = String(params.outcome || '').trim() as ReturnResolutionOutcome;
    if (!RETURN_RESOLUTION_OUTCOMES.includes(outcome) || outcome === 'none') {
      throw new ReturnDisputeError(
        400,
        'A valid resolution outcome is required.',
        'INVALID_RESOLUTION_OUTCOME'
      );
    }

    const resolutionReason = sanitizeText(params.reason, 1500, 'Resolution reason', 5);
    const resolutionNote = sanitizeText(params.note || '', 1500, 'Resolution note');

    const isRejectOutcome = outcome === 'rejected' || outcome === 'favor_merchant';
    const isCloseNoAction = outcome === 'closed_no_action';

    doc.resolutionOutcome = outcome;
    doc.resolutionReason = resolutionReason;
    doc.resolutionNote = resolutionNote;
    doc.resolvedBy = String(params.actorId);
    doc.resolvedByName = actorName;
    doc.resolvedAt = now;
    if (attachments.length > 0) doc.attachments.push(...attachments);

    if (isRejectOutcome || isCloseNoAction) {
      const nextSt: ReturnRequestStatus = isCloseNoAction ? 'Closed' : 'Rejected';
      doc.status = nextSt;
      doc.approvedRefundAmount = 0;
      if (nextSt === 'Rejected') {
        doc.rejectionReason = resolutionReason;
        doc.rejectedBy = String(params.actorId);
        doc.rejectedByName = actorName;
        doc.rejectedByRole = 'superadmin';
        doc.rejectedAt = now;
      } else {
        doc.closedBy = String(params.actorId);
        doc.closedAt = now;
        doc.closedReason = resolutionReason;
      }
      doc.messages.push({
        messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
        senderId: String(params.actorId),
        senderName: actorName,
        senderRole: 'superadmin',
        body: `Resolution recorded (${outcome.replace(/_/g, ' ')}): ${resolutionReason}`,
        attachmentIds: attachments.map((a) => a.attachmentId),
        createdAt: now,
      } as IReturnMessage);
      doc.statusHistory.push({
        fromStatus: prevStatus,
        toStatus: nextSt,
        changedBy: String(params.actorId),
        changedByName: actorName,
        changedByRole: 'superadmin',
        reason: resolutionReason,
        note: resolutionNote,
        timestamp: now,
      } as IReturnStatusHistoryEntry);
      doc.lastActivityAt = now;
      doc.version = Number(doc.version || 1) + 1;
      await doc.save();

      await syncLinkedDisputeRecordIfPresent({
        ret: doc,
        outcome,
        reason: resolutionReason,
        actorId: String(params.actorId),
        actorName,
        actorRole: 'superadmin',
      });

      await createSafeAuditLog({
        actor: String(params.actorId),
        actorRole: 'superadmin',
        actorEmail: String(params.actorEmail || adminUser?.email || ''),
        action: 'return_request.resolved',
        targetType: 'return_request',
        targetId: String(doc._id),
        details: {
          requestRef: doc.requestRef,
          outcome,
          newStatus: nextSt,
          resolutionReason,
        },
      });

      await dispatchReturnNotifications({
        ret: doc,
        eventTag: `resolved_${outcome}`,
        customerNotice: {
          title: `Return Resolution Recorded: ${doc.requestRef}`,
          message: `SuperAdmin recorded resolution (${outcome.replace(/_/g, ' ')}) on return ${doc.requestRef}: ${resolutionReason.slice(0, 140)}`,
          eventType: 'return_resolved',
        },
        merchantNotice: {
          title: `Return Resolution Recorded: ${doc.requestRef}`,
          message: `SuperAdmin resolved return ${doc.requestRef} for Order #${doc.orderNumber} (${outcome.replace(/_/g, ' ')}).`,
          eventType: 'return_resolved',
        },
      });

      return getReturnRequestDetailAuthorized({
        returnId: String(doc._id),
        actorId: params.actorId,
        actorRole: params.actorRole,
      });
    }

    // Refund-approving or return-and-refund resolution
    let requestedApprovedPaise =
      params.approvedRefundAmount !== undefined && params.approvedRefundAmount !== null && params.approvedRefundAmount !== ''
        ? toPaise(Number(params.approvedRefundAmount))
        : toPaise(doc.eligibleRefundAmount || 0);

    if (
      outcome === 'return_and_refund' &&
      params.approvedRefundAmount === undefined &&
      doc.eligibleRefundAmount <= 0
    ) {
      requestedApprovedPaise = 0;
    }

    if (requestedApprovedPaise > 0) {
      if (order.paymentStatus !== 'paid' || paymentBalance.availableToRequestPaise <= 0) {
        throw new ReturnDisputeError(
          400,
          `Cannot approve refund of ₹${fromPaise(requestedApprovedPaise).toFixed(2)}: Order #${order.orderNumber} has ₹${paymentBalance.availableToRequestAmount.toFixed(2)} remaining verified refundable balance.`,
          'NO_REFUNDABLE_BALANCE'
        );
      }
      if (requestedApprovedPaise > paymentBalance.availableToRequestPaise) {
        throw new ReturnDisputeError(
          400,
          `Approved refund amount ₹${fromPaise(requestedApprovedPaise).toFixed(2)} exceeds verified refundable balance ₹${paymentBalance.availableToRequestAmount.toFixed(2)}.`,
          'EXCEEDS_REFUNDABLE_BALANCE'
        );
      }
    }

    const approvedRupees = fromPaise(requestedApprovedPaise);
    const nextSt: ReturnRequestStatus =
      outcome === 'return_and_refund' && !doc.receivedByMerchantAt ? 'Approved' : 'Approved';

    doc.approvedRefundAmount = approvedRupees;
    doc.status = nextSt;
    doc.messages.push({
      messageId: `rmsg_${crypto.randomBytes(6).toString('hex')}`,
      senderId: String(params.actorId),
      senderName: actorName,
      senderRole: 'superadmin',
      body: `SuperAdmin resolution (${outcome.replace(/_/g, ' ')}): ${resolutionReason}. Approved refund ceiling: ₹${approvedRupees.toFixed(2)} (awaiting verified payout settlement).`,
      attachmentIds: attachments.map((a) => a.attachmentId),
      createdAt: now,
    } as IReturnMessage);
    doc.statusHistory.push({
      fromStatus: prevStatus,
      toStatus: nextSt,
      changedBy: String(params.actorId),
      changedByName: actorName,
      changedByRole: 'superadmin',
      reason: `${resolutionReason} (Approved refund: ₹${approvedRupees.toFixed(2)})`,
      note: resolutionNote,
      timestamp: now,
    } as IReturnStatusHistoryEntry);
    doc.lastActivityAt = now;
    doc.version = Number(doc.version || 1) + 1;
    await doc.save();

    await syncLinkedDisputeRecordIfPresent({
      ret: doc,
      outcome,
      reason: resolutionReason,
      actorId: String(params.actorId),
      actorName,
      actorRole: 'superadmin',
    });

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.resolved',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: {
        requestRef: doc.requestRef,
        outcome,
        approvedRefundAmount: approvedRupees,
        resolutionReason,
      },
    });

    await dispatchReturnNotifications({
      ret: doc,
      eventTag: `resolved_${outcome}`,
      customerNotice: {
        title: `Return Dispute Resolved: ${doc.requestRef}`,
        message: `SuperAdmin resolved return ${doc.requestRef} (${outcome.replace(/_/g, ' ')}) with ₹${approvedRupees.toFixed(2)} approved refund.`,
        eventType: 'return_resolved',
      },
      merchantNotice: {
        title: `Return Dispute Resolved: ${doc.requestRef}`,
        message: `SuperAdmin resolved return ${doc.requestRef} for Order #${doc.orderNumber} (${outcome.replace(/_/g, ' ')}, approved ₹${approvedRupees.toFixed(2)}).`,
        eventType: 'return_resolved',
      },
    });

    if (!params.executeRefund) {
      return getReturnRequestDetailAuthorized({
        returnId: String(doc._id),
        actorId: params.actorId,
        actorRole: params.actorRole,
      });
    }
    // Fall through to execute_refund when explicitly requested alongside resolution!
  }

  // execute_refund flow
  if (doc.status === 'Refunded' || doc.status === 'Closed') {
    throw new ReturnDisputeError(
      409,
      `Duplicate refund blocked: Return ${doc.requestRef} is already in status "${doc.status}".`,
      'DUPLICATE_REFUND_BLOCKED'
    );
  }

  const amountToRefundPaise =
    params.approvedRefundAmount !== undefined &&
    params.approvedRefundAmount !== null &&
    params.approvedRefundAmount !== ''
      ? toPaise(Number(params.approvedRefundAmount))
      : toPaise(doc.approvedRefundAmount ?? doc.eligibleRefundAmount ?? 0);

  if (amountToRefundPaise <= 0) {
    throw new ReturnDisputeError(
      400,
      'A positive refund amount greater than ₹0 is required to execute a refund.',
      'INVALID_REFUND_AMOUNT'
    );
  }

  if (order.paymentStatus !== 'paid') {
    throw new ReturnDisputeError(
      400,
      `Cannot execute refund because Order #${order.orderNumber} payment status is "${order.paymentStatus}". Refunds require verified captured or collected payment.`,
      'ORDER_NOT_PAID'
    );
  }

  const existingOrderRefunds = getNormalizedRefundListForOrder(order);
  const existingLinkedRefund = doc.linkedRefundId
    ? existingOrderRefunds.find((r) => r.refundId === doc.linkedRefundId)
    : undefined;

  if (existingLinkedRefund) {
    if (isRefundCompletedStatus(existingLinkedRefund.status)) {
      await syncLinkedReturnRequestsForOrderRefund({
        order,
        refund: existingLinkedRefund,
        actorId: String(params.actorId),
        actorName,
        actorRole: 'superadmin',
        eventSource: 'verified_reconcile',
      });
      throw new ReturnDisputeError(
        409,
        `Linked refund ${existingLinkedRefund.refundReference} has already settled.`,
        'DUPLICATE_REFUND_BLOCKED'
      );
    }
    if (isRefundInFlightStatus(existingLinkedRefund.status)) {
      throw new ReturnDisputeError(
        409,
        `Linked refund ${existingLinkedRefund.refundReference} is currently ${existingLinkedRefund.status}. Use Sync Refund Status to reconcile with the provider.`,
        'REFUND_ALREADY_PROCESSING'
      );
    }
  }

  const maxAllowedPaise = existingLinkedRefund
    ? paymentBalance.remainingRefundablePaise
    : paymentBalance.availableToRequestPaise;

  if (amountToRefundPaise > maxAllowedPaise) {
    throw new ReturnDisputeError(
      400,
      `Refund amount ₹${fromPaise(amountToRefundPaise).toFixed(2)} exceeds verified refundable balance ₹${fromPaise(maxAllowedPaise).toFixed(2)}.`,
      'EXCEEDS_REFUNDABLE_BALANCE'
    );
  }

  const isOffline = isOfflinePaymentMethod(order.paymentMethod);
  const manualRef =
    typeof params.manualRefundReference === 'string' ? params.manualRefundReference.trim() : '';
  if (isOffline) {
    if (params.manualOfflineConfirmed !== true || manualRef.length < 4) {
      throw new ReturnDisputeError(
        400,
        `Order #${order.orderNumber} was paid via ${order.paymentMethod.toUpperCase()}. Verified manual refund execution requires explicit confirmation and an offline payout reference (min 4 characters).`,
        'OFFLINE_REFUND_CONFIRMATION_REQUIRED'
      );
    }
  }

  const refundReasonText = sanitizeText(
    params.reason || doc.resolutionReason || `Return refund for ${doc.requestRef} (${doc.reason})`,
    300,
    'Refund reason'
  );
  const refundRupees = fromPaise(amountToRefundPaise);

  let targetRefundId = existingLinkedRefund?.refundId || '';
  let targetRefundStatus = existingLinkedRefund?.status || '';

  try {
    if (!existingLinkedRefund) {
      const queued = await submitDisputeRefundRequest({
        orderId: String(order._id),
        disputeId: String(doc._id),
        disputeNumber: doc.linkedDisputeNumber || doc.requestRef,
        actorId: String(params.actorId),
        actorRole: String(params.actorRole),
        mode: 'initiate',
        requestedAmount: refundRupees,
        reason: 'Approved return or dispute',
        explanation: refundReasonText,
      });
      targetRefundId = String(queued.refund.refundId);
      targetRefundStatus = queued.refund.status;
      doc.linkedRefundId = targetRefundId;
      doc.linkedRefundReference = queued.refund.refundReference || null;
      doc.approvedRefundAmount = refundRupees;
      await doc.save();
    }

    if (targetRefundStatus === 'Requested' || targetRefundStatus === 'Under Review') {
      const reviewed = await reviewRefundRequest({
        orderId: String(order._id),
        refundId: targetRefundId,
        actorId: String(params.actorId),
        actorRole: String(params.actorRole),
        action: 'approve',
        approvedAmount: refundRupees,
        reason: refundReasonText,
        requireAdminOnly: true,
      });
      targetRefundStatus = reviewed.refund.status;
    }

    const processed = await processVerifiedRefundRequest({
      orderId: String(order._id),
      refundId: targetRefundId,
      actorId: String(params.actorId),
      actorRole: String(params.actorRole),
      requireAdminOnly: true,
      retry: Boolean(params.retry || targetRefundStatus === 'Failed'),
      reason: refundReasonText,
      ...(isOffline
        ? {
            providerConfirmed: true,
            providerRefundReference: manualRef,
          }
        : {}),
    });

    const resolvedRefundRecord =
      processed.refund ||
      getNormalizedRefundListForOrder(processed.order).find((r) => r.refundId === targetRefundId) ||
      null;

    if (resolvedRefundRecord) {
      await applySyncedReturnStateFromRefund({
        doc,
        order: processed.order,
        refund: resolvedRefundRecord,
        actorId: String(params.actorId),
        actorName,
        actorRole: 'superadmin',
        eventSource: isOffline ? 'verified_offline_manual_refund' : 'verified_payment_gateway',
      });
    }

    if (doc.linkedDisputeId) {
      await syncLinkedDisputeRecordIfPresent({
        ret: doc,
        outcome:
          refundRupees >= Number(order.totalAmount || refundRupees)
            ? 'approved_refund'
            : 'partial_refund',
        reason: refundReasonText,
        actorId: String(params.actorId),
        actorName,
        actorRole: 'superadmin',
      });
    }

    await createSafeAuditLog({
      actor: String(params.actorId),
      actorRole: 'superadmin',
      actorEmail: String(params.actorEmail || adminUser?.email || ''),
      action: 'return_request.refund_executed',
      targetType: 'return_request',
      targetId: String(doc._id),
      details: {
        requestRef: doc.requestRef,
        orderId: String(order._id),
        linkedRefundId: targetRefundId,
        linkedRefundReference: doc.linkedRefundReference,
        refundStatusAfter: resolvedRefundRecord?.status || targetRefundStatus,
        amount: refundRupees,
        isOffline,
      },
    });
  } catch (err: any) {
    if (err instanceof CancellationRefundError) {
      // Check if failure state was persisted on order refund so ReturnRequest stays synchronized cleanly
      const refreshedOrder = await Order.findById(order._id).lean();
      if (refreshedOrder && targetRefundId) {
        const latestRefund = getNormalizedRefundListForOrder(refreshedOrder).find(
          (r) => r.refundId === targetRefundId
        );
        if (latestRefund) {
          await applySyncedReturnStateFromRefund({
            doc,
            order: refreshedOrder,
            refund: latestRefund,
            actorId: String(params.actorId),
            actorName,
            actorRole: 'superadmin',
            eventSource: 'gateway_initiation_error',
          });
        }
      }
      throw new ReturnDisputeError(err.statusCode, err.message, err.code, err.details);
    }
    throw err;
  }

  return getReturnRequestDetailAuthorized({
    returnId: String(doc._id),
    actorId: params.actorId,
    actorRole: params.actorRole,
  });
}
