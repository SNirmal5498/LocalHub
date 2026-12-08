import {
  AuditLog,
  Business,
  Category,
  CommissionRecord,
  Order,
  PaymentWebhookEvent,
  Settlement,
  User,
} from '../db/db.js';
import {
  buildNeutralFallbackConfig,
  computeOrderEarningsBreakdown,
  getAdminMerchantPayableBalances,
  resolveActivePlatformSettings,
  resolveCommissionAndPayoutConfig,
  ResolvedCommissionRule,
} from './earnings.service.js';
import {
  computeRefundBalanceSummary,
  getNormalizedRefundListForOrder,
} from './payment.service.js';
import {
  serializePaymentGatewayForCaller,
  serializeRefundForCaller,
} from './paymentProvider/helpers.js';
import {
  getPaymentProviderConfigStatus,
  getPayoutProviderConfigStatus,
} from './paymentProvider/registry.js';
import { fromPaise, toPaise } from '../utils/currency.js';

export class SuperAdminPaymentError extends Error {
  statusCode: number;
  code?: string;

  constructor(statusCode: number, message: string, code?: string) {
    super(message);
    this.name = 'SuperAdminPaymentError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;
const VALID_PAYMENT_STATUS_FILTERS = new Set([
  'all',
  'pending',
  'paid',
  'partially_refunded',
  'refunded',
  'failed',
]);
const VALID_PAYMENT_METHOD_FILTERS = new Set(['all', 'online', 'cod', 'pay_at_store']);
const VALID_PAYMENT_SORTS = new Set(['newest', 'oldest', 'amount_desc', 'amount_asc']);
const VALID_DATE_RANGES = new Set(['all', 'today', '7d', '30d', 'custom']);
const VALID_OFFLINE_COLLECTION_STATUSES = new Set([
  'all',
  'pending_collection',
  'collection_confirmed',
  'failed',
  'cancelled',
  'refunded',
  'issue_reported',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateId(rawId: unknown, label = 'order ID'): string {
  const clean = String(rawId || '').trim();
  if (!clean || !VALID_ID_RE.test(clean)) {
    throw new SuperAdminPaymentError(400, `Invalid ${label}.`, 'INVALID_ID');
  }
  return clean;
}

function parseDateWindow(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const range =
    typeof params.range === 'string' && params.range.trim()
      ? params.range.trim().toLowerCase()
      : 'all';
  if (!VALID_DATE_RANGES.has(range)) {
    throw new SuperAdminPaymentError(
      400,
      `Invalid date range "${range}". Allowed: all, today, 7d, 30d, custom.`
    );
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
      throw new SuperAdminPaymentError(400, 'Invalid startDate format.');
    }
    dateFrom = d;
  }
  if (typeof params.endDate === 'string' && params.endDate.trim()) {
    const rawEnd = params.endDate.trim();
    const d = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd)
      ? new Date(`${rawEnd}T23:59:59.999Z`)
      : new Date(rawEnd);
    if (Number.isNaN(d.getTime())) {
      throw new SuperAdminPaymentError(400, 'Invalid endDate format.');
    }
    dateTo = d;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new SuperAdminPaymentError(400, 'Start date cannot be later than end date.');
  }
  return { dateFrom, dateTo };
}

export type DerivedTransactionPaymentStatus =
  | 'pending'
  | 'paid'
  | 'partially_refunded'
  | 'refunded'
  | 'failed';

export function deriveTransactionPaymentStatus(order: any): DerivedTransactionPaymentStatus {
  const status = String(order?.paymentStatus || 'pending');
  if (status === 'refunded') return 'refunded';
  if (status === 'failed') return 'failed';
  if (status === 'paid') {
    const refundedPaise = toPaise(order?.refundedAmount || 0);
    const totalPaise = toPaise(order?.capturedAmount || order?.totalAmount || 0);
    if (refundedPaise > 0 && (totalPaise === 0 || refundedPaise < totalPaise)) {
      return 'partially_refunded';
    }
    if (totalPaise > 0 && refundedPaise >= totalPaise) {
      return 'refunded';
    }
    return 'paid';
  }
  return 'pending';
}

function resolveCollectedPaiseForOrder(order: any): number {
  const paymentStatus = String(order?.paymentStatus || 'pending');
  if (paymentStatus !== 'paid' && paymentStatus !== 'refunded') {
    return 0;
  }
  const method = String(order?.paymentMethod || 'online').toLowerCase();
  if (method === 'cod' || method === 'pay_at_store') {
    const explicitOffline = Number(order?.offlinePayment?.collectedAmount || 0);
    if (explicitOffline > 0) return toPaise(explicitOffline);
    return toPaise(order?.capturedAmount || order?.totalAmount || 0);
  }
  const explicitCaptured = Number(order?.capturedAmount || 0);
  return explicitCaptured > 0 ? toPaise(explicitCaptured) : toPaise(order?.totalAmount || 0);
}

function deriveSafeTransactionId(order: any): string {
  const method = String(order?.paymentMethod || 'online').toLowerCase();
  if (method === 'cod' || method === 'pay_at_store') {
    return (
      String(order?.offlinePayment?.collectionReference || '').trim() ||
      String(order?.paymentReference || '').trim() ||
      `COL-${String(order?.orderNumber || order?._id)}`
    );
  }
  return (
    String(order?.paymentGateway?.providerPaymentId || '').trim() ||
    String(order?.paymentReference || '').trim() ||
    String(order?.paymentGateway?.activeReceiptReference || '').trim() ||
    String(order?.paymentGateway?.providerOrderId || '').trim() ||
    `TXN-${String(order?.orderNumber || order?._id)}`
  );
}

function deriveGatewayReference(order: any): string | null {
  const method = String(order?.paymentMethod || 'online').toLowerCase();
  if (method === 'cod' || method === 'pay_at_store') {
    return (
      String(order?.offlinePayment?.collectionReference || '').trim() ||
      String(order?.paymentReference || '').trim() ||
      null
    );
  }
  return (
    String(order?.paymentGateway?.providerPaymentId || '').trim() ||
    String(order?.paymentGateway?.providerOrderId || '').trim() ||
    String(order?.paymentReference || '').trim() ||
    null
  );
}

function serializePaymentTransaction(doc: any) {
  const bizDoc = doc.bizDoc || null;
  const merchantDoc = doc.merchantDoc || null;
  const customerDoc = doc.customerDoc || null;

  const collectedPaise = resolveCollectedPaiseForOrder(doc);
  const refundedPaise =
    String(doc.paymentStatus) === 'refunded'
      ? Math.max(toPaise(doc.refundedAmount || 0), collectedPaise)
      : Math.min(collectedPaise || toPaise(doc.totalAmount || 0), Math.max(0, toPaise(doc.refundedAmount || 0)));

  const safePg = doc.paymentGateway ? serializePaymentGatewayForCaller(doc.paymentGateway, 'admin') : null;
  const derivedStatus = deriveTransactionPaymentStatus(doc);

  return {
    _id: String(doc._id),
    transactionId: deriveSafeTransactionId(doc),
    orderId: String(doc._id),
    orderNumber: String(doc.orderNumber || ''),
    customerId: String(doc.customer || ''),
    customerName: String(doc.customerName || customerDoc?.name || 'Customer'),
    customerEmail: String(customerDoc?.email || ''),
    customerPhone: String(doc.phone || customerDoc?.phone || ''),
    businessId: String(doc.business || ''),
    businessName: String(doc.businessName || bizDoc?.name || 'Store'),
    merchantId: String(merchantDoc?._id || bizDoc?.owner || ''),
    merchantName: String(merchantDoc?.name || 'Merchant'),
    merchantEmail: String(merchantDoc?.email || ''),
    paymentMethod: String(doc.paymentMethod || 'online'),
    amount: fromPaise(toPaise(doc.totalAmount || 0)),
    collectedAmount: fromPaise(collectedPaise),
    refundedAmount: fromPaise(refundedPaise),
    paymentStatus: derivedStatus,
    rawPaymentStatus: String(doc.paymentStatus || 'pending'),
    orderStatus: String(doc.orderStatus || 'Pending'),
    gatewayReference: deriveGatewayReference(doc),
    paymentReference: doc.paymentReference || null,
    gatewayProvider: safePg?.providerLabel || safePg?.providerKey || null,
    gatewayStatus: safePg?.status || null,
    reconciliationState: safePg?.reconciliationState || 'none',
    offlineCollectionStatus: doc.offlinePayment?.collectionStatus || null,
    collectorName: doc.offlinePayment?.collectorName || null,
    collectorRole: doc.offlinePayment?.collectorRole || null,
    collectedAt: doc.offlinePayment?.collectedAt || null,
    issueReported: Boolean(doc.offlinePayment?.issueReported),
    settlementId: doc.settlementId || null,
    settlementStatus: doc.settlementStatus || 'unsettled',
    transactionDate:
      doc.paymentConfirmedAt || doc.offlinePayment?.collectedAt || doc.updatedAt || doc.createdAt,
    createdAt: doc.createdAt,
  };
}

export async function computeSuperAdminPaymentsSummary() {
  const [
    allFinancialOrders,
    settlementStatusAgg,
    merchantBalances,
    activeSettings,
    businesses,
    activeCategories,
    webhookFailureCount,
  ] = await Promise.all([
    Order.find({})
      .select(
        '_id orderNumber business businessName subtotal discount taxAmount deliveryFee totalAmount capturedAmount refundedAmount paymentMethod paymentStatus paymentReference paymentConfirmedAt offlinePayment paymentGateway orderStatus financialSnapshot refunds refundRequest settlementId settlementStatus createdAt'
      )
      .lean(),
    Settlement.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalNet: { $sum: { $ifNull: ['$netSettlementAmount', 0] } },
        },
      },
    ]),
    getAdminMerchantPayableBalances(),
    resolveActivePlatformSettings(),
    Business.find({ isDeleted: { $ne: true } }).select('_id name category commissionRate').lean(),
    Category.find({ isActive: true }).select('name commissionRate').lean(),
    PaymentWebhookEvent.countDocuments({
      processingStatus: { $in: ['failed', 'unmatched'] },
    }),
  ]);

  const categoryRatesByName = new Map<string, number>();
  for (const cat of activeCategories as any[]) {
    if (typeof cat?.commissionRate === 'number' && Number.isFinite(cat.commissionRate)) {
      categoryRatesByName.set(String(cat.name), cat.commissionRate);
    }
  }

  const bizMap = new Map<string, any>();
  for (const b of businesses) bizMap.set(String(b._id), b);

  const ruleByBizId = new Map<string, ResolvedCommissionRule>();
  const neutralFallback = buildNeutralFallbackConfig(activeSettings);
  for (const b of businesses) {
    ruleByBizId.set(
      String(b._id),
      await resolveCommissionAndPayoutConfig(b, {
        settings: activeSettings,
        categoryRatesByName,
      })
    );
  }

  let totalCollectedPaymentsPaise = 0;
  let pendingPaymentsPaise = 0;
  let failedPaymentsPaise = 0;
  let refundedAmountPaise = 0;
  let totalPlatformCommissionPaise = 0;
  let totalMerchantEarningsPaise = 0;

  let collectedCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let refundedCount = 0;
  let discrepancyCount = 0;
  let codCollectedPaise = 0;
  let codPendingCollectionPaise = 0;

  for (const order of allFinancialOrders) {
    const ordTotalPaise = Math.max(0, toPaise(order.totalAmount || 0));
    const pStatus = String(order.paymentStatus || 'pending');
    const oStatus = String(order.orderStatus || 'Pending');
    const method = String(order.paymentMethod || 'online').toLowerCase();

    if (pStatus === 'paid' || pStatus === 'refunded') {
      const capPaise = resolveCollectedPaiseForOrder(order);
      totalCollectedPaymentsPaise += capPaise;
      collectedCount += 1;

      const refPaise =
        pStatus === 'refunded'
          ? Math.max(capPaise, toPaise(order.refundedAmount || 0))
          : Math.min(capPaise, Math.max(0, toPaise(order.refundedAmount || 0)));
      if (refPaise > 0) {
        refundedAmountPaise += refPaise;
        refundedCount += 1;
      }

      if (method === 'cod' || method === 'pay_at_store') {
        codCollectedPaise += capPaise;
      }
    } else if (pStatus === 'failed') {
      failedPaymentsPaise += ordTotalPaise;
      failedCount += 1;
    } else if (pStatus === 'pending' && oStatus !== 'Cancelled' && oStatus !== 'Rejected') {
      pendingPaymentsPaise += ordTotalPaise;
      pendingCount += 1;
      if (method === 'cod' || method === 'pay_at_store') {
        codPendingCollectionPaise += ordTotalPaise;
      }
    }

    if (
      order.paymentGateway?.reconciliationState &&
      order.paymentGateway.reconciliationState !== 'none'
    ) {
      discrepancyCount += 1;
    }

    // Reuses exact single-source-of-truth order commission calculation (integer paise, immutable snapshot aware)
    if (
      (pStatus === 'paid' || pStatus === 'refunded') &&
      !((oStatus === 'Cancelled' || oStatus === 'Rejected') && pStatus === 'paid')
    ) {
      const bizId = String(order.business || '');
      const bd = computeOrderEarningsBreakdown(
        order,
        ruleByBizId.get(bizId) || neutralFallback
      );
      totalPlatformCommissionPaise += toPaise(bd.platformCommission);
      totalMerchantEarningsPaise += toPaise(bd.netMerchantEarnings);
    }
  }

  let totalSettlementsCompletedPaise = 0;
  let settlementsAwaitingProcessingPaise = 0;
  let failedSettlementsPaise = 0;
  let completedSettlementCount = 0;
  let awaitingSettlementCount = 0;

  for (const row of settlementStatusAgg as any[]) {
    const netP = Math.max(0, toPaise(row?.totalNet || 0));
    const cnt = Number(row?.count || 0);
    const st = String(row?._id || 'pending');
    if (st === 'completed') {
      totalSettlementsCompletedPaise += netP;
      completedSettlementCount += cnt;
    } else if (
      ['pending', 'under_review', 'eligible', 'approved', 'on_hold', 'processing'].includes(st)
    ) {
      settlementsAwaitingProcessingPaise += netP;
      awaitingSettlementCount += cnt;
    } else if (st === 'failed') {
      failedSettlementsPaise += netP;
    }
  }

  const merchantPayableBalancePaise = merchantBalances.reduce(
    (sum, m) => sum + toPaise(m.currentPayableBalance || 0),
    0
  );

  const settingsPolicy = activeSettings?.settlementConfig;
  const paymentProviderStatus = getPaymentProviderConfigStatus();
  const payoutProviderStatus = getPayoutProviderConfigStatus({
    settlementProviderMode: settingsPolicy?.settlementProviderMode || 'disabled',
    razorpayRouteApproved: Boolean(settingsPolicy?.razorpayRouteApproved),
  });

  return {
    totalCollectedPayments: fromPaise(totalCollectedPaymentsPaise),
    netCollectedRevenue: fromPaise(Math.max(0, totalCollectedPaymentsPaise - refundedAmountPaise)),
    pendingPayments: fromPaise(pendingPaymentsPaise),
    failedPayments: fromPaise(failedPaymentsPaise),
    refundedAmount: fromPaise(refundedAmountPaise),
    totalPlatformCommission: fromPaise(totalPlatformCommissionPaise),
    totalMerchantEarnings: fromPaise(totalMerchantEarningsPaise),
    merchantPayableBalance: fromPaise(merchantPayableBalancePaise),
    totalSettlementsCompleted: fromPaise(totalSettlementsCompletedPaise),
    settlementsAwaitingProcessing: fromPaise(settlementsAwaitingProcessingPaise),
    failedSettlementsAmount: fromPaise(failedSettlementsPaise),
    codCollectedAmount: fromPaise(codCollectedPaise),
    codPendingCollectionAmount: fromPaise(codPendingCollectionPaise),
    counts: {
      collectedTransactions: collectedCount,
      pendingPayments: pendingCount,
      failedPayments: failedCount,
      refundedOrders: refundedCount,
      completedSettlements: completedSettlementCount,
      awaitingSettlements: awaitingSettlementCount,
      discrepancyCount,
      webhookFailureCount,
    },
    providerStatus: {
      paymentGateway: {
        configured: paymentProviderStatus.configured,
        mode: paymentProviderStatus.mode,
        providerLabel: paymentProviderStatus.providerLabel,
        isMockAdapter: paymentProviderStatus.isMockAdapter,
        message: paymentProviderStatus.message,
      },
      payoutProvider: {
        configured: payoutProviderStatus.configured,
        mode: payoutProviderStatus.mode,
        isMockAdapter: payoutProviderStatus.isMockAdapter,
        routeApproved: payoutProviderStatus.routeApproved,
        message: payoutProviderStatus.message,
      },
    },
  };
}

