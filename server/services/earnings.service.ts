import {
  AuditLog,
  Business,
  Order,
  PlatformSetting,
  Settlement,
} from '../db/db.js';
import { isAdminRole } from '../middleware/rbac.js';
import { fromPaise, percentOfPaise, toPaise } from '../utils/currency.js';
import { IOrderFinancialSnapshot } from '../models/Order.js';
import {
  ISettlementDeductionItem,
  ISettlementOrderRef,
  SettlementStatus,
} from '../models/Settlement.js';
import {
  authorizeAnalyticsBusiness,
  resolveAnalyticsDateWindow,
  resolveBusinessTimezone,
  sanitizeCsvCell,
  zonedMidnightToUtc,
} from './merchantAnalytics.service.js';

export class EarningsError extends Error {
  statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'EarningsError';
    this.statusCode = statusCode;
  }
}

export { fromPaise, percentOfPaise, toPaise };

export interface ResolvedCommissionRule {
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  commissionSource: 'business_override' | 'platform_default' | 'unconfigured';
  commissionBasis: 'order_total' | 'product_subtotal_after_discount';
  payoutProviderConfigured: boolean;
  payoutProviderName: string;
}

export async function resolveCommissionAndPayoutConfig(
  business: any
): Promise<ResolvedCommissionRule> {
  const settings = await PlatformSetting.findOne({ key: 'global' }).lean();
  const basis: 'order_total' | 'product_subtotal_after_discount' =
    (settings as any)?.commissionBasis === 'product_subtotal_after_discount'
      ? 'product_subtotal_after_discount'
      : 'order_total';

  const payoutProviderConfigured = Boolean((settings as any)?.payoutProviderConfigured);
  const payoutProviderName = String((settings as any)?.payoutProviderName || '').trim();

  if (
    typeof business?.commissionRate === 'number' &&
    Number.isFinite(business.commissionRate) &&
    business.commissionRate >= 0
  ) {
    return {
      commissionConfigured: true,
      commissionRatePercent: Number(business.commissionRate.toFixed(2)),
      commissionSource: 'business_override',
      commissionBasis: basis,
      payoutProviderConfigured,
      payoutProviderName,
    };
  }

  if (
    typeof (settings as any)?.defaultCommissionRate === 'number' &&
    Number.isFinite((settings as any).defaultCommissionRate) &&
    (settings as any).defaultCommissionRate >= 0
  ) {
    return {
      commissionConfigured: true,
      commissionRatePercent: Number((settings as any).defaultCommissionRate.toFixed(2)),
      commissionSource: 'platform_default',
      commissionBasis: basis,
      payoutProviderConfigured,
      payoutProviderName,
    };
  }

  return {
    commissionConfigured: false,
    commissionRatePercent: null,
    commissionSource: 'unconfigured',
    commissionBasis: basis,
    payoutProviderConfigured,
    payoutProviderName,
  };
}

export function buildOrderFinancialSnapshot(params: {
  subtotal: number;
  discount: number;
  taxAmount?: number;
  deliveryFee: number;
  totalAmount: number;
  commissionRule: ResolvedCommissionRule;
}): IOrderFinancialSnapshot {
  const subtotalPaise = toPaise(params.subtotal);
  const discountPaise = toPaise(params.discount);
  const taxPaise = toPaise(params.taxAmount || 0);
  const totalPaise = toPaise(params.totalAmount);

  const commissionBasePaise =
    params.commissionRule.commissionBasis === 'product_subtotal_after_discount'
      ? Math.max(0, subtotalPaise - discountPaise)
      : totalPaise;

  const platformCommissionPaise =
    params.commissionRule.commissionConfigured &&
    params.commissionRule.commissionRatePercent !== null
      ? percentOfPaise(commissionBasePaise, params.commissionRule.commissionRatePercent)
      : 0;

  return {
    commissionConfigured: params.commissionRule.commissionConfigured,
    commissionRatePercent: params.commissionRule.commissionRatePercent,
    commissionSource: params.commissionRule.commissionSource,
    commissionBasis: params.commissionRule.commissionBasis,
    commissionBaseAmount: fromPaise(commissionBasePaise),
    platformCommissionAmount: fromPaise(platformCommissionPaise),
    taxAmount: fromPaise(taxPaise),
    otherDeductionsAmount: 0,
    capturedAt: new Date(),
  };
}

export interface OrderEarningsBreakdown {
  orderId: string;
  orderNumber: string;
  orderDate: Date;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  paymentReference: string | null;
  deliveryType: string;
  isCollected: boolean;
  isUnpaidPending: boolean;
  isFailed: boolean;
  isCancelledOrRejected: boolean;
  itemSubtotal: number;
  discounts: number;
  deliveryCharges: number;
  taxes: number;
  orderTotal: number;
  grossEligibleSales: number;
  refundAmount: number;
  refundType: 'none' | 'partial' | 'full';
  commissionConfigured: boolean;
  commissionRatePercent: number | null;
  commissionSource: string;
  platformCommission: number;
  otherDeductions: number;
  netMerchantEarnings: number;
  settlementId: string | null;
  settlementStatus: string;
}

/**
 * Single authoritative order-level financial breakdown using integer paise arithmetic
 * and immutable order financial snapshots (without ever inventing a missing commission rate).
 */
