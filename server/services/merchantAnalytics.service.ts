import {
  AnalyticsEvent,
  Business,
  InventoryMovement,
  Offer,
  Order,
  Product,
  Review,
  Service,
} from '../db/db.js';
import { isAdminRole } from '../middleware/rbac.js';
import { serializeOfferWithStatus } from './offer.service.js';
import { resolveProductStockSnapshot } from './inventory.service.js';
import { REVENUE_CALCULATION_DEFINITION } from './merchantDashboard.service.js';

export class MerchantAnalyticsError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'MerchantAnalyticsError';
    this.statusCode = statusCode;
  }
}

export type ExtendedAnalyticsRange =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'previous_month'
  | 'custom';

export const VALID_EXTENDED_RANGES: readonly ExtendedAnalyticsRange[] = [
  'today',
  'yesterday',
  '7d',
  '30d',
  '90d',
  'this_month',
  'previous_month',
  'custom',
];

export const DEFAULT_BUSINESS_TIMEZONE = 'Asia/Kolkata';

const CANONICAL_ORDER_STATUSES = [
  'Pending',
  'Accepted',
  'Preparing',
  'Ready',
  'Out for Delivery',
  'Completed',
  'Cancelled',
  'Rejected',
] as const;

// Strictly paid & non-cancelled/non-rejected (completed-but-unpaid pending orders are excluded)
const PAID_REVENUE_EXPR = {
  $and: [
    { $eq: ['$paymentStatus', 'paid'] },
    { $not: [{ $in: ['$orderStatus', ['Cancelled', 'Rejected']] }] },
  ],
};

const REFUNDED_EXPR = {
  $eq: ['$paymentStatus', 'refunded'],
};

const COLLECTED_BEFORE_REFUND_EXPR = {
  $or: [PAID_REVENUE_EXPR, REFUNDED_EXPR],
};

const UNPAID_COMPLETED_EXPR = {
  $and: [
    { $eq: ['$orderStatus', 'Completed'] },
    { $eq: ['$paymentStatus', 'pending'] },
  ],
};

const CANCELLED_OR_REJECTED_EXPR = {
  $in: ['$orderStatus', ['Cancelled', 'Rejected']],
};

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function resolveBusinessTimezone(business: any): string {
  const candidate = typeof business?.timezone === 'string' ? business.timezone.trim() : '';
  if (candidate) {
    try {
      Intl.DateTimeFormat(undefined, { timeZone: candidate });
      return candidate;
    } catch {
      // Fallback below
    }
  }
  return DEFAULT_BUSINESS_TIMEZONE;
}

interface CalendarDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
}

function getZonedDateParts(date: Date, timeZone: string): CalendarDateParts & {
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const get = (type: string) => {
    const val = parts.find(p => p.type === type)?.value || '0';
    return parseInt(val, 10);
  };
  const rawHour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Converts a local wall-clock midnight (YYYY-MM-DD 00:00:00.000) in `timeZone` into exact UTC Date.
 */
export function zonedMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string
): Date {
  let guess = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const targetUtcAsWall = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    const p = getZonedDateParts(new Date(guess), timeZone);
    const currentWall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = targetUtcAsWall - currentWall;
    if (diff === 0) break;
    guess += diff;
  }
  return new Date(guess);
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
    throw new MerchantAnalyticsError(400, `${label} must be formatted as YYYY-MM-DD.`);
  }
  const [y, m, d] = raw.trim().split('-').map(n => parseInt(n, 10));
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    throw new MerchantAnalyticsError(400, `${label} is not a valid calendar date.`);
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

export interface AnalyticsDateWindow {
  range: ExtendedAnalyticsRange;
  timezone: string;
  startDate: Date;
  endDate: Date; // exclusive upper bound
  prevStartDate: Date;
  prevEndDate: Date;
  startYmd: string;
  endInclusiveYmd: string;
  daysCount: number;
}

export function resolveAnalyticsDateWindow(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone: string;
  now?: Date;
}): AnalyticsDateWindow {
  const rawRange =
    params.range === undefined || params.range === null || params.range === ''
      ? '30d'
      : String(params.range).trim();

  if (!VALID_EXTENDED_RANGES.includes(rawRange as ExtendedAnalyticsRange)) {
    throw new MerchantAnalyticsError(
      400,
      `Invalid range "${rawRange}". Supported values: ${VALID_EXTENDED_RANGES.join(', ')}.`
    );
  }
  const range = rawRange as ExtendedAnalyticsRange;
  const tz = params.timezone;
  const now = params.now || new Date();
  const todayParts = getZonedDateParts(now, tz);
  const todayCal: CalendarDateParts = {
    year: todayParts.year,
    month: todayParts.month,
    day: todayParts.day,
  };

  let startCal: CalendarDateParts;
  let endInclusiveCal: CalendarDateParts;
  let startDate: Date;
  let endDate: Date;
  let prevStartDate: Date;
  let prevEndDate: Date;

  if (range === 'today') {
    startCal = todayCal;
    endInclusiveCal = todayCal;
    startDate = zonedMidnightToUtc(todayCal.year, todayCal.month, todayCal.day, tz);
    const tomorrowCal = addCalendarDays(todayCal, 1);
    endDate = zonedMidnightToUtc(tomorrowCal.year, tomorrowCal.month, tomorrowCal.day, tz);
    const yestCal = addCalendarDays(todayCal, -1);
    prevStartDate = zonedMidnightToUtc(yestCal.year, yestCal.month, yestCal.day, tz);
    prevEndDate = startDate;
  } else if (range === 'yesterday') {
    const yestCal = addCalendarDays(todayCal, -1);
    const twoDaysAgo = addCalendarDays(todayCal, -2);
    startCal = yestCal;
    endInclusiveCal = yestCal;
    startDate = zonedMidnightToUtc(yestCal.year, yestCal.month, yestCal.day, tz);
    endDate = zonedMidnightToUtc(todayCal.year, todayCal.month, todayCal.day, tz);
    prevStartDate = zonedMidnightToUtc(twoDaysAgo.year, twoDaysAgo.month, twoDaysAgo.day, tz);
    prevEndDate = startDate;
  } else if (range === '7d' || range === '30d' || range === '90d') {
    const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
    startCal = addCalendarDays(todayCal, -(days - 1));
    endInclusiveCal = todayCal;
    const tomorrowCal = addCalendarDays(todayCal, 1);
    const prevStartCal = addCalendarDays(startCal, -days);
    startDate = zonedMidnightToUtc(startCal.year, startCal.month, startCal.day, tz);
    endDate = zonedMidnightToUtc(tomorrowCal.year, tomorrowCal.month, tomorrowCal.day, tz);
    prevStartDate = zonedMidnightToUtc(prevStartCal.year, prevStartCal.month, prevStartCal.day, tz);
    prevEndDate = startDate;
  } else if (range === 'this_month') {
    startCal = { year: todayCal.year, month: todayCal.month, day: 1 };
    endInclusiveCal = todayCal;
    const tomorrowCal = addCalendarDays(todayCal, 1);
    const prevMonthYear = todayCal.month === 1 ? todayCal.year - 1 : todayCal.year;
    const prevMonthNum = todayCal.month === 1 ? 12 : todayCal.month - 1;
    startDate = zonedMidnightToUtc(startCal.year, startCal.month, 1, tz);
    endDate = zonedMidnightToUtc(tomorrowCal.year, tomorrowCal.month, tomorrowCal.day, tz);
    prevStartDate = zonedMidnightToUtc(prevMonthYear, prevMonthNum, 1, tz);
    prevEndDate = startDate;
  } else if (range === 'previous_month') {
    const prevMonthYear = todayCal.month === 1 ? todayCal.year - 1 : todayCal.year;
    const prevMonthNum = todayCal.month === 1 ? 12 : todayCal.month - 1;
    const twoMonthsYear = prevMonthNum === 1 ? prevMonthYear - 1 : prevMonthYear;
    const twoMonthsNum = prevMonthNum === 1 ? 12 : prevMonthNum - 1;
    startCal = { year: prevMonthYear, month: prevMonthNum, day: 1 };
    const firstOfCurr = { year: todayCal.year, month: todayCal.month, day: 1 };
    endInclusiveCal = addCalendarDays(firstOfCurr, -1);
    startDate = zonedMidnightToUtc(prevMonthYear, prevMonthNum, 1, tz);
    endDate = zonedMidnightToUtc(firstOfCurr.year, firstOfCurr.month, 1, tz);
    prevStartDate = zonedMidnightToUtc(twoMonthsYear, twoMonthsNum, 1, tz);
    prevEndDate = startDate;
  } else {
    // custom range
    if (!params.startDate || !params.endDate) {
      throw new MerchantAnalyticsError(
        400,
        'Both startDate and endDate (YYYY-MM-DD) are required when range="custom".'
      );
    }
    startCal = parseYmdString(params.startDate, 'startDate');
    endInclusiveCal = parseYmdString(params.endDate, 'endDate');
    startDate = zonedMidnightToUtc(startCal.year, startCal.month, startCal.day, tz);
    const dayAfterEnd = addCalendarDays(endInclusiveCal, 1);
    endDate = zonedMidnightToUtc(dayAfterEnd.year, dayAfterEnd.month, dayAfterEnd.day, tz);
    if (startDate.getTime() >= endDate.getTime()) {
      throw new MerchantAnalyticsError(400, 'startDate must be before or equal to endDate.');
    }
    const spanDays = Math.round(
      (Date.UTC(endInclusiveCal.year, endInclusiveCal.month - 1, endInclusiveCal.day) -
        Date.UTC(startCal.year, startCal.month - 1, startCal.day)) /
        86400000
    ) + 1;
    if (spanDays > 730) {
      throw new MerchantAnalyticsError(400, 'Custom analytics date range cannot exceed 730 days.');
    }
    const prevStartCal = addCalendarDays(startCal, -spanDays);
    prevStartDate = zonedMidnightToUtc(prevStartCal.year, prevStartCal.month, prevStartCal.day, tz);
    prevEndDate = startDate;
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
    timezone: tz,
    startDate,
    endDate,
    prevStartDate,
    prevEndDate,
    startYmd: formatYmd(startCal),
    endInclusiveYmd: formatYmd(endInclusiveCal),
    daysCount,
  };
}

