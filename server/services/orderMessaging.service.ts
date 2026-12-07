import {
  Business,
  Order,
  OrderConversation,
  OrderConversationMessage,
  User,
} from '../db/db.js';
import { isAdminRole, isSuperAdminRole } from '../middleware/rbac.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { emitOrderMessageRealtimeEvent } from './notificationRealtime.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';

export class OrderMessagingError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'ORDER_MESSAGING_ERROR') {
    super(message);
    this.name = 'OrderMessagingError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const MAX_MESSAGE_LENGTH = 1500;
const POST_DELIVERY_CHAT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_MESSAGES_PER_WINDOW = 25;

const sendRateBuckets = new Map<string, number[]>();

export function clearOrderMessagingRateLimitsForTesting(): void {
  sendRateBuckets.clear();
}

function hitMessageRateLimit(userId: string): boolean {
  const now = Date.now();
  const recent = (sendRateBuckets.get(userId) || []).filter(ts => now - ts < RATE_WINDOW_MS);
  if (recent.length >= MAX_MESSAGES_PER_WINDOW) {
    sendRateBuckets.set(userId, recent);
    return false;
  }
  recent.push(now);
  sendRateBuckets.set(userId, recent);
  return true;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeDisplayFirstName(name?: string | null, fallback = 'Customer'): string {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean) return fallback;
  return clean.slice(0, 60);
}

/**
 * Strips dangerous control bytes and inline script/HTML tags cleanly while keeping
 * natural UTF-8 text intact for safe React text rendering.
 */
export function sanitizeOrderMessageText(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new OrderMessagingError(400, 'Message content must be a text string.', 'INVALID_MESSAGE_CONTENT');
  }
  if (raw.length > MAX_MESSAGE_LENGTH) {
    throw new OrderMessagingError(
      400,
      `Message cannot exceed ${MAX_MESSAGE_LENGTH} characters.`,
      'MESSAGE_TOO_LONG'
    );
  }