export function computeOrderEarningsBreakdown(
  order: any,
  fallbackConfig: ResolvedCommissionRule,
  activeSettlementStatusByOrderId?: Map<string, { settlementId: string; status: string }>
): OrderEarningsBreakdown {
  const subtotalPaise = Math.max(0, toPaise(order.subtotal));
  const discountPaise = Math.max(0, toPaise(order.discount));
  const deliveryPaise = Math.max(0, toPaise(order.deliveryFee || 0));
  const taxPaise = Math.max(
    0,
    toPaise(order.taxAmount ?? order.financialSnapshot?.taxAmount ?? 0)
  );
  const totalPaise = Math.max(0, toPaise(order.totalAmount));

  const paymentStatus = String(order.paymentStatus || 'pending');
  const orderStatus = String(order.orderStatus || 'Pending');
  const isCancelledOrRejected = orderStatus === 'Cancelled' || orderStatus === 'Rejected';
  const isFailed = paymentStatus === 'failed';
  const isUnpaidPending = paymentStatus === 'pending';

  // Settlement linkage lookup
  const mappedSettle = activeSettlementStatusByOrderId?.get(String(order._id));
  const resolvedSettlementId = mappedSettle?.settlementId || order.settlementId || null;
  const resolvedSettlementStatus =
    mappedSettle?.status ||
    (order.settlementStatus && order.settlementStatus !== 'unsettled'
      ? String(order.settlementStatus)
      : isCollectedOrder(order)
        ? 'unsettled'
        : 'ineligible');

  // Snapshot priority: historical financialSnapshot strictly preserved over current rule
  const snap = order.financialSnapshot;
  const commissionConfigured = snap
    ? Boolean(snap.commissionConfigured)
    : fallbackConfig.commissionConfigured;
  const commissionRatePercent = snap
    ? snap.commissionRatePercent ?? null
    : fallbackConfig.commissionRatePercent;
  const commissionSource = snap
    ? String(snap.commissionSource || 'unconfigured')
    : fallbackConfig.commissionSource;
  const commissionBasis = snap?.commissionBasis || fallbackConfig.commissionBasis;

  if (!isCollectedOrder(order)) {
    return {
      orderId: String(order._id),
      orderNumber: String(order.orderNumber || ''),
      orderDate: order.createdAt,
      orderStatus,
      paymentStatus,
      paymentMethod: String(order.paymentMethod || ''),
      paymentReference: order.paymentReference || null,
      deliveryType: String(order.deliveryType || 'pickup'),
      isCollected: false,
      isUnpaidPending,
      isFailed,
      isCancelledOrRejected,
      itemSubtotal: fromPaise(subtotalPaise),
      discounts: fromPaise(discountPaise),
      deliveryCharges: fromPaise(deliveryPaise),
      taxes: fromPaise(taxPaise),
      orderTotal: fromPaise(totalPaise),
      grossEligibleSales: 0,
      refundAmount: 0,
      refundType: 'none',
      commissionConfigured,
      commissionRatePercent,
      commissionSource,
      platformCommission: 0,
      otherDeductions: 0,
      netMerchantEarnings: 0,
      settlementId: resolvedSettlementId,
      settlementStatus: resolvedSettlementStatus,
    };
  }

  // Strictly collected (`paid`) or refunded (`refunded`) transaction counted ONCE per Order document
  const grossEligiblePaise = totalPaise;
  const explicitRefundPaise = Math.max(0, toPaise(order.refundedAmount || 0));
  const refundPaise =
    paymentStatus === 'refunded'
      ? totalPaise
      : Math.min(totalPaise, explicitRefundPaise);

  const refundType: 'none' | 'partial' | 'full' =
    refundPaise === 0 ? 'none' : refundPaise >= totalPaise ? 'full' : 'partial';

  const remainingCollectPaise = Math.max(0, grossEligiblePaise - refundPaise);

  let commissionPaise = 0;
  let otherDeductionsPaise = 0;

  if (remainingCollectPaise > 0) {
    if (snap && snap.commissionConfigured && typeof snap.platformCommissionAmount === 'number') {
      const fullSnapCommPaise = Math.max(0, toPaise(snap.platformCommissionAmount));
      // Proportionally adjust commission if partially refunded
      commissionPaise =
        refundPaise > 0 && grossEligiblePaise > 0
          ? Math.round((fullSnapCommPaise * remainingCollectPaise) / grossEligiblePaise)
          : fullSnapCommPaise;
    } else if (commissionConfigured && commissionRatePercent !== null) {
      const fullBasePaise =
        commissionBasis === 'product_subtotal_after_discount'
          ? Math.max(0, subtotalPaise - discountPaise)
          : grossEligiblePaise;
      const fullCommPaise = percentOfPaise(fullBasePaise, commissionRatePercent);
      commissionPaise =
        refundPaise > 0 && grossEligiblePaise > 0
          ? Math.round((fullCommPaise * remainingCollectPaise) / grossEligiblePaise)
          : fullCommPaise;
    }

    const baseOtherDedPaise = Math.max(0, toPaise(snap?.otherDeductionsAmount || 0));
    otherDeductionsPaise =
      refundPaise > 0 && grossEligiblePaise > 0
        ? Math.round((baseOtherDedPaise * remainingCollectPaise) / grossEligiblePaise)
        : baseOtherDedPaise;
  }

  // Clamp deductions + commission so net never underflows on edge combinations
  const maxDeductible = Math.max(0, remainingCollectPaise);
  if (commissionPaise + otherDeductionsPaise > maxDeductible) {
    commissionPaise = Math.min(commissionPaise, maxDeductible);
    otherDeductionsPaise = Math.max(0, maxDeductible - commissionPaise);
  }

  const netEarningsPaise = Math.max(
    0,
    grossEligiblePaise - refundPaise - commissionPaise - otherDeductionsPaise
  );

  return {
    orderId: String(order._id),
    orderNumber: String(order.orderNumber || ''),
    orderDate: order.createdAt,
    orderStatus,
    paymentStatus,
    paymentMethod: String(order.paymentMethod || ''),
    paymentReference: order.paymentReference || null,
    deliveryType: String(order.deliveryType || 'pickup'),
    isCollected: paymentStatus === 'paid' && refundPaise < totalPaise,
    isUnpaidPending: false,
    isFailed: false,
    isCancelledOrRejected: false,
    itemSubtotal: fromPaise(subtotalPaise),
    discounts: fromPaise(discountPaise),
    deliveryCharges: fromPaise(deliveryPaise),
    taxes: fromPaise(taxPaise),
    orderTotal: fromPaise(totalPaise),
    grossEligibleSales: fromPaise(grossEligiblePaise),
    refundAmount: fromPaise(refundPaise),
    refundType,
    commissionConfigured,
    commissionRatePercent,
    commissionSource,
    platformCommission: fromPaise(commissionPaise),
    otherDeductions: fromPaise(otherDeductionsPaise),
    netMerchantEarnings: fromPaise(netEarningsPaise),
    settlementId: resolvedSettlementId,
    settlementStatus: resolvedSettlementStatus,
  };
}

