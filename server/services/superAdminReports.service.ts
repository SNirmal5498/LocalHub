import {
  Business,
  Category,
  CommissionRecord,
  Order,
  Product,
  Settlement,
  User,
} from '../db/db.js';
import {
  CANCELLED_ORDER_STATUSES,
  COMMISSION_ACTIVE_STATUSES,
  NET_COLLECTED_REVENUE_EXPR,
  ORDER_REFUND_VALUE_EXPR,
  PAID_NON_CANCELLED_EXPR,
  PENDING_ORDER_STATUSES,
  PENDING_SETTLEMENT_BATCH_STATUSES,
  resolveSuperAdminDateWindow,
  SNAPSHOT_FALLBACK_COMMISSION_EXPR,
  SuperAdminAnalyticsError,
  SuperAdminDateWindow,
} from './superAdminAnalytics.service.js';

export class SuperAdminReportError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, message: string, code = 'REPORT_ERROR') {
    super(message);
    this.name = 'SuperAdminReportError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface SuperAdminReportFilters {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone?: unknown;
  businessId?: unknown;
  category?: unknown;
  productId?: unknown;
  orderStatus?: unknown;
  paymentStatus?: unknown;
  paymentMethod?: unknown;
  granularity?: unknown;
  sort?: unknown;
  page?: unknown;
  limit?: unknown;
  section?: unknown;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,120}$/;

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.floor(num), max);
}

function maskCustomerDisplayName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) return 'Customer';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

function sanitizeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatInrCsv(raw: unknown): string {
  const num = Number(raw || 0);
  return `₹${(Number.isFinite(num) ? num : 0).toFixed(2)}`;
}

async function resolveNormalizedFilters(filters: SuperAdminReportFilters) {
  let window: SuperAdminDateWindow;
  try {
    window = resolveSuperAdminDateWindow({
      range: filters.range || 'all',
      startDate: filters.startDate,
      endDate: filters.endDate,
      timezone: filters.timezone,
    });
  } catch (err: any) {
    if (err instanceof SuperAdminAnalyticsError) {
      throw new SuperAdminReportError(err.statusCode, err.message, 'INVALID_DATE_RANGE');
    }
    throw err;
  }

  let businessId: string | null = null;
  if (typeof filters.businessId === 'string' && filters.businessId.trim() && filters.businessId !== 'all') {
    const clean = filters.businessId.trim();
    if (!VALID_ID_RE.test(clean)) {
      throw new SuperAdminReportError(400, 'Invalid businessId filter.', 'INVALID_BUSINESS_ID');
    }
    businessId = clean;
  }

  let productId: string | null = null;
  if (typeof filters.productId === 'string' && filters.productId.trim() && filters.productId !== 'all') {
    const clean = filters.productId.trim();
    if (!VALID_ID_RE.test(clean)) {
      throw new SuperAdminReportError(400, 'Invalid productId filter.', 'INVALID_PRODUCT_ID');
    }
    productId = clean;
  }

  const category =
    typeof filters.category === 'string' && filters.category.trim() && filters.category !== 'all'
      ? filters.category.trim().slice(0, 120)
      : null;

  const orderStatus =
    typeof filters.orderStatus === 'string' && filters.orderStatus.trim() && filters.orderStatus !== 'all'
      ? filters.orderStatus.trim()
      : null;

  const paymentStatus =
    typeof filters.paymentStatus === 'string' &&
    filters.paymentStatus.trim() &&
    filters.paymentStatus !== 'all'
      ? filters.paymentStatus.trim()
      : null;

  const paymentMethod =
    typeof filters.paymentMethod === 'string' &&
    filters.paymentMethod.trim() &&
    filters.paymentMethod !== 'all'
      ? filters.paymentMethod.trim()
      : null;

  let matchingProductIdsForCategory: string[] | null = null;
  if (category) {
    const catProds = await Product.find({ category, isDeleted: { $ne: true } })
      .select('_id')
      .lean();
    matchingProductIdsForCategory = catProds.map((p: any) => String(p._id));
  }

  const rawGran =
    typeof filters.granularity === 'string' && filters.granularity.trim()
      ? filters.granularity.trim().toLowerCase()
      : 'auto';
  const granularity: 'daily' | 'weekly' | 'monthly' =
    rawGran === 'daily' || rawGran === 'weekly' || rawGran === 'monthly'
      ? rawGran
      : window.isAllTime || (window.daysCount !== null && window.daysCount > 120)
        ? 'monthly'
        : window.daysCount !== null && window.daysCount > 45
          ? 'weekly'
          : 'daily';

  const orderMatch: Record<string, any> = {};
  if (!window.isAllTime && window.startDate && window.endDate) {
    orderMatch.createdAt = { $gte: window.startDate, $lt: window.endDate };
  }
  if (businessId) orderMatch.business = businessId;
  if (orderStatus) orderMatch.orderStatus = orderStatus;
  if (paymentStatus) orderMatch.paymentStatus = paymentStatus;
  if (paymentMethod) orderMatch.paymentMethod = paymentMethod;

  if (productId) {
    orderMatch['items.product'] = productId;
  } else if (matchingProductIdsForCategory) {
    orderMatch['items.product'] = { $in: matchingProductIdsForCategory };
  }

  return {
    window,
    businessId,
    productId,
    category,
    orderStatus,
    paymentStatus,
    paymentMethod,
    granularity,
    orderMatch,
  };
}