export async function listSuperAdminPayments(params: {
  q?: unknown;
  paymentStatus?: unknown;
  paymentMethod?: unknown;
  businessId?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const paymentStatus =
    typeof params.paymentStatus === 'string' && params.paymentStatus.trim()
      ? params.paymentStatus.trim().toLowerCase()
      : 'all';
  const paymentMethod =
    typeof params.paymentMethod === 'string' && params.paymentMethod.trim()
      ? params.paymentMethod.trim().toLowerCase()
      : 'all';
  const sort =
    typeof params.sort === 'string' && params.sort.trim()
      ? params.sort.trim().toLowerCase()
      : 'newest';

  if (!VALID_PAYMENT_STATUS_FILTERS.has(paymentStatus)) {
    throw new SuperAdminPaymentError(400, `Invalid paymentStatus filter "${paymentStatus}".`);
  }
  if (!VALID_PAYMENT_METHOD_FILTERS.has(paymentMethod)) {
    throw new SuperAdminPaymentError(400, `Invalid paymentMethod filter "${paymentMethod}".`);
  }
  if (!VALID_PAYMENT_SORTS.has(sort)) {
    throw new SuperAdminPaymentError(
      400,
      `Invalid sort option "${sort}". Allowed: newest, oldest, amount_desc, amount_asc.`
    );
  }

  const { dateFrom, dateTo } = parseDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '20'), 10) || 20));

  const preMatch: Record<string, any> = {};
  const andConditions: Record<string, any>[] = [];

  if (typeof params.businessId === 'string' && params.businessId.trim() && params.businessId !== 'all') {
    preMatch.business = validateId(params.businessId, 'businessId filter');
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

  if (paymentStatus === 'partially_refunded') {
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
      $or: [{ refundedAmount: { $exists: false } }, { refundedAmount: { $lte: 0 } }, { refundedAmount: null }],
    });
  } else if (paymentStatus !== 'all') {
    andConditions.push({ paymentStatus });
  }

  if (andConditions.length > 0) {
    preMatch.$and = andConditions;
  }

  const sortStage: Record<string, 1 | -1> =
    sort === 'oldest'
      ? { txDate: 1, createdAt: 1, _id: 1 }
      : sort === 'amount_desc'
        ? { totalAmount: -1, createdAt: -1 }
        : sort === 'amount_asc'
          ? { totalAmount: 1, createdAt: -1 }
          : { txDate: -1, createdAt: -1, _id: -1 };

  const pipeline: any[] = [
    ...(Object.keys(preMatch).length > 0 ? [{ $match: preMatch }] : []),
    {
      $addFields: {
        txDate: {
          $ifNull: [
            '$paymentConfirmedAt',
            { $ifNull: ['$offlinePayment.collectedAt', '$createdAt'] },
          ],
        },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'customer',
        foreignField: '_id',
        as: 'customerDocs',
      },
    },
    {
      $lookup: {
        from: 'businesses',
        localField: 'business',
        foreignField: '_id',
        as: 'bizDocs',
      },
    },
    {
      $addFields: {
        customerDoc: { $arrayElemAt: ['$customerDocs', 0] },
        bizDoc: { $arrayElemAt: ['$bizDocs', 0] },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'bizDoc.owner',
        foreignField: '_id',
        as: 'merchantDocs',
      },
    },
    {
      $addFields: {
        merchantDoc: { $arrayElemAt: ['$merchantDocs', 0] },
      },
    },
  ];

  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    pipeline.push({
      $match: {
        $or: [
          { _id: regex },
          { orderNumber: regex },
          { customerName: regex },
          { businessName: regex },
          { paymentReference: regex },
          { 'paymentGateway.providerPaymentId': regex },
          { 'paymentGateway.providerOrderId': regex },
          { 'paymentGateway.activeReceiptReference': regex },
          { 'offlinePayment.collectionReference': regex },
          { 'customerDoc.name': regex },
          { 'customerDoc.email': regex },
          { 'merchantDoc.name': regex },
          { 'merchantDoc.email': regex },
        ],
      },
    });
  }

  pipeline.push(
    { $project: { customerDocs: 0, bizDocs: 0, merchantDocs: 0 } },
    { $sort: sortStage },
    {
      $facet: {
        items: [{ $skip: (pageNum - 1) * limitNum }, { $limit: limitNum }],
        totalCount: [{ $count: 'count' }],
      },
    }
  );

  const [aggResult, summary, businessesList] = await Promise.all([
    Order.aggregate(pipeline),
    computeSuperAdminPaymentsSummary(),
    Business.find({ isDeleted: { $ne: true } }).select('_id name status').sort({ name: 1 }).lean(),
  ]);

  const facet = aggResult[0] || { items: [], totalCount: [] };
  const total = Number(facet.totalCount?.[0]?.count || 0);
  const rawItems = facet.items || [];

  return {
    transactions: rawItems.map(serializePaymentTransaction),
    summary,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
    filterOptions: {
      businesses: businessesList.map((b: any) => ({
        _id: String(b._id),
        name: String(b.name || ''),
        status: String(b.status || ''),
      })),
    },
  };
}