function isCollectedOrder(order: any): boolean {
  const paymentStatus = String(order?.paymentStatus || 'pending');
  const orderStatus = String(order?.orderStatus || 'Pending');
  if (paymentStatus === 'pending' || paymentStatus === 'failed') {
    return false;
  }
  if (paymentStatus === 'refunded') {
    return true;
  }
  if (paymentStatus === 'paid') {
    return orderStatus !== 'Cancelled' && orderStatus !== 'Rejected';
  }
  return false;
}

const VALID_EARNINGS_RANGES = new Set([
  'today',
  'yesterday',
  '7d',
  '30d',
  '90d',
  'this_month',
  'previous_month',
  'custom',
  'all',
]);

async function loadActiveSettlementOrderMap(businessId: string) {
  const settlements = await Settlement.find({ business: businessId })
    .sort({ createdAt: -1 })
    .lean();

  const orderMap = new Map<string, { settlementId: string; status: string }>();
  let pendingPaise = 0;
  let eligiblePaise = 0;
  let processingPaise = 0;
  let completedPaise = 0;
  let failedPaise = 0;
  let reversedPaise = 0;
  let settlementExtraDeductionsPaise = 0;

  for (const st of settlements) {
    const netP = toPaise(st.netSettlementAmount);
    const batchDedP = (st.deductionDetails || []).reduce(
      (sum: number, item: any) => sum + Math.max(0, toPaise(item?.amount || 0)),
      0
    );
    if (st.status === 'pending') {
      pendingPaise += netP;
      settlementExtraDeductionsPaise += batchDedP;
    } else if (st.status === 'eligible') {
      eligiblePaise += netP;
      settlementExtraDeductionsPaise += batchDedP;
    } else if (st.status === 'processing') {
      processingPaise += netP;
      settlementExtraDeductionsPaise += batchDedP;
    } else if (st.status === 'completed') {
      completedPaise += netP;
      settlementExtraDeductionsPaise += batchDedP;
    } else if (st.status === 'failed') {
      failedPaise += netP;
    } else if (st.status === 'reversed') {
      reversedPaise += netP;
    }

    if (st.status !== 'failed' && st.status !== 'reversed') {
      for (const oid of st.orderIds || []) {
        if (!orderMap.has(String(oid))) {
          orderMap.set(String(oid), {
            settlementId: String(st._id),
            status: String(st.status),
          });
        }
      }
    }
  }

  return {
    settlements,
    orderMap,
    balances: {
      pendingSettlementOnly: fromPaise(pendingPaise),
      eligibleBatchAmount: fromPaise(eligiblePaise),
      pendingSettlementAmount: fromPaise(pendingPaise + eligiblePaise),
      processingSettlementAmount: fromPaise(processingPaise),
      settledAmount: fromPaise(completedPaise),
      failedSettlementAmount: fromPaise(failedPaise),
      reversedSettlementAmount: fromPaise(reversedPaise),
      settlementExtraDeductionsPaise,
    },
  };
}

function resolveDateWindowSafe(params: {
  range: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone: string;
}) {
  try {
    return resolveAnalyticsDateWindow(params);
  } catch (err: any) {
    throw new EarningsError(
      typeof err?.statusCode === 'number' ? err.statusCode : 400,
      err?.message || 'Invalid date range parameters.'
    );
  }
}

function resolveOptionalDateFilter(params: {
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  timezone: string;
}) {
  const raw =
    params.range === undefined || params.range === null || params.range === ''
      ? '30d'
      : String(params.range).trim();
  if (!VALID_EARNINGS_RANGES.has(raw)) {
    throw new EarningsError(400, `Invalid range "${raw}".`);
  }
  if (raw === 'all') {
    return null;
  }
  return resolveDateWindowSafe({
    range: raw,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone: params.timezone,
  });
}

/**
 * 1. Merchant Earnings Summary (Period metrics + Lifetime Payable/Settlement Balances)
 */
