import {
  AuditLog,
  Business,
  CommissionRecord,
  Order,
  Product,
  Review,
  Settlement,
  User,
} from '../db/db.js';
import { fromPaise, toPaise } from '../utils/currency.js';
import {
  DEFAULT_BUSINESS_TIMEZONE,
  zonedMidnightToUtc,
} from './merchantAnalytics.service.js';

export class SuperAdminAnalyticsError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'SuperAdminAnalyticsError';
    this.statusCode = statusCode;
  }
}

export type SuperAdminRangePreset =
  | 'all'
  | 'today'
  | '7d'
  | '30d'
  | 'this_month'
  | 'previous_month'
  | 'this_year'
  | 'custom';

export type SuperAdminGranularity = 'auto' | 'daily' | 'weekly' | 'monthly';

export type SuperAdminActivitySection =
  | 'all'
  | 'orders'
  | 'customers'
  | 'merchants'
  | 'approvals'
  | 'payments'
  | 'audit';

export const VALID_SUPERADMIN_RANGES: readonly SuperAdminRangePreset[] = [
  'all',
  'today',
  '7d',
  '30d',
  'this_month',
  'previous_month',
  'this_year',
  'custom',
];

export const PENDING_ORDER_STATUSES = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
] as const;

export const CANCELLED_ORDER_STATUSES = ['Cancelled', 'Rejected'] as const;

const PENDING_BUSINESS_STATUSES = ['pending', 'under_review', 'changes_requested'] as const;

export const PENDING_SETTLEMENT_BATCH_STATUSES = [
  'pending',
  'under_review',
  'eligible',
  'approved',
  'on_hold',
  'processing',
] as const;

const ACTIVE_OR_COMPLETED_SETTLEMENT_STATUSES = [
  ...PENDING_SETTLEMENT_BATCH_STATUSES,
  'completed',
] as const;