export async function getSuperAdminPaymentDetail(rawOrderId: string) {
  const orderId = validateId(rawOrderId, 'order ID');
  const order = await Order.findById(orderId).lean();
  if (!order) {
    throw new SuperAdminPaymentError(404, 'Order / transaction record not found.', 'NOT_FOUND');
  }

  const [
    customerDoc,
    businessDoc,
    commissionRecords,
    webhookEvents,
    settlementDoc,
    auditLogs,
    activeSettings,
  ] = await Promise.all([
    User.findById(order.customer).select('_id name email phone status').lean(),
    Business.findById(order.business)
      .select('_id name slug owner category city state status commissionRate settlementConfig')
      .lean(),
    CommissionRecord.find({ orderId: String(order._id) }).sort({ createdAt: 1 }).lean(),
    PaymentWebhookEvent.find({
      $or: [
        { orderId: String(order._id) },
        ...(order.paymentGateway?.providerOrderId
          ? [{ providerOrderId: order.paymentGateway.providerOrderId }]
          : []),
        ...(order.paymentGateway?.providerPaymentId
          ? [{ providerPaymentId: order.paymentGateway.providerPaymentId }]
          : []),
      ],
    })
      .sort({ lastReceivedAt: -1 })
      .limit(25)
      .lean(),
    order.settlementId
      ? Settlement.findById(order.settlementId)
          .select(
            '_id settlementNumber status netSettlementAmount payoutReference providerPayoutId providerMode reconciliation.status completedAt initiatedAt'
          )
          .lean()
      : null,
    AuditLog.find({ targetType: 'order', targetId: String(order._id) })
      .sort({ createdAt: -1 })
      .limit(35)
      .lean(),
    resolveActivePlatformSettings(),
  ]);

  const merchantDoc = businessDoc?.owner
    ? await User.findById(businessDoc.owner).select('_id name email phone status role').lean()
    : null;

  const fallbackConfig = businessDoc
    ? await resolveCommissionAndPayoutConfig(businessDoc)
    : buildNeutralFallbackConfig(activeSettings);

  const earningsBreakdown = computeOrderEarningsBreakdown(order, fallbackConfig);
  const refundBalance = computeRefundBalanceSummary(order);
  const refunds = getNormalizedRefundListForOrder(order).map((r) =>
    serializeRefundForCaller(r, 'admin')
  );

  const transaction = serializePaymentTransaction({
    ...order,
    customerDoc,
    bizDoc: businessDoc,
    merchantDoc,
  });

  return {
    transaction,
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
          category: String(businessDoc.category || ''),
          city: String(businessDoc.city || ''),
          status: String(businessDoc.status || 'active'),
        }
      : {
          _id: String(order.business),
          name: String(order.businessName || ''),
          category: '',
          city: '',
          status: 'unknown',
        },
    merchant: merchantDoc
      ? {
          _id: String(merchantDoc._id),
          name: String(merchantDoc.name || ''),
          email: String(merchantDoc.email || ''),
          phone: String(merchantDoc.phone || ''),
          status: String(merchantDoc.status || 'active'),
        }
      : null,
    financials: {
      subtotal: fromPaise(toPaise(order.subtotal || 0)),
      discount: fromPaise(toPaise(order.discount || 0)),
      taxAmount: fromPaise(toPaise(order.taxAmount || 0)),
      deliveryFee: fromPaise(toPaise(order.deliveryFee || 0)),
      totalAmount: fromPaise(toPaise(order.totalAmount || 0)),
      capturedAmount: refundBalance.capturedAmount,
      refundedAmount: refundBalance.refundedAmount,
      inFlightReservedRefundAmount: refundBalance.inFlightReservedAmount,
      remainingRefundableAmount: refundBalance.remainingRefundableAmount,
      currency: 'INR',
    },
    paymentGateway: order.paymentGateway
      ? serializePaymentGatewayForCaller(order.paymentGateway, 'admin')
      : null,
    offlinePayment: order.offlinePayment || null,
    paymentHistory: Array.isArray(order.paymentHistory) ? order.paymentHistory : [],
    refundRequest: order.refundRequest ? serializeRefundForCaller(order.refundRequest, 'admin') : null,
    refunds,
    commissionBreakdown: earningsBreakdown,
    commissionRecords: commissionRecords.map((c: any) => ({
      _id: String(c._id),
      ledgerNumber: c.ledgerNumber,
      entryType: c.entryType,
      status: c.status,
      commissionRatePercent: c.commissionRatePercent ?? null,
      commissionSource: c.commissionSource,
      commissionBasis: c.commissionBasis,
      eligibleCommissionBaseAmount: c.eligibleCommissionBaseAmount,
      platformCommissionAmount: c.platformCommissionAmount,
      merchantNetAmount: c.merchantNetAmount,
      refundAmountAdjusted: c.refundAmountAdjusted || 0,
      reason: c.reason || '',
      calculatedAt: c.calculatedAt,
    })),
    settlement: settlementDoc
      ? {
          _id: String(settlementDoc._id),
          settlementNumber: String((settlementDoc as any).settlementNumber),
          status: String((settlementDoc as any).status),
          netSettlementAmount: Number((settlementDoc as any).netSettlementAmount || 0),
          payoutReference: (settlementDoc as any).payoutReference || '',
          providerPayoutId: (settlementDoc as any).providerPayoutId || '',
          providerMode: (settlementDoc as any).providerMode || 'internal_ledger',
          reconciliationStatus: (settlementDoc as any).reconciliation?.status || 'not_applicable',
          completedAt: (settlementDoc as any).completedAt || null,
          initiatedAt: (settlementDoc as any).initiatedAt || null,
        }
      : null,
    webhookEvents: webhookEvents.map((w: any) => ({
      _id: String(w._id),
      eventId: w.eventId,
      providerKey: w.providerKey,
      eventType: w.eventType,
      normalizedStatus: w.normalizedStatus || null,
      providerOrderId: w.providerOrderId || null,
      providerPaymentId: w.providerPaymentId || null,
      amountPaise: w.amountPaise ?? null,
      currency: w.currency || 'INR',
      signatureVerified: Boolean(w.signatureVerified),
      processingStatus: w.processingStatus,
      deliveryCount: Number(w.deliveryCount || 1),
      errorCode: w.errorCode || null,
      errorMessage: w.errorMessage || '',
      receivedAt: w.receivedAt,
      processedAt: w.processedAt || null,
    })),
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

export async function listCodAndPayAtStoreReconciliation(params: {
  q?: unknown;
  paymentMethod?: unknown;
  collectionStatus?: unknown;
  businessId?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const methodFilter =
    typeof params.paymentMethod === 'string' && params.paymentMethod.trim()
      ? params.paymentMethod.trim().toLowerCase()
      : 'all';
  if (!['all', 'cod', 'pay_at_store'].includes(methodFilter)) {
    throw new SuperAdminPaymentError(400, 'paymentMethod must be all, cod, or pay_at_store.');
  }

  const colFilter =
    typeof params.collectionStatus === 'string' && params.collectionStatus.trim()
      ? params.collectionStatus.trim().toLowerCase()
      : 'all';
  if (!VALID_OFFLINE_COLLECTION_STATUSES.has(colFilter)) {
    throw new SuperAdminPaymentError(400, `Invalid collectionStatus "${colFilter}".`);
  }

  const { dateFrom, dateTo } = parseDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
  });

  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '20'), 10) || 20));

  const match: Record<string, any> = {
    paymentMethod: methodFilter === 'all' ? { $in: ['cod', 'pay_at_store'] } : methodFilter,
  };
  if (typeof params.businessId === 'string' && params.businessId.trim() && params.businessId !== 'all') {
    match.business = validateId(params.businessId, 'businessId filter');
  }
  if (dateFrom || dateTo) {
    match.createdAt = {
      ...(dateFrom ? { $gte: dateFrom } : {}),
      ...(dateTo ? { $lte: dateTo } : {}),
    };
  }
  if (colFilter === 'issue_reported') {
    match['offlinePayment.issueReported'] = true;
  } else if (colFilter === 'pending_collection') {
    match.$or = [
      { 'offlinePayment.collectionStatus': 'pending_collection' },
      { offlinePayment: null, paymentStatus: 'pending', orderStatus: { $nin: ['Cancelled', 'Rejected'] } },
    ];
  } else if (colFilter !== 'all') {
    match['offlinePayment.collectionStatus'] = colFilter;
  }

  const pipeline: any[] = [
    { $match: match },
    {
      $lookup: {
        from: 'businesses',
        localField: 'business',
        foreignField: '_id',
        as: 'bizDocs',
      },
    },
    {
      $addFields: {
        bizDoc: { $arrayElemAt: ['$bizDocs', 0] },
      },
    },
    {
      $lookup: {
        from: 'users',
        localField: 'bizDoc.owner',
        foreignField: '_id',
        as: 'merchantDocs',
      },
    },
    {
      $addFields: {
        merchantDoc: { $arrayElemAt: ['$merchantDocs', 0] },
      },
    },
  ];

  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    pipeline.push({
      $match: {
        $or: [
          { _id: regex },
          { orderNumber: regex },
          { customerName: regex },
          { businessName: regex },
          { 'merchantDoc.name': regex },
          { 'offlinePayment.collectorName': regex },
          { 'offlinePayment.collectionReference': regex },
          { paymentReference: regex },
        ],
      },
    });
  }

  pipeline.push(
    { $project: { bizDocs: 0, merchantDocs: 0 } },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $facet: {
        items: [{ $skip: (pageNum - 1) * limitNum }, { $limit: limitNum }],
        totalCount: [{ $count: 'count' }],
      },
    }
  );

  // Also calculate honest platform-wide COD & Pay-at-Store totals using paise arithmetic
  const [aggResult, allOfflineOrders] = await Promise.all([
    Order.aggregate(pipeline),
    Order.find({ paymentMethod: { $in: ['cod', 'pay_at_store'] } })
      .select(
        '_id totalAmount capturedAmount paymentMethod paymentStatus orderStatus offlinePayment settlementStatus'
      )
      .lean(),
  ]);

  let collectedCashPaise = 0;
  let pendingCollectionPaise = 0;
  let failedOrCancelledPaise = 0;
  let collectedCount = 0;
  let pendingCount = 0;
  let issueReportedCount = 0;
  let settledCashCount = 0;

  for (const ord of allOfflineOrders) {
    const totP = Math.max(0, toPaise(ord.totalAmount || 0));
    const colStatus = String(
      ord.offlinePayment?.collectionStatus ||
        (ord.paymentStatus === 'paid'
          ? 'collection_confirmed'
          : ord.paymentStatus === 'failed'
            ? 'failed'
            : ord.orderStatus === 'Cancelled' || ord.orderStatus === 'Rejected'
              ? 'cancelled'
              : 'pending_collection')
    );

    if (ord.offlinePayment?.issueReported) {
      issueReportedCount += 1;
    }

    if (colStatus === 'collection_confirmed' && (ord.paymentStatus === 'paid' || ord.paymentStatus === 'refunded')) {
      const colAmt = Number(ord.offlinePayment?.collectedAmount || 0);
      collectedCashPaise += colAmt > 0 ? toPaise(colAmt) : totP;
      collectedCount += 1;
      if (ord.settlementStatus === 'completed') {
        settledCashCount += 1;
      }
    } else if (colStatus === 'pending_collection' && ord.paymentStatus === 'pending' && ord.orderStatus !== 'Cancelled' && ord.orderStatus !== 'Rejected') {
      pendingCollectionPaise += totP;
      pendingCount += 1;
    } else {
      failedOrCancelledPaise += totP;
    }
  }

  const facet = aggResult[0] || { items: [], totalCount: [] };
  const total = Number(facet.totalCount?.[0]?.count || 0);
  const rawItems = facet.items || [];

  const records = rawItems.map((doc: any) => {
    const colStatus = String(
      doc.offlinePayment?.collectionStatus ||
        (doc.paymentStatus === 'paid'
          ? 'collection_confirmed'
          : doc.paymentStatus === 'failed'
            ? 'failed'
            : doc.orderStatus === 'Cancelled' || doc.orderStatus === 'Rejected'
              ? 'cancelled'
              : 'pending_collection')
    );
    const collectedAmt =
      colStatus === 'collection_confirmed' && (doc.paymentStatus === 'paid' || doc.paymentStatus === 'refunded')
        ? fromPaise(
            Number(doc.offlinePayment?.collectedAmount || 0) > 0
              ? toPaise(doc.offlinePayment.collectedAmount)
              : toPaise(doc.totalAmount || 0)
          )
        : 0;

    return {
      orderId: String(doc._id),
      orderNumber: String(doc.orderNumber || ''),
      orderStatus: String(doc.orderStatus || ''),
      deliveryType: String(doc.deliveryType || 'pickup'),
      customerName: String(doc.customerName || ''),
      businessId: String(doc.business || ''),
      businessName: String(doc.businessName || doc.bizDoc?.name || ''),
      merchantName: String(doc.merchantDoc?.name || 'Merchant'),
      paymentMethod: String(doc.paymentMethod),
      paymentStatus: deriveTransactionPaymentStatus(doc),
      orderAmount: fromPaise(toPaise(doc.totalAmount || 0)),
      collectedAmount: collectedAmt,
      outstandingAmount:
        colStatus === 'pending_collection' && doc.paymentStatus === 'pending'
          ? fromPaise(toPaise(doc.totalAmount || 0))
          : 0,
      collectionStatus: colStatus,
      collectorName: doc.offlinePayment?.collectorName || null,
      collectorRole: doc.offlinePayment?.collectorRole || null,
      collectionReference: doc.offlinePayment?.collectionReference || doc.paymentReference || null,
      collectedAt: doc.offlinePayment?.collectedAt || doc.paymentConfirmedAt || null,
      issueReported: Boolean(doc.offlinePayment?.issueReported),
      issueReason: doc.offlinePayment?.issueReason || '',
      settlementId: doc.settlementId || null,
      settlementStatus: doc.settlementStatus || 'unsettled',
      reconciliationState:
        colStatus === 'collection_confirmed' && doc.paymentStatus === 'paid'
          ? 'reconciled_collected'
          : doc.offlinePayment?.issueReported
            ? 'issue_flagged'
            : colStatus === 'pending_collection'
              ? 'awaiting_collection'
              : colStatus,
      createdAt: doc.createdAt,
    };
  });

  return {
    records,
    summary: {
      collectedCashTotal: fromPaise(collectedCashPaise),
      pendingCollectionTotal: fromPaise(pendingCollectionPaise),
      failedOrCancelledTotal: fromPaise(failedOrCancelledPaise),
      collectedCount,
      pendingCount,
      issueReportedCount,
      settledCashCount,
    },
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
  };
}