export async function getMerchantEarningsSummary(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params).catch(err => {
    throw new EarningsError(err.statusCode || 500, err.message);
  });
  const timezone = resolveBusinessTimezone(business);
  const window = resolveOptionalDateFilter({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);
  const commissionConfig = await resolveCommissionAndPayoutConfig(business);

  const [allOrders, settlementState] = await Promise.all([
    Order.find({ business: bizId })
      .sort({ createdAt: -1 })
      .select(
        '_id orderNumber customerName items subtotal discount taxAmount deliveryFee refundedAmount totalAmount deliveryType paymentMethod paymentStatus paymentReference orderStatus financialSnapshot settlementId settlementStatus createdAt'
      )
      .lean(),
    loadActiveSettlementOrderMap(bizId),
  ]);

  // Period accumulators
  let placedOrderValuePaise = 0;
  let totalOrdersCount = 0;
  let grossEligiblePaise = 0;
  let refundsPaise = 0;
  let commissionPaise = 0;
  let orderDeductionsPaise = 0;
  let netMerchantEarningsPaise = 0;
  let eligibleOrdersCount = 0;
  let unpaidPendingOrdersCount = 0;
  let unpaidPendingAmountPaise = 0;
  let unpaidCompletedOrdersCount = 0;
  let unpaidCompletedAmountPaise = 0;
  let failedOrdersCount = 0;
  let failedOrdersAmountPaise = 0;
  let cancelledOrdersCount = 0;
  let cancelledOrdersAmountPaise = 0;

  // Lifetime payable balance accumulators
  let lifetimeGrossPaise = 0;
  let lifetimeRefundsPaise = 0;
  let lifetimeCommissionPaise = 0;
  let lifetimeOrderDeductionsPaise = 0;
  let lifetimeNetEarningsPaise = 0;
  let unsettledPayablePaise = 0;
  let unsettledOrdersCount = 0;

  for (const ord of allOrders) {
    const bd = computeOrderEarningsBreakdown(
      ord,
      commissionConfig,
      settlementState.orderMap
    );

    const ordTotalPaise = toPaise(ord.totalAmount);
    const ordGrossPaise = toPaise(bd.grossEligibleSales);
    const ordRefundPaise = toPaise(bd.refundAmount);
    const ordCommPaise = toPaise(bd.platformCommission);
    const ordDedPaise = toPaise(bd.otherDeductions);
    const ordNetPaise = toPaise(bd.netMerchantEarnings);

    // Lifetime reconciliation
    if (ordGrossPaise > 0) {
      lifetimeGrossPaise += ordGrossPaise;
      lifetimeRefundsPaise += ordRefundPaise;
      lifetimeCommissionPaise += ordCommPaise;
      lifetimeOrderDeductionsPaise += ordDedPaise;
      lifetimeNetEarningsPaise += ordNetPaise;

      if (bd.settlementStatus === 'unsettled' && ordNetPaise > 0) {
        unsettledPayablePaise += ordNetPaise;
        unsettledOrdersCount += 1;
      }
    }

    // Period filtering
    const ordTs = new Date(ord.createdAt);
    const inPeriod = !window || (ordTs >= window.startDate && ordTs < window.endDate);
    if (!inPeriod) continue;

    totalOrdersCount += 1;
    placedOrderValuePaise += ordTotalPaise;

    if (bd.isCancelledOrRejected) {
      cancelledOrdersCount += 1;
      cancelledOrdersAmountPaise += ordTotalPaise;
    } else if (bd.isFailed) {
      failedOrdersCount += 1;
      failedOrdersAmountPaise += ordTotalPaise;
    } else if (bd.isUnpaidPending) {
      unpaidPendingOrdersCount += 1;
      unpaidPendingAmountPaise += ordTotalPaise;
      if (bd.orderStatus === 'Completed') {
        unpaidCompletedOrdersCount += 1;
        unpaidCompletedAmountPaise += ordTotalPaise;
      }
    } else {
      eligibleOrdersCount += 1;
      grossEligiblePaise += ordGrossPaise;
      refundsPaise += ordRefundPaise;
      commissionPaise += ordCommPaise;
      orderDeductionsPaise += ordDedPaise;
      netMerchantEarningsPaise += ordNetPaise;
    }
  }

  const totalPeriodDeductionsPaise = orderDeductionsPaise;
  const totalPeriodNetAfterSettlementDeductionsPaise = netMerchantEarningsPaise;

  return {
    businessId: bizId,
    businessName: business.name,
    timezone,
    dateRange: window
      ? {
          range: window.range,
          startDate: window.startYmd,
          endDate: window.endInclusiveYmd,
        }
      : { range: 'all', startDate: null, endDate: null },
    commissionConfig: {
      configured: commissionConfig.commissionConfigured,
      ratePercent: commissionConfig.commissionRatePercent,
      source: commissionConfig.commissionSource,
      basis: commissionConfig.commissionBasis,
      statusMessage: commissionConfig.commissionConfigured
        ? `${commissionConfig.commissionRatePercent}% platform commission (${commissionConfig.commissionSource.replace('_', ' ')})`
        : 'Commission rule pending configuration (no rate assumed).',
    },
    payoutConfig: {
      providerConfigured: commissionConfig.payoutProviderConfigured,
      providerName: commissionConfig.payoutProviderName || null,
      methodStatus: business.settlementConfig?.payoutMethodStatus || 'not_configured',
      scheduleLabel: business.settlementConfig?.scheduleLabel || 'Admin Managed Settlement',
      statusMessage: commissionConfig.payoutProviderConfigured
        ? `Connected to ${commissionConfig.payoutProviderName || 'payout provider'}`
        : 'Automated bank/UPI payout integration is pending configuration. Balances show verified payable ledger amounts.',
    },
    formulaDescription:
      'Net Merchant Earnings = Gross Eligible Sales − Refunds & Reversals − Platform Commission − Verified Deductions',
    summary: {
      totalOrdersCount,
      placedOrderValue: fromPaise(placedOrderValuePaise),
      eligibleOrdersCount,
      grossEligibleSales: fromPaise(grossEligiblePaise),
      collectedPayments: fromPaise(Math.max(0, grossEligiblePaise - refundsPaise)),
      refundAmount: fromPaise(refundsPaise),
      totalPlatformCommission: fromPaise(commissionPaise),
      otherDeductions: fromPaise(totalPeriodDeductionsPaise),
      netMerchantEarnings: fromPaise(totalPeriodNetAfterSettlementDeductionsPaise),
      unpaidPendingOrdersCount,
      unpaidPendingAmount: fromPaise(unpaidPendingAmountPaise),
      unpaidCompletedOrdersCount,
      unpaidCompletedAmount: fromPaise(unpaidCompletedAmountPaise),
      failedOrdersCount,
      failedOrdersAmount: fromPaise(failedOrdersAmountPaise),
      cancelledOrdersCount,
      cancelledOrdersAmount: fromPaise(cancelledOrdersAmountPaise),
    },
    balances: {
      lifetimeGrossEligibleSales: fromPaise(lifetimeGrossPaise),
      lifetimeRefunds: fromPaise(lifetimeRefundsPaise),
      lifetimeCommission: fromPaise(lifetimeCommissionPaise),
      lifetimeOtherDeductions: fromPaise(
        lifetimeOrderDeductionsPaise + settlementState.balances.settlementExtraDeductionsPaise
      ),
      lifetimeNetMerchantEarnings: fromPaise(
        Math.max(0, lifetimeNetEarningsPaise - settlementState.balances.settlementExtraDeductionsPaise)
      ),
      availablePayableBalance: fromPaise(unsettledPayablePaise),
      unsettledOrdersCount,
      pendingSettlementAmount: settlementState.balances.pendingSettlementAmount,
      processingSettlementAmount: settlementState.balances.processingSettlementAmount,
      settledAmount: settlementState.balances.settledAmount,
      failedSettlementAmount: settlementState.balances.failedSettlementAmount,
      reversedSettlementAmount: settlementState.balances.reversedSettlementAmount,
      totalSettlementsCount: settlementState.settlements.length,
    },
    recentSettlements: settlementState.settlements.slice(0, 5),
  };
}

/**
 * 2. Earnings Trends Over Time (in Store Timezone)
 */
