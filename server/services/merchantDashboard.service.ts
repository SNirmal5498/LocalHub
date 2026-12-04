import {
  AnalyticsEvent,
  Business,
  Notification,
  Offer,
  Order,
  Product,
  Review,
  Service,
} from '../db/db.js';
import { isAdminRole } from '../middleware/rbac.js';

export type AnalyticsRange = '7d' | '30d' | '12m';

export const VALID_ANALYTICS_RANGES: readonly AnalyticsRange[] = ['7d', '30d', '12m'];
export const LOW_STOCK_THRESHOLD = 5;
export const OFFLINE_PAYMENT_METHODS = ['cod', 'pay_at_store'] as const;

export const REVENUE_CALCULATION_DEFINITION =
  'Completed orders with settled offline (COD / Pay at Store) or paid online transactions, excluding pending, cancelled, rejected, failed, and refunded orders.';

export class MerchantDashboardError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'MerchantDashboardError';
    this.statusCode = statusCode;
  }
}

export function normalizeAnalyticsRange(rawRange: unknown): AnalyticsRange {
  if (rawRange === undefined || rawRange === null || rawRange === '') {
    return '7d';
  }
  if (typeof rawRange === 'string' && VALID_ANALYTICS_RANGES.includes(rawRange as AnalyticsRange)) {
    return rawRange as AnalyticsRange;
  }
  throw new MerchantDashboardError(
    400,
    `Invalid analytics range "${String(rawRange)}". Supported values: ${VALID_ANALYTICS_RANGES.join(', ')}.`
  );
}

function getRangeWindow(range: AnalyticsRange, now: Date) {
  if (range === '12m') {
    const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1, 0, 0, 0, 0));
    const prevStartDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 23, 1, 0, 0, 0, 0));
    return { startDate, prevStartDate, bucketFormat: '%Y-%m' as const };
  }

  const days = range === '30d' ? 30 : 7;
  const startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days - 1), 0, 0, 0, 0));
  const prevStartDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (days * 2 - 1), 0, 0, 0, 0));
  return { startDate, prevStartDate, bucketFormat: '%Y-%m-%d' as const };
}

interface TimeBucketSeed {
  key: string;
  label: string;
}

function buildTimeBuckets(range: AnalyticsRange, now: Date): TimeBucketSeed[] {
  const buckets: TimeBucketSeed[] = [];

  if (range === '12m') {
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const yyyy = d.getUTCFullYear();
      const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
      buckets.push({
        key: `${yyyy}-${mm}`,
        label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
      });
    }
    return buckets;
  }

  const days = range === '30d' ? 30 : 7;
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    buckets.push({
      key: `${yyyy}-${mm}-${dd}`,
      label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
    });
  }
  return buckets;
}

const ELIGIBLE_SALES_MATCH = {
  orderStatus: 'Completed',
  paymentStatus: { $nin: ['failed', 'refunded'] },
  $or: [
    { paymentMethod: { $in: [...OFFLINE_PAYMENT_METHODS] } },
    { paymentStatus: 'paid' },
  ],
};

const ELIGIBLE_SALES_EXPR = {
  $and: [
    { $eq: ['$orderStatus', 'Completed'] },
    { $not: [{ $in: ['$paymentStatus', ['failed', 'refunded']] }] },
    {
      $or: [
        { $in: ['$paymentMethod', [...OFFLINE_PAYMENT_METHODS]] },
        { $eq: ['$paymentStatus', 'paid'] },
      ],
    },
  ],
};

const CANONICAL_STATUSES = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
  'Completed',
  'Cancelled',
  'Rejected',
] as const;