export async function listSuperAdminWebhookEvents(params: {
  q?: unknown;
  processingStatus?: unknown;
  signatureVerified?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const q = typeof params.q === 'string' ? params.q.trim() : '';
  const statusFilter =
    typeof params.processingStatus === 'string' && params.processingStatus.trim()
      ? params.processingStatus.trim().toLowerCase()
      : 'all';
  const sigFilter =
    typeof params.signatureVerified === 'string' && params.signatureVerified.trim()
      ? params.signatureVerified.trim().toLowerCase()
      : 'all';

  const pageNum = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limitNum = Math.min(100, Math.max(1, parseInt(String(params.limit || '20'), 10) || 20));

  const query: Record<string, any> = {};
  if (statusFilter !== 'all') {
    query.processingStatus = statusFilter;
  }
  if (sigFilter === 'true') query.signatureVerified = true;
  if (sigFilter === 'false') query.signatureVerified = false;
  if (q) {
    const regex = new RegExp(escapeRegex(q), 'i');
    query.$or = [
      { eventId: regex },
      { eventType: regex },
      { orderId: regex },
      { orderNumber: regex },
      { providerOrderId: regex },
      { providerPaymentId: regex },
    ];
  }

  const [events, total, statusCountsAgg] = await Promise.all([
    PaymentWebhookEvent.find(query)
      .sort({ lastReceivedAt: -1, createdAt: -1 })
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum)
      .lean(),
    PaymentWebhookEvent.countDocuments(query),
    PaymentWebhookEvent.aggregate([
      { $group: { _id: '$processingStatus', count: { $sum: 1 } } },
    ]),
  ]);

  const countsByStatus: Record<string, number> = {};
  for (const row of statusCountsAgg) {
    countsByStatus[String(row._id || 'unknown')] = Number(row.count || 0);
  }

  return {
    events: events.map((e: any) => ({
      _id: String(e._id),
      eventId: String(e.eventId),
      providerKey: String(e.providerKey || 'razorpay'),
      sourceEndpoint: String(e.sourceEndpoint || ''),
      eventType: String(e.eventType || ''),
      normalizedStatus: e.normalizedStatus || null,
      providerOrderId: e.providerOrderId || null,
      providerPaymentId: e.providerPaymentId || null,
      orderId: e.orderId || null,
      orderNumber: e.orderNumber || null,
      amountPaise: e.amountPaise ?? null,
      currency: e.currency || 'INR',
      method: e.method || '',
      signatureVerified: Boolean(e.signatureVerified),
      processingStatus: String(e.processingStatus),
      retryable: Boolean(e.retryable),
      deliveryCount: Number(e.deliveryCount || 1),
      attemptCount: Number(e.attemptCount || 1),
      errorCode: e.errorCode || null,
      errorMessage: e.errorMessage || '',
      receivedAt: e.receivedAt,
      lastReceivedAt: e.lastReceivedAt,
      processedAt: e.processedAt || null,
      failedAt: e.failedAt || null,
      history: Array.isArray(e.history) ? e.history : [],
    })),
    summary: {
      total: Object.values(countsByStatus).reduce((a, b) => a + b, 0),
      processed: countsByStatus.processed || 0,
      duplicate: countsByStatus.duplicate || 0,
      failed: countsByStatus.failed || 0,
      unmatched: countsByStatus.unmatched || 0,
      ignoredOutOfOrder: countsByStatus.ignored_out_of_order || 0,
    },
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.max(1, Math.ceil(total / limitNum)),
    },
  };
}