  // Strip null bytes & non-printable ASCII control chars except \n and \t
  let clean = raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  // Remove script blocks and arbitrary HTML tags safely
  clean = clean.replace(/<script\b[\s\S]*?>[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<[^>]*>/g, '');
  // Normalize excessive blank lines
  clean = clean.replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();

  if (!clean) {
    throw new OrderMessagingError(
      400,
      'Message content cannot be empty or contain only markup.',
      'INVALID_MESSAGE_CONTENT'
    );
  }
  if (clean.length > MAX_MESSAGE_LENGTH) {
    clean = clean.slice(0, MAX_MESSAGE_LENGTH).trim();
  }
  return clean;
}

export function evaluateConversationWritePolicy(order: any): {
  canSend: boolean;
  readOnlyReason: string;
} {
  const status = String(order?.orderStatus || 'Pending');
  if (status === 'Rejected') {
    return {
      canSend: false,
      readOnlyReason:
        'This order was declined by the merchant. Messaging is closed; please view order details or contact platform support if needed.',
    };
  }
  if (status === 'Cancelled') {
    return {
      canSend: false,
      readOnlyReason:
        'This order has been cancelled. New messages are disabled; use Refund or Dispute workflows for post-cancellation assistance.',
    };
  }
  if (status === 'Completed') {
    const refTs = new Date(
      order?.deliveredAt ||
        order?.pickupHandover?.completedAt ||
        order?.deliveryHandover?.completedAt ||
        order?.updatedAt ||
        order?.createdAt ||
        Date.now()
    ).getTime();
    if (Number.isFinite(refTs) && Date.now() - refTs > POST_DELIVERY_CHAT_WINDOW_MS) {
      return {
        canSend: false,
        readOnlyReason:
          'The 7-day post-delivery messaging window has closed. Please open an Order Dispute if further resolution is needed.',
      };
    }
  }
  return { canSend: true, readOnlyReason: '' };
}

export function serializeConversationForParticipant(
  conv: any,
  viewerRole: 'customer' | 'merchant',
  orderPolicy?: { canSend: boolean; readOnlyReason: string }
) {
  const plain = typeof conv?.toObject === 'function' ? conv.toObject() : { ...conv };
  const policy = orderPolicy || {
    canSend: !['Rejected', 'Cancelled'].includes(String(plain.orderStatusSnapshot || '')),
    readOnlyReason:
      plain.orderStatusSnapshot === 'Cancelled'
        ? 'This order has been cancelled. New messages are disabled.'
        : plain.orderStatusSnapshot === 'Rejected'
          ? 'This order was declined. Messaging is closed.'
          : '',
  };

  return {
    _id: String(plain._id),
    order: String(plain.order),
    orderNumber: String(plain.orderNumber),
    business: String(plain.business),
    businessName: String(plain.businessName),
    customer: String(plain.customer),
    customerDisplayName: String(plain.customerDisplayName || 'Customer'),
    merchant: String(plain.merchant),
    merchantDisplayName: String(plain.merchantDisplayName || plain.businessName || 'Merchant'),
    orderStatusSnapshot: String(plain.orderStatusSnapshot || 'Pending'),
    lastMessagePreview: String(plain.lastMessagePreview || ''),
    lastMessageAt: plain.lastMessageAt || null,
    lastMessageSenderRole: plain.lastMessageSenderRole || null,
    unreadCount:
      viewerRole === 'customer'
        ? Number(plain.customerUnreadCount || 0)
        : Number(plain.merchantUnreadCount || 0),
    customerUnreadCount: Number(plain.customerUnreadCount || 0),
    merchantUnreadCount: Number(plain.merchantUnreadCount || 0),
    messageCount: Number(plain.messageCount || 0),
    canSend: policy.canSend,
    readOnlyReason: policy.readOnlyReason,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

export function serializeMessageForParticipant(msg: any) {
  const plain = typeof msg?.toObject === 'function' ? msg.toObject() : { ...msg };
  return {
    _id: String(plain._id),
    conversation: String(plain.conversation),
    order: String(plain.order),
    business: String(plain.business),
    sender: String(plain.sender),
    senderRole: plain.senderRole,
    senderName: String(plain.senderName || ''),
    content: String(plain.content || ''),
    messageType: plain.messageType || 'text',
    isRead: Boolean(plain.isRead),
    readAt: plain.readAt || null,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

async function logSecurityRejectionAudit(params: {
  actorId: string;
  actorRole: string;
  action: string;
  orderId?: string;
  conversationId?: string;
  reason: string;
}) {
  await createSafeAuditLog({
    actor: params.actorId,
    actorRole: params.actorRole || 'unknown',
    action: params.action,
    targetType: 'order_conversation',
    targetId: params.conversationId || params.orderId || '',
    reason: params.reason,
    details: {
      orderId: params.orderId || '',
      conversationId: params.conversationId || '',
    },
  });
}

async function authorizeOrderForMessaging(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
}): Promise<{
  order: any;
  business: any;
  participantRole: 'customer' | 'merchant';
}> {
  const cleanOrderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!cleanOrderId || !VALID_ID_RE.test(cleanOrderId)) {
    throw new OrderMessagingError(400, 'Invalid order ID format.', 'INVALID_ORDER_ID');
  }

  if (isAdminRole(params.actorRole)) {
    await logSecurityRejectionAudit({
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: 'order_conversation.unauthorized_admin_access_blocked',
      orderId: cleanOrderId,
      reason: 'Private customer-merchant chat access requires explicit audited moderation review.',
    });
    throw new OrderMessagingError(
      403,
      'Forbidden. Private customer-merchant conversations are restricted to order participants.',
      'FORBIDDEN_PRIVATE_CONVERSATION'
    );
  }

  if (params.actorRole === 'delivery_person') {
    throw new OrderMessagingError(
      403,
      'Forbidden. Delivery staff cannot access private customer-merchant conversations.',
      'FORBIDDEN_ROLE'
    );
  }

  const order: any = await Order.findById(cleanOrderId).lean();
  if (!order) {
    throw new OrderMessagingError(404, 'Order not found.', 'ORDER_NOT_FOUND');
  }

  const business: any = await Business.findById(String(order.business))
    .select('_id name owner isDeleted status')
    .lean();

  const isMerchantOwner =
    Boolean(business && !business.isDeleted && String(business.owner) === String(params.actorId));
  const isOrderCustomer = String(order.customer) === String(params.actorId);

  if (isMerchantOwner && !isOrderCustomer) {
    return { order, business, participantRole: 'merchant' };
  }
  if (isOrderCustomer && !isMerchantOwner) {
    return { order, business, participantRole: 'customer' };
  }
  if (isOrderCustomer && isMerchantOwner) {
    return {
      order,
      business,
      participantRole: 'customer',
    };
  }

  await logSecurityRejectionAudit({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: 'order_conversation.unauthorized_access_blocked',
    orderId: cleanOrderId,
    reason: 'User attempted to access an order conversation without participant ownership.',
  });

  throw new OrderMessagingError(
    403,
    'Forbidden. You are not authorized to access this order conversation.',
    'FORBIDDEN_ORDER_CONVERSATION'
  );
}

async function authorizeConversationAccess(params: {
  conversationId: unknown;
  actorId: string;
  actorRole: string;
}): Promise<{
  conversation: any;
  order: any;
  business: any;
  participantRole: 'customer' | 'merchant';
  policy: { canSend: boolean; readOnlyReason: string };
}> {
  const cleanConvId = typeof params.conversationId === 'string' ? params.conversationId.trim() : '';
  if (!cleanConvId || !VALID_ID_RE.test(cleanConvId)) {
    throw new OrderMessagingError(400, 'Invalid conversation ID format.', 'INVALID_CONVERSATION_ID');
  }

  if (isAdminRole(params.actorRole)) {
    await logSecurityRejectionAudit({
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: 'order_conversation.unauthorized_admin_access_blocked',
      conversationId: cleanConvId,
      reason: 'Blocked unrestricted admin access to private conversation endpoint.',
    });
    throw new OrderMessagingError(
      403,
      'Forbidden. Unrestricted access to private customer-merchant conversations is blocked.',
      'FORBIDDEN_PRIVATE_CONVERSATION'
    );
  }

  const conv: any = await OrderConversation.findById(cleanConvId).lean();
  if (!conv) {
    throw new OrderMessagingError(404, 'Conversation not found.', 'CONVERSATION_NOT_FOUND');
  }

  const [order, business] = await Promise.all([
    Order.findById(String(conv.order)).lean(),
    Business.findById(String(conv.business)).select('_id name owner isDeleted').lean(),
  ]);

  if (!order) {
    throw new OrderMessagingError(404, 'Linked order not found.', 'ORDER_NOT_FOUND');
  }

  const isMerchantOwner =
    Boolean(business && !business.isDeleted && String(business.owner) === String(params.actorId)) ||
    String(conv.merchant) === String(params.actorId);
  const isCustomer = String(conv.customer) === String(params.actorId) && String(order.customer) === String(params.actorId);

  if (!isCustomer && !isMerchantOwner) {
    await logSecurityRejectionAudit({
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: 'order_conversation.unauthorized_access_blocked',
      orderId: String(conv.order),
      conversationId: cleanConvId,
      reason: 'User attempted to access a conversation they do not belong to.',
    });
    throw new OrderMessagingError(
      403,
      'Forbidden. You are not a participant in this conversation.',
      'FORBIDDEN_ORDER_CONVERSATION'
    );
  }

  const participantRole: 'customer' | 'merchant' =
    isMerchantOwner && !isCustomer ? 'merchant' : 'customer';

  const policy = evaluateConversationWritePolicy(order);
  return {
    conversation: conv,
    order,
    business,
    participantRole,
    policy,
  };
}

export async function verifyUserCanJoinConversationStream(params: {
  conversationId: string;
  actorId: string;
  actorRole: string;
}): Promise<void> {
  await authorizeConversationAccess(params);
}

export async function getOrCreateOrderConversation(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { order, business, participantRole } = await authorizeOrderForMessaging(params);
  if (!business || business.isDeleted) {
    throw new OrderMessagingError(
      404,
      'The merchant business associated with this order is unavailable.',
      'BUSINESS_NOT_FOUND'
    );
  }

  const policy = evaluateConversationWritePolicy(order);
  const existing = await OrderConversation.findOne({ order: String(order._id) });
  if (existing) {
    if (String(existing.orderStatusSnapshot) !== String(order.orderStatus)) {
      await OrderConversation.updateOne(
        { _id: existing._id },
        { $set: { orderStatusSnapshot: String(order.orderStatus || 'Pending') } }
      ).catch(() => {});
      existing.orderStatusSnapshot = String(order.orderStatus || 'Pending');
    }
    return {
      created: false,
      viewerRole: participantRole,
      conversation: serializeConversationForParticipant(existing, participantRole, policy),
    };
  }

  if (!policy.canSend) {
    throw new OrderMessagingError(409, policy.readOnlyReason, 'CONVERSATION_NOT_ELIGIBLE');
  }

  const merchantUser: any = await User.findById(String(business.owner))
    .select('name')
    .lean()
    .catch(() => null);

  try {
    const createdDoc = await OrderConversation.create({
      order: String(order._id),
      orderNumber: String(order.orderNumber || order._id),
      business: String(business._id),
      businessName: String(business.name || order.businessName || 'Store'),
      customer: String(order.customer),
      customerDisplayName: safeDisplayFirstName(order.customerName, 'Customer'),
      merchant: String(business.owner),
      merchantDisplayName: safeDisplayFirstName(
        merchantUser?.name || business.name,
        String(business.name || 'Merchant')
      ),
      orderStatusSnapshot: String(order.orderStatus || 'Pending'),
      lastMessagePreview: '',
      lastMessageAt: null,
      lastMessageSenderRole: null,
      customerUnreadCount: 0,
      merchantUnreadCount: 0,
      messageCount: 0,
    });

    return {
      created: true,
      viewerRole: participantRole,
      conversation: serializeConversationForParticipant(createdDoc, participantRole, policy),
    };
  } catch (err: any) {
    if (err?.code === 11000) {
      const winner = await OrderConversation.findOne({ order: String(order._id) }).lean();
      if (winner) {
        return {
          created: false,
          viewerRole: participantRole,
          conversation: serializeConversationForParticipant(winner, participantRole, policy),
        };
      }
    }
    throw err;
  }
}

export async function listConversationsForParticipant(params: {
  actorId: string;
  actorRole: string;
  scope?: unknown;
  businessId?: unknown;
  search?: unknown;
  unreadOnly?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (isAdminRole(params.actorRole)) {
    throw new OrderMessagingError(
      403,
      'Forbidden. Admins cannot browse private customer-merchant conversation inboxes.',
      'FORBIDDEN_PRIVATE_CONVERSATION'
    );
  }

  const rawScope =
    typeof params.scope === 'string' && ['customer', 'merchant'].includes(params.scope.trim())
      ? (params.scope.trim() as 'customer' | 'merchant')
      : params.actorRole === 'owner' || params.actorRole === 'business_owner'
        ? 'merchant'
        : 'customer';

  const cleanBusinessId =
    typeof params.businessId === 'string' ? params.businessId.trim() : '';
  if (cleanBusinessId) {
    if (!VALID_ID_RE.test(cleanBusinessId)) {
      throw new OrderMessagingError(400, 'Invalid businessId filter.', 'INVALID_BUSINESS_ID');
    }
    const biz: any = await Business.findById(cleanBusinessId).select('owner isDeleted').lean();
    if (!biz || biz.isDeleted) {
      throw new OrderMessagingError(404, 'Business not found.', 'BUSINESS_NOT_FOUND');
    }
    if (String(biz.owner) !== String(params.actorId)) {
      throw new OrderMessagingError(
        403,
        'Forbidden. You do not manage messages for this business.',
        'FORBIDDEN_BUSINESS_ACCESS'
      );
    }
  }

  const page = Math.max(1, Math.min(200, Number(params.page || 1) || 1));
  const limit = Math.max(1, Math.min(50, Number(params.limit || 20) || 20));
  const skip = (page - 1) * limit;

  const query: Record<string, any> =
    rawScope === 'merchant'
      ? { merchant: String(params.actorId), ...(cleanBusinessId ? { business: cleanBusinessId } : {}) }
      : { customer: String(params.actorId) };

  if (params.unreadOnly === 'true' || params.unreadOnly === true) {
    if (rawScope === 'merchant') {
      query.merchantUnreadCount = { $gt: 0 };
    } else {
      query.customerUnreadCount = { $gt: 0 };
    }
  }

  const cleanSearch = typeof params.search === 'string' ? params.search.trim().slice(0, 80) : '';
  if (cleanSearch) {
    const rx = new RegExp(escapeRegExp(cleanSearch), 'i');
    query.$or = [
      { orderNumber: rx },
      { businessName: rx },
      { customerDisplayName: rx },
    ];
  }

  const unreadAggMatch: Record<string, any> =
    rawScope === 'merchant'
      ? { merchant: String(params.actorId), ...(cleanBusinessId ? { business: cleanBusinessId } : {}) }
      : { customer: String(params.actorId) };

  const [items, total, unreadList] = await Promise.all([
    OrderConversation.find(query)
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    OrderConversation.countDocuments(query),
    OrderConversation.find(unreadAggMatch)
      .select('customerUnreadCount merchantUnreadCount')
      .lean(),
  ]);

  const orderIds = items.map((c: any) => String(c.order));
  const orders = orderIds.length
    ? await Order.find({ _id: { $in: orderIds } })
        .select('_id orderStatus deliveredAt updatedAt createdAt pickupHandover deliveryHandover')
        .lean()
    : [];
  const orderMap = new Map(orders.map((o: any) => [String(o._id), o]));

  const totalUnreadCount = unreadList.reduce(
    (sum: number, c: any) =>
      sum +
      (rawScope === 'merchant'
        ? Number(c.merchantUnreadCount || 0)
        : Number(c.customerUnreadCount || 0)),
    0
  );

  const serialized = items.map((c: any) => {
    const linkedOrder = orderMap.get(String(c.order));
    const policy = linkedOrder ? evaluateConversationWritePolicy(linkedOrder) : undefined;
    return serializeConversationForParticipant(c, rawScope, policy);
  });

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items: serialized,
    totalUnreadCount,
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

export async function getConversationDetailForParticipant(params: {
  conversationId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { conversation, participantRole, policy, order } = await authorizeConversationAccess(params);
  if (String(conversation.orderStatusSnapshot) !== String(order.orderStatus)) {
    await OrderConversation.updateOne(
      { _id: conversation._id },
      { $set: { orderStatusSnapshot: String(order.orderStatus || 'Pending') } }
    ).catch(() => {});
    conversation.orderStatusSnapshot = String(order.orderStatus || 'Pending');
  }
  return {
    viewerRole: participantRole,
    conversation: serializeConversationForParticipant(conversation, participantRole, policy),
  };
}

export async function listMessagesInConversation(params: {
  conversationId: unknown;
  actorId: string;
  actorRole: string;
  page?: unknown;
  limit?: unknown;
}) {
  const { conversation, participantRole, policy } = await authorizeConversationAccess(params);
  const page = Math.max(1, Math.min(200, Number(params.page || 1) || 1));
  const limit = Math.max(1, Math.min(100, Number(params.limit || 30) || 30));
  const skip = (page - 1) * limit;

  const [newestSlice, total] = await Promise.all([
    OrderConversationMessage.find({ conversation: String(conversation._id) })
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    OrderConversationMessage.countDocuments({ conversation: String(conversation._id) }),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    viewerRole: participantRole,
    conversation: serializeConversationForParticipant(conversation, participantRole, policy),
    messages: newestSlice.reverse().map(serializeMessageForParticipant),
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasMoreOlder: page < totalPages,
    },
  };
}

async function computeTotalUnreadForUser(userId: string, role: 'customer' | 'merchant', businessId?: string) {
  const filter =
    role === 'merchant'
      ? { merchant: userId, ...(businessId ? { business: businessId } : {}) }
      : { customer: userId };
  const rows = await OrderConversation.find(filter)
    .select('customerUnreadCount merchantUnreadCount')
    .lean();
  return rows.reduce(
    (sum: number, row: any) =>
      sum + (role === 'merchant' ? Number(row.merchantUnreadCount || 0) : Number(row.customerUnreadCount || 0)),
    0
  );
}

export async function getUnreadOrderMessageCount(params: {
  actorId: string;
  actorRole: string;
  scope?: unknown;
  businessId?: unknown;
}) {
  if (isAdminRole(params.actorRole) || params.actorRole === 'delivery_person') {
    return { unreadCount: 0 };
  }
  const role: 'customer' | 'merchant' =
    typeof params.scope === 'string' && ['customer', 'merchant'].includes(params.scope.trim())
      ? (params.scope.trim() as 'customer' | 'merchant')
      : params.actorRole === 'owner' || params.actorRole === 'business_owner'
        ? 'merchant'
        : 'customer';

  const cleanBiz = typeof params.businessId === 'string' ? params.businessId.trim() : '';
  if (cleanBiz) {
    if (!VALID_ID_RE.test(cleanBiz)) {
      throw new OrderMessagingError(400, 'Invalid businessId.', 'INVALID_BUSINESS_ID');
    }
    const biz: any = await Business.findById(cleanBiz).select('owner isDeleted').lean();
    if (!biz || biz.isDeleted || String(biz.owner) !== String(params.actorId)) {
      throw new OrderMessagingError(403, 'Forbidden business access.', 'FORBIDDEN_BUSINESS_ACCESS');
    }
  }

  const unreadCount = await computeTotalUnreadForUser(String(params.actorId), role, cleanBiz || undefined);
  return { unreadCount };
}

export async function sendOrderConversationMessage(params: {
  conversationId: unknown;
  actorId: string;
  actorRole: string;
  actorName?: string;
  content: unknown;
  attachments?: unknown;
  files?: unknown;
  mediaUrl?: unknown;
}) {
  if (
    (Array.isArray(params.attachments) && params.attachments.length > 0) ||
    (Array.isArray(params.files) && params.files.length > 0) ||
    (typeof params.mediaUrl === 'string' && params.mediaUrl.trim().length > 0)
  ) {
    throw new OrderMessagingError(
      400,
      'Unauthorized file or media attachment uploads are not permitted in order chat. Use official Order Disputes for evidence files.',
      'ATTACHMENTS_NOT_SUPPORTED'
    );
  }

  const { conversation, order, business, participantRole, policy } = await authorizeConversationAccess({
    conversationId: params.conversationId,
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  if (!policy.canSend) {
    throw new OrderMessagingError(409, policy.readOnlyReason, 'CONVERSATION_READ_ONLY');
  }

  if (!hitMessageRateLimit(String(params.actorId))) {
    await logSecurityRejectionAudit({
      actorId: params.actorId,
      actorRole: params.actorRole,
      action: 'order_conversation.rate_limited',
      orderId: String(conversation.order),
      conversationId: String(conversation._id),
      reason: 'Exceeded per-minute order messaging send threshold.',
    });
    throw new OrderMessagingError(
      429,
      'You are sending messages too quickly. Please wait a few seconds and try again.',
      'RATE_LIMIT_EXCEEDED'
    );
  }

  const cleanContent = sanitizeOrderMessageText(params.content);
  const now = new Date();
  const senderDisplayName =
    participantRole === 'merchant'
      ? String(business?.name || conversation.businessName || 'Merchant')
      : safeDisplayFirstName(
          params.actorName || conversation.customerDisplayName || order.customerName,
          'Customer'
        );

  const createdMsg = await OrderConversationMessage.create({
    conversation: String(conversation._id),
    order: String(conversation.order),
    business: String(conversation.business),
    sender: String(params.actorId),
    senderRole: participantRole,
    senderName: senderDisplayName,
    content: cleanContent,
    messageType: 'text',
    isRead: false,
    readAt: null,
    readBy: null,
  });

  const recipientRole: 'customer' | 'merchant' =
    participantRole === 'customer' ? 'merchant' : 'customer';
  const recipientUserId =
    recipientRole === 'merchant' ? String(conversation.merchant) : String(conversation.customer);

  const updatedConv: any = await OrderConversation.findOneAndUpdate(
    { _id: String(conversation._id) },
    {
      $set: {
        orderStatusSnapshot: String(order.orderStatus || conversation.orderStatusSnapshot || 'Pending'),
        lastMessagePreview: cleanContent.slice(0, 160),
        lastMessageAt: now,
        lastMessageSenderRole: participantRole,
      },
      $inc: {
        messageCount: 1,
        ...(recipientRole === 'merchant'
          ? { merchantUnreadCount: 1 }
          : { customerUnreadCount: 1 }),
      },
    },
    { returnDocument: 'after' }
  ).lean();

  const serializedMessage = serializeMessageForParticipant(createdMsg);
  const convForSender = serializeConversationForParticipant(updatedConv || conversation, participantRole, policy);
  const recipientUnreadTotal = await computeTotalUnreadForUser(
    recipientUserId,
    recipientRole,
    recipientRole === 'merchant' ? String(conversation.business) : undefined
  );

  // Real-time delivery strictly to authorized conversation participants (customer & merchant only)
  const recipientConvUnread =
    recipientRole === 'merchant'
      ? Number((updatedConv || conversation).merchantUnreadCount || 0)
      : Number((updatedConv || conversation).customerUnreadCount || 0);

  emitOrderMessageRealtimeEvent(String(params.actorId), {
    type: 'order_message:created',
    conversationId: String(conversation._id),
    orderId: String(conversation.order),
    message: serializedMessage,
  });

  if (recipientUserId !== String(params.actorId)) {
    emitOrderMessageRealtimeEvent(recipientUserId, {
      type: 'order_message:created',
      conversationId: String(conversation._id),
      orderId: String(conversation.order),
      message: serializedMessage,
      unreadCount: recipientUnreadTotal,
      conversationUnreadCount: recipientConvUnread,
    });
    emitOrderMessageRealtimeEvent(recipientUserId, {
      type: 'order_message:unread_updated',
      conversationId: String(conversation._id),
      orderId: String(conversation.order),
      unreadCount: recipientUnreadTotal,
      conversationUnreadCount: recipientConvUnread,
    });

    // Notify recipient via existing notification hub (never notify sender, keep private content out of alert body)
    try {
      const recipientUser: any = await User.findById(recipientUserId)
        .select('notificationPreferences.inAppMessageAlertsEnabled')
        .lean()
        .catch(() => null);
      const alertsEnabled =
        recipientUser?.notificationPreferences?.inAppMessageAlertsEnabled !== false;

      if (alertsEnabled) {
        const orderNumber = String(order.orderNumber || conversation.orderNumber || order._id);
        await createSafeOrderNotification({
          userId: recipientUserId,
          recipientRole,
          title: `New Message on Order #${orderNumber}`,
          message: `${senderDisplayName} sent you a new message regarding order #${orderNumber}. Open your order conversation to view and reply.`,
          type: 'message',
          eventType: 'order_message',
          orderId: String(order._id),
          businessId: String(conversation.business),
          eventKey: `order_msg:${String(conversation._id)}:${String(createdMsg._id)}:${recipientUserId}`,
          metadata: {
            orderNumber,
            conversationId: String(conversation._id),
            senderRole: participantRole,
          },
        });
      }
    } catch (notifyErr) {
      console.warn('[Order Message Notification Warning]:', notifyErr);
    }
  }

  return {
    message: serializedMessage,
    conversation: convForSender,
  };
}

export async function markConversationMessagesRead(params: {
  conversationId: unknown;
  actorId: string;
  actorRole: string;
}) {
  const { conversation, participantRole, policy } = await authorizeConversationAccess(params);
  const now = new Date();
  const senderRoleToMark: 'customer' | 'merchant' =
    participantRole === 'customer' ? 'merchant' : 'customer';

  const updateRes = await OrderConversationMessage.updateMany(
    {
      conversation: String(conversation._id),
      senderRole: senderRoleToMark,
      isRead: false,
    },
    {
      $set: {
        isRead: true,
        readAt: now,
        readBy: String(params.actorId),
      },
    }
  );

  const unreadField =
    participantRole === 'customer' ? 'customerUnreadCount' : 'merchantUnreadCount';

  const updatedConv: any = await OrderConversation.findOneAndUpdate(
    { _id: String(conversation._id) },
    { $set: { [unreadField]: 0 } },
    { returnDocument: 'after' }
  ).lean();

  const totalUnreadAfter = await computeTotalUnreadForUser(
    String(params.actorId),
    participantRole,
    participantRole === 'merchant' ? String(conversation.business) : undefined
  );

  const otherUserId =
    participantRole === 'customer' ? String(conversation.merchant) : String(conversation.customer);

  emitOrderMessageRealtimeEvent(String(params.actorId), {
    type: 'order_message:read',
    conversationId: String(conversation._id),
    orderId: String(conversation.order),
    readByRole: participantRole,
    readAt: now.toISOString(),
    unreadCount: totalUnreadAfter,
    conversationUnreadCount: 0,
  });

  if (otherUserId !== String(params.actorId)) {
    emitOrderMessageRealtimeEvent(otherUserId, {
      type: 'order_message:read',
      conversationId: String(conversation._id),
      orderId: String(conversation.order),
      readByRole: participantRole,
      readAt: now.toISOString(),
    });
  }

  return {
    modifiedCount: Number(updateRes.modifiedCount || 0),
    totalUnreadCount: totalUnreadAfter,
    conversation: serializeConversationForParticipant(updatedConv || conversation, participantRole, policy),
  };
}

/**
 * Strictly gated, audited moderation access for SuperAdmin only when investigating a complaint/dispute.
 * Never exposes unrestricted inbox browsing; every access records an immutable AuditLog entry.
 */
export async function getAuditedConversationForSuperAdmin(params: {
  orderId: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  reason: unknown;
  disputeId?: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new OrderMessagingError(
      403,
      'Forbidden. Only a verified SuperAdmin may perform an audited moderation transcript review.',
      'FORBIDDEN_SUPERADMIN_ONLY'
    );
  }

  const cleanOrderId = typeof params.orderId === 'string' ? params.orderId.trim() : '';
  if (!cleanOrderId || !VALID_ID_RE.test(cleanOrderId)) {
    throw new OrderMessagingError(400, 'Invalid order ID.', 'INVALID_ORDER_ID');
  }

  const cleanReason = typeof params.reason === 'string' ? params.reason.trim() : '';
  if (cleanReason.length < 10) {
    throw new OrderMessagingError(
      400,
      'A documented moderation justification (minimum 10 characters) is required for audited conversation access.',
      'MODERATION_REASON_REQUIRED'
    );
  }

  const cleanDisputeId = typeof params.disputeId === 'string' ? params.disputeId.trim() : '';
  const conv: any = await OrderConversation.findOneAndUpdate(
    { order: cleanOrderId },
    { $inc: { moderationAuditCount: 1 } },
    { returnDocument: 'after' }
  ).lean();

  if (!conv) {
    throw new OrderMessagingError(
      404,
      'No customer-merchant conversation exists for this order.',
      'CONVERSATION_NOT_FOUND'
    );
  }

  const messages = await OrderConversationMessage.find({ conversation: String(conv._id) })
    .sort({ createdAt: 1 })
    .limit(100)
    .lean();

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorEmail: params.actorEmail || '',
    actorRole: 'superadmin',
    action: 'order_conversation.moderation_viewed',
    targetType: 'order_conversation',
    targetId: String(conv._id),
    reason: cleanReason.slice(0, 500),
    details: {
      orderId: cleanOrderId,
      orderNumber: conv.orderNumber,
      businessId: conv.business,
      disputeId: cleanDisputeId || null,
      messagesReviewedCount: messages.length,
    },
  });

  return {
    conversation: {
      _id: String(conv._id),
      order: String(conv.order),
      orderNumber: String(conv.orderNumber),
      businessName: String(conv.businessName),
      customerDisplayName: String(conv.customerDisplayName),
      merchantDisplayName: String(conv.merchantDisplayName),
      messageCount: Number(conv.messageCount || messages.length),
      moderationAuditCount: Number(conv.moderationAuditCount || 1),
    },
    messages: messages.map(serializeMessageForParticipant),
    auditRecorded: true,
  };
}