export async function getSuperAdminReportsOverview(filters: SuperAdminReportFilters = {}) {
  const ctx = await resolveNormalizedFilters(filters);
  const { window, businessId, category, granularity, orderMatch } = ctx;

  const dateRangeMatch =
    !window.isAllTime && window.startDate && window.endDate
      ? { createdAt: { $gte: window.startDate, $lt: window.endDate } }
      : {};

  const dateFormat =
    granularity === 'weekly'
      ? '%G-W%V'
      : granularity === 'monthly'
        ? '%Y-%m'
        : '%Y-%m-%d';

  const commissionCol = CommissionRecord.collection.name;
  const productCol = Product.collection.name;
  const settlementCol = Settlement.collection.name;

  const commMatch: Record<string, any> = {
    status: { $in: [...COMMISSION_ACTIVE_STATUSES] },
    ...(businessId ? { businessId } : {}),
    ...(!window.isAllTime && window.startDate && window.endDate
      ? {
          $expr: {
            $and: [
              { $gte: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.startDate] },
              { $lt: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.endDate] },
            ],
          },
        }
      : {}),
  };

  const settlementMatch: Record<string, any> = {
    ...(businessId ? { business: businessId } : {}),
    ...dateRangeMatch,
  };

  const businessFilterMatch: Record<string, any> = {
    isDeleted: { $ne: true },
    ...(businessId ? { _id: businessId } : {}),
    ...(category ? { category } : {}),
  };

  const productFilterMatch: Record<string, any> = {
    isDeleted: { $ne: true },
    ...(businessId ? { business: businessId } : {}),
    ...(category ? { category } : {}),
  };

  const [
    userCounts,
    businessCounts,
    productCounts,
    orderAgg,
    commLedgerAgg,
    fallbackCommAgg,
    settlementAgg,
    unsettledPayableAgg,
    salesTrendsRaw,
    userGrowthRaw,
    categorySalesRaw,
    merchantPerfRaw,
    allBusinessesList,
    allCategoriesList,
  ] = await Promise.all([
    User.aggregate([
      {
        $facet: {
          inRange: [
            { $match: dateRangeMatch },
            {
              $group: {
                _id: null,
                customers: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
                merchants: {
                  $sum: { $cond: [{ $in: ['$role', ['owner', 'business_owner']] }, 1, 0] },
                },
              },
            },
          ],
          allTime: [
            {
              $group: {
                _id: null,
                customers: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
                merchants: {
                  $sum: { $cond: [{ $in: ['$role', ['owner', 'business_owner']] }, 1, 0] },
                },
              },
            },
          ],
        },
      },
    ]),
    Business.aggregate([
      { $match: businessFilterMatch },
      {
        $group: {
          _id: null,
          totalBusinesses: { $sum: 1 },
          approvedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
        },
      },
    ]),
    Product.aggregate([
      { $match: productFilterMatch },
      {
        $group: {
          _id: null,
          totalProducts: { $sum: 1 },
          activeProducts: { $sum: { $cond: [{ $ne: ['$isAvailable', false] }, 1, 0] } },
        },
      },
    ]),
    Order.aggregate([
      { $match: orderMatch },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
                pendingOrders: {
                  $sum: { $cond: [{ $in: ['$orderStatus', [...PENDING_ORDER_STATUSES]] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
                },
                grossPlacedOrderValue: {
                  $sum: {
                    $cond: [
                      { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                paidOrdersCount: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
                collectedRevenueGross: {
                  $sum: {
                    $cond: [
                      PAID_NON_CANCELLED_EXPR,
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                collectedRevenueNet: { $sum: NET_COLLECTED_REVENUE_EXPR },
                refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
                pendingPaymentsCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'pending'] },
                          { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                pendingPaymentsAmount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'pending'] },
                          { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                        ],
                      },
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                failedPaymentsCount: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] },
                },
                failedPaymentsAmount: {
                  $sum: {
                    $cond: [
                      { $eq: ['$paymentStatus', 'failed'] },
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
              },
            },
          ],
          orderStatuses: [
            {
              $group: {
                _id: '$orderStatus',
                count: { $sum: 1 },
                totalValue: { $sum: { $max: [0, { $ifNull: ['$totalAmount', 0] }] } },
              },
            },
            { $sort: { count: -1 } },
          ],
          paymentStatuses: [
            {
              $group: {
                _id: { $ifNull: ['$paymentStatus', 'pending'] },
                count: { $sum: 1 },
                totalValue: { $sum: { $max: [0, { $ifNull: ['$totalAmount', 0] }] } },
              },
            },
            { $sort: { count: -1 } },
          ],
          paymentReconciliation: [
            {
              $group: {
                _id: { $ifNull: ['$paymentMethod', 'unknown'] },
                totalOrders: { $sum: 1 },
                paidOrders: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
                collectedAmount: { $sum: NET_COLLECTED_REVENUE_EXPR },
                pendingCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'pending'] },
                          { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                pendingAmount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'pending'] },
                          { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                        ],
                      },
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                failedCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] } },
                failedAmount: {
                  $sum: {
                    $cond: [
                      { $eq: ['$paymentStatus', 'failed'] },
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
              },
            },
            { $sort: { totalOrders: -1 } },
          ],
        },
      },
    ]),
    CommissionRecord.aggregate([
      { $match: commMatch },
      {
        $group: {
          _id: null,
          netCommission: { $sum: { $ifNull: ['$platformCommissionAmount', 0] } },
          grossCommission: {
            $sum: {
              $cond: [
                { $eq: ['$entryType', 'commission'] },
                { $max: [0, { $ifNull: ['$platformCommissionAmount', 0] }] },
                0,
              ],
            },
          },
          reversals: {
            $sum: {
              $cond: [
                { $lt: ['$platformCommissionAmount', 0] },
                { $abs: '$platformCommissionAmount' },
                0,
              ],
            },
          },
        },
      },
    ]),
    Order.aggregate([
      {
        $match: {
          ...orderMatch,
          paymentStatus: { $in: ['paid', 'refunded'] },
          'financialSnapshot.commissionConfigured': true,
          'financialSnapshot.commissionEnabled': { $ne: false },
        },
      },
      {
        $lookup: {
          from: commissionCol,
          localField: '_id',
          foreignField: 'orderId',
          as: 'commRows',
        },
      },
      { $group: { _id: null, fallbackCommission: { $sum: SNAPSHOT_FALLBACK_COMMISSION_EXPR } } },
    ]),
    Settlement.aggregate([
      { $match: settlementMatch },
      {
        $group: {
          _id: null,
          completedAmount: {
            $sum: {
              $cond: [
                { $eq: ['$status', 'completed'] },
                { $max: [0, { $ifNull: ['$netSettlementAmount', 0] }] },
                0,
              ],
            },
          },
          completedCount: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          pendingBatchesAmount: {
            $sum: {
              $cond: [
                { $in: ['$status', [...PENDING_SETTLEMENT_BATCH_STATUSES]] },
                { $max: [0, { $ifNull: ['$netSettlementAmount', 0] }] },
                0,
              ],
            },
          },
          pendingBatchesCount: {
            $sum: {
              $cond: [{ $in: ['$status', [...PENDING_SETTLEMENT_BATCH_STATUSES]] }, 1, 0],
            },
          },
        },
      },
    ]),
    Order.aggregate([
      {
        $match: {
          ...orderMatch,
          paymentStatus: 'paid',
          orderStatus: { $nin: [...CANCELLED_ORDER_STATUSES] },
          settlementStatus: {
            $nin: [...PENDING_SETTLEMENT_BATCH_STATUSES, 'completed'],
          },
        },
      },
      {
        $lookup: {
          from: settlementCol,
          let: { ordId: '$_id' },
          pipeline: [
            {
              $match: {
                status: { $nin: ['failed', 'rejected', 'reversed'] },
                $expr: { $in: ['$$ordId', { $ifNull: ['$orderIds', []] }] },
              },
            },
            { $project: { _id: 1 } },
          ],
          as: 'batches',
        },
      },
      { $match: { $expr: { $eq: [{ $size: '$batches' }, 0] } } },
      {
        $group: {
          _id: null,
          unsettledPayable: {
            $sum: {
              $max: [
                0,
                {
                  $subtract: [
                    { $ifNull: ['$financialSnapshot.merchantNetEarningsAmount', '$totalAmount'] },
                    { $min: [{ $ifNull: ['$refundedAmount', 0] }, { $ifNull: ['$totalAmount', 0] }] },
                  ],
                },
              ],
            },
          },
        },
      },
    ]),
    Order.aggregate([
      { $match: orderMatch },
      {
        $group: {
          _id: {
            $dateToString: {
              format: dateFormat,
              date: '$createdAt',
              timezone: window.timezone,
            },
          },
          totalOrders: { $sum: 1 },
          completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
          cancelledOrders: {
            $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
          },
          grossOrderValue: {
            $sum: {
              $cond: [
                { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                0,
              ],
            },
          },
          collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
          refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    User.aggregate([
      { $match: dateRangeMatch },
      {
        $group: {
          _id: {
            $dateToString: {
              format: dateFormat,
              date: '$createdAt',
              timezone: window.timezone,
            },
          },
          newCustomers: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
          newMerchants: {
            $sum: { $cond: [{ $in: ['$role', ['owner', 'business_owner']] }, 1, 0] },
          },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    Order.aggregate([
      {
        $match: {
          ...orderMatch,
          orderStatus: { $nin: [...CANCELLED_ORDER_STATUSES] },
        },
      },
      { $unwind: '$items' },
      {
        $lookup: {
          from: productCol,
          localField: 'items.product',
          foreignField: '_id',
          as: 'prodDoc',
        },
      },
      { $unwind: { path: '$prodDoc', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: { $ifNull: ['$prodDoc.category', 'Uncategorized'] },
          unitsSold: { $sum: { $max: [0, { $ifNull: ['$items.quantity', 1] }] } },
          grossSales: {
            $sum: {
              $max: [
                0,
                {
                  $ifNull: [
                    '$items.lineSubtotal',
                    {
                      $multiply: [
                        { $ifNull: ['$items.price', 0] },
                        { $ifNull: ['$items.quantity', 1] },
                      ],
                    },
                  ],
                },
              ],
            },
          },
          collectedSales: {
            $sum: {
              $cond: [
                { $eq: ['$paymentStatus', 'paid'] },
                {
                  $max: [
                    0,
                    {
                      $ifNull: [
                        '$items.lineSubtotal',
                        {
                          $multiply: [
                            { $ifNull: ['$items.price', 0] },
                            { $ifNull: ['$items.quantity', 1] },
                          ],
                        },
                      ],
                    },
                  ],
                },
                0,
              ],
            },
          },
          ordersSet: { $addToSet: '$_id' },
        },
      },
      {
        $project: {
          _id: 0,
          category: '$_id',
          unitsSold: 1,
          grossSales: { $round: ['$grossSales', 2] },
          collectedSales: { $round: ['$collectedSales', 2] },
          orderCount: { $size: '$ordersSet' },
        },
      },
      { $sort: { collectedSales: -1, unitsSold: -1 } },
      { $limit: 12 },
    ]),
    Order.aggregate([
      { $match: orderMatch },
      {
        $group: {
          _id: '$business',
          businessName: { $first: '$businessName' },
          totalOrders: { $sum: 1 },
          completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
          paidOrders: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
          collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
          grossOrderValue: {
            $sum: {
              $cond: [
                { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                0,
              ],
            },
          },
        },
      },
      { $sort: { collectedRevenue: -1, totalOrders: -1 } },
      { $limit: 10 },
    ]),
    Business.find({ isDeleted: { $ne: true } })
      .select('_id name status category')
      .sort({ name: 1 })
      .lean(),
    Category.find({ isActive: true }).select('name').sort({ name: 1 }).lean(),
  ]);

  const uRange = userCounts[0]?.inRange?.[0] || { customers: 0, merchants: 0 };
  const uAll = userCounts[0]?.allTime?.[0] || { customers: 0, merchants: 0 };
  const bRow = businessCounts[0] || { totalBusinesses: 0, approvedBusinesses: 0 };
  const pRow = productCounts[0] || { totalProducts: 0, activeProducts: 0 };
  const ordFacet = orderAgg[0] || {};
  const ordTotals = ordFacet.totals?.[0] || {};
  const commRow = commLedgerAgg[0] || { netCommission: 0, grossCommission: 0, reversals: 0 };
  const fbComm = fallbackCommAgg[0]?.fallbackCommission || 0;
  const stlRow = settlementAgg[0] || {
    completedAmount: 0,
    completedCount: 0,
    pendingBatchesAmount: 0,
    pendingBatchesCount: 0,
  };
  const unsettledAmt = unsettledPayableAgg[0]?.unsettledPayable || 0;

  const paidOrdersCount = Number(ordTotals.paidOrdersCount || 0);
  const collectedRevenueNet = round2(Number(ordTotals.collectedRevenueNet || 0));
  const averageOrderValue =
    paidOrdersCount > 0 ? round2(collectedRevenueNet / paidOrdersCount) : 0;

  return {
    dateWindow: {
      range: window.range,
      timezone: window.timezone,
      startYmd: window.startYmd,
      endInclusiveYmd: window.endInclusiveYmd,
      granularity,
    },
    marketplace: {
      totalCustomersAllTime: Number(uAll.customers || 0),
      totalMerchantsAllTime: Number(uAll.merchants || 0),
      newCustomersInRange: Number(uRange.customers || 0),
      newMerchantsInRange: Number(uRange.merchants || 0),
      totalBusinesses: Number(bRow.totalBusinesses || 0),
      approvedBusinesses: Number(bRow.approvedBusinesses || 0),
      totalProducts: Number(pRow.totalProducts || 0),
      activeProducts: Number(pRow.activeProducts || 0),
    },
    sales: {
      totalOrders: Number(ordTotals.totalOrders || 0),
      completedOrders: Number(ordTotals.completedOrders || 0),
      pendingOrders: Number(ordTotals.pendingOrders || 0),
      cancelledOrders: Number(ordTotals.cancelledOrders || 0),
      paidOrdersCount,
      grossPlacedOrderValue: round2(Number(ordTotals.grossPlacedOrderValue || 0)),
      averageOrderValue,
    },
    financial: {
      collectedRevenueGross: round2(Number(ordTotals.collectedRevenueGross || 0)),
      refundedAmount: round2(Number(ordTotals.refundedAmount || 0)),
      collectedRevenueNet,
      pendingPaymentsCount: Number(ordTotals.pendingPaymentsCount || 0),
      pendingPaymentsAmount: round2(Number(ordTotals.pendingPaymentsAmount || 0)),
      failedPaymentsCount: Number(ordTotals.failedPaymentsCount || 0),
      failedPaymentsAmount: round2(Number(ordTotals.failedPaymentsAmount || 0)),
      platformCommissionNet: round2(Number(commRow.netCommission || 0) + Number(fbComm || 0)),
      platformCommissionGross: round2(Number(commRow.grossCommission || 0) + Number(fbComm || 0)),
      platformCommissionReversals: round2(Number(commRow.reversals || 0)),
      completedSettlementsAmount: round2(Number(stlRow.completedAmount || 0)),
      completedSettlementsCount: Number(stlRow.completedCount || 0),
      pendingSettlementBatchesAmount: round2(Number(stlRow.pendingBatchesAmount || 0)),
      merchantPayableBalance: round2(Number(unsettledAmt || 0) + Number(stlRow.pendingBatchesAmount || 0)),
    },
    charts: {
      salesTrends: (salesTrendsRaw || []).map((r: any) => ({
        dateKey: r._id,
        totalOrders: Number(r.totalOrders || 0),
        completedOrders: Number(r.completedOrders || 0),
        cancelledOrders: Number(r.cancelledOrders || 0),
        grossOrderValue: round2(Number(r.grossOrderValue || 0)),
        collectedRevenue: round2(Number(r.collectedRevenue || 0)),
        refundedAmount: round2(Number(r.refundedAmount || 0)),
      })),
      userGrowth: (userGrowthRaw || []).map((r: any) => ({
        dateKey: r._id,
        newCustomers: Number(r.newCustomers || 0),
        newMerchants: Number(r.newMerchants || 0),
      })),
      orderStatusDistribution: (ordFacet.orderStatuses || []).map((s: any) => ({
        status: s._id || 'Unknown',
        count: Number(s.count || 0),
        totalValue: round2(Number(s.totalValue || 0)),
      })),
      paymentStatusDistribution: (ordFacet.paymentStatuses || []).map((s: any) => ({
        status: s._id || 'pending',
        count: Number(s.count || 0),
        totalValue: round2(Number(s.totalValue || 0)),
      })),
      paymentMethodReconciliation: (ordFacet.paymentReconciliation || []).map((m: any) => ({
        paymentMethod: m._id,
        totalOrders: Number(m.totalOrders || 0),
        paidOrders: Number(m.paidOrders || 0),
        collectedAmount: round2(Number(m.collectedAmount || 0)),
        pendingCount: Number(m.pendingCount || 0),
        pendingAmount: round2(Number(m.pendingAmount || 0)),
        failedCount: Number(m.failedCount || 0),
        failedAmount: round2(Number(m.failedAmount || 0)),
        refundedAmount: round2(Number(m.refundedAmount || 0)),
      })),
      categorySalesBreakdown: categorySalesRaw || [],
      merchantComparison: (merchantPerfRaw || []).map((m: any) => ({
        businessId: String(m._id),
        businessName: m.businessName || 'Storefront',
        totalOrders: Number(m.totalOrders || 0),
        completedOrders: Number(m.completedOrders || 0),
        paidOrders: Number(m.paidOrders || 0),
        collectedRevenue: round2(Number(m.collectedRevenue || 0)),
        grossOrderValue: round2(Number(m.grossOrderValue || 0)),
      })),
    },
    filterOptions: {
      businesses: allBusinessesList.map((b: any) => ({
        _id: String(b._id),
        name: b.name,
        category: b.category,
        status: b.status,
      })),
      categories: allCategoriesList.map((c: any) => c.name).filter(Boolean),
    },
  };
}

export async function getSalesAndOrdersReport(filters: SuperAdminReportFilters = {}) {
  const ctx = await resolveNormalizedFilters(filters);
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 20, 100);
  const skip = (page - 1) * limit;

  const [orders, total, byBusiness] = await Promise.all([
    Order.find(ctx.orderMatch)
      .select(
        '_id orderNumber business businessName customerName orderStatus paymentMethod paymentStatus deliveryType totalAmount refundedAmount deliveryFee financialSnapshot.platformCommissionAmount financialSnapshot.merchantNetEarningsAmount createdAt'
      )
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Order.countDocuments(ctx.orderMatch),
    Order.aggregate([
      { $match: ctx.orderMatch },
      {
        $group: {
          _id: '$business',
          businessName: { $first: '$businessName' },
          totalOrders: { $sum: 1 },
          completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
          pendingOrders: {
            $sum: { $cond: [{ $in: ['$orderStatus', [...PENDING_ORDER_STATUSES]] }, 1, 0] },
          },
          cancelledOrders: {
            $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
          },
          collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
          refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
        },
      },
      { $sort: { collectedRevenue: -1, totalOrders: -1 } },
      { $limit: 25 },
    ]),
  ]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items: orders.map((o: any) => ({
      _id: String(o._id),
      orderNumber: o.orderNumber,
      businessId: String(o.business),
      businessName: o.businessName,
      customerDisplay: maskCustomerDisplayName(o.customerName),
      orderStatus: o.orderStatus,
      paymentMethod: o.paymentMethod,
      paymentStatus: o.paymentStatus,
      deliveryType: o.deliveryType,
      deliveryFee: round2(Number(o.deliveryFee || 0)),
      totalAmount: round2(Number(o.totalAmount || 0)),
      refundedAmount: round2(Number(o.refundedAmount || 0)),
      platformCommission: round2(Number(o.financialSnapshot?.platformCommissionAmount || 0)),
      merchantNetEarnings: round2(Number(o.financialSnapshot?.merchantNetEarningsAmount || 0)),
      createdAt: o.createdAt,
    })),
    byBusiness: byBusiness.map((b: any) => ({
      businessId: String(b._id),
      businessName: b.businessName || 'Storefront',
      totalOrders: Number(b.totalOrders || 0),
      completedOrders: Number(b.completedOrders || 0),
      pendingOrders: Number(b.pendingOrders || 0),
      cancelledOrders: Number(b.cancelledOrders || 0),
      collectedRevenue: round2(Number(b.collectedRevenue || 0)),
      refundedAmount: round2(Number(b.refundedAmount || 0)),
    })),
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

export async function getFinancialReport(filters: SuperAdminReportFilters = {}) {
  const ctx = await resolveNormalizedFilters(filters);
  const { window, businessId, orderMatch } = ctx;
  const dateRangeMatch =
    !window.isAllTime && window.startDate && window.endDate
      ? { createdAt: { $gte: window.startDate, $lt: window.endDate } }
      : {};

  const [reconciliationRaw, settlements, commissionByBusiness, refundedOrders] = await Promise.all([
    Order.aggregate([
      { $match: orderMatch },
      {
        $group: {
          _id: { $ifNull: ['$paymentMethod', 'unknown'] },
          totalOrders: { $sum: 1 },
          paidOrdersCount: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
          collectedAmount: { $sum: NET_COLLECTED_REVENUE_EXPR },
          pendingCollectionCount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$paymentStatus', 'pending'] },
                    { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          pendingCollectionAmount: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$paymentStatus', 'pending'] },
                    { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                  ],
                },
                { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                0,
              ],
            },
          },
          failedCount: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] } },
          failedAmount: {
            $sum: {
              $cond: [
                { $eq: ['$paymentStatus', 'failed'] },
                { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                0,
              ],
            },
          },
          refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
        },
      },
      { $sort: { totalOrders: -1 } },
    ]),
    Settlement.find({
      ...(businessId ? { business: businessId } : {}),
      ...dateRangeMatch,
    })
      .select(
        '_id settlementNumber business businessName grossEligibleSales platformCommission netSettlementAmount status payoutMode createdAt completedAt'
      )
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    CommissionRecord.aggregate([
      {
        $match: {
          status: { $in: [...COMMISSION_ACTIVE_STATUSES] },
          ...(businessId ? { businessId } : {}),
          ...(!window.isAllTime && window.startDate && window.endDate
            ? {
                $expr: {
                  $and: [
                    { $gte: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.startDate] },
                    { $lt: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.endDate] },
                  ],
                },
              }
            : {}),
        },
      },
      {
        $group: {
          _id: '$businessId',
          businessName: { $first: '$businessName' },
          entriesCount: { $sum: 1 },
          grossCommission: {
            $sum: {
              $cond: [
                { $eq: ['$entryType', 'commission'] },
                { $max: [0, { $ifNull: ['$platformCommissionAmount', 0] }] },
                0,
              ],
            },
          },
          reversals: {
            $sum: {
              $cond: [
                { $lt: ['$platformCommissionAmount', 0] },
                { $abs: '$platformCommissionAmount' },
                0,
              ],
            },
          },
          netCommission: { $sum: { $ifNull: ['$platformCommissionAmount', 0] } },
        },
      },
      { $sort: { netCommission: -1 } },
      { $limit: 25 },
    ]),
    Order.find({
      ...orderMatch,
      $or: [{ paymentStatus: 'refunded' }, { refundedAmount: { $gt: 0 } }],
    })
      .select('_id orderNumber businessName paymentMethod paymentStatus totalAmount refundedAmount createdAt')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
  ]);

  return {
    paymentReconciliation: (reconciliationRaw || []).map((r: any) => ({
      paymentMethod: r._id,
      totalOrders: Number(r.totalOrders || 0),
      paidOrdersCount: Number(r.paidOrdersCount || 0),
      collectedAmount: round2(Number(r.collectedAmount || 0)),
      pendingCollectionCount: Number(r.pendingCollectionCount || 0),
      pendingCollectionAmount: round2(Number(r.pendingCollectionAmount || 0)),
      failedCount: Number(r.failedCount || 0),
      failedAmount: round2(Number(r.failedAmount || 0)),
      refundedAmount: round2(Number(r.refundedAmount || 0)),
    })),
    settlements: settlements.map((s: any) => ({
      _id: String(s._id),
      settlementNumber: s.settlementNumber,
      businessName: s.businessName,
      grossOrderAmount: round2(Number(s.grossEligibleSales ?? s.grossOrderAmount ?? 0)),
      platformCommissionAmount: round2(Number(s.platformCommission ?? s.platformCommissionAmount ?? 0)),
      netSettlementAmount: round2(Number(s.netSettlementAmount || 0)),
      status: s.status,
      payoutMode: s.payoutMode,
      createdAt: s.createdAt,
      completedAt: s.completedAt || null,
    })),
    commissionByBusiness: (commissionByBusiness || []).map((c: any) => ({
      businessId: String(c._id),
      businessName: c.businessName || 'Storefront',
      entriesCount: Number(c.entriesCount || 0),
      grossCommission: round2(Number(c.grossCommission || 0)),
      reversals: round2(Number(c.reversals || 0)),
      netCommission: round2(Number(c.netCommission || 0)),
    })),
    refundedOrders: refundedOrders.map((r: any) => ({
      _id: String(r._id),
      orderNumber: r.orderNumber,
      businessName: r.businessName,
      paymentMethod: r.paymentMethod,
      paymentStatus: r.paymentStatus,
      totalAmount: round2(Number(r.totalAmount || 0)),
      refundedAmount: round2(
        Number(r.paymentStatus === 'refunded' ? r.totalAmount || 0 : r.refundedAmount || 0)
      ),
      createdAt: r.createdAt,
    })),
  };
}

export async function getProductsAndInventoryReport(filters: SuperAdminReportFilters = {}) {
  const ctx = await resolveNormalizedFilters(filters);
  const { window, businessId, category, orderMatch } = ctx;
  const productCol = Product.collection.name;
  const businessCol = Business.collection.name;

  const baseProdMatch: Record<string, any> = {
    isDeleted: { $ne: true },
    ...(businessId ? { business: businessId } : {}),
    ...(category ? { category } : {}),
  };

  const listingRangeMatch: Record<string, any> = {
    ...baseProdMatch,
    ...(!window.isAllTime && window.startDate && window.endDate
      ? { createdAt: { $gte: window.startDate, $lt: window.endDate } }
      : {}),
  };

  const [bestSelling, lowStock, outOfStock, categorySummary, listingActivity] = await Promise.all([
    Order.aggregate([
      {
        $match: {
          ...orderMatch,
          orderStatus: { $nin: [...CANCELLED_ORDER_STATUSES] },
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.product',
          productName: { $first: '$items.name' },
          businessName: { $first: '$businessName' },
          unitsSold: { $sum: { $max: [0, { $ifNull: ['$items.quantity', 1] }] } },
          grossSales: {
            $sum: {
              $max: [
                0,
                {
                  $ifNull: [
                    '$items.lineSubtotal',
                    {
                      $multiply: [
                        { $ifNull: ['$items.price', 0] },
                        { $ifNull: ['$items.quantity', 1] },
                      ],
                    },
                  ],
                },
              ],
            },
          },
          collectedSales: {
            $sum: {
              $cond: [
                { $eq: ['$paymentStatus', 'paid'] },
                {
                  $max: [
                    0,
                    {
                      $ifNull: [
                        '$items.lineSubtotal',
                        {
                          $multiply: [
                            { $ifNull: ['$items.price', 0] },
                            { $ifNull: ['$items.quantity', 1] },
                          ],
                        },
                      ],
                    },
                  ],
                },
                0,
              ],
            },
          },
        },
      },
      {
        $lookup: {
          from: productCol,
          localField: '_id',
          foreignField: '_id',
          as: 'prodDoc',
        },
      },
      { $unwind: { path: '$prodDoc', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          productId: '$_id',
          productName: { $ifNull: ['$prodDoc.name', '$productName'] },
          sku: '$prodDoc.sku',
          category: { $ifNull: ['$prodDoc.category', 'Uncategorized'] },
          businessName: '$businessName',
          currentStock: '$prodDoc.stock',
          unitsSold: 1,
          grossSales: { $round: ['$grossSales', 2] },
          collectedSales: { $round: ['$collectedSales', 2] },
        },
      },
      { $sort: { unitsSold: -1, collectedSales: -1 } },
      { $limit: 25 },
    ]),
    Product.aggregate([
      {
        $match: {
          ...baseProdMatch,
          stock: { $gt: 0, $lte: 5 },
        },
      },
      { $lookup: { from: businessCol, localField: 'business', foreignField: '_id', as: 'biz' } },
      { $unwind: { path: '$biz', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          name: 1,
          sku: 1,
          category: 1,
          price: 1,
          stock: 1,
          businessName: { $ifNull: ['$biz.name', 'Unknown'] },
        },
      },
      { $sort: { stock: 1 } },
      { $limit: 30 },
    ]),
    Product.aggregate([
      {
        $match: {
          ...baseProdMatch,
          stock: { $lte: 0 },
        },
      },
      { $lookup: { from: businessCol, localField: 'business', foreignField: '_id', as: 'biz' } },
      { $unwind: { path: '$biz', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          name: 1,
          sku: 1,
          category: 1,
          price: 1,
          stock: 1,
          businessName: { $ifNull: ['$biz.name', 'Unknown'] },
        },
      },
      { $sort: { updatedAt: -1 } },
      { $limit: 30 },
    ]),
    Product.aggregate([
      { $match: baseProdMatch },
      {
        $group: {
          _id: { $ifNull: ['$category', 'Uncategorized'] },
          totalProducts: { $sum: 1 },
          activeProducts: { $sum: { $cond: [{ $ne: ['$isAvailable', false] }, 1, 0] } },
          outOfStockCount: { $sum: { $cond: [{ $lte: ['$stock', 0] }, 1, 0] } },
          lowStockCount: {
            $sum: {
              $cond: [{ $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', 5] }] }, 1, 0],
            },
          },
          avgPrice: { $avg: '$price' },
        },
      },
      {
        $project: {
          _id: 0,
          category: '$_id',
          totalProducts: 1,
          activeProducts: 1,
          outOfStockCount: 1,
          lowStockCount: 1,
          avgPrice: { $round: [{ $ifNull: ['$avgPrice', 0] }, 2] },
        },
      },
      { $sort: { totalProducts: -1 } },
    ]),
    Product.aggregate([
      { $match: listingRangeMatch },
      {
        $group: {
          _id: null,
          newlyListedCount: { $sum: 1 },
          availableNewlyListed: { $sum: { $cond: [{ $ne: ['$isAvailable', false] }, 1, 0] } },
        },
      },
    ]),
  ]);

  return {
    bestSellingProducts: bestSelling,
    lowStockProducts: lowStock,
    outOfStockProducts: outOfStock,
    categoryInventorySummary: categorySummary,
    listingActivity: {
      newlyListedCount: listingActivity[0]?.newlyListedCount || 0,
      availableNewlyListed: listingActivity[0]?.availableNewlyListed || 0,
    },
  };
}

export async function getMerchantPerformanceReport(filters: SuperAdminReportFilters = {}) {
  const ctx = await resolveNormalizedFilters(filters);
  const page = parsePositiveInt(filters.page, 1, 1000);
  const limit = parsePositiveInt(filters.limit, 20, 50);
  const skip = (page - 1) * limit;

  const businessMatch: Record<string, any> = {
    isDeleted: { $ne: true },
    ...(ctx.businessId ? { _id: ctx.businessId } : {}),
    ...(ctx.category ? { category: ctx.category } : {}),
  };

  const userCol = User.collection.name;
  const orderCol = Order.collection.name;
  const commCol = CommissionRecord.collection.name;

  const sortKey = typeof filters.sort === 'string' ? filters.sort : 'revenue_desc';
  const sortStage = ((): Record<string, 1 | -1> => {
    switch (sortKey) {
      case 'orders_desc':
        return { totalOrders: -1, collectedRevenue: -1 };
      case 'aov_desc':
        return { averageOrderValue: -1, collectedRevenue: -1 };
      case 'rating_desc':
        return { rating: -1, reviewCount: -1 };
      case 'name_asc':
        return { name: 1 };
      case 'revenue_desc':
      default:
        return { collectedRevenue: -1, totalOrders: -1 };
    }
  })();

  const [facetRes] = await Business.aggregate([
    { $match: businessMatch },
    {
      $lookup: {
        from: userCol,
        localField: 'owner',
        foreignField: '_id',
        as: 'ownerDoc',
      },
    },
    { $unwind: { path: '$ownerDoc', preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: orderCol,
        let: { bizId: '$_id' },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ['$business', '$$bizId'] },
              ...ctx.orderMatch,
            },
          },
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
              cancelledOrders: {
                $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
              },
              paidOrders: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
              collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
              grossOrderValue: {
                $sum: {
                  $cond: [
                    { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
                    { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                    0,
                  ],
                },
              },
            },
          },
        ],
        as: 'ordAgg',
      },
    },
    {
      $lookup: {
        from: commCol,
        let: { bizId: '$_id' },
        pipeline: [
          {
            $match: {
              status: { $in: [...COMMISSION_ACTIVE_STATUSES] },
              $expr:
                !ctx.window.isAllTime && ctx.window.startDate && ctx.window.endDate
                  ? {
                      $and: [
                        { $eq: ['$businessId', '$$bizId'] },
                        { $gte: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, ctx.window.startDate] },
                        { $lt: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, ctx.window.endDate] },
                      ],
                    }
                  : { $eq: ['$businessId', '$$bizId'] },
            },
          },
          {
            $group: {
              _id: null,
              netCommission: { $sum: { $ifNull: ['$platformCommissionAmount', 0] } },
            },
          },
        ],
        as: 'commAgg',
      },
    },
    {
      $addFields: {
        _ord: { $ifNull: [{ $arrayElemAt: ['$ordAgg', 0] }, {}] },
        _comm: { $ifNull: [{ $arrayElemAt: ['$commAgg', 0] }, {}] },
      },
    },
    {
      $project: {
        _id: 1,
        businessName: '$name',
        category: 1,
        city: 1,
        status: 1,
        isVerified: { $ifNull: ['$isVerified', false] },
        ownerName: { $ifNull: ['$ownerDoc.name', 'Merchant'] },
        rating: { $ifNull: ['$rating', 0] },
        reviewCount: { $ifNull: ['$reviewCount', 0] },
        totalOrders: { $ifNull: ['$_ord.totalOrders', 0] },
        completedOrders: { $ifNull: ['$_ord.completedOrders', 0] },
        cancelledOrders: { $ifNull: ['$_ord.cancelledOrders', 0] },
        paidOrders: { $ifNull: ['$_ord.paidOrders', 0] },
        grossOrderValue: { $round: [{ $ifNull: ['$_ord.grossOrderValue', 0] }, 2] },
        collectedRevenue: { $round: [{ $ifNull: ['$_ord.collectedRevenue', 0] }, 2] },
        platformCommission: { $round: [{ $ifNull: ['$_comm.netCommission', 0] }, 2] },
        averageOrderValue: {
          $cond: [
            { $gt: [{ $ifNull: ['$_ord.paidOrders', 0] }, 0] },
            {
              $round: [
                { $divide: [{ $ifNull: ['$_ord.collectedRevenue', 0] }, '$_ord.paidOrders'] },
                2,
              ],
            },
            0,
          ],
        },
        fulfilmentRatePercent: {
          $cond: [
            { $gt: [{ $ifNull: ['$_ord.totalOrders', 0] }, 0] },
            {
              $round: [
                {
                  $multiply: [
                    { $divide: [{ $ifNull: ['$_ord.completedOrders', 0] }, '$_ord.totalOrders'] },
                    100,
                  ],
                },
                1,
              ],
            },
            null,
          ],
        },
      },
    },
    {
      $facet: {
        items: [{ $sort: sortStage }, { $skip: skip }, { $limit: limit }],
        totalCount: [{ $count: 'count' }],
      },
    },
  ]);

  const first = facetRes || { items: [], totalCount: [] };
  const total = first.totalCount?.[0]?.count || 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));

  return {
    items: first.items || [],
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

export async function exportSuperAdminReportCsv(filters: SuperAdminReportFilters = {}) {
  const ctx = await resolveNormalizedFilters(filters);
  const section =
    typeof filters.section === 'string' && filters.section.trim()
      ? filters.section.trim().toLowerCase()
      : 'sales';

  const filterSummary = [
    `Range=${ctx.window.isAllTime ? 'All Time' : `${ctx.window.startYmd}..${ctx.window.endInclusiveYmd}`}`,
    `Timezone=${ctx.window.timezone}`,
    ctx.businessId ? `BusinessId=${ctx.businessId}` : 'Business=All',
    ctx.category ? `Category=${ctx.category}` : 'Category=All',
    ctx.orderStatus ? `OrderStatus=${ctx.orderStatus}` : 'OrderStatus=All',
    ctx.paymentStatus ? `PaymentStatus=${ctx.paymentStatus}` : 'PaymentStatus=All',
  ].join(' | ');

  const lines: string[] = [];
  lines.push(
    [
      '# Report Title',
      `LocalHub SuperAdmin ${section.toUpperCase()} Report`,
      'Generated At',
      new Date().toISOString(),
      'Currency',
      'INR (₹)',
      'Applied Filters',
      filterSummary,
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  if (section === 'merchants') {
    const res = await getMerchantPerformanceReport({ ...filters, page: 1, limit: 50 });
    lines.push(
      [
        'Business ID',
        'Business Name',
        'Merchant Owner',
        'Category',
        'City',
        'Status',
        'Total Orders',
        'Completed Orders',
        'Cancelled Orders',
        'Paid Orders',
        'Gross Order Value (₹)',
        'Collected Revenue (₹)',
        'Avg Order Value (₹)',
        'Platform Commission (₹)',
        'Rating',
        'Fulfilment Rate (%)',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const m of res.items) {
      lines.push(
        [
          m._id,
          m.businessName,
          m.ownerName,
          m.category || '',
          m.city || '',
          m.status,
          m.totalOrders,
          m.completedOrders,
          m.cancelledOrders,
          m.paidOrders,
          formatInrCsv(m.grossOrderValue),
          formatInrCsv(m.collectedRevenue),
          formatInrCsv(m.averageOrderValue),
          formatInrCsv(m.platformCommission),
          m.rating ?? 0,
          m.fulfilmentRatePercent !== null ? `${m.fulfilmentRatePercent}%` : 'N/A',
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    return lines.join('\n');
  }

  if (section === 'financial') {
    const fin = await getFinancialReport(filters);
    lines.push(
      [
        'Payment Method',
        'Total Orders',
        'Paid Orders',
        'Collected Amount (₹)',
        'Pending Collection Orders',
        'Pending Collection Amount (₹)',
        'Failed Orders',
        'Failed Amount (₹)',
        'Refunded Amount (₹)',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const row of fin.paymentReconciliation) {
      lines.push(
        [
          row.paymentMethod,
          row.totalOrders,
          row.paidOrdersCount,
          formatInrCsv(row.collectedAmount),
          row.pendingCollectionCount,
          formatInrCsv(row.pendingCollectionAmount),
          row.failedCount,
          formatInrCsv(row.failedAmount),
          formatInrCsv(row.refundedAmount),
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    return lines.join('\n');
  }

  if (section === 'products') {
    const prod = await getProductsAndInventoryReport(filters);
    lines.push(
      [
        'Product ID',
        'Product Name',
        'SKU',
        'Category',
        'Business Name',
        'Current Stock',
        'Units Sold',
        'Gross Sales (₹)',
        'Collected Sales (₹)',
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
    for (const p of prod.bestSellingProducts) {
      lines.push(
        [
          p.productId,
          p.productName,
          p.sku || '',
          p.category,
          p.businessName,
          p.currentStock ?? 0,
          p.unitsSold,
          formatInrCsv(p.grossSales),
          formatInrCsv(p.collectedSales),
        ]
          .map(sanitizeCsvCell)
          .join(',')
      );
    }
    return lines.join('\n');
  }

  // Default: sales & orders CSV using streaming MongoDB cursor (safe cap: 5000 rows, redacted PII)
  lines.push(
    [
      'Order ID',
      'Order Number',
      'Order Date (ISO)',
      'Business Name',
      'Customer',
      'Order Status',
      'Payment Method',
      'Payment Status',
      'Fulfilment',
      'Total Amount (₹)',
      'Delivery Fee (₹)',
      'Refunded Amount (₹)',
      'Platform Commission (₹)',
      'Merchant Net Earnings (₹)',
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );

  const cursor = Order.find(ctx.orderMatch)
    .select(
      '_id orderNumber createdAt businessName customerName orderStatus paymentMethod paymentStatus deliveryType totalAmount deliveryFee refundedAmount financialSnapshot.platformCommissionAmount financialSnapshot.merchantNetEarningsAmount'
    )
    .sort({ createdAt: -1 })
    .limit(5000)
    .lean()
    .cursor();

  for await (const o of cursor) {
    lines.push(
      [
        String(o._id),
        o.orderNumber,
        o.createdAt ? new Date(o.createdAt).toISOString() : '',
        o.businessName || '',
        maskCustomerDisplayName(o.customerName),
        o.orderStatus,
        o.paymentMethod || '',
        o.paymentStatus || '',
        o.deliveryType || '',
        formatInrCsv(o.totalAmount),
        formatInrCsv(o.deliveryFee),
        formatInrCsv(o.paymentStatus === 'refunded' ? o.totalAmount : o.refundedAmount),
        formatInrCsv(o.financialSnapshot?.platformCommissionAmount),
        formatInrCsv(o.financialSnapshot?.merchantNetEarningsAmount),
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );
  }

  return lines.join('\n');
}
