import {
  AuditLog,
  Business,
  Notification,
  Order,
  User,
} from '../db/db.js';
import { sanitizeOrderForCaller } from './pickupOtp.service.js';
import { restockOrderInventoryOnce } from './inventory.service.js';
import { restoreCouponForOrderIfPermitted } from './offer.service.js';
import { reverseOrderLoyaltyAndReferralOnRefundOrCancel } from './referral.service.js';
import { syncOfflineCollectionCancelledIfPending } from './payment.service.js';
import { ensureRefundRequestForCancelledPaidOrderOnce } from './cancellationRefund.service.js';
import { cancelDeliveryOrderWithProviderSync, DeliveryFailureError } from './deliveryFailure.service.js';

export class SuperAdminOrderError extends Error {
  statusCode: number;
  code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'SuperAdminOrderError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

const VALID_ORDER_STATUS_FILTERS = new Set([
  'all',
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
  'Completed',
  'Cancelled',
  'Rejected',
  'processing',
  'awaiting_fulfilment',
  'cancellation_requested',
  'refund_requested',
  'escalated',
]);

const VALID_PAYMENT_STATUS_FILTERS = new Set([
  'all',
  'pending',
  'paid',
  'failed',
  'refunded',
  'partially_refunded',
  'awaiting_payment',
]);

const VALID_PAYMENT_METHOD_FILTERS = new Set(['all', 'online', 'cod', 'pay_at_store']);
const VALID_FULFILMENT_FILTERS = new Set(['all', 'pickup', 'delivery']);
const VALID_SORTS = new Set(['newest', 'oldest', 'amount_desc', 'amount_asc']);
const CANCELLABLE_ORDER_STATUSES = ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'];
const TERMINALLY_CLOSED_ACTIVE_TP_STATUSES = new Set(['delivered', 'cancelled', 'failed']);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateOrderId(rawId: unknown): string {
  const clean = String(rawId || '').trim();
  if (!clean || !VALID_ID_RE.test(clean)) {
    throw new SuperAdminOrderError(400, 'Invalid order ID.', 'INVALID_ORDER_ID');
  }
  return clean;
}

export function deriveEffectivePaymentStatus(order: any):
  | 'pending'
  | 'paid'
  | 'partially_refunded'
  | 'refunded'
  | 'failed' {
  const status = String(order?.paymentStatus || 'pending');
  if (status === 'refunded') return 'refunded';
  if (status === 'failed') return 'failed';
  if (status === 'paid') {
    const refundedAmt = Number(order?.refundedAmount || 0);
    const capturedAmt = Number(order?.capturedAmount || order?.totalAmount || 0);
    if (refundedAmt > 0 && refundedAmt < capturedAmt) {
      return 'partially_refunded';
    }
    return 'paid';
  }
  return 'pending';
}

export function deriveOfflineCollectionStatus(order: any): string | null {
  const method = String(order?.paymentMethod || '');
  if (method !== 'cod' && method !== 'pay_at_store') return null;
  if (order?.offlinePayment?.collectionStatus) return String(order.offlinePayment.collectionStatus);
  if (order?.paymentStatus === 'paid') return 'collection_confirmed';
  if (order?.paymentStatus === 'refunded') return 'refunded';
  if (order?.paymentStatus === 'failed') return 'failed';
  if (order?.orderStatus === 'Cancelled' || order?.orderStatus === 'Rejected') return 'cancelled';
  return 'pending_collection';
}

function computeOrderItemUnits(items: any[]): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum, item) => sum + Math.max(1, Number(item?.quantity || 1)), 0);
}

function serializeSuperAdminOrderSummary(doc: any) {
  const base = sanitizeOrderForCaller(doc, 'admin');
  const bizDoc = doc.bizDoc || null;
  const ownerDoc = doc.merchantDoc || null;
  const custDoc = doc.customerDoc || null;

  return {
    ...base,
    itemLineCount: Array.isArray(base.items) ? base.items.length : 0,
    itemCount: computeOrderItemUnits(base.items),
    effectivePaymentStatus: deriveEffectivePaymentStatus(base),
    offlineCollectionStatus: deriveOfflineCollectionStatus(base),
    customerInfo: {
      _id: String(custDoc?._id || base.customer || ''),
      name: String(base.customerName || custDoc?.name || 'Customer'),
      email: String(custDoc?.email || ''),
      phone: String(base.phone || custDoc?.phone || ''),
    },
    businessInfo: {
      _id: String(bizDoc?._id || base.business || ''),
      name: String(base.businessName || bizDoc?.name || 'Local Store'),
      slug: String(bizDoc?.slug || ''),
      city: String(bizDoc?.city || ''),
      status: String(bizDoc?.status || 'active'),
    },
    merchantInfo: {
      _id: String(ownerDoc?._id || bizDoc?.owner || ''),
      name: String(ownerDoc?.name || 'Merchant'),
      email: String(ownerDoc?.email || ''),
      status: String(ownerDoc?.status || 'active'),
    },
  };
}