function buildDailyBucketSeeds(window: AnalyticsDateWindow): Array<{ key: string; label: string }> {
  const startCal = parseYmdString(window.startYmd, 'startYmd');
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

function buildWeeklyBucketSeeds(window: AnalyticsDateWindow): Array<{ key: string; label: string }> {
  const startCal = parseYmdString(window.startYmd, 'startYmd');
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

function buildMonthlyBucketSeeds(window: AnalyticsDateWindow): Array<{ key: string; label: string }> {
  const startCal = parseYmdString(window.startYmd, 'startYmd');
  const endCal = parseYmdString(window.endInclusiveYmd, 'endYmd');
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

export async function authorizeAnalyticsBusiness(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
}) {
  const { businessId, actorId, actorRole } = params;
  if (!businessId || typeof businessId !== 'string' || !businessId.trim()) {
    throw new MerchantAnalyticsError(400, 'Valid businessId is required.');
  }

  const business = await Business.findById(businessId.trim());
  if (!business || business.isDeleted) {
    throw new MerchantAnalyticsError(404, 'Business storefront not found.');
  }

  const isAdmin = isAdminRole(actorRole);
  if (!isAdmin && String(business.owner) !== String(actorId)) {
    throw new MerchantAnalyticsError(403, 'Forbidden. You do not own this business.');
  }

  if (!isAdmin && business.status !== 'active') {
    throw new MerchantAnalyticsError(
      403,
      'Storefront must be approved and active to access merchant analytics.'
    );
  }

  return business;
}

function summarizeProductCatalogHealth(products: any[]) {
  let totalProducts = 0;
  let activeProducts = 0;
  let inactiveProducts = 0;
  let inStockProducts = 0;
  let lowStockProducts = 0;
  let outOfStockProducts = 0;
  let untrackedProducts = 0;
  let totalStockUnits = 0;

  const lowStockItems: any[] = [];
  const outOfStockItems: any[] = [];
  const catalogMap = new Map<
    string,
    {
      _id: string;
      name: string;
      category: string;
      sku: string;
      isAvailable: boolean;
      currentStock: number | null;
      stockStatus: string;
      hasVariants: boolean;
      variants: any[];
    }
  >();

  for (const prod of products) {
    totalProducts += 1;
    const snap = resolveProductStockSnapshot(prod);
    if (prod.isAvailable) {
      activeProducts += 1;
    } else {
      inactiveProducts += 1;
    }

    if (!snap.trackInventory) {
      untrackedProducts += 1;
    } else {
      totalStockUnits += Math.max(0, snap.currentStock);
      if (snap.stockStatus === 'out_of_stock') {
        outOfStockProducts += 1;
        outOfStockItems.push({
          _id: String(prod._id),
          name: prod.name,
          category: prod.category,
          sku: prod.sku || '',
          stock: snap.currentStock,
          hasVariants: snap.hasVariants,
        });
      } else if (snap.stockStatus === 'low_stock') {
        lowStockProducts += 1;
        inStockProducts += 1;
        lowStockItems.push({
          _id: String(prod._id),
          name: prod.name,
          category: prod.category,
          sku: prod.sku || '',
          stock: snap.currentStock,
          threshold: snap.threshold,
          hasVariants: snap.hasVariants,
          lowVariants: snap.lowVariants,
        });
      } else if (snap.stockStatus === 'in_stock') {
        inStockProducts += 1;
      }
    }

    catalogMap.set(String(prod._id), {
      _id: String(prod._id),
      name: prod.name,
      category: prod.category || 'General',
      sku: prod.sku || '',
      isAvailable: prod.isAvailable !== false,
      currentStock: snap.trackInventory ? snap.currentStock : null,
      stockStatus: snap.stockStatus,
      hasVariants: snap.hasVariants,
      variants: Array.isArray(prod.variants) ? prod.variants : [],
    });
  }

  return {
    counts: {
      totalProducts,
      activeProducts,
      inactiveProducts,
      inStockProducts,
      lowStockProducts,
      outOfStockProducts,
      untrackedProducts,
      totalStockUnits,
    },
    lowStockItems: lowStockItems.slice(0, 15),
    outOfStockItems: outOfStockItems.slice(0, 15),
    catalogMap,
  };
}

export const ANALYTICS_METRIC_DEFINITIONS = {
  grossSales:
    'Sum of order subtotal plus delivery charges across settled paid and refunded transactions before promotional discounts and refunds.',
  netRevenue:
    'Actual settled payments received (paymentStatus = "paid", excluding cancelled, rejected, pending/unpaid, failed, and refunded orders). Equals Gross Sales minus Discounts and Refunds.',
  pendingUnpaidNote:
    'Orders marked Completed with paymentStatus = "pending" (e.g. unconfirmed COD/Pay at Store) are excluded from Net Revenue and reported separately as Unpaid Pending Collections.',
  refundedNote:
    'Refunded orders (paymentStatus = "refunded") are tracked in Refunded Amount and deducted from Gross Sales so Net Revenue never inflates actual earnings.',
  averageOrderValue:
    'Net Revenue divided by the count of settled paid orders in the selected period (counting each order once regardless of item count).',
};

/**
 * 1. Overview Dashboard Metrics
 */
export async function getAnalyticsOverview(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const [orderAggResult, products, reviewAggResult, offers, storeViews, totalServices] =
    await Promise.all([
      Order.aggregate([
        { $match: { business: bizId } },
        {
          $facet: {
            periodStats: [
              { $match: { createdAt: { $gte: window.startDate, $lt: window.endDate } } },
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  completedOrdersCount: {
                    $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] },
                  },
                  pendingOrdersCount: {
                    $sum: { $cond: [{ $eq: ['$orderStatus', 'Pending'] }, 1, 0] },
                  },
                  inProgressOrdersCount: {
                    $sum: {
                      $cond: [
                        {
                          $in: [
                            '$orderStatus',
                            ['Accepted', 'Preparing', 'Ready', 'Out for Delivery'],
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  cancelledOrdersCount: {
                    $sum: { $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0] },
                  },
                  rejectedOrdersCount: {
                    $sum: { $cond: [{ $eq: ['$orderStatus', 'Rejected'] }, 1, 0] },
                  },
                  paidOrdersCount: { $sum: { $cond: [PAID_REVENUE_EXPR, 1, 0] } },
                  grossSales: {
                    $sum: {
                      $cond: [
                        COLLECTED_BEFORE_REFUND_EXPR,
                        { $add: [{ $ifNull: ['$subtotal', 0] }, { $ifNull: ['$deliveryFee', 0] }] },
                        0,
                      ],
                    },
                  },
                  discountsApplied: {
                    $sum: {
                      $cond: [COLLECTED_BEFORE_REFUND_EXPR, { $ifNull: ['$discount', 0] }, 0],
                    },
                  },
                  refundedAmount: {
                    $sum: {
                      $cond: [REFUNDED_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                    },
                  },
                  refundedOrdersCount: { $sum: { $cond: [REFUNDED_EXPR, 1, 0] } },
                  netRevenue: {
                    $sum: {
                      $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                    },
                  },
                  deliveryFeesCollected: {
                    $sum: {
                      $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$deliveryFee', 0] }, 0],
                    },
                  },
                  unpaidCompletedOrdersCount: {
                    $sum: { $cond: [UNPAID_COMPLETED_EXPR, 1, 0] },
                  },
                  unpaidCompletedAmount: {
                    $sum: {
                      $cond: [UNPAID_COMPLETED_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                    },
                  },
                  failedPaymentsCount: {
                    $sum: { $cond: [{ $eq: ['$paymentStatus', 'failed'] }, 1, 0] },
                  },
                  cancelledAmount: {
                    $sum: {
                      $cond: [CANCELLED_OR_REJECTED_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                    },
                  },
                  activeCustomerIds: {
                    $addToSet: {
                      $cond: [
                        {
                          $and: [
                            { $not: [CANCELLED_OR_REJECTED_EXPR] },
                            { $ne: ['$paymentStatus', 'failed'] },
                          ],
                        },
                        '$customer',
                        '$$REMOVE',
                      ],
                    },
                  },
                },
              },
            ],
            previousPeriodStats: [
              { $match: { createdAt: { $gte: window.prevStartDate, $lt: window.prevEndDate } } },
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  netRevenue: {
                    $sum: {
                      $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                    },
                  },
                },
              },
            ],
            lifetimeStats: [
              {
                $group: {
                  _id: null,
                  totalOrders: { $sum: 1 },
                  netRevenue: {
                    $sum: {
                      $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
                    },
                  },
                  lifetimeCustomerIds: {
                    $addToSet: {
                      $cond: [
                        {
                          $and: [
                            { $not: [CANCELLED_OR_REJECTED_EXPR] },
                            { $ne: ['$paymentStatus', 'failed'] },
                          ],
                        },
                        '$customer',
                        '$$REMOVE',
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      ]),
      Product.find({ business: bizId, isDeleted: { $ne: true } })
        .select(
          '_id name category sku stock lowStockThreshold trackInventory isAvailable hasVariants variants'
        )
        .lean(),
      Review.aggregate([
        { $match: { business: bizId, status: 'published' } },
        {
          $facet: {
            businessReviews: [
              { $match: { reviewType: { $ne: 'product' } } },
              { $group: { _id: null, count: { $sum: 1 }, avg: { $avg: '$rating' } } },
            ],
            productReviews: [
              { $match: { reviewType: 'product' } },
              { $group: { _id: null, count: { $sum: 1 }, avg: { $avg: '$rating' } } },
            ],
          },
        },
      ]),
      Offer.find({ business: bizId }).lean(),
      AnalyticsEvent.countDocuments({
        business: bizId,
        eventType: 'storefront_view',
        createdAt: { $gte: window.startDate, $lt: window.endDate },
      }),
      Service.countDocuments({ business: bizId }),
    ]);

  const orderAgg = orderAggResult[0] || {};
  const p = orderAgg.periodStats?.[0] || {};
  const prev = orderAgg.previousPeriodStats?.[0] || {};
  const life = orderAgg.lifetimeStats?.[0] || {};

  const netRevenue = round2(Number(p.netRevenue || 0));
  const grossSales = round2(Number(p.grossSales || 0));
  const refundedAmount = round2(Number(p.refundedAmount || 0));
  const discountsApplied = round2(Number(p.discountsApplied || 0));
  const paidOrdersCount = Number(p.paidOrdersCount || 0);
  const avgOrderValue = paidOrdersCount > 0 ? round2(netRevenue / paidOrdersCount) : 0;

  const prevRevenue = round2(Number(prev.netRevenue || 0));
  const prevOrders = Number(prev.totalOrders || 0);
  const totalOrders = Number(p.totalOrders || 0);

  const revenueChangePercent =
    prevRevenue > 0 ? Number((((netRevenue - prevRevenue) / prevRevenue) * 100).toFixed(1)) : null;
  const ordersChangePercent =
    prevOrders > 0 ? Number((((totalOrders - prevOrders) / prevOrders) * 100).toFixed(1)) : null;

  const inventoryHealth = summarizeProductCatalogHealth(products);

  const revAgg = reviewAggResult[0] || {};
  const bizRev = revAgg.businessReviews?.[0];
  const prodRev = revAgg.productReviews?.[0];

  const now = new Date();
  const activeOffersCount = offers.filter(
    o => serializeOfferWithStatus(o, now).lifecycleStatus === 'active'
  ).length;

  return {
    businessId: bizId,
    businessName: business.name,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
      daysCount: window.daysCount,
    },
    definitions: ANALYTICS_METRIC_DEFINITIONS,
    overview: {
      totalOrders,
      grossSales,
      netRevenue,
      discountsApplied,
      refundedAmount,
      refundedOrdersCount: Number(p.refundedOrdersCount || 0),
      deliveryFeesCollected: round2(Number(p.deliveryFeesCollected || 0)),
      unpaidCompletedOrdersCount: Number(p.unpaidCompletedOrdersCount || 0),
      unpaidCompletedAmount: round2(Number(p.unpaidCompletedAmount || 0)),
      failedPaymentsCount: Number(p.failedPaymentsCount || 0),
      cancelledAmount: round2(Number(p.cancelledAmount || 0)),
      paidOrdersCount,
      avgOrderValue,
      completedOrdersCount: Number(p.completedOrdersCount || 0),
      pendingOrdersCount: Number(p.pendingOrdersCount || 0),
      inProgressOrdersCount: Number(p.inProgressOrdersCount || 0),
      cancelledOrdersCount: Number(p.cancelledOrdersCount || 0),
      rejectedOrdersCount: Number(p.rejectedOrdersCount || 0),
      totalProducts: inventoryHealth.counts.totalProducts,
      activeProducts: inventoryHealth.counts.activeProducts,
      inactiveProducts: inventoryHealth.counts.inactiveProducts,
      inStockProducts: inventoryHealth.counts.inStockProducts,
      lowStockProducts: inventoryHealth.counts.lowStockProducts,
      outOfStockProducts: inventoryHealth.counts.outOfStockProducts,
      totalCustomers: Array.isArray(p.activeCustomerIds) ? p.activeCustomerIds.length : 0,
      lifetimeCustomers: Array.isArray(life.lifetimeCustomerIds)
        ? life.lifetimeCustomerIds.length
        : 0,
      lifetimeOrders: Number(life.totalOrders || 0),
      lifetimeNetRevenue: round2(Number(life.netRevenue || 0)),
      averageProductRating: prodRev ? Number(Number(prodRev.avg || 0).toFixed(1)) : null,
      productRatingCount: prodRev ? Number(prodRev.count || 0) : 0,
      storeRating: bizRev ? Number(Number(bizRev.avg || 0).toFixed(1)) : Number((business.rating || 0).toFixed(1)),
      storeReviewCount: bizRev ? Number(bizRev.count || 0) : Number(business.reviewCount || 0),
      totalOffersCreated: offers.length,
      activeOffersCount,
      storeViews,
      totalServices,
      previousPeriodNetRevenue: prevRevenue,
      previousPeriodOrders: prevOrders,
      revenueChangePercent,
      ordersChangePercent,
    },
  };
}

/**
 * 2. Sales & Revenue Trends (Daily, Weekly, Monthly + AOV)
 */
export async function getAnalyticsRevenueTrends(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  granularity?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });

  const rawGran =
    params.granularity === undefined || params.granularity === ''
      ? 'auto'
      : String(params.granularity).trim().toLowerCase();
  if (!['auto', 'daily', 'weekly', 'monthly'].includes(rawGran)) {
    throw new MerchantAnalyticsError(
      400,
      'granularity must be one of: auto, daily, weekly, monthly.'
    );
  }
  const activeGranularity: 'daily' | 'weekly' | 'monthly' =
    rawGran === 'auto'
      ? window.daysCount > 120
        ? 'monthly'
        : window.daysCount > 45
          ? 'weekly'
          : 'daily'
      : (rawGran as 'daily' | 'weekly' | 'monthly');

  const bizId = String(business._id);
  const groupProjectStage = (formatStr: string) => [
    {
      $group: {
        _id: {
          $dateToString: {
            format: formatStr,
            date: '$createdAt',
            timezone,
          },
        },
        placedOrders: { $sum: 1 },
        completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
        cancelledOrders: { $sum: { $cond: [CANCELLED_OR_REJECTED_EXPR, 1, 0] } },
        paidOrders: { $sum: { $cond: [PAID_REVENUE_EXPR, 1, 0] } },
        grossSales: {
          $sum: {
            $cond: [
              COLLECTED_BEFORE_REFUND_EXPR,
              { $add: [{ $ifNull: ['$subtotal', 0] }, { $ifNull: ['$deliveryFee', 0] }] },
              0,
            ],
          },
        },
        discounts: {
          $sum: {
            $cond: [COLLECTED_BEFORE_REFUND_EXPR, { $ifNull: ['$discount', 0] }, 0],
          },
        },
        refunds: {
          $sum: {
            $cond: [REFUNDED_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
          },
        },
        netRevenue: {
          $sum: {
            $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0],
          },
        },
        deliveryFees: {
          $sum: {
            $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$deliveryFee', 0] }, 0],
          },
        },
      },
    },
  ];

  const [facetRes] = await Order.aggregate([
    {
      $match: {
        business: bizId,
        createdAt: { $gte: window.startDate, $lt: window.endDate },
      },
    },
    {
      $facet: {
        daily: groupProjectStage('%Y-%m-%d'),
        weekly: groupProjectStage('%G-W%V'),
        monthly: groupProjectStage('%Y-%m'),
      },
    },
  ]);

  const mapSeries = (
    seeds: Array<{ key: string; label: string }>,
    rows: any[]
  ) => {
    const byKey = new Map<string, any>((rows || []).map(r => [String(r._id), r]));
    return seeds.map(seed => {
      const m = byKey.get(seed.key);
      const net = round2(Number(m?.netRevenue || 0));
      const paidCnt = Number(m?.paidOrders || 0);
      return {
        key: seed.key,
        label: seed.label,
        placedOrders: Number(m?.placedOrders || 0),
        completedOrders: Number(m?.completedOrders || 0),
        cancelledOrders: Number(m?.cancelledOrders || 0),
        paidOrders: paidCnt,
        grossSales: round2(Number(m?.grossSales || 0)),
        discounts: round2(Number(m?.discounts || 0)),
        refunds: round2(Number(m?.refunds || 0)),
        netRevenue: net,
        deliveryFees: round2(Number(m?.deliveryFees || 0)),
        avgOrderValue: paidCnt > 0 ? round2(net / paidCnt) : 0,
      };
    });
  };

  const dailySeries = mapSeries(buildDailyBucketSeeds(window), facetRes?.daily || []);
  const weeklySeries = mapSeries(buildWeeklyBucketSeeds(window), facetRes?.weekly || []);
  const monthlySeries = mapSeries(buildMonthlyBucketSeeds(window), facetRes?.monthly || []);

  const activeSeries =
    activeGranularity === 'monthly'
      ? monthlySeries
      : activeGranularity === 'weekly'
        ? weeklySeries
        : dailySeries;

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    granularity: activeGranularity,
    activeSeries,
    dailySeries,
    weeklySeries,
    monthlySeries,
  };
}

/**
 * 3. Product & Variant Performance Analytics (Historical snapshots + real AnalyticsEvent views + catalog stock)
 */
export async function getAnalyticsProducts(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  category?: unknown;
  q?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const page = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));
  const categoryFilter =
    typeof params.category === 'string' && params.category.trim() && params.category !== 'all'
      ? params.category.trim().toLowerCase()
      : '';
  const searchFilter = typeof params.q === 'string' ? params.q.trim().toLowerCase() : '';
  const sortBy =
    typeof params.sortBy === 'string' &&
    ['unitsSold', 'netRevenue', 'grossRevenue', 'name', 'stock'].includes(params.sortBy)
      ? params.sortBy
      : 'unitsSold';
  const sortOrder = params.sortOrder === 'asc' ? 'asc' : 'desc';

  const [variantSalesAgg, products, productViewsAgg] = await Promise.all([
    Order.aggregate([
      {
        $match: {
          business: bizId,
          createdAt: { $gte: window.startDate, $lt: window.endDate },
          $expr: PAID_REVENUE_EXPR,
        },
      },
      { $unwind: '$items' },
      {
        $addFields: {
          lineGross: {
            $multiply: [{ $ifNull: ['$items.price', 0] }, { $ifNull: ['$items.quantity', 1] }],
          },
        },
      },
      {
        $addFields: {
          lineNet: {
            $cond: [
              { $gt: [{ $ifNull: ['$subtotal', 0] }, 0] },
              {
                $multiply: [
                  '$lineGross',
                  {
                    $divide: [
                      { $max: [0, { $subtract: ['$subtotal', { $ifNull: ['$discount', 0] }] }] },
                      '$subtotal',
                    ],
                  },
                ],
              },
              '$lineGross',
            ],
          },
        },
      },
      {
        $group: {
          _id: {
            productId: { $ifNull: ['$items.product', '$items.name'] },
            variantId: { $ifNull: ['$items.variantId', ''] },
          },
          historicalName: { $last: '$items.name' },
          historicalVariantName: { $last: '$items.variantName' },
          historicalVariantSku: {
            $last: { $ifNull: ['$items.variantSku', { $ifNull: ['$items.sku', ''] }] },
          },
          unitsSold: { $sum: { $ifNull: ['$items.quantity', 1] } },
          grossRevenue: { $sum: '$lineGross' },
          netRevenue: { $sum: '$lineNet' },
          orderIds: { $addToSet: '$_id' },
        },
      },
    ]),
    Product.find({ business: bizId, isDeleted: { $ne: true } })
      .select(
        '_id name category sku stock lowStockThreshold trackInventory isAvailable hasVariants variants'
      )
      .lean(),
    AnalyticsEvent.aggregate([
      {
        $match: {
          business: bizId,
          eventType: 'product_view',
          createdAt: { $gte: window.startDate, $lt: window.endDate },
          'metadata.productId': { $exists: true, $ne: null },
        },
      },
      {
        $group: {
          _id: '$metadata.productId',
          views: { $sum: 1 },
        },
      },
    ]),
  ]);

  const catalogHealth = summarizeProductCatalogHealth(products);
  const viewsMap = new Map<string, number>(
    (productViewsAgg || []).map((v: any) => [String(v._id), Number(v.views || 0)])
  );

  interface ProductPerfRow {
    productId: string;
    name: string;
    category: string;
    sku: string;
    unitsSold: number;
    ordersCount: number;
    grossRevenue: number;
    netRevenue: number;
    currentStock: number | null;
    stockStatus: string;
    hasVariants: boolean;
    trackedViews: number;
    conversionRate: number | null;
    variants: Array<{
      variantId: string;
      variantName: string;
      sku: string;
      unitsSold: number;
      grossRevenue: number;
      netRevenue: number;
      currentStock: number | null;
    }>;
    _orderIdSet: Set<string>;
  }

  const productPerfMap = new Map<string, ProductPerfRow>();

  // Seed active/existing catalog products so 0-sale products appear in search & lowest-selling insights
  for (const [prodId, info] of catalogHealth.catalogMap.entries()) {
    const trackedViews = viewsMap.get(prodId) || 0;
    productPerfMap.set(prodId, {
      productId: prodId,
      name: info.name,
      category: info.category,
      sku: info.sku,
      unitsSold: 0,
      ordersCount: 0,
      grossRevenue: 0,
      netRevenue: 0,
      currentStock: info.currentStock,
      stockStatus: info.stockStatus,
      hasVariants: info.hasVariants,
      trackedViews,
      conversionRate: null,
      variants: [],
      _orderIdSet: new Set(),
    });
  }

  // Merge historical sales (preserving historical snapshot name/price for deleted/renamed products too!)
  for (const row of variantSalesAgg || []) {
    const prodId = String(row._id.productId || '');
    const variantId = String(row._id.variantId || '');
    const catalogEntry = catalogHealth.catalogMap.get(prodId);

    if (!productPerfMap.has(prodId)) {
      productPerfMap.set(prodId, {
        productId: prodId,
        name: String(row.historicalName || 'Archived Product'),
        category: catalogEntry?.category || 'Archived',
        sku: String(row.historicalVariantSku || ''),
        unitsSold: 0,
        ordersCount: 0,
        grossRevenue: 0,
        netRevenue: 0,
        currentStock: catalogEntry ? catalogEntry.currentStock : null,
        stockStatus: catalogEntry ? catalogEntry.stockStatus : 'archived',
        hasVariants: Boolean(variantId),
        trackedViews: viewsMap.get(prodId) || 0,
        conversionRate: null,
        variants: [],
        _orderIdSet: new Set(),
      });
    }

    const entry = productPerfMap.get(prodId)!;
    // Prefer historical snapshot title when product still matches, or show historical snapshot explicitly
    if (!catalogEntry && row.historicalName) {
      entry.name = String(row.historicalName);
    }

    const uSold = Number(row.unitsSold || 0);
    const gRev = round2(Number(row.grossRevenue || 0));
    const nRev = round2(Number(row.netRevenue || 0));
    entry.unitsSold += uSold;
    entry.grossRevenue = round2(entry.grossRevenue + gRev);
    entry.netRevenue = round2(entry.netRevenue + nRev);
    for (const oid of row.orderIds || []) {
      entry._orderIdSet.add(String(oid));
    }

    if (variantId) {
      const matchedCatVar = catalogEntry?.variants?.find(
        (v: any) => String(v._id) === variantId
      );
      entry.hasVariants = true;
      entry.variants.push({
        variantId,
        variantName: String(row.historicalVariantName || matchedCatVar?.name || 'Variant'),
        sku: String(row.historicalVariantSku || matchedCatVar?.sku || ''),
        unitsSold: uSold,
        grossRevenue: gRev,
        netRevenue: nRev,
        currentStock:
          matchedCatVar && typeof matchedCatVar.stock === 'number' ? matchedCatVar.stock : null,
      });
    }
  }

  let allRows = Array.from(productPerfMap.values()).map(item => {
    const ordersCount = item._orderIdSet.size;
    const conversionRate =
      item.trackedViews > 0
        ? Number(((ordersCount / item.trackedViews) * 100).toFixed(1))
        : null;
    item.variants.sort((a, b) => b.unitsSold - a.unitsSold || b.netRevenue - a.netRevenue);
    return {
      productId: item.productId,
      name: item.name,
      category: item.category,
      sku: item.sku,
      unitsSold: item.unitsSold,
      ordersCount,
      grossRevenue: item.grossRevenue,
      netRevenue: item.netRevenue,
      currentStock: item.currentStock,
      stockStatus: item.stockStatus,
      hasVariants: item.hasVariants,
      trackedViews: item.trackedViews,
      conversionRate,
      variants: item.variants,
    };
  });

  const categories = Array.from(
    new Set(allRows.map(r => r.category).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const bestSelling = [...allRows]
    .filter(r => r.unitsSold > 0)
    .sort((a, b) => b.unitsSold - a.unitsSold || b.netRevenue - a.netRevenue)
    .slice(0, 5);

  const lowestSelling = [...allRows]
    .filter(r => r.stockStatus !== 'archived')
    .sort((a, b) => a.unitsSold - b.unitsSold || a.netRevenue - b.netRevenue)
    .slice(0, 5);

  // Filter & sort table
  if (categoryFilter) {
    allRows = allRows.filter(r => r.category.toLowerCase() === categoryFilter);
  }
  if (searchFilter) {
    allRows = allRows.filter(
      r =>
        r.name.toLowerCase().includes(searchFilter) ||
        r.sku.toLowerCase().includes(searchFilter) ||
        r.category.toLowerCase().includes(searchFilter) ||
        r.variants.some(
          v =>
            v.variantName.toLowerCase().includes(searchFilter) ||
            v.sku.toLowerCase().includes(searchFilter)
        )
    );
  }

  allRows.sort((a, b) => {
    let cmp = 0;
    if (sortBy === 'name') {
      cmp = a.name.localeCompare(b.name);
    } else if (sortBy === 'stock') {
      cmp = (a.currentStock ?? -1) - (b.currentStock ?? -1);
    } else if (sortBy === 'grossRevenue') {
      cmp = a.grossRevenue - b.grossRevenue;
    } else if (sortBy === 'netRevenue') {
      cmp = a.netRevenue - b.netRevenue;
    } else {
      cmp = a.unitsSold - b.unitsSold || a.netRevenue - b.netRevenue;
    }
    return sortOrder === 'asc' ? cmp : -cmp;
  });

  const total = allRows.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * limit;
  const items = allRows.slice(startIdx, startIdx + limit);

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    categories,
    hasAnyTrackedProductViews: Array.from(viewsMap.values()).some(v => v > 0),
    bestSelling,
    lowestSelling,
    items,
    pagination: {
      total,
      page: safePage,
      limit,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1,
    },
  };
}

/**
 * 4. Order Analytics (Status, Fulfilment, Payment Mix, Volume without double counting)
 */
export async function getAnalyticsOrders(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const [agg] = await Order.aggregate([
    {
      $match: {
        business: bizId,
        createdAt: { $gte: window.startDate, $lt: window.endDate },
      },
    },
    {
      $facet: {
        byStatus: [{ $group: { _id: '$orderStatus', count: { $sum: 1 } } }],
        byFulfillment: [
          {
            $group: {
              _id: { $ifNull: ['$deliveryType', 'pickup'] },
              totalOrders: { $sum: 1 },
              completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
              cancelledOrders: { $sum: { $cond: [CANCELLED_OR_REJECTED_EXPR, 1, 0] } },
              paidOrders: { $sum: { $cond: [PAID_REVENUE_EXPR, 1, 0] } },
              netRevenue: {
                $sum: { $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0] },
              },
              deliveryFeesCollected: {
                $sum: { $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$deliveryFee', 0] }, 0] },
              },
            },
          },
        ],
        byPaymentStatus: [{ $group: { _id: '$paymentStatus', count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$totalAmount', 0] } } } }],
        byPaymentMethod: [{ $group: { _id: '$paymentMethod', count: { $sum: 1 }, paidAmount: { $sum: { $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0] } } } }],
        totals: [
          {
            $group: {
              _id: null,
              totalOrders: { $sum: 1 },
              completedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Completed'] }, 1, 0] } },
              cancelledOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Cancelled'] }, 1, 0] } },
              rejectedOrders: { $sum: { $cond: [{ $eq: ['$orderStatus', 'Rejected'] }, 1, 0] } },
              paidOrders: { $sum: { $cond: [PAID_REVENUE_EXPR, 1, 0] } },
              netRevenue: { $sum: { $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0] } },
            },
          },
        ],
      },
    },
  ]);

  const statusMap = new Map<string, number>(
    (agg?.byStatus || []).map((s: any) => [String(s._id), Number(s.count || 0)])
  );
  const statusDistribution = CANONICAL_ORDER_STATUSES.map(status => ({
    name: status,
    count: statusMap.get(status) || 0,
  }));

  const totals = agg?.totals?.[0] || {};
  const totalOrders = Number(totals.totalOrders || 0);
  const completedOrders = Number(totals.completedOrders || 0);
  const cancelledOrders = Number(totals.cancelledOrders || 0);
  const rejectedOrders = Number(totals.rejectedOrders || 0);
  const paidOrders = Number(totals.paidOrders || 0);
  const netRevenue = round2(Number(totals.netRevenue || 0));

  const fulMap = new Map<string, any>(
    (agg?.byFulfillment || []).map((f: any) => [String(f._id), f])
  );
  const fulfillmentDistribution = (['pickup', 'delivery'] as const).map(type => {
    const f = fulMap.get(type);
    const count = Number(f?.totalOrders || 0);
    return {
      type,
      label: type === 'pickup' ? 'In-Store Pickup' : 'Merchant Delivery',
      count,
      sharePercent: totalOrders > 0 ? Number(((count / totalOrders) * 100).toFixed(1)) : 0,
      completedOrders: Number(f?.completedOrders || 0),
      cancelledOrders: Number(f?.cancelledOrders || 0),
      paidOrders: Number(f?.paidOrders || 0),
      netRevenue: round2(Number(f?.netRevenue || 0)),
      deliveryFeesCollected: round2(Number(f?.deliveryFeesCollected || 0)),
    };
  });

  const paymentStatusDistribution = (agg?.byPaymentStatus || []).map((p: any) => ({
    status: String(p._id || 'pending'),
    count: Number(p.count || 0),
    amount: round2(Number(p.amount || 0)),
  }));

  const paymentMethodDistribution = (agg?.byPaymentMethod || []).map((m: any) => ({
    method: String(m._id || 'cod'),
    count: Number(m.count || 0),
    paidAmount: round2(Number(m.paidAmount || 0)),
  }));

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    summary: {
      totalOrders,
      completedOrders,
      cancelledOrders,
      rejectedOrders,
      activeOrders: Math.max(0, totalOrders - completedOrders - cancelledOrders - rejectedOrders),
      paidOrders,
      netRevenue,
      avgOrderValue: paidOrders > 0 ? round2(netRevenue / paidOrders) : 0,
      completionRatePercent:
        totalOrders > 0 ? Number(((completedOrders / totalOrders) * 100).toFixed(1)) : 0,
      cancellationRatePercent:
        totalOrders > 0
          ? Number((((cancelledOrders + rejectedOrders) / totalOrders) * 100).toFixed(1))
          : 0,
    },
    statusDistribution,
    fulfillmentDistribution,
    paymentStatusDistribution,
    paymentMethodDistribution,
  };
}

/**
 * 5. Customer Analytics (Privacy-conscious metrics: New vs Returning, Repeat Rate, Frequency, Top Buyers)
 */
export async function getAnalyticsCustomers(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const page = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(String(params.limit || '10'), 10) || 10));

  const validBuyerFilter = {
    business: bizId,
    orderStatus: { $nin: ['Cancelled', 'Rejected'] },
    paymentStatus: { $ne: 'failed' },
  };

  const [customerAgg, dailyActivityAgg] = await Promise.all([
    Order.aggregate([
      { $match: validBuyerFilter },
      { $sort: { createdAt: 1 } },
      {
        $group: {
          _id: '$customer',
          customerName: { $last: '$customerName' },
          firstOrderAt: { $min: '$createdAt' },
          lastOrderAt: { $max: '$createdAt' },
          lifetimeOrders: { $sum: 1 },
          lifetimePaidSpend: {
            $sum: { $cond: [PAID_REVENUE_EXPR, { $ifNull: ['$totalAmount', 0] }, 0] },
          },
          ordersInPeriod: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', window.startDate] }, { $lt: ['$createdAt', window.endDate] }] },
                1,
                0,
              ],
            },
          },
          paidOrdersInPeriod: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ['$createdAt', window.startDate] },
                    { $lt: ['$createdAt', window.endDate] },
                    PAID_REVENUE_EXPR,
                  ],
                },
                1,
                0,
              ],
            },
          },
          spendInPeriod: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $gte: ['$createdAt', window.startDate] },
                    { $lt: ['$createdAt', window.endDate] },
                    PAID_REVENUE_EXPR,
                  ],
                },
                { $ifNull: ['$totalAmount', 0] },
                0,
              ],
            },
          },
        },
      },
    ]),
    Order.aggregate([
      { $match: validBuyerFilter },
      {
        $group: {
          _id: '$customer',
          firstOrderDay: {
            $first: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$createdAt',
                timezone,
              },
            },
          },
          periodDays: {
            $addToSet: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', window.startDate] }, { $lt: ['$createdAt', window.endDate] }] },
                { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone } },
                '$$REMOVE',
              ],
            },
          },
        },
      },
      { $unwind: '$periodDays' },
      {
        $group: {
          _id: '$periodDays',
          newCustomers: {
            $sum: { $cond: [{ $eq: ['$periodDays', '$firstOrderDay'] }, 1, 0] },
          },
          returningCustomers: {
            $sum: { $cond: [{ $ne: ['$periodDays', '$firstOrderDay'] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  let lifetimeUniqueCustomers = 0;
  let lifetimeRepeatCustomers = 0;
  let totalLifetimeOrders = 0;
  let totalUniqueCustomersInPeriod = 0;
  let newCustomers = 0;
  let returningCustomers = 0;
  let periodOrdersAcrossCustomers = 0;

  const periodCustomerList: Array<{
    customerRef: string;
    customerName: string;
    customerType: 'New' | 'Returning';
    ordersCount: number;
    paidOrdersCount: number;
    totalSpend: number;
    lifetimeOrders: number;
    lifetimeSpend: number;
    lastOrderAt: Date;
  }> = [];

  for (const c of customerAgg || []) {
    lifetimeUniqueCustomers += 1;
    const lifeOrders = Number(c.lifetimeOrders || 0);
    totalLifetimeOrders += lifeOrders;
    if (lifeOrders >= 2) {
      lifetimeRepeatCustomers += 1;
    }

    const inPeriodCount = Number(c.ordersInPeriod || 0);
    if (inPeriodCount > 0) {
      totalUniqueCustomersInPeriod += 1;
      periodOrdersAcrossCustomers += inPeriodCount;

      const firstAt = new Date(c.firstOrderAt);
      const isNew =
        firstAt.getTime() >= window.startDate.getTime() &&
        firstAt.getTime() < window.endDate.getTime();
      if (isNew) newCustomers += 1;
      else returningCustomers += 1;

      const rawId = String(c._id || '');
      const maskedRef = rawId.length > 4 ? `CUST-${rawId.slice(-4).toUpperCase()}` : 'CUSTOMER';
      periodCustomerList.push({
        customerRef: maskedRef,
        customerName: String(c.customerName || 'Customer'),
        customerType: isNew ? 'New' : 'Returning',
        ordersCount: inPeriodCount,
        paidOrdersCount: Number(c.paidOrdersInPeriod || 0),
        totalSpend: round2(Number(c.spendInPeriod || 0)),
        lifetimeOrders: lifeOrders,
        lifetimeSpend: round2(Number(c.lifetimePaidSpend || 0)),
        lastOrderAt: c.lastOrderAt,
      });
    }
  }

  periodCustomerList.sort(
    (a, b) => b.totalSpend - a.totalSpend || b.ordersCount - a.ordersCount || a.customerName.localeCompare(b.customerName)
  );

  const total = periodCustomerList.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const topCustomers = periodCustomerList.slice((safePage - 1) * limit, safePage * limit);

  const activityByDay = new Map<string, any>(
    (dailyActivityAgg || []).map((r: any) => [String(r._id), r])
  );
  const activityChart = buildDailyBucketSeeds(window).map(seed => {
    const match = activityByDay.get(seed.key);
    return {
      key: seed.key,
      date: seed.label,
      newCustomers: Number(match?.newCustomers || 0),
      returningCustomers: Number(match?.returningCustomers || 0),
    };
  });

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    summary: {
      totalUniqueCustomers: totalUniqueCustomersInPeriod,
      newCustomers,
      returningCustomers,
      lifetimeUniqueCustomers,
      lifetimeRepeatCustomers,
      repeatPurchaseRatePercent:
        lifetimeUniqueCustomers > 0
          ? Number(((lifetimeRepeatCustomers / lifetimeUniqueCustomers) * 100).toFixed(1))
          : 0,
      avgOrderFrequency:
        totalUniqueCustomersInPeriod > 0
          ? Number((periodOrdersAcrossCustomers / totalUniqueCustomersInPeriod).toFixed(2))
          : 0,
      lifetimeAvgOrderFrequency:
        lifetimeUniqueCustomers > 0
          ? Number((totalLifetimeOrders / lifetimeUniqueCustomers).toFixed(2))
          : 0,
    },
    activityChart,
    topCustomers,
    pagination: {
      total,
      page: safePage,
      limit,
      totalPages,
      hasNextPage: safePage < totalPages,
      hasPrevPage: safePage > 1,
    },
  };
}

/**
 * 6. Inventory & Stock Velocity Analytics (Strictly uses existing Inventory Management Single Source of Truth)
 */
export async function getAnalyticsInventory(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const [products, movementAgg, salesVelocityAgg] = await Promise.all([
    Product.find({ business: bizId, isDeleted: { $ne: true } })
      .select(
        '_id name category sku stock lowStockThreshold trackInventory isAvailable hasVariants variants'
      )
      .lean(),
    InventoryMovement.aggregate([
      {
        $match: {
          business: bizId,
          createdAt: { $gte: window.startDate, $lt: window.endDate },
        },
      },
      {
        $group: {
          _id: '$movementType',
          count: { $sum: 1 },
          totalQuantityDelta: { $sum: '$quantityDelta' },
        },
      },
    ]),
    Order.aggregate([
      {
        $match: {
          business: bizId,
          createdAt: { $gte: window.startDate, $lt: window.endDate },
          $expr: PAID_REVENUE_EXPR,
        },
      },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.product',
          unitsSold: { $sum: { $ifNull: ['$items.quantity', 1] } },
          netSales: {
            $sum: {
              $multiply: [{ $ifNull: ['$items.price', 0] }, { $ifNull: ['$items.quantity', 1] }],
            },
          },
        },
      },
    ]),
  ]);

  const health = summarizeProductCatalogHealth(products);
  const velocityMap = new Map<string, { unitsSold: number; netSales: number }>(
    (salesVelocityAgg || []).map((v: any) => [
      String(v._id),
      { unitsSold: Number(v.unitsSold || 0), netSales: round2(Number(v.netSales || 0)) },
    ])
  );

  const movementSummary = (movementAgg || []).map((m: any) => ({
    movementType: String(m._id),
    count: Number(m.count || 0),
    totalQuantityDelta: Number(m.totalQuantityDelta || 0),
  }));

  const velocityProducts = Array.from(health.catalogMap.values())
    .filter(p => p.isAvailable)
    .map(p => {
      const vel = velocityMap.get(p._id) || { unitsSold: 0, netSales: 0 };
      return {
        productId: p._id,
        name: p.name,
        category: p.category,
        sku: p.sku,
        currentStock: p.currentStock,
        stockStatus: p.stockStatus,
        unitsSold: vel.unitsSold,
        salesValue: vel.netSales,
      };
    });

  const fastMovingProducts = [...velocityProducts]
    .filter(p => p.unitsSold > 0)
    .sort((a, b) => b.unitsSold - a.unitsSold || b.salesValue - a.salesValue)
    .slice(0, 8);

  const slowMovingProducts = [...velocityProducts]
    .filter(p => p.currentStock === null || p.currentStock > 0)
    .sort((a, b) => a.unitsSold - b.unitsSold || (b.currentStock ?? 0) - (a.currentStock ?? 0))
    .slice(0, 8);

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    sourceOfTruthNote:
      'Variant products derive stock exclusively from active variants; standalone products use product stock.',
    summary: health.counts,
    lowStockItems: health.lowStockItems,
    outOfStockItems: health.outOfStockItems,
    movementSummary,
    fastMovingProducts,
    slowMovingProducts,
  };
}

/**
 * 7. Offer & Discount Analytics (Strictly counts successful paid non-cancelled checkouts)
 */
export async function getAnalyticsOffers(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const [offers, orderAgg] = await Promise.all([
    Offer.find({ business: bizId }).sort({ createdAt: -1 }).lean(),
    Order.aggregate([
      {
        $match: {
          business: bizId,
          createdAt: { $gte: window.startDate, $lt: window.endDate },
          $expr: PAID_REVENUE_EXPR,
        },
      },
      {
        $facet: {
          storeTotals: [
            {
              $group: {
                _id: null,
                totalNetRevenue: { $sum: { $ifNull: ['$totalAmount', 0] } },
                totalPaidOrders: { $sum: 1 },
              },
            },
          ],
          promoOrders: [
            {
              $match: {
                $or: [
                  { discount: { $gt: 0 } },
                  { appliedOfferId: { $nin: [null, ''] } },
                  { couponCode: { $nin: [null, ''] } },
                ],
              },
            },
            {
              $group: {
                _id: {
                  offerId: { $ifNull: ['$appliedOfferId', ''] },
                  couponCode: { $ifNull: ['$couponCode', ''] },
                },
                offerTitle: {
                  $last: { $ifNull: ['$appliedOfferTitle', { $ifNull: ['$couponCode', 'Offer'] }] },
                },
                redemptions: { $sum: 1 },
                discountAmount: { $sum: { $ifNull: ['$discount', 0] } },
                promotionalSales: { $sum: { $ifNull: ['$totalAmount', 0] } },
              },
            },
          ],
          promoTrends: [
            {
              $match: {
                $or: [
                  { discount: { $gt: 0 } },
                  { appliedOfferId: { $nin: [null, ''] } },
                  { couponCode: { $nin: [null, ''] } },
                ],
              },
            },
            {
              $group: {
                _id: {
                  $dateToString: {
                    format: '%Y-%m-%d',
                    date: '$createdAt',
                    timezone,
                  },
                },
                redemptions: { $sum: 1 },
                discountAmount: { $sum: { $ifNull: ['$discount', 0] } },
                promotionalSales: { $sum: { $ifNull: ['$totalAmount', 0] } },
              },
            },
          ],
        },
      },
    ]),
  ]);

  const now = new Date();
  const offerMetaMap = new Map<string, any>();
  let activeOffersCount = 0;
  let scheduledOffersCount = 0;
  let expiredOffersCount = 0;
  let pausedOffersCount = 0;

  for (const off of offers) {
    const serialized = serializeOfferWithStatus(off, now);
    offerMetaMap.set(String(off._id), serialized);
    if (serialized.lifecycleStatus === 'active') activeOffersCount += 1;
    else if (serialized.lifecycleStatus === 'scheduled') scheduledOffersCount += 1;
    else if (serialized.lifecycleStatus === 'expired') expiredOffersCount += 1;
    else pausedOffersCount += 1;
  }

  const facet = orderAgg[0] || {};
  const storeTotals = facet.storeTotals?.[0] || {};
  const totalStoreNetRevenue = round2(Number(storeTotals.totalNetRevenue || 0));

  let totalRedemptionsInPeriod = 0;
  let totalDiscountApplied = 0;
  let promotionalSales = 0;

  const performanceByOfferId = new Map<string, any>();
  const standalonePromoEntries: any[] = [];

  for (const row of facet.promoOrders || []) {
    const offId = String(row._id.offerId || '');
    const coupon = String(row._id.couponCode || '');
    const redemptions = Number(row.redemptions || 0);
    const discountAmt = round2(Number(row.discountAmount || 0));
    const promoSales = round2(Number(row.promotionalSales || 0));

    totalRedemptionsInPeriod += redemptions;
    totalDiscountApplied = round2(totalDiscountApplied + discountAmt);
    promotionalSales = round2(promotionalSales + promoSales);

    if (offId && offerMetaMap.has(offId)) {
      const prev = performanceByOfferId.get(offId);
      if (!prev) {
        const meta = offerMetaMap.get(offId);
        performanceByOfferId.set(offId, {
          offerId: offId,
          title: meta.title,
          couponCode: meta.couponCode || coupon,
          lifecycleStatus: meta.lifecycleStatus,
          discountType: meta.discountType,
          discountValue: meta.discountValue,
          redemptions,
          discountAmount: discountAmt,
          promotionalSales: promoSales,
        });
      } else {
        prev.redemptions += redemptions;
        prev.discountAmount = round2(prev.discountAmount + discountAmt);
        prev.promotionalSales = round2(prev.promotionalSales + promoSales);
      }
    } else {
      standalonePromoEntries.push({
        offerId: offId || coupon || 'promo',
        title: String(row.offerTitle || coupon || 'Promotional Offer'),
        couponCode: coupon,
        lifecycleStatus: 'archived',
        discountType: 'fixed',
        discountValue: 0,
        redemptions,
        discountAmount: discountAmt,
        promotionalSales: promoSales,
      });
    }
  }

  for (const [id, meta] of offerMetaMap.entries()) {
    if (!performanceByOfferId.has(id)) {
      performanceByOfferId.set(id, {
        offerId: id,
        title: meta.title,
        couponCode: meta.couponCode || '',
        lifecycleStatus: meta.lifecycleStatus,
        discountType: meta.discountType,
        discountValue: meta.discountValue,
        redemptions: 0,
        discountAmount: 0,
        promotionalSales: 0,
      });
    }
  }

  const offerBreakdown = [
    ...Array.from(performanceByOfferId.values()),
    ...standalonePromoEntries,
  ].sort((a, b) => b.redemptions - a.redemptions || b.promotionalSales - a.promotionalSales);

  const trendsMap = new Map<string, any>(
    (facet.promoTrends || []).map((t: any) => [String(t._id), t])
  );
  const usageTrends = buildDailyBucketSeeds(window).map(seed => {
    const m = trendsMap.get(seed.key);
    return {
      key: seed.key,
      date: seed.label,
      redemptions: Number(m?.redemptions || 0),
      discountAmount: round2(Number(m?.discountAmount || 0)),
      promotionalSales: round2(Number(m?.promotionalSales || 0)),
    };
  });

  const nonPromotionalSales = round2(Math.max(0, totalStoreNetRevenue - promotionalSales));
  const promotionalSharePercent =
    totalStoreNetRevenue > 0
      ? Number(((promotionalSales / totalStoreNetRevenue) * 100).toFixed(1))
      : 0;

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    summary: {
      totalOffersCreated: offers.length,
      activeOffersCount,
      scheduledOffersCount,
      pausedOffersCount,
      expiredOffersCount,
      successfulRedemptions: totalRedemptionsInPeriod,
      totalDiscountApplied,
      promotionalSales,
      nonPromotionalSales,
      totalStoreNetRevenue,
      promotionalSharePercent,
    },
    usageTrends,
    offerBreakdown,
  };
}