export async function getMerchantEarningsTrends(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params).catch(err => {
    throw new EarningsError(err.statusCode || 500, err.message);
  });
  const timezone = resolveBusinessTimezone(business);
  const window = resolveDateWindowSafe({
    range: params.range || '30d',
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);
  const commissionConfig = await resolveCommissionAndPayoutConfig(business);

  const orders = await Order.find({
    business: bizId,
    createdAt: { $gte: window.startDate, $lt: window.endDate },
  })
    .select(
      '_id subtotal discount taxAmount deliveryFee refundedAmount totalAmount paymentStatus orderStatus financialSnapshot createdAt'
    )
    .lean();

  const bucketMap = new Map<
    string,
    {
      grossEligiblePaise: number;
      refundPaise: number;
      commissionPaise: number;
      deductionPaise: number;
      netEarningsPaise: number;
      eligibleOrders: number;
    }
  >();

  const dateFmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });

  for (const ord of orders) {
    const bd = computeOrderEarningsBreakdown(ord, commissionConfig);
    if (bd.grossEligibleSales <= 0) continue;

    const key = dateFmt.format(new Date(ord.createdAt));
    const entry = bucketMap.get(key) || {
      grossEligiblePaise: 0,
      refundPaise: 0,
      commissionPaise: 0,
      deductionPaise: 0,
      netEarningsPaise: 0,
      eligibleOrders: 0,
    };
    entry.grossEligiblePaise += toPaise(bd.grossEligibleSales);
    entry.refundPaise += toPaise(bd.refundAmount);
    entry.commissionPaise += toPaise(bd.platformCommission);
    entry.deductionPaise += toPaise(bd.otherDeductions);
    entry.netEarningsPaise += toPaise(bd.netMerchantEarnings);
    entry.eligibleOrders += 1;
    bucketMap.set(key, entry);
  }

  // Build dense calendar buckets matching window
  const [sy, sm, sd] = window.startYmd.split('-').map(n => parseInt(n, 10));
  const series = [];
  for (let i = 0; i < window.daysCount; i++) {
    const d = new Date(Date.UTC(sy, sm - 1, sd + i));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(
      d.getUTCDate()
    ).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const row = bucketMap.get(key);
    series.push({
      key,
      date: label,
      grossEligibleSales: fromPaise(row?.grossEligiblePaise || 0),
      refundAmount: fromPaise(row?.refundPaise || 0),
      platformCommission: fromPaise(row?.commissionPaise || 0),
      otherDeductions: fromPaise(row?.deductionPaise || 0),
      netMerchantEarnings: fromPaise(row?.netEarningsPaise || 0),
      eligibleOrders: row?.eligibleOrders || 0,
    });
  }

  return {
    businessId: bizId,
    timezone,
    dateRange: {
      range: window.range,
      startDate: window.startYmd,
      endDate: window.endInclusiveYmd,
    },
    series,
  };
}

/**
 * 3. Order-Level Earnings Breakdown (Paginated, Filterable & Reconciled Totals)
 */