export async function listSuperAdminOrders(params: {
  q?: unknown;
  orderStatus?: unknown;
  paymentStatus?: unknown;
  paymentMethod?: unknown;
  fulfilmentMethod?: unknown;
  deliveryType?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  minAmount?: unknown;
  maxAmount?: unknown;
  businessId?: unknown;
  merchantId?: unknown;
  escalatedOnly?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const orderStatus = typeof params.orderStatus === 'string' && params.orderStatus.trim()
    ? params.orderStatus.trim()
    : 'all';
  const paymentStatus = typeof params.paymentStatus === 'string' && params.paymentStatus.trim()
    ? params.paymentStatus.trim()
    : 'all';
  const paymentMethod = typeof params.paymentMethod === 'string' && params.paymentMethod.trim()
    ? params.paymentMethod.trim().toLowerCase()
    : 'all';
  const rawFulfilment = params.fulfilmentMethod ?? params.deliveryType;
  const fulfilmentMethod = typeof rawFulfilment === 'string' && rawFulfilment.trim()
    ? rawFulfilment.trim().toLowerCase()
    : 'all';
  const range = typeof params.range === 'string' && params.range.trim()
    ? params.range.trim().toLowerCase()
    : 'all';
  const sort = typeof params.sort === 'string' && params.sort.trim()
    ? params.sort.trim().toLowerCase()
    : 'newest';
  const escalatedOnly =
    params.escalatedOnly === true || String(params.escalatedOnly || '').toLowerCase() === 'true';

  if (!VALID_ORDER_STATUS_FILTERS.has(orderStatus)) {
    throw new SuperAdminOrderError(400, `Invalid orderStatus filter "${orderStatus}".`);
  }
  if (!VALID_PAYMENT_STATUS_FILTERS.has(paymentStatus)) {
    throw new SuperAdminOrderError(400, `Invalid paymentStatus filter "${paymentStatus}".`);
  }
  if (!VALID_PAYMENT_METHOD_FILTERS.has(paymentMethod)) {
    throw new SuperAdminOrderError(400, `Invalid paymentMethod filter "${paymentMethod}".`);
  }
  if (!VALID_FULFILMENT_FILTERS.has(fulfilmentMethod)) {
    throw new SuperAdminOrderError(400, `Invalid fulfilmentMethod filter "${fulfilmentMethod}".`);
  }
  if (!['all', 'today', '7d', '30d', 'custom'].includes(range)) {
    throw new SuperAdminOrderError(400, `Invalid date range "${range}". Allowed: all, today, 7d, 30d, custom.`);
  }
  if (!VALID_SORTS.has(sort)) {
    throw new SuperAdminOrderError(400, `Invalid sort option "${sort}". Allowed: newest, oldest, amount_desc, amount_asc.`);
  }

  let parsedMinAmount: number | null = null;
  if (params.minAmount !== undefined && params.minAmount !== null && String(params.minAmount).trim() !== '') {
    const val = Number(params.minAmount);
    if (!Number.isFinite(val) || val < 0) {
      throw new SuperAdminOrderError(400, 'Minimum order amount must be a non-negative number.');
    }
    parsedMinAmount = val;
  }

  let parsedMaxAmount: number | null = null;
  if (params.maxAmount !== undefined && params.maxAmount !== null && String(params.maxAmount).trim() !== '') {
    const val = Number(params.maxAmount);
    if (!Number.isFinite(val) || val < 0) {
      throw new SuperAdminOrderError(400, 'Maximum order amount must be a non-negative number.');
    }
    parsedMaxAmount = val;
  }

  if (parsedMinAmount !== null && parsedMaxAmount !== null && parsedMinAmount > parsedMaxAmount) {
    throw new SuperAdminOrderError(400, 'Minimum order amount cannot exceed maximum order amount.');
  }

  let dateFrom: Date | null = null;
  let dateTo: Date | null = null;
  if (range !== 'all') {
    const now = new Date();
    if (range === 'today') {
      dateFrom = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (range === '7d') {
      dateFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    } else if (range === '30d') {
      dateFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }
  }
  if (typeof params.startDate === 'string' && params.startDate.trim()) {
    const d = new Date(params.startDate.trim());
    if (Number.isNaN(d.getTime())) {
      throw new SuperAdminOrderError(400, 'Invalid startDate format.');
    }
    dateFrom = d;
  }
  if (typeof params.endDate === 'string' && params.endDate.trim()) {
    const rawEnd = params.endDate.trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? new Date(`${rawEnd}T23:59:59.999Z`) : new Date(rawEnd);
    if (Number.isNaN(d.getTime())) {
      throw new SuperAdminOrderError(400, 'Invalid endDate format.');
    }
    dateTo = d;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new SuperAdminOrderError(400, 'Start date cannot be later than end date.');
  }

  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));

  const preMatch: Record<string, any> = {};
  const andConditions: Record<string, any>[] = [];

  if (typeof params.businessId === 'string' && params.businessId.trim() && params.businessId !== 'all') {
    const bizId = params.businessId.trim();
    if (!VALID_ID_RE.test(bizId)) {
      throw new SuperAdminOrderError(400, 'Invalid businessId filter.');
    }
    preMatch.business = bizId;
  }

  if (fulfilmentMethod !== 'all') {
    preMatch.deliveryType = fulfilmentMethod;
  }

  if (paymentMethod === 'online') {
    preMatch.paymentMethod = { $in: ['online', 'razorpay'] };
  } else if (paymentMethod !== 'all') {
    preMatch.paymentMethod = paymentMethod;
  }

  if (dateFrom || dateTo) {
    preMatch.createdAt = {
      ...(dateFrom ? { $gte: dateFrom } : {}),
      ...(dateTo ? { $lte: dateTo } : {}),
    };
  }

  if (parsedMinAmount !== null || parsedMaxAmount !== null) {
    preMatch.totalAmount = {
      ...(parsedMinAmount !== null ? { $gte: parsedMinAmount } : {}),
      ...(parsedMaxAmount !== null ? { $lte: parsedMaxAmount } : {}),
    };
  }

  if (escalatedOnly) {
    preMatch['investigation.isEscalated'] = true;
  }

  // Order status filter
  if (orderStatus === 'processing') {
    andConditions.push({ orderStatus: { $in: ['Accepted', 'Preparing', 'Ready', 'Out for Delivery'] } });
  } else if (orderStatus === 'awaiting_fulfilment') {
    andConditions.push({
      orderStatus: { $in: ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'] },
      paymentStatus: { $ne: 'failed' },
    });
  } else if (orderStatus === 'cancellation_requested') {
    andConditions.push({ 'cancellationRequest.status': 'Requested' });
  } else if (orderStatus === 'refund_requested') {
    andConditions.push({
      $or: [
        { 'refundRequest.status': { $in: ['Requested', 'Under Review', 'Approved', 'Processing', 'Pending'] } },
        { refunds: { $elemMatch: { status: { $in: ['Requested', 'Under Review', 'Approved', 'Processing', 'Pending'] } } } },
      ],
    });
  } else if (orderStatus === 'escalated') {
    andConditions.push({ 'investigation.isEscalated': true });
  } else if (orderStatus !== 'all') {
    andConditions.push({ orderStatus });
  }

  // Payment status filter
  if (paymentStatus === 'awaiting_payment') {
    andConditions.push({
      paymentStatus: 'pending',
      orderStatus: { $nin: ['Cancelled', 'Rejected'] },
    });
  } else if (paymentStatus === 'partially_refunded') {
    andConditions.push({
      paymentStatus: 'paid',
      refundedAmount: { $gt: 0 },
      $expr: {
        $lt: [
          { $ifNull: ['$refundedAmount', 0] },
          {
            $cond: [
              { $gt: [{ $ifNull: ['$capturedAmount', 0] }, 0] },
              '$capturedAmount',
              '$totalAmount',
            ],
          },
        ],
      },
    });
  } else if (paymentStatus === 'paid') {
    andConditions.push({
      paymentStatus: 'paid',
      $or: [{ refundedAmount: { $exists: false } }, { refundedAmount: null }, { refundedAmount: { $lte: 0 } }],
    });
  } else if (paymentStatus !== 'all') {
    andConditions.push({ paymentStatus });
  }

  if (andConditions.length > 0) {
    preMatch.$and = andConditions;
  }

  let sortStage: Record<string, 1 | -1> = { createdAt: -1, _id: -1 };
  if (sort === 'oldest') sortStage = { createdAt: 1, _id: 1 };
  else if (sort === 'amount_desc') sortStage = { totalAmount: -1, createdAt: -1 };
  else if (sort === 'amount_asc') sortStage = { totalAmount: 1, createdAt: -1 };

  const pipeline: any[] = [
    ...(Object.keys(preMatch).length > 0 ? [{ $match: preMatch }] : []),
    {
      $lookup: {
        from: 'businesses',
        localField: 'business',
        foreignField: '_id',
        as: 'bizArr',
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'customer',
        foreignField: '_id',
        as: 'custArr',
      },
    },
    {
      $addFields: {
        bizDoc: { $arrayElemAt: ['$bizArr', 0] },
        customerDoc: { $arrayElemAt: ['$custArr', 0] },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'bizDoc.owner',
        foreignField: '_id',
        as: 'merchArr',
      },
    },
    {
      $addFields: {
        merchantDoc: { $arrayElemAt: ['$merchArr', 0] },
      },
    },
  ];

  const postLookupMatch: Record<string, any> = {};
  if (typeof params.merchantId === 'string' && params.merchantId.trim() && params.merchantId !== 'all') {
    const mId = params.merchantId.trim();
    if (!VALID_ID_RE.test(mId)) {
      throw new SuperAdminOrderError(400, 'Invalid merchantId filter.');
    }
    postLookupMatch['merchantDoc._id'] = mId;
  }

  if (q) {
    const rx = new RegExp(escapeRegex(q), 'i');
    postLookupMatch.$or = [
      { _id: rx },
      { orderNumber: rx },
      { customerName: rx },
      { 'customerDoc.name': rx },
      { 'customerDoc.email': rx },
      { businessName: rx },
      { 'bizDoc.name': rx },
      { 'merchantDoc.name': rx },
      { 'merchantDoc.email': rx },
      { paymentReference: rx },
      { 'paymentGateway.providerPaymentId': rx },
    ];
  }

  if (Object.keys(postLookupMatch).length > 0) {
    pipeline.push({ $match: postLookupMatch });
  }

  pipeline.push({
    $project: {
      bizArr: 0,
      custArr: 0,
      merchArr: 0,
      idempotencyRequestHash: 0,
      'pickupOtp.otpHash': 0,
      'pickupOtp.salt': 0,
      'customerDoc.password': 0,
      'customerDoc.tokenVersion': 0,
      'customerDoc.passwordResetTokenHash': 0,
      'customerDoc.addresses': 0,
      'merchantDoc.password': 0,
      'merchantDoc.tokenVersion': 0,
      'merchantDoc.passwordResetTokenHash': 0,
      'merchantDoc.addresses': 0,
    },
  });

  pipeline.push({
    $facet: {
      items: [{ $sort: sortStage }, { $skip: (pageNum - 1) * limitNum }, { $limit: limitNum }],
      totalCount: [{ $count: 'count' }],
    },
  });

  const [aggResult, summaryAgg, businessesList] = await Promise.all([
    Order.aggregate(pipeline),
    Order.aggregate([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          pendingOrders: {
            $sum: { $cond: [{ $eq: ['$orderStatus', 'Pending'] }, 1, 0] },
          },
          processingOrders: {
            $sum: {
              $cond: [
                { $in: ['$orderStatus', ['Accepted', 'Preparing', 'Ready', 'Out for Delivery']] },
                1,
                0,
              ],
            },
          },
          completedOrders: {
            $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] },
          },
          cancelledOrders: {
            $sum: {
              $cond: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }, 1, 0],
            },
          },
          awaitingPaymentOrders: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$paymentStatus', 'pending'] },
                    { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          awaitingFulfilmentOrders: {
            $sum: {
              $cond: [
                {
                  $and: [
                    {
                      $in: [
                        '$orderStatus',
                        ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery'],
                      ],
                    },
                    { $ne: ['$paymentStatus', 'failed'] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          escalatedOrders: {
            $sum: {
              $cond: [{ $eq: ['$investigation.isEscalated', true] }, 1, 0],
            },
          },
          pendingCancellationRequests: {
            $sum: {
              $cond: [{ $eq: ['$cancellationRequest.status', 'Requested'] }, 1, 0],
            },
          },
          pendingRefundRequests: {
            $sum: {
              $cond: [
                {
                  $in: [
                    '$refundRequest.status',
                    ['Requested', 'Under Review', 'Approved', 'Processing', 'Pending'],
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
    Business.find({ isDeleted: { $ne: true } })
      .select('_id name owner status')
      .sort({ name: 1 })
      .lean(),
  ]);

  const ownerIds = Array.from(new Set(businessesList.map((b: any) => String(b.owner)).filter(Boolean)));
  const merchantsList =
    ownerIds.length > 0
      ? await User.find({ _id: { $in: ownerIds } }).select('_id name email').sort({ name: 1 }).lean()
      : [];

  const facet = aggResult[0] || { items: [], totalCount: [] };
  const totalFiltered = Number(facet.totalCount?.[0]?.count || 0);
  const rawItems = facet.items || [];
  const s = summaryAgg[0] || {};

  return {
    orders: rawItems.map(serializeSuperAdminOrderSummary),
    pagination: {
      page: pageNum,
      limit: limitNum,
      total: totalFiltered,
      totalPages: Math.max(1, Math.ceil(totalFiltered / limitNum)),
    },
    summary: {
      totalOrders: Number(s.totalOrders || 0),
      pendingOrders: Number(s.pendingOrders || 0),
      processingOrders: Number(s.processingOrders || 0),
      completedOrders: Number(s.completedOrders || 0),
      cancelledOrders: Number(s.cancelledOrders || 0),
      awaitingPaymentOrders: Number(s.awaitingPaymentOrders || 0),
      awaitingFulfilmentOrders: Number(s.awaitingFulfilmentOrders || 0),
      escalatedOrders: Number(s.escalatedOrders || 0),
      pendingCancellationRequests: Number(s.pendingCancellationRequests || 0),
      pendingRefundRequests: Number(s.pendingRefundRequests || 0),
    },
    filterOptions: {
      businesses: businessesList.map((b: any) => ({
        _id: String(b._id),
        name: String(b.name || ''),
        status: String(b.status || ''),
      })),
      merchants: merchantsList.map((m: any) => ({
        _id: String(m._id),
        name: String(m.name || ''),
        email: String(m.email || ''),
      })),
    },
  };
}

export async function getSuperAdminOrderDetail(rawOrderId: string) {
  const orderId = validateOrderId(rawOrderId);
  const order = await Order.findById(orderId).lean();
  if (!order) {
    throw new SuperAdminOrderError(404, 'Order not found.', 'NOT_FOUND');
  }

  const [customerDoc, businessDoc, auditLogs] = await Promise.all([
    User.findById(order.customer).select('_id name email phone status createdAt').lean(),
    Business.findById(order.business).select('_id name slug owner category city state phone status').lean(),
    AuditLog.find({ targetType: 'order', targetId: String(order._id) })
      .sort({ createdAt: -1 })
      .limit(40)
      .lean(),
  ]);

  const merchantDoc = businessDoc?.owner
    ? await User.findById(businessDoc.owner).select('_id name email phone status role').lean()
    : null;

  const serializedOrder = serializeSuperAdminOrderSummary({
    ...order,
    customerDoc,
    bizDoc: businessDoc,
    merchantDoc,
  });

  return {
    order: serializedOrder,
    customer: customerDoc
      ? {
          _id: String(customerDoc._id),
          name: String(customerDoc.name || order.customerName || ''),
          email: String(customerDoc.email || ''),
          phone: String(order.phone || customerDoc.phone || ''),
          status: String(customerDoc.status || 'active'),
        }
      : {
          _id: String(order.customer),
          name: String(order.customerName || ''),
          email: '',
          phone: String(order.phone || ''),
          status: 'unknown',
        },
    business: businessDoc
      ? {
          _id: String(businessDoc._id),
          name: String(businessDoc.name || order.businessName || ''),
          slug: String(businessDoc.slug || ''),
          category: String(businessDoc.category || ''),
          city: String(businessDoc.city || ''),
          state: String(businessDoc.state || ''),
          phone: String(businessDoc.phone || ''),
          status: String(businessDoc.status || 'active'),
        }
      : {
          _id: String(order.business),
          name: String(order.businessName || ''),
          slug: '',
          category: '',
          city: '',
          state: '',
          phone: '',
          status: 'unknown',
        },
    merchant: merchantDoc
      ? {
          _id: String(merchantDoc._id),
          name: String(merchantDoc.name || ''),
          email: String(merchantDoc.email || ''),
          phone: String(merchantDoc.phone || ''),
          role: String(merchantDoc.role || 'owner'),
          status: String(merchantDoc.status || 'active'),
        }
      : null,
    auditLogs: auditLogs.map((l: any) => ({
      _id: String(l._id),
      action: String(l.action || ''),
      actor: String(l.actor || ''),
      actorRole: String(l.actorRole || ''),
      actorEmail: String(l.actorEmail || ''),
      details: l.details || {},
      createdAt: l.createdAt,
    })),
  };
}

export async function addSuperAdminOrderNote(params: {
  orderId: unknown;
  note: unknown;
  actor: { _id: string; name?: string; email?: string; role: string };
}) {
  const orderId = validateOrderId(params.orderId);
  const cleanNote = typeof params.note === 'string' ? params.note.trim().slice(0, 500) : '';
  if (cleanNote.length < 3) {
    throw new SuperAdminOrderError(
      400,
      'Internal admin note must be at least 3 characters.',
      'NOTE_REQUIRED'
    );
  }

  const now = new Date();
  const noteEntry = {
    note: cleanNote,
    actor: String(params.actor._id),
    actorName: params.actor.name || params.actor.email || 'SuperAdmin',
    actorEmail: params.actor.email || '',
    actorRole: params.actor.role,
    createdAt: now,
  };

  const updated = await Order.findByIdAndUpdate(
    orderId,
    { $push: { adminNotes: noteEntry } },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new SuperAdminOrderError(404, 'Order not found.', 'NOT_FOUND');
  }

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: 'superadmin.order.note_added',
    targetType: 'order',
    targetId: String(updated._id),
    details: { orderNumber: updated.orderNumber, note: cleanNote },
  });

  return getSuperAdminOrderDetail(String(updated._id));
}

export async function escalateOrResolveSuperAdminOrder(params: {
  orderId: unknown;
  action: unknown;
  priority?: unknown;
  reason: unknown;
  actor: { _id: string; email?: string; role: string };
}) {
  const orderId = validateOrderId(params.orderId);
  const action = String(params.action || '').trim().toLowerCase();
  if (action !== 'escalate' && action !== 'resolve') {
    throw new SuperAdminOrderError(400, 'Action must be either "escalate" or "resolve".');
  }

  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 400) : '';
  if (cleanReason.length < 3) {
    throw new SuperAdminOrderError(
      400,
      'A clear reason (at least 3 characters) is required for order escalation or resolution.',
      'REASON_REQUIRED'
    );
  }

  const priorityRaw = typeof params.priority === 'string' ? params.priority.trim().toLowerCase() : 'high';
  if (!['normal', 'high', 'critical'].includes(priorityRaw)) {
    throw new SuperAdminOrderError(400, 'Priority must be normal, high, or critical.');
  }
  const priority = priorityRaw as 'normal' | 'high' | 'critical';

  const existing = await Order.findById(orderId).select('_id orderNumber investigation').lean();
  if (!existing) {
    throw new SuperAdminOrderError(404, 'Order not found.', 'NOT_FOUND');
  }

  const currentlyEscalated = Boolean(existing.investigation?.isEscalated);
  if (action === 'escalate' && currentlyEscalated) {
    throw new SuperAdminOrderError(
      409,
      'Order is already flagged/escalated for investigation.',
      'DUPLICATE_ESCALATION'
    );
  }
  if (action === 'resolve' && !currentlyEscalated) {
    throw new SuperAdminOrderError(
      409,
      'Order does not have an active investigation escalation to resolve.',
      'NOT_ESCALATED'
    );
  }

  const now = new Date();
  const filter =
    action === 'escalate'
      ? { _id: orderId, 'investigation.isEscalated': { $ne: true } }
      : { _id: orderId, 'investigation.isEscalated': true };

  const setPayload =
    action === 'escalate'
      ? {
          'investigation.isEscalated': true,
          'investigation.priority': priority,
          'investigation.reason': cleanReason,
          'investigation.flaggedBy': String(params.actor._id),
          'investigation.flaggedByEmail': params.actor.email || '',
          'investigation.flaggedAt': now,
          'investigation.resolvedBy': null,
          'investigation.resolvedAt': null,
          'investigation.resolutionNote': '',
        }
      : {
          'investigation.isEscalated': false,
          'investigation.resolvedBy': String(params.actor._id),
          'investigation.resolvedAt': now,
          'investigation.resolutionNote': cleanReason,
        };

  const historyEntry = {
    action: action === 'escalate' ? ('escalated' as const) : ('resolved' as const),
    priority: action === 'escalate' ? priority : ((existing.investigation?.priority || 'normal') as 'normal' | 'high' | 'critical'),
    reason: cleanReason,
    actor: String(params.actor._id),
    actorEmail: params.actor.email || '',
    actorRole: params.actor.role,
    timestamp: now,
  };

  const updateQuery =
    action === 'escalate' && (!existing.investigation || typeof existing.investigation !== 'object')
      ? {
          $set: {
            investigation: {
              isEscalated: true,
              priority,
              reason: cleanReason,
              flaggedBy: String(params.actor._id),
              flaggedByEmail: params.actor.email || '',
              flaggedAt: now,
              resolvedBy: null,
              resolvedAt: null,
              resolutionNote: '',
              history: [historyEntry],
            },
          },
        }
      : {
          $set: setPayload,
          $push: { 'investigation.history': historyEntry },
        };

  const updated = await Order.findOneAndUpdate(
    filter,
    updateQuery,
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new SuperAdminOrderError(
      409,
      'Order investigation status changed concurrently. Please refresh and retry.',
      'CONCURRENT_STATE_CONFLICT'
    );
  }

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: action === 'escalate' ? 'superadmin.order.escalated' : 'superadmin.order.escalation_resolved',
    targetType: 'order',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      priority: historyEntry.priority,
      reason: cleanReason,
    },
  });

  return getSuperAdminOrderDetail(String(updated._id));
}

export async function cancelSuperAdminOrder(params: {
  orderId: unknown;
  reason: unknown;
  actor: { _id: string; name?: string; email?: string; role: string };
}) {
  const orderId = validateOrderId(params.orderId);
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 400) : '';
  if (cleanReason.length < 3) {
    throw new SuperAdminOrderError(
      400,
      'A clear reason (at least 3 characters) is required when cancelling an order.',
      'REASON_REQUIRED'
    );
  }

  const order = await Order.findById(orderId);
  if (!order) {
    throw new SuperAdminOrderError(404, 'Order not found.', 'NOT_FOUND');
  }

  if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected') {
    throw new SuperAdminOrderError(
      409,
      `Order #${order.orderNumber} is already "${order.orderStatus}". Duplicate cancellation blocked.`,
      'ALREADY_CANCELLED'
    );
  }

  if (order.orderStatus === 'Completed') {
    throw new SuperAdminOrderError(
      400,
      'Completed orders cannot be cancelled. Use the verified refund workflow instead.',
      'CANNOT_CANCEL_COMPLETED'
    );
  }

  if (!CANCELLABLE_ORDER_STATUSES.includes(order.orderStatus)) {
    throw new SuperAdminOrderError(
      400,
      `Order in status "${order.orderStatus}" is not eligible for cancellation.`,
      'INVALID_ORDER_TRANSITION'
    );
  }

  // If third-party delivery booking is active, delegate cleanly to existing provider cancellation workflow
  const hasActiveThirdPartyBooking =
    order.deliveryType === 'delivery' &&
    order.deliveryFulfillmentMode === 'third_party' &&
    Boolean(order.thirdPartyDelivery?.bookingId) &&
    !TERMINALLY_CLOSED_ACTIVE_TP_STATUSES.has(String(order.thirdPartyDelivery?.status || ''));

  if (hasActiveThirdPartyBooking) {
    try {
      const tpResult = await cancelDeliveryOrderWithProviderSync({
        orderId: String(order._id),
        actorId: String(params.actor._id),
        actorName: params.actor.name || params.actor.email || 'SuperAdmin',
        actorRole: params.actor.role,
        code: 'cancelled_before_dispatch',
        reason: cleanReason,
        note: `SuperAdmin order cancellation: ${cleanReason}`,
      });
      const detail = await getSuperAdminOrderDetail(String(tpResult.order._id));
      return {
        ...detail,
        refundRequestCreated: tpResult.refundRequestCreated,
      };
    } catch (err: any) {
      if (err instanceof DeliveryFailureError) {
        throw new SuperAdminOrderError(err.statusCode, err.message, err.code);
      }
      throw err;
    }
  }

  const now = new Date();
  const currentStatus = order.orderStatus;
  const auditReason = `[SuperAdmin Cancelled] ${cleanReason}`;

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, orderStatus: currentStatus },
    {
      $set: {
        orderStatus: 'Cancelled',
        lastStatusUpdateAt: now,
      },
      $push: {
        statusHistory: {
          previousStatus: currentStatus,
          newStatus: 'Cancelled',
          actor: String(params.actor._id),
          actorRole: params.actor.role,
          source: 'admin',
          reason: auditReason,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new SuperAdminOrderError(
      409,
      'Order status changed concurrently. Please refresh and retry.',
      'CONCURRENT_STATE_CONFLICT'
    );
  }

  // Restore inventory strictly once
  try {
    await restockOrderInventoryOnce({
      orderId: String(updated._id),
      movementType: 'order_cancellation',
      reason: auditReason,
      actorId: String(params.actor._id),
      actorName: params.actor.name || params.actor.email || 'SuperAdmin',
      actorRole: params.actor.role,
    });
  } catch (err) {
    console.error(`[SuperAdmin Cancel Stock Restore Error] Order ${updated._id}:`, err);
  }

  // Sync COD/pay-at-store pending collection cleanly to cancelled
  await syncOfflineCollectionCancelledIfPending({
    orderId: String(updated._id),
    actorId: String(params.actor._id),
    actorRole: params.actor.role,
    actorName: params.actor.name || params.actor.email || 'SuperAdmin',
    reason: auditReason,
  });

  try {
    await restoreCouponForOrderIfPermitted({
      order: updated,
      trigger: 'cancelled',
      actorId: String(params.actor._id),
      actorRole: params.actor.role,
      reason: auditReason,
    });
  } catch (couponErr) {
    console.warn('[SuperAdmin Cancel Coupon Restore Warning]:', couponErr);
  }

  try {
    await reverseOrderLoyaltyAndReferralOnRefundOrCancel({
      order: updated,
      trigger: 'cancelled',
      trancheKey: `superadmin_cancel:${String(updated._id)}`,
      actorId: String(params.actor._id),
      actorRole: params.actor.role,
      reason: auditReason,
    });
  } catch (loyaltyErr) {
    console.warn('[SuperAdmin Cancel Loyalty Reversal Warning]:', loyaltyErr);
  }

  // If payment was verified paid, create refund request cleanly via existing refund workflow (never faking refunded!)
  const refundSync = await ensureRefundRequestForCancelledPaidOrderOnce({
    orderId: String(updated._id),
    actorId: String(params.actor._id),
    actorRole: params.actor.role,
    reason: 'Order cancelled after payment',
    explanation: auditReason,
  });

  await AuditLog.create({
    actor: String(params.actor._id),
    actorRole: params.actor.role,
    actorEmail: params.actor.email || '',
    action: 'superadmin.order.cancelled',
    targetType: 'order',
    targetId: String(updated._id),
    details: {
      orderNumber: updated.orderNumber,
      previousStatus: currentStatus,
      reason: cleanReason,
      paymentStatus: updated.paymentStatus,
      refundRequestCreated: refundSync.created,
    },
  });

  // Notify customer and merchant owner
  try {
    const biz = await Business.findById(updated.business).select('owner name').lean();
    const notifications: any[] = [
      {
        user: String(updated.customer),
        title: `Order #${updated.orderNumber} Cancelled`,
        message: `Your order #${updated.orderNumber} from ${updated.businessName} was cancelled by platform administration. Reason: ${cleanReason}${refundSync.created ? ' A refund request has been queued automatically.' : ''}`,
        type: 'order',
        relatedId: String(updated._id),
        isRead: false,
      },
    ];
    if (biz?.owner) {
      notifications.push({
        user: String(biz.owner),
        title: `Order #${updated.orderNumber} Cancelled by SuperAdmin`,
        message: `Order #${updated.orderNumber} (${updated.businessName}) was cancelled by platform administration. Reason: ${cleanReason}`,
        type: 'order',
        relatedId: String(updated._id),
        isRead: false,
      });
    }
    await Notification.insertMany(notifications);
  } catch {
    // Non-blocking notifications
  }

  const detail = await getSuperAdminOrderDetail(String(updated._id));
  return {
    ...detail,
    refundRequestCreated: refundSync.created,
  };
}