// MongoDB boolean expressions ensuring unpaid or cancelled/rejected orders never count as collected revenue
export const PAID_NON_CANCELLED_EXPR = {
  $and: [
    { $eq: ['$paymentStatus', 'paid'] },
    { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
  ],
};

export const ORDER_REFUND_VALUE_EXPR = {
  $cond: [
    { $eq: ['$paymentStatus', 'refunded'] },
    { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
    {
      $cond: [
        {
          $and: [
            { $eq: ['$paymentStatus', 'paid'] },
            { $gt: [{ $ifNull: ['$refundedAmount', 0] }, 0] },
          ],
        },
        {
          $min: [
            { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
            { $max: [0, { $ifNull: ['$refundedAmount', 0] }] },
          ],
        },
        0,
      ],
    },
  ],
};

export const NET_COLLECTED_REVENUE_EXPR = {
  $cond: [
    PAID_NON_CANCELLED_EXPR,
    {
      $max: [
        0,
        {
          $subtract: [
            { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
            {
              $min: [
                { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                { $max: [0, { $ifNull: ['$refundedAmount', 0] }] },
              ],
            },
          ],
        },
      ],
    },
    0,
  ],
};

export const COMMISSION_ACTIVE_STATUSES = [
  'recorded',
  'adjusted',
  'reversed',
  'external_route',
] as const;

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function maskEmail(email: unknown): string {
  if (typeof email !== 'string' || !email.includes('@')) return '';
  const [local, domain] = email.trim().split('@');
  if (!local || !domain) return '';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function maskCustomerDisplayName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim()) return 'Customer';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`;
}

function resolveTimezoneSafe(rawTimezone?: unknown): string {
  const tz = typeof rawTimezone === 'string' && rawTimezone.trim()
    ? rawTimezone.trim()
    : DEFAULT_BUSINESS_TIMEZONE;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return DEFAULT_BUSINESS_TIMEZONE;
  }
}

interface CalendarDateParts {
  year: number;
  month: number;
  day: number;
}

function getZonedDateParts(date: Date, timeZone: string): CalendarDateParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
  };
}

function addCalendarDays(parts: CalendarDateParts, deltaDays: number): CalendarDateParts {
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

function formatYmd(parts: CalendarDateParts): string {
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function parseYmdString(raw: unknown, label: string): CalendarDateParts {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    throw new SuperAdminAnalyticsError(400, `${label} must be formatted as YYYY-MM-DD.`);
  }
  const [y, m, d] = raw.trim().split('-').map((n) => parseInt(n, 10));
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    throw new SuperAdminAnalyticsError(400, `${label} is not a valid calendar date.`);
  }
  return { year: y, month: m, day: d };
}

function getIsoWeekKey(year: number, month: number, day: number): { key: string; label: string } {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const key = `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
  return { key, label: `W${String(weekNo).padStart(2, '0')} ${isoYear}` };
}

export interface SuperAdminDateWindow {
  range: SuperAdminRangePreset;
  timezone: string;
  isAllTime: boolean;
  startDate: Date | null;
  endDate: Date | null; // exclusive upper bound
  startYmd: string | null;
  endInclusiveYmd: string | null;
  daysCount: number | null;
}

export function resolveSuperAdminDateWindow(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone?: unknown;
  now?: Date;
}): SuperAdminDateWindow {
  const rawRange =
    params.range === undefined || params.range === null || params.range === ''
      ? 'all'
      : String(params.range).trim();

  if (!VALID_SUPERADMIN_RANGES.includes(rawRange as SuperAdminRangePreset)) {
    throw new SuperAdminAnalyticsError(
      400,
      `Invalid range "${rawRange}". Supported values: ${VALID_SUPERADMIN_RANGES.join(', ')}.`
    );
  }

  const range = rawRange as SuperAdminRangePreset;
  const timezone = resolveTimezoneSafe(params.timezone);

  if (range === 'all') {
    return {
      range: 'all',
      timezone,
      isAllTime: true,
      startDate: null,
      endDate: null,
      startYmd: null,
      endInclusiveYmd: null,
      daysCount: null,
    };
  }

  const now = params.now || new Date();
  const todayCal = getZonedDateParts(now, timezone);
  let startCal: CalendarDateParts;
  let endInclusiveCal: CalendarDateParts;
  let startDate: Date;
  let endDate: Date;

  if (range === 'today') {
    startCal = todayCal;
    endInclusiveCal = todayCal;
    startDate = zonedMidnightToUtc(todayCal.year, todayCal.month, todayCal.day, timezone);
    const tomorrow = addCalendarDays(todayCal, 1);
    endDate = zonedMidnightToUtc(tomorrow.year, tomorrow.month, tomorrow.day, timezone);
  } else if (range === '7d' || range === '30d') {
    const days = range === '7d' ? 7 : 30;
    startCal = addCalendarDays(todayCal, -(days - 1));
    endInclusiveCal = todayCal;
    const tomorrow = addCalendarDays(todayCal, 1);
    startDate = zonedMidnightToUtc(startCal.year, startCal.month, startCal.day, timezone);
    endDate = zonedMidnightToUtc(tomorrow.year, tomorrow.month, tomorrow.day, timezone);
  } else if (range === 'this_month') {
    startCal = { year: todayCal.year, month: todayCal.month, day: 1 };
    endInclusiveCal = todayCal;
    const tomorrow = addCalendarDays(todayCal, 1);
    startDate = zonedMidnightToUtc(startCal.year, startCal.month, 1, timezone);
    endDate = zonedMidnightToUtc(tomorrow.year, tomorrow.month, tomorrow.day, timezone);
  } else if (range === 'previous_month') {
    const prevYear = todayCal.month === 1 ? todayCal.year - 1 : todayCal.year;
    const prevMonth = todayCal.month === 1 ? 12 : todayCal.month - 1;
    startCal = { year: prevYear, month: prevMonth, day: 1 };
    const firstOfThisMonth = { year: todayCal.year, month: todayCal.month, day: 1 };
    endInclusiveCal = addCalendarDays(firstOfThisMonth, -1);
    startDate = zonedMidnightToUtc(prevYear, prevMonth, 1, timezone);
    endDate = zonedMidnightToUtc(todayCal.year, todayCal.month, 1, timezone);
  } else if (range === 'this_year') {
    startCal = { year: todayCal.year, month: 1, day: 1 };
    endInclusiveCal = todayCal;
    const tomorrow = addCalendarDays(todayCal, 1);
    startDate = zonedMidnightToUtc(todayCal.year, 1, 1, timezone);
    endDate = zonedMidnightToUtc(tomorrow.year, tomorrow.month, tomorrow.day, timezone);
  } else {
    if (!params.startDate || !params.endDate) {
      throw new SuperAdminAnalyticsError(
        400,
        'Both startDate and endDate (YYYY-MM-DD) are required when range="custom".'
      );
    }
    startCal = parseYmdString(params.startDate, 'startDate');
    endInclusiveCal = parseYmdString(params.endDate, 'endDate');
    startDate = zonedMidnightToUtc(startCal.year, startCal.month, startCal.day, timezone);
    const dayAfterEnd = addCalendarDays(endInclusiveCal, 1);
    endDate = zonedMidnightToUtc(dayAfterEnd.year, dayAfterEnd.month, dayAfterEnd.day, timezone);
    if (startDate.getTime() >= endDate.getTime()) {
      throw new SuperAdminAnalyticsError(400, 'startDate must be before or equal to endDate.');
    }
    const spanDays =
      Math.round(
        (Date.UTC(endInclusiveCal.year, endInclusiveCal.month - 1, endInclusiveCal.day) -
          Date.UTC(startCal.year, startCal.month - 1, startCal.day)) /
          86400000
      ) + 1;
    if (spanDays > 1096) {
      throw new SuperAdminAnalyticsError(400, 'Custom date range cannot exceed 1096 days (3 years).');
    }
  }

  const daysCount = Math.max(
    1,
    Math.round(
      (Date.UTC(endInclusiveCal.year, endInclusiveCal.month - 1, endInclusiveCal.day) -
        Date.UTC(startCal.year, startCal.month - 1, startCal.day)) /
        86400000
    ) + 1
  );

  return {
    range,
    timezone,
    isAllTime: false,
    startDate,
    endDate,
    startYmd: formatYmd(startCal),
    endInclusiveYmd: formatYmd(endInclusiveCal),
    daysCount,
  };
}

function buildDateMatch(window: SuperAdminDateWindow, field = 'createdAt'): Record<string, any> {
  if (window.isAllTime || !window.startDate || !window.endDate) {
    return {};
  }
  return {
    [field]: {
      $gte: window.startDate,
      $lt: window.endDate,
    },
  };
}

/**
 * Computes fallback commission (for paid/refunded orders that do not yet have CommissionRecord rows)
 * using the immutable Order.financialSnapshot stored at order confirmation/payment time.
 */
export const SNAPSHOT_FALLBACK_COMMISSION_EXPR = {
  $cond: [
    {
      $and: [
        { $eq: [{ $size: '$commRows' }, 0] },
        { $eq: ['$financialSnapshot.commissionConfigured', true] },
        { $ne: ['$financialSnapshot.commissionEnabled', false] },
        { $ne: ['$financialSnapshot.commissionSource', 'disabled'] },
        { $in: ['$paymentStatus', ['paid', 'refunded']] },
        {
          $or: [
            { $eq: ['$paymentStatus', 'refunded'] },
            { $not: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }] },
          ],
        },
      ],
    },
    {
      $let: {
        vars: {
          baseComm: { $max: [0, { $ifNull: ['$financialSnapshot.platformCommissionAmount', 0] }] },
          grossTotal: { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
          refundAmt: ORDER_REFUND_VALUE_EXPR,
          policy: { $ifNull: ['$financialSnapshot.commissionRefundPolicy', 'proportional_reversal'] },
        },
        in: {
          $cond: [
            { $lte: ['$$refundAmt', 0] },
            '$$baseComm',
            {
              $cond: [
                { $in: ['$$policy', ['no_reversal', 'pending_decision']] },
                '$$baseComm',
                {
                  $cond: [
                    { $eq: ['$$policy', 'full_refund_only'] },
                    {
                      $cond: [{ $gte: ['$$refundAmt', '$$grossTotal'] }, 0, '$$baseComm'],
                    },
                    {
                      $cond: [
                        { $and: [{ $gt: ['$$grossTotal', 0] }, { $gt: ['$$grossTotal', '$$refundAmt'] }] },
                        {
                          $divide: [
                            {
                              $round: [
                                {
                                  $multiply: [
                                    '$$baseComm',
                                    { $subtract: ['$$grossTotal', '$$refundAmt'] },
                                    100,
                                  ],
                                },
                                0,
                              ],
                            },
                            { $multiply: ['$$grossTotal', 100] },
                          ],
                        },
                        0,
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    },
    0,
  ],
};

function formatPaymentMethodLabel(method: string): string {
  const m = String(method || '').toLowerCase();
  if (m === 'online' || m === 'razorpay') return 'Online Payment';
  if (m === 'cod') return 'Cash on Delivery (COD)';
  if (m === 'pay_at_store') return 'Pay at Store';
  return m ? m.toUpperCase() : 'Other';
}

function buildBucketSeeds(
  window: SuperAdminDateWindow,
  granularity: 'daily' | 'weekly' | 'monthly'
): Array<{ key: string; label: string }> {
  if (window.isAllTime || !window.startYmd || !window.endInclusiveYmd || !window.daysCount) {
    return [];
  }
  const startCal = parseYmdString(window.startYmd, 'startYmd');
  const endCal = parseYmdString(window.endInclusiveYmd, 'endInclusiveYmd');

  if (granularity === 'daily') {
    const buckets: Array<{ key: string; label: string }> = [];
    for (let i = 0; i < window.daysCount; i++) {
      const c = addCalendarDays(startCal, i);
      const key = formatYmd(c);
      const d = new Date(Date.UTC(c.year, c.month - 1, c.day));
      buckets.push({
        key,
        label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      });
    }
    return buckets;
  }

  if (granularity === 'weekly') {
    const seen = new Set<string>();
    const buckets: Array<{ key: string; label: string }> = [];
    for (let i = 0; i < window.daysCount; i++) {
      const c = addCalendarDays(startCal, i);
      const wk = getIsoWeekKey(c.year, c.month, c.day);
      if (!seen.has(wk.key)) {
        seen.add(wk.key);
        buckets.push(wk);
      }
    }
    return buckets;
  }

  const buckets: Array<{ key: string; label: string }> = [];
  let y = startCal.year;
  let m = startCal.month;
  while (y < endCal.year || (y === endCal.year && m <= endCal.month)) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const d = new Date(Date.UTC(y, m - 1, 1));
    buckets.push({
      key,
      label: d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
    });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return buckets;
}

function formatDynamicBucketLabel(key: string, granularity: 'daily' | 'weekly' | 'monthly'): string {
  if (granularity === 'weekly') {
    const match = /^(\d{4})-W(\d{2})$/.exec(key);
    if (match) return `W${match[2]} ${match[1]}`;
    return key;
  }
  if (granularity === 'monthly') {
    const match = /^(\d{4})-(\d{2})$/.exec(key);
    if (match) {
      const d = new Date(Date.UTC(parseInt(match[1], 10), parseInt(match[2], 10) - 1, 1));
      return d.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    }
    return key;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (match) {
    const d = new Date(Date.UTC(parseInt(match[1], 10), parseInt(match[2], 10) - 1, parseInt(match[3], 10)));
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  return key;
}

/**
 * Aggregates backward-compatible platform analytics summary used by /api/admin/analytics
 * without loading entire collections into Node.js application memory.
 */
export async function getLegacyAdminAnalyticsSummary(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone?: unknown;
}) {
  const rawRange =
    params.range === undefined || params.range === null || params.range === ''
      ? 'all'
      : String(params.range).trim();
  const window = resolveSuperAdminDateWindow({
    range: rawRange,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone: params.timezone,
  });
  const orderDateMatch = buildDateMatch(window, 'createdAt');

  const [userAggRes, bizAggRes, orderAggRes, reviewAggRes] = await Promise.all([
    User.aggregate([
      {
        $group: {
          _id: null,
          totalUsers: { $sum: 1 },
          customers: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
          owners: {
            $sum: { $cond: [{ $in: ['$role', ['owner', 'business_owner']] }, 1, 0] },
          },
          admins: {
            $sum: { $cond: [{ $in: ['$role', ['admin', 'superadmin']] }, 1, 0] },
          },
        },
      },
    ]),
    Business.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $facet: {
          counts: [
            {
              $group: {
                _id: null,
                totalBusinesses: { $sum: 1 },
                activeBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
                pendingBusinesses: {
                  $sum: { $cond: [{ $in: ['$status', ['pending', 'under_review']] }, 1, 0] },
                },
                suspendedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'suspended'] }, 1, 0] } },
                rejectedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
              },
            },
          ],
          categories: [
            { $match: { category: { $exists: true, $nin: [null, ''] } } },
            { $group: { _id: '$category', value: { $sum: 1 } } },
            { $project: { _id: 0, name: '$_id', value: 1 } },
            { $sort: { value: -1 } },
          ],
        },
      },
    ]),
    Order.aggregate([
      { $match: orderDateMatch },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
          pendingOrders: {
            $sum: { $cond: [{ $in: ['$orderStatus', [...PENDING_ORDER_STATUSES]] }, 1, 0] },
          },
          onlyPendingOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Pending'] }, 1, 0] } },
          inProgressOrders: {
            $sum: {
              $cond: [
                { $in: ['$orderStatus', ['Accepted', 'Preparing', 'Ready', 'Out for Delivery']] },
                1,
                0,
              ],
            },
          },
          cancelledOrders: {
            $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
          },
          totalGmv: { $sum: NET_COLLECTED_REVENUE_EXPR },
          paidOrdersCount: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
        },
      },
    ]),
    Review.aggregate([
      {
        $group: {
          _id: null,
          totalReviews: { $sum: 1 },
          hiddenReviews: {
            $sum: { $cond: [{ $in: ['$status', ['hidden', 'rejected']] }, 1, 0] },
          },
          flaggedReviews: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: ['$status', 'flagged'] },
                    { $gt: [{ $ifNull: ['$reportCount', 0] }, 0] },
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
  ]);

  const u = userAggRes[0] || {};
  const bFacet = bizAggRes[0] || {};
  const b = (bFacet.counts && bFacet.counts[0]) || {};
  const o = orderAggRes[0] || {};
  const r = reviewAggRes[0] || {};

  const totalGmv = round2(Number(o.totalGmv || 0));
  const paidOrdersCount = Number(o.paidOrdersCount || 0);
  const completedOrders = Number(o.completedOrders || 0);
  const averageOrderValue =
    paidOrdersCount > 0 ? round2(totalGmv / paidOrdersCount) : 0;

  return {
    range: window.range,
    totalUsers: Number(u.totalUsers || 0),
    totalBusinesses: Number(b.totalBusinesses || 0),
    activeBusinesses: Number(b.activeBusinesses || 0),
    pendingBusinesses: Number(b.pendingBusinesses || 0),
    suspendedBusinesses: Number(b.suspendedBusinesses || 0),
    rejectedBusinesses: Number(b.rejectedBusinesses || 0),
    totalOrders: Number(o.totalOrders || 0),
    completedOrders,
    pendingOrders: Number(o.pendingOrders || 0),
    cancelledOrders: Number(o.cancelledOrders || 0),
    totalGmv,
    averageOrderValue,
    totalReviews: Number(r.totalReviews || 0),
    hiddenReviews: Number(r.hiddenReviews || 0),
    flaggedReviews: Number(r.flaggedReviews || 0),
    roleBreakdown: {
      customers: Number(u.customers || 0),
      owners: Number(u.owners || 0),
      admins: Number(u.admins || 0),
    },
    categoriesChart: bFacet.categories || [],
    orderStatusChart: [
      { status: 'Completed', count: completedOrders },
      { status: 'Pending', count: Number(o.onlyPendingOrders || 0) },
      { status: 'In Progress', count: Number(o.inProgressOrders || 0) },
      { status: 'Cancelled', count: Number(o.cancelledOrders || 0) },
    ],
  };
}

/**
 * SuperAdmin Dashboard Overview: KPIs, Order Status Distribution, Payment Method Breakdown,
 * Store Categories, Top-Performing Businesses, and Best-Selling Products.
 */
export async function getSuperAdminDashboardOverview(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone?: unknown;
}) {
  const window = resolveSuperAdminDateWindow(params);
  const createdRangeMatch = buildDateMatch(window, 'createdAt');
  const commissionRangeMatch = window.isAllTime
    ? {}
    : {
        $expr: {
          $and: [
            { $gte: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.startDate] },
            { $lt: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.endDate] },
          ],
        },
      };

  const commissionCollection = CommissionRecord.collection.name;
  const settlementCollection = Settlement.collection.name;
  const businessCollection = Business.collection.name;
  const productCollection = Product.collection.name;

  const [
    userFacetRes,
    businessFacetRes,
    productFacetRes,
    orderFacetRes,
    commissionLedgerRes,
    orderSnapshotCommRes,
    settlementAggRes,
    unsettledOrderPayableRes,
    topBusinessesRaw,
    bestProductsRaw,
  ] = await Promise.all([
    // 1. Users KPIs (period + all-time counts without scanning docs into memory)
    User.aggregate([
      {
        $facet: {
          inRange: [
            { $match: createdRangeMatch },
            {
              $group: {
                _id: null,
                customers: { $sum: { $cond: [{ $eq: ['$role', 'customer'] }, 1, 0] } },
                merchants: {
                  $sum: { $cond: [{ $in: ['$role', ['owner', 'business_owner']] }, 1, 0] },
                },
                deliveryStaff: { $sum: { $cond: [{ $eq: ['$role', 'delivery_person'] }, 1, 0] } },
                admins: { $sum: { $cond: [{ $in: ['$role', ['admin', 'superadmin']] }, 1, 0] } },
                totalUsers: { $sum: 1 },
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
                deliveryStaff: { $sum: { $cond: [{ $eq: ['$role', 'delivery_person'] }, 1, 0] } },
                admins: { $sum: { $cond: [{ $in: ['$role', ['admin', 'superadmin']] }, 1, 0] } },
                totalUsers: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]),

    // 2. Businesses KPIs + Category Distribution
    Business.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $facet: {
          inRange: [
            { $match: createdRangeMatch },
            {
              $group: {
                _id: null,
                totalBusinesses: { $sum: 1 },
                approvedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
                pendingApprovals: {
                  $sum: { $cond: [{ $in: ['$status', [...PENDING_BUSINESS_STATUSES]] }, 1, 0] },
                },
                suspendedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'suspended'] }, 1, 0] } },
                rejectedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
              },
            },
          ],
          allTime: [
            {
              $group: {
                _id: null,
                totalBusinesses: { $sum: 1 },
                approvedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
                pendingApprovals: {
                  $sum: { $cond: [{ $in: ['$status', [...PENDING_BUSINESS_STATUSES]] }, 1, 0] },
                },
                suspendedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'suspended'] }, 1, 0] } },
                rejectedBusinesses: { $sum: { $cond: [{ $eq: ['$status', 'rejected'] }, 1, 0] } },
              },
            },
          ],
          categories: [
            { $match: { category: { $exists: true, $nin: [null, ''] } } },
            { $group: { _id: '$category', count: { $sum: 1 } } },
            { $project: { _id: 0, name: '$_id', value: '$count' } },
            { $sort: { value: -1 } },
          ],
        },
      },
    ]),

    // 3. Products KPIs
    Product.aggregate([
      { $match: { isDeleted: { $ne: true } } },
      {
        $facet: {
          inRange: [
            { $match: createdRangeMatch },
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                activeProducts: { $sum: { $cond: [{ $ne: ['$isAvailable', false] }, 1, 0] } },
              },
            },
          ],
          allTime: [
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                activeProducts: { $sum: { $cond: [{ $ne: ['$isAvailable', false] }, 1, 0] } },
              },
            },
          ],
        },
      },
    ]),

    // 4. Orders KPIs + Status Distribution + Payment Method Breakdown
    Order.aggregate([
      { $match: createdRangeMatch },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalOrders: { $sum: 1 },
                pendingOrders: {
                  $sum: { $cond: [{ $in: ['$orderStatus', [...PENDING_ORDER_STATUSES]] }, 1, 0] },
                },
                awaitingAcceptanceOrders: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Pending'] }, 1, 0] },
                },
                completedOrders: {
                  $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] },
                },
                cancelledOrders: {
                  $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
                },
                paidOrdersCount: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
                grossCollectedRevenue: {
                  $sum: {
                    $cond: [
                      PAID_NON_CANCELLED_EXPR,
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                netCollectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
                refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
                unpaidPendingOrdersCount: {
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
                unpaidPendingAmount: {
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
                unpaidCompletedOrdersCount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$orderStatus', 'Completed'] },
                          { $eq: ['$paymentStatus', 'pending'] },
                        ],
                      },
                      1,
                      0,
                    ],
                  },
                },
                unpaidCompletedAmount: {
                  $sum: {
                    $cond: [
                      {
                        $and: [
                          { $eq: ['$orderStatus', 'Completed'] },
                          { $eq: ['$paymentStatus', 'pending'] },
                        ],
                      },
                      { $max: [0, { $ifNull: ['$totalAmount', 0] }] },
                      0,
                    ],
                  },
                },
                failedPaymentOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] },
                },
              },
            },
          ],
          statusDistribution: [
            {
              $group: {
                _id: '$orderStatus',
                count: { $sum: 1 },
                totalAmount: { $sum: { $max: [0, { $ifNull: ['$totalAmount', 0] }] } },
              },
            },
          ],
          paymentMethods: [
            {
              $group: {
                _id: { $ifNull: ['$paymentMethod', 'unknown'] },
                orderCount: { $sum: 1 },
                paidOrdersCount: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
                collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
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
                failedOrdersCount: {
                  $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] },
                },
                refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
              },
            },
            { $sort: { orderCount: -1 } },
          ],
        },
      },
    ]),

    // 5. Verified Commission Ledger entries in range
    CommissionRecord.aggregate([
      {
        $match: {
          status: { $in: [...COMMISSION_ACTIVE_STATUSES] },
          ...commissionRangeMatch,
        },
      },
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
          commissionReversals: {
            $sum: {
              $cond: [
                { $lt: ['$platformCommissionAmount', 0] },
                { $abs: '$platformCommissionAmount' },
                0,
              ],
            },
          },
          ledgerEntriesCount: { $sum: 1 },
        },
      },
    ]),

    // 6. Fallback commission ONLY for paid/refunded orders missing CommissionRecord entries
    Order.aggregate([
      {
        $match: {
          ...createdRangeMatch,
          paymentStatus: { $in: ['paid', 'refunded'] },
          'financialSnapshot.commissionConfigured': true,
          'financialSnapshot.commissionEnabled': { $ne: false },
        },
      },
      {
        $lookup: {
          from: commissionCollection,
          localField: '_id',
          foreignField: 'orderId',
          as: 'commRows',
        },
      },
      {
        $group: {
          _id: null,
          fallbackCommission: { $sum: SNAPSHOT_FALLBACK_COMMISSION_EXPR },
          fallbackCount: {
            $sum: {
              $cond: [{ $eq: [{ $size: '$commRows' }, 0] }, 1, 0],
            },
          },
        },
      },
    ]),

    // 7. Settlement batch aggregates (in range + all-time backlog)
    Settlement.aggregate([
      {
        $facet: {
          inRange: [
            { $match: createdRangeMatch },
            {
              $group: {
                _id: null,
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
                completedBatchesAmount: {
                  $sum: {
                    $cond: [
                      { $eq: ['$status', 'completed'] },
                      { $max: [0, { $ifNull: ['$netSettlementAmount', 0] }] },
                      0,
                    ],
                  },
                },
                completedBatchesCount: {
                  $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] },
                },
              },
            },
          ],
          allTime: [
            {
              $group: {
                _id: null,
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
                completedBatchesAmount: {
                  $sum: {
                    $cond: [
                      { $eq: ['$status', 'completed'] },
                      { $max: [0, { $ifNull: ['$netSettlementAmount', 0] }] },
                      0,
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    ]),

    // 8. Unbatched unsettled merchant earnings on verified paid non-cancelled orders
    Order.aggregate([
      {
        $match: {
          ...createdRangeMatch,
          paymentStatus: 'paid',
          orderStatus: { $nin: [...CANCELLED_ORDER_STATUSES] },
          settlementStatus: { $nin: [...ACTIVE_OR_COMPLETED_SETTLEMENT_STATUSES] },
        },
      },
      {
        $lookup: {
          from: settlementCollection,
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
          as: 'activeSettlements',
        },
      },
      {
        $match: {
          $expr: { $eq: [{ $size: '$activeSettlements' }, 0] },
        },
      },
      {
        $lookup: {
          from: commissionCollection,
          localField: '_id',
          foreignField: 'orderId',
          as: 'commRows',
        },
      },
      {
        $addFields: {
          netCollectedOrderAmount: NET_COLLECTED_REVENUE_EXPR,
          ledgerOrderComm: {
            $sum: {
              $map: {
                input: {
                  $filter: {
                    input: '$commRows',
                    as: 'cr',
                    cond: { $in: ['$$cr.status', [...COMMISSION_ACTIVE_STATUSES]] },
                  },
                },
                as: 'validCr',
                in: { $ifNull: ['$$validCr.platformCommissionAmount', 0] },
              },
            },
          },
          fallbackOrderComm: SNAPSHOT_FALLBACK_COMMISSION_EXPR,
          otherDedOrder: { $max: [0, { $ifNull: ['$financialSnapshot.otherDeductionsAmount', 0] }] },
        },
      },
      {
        $addFields: {
          effectiveComm: {
            $cond: [
              { $gt: [{ $size: '$commRows' }, 0] },
              '$ledgerOrderComm',
              '$fallbackOrderComm',
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          unsettledOrdersCount: { $sum: 1 },
          unsettledPayableAmount: {
            $sum: {
              $max: [
                0,
                {
                  $subtract: [
                    '$netCollectedOrderAmount',
                    { $add: [{ $max: [0, '$effectiveComm'] }, '$otherDedOrder'] },
                  ],
                },
              ],
            },
          },
        },
      },
    ]),

    // 9. Top-performing businesses in range
    Order.aggregate([
      { $match: createdRangeMatch },
      {
        $group: {
          _id: '$business',
          businessName: { $first: '$businessName' },
          totalOrders: { $sum: 1 },
          completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
          paidOrders: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
          collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
          refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
        },
      },
      { $sort: { collectedRevenue: -1, paidOrders: -1, completedOrders: -1, totalOrders: -1 } },
      { $limit: 8 },
      {
        $lookup: {
          from: businessCollection,
          localField: '_id',
          foreignField: '_id',
          as: 'bizDoc',
        },
      },
      {
        $unwind: {
          path: '$bizDoc',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          _id: 0,
          businessId: '$_id',
          businessName: { $ifNull: ['$bizDoc.name', '$businessName'] },
          slug: { $ifNull: ['$bizDoc.slug', ''] },
          category: { $ifNull: ['$bizDoc.category', 'Uncategorized'] },
          city: { $ifNull: ['$bizDoc.city', ''] },
          status: { $ifNull: ['$bizDoc.status', 'unknown'] },
          rating: { $ifNull: ['$bizDoc.rating', 0] },
          reviewCount: { $ifNull: ['$bizDoc.reviewCount', 0] },
          totalOrders: 1,
          completedOrders: 1,
          paidOrders: 1,
          collectedRevenue: 1,
          refundedAmount: 1,
        },
      },
    ]),

    // 10. Best-selling products in range (excluding cancelled/rejected orders)
    Order.aggregate([
      {
        $match: {
          ...createdRangeMatch,
          orderStatus: { $nin: [...CANCELLED_ORDER_STATUSES] },
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.product',
          productName: { $first: '$items.name' },
          businessId: { $first: '$business' },
          businessName: { $first: '$businessName' },
          paidUnitsSold: {
            $sum: {
              $cond: [
                { $eq: ['$paymentStatus', 'paid'] },
                { $max: [0, { $ifNull: ['$items.quantity', 0] }] },
                0,
              ],
            },
          },
          totalUnitsOrdered: {
            $sum: { $max: [0, { $ifNull: ['$items.quantity', 0] }] },
          },
          collectedRevenue: {
            $sum: {
              $cond: [
                { $eq: ['$paymentStatus', 'paid'] },
                {
                  $ifNull: [
                    '$items.lineSubtotal',
                    {
                      $multiply: [
                        { $max: [0, { $ifNull: ['$items.price', 0] }] },
                        { $max: [0, { $ifNull: ['$items.quantity', 0] }] },
                      ],
                    },
                  ],
                },
                0,
              ],
            },
          },
          ordersCount: { $sum: 1 },
        },
      },
      { $match: { totalUnitsOrdered: { $gt: 0 } } },
      { $sort: { paidUnitsSold: -1, collectedRevenue: -1, totalUnitsOrdered: -1 } },
      { $limit: 8 },
      {
        $lookup: {
          from: productCollection,
          localField: '_id',
          foreignField: '_id',
          as: 'productDoc',
        },
      },
      {
        $unwind: {
          path: '$productDoc',
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $project: {
          _id: 0,
          productId: '$_id',
          productName: { $ifNull: ['$productDoc.name', '$productName'] },
          category: { $ifNull: ['$productDoc.category', 'General'] },
          sku: { $ifNull: ['$productDoc.sku', ''] },
          businessId: { $ifNull: ['$productDoc.business', '$businessId'] },
          businessName: 1,
          paidUnitsSold: 1,
          totalUnitsOrdered: 1,
          collectedRevenue: 1,
          ordersCount: 1,
          isAvailable: { $ifNull: ['$productDoc.isAvailable', false] },
        },
      },
    ]),
  ]);

  // Attach verified commission earned per top business concisely using CommissionRecord aggregate on the top IDs
  const topBizIds = topBusinessesRaw.map((b: any) => String(b.businessId)).filter(Boolean);
  const topBizCommMap = new Map<string, number>();
  if (topBizIds.length > 0) {
    const commPerBiz = await CommissionRecord.aggregate([
      {
        $match: {
          businessId: { $in: topBizIds },
          status: { $in: [...COMMISSION_ACTIVE_STATUSES] },
          ...commissionRangeMatch,
        },
      },
      {
        $group: {
          _id: '$businessId',
          netCommission: { $sum: { $ifNull: ['$platformCommissionAmount', 0] } },
        },
      },
    ]);
    for (const row of commPerBiz) {
      topBizCommMap.set(String(row._id), round2(Number(row.netCommission || 0)));
    }
  }

  const uRange = userFacetRes[0]?.inRange?.[0] || {};
  const uAll = userFacetRes[0]?.allTime?.[0] || {};
  const bRange = businessFacetRes[0]?.inRange?.[0] || {};
  const bAll = businessFacetRes[0]?.allTime?.[0] || {};
  const pRange = productFacetRes[0]?.inRange?.[0] || {};
  const pAll = productFacetRes[0]?.allTime?.[0] || {};
  const ordTotals = orderFacetRes[0]?.totals?.[0] || {};
  const commLed = commissionLedgerRes[0] || {};
  const commFb = orderSnapshotCommRes[0] || {};
  const setRange = settlementAggRes[0]?.inRange?.[0] || {};
  const setAll = settlementAggRes[0]?.allTime?.[0] || {};
  const unsettled = unsettledOrderPayableRes[0] || {};

  const netCollectedRevenue = round2(Number(ordTotals.netCollectedRevenue || 0));
  const grossCollectedRevenue = round2(Number(ordTotals.grossCollectedRevenue || 0));
  const refundedAmount = round2(Number(ordTotals.refundedAmount || 0));
  const paidOrdersCount = Number(ordTotals.paidOrdersCount || 0);
  const averageOrderValue =
    paidOrdersCount > 0 ? round2(netCollectedRevenue / paidOrdersCount) : 0;

  const ledgerNetCommPaise = toPaise(Number(commLed.netCommission || 0));
  const fallbackCommPaise = toPaise(Number(commFb.fallbackCommission || 0));
  const platformCommissionEarned = Math.max(
    0,
    fromPaise(ledgerNetCommPaise + fallbackCommPaise)
  );

  const pendingSettlementBatchesAmount = fromPaise(
    toPaise(Number(setRange.pendingBatchesAmount || 0))
  );
  const unsettledPayableAmount = fromPaise(
    toPaise(Number(unsettled.unsettledPayableAmount || 0))
  );
  const pendingMerchantSettlements = fromPaise(
    toPaise(pendingSettlementBatchesAmount) + toPaise(unsettledPayableAmount)
  );

  const CANONICAL_STATUS_ORDER = [
    'Pending',
    'Accepted',
    'Preparing',
    'Ready',
    'Out for Delivery',
    'Completed',
    'Cancelled',
    'Rejected',
  ];
  const rawStatusMap = new Map<string, { count: number; totalAmount: number }>();
  for (const row of orderFacetRes[0]?.statusDistribution || []) {
    rawStatusMap.set(String(row._id), {
      count: Number(row.count || 0),
      totalAmount: round2(Number(row.totalAmount || 0)),
    });
  }
  const totalOrdersCount = Number(ordTotals.totalOrders || 0);
  const orderStatusDistribution = CANONICAL_STATUS_ORDER.map((status) => {
    const entry = rawStatusMap.get(status) || { count: 0, totalAmount: 0 };
    return {
      status,
      count: entry.count,
      totalAmount: entry.totalAmount,
      sharePercent: totalOrdersCount > 0 ? round2((entry.count / totalOrdersCount) * 100) : 0,
    };
  });

  const paymentMethodBreakdown = (orderFacetRes[0]?.paymentMethods || []).map((row: any) => {
    const method = String(row._id || 'unknown');
    const count = Number(row.orderCount || 0);
    return {
      paymentMethod: method,
      label: formatPaymentMethodLabel(method),
      orderCount: count,
      paidOrdersCount: Number(row.paidOrdersCount || 0),
      collectedRevenue: round2(Number(row.collectedRevenue || 0)),
      pendingCollectionCount: Number(row.pendingCollectionCount || 0),
      pendingCollectionAmount: round2(Number(row.pendingCollectionAmount || 0)),
      failedOrdersCount: Number(row.failedOrdersCount || 0),
      refundedAmount: round2(Number(row.refundedAmount || 0)),
      sharePercent: totalOrdersCount > 0 ? round2((count / totalOrdersCount) * 100) : 0,
    };
  });

  const topBusinesses = topBusinessesRaw.map((b: any) => ({
    businessId: String(b.businessId),
    businessName: String(b.businessName || 'Storefront'),
    slug: String(b.slug || ''),
    category: String(b.category || 'General'),
    city: String(b.city || ''),
    status: String(b.status || 'active'),
    rating: round2(Number(b.rating || 0)),
    reviewCount: Number(b.reviewCount || 0),
    totalOrders: Number(b.totalOrders || 0),
    completedOrders: Number(b.completedOrders || 0),
    paidOrders: Number(b.paidOrders || 0),
    collectedRevenue: round2(Number(b.collectedRevenue || 0)),
    refundedAmount: round2(Number(b.refundedAmount || 0)),
    commissionGenerated: topBizCommMap.get(String(b.businessId)) ?? 0,
  }));

  const bestSellingProducts = bestProductsRaw.map((p: any) => ({
    productId: String(p.productId),
    productName: String(p.productName || 'Product'),
    category: String(p.category || 'General'),
    sku: String(p.sku || ''),
    businessId: String(p.businessId || ''),
    businessName: String(p.businessName || ''),
    paidUnitsSold: Number(p.paidUnitsSold || 0),
    totalUnitsOrdered: Number(p.totalUnitsOrdered || 0),
    collectedRevenue: round2(Number(p.collectedRevenue || 0)),
    ordersCount: Number(p.ordersCount || 0),
    isAvailable: Boolean(p.isAvailable),
  }));

  return {
    dateRange: {
      range: window.range,
      timezone: window.timezone,
      isAllTime: window.isAllTime,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
      daysCount: window.daysCount,
    },
    refreshedAt: new Date().toISOString(),
    definitions: {
      totalMarketplaceRevenue:
        'Net verified collected payments (paymentStatus = "paid", non-cancelled/non-rejected, minus refunds). Pending COD/Pay-at-Store, failed, and cancelled orders are excluded.',
      platformCommissionEarned:
        'Verified platform commission ledger totals (CommissionRecord net of refund/cancellation adjustments, plus immutable snapshot commissions on verified paid orders).',
      pendingMerchantSettlements:
        'Active non-completed settlement batches (pending/under_review/eligible/approved/on_hold/processing) plus unbatched verified net merchant earnings.',
    },
    kpis: {
      totalCustomers: Number(uRange.customers || 0),
      allTimeCustomers: Number(uAll.customers || 0),
      totalMerchants: Number(uRange.merchants || 0),
      allTimeMerchants: Number(uAll.merchants || 0),
      totalApprovedBusinesses: Number(bRange.approvedBusinesses || 0),
      allTimeApprovedBusinesses: Number(bAll.approvedBusinesses || 0),
      totalBusinesses: Number(bAll.totalBusinesses || 0),
      suspendedBusinesses: Number(bAll.suspendedBusinesses || 0),
      rejectedBusinesses: Number(bAll.rejectedBusinesses || 0),
      pendingBusinessApprovals: Number(bRange.pendingApprovals || 0),
      allTimePendingBusinessApprovals: Number(bAll.pendingApprovals || 0),
      totalProducts: Number(pRange.totalProducts || 0),
      activeProducts: Number(pRange.activeProducts || 0),
      allTimeProducts: Number(pAll.totalProducts || 0),
      totalOrders: totalOrdersCount,
      pendingOrders: Number(ordTotals.pendingOrders || 0),
      awaitingAcceptanceOrders: Number(ordTotals.awaitingAcceptanceOrders || 0),
      completedOrders: Number(ordTotals.completedOrders || 0),
      cancelledOrders: Number(ordTotals.cancelledOrders || 0),
      paidOrdersCount,
      totalMarketplaceRevenue: netCollectedRevenue,
      grossCollectedRevenue,
      refundedAmount,
      averageOrderValue,
      unpaidPendingOrdersCount: Number(ordTotals.unpaidPendingOrdersCount || 0),
      unpaidPendingAmount: round2(Number(ordTotals.unpaidPendingAmount || 0)),
      unpaidCompletedOrdersCount: Number(ordTotals.unpaidCompletedOrdersCount || 0),
      unpaidCompletedAmount: round2(Number(ordTotals.unpaidCompletedAmount || 0)),
      failedPaymentOrdersCount: Number(ordTotals.failedPaymentOrdersCount || 0),
      platformCommissionEarned,
      grossCommissionEarned: round2(Number(commLed.grossCommission || 0) + Number(commFb.fallbackCommission || 0)),
      commissionReversals: round2(Number(commLed.commissionReversals || 0)),
      pendingMerchantSettlements,
      pendingSettlementBatchesAmount,
      pendingSettlementBatchesCount: Number(setRange.pendingBatchesCount || 0),
      allTimePendingSettlementBatchesAmount: round2(Number(setAll.pendingBatchesAmount || 0)),
      allTimePendingSettlementBatchesCount: Number(setAll.pendingBatchesCount || 0),
      unsettledPayableAmount,
      unsettledOrdersCount: Number(unsettled.unsettledOrdersCount || 0),
      completedSettlementsAmount: round2(Number(setRange.completedBatchesAmount || 0)),
      completedSettlementsCount: Number(setRange.completedBatchesCount || 0),
      totalUsers: Number(uAll.totalUsers || 0),
      deliveryStaffCount: Number(uAll.deliveryStaff || 0),
      adminsCount: Number(uAll.admins || 0),
    },
    charts: {
      orderStatusDistribution,
      paymentMethodBreakdown,
      categoriesDistribution: businessFacetRes[0]?.categories || [],
    },
    topBusinesses,
    bestSellingProducts,
  };
}

/**
 * SuperAdmin Trends Endpoint: Daily, Weekly, and Monthly time-series via MongoDB aggregation
 * for Orders Overview, Revenue & Commission Trends, and Customer/Merchant Growth.
 */
export async function getSuperAdminDashboardTrends(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  granularity?: unknown;
  timezone?: unknown;
}) {
  const window = resolveSuperAdminDateWindow(params);

  const rawGran =
    params.granularity === undefined || params.granularity === null || params.granularity === ''
      ? 'auto'
      : String(params.granularity).trim().toLowerCase();

  if (!['auto', 'daily', 'weekly', 'monthly'].includes(rawGran)) {
    throw new SuperAdminAnalyticsError(
      400,
      'granularity must be one of: auto, daily, weekly, monthly.'
    );
  }

  const activeGranularity: 'daily' | 'weekly' | 'monthly' =
    rawGran === 'auto'
      ? window.isAllTime || (window.daysCount !== null && window.daysCount > 120)
        ? 'monthly'
        : window.daysCount !== null && window.daysCount > 45
          ? 'weekly'
          : 'daily'
      : (rawGran as 'daily' | 'weekly' | 'monthly');

  const dateFormat =
    activeGranularity === 'weekly'
      ? '%G-W%V'
      : activeGranularity === 'monthly'
        ? '%Y-%m'
        : '%Y-%m-%d';

  const createdRangeMatch = buildDateMatch(window, 'createdAt');
  const commissionCollection = CommissionRecord.collection.name;
  const commissionRangeMatch = window.isAllTime
    ? {}
    : {
        $expr: {
          $and: [
            { $gte: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.startDate] },
            { $lt: [{ $ifNull: ['$calculatedAt', '$createdAt'] }, window.endDate] },
          ],
        },
      };

  const [orderSeriesRows, commSeriesRows, fallbackCommSeriesRows, userSeriesRows] =
    await Promise.all([
      Order.aggregate([
        { $match: createdRangeMatch },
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
            pendingOrders: {
              $sum: { $cond: [{ $in: ['$orderStatus', [...PENDING_ORDER_STATUSES]] }, 1, 0] },
            },
            cancelledOrders: {
              $sum: { $cond: [{ $in: ['$orderStatus', [...CANCELLED_ORDER_STATUSES]] }, 1, 0] },
            },
            paidOrders: { $sum: { $cond: [PAID_NON_CANCELLED_EXPR, 1, 0] } },
            collectedRevenue: { $sum: NET_COLLECTED_REVENUE_EXPR },
            refundedAmount: { $sum: ORDER_REFUND_VALUE_EXPR },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      CommissionRecord.aggregate([
        {
          $match: {
            status: { $in: [...COMMISSION_ACTIVE_STATUSES] },
            ...commissionRangeMatch,
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: dateFormat,
                date: { $ifNull: ['$calculatedAt', '$createdAt'] },
                timezone: window.timezone,
              },
            },
            platformCommission: { $sum: { $ifNull: ['$platformCommissionAmount', 0] } },
          },
        },
      ]),
      Order.aggregate([
        {
          $match: {
            ...createdRangeMatch,
            paymentStatus: { $in: ['paid', 'refunded'] },
            'financialSnapshot.commissionConfigured': true,
            'financialSnapshot.commissionEnabled': { $ne: false },
          },
        },
        {
          $lookup: {
            from: commissionCollection,
            localField: '_id',
            foreignField: 'orderId',
            as: 'commRows',
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: dateFormat,
                date: '$createdAt',
                timezone: window.timezone,
              },
            },
            fallbackCommission: { $sum: SNAPSHOT_FALLBACK_COMMISSION_EXPR },
          },
        },
      ]),
      User.aggregate([
        {
          $match: {
            ...createdRangeMatch,
            role: { $in: ['customer', 'owner', 'business_owner', 'delivery_person'] },
          },
        },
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
            newDeliveryStaff: { $sum: { $cond: [{ $eq: ['$role', 'delivery_person'] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

  const ordMap = new Map<string, any>((orderSeriesRows || []).map((r) => [String(r._id), r]));
  const commMap = new Map<string, number>();
  for (const r of commSeriesRows || []) {
    const k = String(r._id);
    commMap.set(k, (commMap.get(k) || 0) + Number(r.platformCommission || 0));
  }
  for (const r of fallbackCommSeriesRows || []) {
    const k = String(r._id);
    commMap.set(k, (commMap.get(k) || 0) + Number(r.fallbackCommission || 0));
  }
  const userMap = new Map<string, any>((userSeriesRows || []).map((r) => [String(r._id), r]));

  let seeds: Array<{ key: string; label: string }>;
  if (!window.isAllTime) {
    seeds = buildBucketSeeds(window, activeGranularity);
  } else {
    const allKeys = new Set<string>([
      ...ordMap.keys(),
      ...commMap.keys(),
      ...userMap.keys(),
    ]);
    seeds = Array.from(allKeys)
      .sort((a, b) => a.localeCompare(b))
      .map((key) => ({
        key,
        label: formatDynamicBucketLabel(key, activeGranularity),
      }));
  }

  let cumulativeCustomers = 0;
  let cumulativeMerchants = 0;

  const ordersAndRevenue = seeds.map((seed) => {
    const o = ordMap.get(seed.key);
    const comm = Math.max(0, round2(commMap.get(seed.key) || 0));
    return {
      key: seed.key,
      label: seed.label,
      totalOrders: Number(o?.totalOrders || 0),
      completedOrders: Number(o?.completedOrders || 0),
      pendingOrders: Number(o?.pendingOrders || 0),
      cancelledOrders: Number(o?.cancelledOrders || 0),
      paidOrders: Number(o?.paidOrders || 0),
      collectedRevenue: round2(Number(o?.collectedRevenue || 0)),
      refundedAmount: round2(Number(o?.refundedAmount || 0)),
      platformCommission: comm,
    };
  });

  const userGrowth = seeds.map((seed) => {
    const u = userMap.get(seed.key);
    const newCustomers = Number(u?.newCustomers || 0);
    const newMerchants = Number(u?.newMerchants || 0);
    cumulativeCustomers += newCustomers;
    cumulativeMerchants += newMerchants;
    return {
      key: seed.key,
      label: seed.label,
      newCustomers,
      newMerchants,
      cumulativeCustomers,
      cumulativeMerchants,
    };
  });

  return {
    dateRange: {
      range: window.range,
      timezone: window.timezone,
      isAllTime: window.isAllTime,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
      daysCount: window.daysCount,
    },
    granularity: activeGranularity,
    refreshedAt: new Date().toISOString(),
    ordersAndRevenue,
    userGrowth,
  };
}

/**
 * SuperAdmin Paginated Recent Activity Feed (orders, customers, merchants, pending approvals,
 * payment events, and AuditLog records) with strict privacy projection.
 */
export async function getSuperAdminDashboardActivity(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone?: unknown;
  section?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const window = resolveSuperAdminDateWindow(params);
  const rawSection =
    params.section === undefined || params.section === null || params.section === ''
      ? 'all'
      : String(params.section).trim().toLowerCase();

  const validSections: SuperAdminActivitySection[] = [
    'all',
    'orders',
    'customers',
    'merchants',
    'approvals',
    'payments',
    'audit',
  ];
  if (!validSections.includes(rawSection as SuperAdminActivitySection)) {
    throw new SuperAdminAnalyticsError(
      400,
      `Invalid section "${rawSection}". Supported: ${validSections.join(', ')}.`
    );
  }
  const section = rawSection as SuperAdminActivitySection;

  const page = Math.max(1, Math.floor(Number(params.page || 1) || 1));
  const limit = Math.min(25, Math.max(1, Math.floor(Number(params.limit || 6) || 6)));
  const skip = (page - 1) * limit;

  const createdRangeMatch = buildDateMatch(window, 'createdAt');
  const paymentDateMatch = window.isAllTime
    ? {}
    : {
        $or: [
          {
            paymentConfirmedAt: {
              $gte: window.startDate,
              $lt: window.endDate,
            },
          },
          {
            paymentConfirmedAt: null,
            updatedAt: {
              $gte: window.startDate,
              $lt: window.endDate,
            },
          },
        ],
      };

  const buildPagination = (total: number) => ({
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    hasNextPage: page * limit < total,
    hasPrevPage: page > 1,
  });

  const shouldLoad = (target: SuperAdminActivitySection) =>
    section === 'all' || section === target;

  const [
    ordersTotal,
    ordersRaw,
    customersTotal,
    customersRaw,
    merchantsTotal,
    merchantsRaw,
    approvalsTotal,
    approvalsRaw,
    paymentsTotal,
    paymentsRaw,
    auditTotal,
    auditRaw,
  ] = await Promise.all([
    shouldLoad('orders') ? Order.countDocuments(createdRangeMatch) : Promise.resolve(0),
    shouldLoad('orders')
      ? Order.find(createdRangeMatch)
          .select(
            '_id orderNumber business businessName customerName orderStatus paymentStatus paymentMethod totalAmount deliveryType createdAt'
          )
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean()
      : Promise.resolve([]),

    shouldLoad('customers')
      ? User.countDocuments({ ...createdRangeMatch, role: 'customer' })
      : Promise.resolve(0),
    shouldLoad('customers')
      ? User.find({ ...createdRangeMatch, role: 'customer' })
          .select('_id name email status createdAt')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean()
      : Promise.resolve([]),

    shouldLoad('merchants')
      ? User.countDocuments({
          ...createdRangeMatch,
          role: { $in: ['owner', 'business_owner'] },
        })
      : Promise.resolve(0),
    shouldLoad('merchants')
      ? User.find({
          ...createdRangeMatch,
          role: { $in: ['owner', 'business_owner'] },
        })
          .select('_id name email status createdAt')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean()
      : Promise.resolve([]),

    shouldLoad('approvals')
      ? Business.countDocuments({
          ...createdRangeMatch,
          isDeleted: { $ne: true },
          status: { $in: [...PENDING_BUSINESS_STATUSES] },
        })
      : Promise.resolve(0),
    shouldLoad('approvals')
      ? Business.find({
          ...createdRangeMatch,
          isDeleted: { $ne: true },
          status: { $in: [...PENDING_BUSINESS_STATUSES] },
        })
          .select('_id name slug category city state status submittedAt createdAt')
          .sort({ submittedAt: -1, createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean()
      : Promise.resolve([]),

    shouldLoad('payments')
      ? Order.countDocuments({
          ...paymentDateMatch,
          $or: [
            { paymentStatus: { $in: ['paid', 'refunded', 'failed'] } },
            { 'offlinePayment.collectionStatus': { $in: ['collection_confirmed', 'failed'] } },
          ],
        })
      : Promise.resolve(0),
    shouldLoad('payments')
      ? Order.find({
          ...paymentDateMatch,
          $or: [
            { paymentStatus: { $in: ['paid', 'refunded', 'failed'] } },
            { 'offlinePayment.collectionStatus': { $in: ['collection_confirmed', 'failed'] } },
          ],
        })
          .select(
            '_id orderNumber business businessName paymentMethod paymentStatus totalAmount refundedAmount offlinePayment.collectionStatus paymentConfirmedAt updatedAt createdAt'
          )
          .sort({ paymentConfirmedAt: -1, updatedAt: -1, createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean()
      : Promise.resolve([]),

    shouldLoad('audit') ? AuditLog.countDocuments(createdRangeMatch) : Promise.resolve(0),
    shouldLoad('audit')
      ? AuditLog.find(createdRangeMatch)
          .select('_id actorRole actorEmail action targetType targetId createdAt')
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean()
      : Promise.resolve([]),
  ]);

  // Enrich only paginated merchants (<= 25) with their store count via bounded $in match
  const merchantStoreCountMap = new Map<string, number>();
  if (merchantsRaw.length > 0) {
    const ownerIds = merchantsRaw.map((m: any) => String(m._id));
    const storeCounts = await Business.aggregate([
      { $match: { owner: { $in: ownerIds }, isDeleted: { $ne: true } } },
      { $group: { _id: '$owner', count: { $sum: 1 } } },
    ]);
    for (const sc of storeCounts) {
      merchantStoreCountMap.set(String(sc._id), Number(sc.count || 0));
    }
  }

  return {
    dateRange: {
      range: window.range,
      timezone: window.timezone,
      isAllTime: window.isAllTime,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    refreshedAt: new Date().toISOString(),
    recentOrders: {
      items: ordersRaw.map((o: any) => ({
        _id: String(o._id),
        orderNumber: String(o.orderNumber || ''),
        businessId: String(o.business || ''),
        businessName: String(o.businessName || ''),
        customerLabel: maskCustomerDisplayName(o.customerName),
        orderStatus: String(o.orderStatus || 'Pending'),
        paymentStatus: String(o.paymentStatus || 'pending'),
        paymentMethod: String(o.paymentMethod || ''),
        deliveryType: String(o.deliveryType || 'delivery'),
        totalAmount: round2(Number(o.totalAmount || 0)),
        createdAt: o.createdAt,
      })),
      pagination: buildPagination(ordersTotal),
    },
    recentCustomers: {
      items: customersRaw.map((c: any) => ({
        _id: String(c._id),
        name: String(c.name || 'Customer'),
        maskedEmail: maskEmail(c.email),
        status: String(c.status || 'active'),
        createdAt: c.createdAt,
      })),
      pagination: buildPagination(customersTotal),
    },
    recentMerchants: {
      items: merchantsRaw.map((m: any) => ({
        _id: String(m._id),
        name: String(m.name || 'Merchant'),
        maskedEmail: maskEmail(m.email),
        status: String(m.status || 'active'),
        storeCount: merchantStoreCountMap.get(String(m._id)) || 0,
        createdAt: m.createdAt,
      })),
      pagination: buildPagination(merchantsTotal),
    },
    pendingApprovals: {
      items: approvalsRaw.map((b: any) => ({
        _id: String(b._id),
        name: String(b.name || 'Storefront'),
        slug: String(b.slug || ''),
        category: String(b.category || 'General'),
        city: String(b.city || ''),
        state: String(b.state || ''),
        status: String(b.status || 'pending'),
        submittedAt: b.submittedAt || b.createdAt,
        createdAt: b.createdAt,
      })),
      pagination: buildPagination(approvalsTotal),
    },
    recentPayments: {
      items: paymentsRaw.map((p: any) => ({
        _id: String(p._id),
        orderNumber: String(p.orderNumber || ''),
        businessId: String(p.business || ''),
        businessName: String(p.businessName || ''),
        paymentMethod: String(p.paymentMethod || ''),
        paymentStatus: String(p.paymentStatus || 'pending'),
        offlineCollectionStatus: p.offlinePayment?.collectionStatus || null,
        totalAmount: round2(Number(p.totalAmount || 0)),
        refundedAmount: round2(Number(p.refundedAmount || 0)),
        activityAt: p.paymentConfirmedAt || p.updatedAt || p.createdAt,
      })),
      pagination: buildPagination(paymentsTotal),
    },
    recentPlatformActivity: {
      items: auditRaw.map((a: any) => ({
        _id: String(a._id),
        actorRole: String(a.actorRole || ''),
        actorEmailMasked: maskEmail(a.actorEmail),
        action: String(a.action || ''),
        targetType: String(a.targetType || ''),
        targetId: String(a.targetId || ''),
        createdAt: a.createdAt,
      })),
      pagination: buildPagination(auditTotal),
    },
  };
}