export async function getMerchantDashboardAnalytics(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
}) {
  const { businessId, actorId, actorRole } = params;
  const range = normalizeAnalyticsRange(params.range);

  const business = await Business.findById(businessId);
  if (!business || business.isDeleted) {
    throw new MerchantDashboardError(404, 'Business not found.');
  }

  const isAdmin = isAdminRole(actorRole);
  if (!isAdmin && String(business.owner) !== String(actorId)) {
    throw new MerchantDashboardError(403, 'Forbidden. You do not own this business.');
  }

  if (!isAdmin && business.status !== 'active') {
    throw new MerchantDashboardError(
      403,
      'Storefront must be approved and active to access merchant analytics.'
    );
  }

  const normalizedBusinessId = String(business._id);
  const now = new Date();
  const { startDate, prevStartDate, bucketFormat } = getRangeWindow(range, now);
  const bucketSeeds = buildTimeBuckets(range, now);

  const [
    orderFacetResult,
    productFacetResult,
    reviewFacetResult,
    totalServices,
    activeOffersCount,
    storeViews,
    unreadNotificationsCount,
  ] = await Promise.all([
    Order.aggregate([
      { $match: { business: normalizedBusinessId } },
      {
        $facet: {
          overall: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                pendingOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Pending'] }, 1, 0] },
                },
                inProgressOrdersCount: {
                  $sum: {
                    $cond: [
                      { $in: ['$orderStatus', ['Accepted', 'Preparing', 'Ready', 'Out for Delivery']] },
                      1,
                      0,
                    ],
                  },
                },
                completedOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] },
                },
                cancelledOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0] },
                },
                rejectedOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Rejected'] }, 1, 0] },
                },
                paidOrdersCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'paid'] },
                          { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                refundedOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'refunded'] }, 1, 0] },
                },
                failedPaymentsCount: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] },
                },
                totalRevenue: {
                  $sum: {
                    $cond: [ELIGIBLE_SALES_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                  },
                },
                eligibleSalesOrdersCount: {
                  $sum: { $cond: [ELIGIBLE_SALES_EXPR, 1, 0] },
                },
                confirmedPaidRevenue: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$paymentStatus', 'paid'] },
                          { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
                        ],
                      },
                      { $ifNull: ['$totalAmount', 0] },
                      0,
                    ],
                  },
                },
                refundedAmount: {
                  $sum: {
                    $cond: [
                      { $eq: ['$paymentStatus', 'refunded'] },
                      { $ifNull: ['$totalAmount', 0] },
                      0,
                    ],
                  },
                },
                customerIds: { $addToSet: '$customer' },
              },
            },
          ],
          periodCurrent: [
            { $match: { createdAt: { $gte: startDate } } },
            {
              $group: {
                _id: null,
                orders: {
                  $sum: {
                    $cond: [
                      { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
                      1,
                      0,
                    ],
                  },
                },
                totalOrders: { $sum: 1 },
                completedOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] },
                },
                revenue: {
                  $sum: {
                    $cond: [ELIGIBLE_SALES_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                  },
                },
              },
            },
          ],
          periodPrevious: [
            { $match: { createdAt: { $gte: prevStartDate, $lt: startDate } } },
            {
              $group: {
                _id: null,
                orders: {
                  $sum: {
                    $cond: [
                      { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
                      1,
                      0,
                    ],
                  },
                },
                revenue: {
                  $sum: {
                    $cond: [ELIGIBLE_SALES_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                  },
                },
              },
            },
          ],
          trends: [
            { $match: { createdAt: { $gte: startDate } } },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: bucketFormat,
                    date: '$createdAt',
                    timezone: 'UTC',
                  },
                },
                orders: {
                  $sum: {
                    $cond: [
                      { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
                      1,
                      0,
                    ],
                  },
                },
                totalPlacedOrders: { $sum: 1 },
                completedOrders: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: {
                    $cond: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }, 1, 0],
                  },
                },
                revenue: {
                  $sum: {
                    $cond: [ELIGIBLE_SALES_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                  },
                },
              },
            },
          ],
          statusDistribution: [
            {
              $group: {
                _id: '$orderStatus',
                count: { $sum: 1 },
              },
            },
          ],
          popularProducts: [
            { $match: { ...ELIGIBLE_SALES_MATCH, createdAt: { $gte: startDate } } },
            { $unwind: '$items' },
            {
              $group: {
                _id: { $ifNull: ['$items.product', '$items.name'] },
                name: { $first: '$items.name' },
                quantity: { $sum: { $ifNull: ['$items.quantity', 1] } },
                revenue: {
                  $sum: {
                    $multiply: [
                      { $ifNull: ['$items.price', 0] },
                      { $ifNull: ['$items.quantity', 1] },
                    ],
                  },
                },
              },
            },
            { $sort: { quantity: -1, revenue: -1 } },
            { $limit: 5 },
          ],
        },
      },
    ]),
    Product.aggregate([
      { $match: { business: normalizedBusinessId, isDeleted: { $ne: true } } },
      {
        $addFields: {
          activeVariants: {
            $filter: {
              input: { $ifNull: ['$variants', []] },
              as: 'v',
              cond: { $ne: ['$$v.isActive', false] },
            },
          },
          effectiveThreshold: { $ifNull: ['$lowStockThreshold', LOW_STOCK_THRESHOLD] },
          isTracked: {
            $or: [{ $eq: ['$hasVariants', true] }, { $ne: ['$trackInventory', false] }],
          },
        },
      },
      {
        $addFields: {
          effectiveStock: {
            $cond: [
              {
                $and: [
                  { $eq: ['$hasVariants', true] },
                  { $gt: [{ $size: { $ifNull: ['$variants', []] } }, 0] },
                ],
              },
              {
                $sum: {
                  $map: {
                    input: '$activeVariants',
                    as: 'av',
                    in: { $max: [0, { $ifNull: ['$$av.stock', 0] }] },
                  },
                },
              },
              { $max: [0, { $ifNull: ['$stock', 0] }] },
            ],
          },
          lowVariants: {
            $cond: [
              { $eq: ['$hasVariants', true] },
              {
                $filter: {
                  input: '$activeVariants',
                  as: 'av',
                  cond: {
                    $lte: [{ $max: [0, { $ifNull: ['$$av.stock', 0] }] }, '$effectiveThreshold'],
                  },
                },
              },
              [],
            ],
          },
        },
      },
      {
        $addFields: {
          hasLowVariant: { $gt: [{ $size: '$lowVariants' }, 0] },
        },
      },
      {
        $facet: {
          counts: [
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                activeProducts: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isAvailable', true] },
                          { $or: [{ $not: ['$isTracked'] }, { $gt: ['$effectiveStock', 0] }] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                inactiveProducts: {
                  $sum: { $cond: [{ $eq: ['$isAvailable', false] }, 1, 0] },
                },
                outOfStockProducts: {
                  $sum: {
                    $cond: [
                      { $and: ['$isTracked', { $lte: ['$effectiveStock', 0] }] },
                      1,
                      0,
                    ],
                  },
                },
                lowStockProducts: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$isAvailable', true] },
                          '$isTracked',
                          { $gt: ['$effectiveStock', 0] },
                          {
                            $or: [
                              { $lte: ['$effectiveStock', '$effectiveThreshold'] },
                              '$hasLowVariant',
                            ],
                          },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
              },
            },
          ],
          lowStockItems: [
            {
              $match: {
                isAvailable: true,
                isTracked: true,
                effectiveStock: { $gt: 0 },
                $or: [
                  { $expr: { $lte: ['$effectiveStock', '$effectiveThreshold'] } },
                  { hasLowVariant: true },
                ],
              },
            },
            { $sort: { effectiveStock: 1, name: 1 } },
            { $limit: 10 },
            {
              $project: {
                _id: 1,
                name: 1,
                sku: 1,
                category: 1,
                stock: '$effectiveStock',
                hasVariants: 1,
                isAvailable: 1,
                lowVariants: {
                  $map: {
                    input: '$lowVariants',
                    as: 'lv',
                    in: {
                      _id: '$$lv._id',
                      name: '$$lv.name',
                      sku: '$$lv.sku',
                      stock: '$$lv.stock',
                    },
                  },
                },
              },
            },
          ],
          outOfStockItems: [
            { $match: { isTracked: true, effectiveStock: { $lte: 0 } } },
            { $sort: { updatedAt: -1, name: 1 } },
            { $limit: 10 },
            {
              $project: {
                _id: 1,
                name: 1,
                sku: 1,
                category: 1,
                stock: '$effectiveStock',
                hasVariants: 1,
                isAvailable: 1,
              },
            },
          ],
        },
      },
    ]),
    Review.aggregate([
      { $match: { business: normalizedBusinessId, status: 'published' } },
      {
        $facet: {
          businessReviews: [
            { $match: { reviewType: { $ne: 'product' } } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                avgRating: { $avg: '$rating' },
              },
            },
          ],
          productReviews: [
            { $match: { reviewType: 'product' } },
            {
              $group: {
                _id: null,
                count: { $sum: 1 },
                avgRating: { $avg: '$rating' },
              },
            },
          ],
        },
      },
    ]),
    Service.countDocuments({ business: normalizedBusinessId }),
    Offer.countDocuments({ business: normalizedBusinessId, isActive: true }),
    AnalyticsEvent.countDocuments({ business: normalizedBusinessId, eventType: 'storefront_view' }),
    Notification.countDocuments({ user: String(business.owner), isRead: false }),
  ]);

  const orderAgg = orderFacetResult[0] || {};
  const overall = orderAgg.overall?.[0] || {};
  const periodCurr = orderAgg.periodCurrent?.[0] || {};
  const periodPrev = orderAgg.periodPrevious?.[0] || {};

  const totalRevenue = Number((overall.totalRevenue || 0).toFixed(2));
  const eligibleSalesOrdersCount = Number(overall.eligibleSalesOrdersCount || 0);
  const avgOrderValue =
    eligibleSalesOrdersCount > 0 ? Number((totalRevenue / eligibleSalesOrdersCount).toFixed(2)) : 0;

  const periodRevenue = Number((periodCurr.revenue || 0).toFixed(2));
  const previousPeriodRevenue = Number((periodPrev.revenue || 0).toFixed(2));
  const periodOrders = Number(periodCurr.orders || 0);
  const previousPeriodOrders = Number(periodPrev.orders || 0);

  const revenueChangePercent =
    previousPeriodRevenue > 0
      ? Number((((periodRevenue - previousPeriodRevenue) / previousPeriodRevenue) * 100).toFixed(1))
      : null;

  const ordersChangePercent =
    previousPeriodOrders > 0
      ? Number((((periodOrders - previousPeriodOrders) / previousPeriodOrders) * 100).toFixed(1))
      : null;

  // Build gap-filled trends matching selected range
  const trendsByKey = new Map<string, any>(
    (orderAgg.trends || []).map((t: any) => [String(t._id), t])
  );
  const dailyTrends = bucketSeeds.map(bucket => {
    const match = trendsByKey.get(bucket.key);
    return {
      key: bucket.key,
      date: bucket.label,
      orders: Number(match?.orders || 0),
      totalPlacedOrders: Number(match?.totalPlacedOrders || 0),
      completedOrders: Number(match?.completedOrders || 0),
      cancelledOrders: Number(match?.cancelledOrders || 0),
      revenue: Number((match?.revenue || 0).toFixed(2)),
    };
  });

  // Canonical order status distribution
  const statusMap = new Map<string, number>(
    (orderAgg.statusDistribution || []).map((s: any) => [String(s._id), Number(s.count || 0)])
  );
  const statusDistribution = CANONICAL_STATUSES.map(status => ({
    name: status,
    count: statusMap.get(status) || 0,
  }));

  const popularProducts = (orderAgg.popularProducts || []).map((p: any) => ({
    productId: String(p._id || ''),
    name: String(p.name || 'Product'),
    quantity: Number(p.quantity || 0),
    revenue: Number((p.revenue || 0).toFixed(2)),
  }));

  const productAgg = productFacetResult[0] || {};
  const prodCounts = productAgg.counts?.[0] || {};

  const reviewAgg = reviewFacetResult[0] || {};
  const bizRev = reviewAgg.businessReviews?.[0];
  const prodRev = reviewAgg.productReviews?.[0];

  const reviewCount = bizRev ? Number(bizRev.count || 0) : Number(business.reviewCount || 0);
  const rating = bizRev
    ? Number(Number(bizRev.avgRating || 0).toFixed(1))
    : Number((business.rating || 0).toFixed(1));

  const productRatingCount = prodRev ? Number(prodRev.count || 0) : 0;
  const averageProductRating =
    productRatingCount > 0 ? Number(Number(prodRev.avgRating || 0).toFixed(1)) : null;

  return {
    range,
    lowStockThreshold: LOW_STOCK_THRESHOLD,
    revenueDefinition: REVENUE_CALCULATION_DEFINITION,
    summary: {
      totalRevenue,
      confirmedPaidRevenue: Number((overall.confirmedPaidRevenue || 0).toFixed(2)),
      refundedAmount: Number((overall.refundedAmount || 0).toFixed(2)),
      totalOrders: Number(overall.totalOrders || 0),
      pendingOrdersCount: Number(overall.pendingOrdersCount || 0),
      inProgressOrdersCount: Number(overall.inProgressOrdersCount || 0),
      completedOrdersCount: Number(overall.completedOrdersCount || 0),
      cancelledOrdersCount: Number(overall.cancelledOrdersCount || 0),
      rejectedOrdersCount: Number(overall.rejectedOrdersCount || 0),
      paidOrdersCount: Number(overall.paidOrdersCount || 0),
      refundedOrdersCount: Number(overall.refundedOrdersCount || 0),
      failedPaymentsCount: Number(overall.failedPaymentsCount || 0),
      avgOrderValue,
      totalProducts: Number(prodCounts.totalProducts || 0),
      activeProducts: Number(prodCounts.activeProducts || 0),
      inactiveProducts: Number(prodCounts.inactiveProducts || 0),
      outOfStockProducts: Number(prodCounts.outOfStockProducts || 0),
      lowStockProducts: Number(prodCounts.lowStockProducts || 0),
      totalServices,
      activeOffersCount,
      totalCustomers: Array.isArray(overall.customerIds) ? overall.customerIds.length : 0,
      rating,
      reviewCount,
      averageProductRating,
      productRatingCount,
      storeViews,
      unreadNotificationsCount,
      periodRevenue,
      previousPeriodRevenue,
      revenueChangePercent,
      periodOrders,
      previousPeriodOrders,
      ordersChangePercent,
    },
    dailyTrends,
    popularProducts,
    statusDistribution,
    inventoryAlerts: {
      lowStockThreshold: LOW_STOCK_THRESHOLD,
      lowStockItems: productAgg.lowStockItems || [],
      outOfStockItems: productAgg.outOfStockItems || [],
    },
  };
}