/**
 * CSV Formula-Injection Safe Escaper (RFC-4180)
 */
export function sanitizeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  // Neutralize Excel / Google Sheets formula prefixes even if preceded by whitespace
  if (/^[\s]*[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildCsvDocument(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(sanitizeCsvCell).join(',');
  const dataLines = rows.map(r => r.map(sanitizeCsvCell).join(','));
  return [headerLine, ...dataLines].join('\r\n');
}

/**
 * 8. Authorized CSV Export (sales | orders | products) with Date Filters & Zero Sensitive PII
 */
export async function generateAnalyticsCsvReport(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  type?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  category?: unknown;
  q?: unknown;
}) {
  const reportType = String(params.type || 'sales').trim().toLowerCase();
  if (!['sales', 'orders', 'products'].includes(reportType)) {
    throw new MerchantAnalyticsError(400, 'Export type must be one of: sales, orders, products.');
  }

  if (reportType === 'sales') {
    const trends = await getAnalyticsRevenueTrends({
      ...params,
      granularity: 'daily',
    });
    const csv = buildCsvDocument(
      [
        'Date',
        'Placed Orders',
        'Completed Orders',
        'Cancelled/Rejected',
        'Paid Orders',
        'Gross Sales (INR)',
        'Discounts (INR)',
        'Refunds (INR)',
        'Delivery Fees (INR)',
        'Net Revenue (INR)',
        'Avg Order Value (INR)',
      ],
      trends.dailySeries.map(d => [
        d.key,
        d.placedOrders,
        d.completedOrders,
        d.cancelledOrders,
        d.paidOrders,
        d.grossSales.toFixed(2),
        d.discounts.toFixed(2),
        d.refunds.toFixed(2),
        d.deliveryFees.toFixed(2),
        d.netRevenue.toFixed(2),
        d.avgOrderValue.toFixed(2),
      ])
    );
    return {
      filename: `localhub-sales-${trends.dateRange.startDate}-to-${trends.dateRange.endDate}.csv`,
      csv,
    };
  }

  if (reportType === 'products') {
    const prods = await getAnalyticsProducts({
      ...params,
      page: 1,
      limit: 500,
    });
    const csv = buildCsvDocument(
      [
        'Product Name',
        'Category',
        'SKU',
        'Units Sold',
        'Orders Count',
        'Gross Sales (INR)',
        'Net Revenue (INR)',
        'Current Stock',
        'Stock Status',
        'Tracked Views',
        'Conversion Rate (%)',
      ],
      prods.items.map(item => [
        item.name,
        item.category,
        item.sku,
        item.unitsSold,
        item.ordersCount,
        item.grossRevenue.toFixed(2),
        item.netRevenue.toFixed(2),
        item.currentStock === null ? 'Untracked' : item.currentStock,
        item.stockStatus,
        item.trackedViews,
        item.conversionRate === null ? 'N/A' : `${item.conversionRate}%`,
      ])
    );
    return {
      filename: `localhub-products-${prods.dateRange.startDate}-to-${prods.dateRange.endDate}.csv`,
      csv,
    };
  }

  // Orders export (excludes full street address / phone / email PII)
  const business = await authorizeAnalyticsBusiness(params);
  const timezone = resolveBusinessTimezone(business);
  const window = resolveAnalyticsDateWindow({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const orderRows = await Order.find({
    business: bizId,
    createdAt: { $gte: window.startDate, $lt: window.endDate },
  })
    .sort({ createdAt: -1 })
    .limit(5000)
    .select(
      'orderNumber customerName createdAt orderStatus paymentStatus paymentMethod deliveryType deliveryZoneName deliveryAddress.city deliveryAddress.postalCode items subtotal discount deliveryFee totalAmount couponCode'
    )
    .lean();

  const formatLocalTimestamp = (d: Date) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(new Date(d))
      .replace(',', '');

  const csv = buildCsvDocument(
    [
      'Order Number',
      `Timestamp (${timezone})`,
      'Customer',
      'Order Status',
      'Payment Status',
      'Payment Method',
      'Fulfillment',
      'City / PIN',
      'Items Qty',
      'Subtotal (INR)',
      'Discount (INR)',
      'Delivery Fee (INR)',
      'Total Amount (INR)',
      'Coupon',
      'Zone',
    ],
    orderRows.map((o: any) => {
      const qtySum = Array.isArray(o.items)
        ? o.items.reduce((acc: number, it: any) => acc + Number(it?.quantity || 1), 0)
        : 0;
      const cityPin = [o.deliveryAddress?.city, o.deliveryAddress?.postalCode]
        .filter(Boolean)
        .join(' ');
      return [
        o.orderNumber,
        formatLocalTimestamp(o.createdAt),
        o.customerName || 'Customer',
        o.orderStatus,
        o.paymentStatus,
        o.paymentMethod,
        o.deliveryType,
        o.deliveryType === 'delivery' ? cityPin || 'Local' : 'Store Counter',
        qtySum,
        round2(Number(o.subtotal || 0)).toFixed(2),
        round2(Number(o.discount || 0)).toFixed(2),
        round2(Number(o.deliveryFee || 0)).toFixed(2),
        round2(Number(o.totalAmount || 0)).toFixed(2),
        o.couponCode || '',
        o.deliveryZoneName || '',
      ];
    })
  );

  return {
    filename: `localhub-orders-${window.startYmd}-to-${window.endInclusiveYmd}.csv`,
    csv,
  };
}