export async function getMerchantOrderEarningsBreakdown(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  paymentStatus?: unknown;
  settlementStatus?: unknown;
  q?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params).catch(err => {
    throw new EarningsError(err.statusCode || 500, err.message);
  });
  const timezone = resolveBusinessTimezone(business);
  const window = resolveOptionalDateFilter({
    range: params.range,
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);
  const commissionConfig = await resolveCommissionAndPayoutConfig(business);
  const settlementState = await loadActiveSettlementOrderMap(bizId);

  const page = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));

  const query: Record<string, any> = { business: bizId };
  if (window) {
    query.createdAt = { $gte: window.startDate, $lt: window.endDate };
  }
  if (
    typeof params.paymentStatus === 'string' &&
    params.paymentStatus !== 'all' &&
    ['pending', 'paid', 'failed', 'refunded'].includes(params.paymentStatus)
  ) {
    query.paymentStatus = params.paymentStatus;
  }

  const orders = await Order.find(query)
    .sort({ createdAt: -1 })
    .select(
      '_id orderNumber customerName subtotal discount taxAmount deliveryFee refundedAmount totalAmount deliveryType paymentMethod paymentStatus paymentReference orderStatus financialSnapshot settlementId settlementStatus createdAt'
    )
    .lean();

  let breakdownRows = orders.map(ord =>
    computeOrderEarningsBreakdown(ord, commissionConfig, settlementState.orderMap)
  );

  if (typeof params.settlementStatus === 'string' && params.settlementStatus !== 'all') {
    const targetSt = params.settlementStatus.trim().toLowerCase();
    breakdownRows = breakdownRows.filter(r => r.settlementStatus === targetSt);
  }
  if (typeof params.q === 'string' && params.q.trim()) {
    const qLower = params.q.trim().toLowerCase();
    breakdownRows = breakdownRows.filter(
      r =>
        r.orderNumber.toLowerCase().includes(qLower) ||
        (r.paymentReference || '').toLowerCase().includes(qLower)
    );
  }

  let totalGrossPaise = 0;
  let totalRefundPaise = 0;
  let totalCommPaise = 0;
  let totalDedPaise = 0;
  let totalNetPaise = 0;

  for (const r of breakdownRows) {
    totalGrossPaise += toPaise(r.grossEligibleSales);
    totalRefundPaise += toPaise(r.refundAmount);
    totalCommPaise += toPaise(r.platformCommission);
    totalDedPaise += toPaise(r.otherDeductions);
    totalNetPaise += toPaise(r.netMerchantEarnings);
  }

  const total = breakdownRows.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const items = breakdownRows.slice((safePage - 1) * limit, safePage * limit);

  return {
    businessId: bizId,
    timezone,
    dateRange: window
      ? { range: window.range, startDate: window.startYmd, endDate: window.endInclusiveYmd }
      : { range: 'all', startDate: null, endDate: null },
    totals: {
      grossEligibleSales: fromPaise(totalGrossPaise),
      refundAmount: fromPaise(totalRefundPaise),
      platformCommission: fromPaise(totalCommPaise),
      otherDeductions: fromPaise(totalDedPaise),
      netMerchantEarnings: fromPaise(totalNetPaise),
    },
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
 * 4. Settlement History List & Detail (Read-Only for Owning Merchant, Auditable Immutable Records)
 */
export async function getMerchantSettlements(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  status?: unknown;
  q?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  const business = await authorizeAnalyticsBusiness(params).catch(err => {
    throw new EarningsError(err.statusCode || 500, err.message);
  });
  const timezone = resolveBusinessTimezone(business);
  const window = resolveOptionalDateFilter({
    range: params.range ?? 'all',
    startDate: params.startDate,
    endDate: params.endDate,
    timezone,
  });
  const bizId = String(business._id);

  const page = Math.max(1, parseInt(String(params.page || '1'), 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(String(params.limit || '15'), 10) || 15));

  const filter: Record<string, any> = { business: bizId };
  if (window) {
    filter.initiatedAt = { $gte: window.startDate, $lt: window.endDate };
  }
  if (
    typeof params.status === 'string' &&
    params.status !== 'all' &&
    ['pending', 'eligible', 'processing', 'completed', 'failed', 'reversed'].includes(params.status)
  ) {
    filter.status = params.status;
  }

  let rows = await Settlement.find(filter).sort({ createdAt: -1 }).lean();

  if (typeof params.q === 'string' && params.q.trim()) {
    const qLower = params.q.trim().toLowerCase();
    rows = rows.filter(
      r =>
        String(r.settlementNumber || '').toLowerCase().includes(qLower) ||
        String(r.payoutReference || '').toLowerCase().includes(qLower) ||
        (r.orderReferences || []).some((o: any) =>
          String(o.orderNumber || '').toLowerCase().includes(qLower)
        )
    );
  }

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const items = rows.slice((safePage - 1) * limit, safePage * limit);

  return {
    businessId: bizId,
    timezone,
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

export async function getMerchantSettlementDetail(params: {
  businessId: string;
  settlementId: string;
  actorId: string;
  actorRole: string;
}) {
  const business = await authorizeAnalyticsBusiness(params).catch(err => {
    throw new EarningsError(err.statusCode || 500, err.message);
  });
  const bizId = String(business._id);

  const settlement = await Settlement.findById(params.settlementId).lean();
  if (!settlement || String(settlement.business) !== bizId) {
    throw new EarningsError(404, 'Settlement record not found for this business.');
  }

  return settlement;
}

/**
 * 5. CSV Exports (`earnings` summary by day, `settlements`, or `orders` financial report)
 */
export async function exportEarningsCsvReport(params: {
  businessId: string;
  actorId: string;
  actorRole: string;
  type?: unknown;
  range?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  status?: unknown;
  paymentStatus?: unknown;
  settlementStatus?: unknown;
  q?: unknown;
}) {
  const reportType = String(params.type || 'earnings').trim().toLowerCase();
  if (!['earnings', 'settlements', 'orders'].includes(reportType)) {
    throw new EarningsError(400, 'Export type must be one of: earnings, settlements, orders.');
  }

  const toCsv = (headers: string[], rows: unknown[][]) =>
    [headers.map(sanitizeCsvCell).join(','), ...rows.map(r => r.map(sanitizeCsvCell).join(','))].join('\r\n');

  if (reportType === 'earnings') {
    const trends = await getMerchantEarningsTrends({
      ...params,
      range: params.range === 'all' ? '90d' : params.range,
    });
    const csv = toCsv(
      [
        'Date',
        'Eligible Paid Orders',
        'Gross Eligible Sales (INR)',
        'Refunds & Reversals (INR)',
        'Platform Commission (INR)',
        'Other Deductions (INR)',
        'Net Merchant Earnings (INR)',
      ],
      trends.series.map(d => [
        d.key,
        d.eligibleOrders,
        d.grossEligibleSales.toFixed(2),
        d.refundAmount.toFixed(2),
        d.platformCommission.toFixed(2),
        d.otherDeductions.toFixed(2),
        d.netMerchantEarnings.toFixed(2),
      ])
    );
    return {
      filename: `localhub-earnings-${trends.dateRange.startDate}-to-${trends.dateRange.endDate}.csv`,
      csv,
    };
  }

  if (reportType === 'settlements') {
    const settlements = await getMerchantSettlements({
      ...params,
      page: 1,
      limit: 500,
    });
    const csv = toCsv(
      [
        'Settlement Reference',
        'Initiated Date',
        'Completed Date',
        'Status',
        'Orders Count',
        'Gross Eligible Sales (INR)',
        'Refunds (INR)',
        'Commission (INR)',
        'Deductions (INR)',
        'Net Settlement Amount (INR)',
        'Payout Reference',
        'Failure / Reversal Reason',
      ],
      settlements.items.map((s: any) => [
        s.settlementNumber,
        s.initiatedAt ? new Date(s.initiatedAt).toISOString().slice(0, 10) : '',
        s.completedAt ? new Date(s.completedAt).toISOString().slice(0, 10) : '',
        s.status,
        Array.isArray(s.orderIds) ? s.orderIds.length : 0,
        Number(s.grossEligibleSales || 0).toFixed(2),
        Number(s.refundsAndReversals || 0).toFixed(2),
        Number(s.platformCommission || 0).toFixed(2),
        Number(s.otherDeductions || 0).toFixed(2),
        Number(s.netSettlementAmount || 0).toFixed(2),
        s.payoutReference || '',
        s.failureReason || s.reversalReason || '',
      ])
    );
    return {
      filename: `localhub-settlements-${settlements.businessId}.csv`,
      csv,
    };
  }

  // Order-level earnings breakdown CSV (omits customer email/phone/address PII)
  const orderBreakdown = await getMerchantOrderEarningsBreakdown({
    ...params,
    page: 1,
    limit: 5000,
  });
  const csv = toCsv(
    [
      'Order Reference',
      'Order Date',
      'Order Status',
      'Payment Status',
      'Payment Reference',
      'Fulfillment',
      'Item Subtotal (INR)',
      'Discounts (INR)',
      'Delivery Charges (INR)',
      'Taxes (INR)',
      'Order Total (INR)',
      'Gross Eligible Sales (INR)',
      'Refund Amount (INR)',
      'Commission Rate (%)',
      'Platform Commission (INR)',
      'Other Deductions (INR)',
      'Net Merchant Earnings (INR)',
      'Settlement Status',
    ],
    orderBreakdown.items.map(o => [
      o.orderNumber,
      new Date(o.orderDate).toISOString().slice(0, 10),
      o.orderStatus,
      o.paymentStatus,
      o.paymentReference || '',
      o.deliveryType,
      o.itemSubtotal.toFixed(2),
      o.discounts.toFixed(2),
      o.deliveryCharges.toFixed(2),
      o.taxes.toFixed(2),
      o.orderTotal.toFixed(2),
      o.grossEligibleSales.toFixed(2),
      o.refundAmount.toFixed(2),
      o.commissionConfigured && o.commissionRatePercent !== null
        ? o.commissionRatePercent.toFixed(2)
        : 'Pending Config',
      o.platformCommission.toFixed(2),
      o.otherDeductions.toFixed(2),
      o.netMerchantEarnings.toFixed(2),
      o.settlementStatus,
    ])
  );
  return {
    filename: `localhub-order-earnings-${orderBreakdown.businessId}.csv`,
    csv,
  };
}

/**
 * 6. Admin / Platform Authoritative Settlement Management (Strictly Admin-only)
 */
const SETTLEMENT_TRANSITIONS: Record<SettlementStatus, SettlementStatus[]> = {
  pending: ['eligible', 'processing', 'failed'],
  eligible: ['processing', 'failed'],
  processing: ['completed', 'failed'],
  completed: ['reversed'],
  failed: [],
  reversed: [],
};

export async function createAdminSettlementBatch(params: {
  businessId: unknown;
  orderIds?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  deductions?: unknown;
  notes?: unknown;
  initialStatus?: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  if (!isAdminRole(params.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Only administrators can initiate merchant settlements.');
  }
  if (typeof params.businessId !== 'string' || !params.businessId.trim()) {
    throw new EarningsError(400, 'businessId is required.');
  }

  const business = await Business.findById(params.businessId.trim());
  if (!business || business.isDeleted) {
    throw new EarningsError(404, 'Business not found.');
  }

  const bizId = String(business._id);
  const commissionRule = await resolveCommissionAndPayoutConfig(business);

  const initialStatusRaw =
    typeof params.initialStatus === 'string' && params.initialStatus.trim()
      ? params.initialStatus.trim().toLowerCase()
      : 'pending';
  if (!['pending', 'eligible', 'processing'].includes(initialStatusRaw)) {
    throw new EarningsError(
      400,
      'Initial settlement status must be pending, eligible, or processing. Completion requires explicit confirmation.'
    );
  }
  const initialStatus = initialStatusRaw as SettlementStatus;

  const existingActiveSettlements = await Settlement.find({
    business: bizId,
    status: { $nin: ['failed', 'reversed'] },
  })
    .select('orderIds')
    .lean();

  const claimedOrderIds = new Set<string>();
  for (const s of existingActiveSettlements) {
    for (const oid of s.orderIds || []) {
      claimedOrderIds.add(String(oid));
    }
  }

  const orderFilter: Record<string, any> = {
    business: bizId,
    paymentStatus: { $in: ['paid', 'refunded'] },
    orderStatus: { $nin: ['Cancelled', 'Rejected'] },
  };

  if (Array.isArray(params.orderIds) && params.orderIds.length > 0) {
    const cleanIds = params.orderIds.map(String);
    for (const id of cleanIds) {
      if (claimedOrderIds.has(id)) {
        throw new EarningsError(
          409,
          `Order ${id} is already included in an active or completed settlement.`
        );
      }
    }
    orderFilter._id = { $in: cleanIds };
  } else {
    orderFilter._id = { $nin: Array.from(claimedOrderIds) };
  }

  const timezone = resolveBusinessTimezone(business);
  let periodStart: Date | null = null;
  let periodEnd: Date | null = null;
  if (params.startDate && params.endDate) {
    const startParts = String(params.startDate).split('-').map(n => parseInt(n, 10));
    const endParts = String(params.endDate).split('-').map(n => parseInt(n, 10));
    if (startParts.length === 3 && endParts.length === 3) {
      periodStart = zonedMidnightToUtc(startParts[0], startParts[1], startParts[2], timezone);
      const endPlusOne = new Date(Date.UTC(endParts[0], endParts[1] - 1, endParts[2] + 1));
      periodEnd = zonedMidnightToUtc(
        endPlusOne.getUTCFullYear(),
        endPlusOne.getUTCMonth() + 1,
        endPlusOne.getUTCDate(),
        timezone
      );
      orderFilter.createdAt = { $gte: periodStart, $lt: periodEnd };
    }
  }

  const candidateOrders = await Order.find(orderFilter).sort({ createdAt: 1 }).lean();
  const eligibleBreakdowns: OrderEarningsBreakdown[] = [];
  for (const ord of candidateOrders) {
    if (claimedOrderIds.has(String(ord._id))) continue;
    const bd = computeOrderEarningsBreakdown(ord, commissionRule);
    if (bd.netMerchantEarnings > 0) {
      eligibleBreakdowns.push(bd);
    }
  }

  if (eligibleBreakdowns.length === 0) {
    throw new EarningsError(
      400,
      'No unsettled eligible paid orders found for settlement creation.'
    );
  }

  let grossPaise = 0;
  let refundPaise = 0;
  let commPaise = 0;
  let orderDedPaise = 0;
  const orderIds: string[] = [];
  const orderReferences: ISettlementOrderRef[] = [];

  for (const bd of eligibleBreakdowns) {
    grossPaise += toPaise(bd.grossEligibleSales);
    refundPaise += toPaise(bd.refundAmount);
    commPaise += toPaise(bd.platformCommission);
    orderDedPaise += toPaise(bd.otherDeductions);
    orderIds.push(bd.orderId);
    orderReferences.push({
      orderId: bd.orderId,
      orderNumber: bd.orderNumber,
      orderDate: bd.orderDate,
      grossEligibleAmount: bd.grossEligibleSales,
      refundAmount: bd.refundAmount,
      commissionAmount: bd.platformCommission,
      deductionAmount: bd.otherDeductions,
      netMerchantEarnings: bd.netMerchantEarnings,
    });
  }

  const deductionDetails: ISettlementDeductionItem[] = [];
  let batchExtraDedPaise = 0;
  if (Array.isArray(params.deductions)) {
    for (const d of params.deductions) {
      if (!d || typeof d !== 'object') continue;
      const amtP = toPaise((d as any).amount);
      if (amtP < 0) {
        throw new EarningsError(400, 'Settlement deduction amounts cannot be negative.');
      }
      if (amtP > 0) {
        batchExtraDedPaise += amtP;
        deductionDetails.push({
          label: String((d as any).label || 'Adjustment').trim().slice(0, 80),
          amount: fromPaise(amtP),
          reason: typeof (d as any).reason === 'string' ? (d as any).reason.trim().slice(0, 200) : '',
        });
      }
    }
  }

  const totalDedPaise = orderDedPaise + batchExtraDedPaise;
  const netSettlementPaise = grossPaise - refundPaise - commPaise - totalDedPaise;
  if (netSettlementPaise <= 0) {
    throw new EarningsError(
      400,
      'Net settlement amount after refunds, commission, and deductions must be positive.'
    );
  }

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(100000 + Math.random() * 900000);
  const settlementNumber = `STL-${stamp}-${rand}`;
  const now = new Date();

  const settlement = await Settlement.create({
    settlementNumber,
    business: bizId,
    businessName: business.name,
    periodStart: periodStart || eligibleBreakdowns[0].orderDate,
    periodEnd: periodEnd || eligibleBreakdowns[eligibleBreakdowns.length - 1].orderDate,
    orderIds,
    orderReferences,
    grossEligibleSales: fromPaise(grossPaise),
    refundsAndReversals: fromPaise(refundPaise),
    platformCommission: fromPaise(commPaise),
    otherDeductions: fromPaise(totalDedPaise),
    deductionDetails,
    netSettlementAmount: fromPaise(netSettlementPaise),
    commissionConfigured: commissionRule.commissionConfigured,
    commissionRatePercent: commissionRule.commissionRatePercent,
    status: initialStatus,
    payoutProviderStatus: commissionRule.payoutProviderConfigured
      ? 'gateway_verified'
      : 'not_configured',
    payoutReference: '',
    initiatedBy: params.actorId,
    initiatedAt: now,
    notes: typeof params.notes === 'string' ? params.notes.trim().slice(0, 500) : '',
    statusHistory: [
      {
        previousStatus: null,
        newStatus: initialStatus,
        actor: params.actorId,
        actorRole: params.actorRole,
        reason: 'Settlement batch generated by administrator',
        timestamp: now,
      },
    ],
  });

  await Order.updateMany(
    { _id: { $in: orderIds } },
    {
      $set: {
        settlementId: String(settlement._id),
        settlementStatus: initialStatus,
      },
    }
  );

  await AuditLog.create({
    actor: params.actorId,
    actorRole: params.actorRole,
    actorEmail: params.actorEmail || '',
    action: 'settlement.create',
    targetType: 'business',
    targetId: bizId,
    details: {
      settlementId: String(settlement._id),
      settlementNumber,
      netSettlementAmount: settlement.netSettlementAmount,
      orderCount: orderIds.length,
    },
  });

  return settlement;
}

export async function updateAdminSettlementStatus(params: {
  settlementId: string;
  targetStatus: unknown;
  confirmed?: unknown;
  payoutReference?: unknown;
  reason?: unknown;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  if (!isAdminRole(params.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Only administrators can transition settlement status.');
  }

  const settlement = await Settlement.findById(params.settlementId);
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }

  const current = settlement.status as SettlementStatus;
  const target = String(params.targetStatus || '').trim().toLowerCase() as SettlementStatus;
  const allowedNext = SETTLEMENT_TRANSITIONS[current] || [];

  if (!allowedNext.includes(target)) {
    throw new EarningsError(
      400,
      `Invalid settlement transition from "${current}" to "${target}". Allowed next states: ${allowedNext.join(', ') || 'none'}.`
    );
  }

  const cleanRef =
    typeof params.payoutReference === 'string' ? params.payoutReference.trim().slice(0, 120) : '';
  const cleanReason =
    typeof params.reason === 'string' ? params.reason.trim().slice(0, 300) : '';

  if (target === 'completed') {
    if (params.confirmed !== true || cleanRef.length < 3) {
      throw new EarningsError(
        400,
        'Marking a settlement completed requires explicit confirmation (confirmed: true) and a verified payout/UTR reference (>= 3 chars).'
      );
    }
  }

  if ((target === 'failed' || target === 'reversed') && cleanReason.length < 3) {
    throw new EarningsError(
      400,
      `A reason (>= 3 characters) is required when marking a settlement "${target}".`
    );
  }

  const now = new Date();
  settlement.status = target;
  if (cleanRef) {
    settlement.payoutReference = cleanRef;
  }
  if (target === 'completed') {
    settlement.completedBy = params.actorId;
    settlement.completedAt = now;
    if (settlement.payoutProviderStatus === 'not_configured') {
      settlement.payoutProviderStatus = 'manual_reference_only';
    }
  } else if (target === 'failed') {
    settlement.failureReason = cleanReason;
  } else if (target === 'reversed') {
    settlement.reversalReason = cleanReason;
  }

  settlement.statusHistory.push({
    previousStatus: current,
    newStatus: target,
    actor: params.actorId,
    actorRole: params.actorRole,
    reference: cleanRef,
    reason: cleanReason || `Transitioned to ${target}`,
    timestamp: now,
  });

  await settlement.save();

  // Release orders back to unsettled if settlement failed or reversed before/after completion
  if (target === 'failed' || target === 'reversed') {
    await Order.updateMany(
      { _id: { $in: settlement.orderIds }, settlementId: String(settlement._id) },
      {
        $set: {
          settlementId: null,
          settlementStatus: 'unsettled',
        },
      }
    );
  } else {
    await Order.updateMany(
      { _id: { $in: settlement.orderIds }, settlementId: String(settlement._id) },
      {
        $set: {
          settlementStatus: target,
        },
      }
    );
  }

  await AuditLog.create({
    actor: params.actorId,
    actorRole: params.actorRole,
    actorEmail: params.actorEmail || '',
    action: `settlement.${target}`,
    targetType: 'business',
    targetId: String(settlement.business),
    details: {
      settlementId: String(settlement._id),
      previousStatus: current,
      newStatus: target,
      payoutReference: cleanRef,
      reason: cleanReason,
    },
  });

  return settlement;
}
