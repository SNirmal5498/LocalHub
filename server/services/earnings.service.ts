import crypto from 'node:crypto';
import {
  AuditLog,
  Business,
  Category,
  CommissionRecord,
  Notification,
  Order,
  PlatformSetting,
  Settlement,
  User,
} from '../db/db.js';
import { isAdminRole } from '../middleware/rbac.js';
import { fromPaise, percentOfPaise, toPaise } from '../utils/currency.js';
import { IOrderFinancialSnapshot } from '../models/Order.js';
import {
  CommissionCalculationBasis,
  CommissionRefundPolicy,
  CommissionRoundingMode,
  IPlatformSettlementConfig,
  IScheduledCommissionConfig,
  SettlementFrequencyType,
  SettlementProviderMode,
} from '../models/PlatformSetting.js';
import { CommissionLedgerStatus } from '../models/CommissionRecord.js';
import {
  ISettlementDeductionItem,
  ISettlementOrderRef,
  SettlementReconciliationStatus,
  SettlementStatus,
} from '../models/Settlement.js';
import {
  getActivePayoutProviderAdapter,
  getMockPayoutAdapterSingleton,
  getPayoutProviderConfigStatus,
} from './paymentProvider/registry.js';
import { PaymentWebhookNormalizedEvent, SettlementTransferResult } from './paymentProvider/types.js';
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
  commissionEnabled: boolean;
  commissionRatePercent: number | null;
  commissionSource:
    | 'business_override'
    | 'category_rate'
    | 'platform_default'
    | 'unconfigured'
    | 'disabled';
  commissionBasis: CommissionCalculationBasis;
  roundingMode: CommissionRoundingMode;
  currency: 'INR';
  commissionRefundPolicy: CommissionRefundPolicy;
  effectiveFrom: Date | null;
  scheduledCommissionConfig: IScheduledCommissionConfig | null;
  razorpayRouteEnabled: boolean;
  providerSettlementMode: 'internal_ledger' | 'razorpay_route';
  categoryName: string;
  payoutProviderConfigured: boolean;
  payoutProviderName: string;
}

export function roundCommissionPaise(
  basePaise: number,
  ratePercent: number,
  mode: CommissionRoundingMode = 'half_up'
): number {
  const safeBase = Math.max(0, Math.round(basePaise));
  const raw = (safeBase * ratePercent) / 100;
  if (mode === 'floor') return Math.floor(raw);
  if (mode === 'ceil') return Math.ceil(raw);
  return Math.round(raw);
}

export function computeCommissionBasePaise(params: {
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  basis: CommissionCalculationBasis;
}): number {
  if (params.basis === 'product_subtotal_after_discount') {
    return Math.max(0, params.subtotalPaise - params.discountPaise);
  }
  if (params.basis === 'subtotal_minus_discount_plus_tax') {
    return Math.max(0, params.subtotalPaise - params.discountPaise + params.taxPaise);
  }
  return Math.max(0, params.totalPaise);
}

/**
 * Loads global settings and promotes scheduled commission rules automatically once their effective timestamp passes.
 */
export async function resolveActivePlatformSettings() {
  let settings: any = await PlatformSetting.findOne({ key: 'global' }).lean();
  if (!settings) {
    return null;
  }

  const scheduled = settings.scheduledCommissionConfig as IScheduledCommissionConfig | null | undefined;
  if (scheduled && scheduled.effectiveFrom && new Date() >= new Date(scheduled.effectiveFrom)) {
    const now = new Date();
    const prevSnapshot = {
      commissionEnabled: settings.commissionEnabled !== false,
      defaultCommissionRate: settings.defaultCommissionRate ?? null,
      commissionBasis: settings.commissionBasis || 'order_total',
      commissionRoundingMode: settings.commissionRoundingMode || 'half_up',
      commissionRefundPolicy: settings.commissionRefundPolicy || 'proportional_reversal',
      commissionEffectiveFrom: settings.commissionEffectiveFrom || null,
    };
    const nextConfig = {
      commissionEnabled: Boolean(scheduled.commissionEnabled),
      defaultCommissionRate:
        typeof scheduled.defaultCommissionRate === 'number'
          ? Number(scheduled.defaultCommissionRate.toFixed(2))
          : null,
      commissionBasis: scheduled.commissionBasis || 'order_total',
      commissionRoundingMode: scheduled.commissionRoundingMode || 'half_up',
      commissionRefundPolicy: scheduled.commissionRefundPolicy || 'proportional_reversal',
      commissionEffectiveFrom: scheduled.effectiveFrom,
    };
    const promoted = await PlatformSetting.findOneAndUpdate(
      {
        key: 'global',
        'scheduledCommissionConfig.effectiveFrom': scheduled.effectiveFrom,
      },
      {
        $set: {
          ...nextConfig,
          scheduledCommissionConfig: null,
          updatedBy: scheduled.scheduledByEmail || scheduled.scheduledBy || settings.updatedBy || 'system',
        },
        $push: {
          commissionConfigHistory: {
            scope: 'platform_default',
            targetId: 'global',
            targetName: 'Platform Default (Scheduled Effective Date Reached)',
            previousConfig: prevSnapshot,
            newConfig: nextConfig,
            effectiveFrom: scheduled.effectiveFrom,
            changedBy: scheduled.scheduledBy || 'system',
            changedByEmail: scheduled.scheduledByEmail || '',
            changedByRole: 'system',
            reason: scheduled.reason || 'Scheduled commission configuration effective date reached',
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    ).lean();
    if (promoted) {
      settings = promoted;
    } else {
      settings = (await PlatformSetting.findOne({ key: 'global' }).lean()) || settings;
    }
  }

  return settings;
}

export async function resolveCommissionAndPayoutConfig(
  business: any,
  preloaded?: {
    settings?: any;
    categoryRatesByName?: Map<string, number>;
  }
): Promise<ResolvedCommissionRule> {
  const settings = preloaded?.settings ?? (await resolveActivePlatformSettings());
  const basis: CommissionCalculationBasis =
    settings?.commissionBasis === 'product_subtotal_after_discount' ||
    settings?.commissionBasis === 'subtotal_minus_discount_plus_tax'
      ? settings.commissionBasis
      : 'order_total';
  const roundingMode: CommissionRoundingMode =
    settings?.commissionRoundingMode === 'floor' || settings?.commissionRoundingMode === 'ceil'
      ? settings.commissionRoundingMode
      : 'half_up';
  const refundPolicy: CommissionRefundPolicy =
    settings?.commissionRefundPolicy === 'full_refund_only' ||
    settings?.commissionRefundPolicy === 'no_reversal' ||
    settings?.commissionRefundPolicy === 'pending_decision'
      ? settings.commissionRefundPolicy
      : 'proportional_reversal';
  const commissionEnabled = settings?.commissionEnabled !== false;
  const effectiveFrom = settings?.commissionEffectiveFrom
    ? new Date(settings.commissionEffectiveFrom)
    : null;
  const scheduledCommissionConfig = settings?.scheduledCommissionConfig || null;

  const payoutProviderConfigured = Boolean(settings?.payoutProviderConfigured);
  const payoutProviderName = String(settings?.payoutProviderName || '').trim();
  const razorpayRouteEnabled = Boolean(
    settings?.razorpayRouteEnabled &&
      payoutProviderConfigured &&
      payoutProviderName.toLowerCase().includes('route')
  );
  const providerSettlementMode: 'internal_ledger' | 'razorpay_route' = razorpayRouteEnabled
    ? 'razorpay_route'
    : 'internal_ledger';
  const categoryName = String(business?.category || '').trim();

  if (!commissionEnabled) {
    return {
      commissionConfigured: false,
      commissionEnabled: false,
      commissionRatePercent: null,
      commissionSource: 'disabled',
      commissionBasis: basis,
      roundingMode,
      currency: 'INR',
      commissionRefundPolicy: refundPolicy,
      effectiveFrom,
      scheduledCommissionConfig,
      razorpayRouteEnabled,
      providerSettlementMode,
      categoryName,
      payoutProviderConfigured,
      payoutProviderName,
    };
  }

  if (
    typeof business?.commissionRate === 'number' &&
    Number.isFinite(business.commissionRate) &&
    business.commissionRate >= 0
  ) {
    return {
      commissionConfigured: true,
      commissionEnabled: true,
      commissionRatePercent: Number(business.commissionRate.toFixed(2)),
      commissionSource: 'business_override',
      commissionBasis: basis,
      roundingMode,
      currency: 'INR',
      commissionRefundPolicy: refundPolicy,
      effectiveFrom,
      scheduledCommissionConfig,
      razorpayRouteEnabled,
      providerSettlementMode,
      categoryName,
      payoutProviderConfigured,
      payoutProviderName,
    };
  }

  if (categoryName) {
    let catRate: number | undefined;
    if (preloaded?.categoryRatesByName) {
      catRate = preloaded.categoryRatesByName.get(categoryName);
    } else {
      const cat = await Category.findOne({ name: categoryName, isActive: true })
        .select('name commissionRate')
        .lean();
      if (typeof (cat as any)?.commissionRate === 'number') {
        catRate = (cat as any).commissionRate;
      }
    }
    if (typeof catRate === 'number' && Number.isFinite(catRate) && catRate >= 0) {
      return {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: Number(catRate.toFixed(2)),
        commissionSource: 'category_rate',
        commissionBasis: basis,
        roundingMode,
        currency: 'INR',
        commissionRefundPolicy: refundPolicy,
        effectiveFrom,
        scheduledCommissionConfig,
        razorpayRouteEnabled,
        providerSettlementMode,
        categoryName,
        payoutProviderConfigured,
        payoutProviderName,
      };
    }
  }

  if (
    typeof settings?.defaultCommissionRate === 'number' &&
    Number.isFinite(settings.defaultCommissionRate) &&
    settings.defaultCommissionRate >= 0
  ) {
    return {
      commissionConfigured: true,
      commissionEnabled: true,
      commissionRatePercent: Number(settings.defaultCommissionRate.toFixed(2)),
      commissionSource: 'platform_default',
      commissionBasis: basis,
      roundingMode,
      currency: 'INR',
      commissionRefundPolicy: refundPolicy,
      effectiveFrom,
      scheduledCommissionConfig,
      razorpayRouteEnabled,
      providerSettlementMode,
      categoryName,
      payoutProviderConfigured,
      payoutProviderName,
    };
  }

  return {
    commissionConfigured: false,
    commissionEnabled: true,
    commissionRatePercent: null,
    commissionSource: 'unconfigured',
    commissionBasis: basis,
    roundingMode,
    currency: 'INR',
    commissionRefundPolicy: refundPolicy,
    effectiveFrom,
    scheduledCommissionConfig,
    razorpayRouteEnabled,
    providerSettlementMode,
    categoryName,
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

  const commissionBasePaise = computeCommissionBasePaise({
    subtotalPaise,
    discountPaise,
    taxPaise,
    totalPaise,
    basis: params.commissionRule.commissionBasis,
  });

  const platformCommissionPaise =
    params.commissionRule.commissionEnabled &&
    params.commissionRule.commissionConfigured &&
    params.commissionRule.commissionRatePercent !== null
      ? roundCommissionPaise(
          commissionBasePaise,
          params.commissionRule.commissionRatePercent,
          params.commissionRule.roundingMode
        )
      : 0;

  const cappedCommissionPaise = Math.min(totalPaise, platformCommissionPaise);
  const merchantNetPaise = Math.max(0, totalPaise - cappedCommissionPaise);

  return {
    commissionConfigured: params.commissionRule.commissionConfigured,
    commissionEnabled: params.commissionRule.commissionEnabled,
    commissionRatePercent: params.commissionRule.commissionRatePercent,
    commissionSource: params.commissionRule.commissionSource,
    commissionBasis: params.commissionRule.commissionBasis,
    commissionBaseAmount: fromPaise(commissionBasePaise),
    platformCommissionAmount: fromPaise(cappedCommissionPaise),
    grossOrderAmount: fromPaise(totalPaise),
    merchantGrossAmount: fromPaise(totalPaise),
    merchantNetEarningsAmount: fromPaise(merchantNetPaise),
    taxAmount: fromPaise(taxPaise),
    otherDeductionsAmount: 0,
    currency: 'INR',
    roundingMode: params.commissionRule.roundingMode,
    commissionRefundPolicy: params.commissionRule.commissionRefundPolicy,
    categoryName: params.commissionRule.categoryName,
    effectiveRuleAppliedAt: params.commissionRule.effectiveFrom || null,
    commissionStatus: !params.commissionRule.commissionEnabled
      ? 'disabled'
      : !params.commissionRule.commissionConfigured
        ? 'pending_config'
        : params.commissionRule.providerSettlementMode === 'razorpay_route'
          ? 'external_route'
          : 'pending_payment',
    ledgerRecordId: null,
    providerSettlementMode: params.commissionRule.providerSettlementMode,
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
  eligibleCommissionBase: number;
  refundAmount: number;
  refundType: 'none' | 'partial' | 'full';
  commissionConfigured: boolean;
  commissionEnabled: boolean;
  commissionRatePercent: number | null;
  commissionSource: string;
  commissionBasis: CommissionCalculationBasis;
  commissionRefundPolicy: CommissionRefundPolicy;
  grossPlatformCommission: number;
  commissionAdjustment: number;
  platformCommission: number;
  commissionStatus: CommissionLedgerStatus | 'pending_payment';
  currency: 'INR';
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
  const commissionEnabled = snap
    ? snap.commissionEnabled !== false && snap.commissionSource !== 'disabled'
    : fallbackConfig.commissionEnabled;
  const commissionConfigured = snap
    ? Boolean(snap.commissionConfigured) && commissionEnabled
    : fallbackConfig.commissionConfigured && commissionEnabled;
  const commissionRatePercent = snap
    ? commissionEnabled
      ? snap.commissionRatePercent ?? null
      : null
    : fallbackConfig.commissionRatePercent;
  const commissionSource = snap
    ? String(snap.commissionSource || (commissionEnabled ? 'unconfigured' : 'disabled'))
    : fallbackConfig.commissionSource;
  const commissionBasis: CommissionCalculationBasis =
    snap?.commissionBasis || fallbackConfig.commissionBasis;
  const roundingMode: CommissionRoundingMode = snap?.roundingMode || fallbackConfig.roundingMode;
  const refundPolicy: CommissionRefundPolicy =
    snap?.commissionRefundPolicy || fallbackConfig.commissionRefundPolicy;

  const fullBasePaise =
    snap && typeof snap.commissionBaseAmount === 'number' && snap.commissionBaseAmount > 0
      ? toPaise(snap.commissionBaseAmount)
      : computeCommissionBasePaise({
          subtotalPaise,
          discountPaise,
          taxPaise,
          totalPaise,
          basis: commissionBasis,
        });

  if (!isCollectedOrder(order)) {
    const initialStatus: CommissionLedgerStatus | 'pending_payment' = !commissionEnabled
      ? 'disabled'
      : !commissionConfigured
        ? 'pending_config'
        : 'pending_payment';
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
      eligibleCommissionBase: 0,
      refundAmount: 0,
      refundType: 'none',
      commissionConfigured,
      commissionEnabled,
      commissionRatePercent,
      commissionSource,
      commissionBasis,
      commissionRefundPolicy: refundPolicy,
      grossPlatformCommission: 0,
      commissionAdjustment: 0,
      platformCommission: 0,
      commissionStatus: initialStatus,
      currency: 'INR',
      otherDeductions: 0,
      netMerchantEarnings: 0,
      settlementId: resolvedSettlementId,
      settlementStatus: resolvedSettlementStatus,
    };
  }

  const grossEligiblePaise = totalPaise;
  const explicitRefundPaise = Math.max(0, toPaise(order.refundedAmount || 0));
  const refundPaise =
    paymentStatus === 'refunded'
      ? totalPaise
      : Math.min(totalPaise, explicitRefundPaise);

  const refundType: 'none' | 'partial' | 'full' =
    refundPaise === 0 ? 'none' : refundPaise >= totalPaise ? 'full' : 'partial';

  const remainingCollectPaise = Math.max(0, grossEligiblePaise - refundPaise);

  let fullSnapCommPaise = 0;
  if (commissionEnabled && commissionConfigured) {
    if (snap && snap.commissionConfigured && typeof snap.platformCommissionAmount === 'number') {
      fullSnapCommPaise = Math.max(0, toPaise(snap.platformCommissionAmount));
    } else if (commissionRatePercent !== null) {
      fullSnapCommPaise = roundCommissionPaise(fullBasePaise, commissionRatePercent, roundingMode);
    }
  }

  let commissionPaise = fullSnapCommPaise;
  let otherDeductionsPaise = Math.max(0, toPaise(snap?.otherDeductionsAmount || 0));

  if (refundPaise > 0) {
    if (refundPolicy === 'full_refund_only') {
      commissionPaise = refundType === 'full' ? 0 : fullSnapCommPaise;
    } else if (refundPolicy === 'no_reversal' || refundPolicy === 'pending_decision') {
      commissionPaise = fullSnapCommPaise;
    } else {
      commissionPaise =
        remainingCollectPaise > 0 && grossEligiblePaise > 0
          ? Math.round((fullSnapCommPaise * remainingCollectPaise) / grossEligiblePaise)
          : 0;
    }
    otherDeductionsPaise =
      remainingCollectPaise > 0 && grossEligiblePaise > 0
        ? Math.round((otherDeductionsPaise * remainingCollectPaise) / grossEligiblePaise)
        : 0;
  }

  const maxDeductible = Math.max(0, remainingCollectPaise);
  if (commissionPaise + otherDeductionsPaise > maxDeductible) {
    commissionPaise = Math.min(commissionPaise, maxDeductible);
    otherDeductionsPaise = Math.max(0, maxDeductible - commissionPaise);
  }

  const commissionAdjustmentPaise = Math.max(0, fullSnapCommPaise - commissionPaise);
  const netEarningsPaise = Math.max(
    0,
    grossEligiblePaise - refundPaise - commissionPaise - otherDeductionsPaise
  );

  const derivedCommStatus: CommissionLedgerStatus = !commissionEnabled
    ? 'disabled'
    : !commissionConfigured
      ? 'pending_config'
      : snap?.providerSettlementMode === 'razorpay_route'
        ? 'external_route'
        : refundPaise > 0 && refundPolicy === 'pending_decision' && fullSnapCommPaise > 0
          ? 'pending_decision'
          : refundType === 'full' && commissionPaise === 0 && fullSnapCommPaise > 0
            ? 'reversed'
            : commissionAdjustmentPaise > 0
              ? 'adjusted'
              : (snap?.commissionStatus as CommissionLedgerStatus) || 'recorded';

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
    eligibleCommissionBase: fromPaise(fullBasePaise),
    refundAmount: fromPaise(refundPaise),
    refundType,
    commissionConfigured,
    commissionEnabled,
    commissionRatePercent,
    commissionSource,
    commissionBasis,
    commissionRefundPolicy: refundPolicy,
    grossPlatformCommission: fromPaise(fullSnapCommPaise),
    commissionAdjustment: fromPaise(commissionAdjustmentPaise),
    platformCommission: fromPaise(commissionPaise),
    commissionStatus: derivedCommStatus,
    currency: 'INR',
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

function summarizeSettlementsForBusiness(settlements: any[]) {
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
    if (
      st.status === 'pending' ||
      st.status === 'under_review' ||
      st.status === 'approved' ||
      st.status === 'on_hold'
    ) {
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

    if (st.status !== 'failed' && st.status !== 'rejected' && st.status !== 'reversed') {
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

async function loadActiveSettlementOrderMap(businessId: string) {
  const settlements = await Settlement.find({ business: businessId })
    .sort({ createdAt: -1 })
    .lean();
  return summarizeSettlementsForBusiness(settlements);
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
  const [commissionConfig, activeSettings] = await Promise.all([
    resolveCommissionAndPayoutConfig(business),
    resolveActivePlatformSettings(),
  ]);

  const [allOrders, settlementState] = await Promise.all([
    Order.find({ business: bizId })
      .sort({ createdAt: -1 })
      .select(
        '_id orderNumber customerName items subtotal discount taxAmount deliveryFee refundedAmount totalAmount deliveryType paymentMethod paymentStatus paymentReference paymentConfirmedAt deliveredAt orderStatus financialSnapshot refunds refundRequest settlementId settlementStatus createdAt'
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
      enabled: commissionConfig.commissionEnabled,
      ratePercent: commissionConfig.commissionRatePercent,
      source: commissionConfig.commissionSource,
      basis: commissionConfig.commissionBasis,
      roundingMode: commissionConfig.roundingMode,
      refundPolicy: commissionConfig.commissionRefundPolicy,
      providerSettlementMode: commissionConfig.providerSettlementMode,
      razorpayRouteEnabled: commissionConfig.razorpayRouteEnabled,
      statusMessage: !commissionConfig.commissionEnabled
        ? 'Platform commission is currently disabled (0% applied).'
        : commissionConfig.providerSettlementMode === 'razorpay_route'
          ? 'Razorpay Route split mode enabled — commission is handled directly via provider transfers.'
          : commissionConfig.commissionConfigured
            ? `${commissionConfig.commissionRatePercent}% platform commission (${commissionConfig.commissionSource.replace('_', ' ')})`
            : 'Commission rule pending configuration (no rate assumed).',
    },
    payoutConfig: {
      providerConfigured: commissionConfig.payoutProviderConfigured,
      providerName: commissionConfig.payoutProviderName || null,
      methodStatus: business.settlementConfig?.payoutMethodStatus || 'not_configured',
      linkedAccountStatus: business.settlementConfig?.linkedAccountStatus || 'not_configured',
      scheduleLabel: business.settlementConfig?.scheduleLabel || 'Admin Managed Settlement',
      statusMessage: commissionConfig.payoutProviderConfigured
        ? `Connected to ${commissionConfig.payoutProviderName || 'payout provider'}`
        : 'Automated bank/UPI payout integration is pending configuration. Balances show verified payable ledger amounts.',
    },
    settlementEligibility: computeMerchantSettlementEligibilitySnapshot({
      business,
      settings: activeSettings,
      orders: allOrders,
      commissionConfig,
      orderMap: settlementState.orderMap,
    }),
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
  pending: ['under_review', 'eligible', 'approved', 'on_hold', 'rejected', 'processing', 'failed'],
  under_review: ['approved', 'eligible', 'on_hold', 'rejected', 'failed'],
  eligible: ['under_review', 'approved', 'on_hold', 'rejected', 'processing', 'failed'],
  approved: ['processing', 'on_hold', 'rejected', 'failed'],
  on_hold: ['under_review', 'eligible', 'approved', 'rejected', 'failed'],
  processing: ['completed', 'failed', 'on_hold'],
  completed: ['reversed'],
  failed: [],
  rejected: [],
  reversed: [],
};

const OPEN_REFUND_REQUEST_STATUSES = new Set([
  'Pending',
  'Under Review',
  'Approved',
  'Processing',
  'Initiated',
]);

function orderHasPendingFinancialAdjustment(order: any): boolean {
  if (order?.financialSnapshot?.commissionStatus === 'pending_decision') {
    return true;
  }
  const refunds: any[] = Array.isArray(order?.refunds) ? order.refunds : [];
  if (refunds.some((r: any) => OPEN_REFUND_REQUEST_STATUSES.has(String(r?.status || '')))) {
    return true;
  }
  if (
    order?.refundRequest?.status &&
    OPEN_REFUND_REQUEST_STATUSES.has(String(order.refundRequest.status))
  ) {
    return true;
  }
  return false;
}

export function sanitizeSettlementConfigForViewer(cfg: any) {
  const s = cfg || {};
  const rawLinkedId = typeof s.linkedAccountId === 'string' ? s.linkedAccountId.trim() : '';
  const maskedLinkedId =
    rawLinkedId.length > 6
      ? `${rawLinkedId.slice(0, 4)}***${rawLinkedId.slice(-4)}`
      : rawLinkedId
        ? 'acc_***'
        : '';
  const rawMaskedAcc = typeof s.maskedAccountNumber === 'string' ? s.maskedAccountNumber.trim() : '';
  const safeMaskedAcc =
    rawMaskedAcc.length > 4 ? `XXXX${rawMaskedAcc.slice(-4)}` : rawMaskedAcc ? `XXXX${rawMaskedAcc}` : '';

  return {
    scheduleLabel: s.scheduleLabel || 'Manual Admin Settlement',
    minimumPayoutAmount: Number(s.minimumPayoutAmount || 0),
    settlementFrequency: s.settlementFrequency || 'inherit',
    holdPeriodDays: typeof s.holdPeriodDays === 'number' ? s.holdPeriodDays : null,
    payoutMethodStatus: s.payoutMethodStatus || 'not_configured',
    payoutAccountSummary: s.payoutAccountSummary || '',
    accountHolderName: s.accountHolderName || '',
    maskedAccountNumber: safeMaskedAcc,
    bankName: s.bankName || '',
    hasLinkedAccount: Boolean(rawLinkedId),
    linkedAccountMasked: maskedLinkedId,
    linkedAccountStatus: s.linkedAccountStatus || 'not_configured',
    routeEligible: Boolean(s.routeEligible && rawLinkedId && s.linkedAccountStatus === 'verified'),
  };
}

function normalizePlatformSettlementPolicy(settings: any): IPlatformSettlementConfig {
  const sc = settings?.settlementConfig || {};
  const validFreqs = ['manual', 'daily', 'weekly', 'biweekly', 'monthly'];
  const validModes = ['disabled', 'mock', 'razorpay_route'];
  return {
    configured: Boolean(sc.configured),
    minSettlementAmount:
      typeof sc.minSettlementAmount === 'number' && Number.isFinite(sc.minSettlementAmount)
        ? sc.minSettlementAmount
        : null,
    settlementFrequency: validFreqs.includes(sc.settlementFrequency)
      ? (sc.settlementFrequency as SettlementFrequencyType)
      : null,
    requireOrderCompleted: Boolean(sc.requireOrderCompleted),
    refundHoldDays:
      typeof sc.refundHoldDays === 'number' && Number.isFinite(sc.refundHoldDays)
        ? sc.refundHoldDays
        : null,
    requireMerchantVerified: Boolean(sc.requireMerchantVerified),
    requireSettlementAccountVerified: Boolean(sc.requireSettlementAccountVerified),
    settlementProviderMode: validModes.includes(sc.settlementProviderMode)
      ? (sc.settlementProviderMode as SettlementProviderMode)
      : 'disabled',
    razorpayRouteApproved: Boolean(sc.razorpayRouteApproved),
    updatedBy: sc.updatedBy || '',
    updatedAt: sc.updatedAt || null,
  };
}

function computeExpectedSettlementDate(
  frequency: SettlementFrequencyType | null | undefined,
  policyConfigured: boolean,
  accountVerified: boolean
): string | null {
  if (!policyConfigured || !accountVerified || !frequency || frequency === 'manual') {
    return null;
  }
  const now = new Date();
  const next = new Date(now.getTime());
  if (frequency === 'daily') next.setUTCDate(next.getUTCDate() + 1);
  else if (frequency === 'weekly') next.setUTCDate(next.getUTCDate() + 7);
  else if (frequency === 'biweekly') next.setUTCDate(next.getUTCDate() + 14);
  else if (frequency === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1);
  return next.toISOString();
}

export function computeMerchantSettlementEligibilitySnapshot(params: {
  business: any;
  settings: any;
  orders: any[];
  commissionConfig: ResolvedCommissionRule;
  orderMap: Map<string, { settlementId: string; status: string }>;
}) {
  const { business, settings, orders, commissionConfig, orderMap } = params;
  const policy = normalizePlatformSettlementPolicy(settings);
  const bizSafeCfg = sanitizeSettlementConfigForViewer(business?.settlementConfig);
  const payoutStatus = getPayoutProviderConfigStatus({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });

  const missingRules: string[] = [];
  if (!policy.configured) {
    missingRules.push('Platform settlement policy rules are not configured yet');
  }
  if (!payoutStatus.configured) {
    missingRules.push(payoutStatus.message);
  }

  const bizFreqRaw = business?.settlementConfig?.settlementFrequency;
  const effectiveFreq: SettlementFrequencyType | null =
    bizFreqRaw && bizFreqRaw !== 'inherit'
      ? (bizFreqRaw as SettlementFrequencyType)
      : policy.settlementFrequency;

  const effectiveHoldDays =
    typeof business?.settlementConfig?.holdPeriodDays === 'number'
      ? business.settlementConfig.holdPeriodDays
      : policy.refundHoldDays ?? 0;

  const platformMin = policy.minSettlementAmount ?? 0;
  const bizMin = bizSafeCfg.minimumPayoutAmount ?? 0;
  const effectiveMinAmount =
    policy.minSettlementAmount === null && bizMin <= 0 ? null : Math.max(platformMin, bizMin);

  const merchantVerified = String(business?.status || '') === 'active' && !business?.isDeleted;
  const settlementAccountVerified = bizSafeCfg.payoutMethodStatus === 'verified';
  const linkedAccountVerified =
    policy.settlementProviderMode !== 'razorpay_route' || bizSafeCfg.routeEligible;

  let eligiblePayablePaise = 0;
  let eligibleOrdersCount = 0;
  let incompleteOrdersBlockedCount = 0;
  let holdPeriodBlockedCount = 0;
  let pendingAdjustmentsBlockedCount = 0;
  let pendingAdjustmentsPaise = 0;
  const nowMs = Date.now();
  const holdMs = Math.max(0, Number(effectiveHoldDays || 0)) * 86400 * 1000;

  for (const ord of orders) {
    const oid = String(ord._id);
    if (orderMap.has(oid) || ord.settlementId) continue;
    const bd = computeOrderEarningsBreakdown(ord, commissionConfig);
    if (!bd.isCollected && bd.refundAmount <= 0) continue;
    if (bd.netMerchantEarnings <= 0) continue;

    const netP = toPaise(bd.netMerchantEarnings);
    if (orderHasPendingFinancialAdjustment(ord)) {
      pendingAdjustmentsBlockedCount += 1;
      pendingAdjustmentsPaise += netP;
      continue;
    }
    if (policy.requireOrderCompleted && String(ord.orderStatus || '') !== 'Completed') {
      incompleteOrdersBlockedCount += 1;
      continue;
    }
    if (holdMs > 0) {
      const anchor = new Date(
        ord.deliveredAt || ord.paymentConfirmedAt || ord.createdAt || nowMs
      ).getTime();
      if (nowMs - anchor < holdMs) {
        holdPeriodBlockedCount += 1;
        continue;
      }
    }
    eligiblePayablePaise += netP;
    eligibleOrdersCount += 1;
  }

  const eligibleAmount = fromPaise(eligiblePayablePaise);
  const meetsMinimumThreshold =
    effectiveMinAmount === null ? eligibleAmount > 0 : eligibleAmount >= effectiveMinAmount;

  const blockingReasons: string[] = [];
  if (policy.requireMerchantVerified && !merchantVerified) {
    blockingReasons.push(`Merchant store status is "${business?.status || 'pending'}" (must be active).`);
  }
  if (policy.requireSettlementAccountVerified && !settlementAccountVerified) {
    blockingReasons.push('Merchant settlement account details are not verified.');
  }
  if (policy.settlementProviderMode === 'razorpay_route' && !bizSafeCfg.routeEligible) {
    blockingReasons.push('Merchant Razorpay Route linked account is not verified/configured.');
  }
  if (effectiveMinAmount !== null && eligibleAmount < effectiveMinAmount) {
    blockingReasons.push(
      `Eligible balance ₹${eligibleAmount.toFixed(2)} is below minimum threshold ₹${effectiveMinAmount.toFixed(2)}.`
    );
  }
  if (eligibleOrdersCount === 0) {
    blockingReasons.push('No unsettled orders currently clear completion, hold, and refund checks.');
  }

  return {
    configured: policy.configured,
    configurationRequired: !policy.configured,
    missingRules,
    providerStatus: payoutStatus,
    settlementFrequency: effectiveFreq,
    minimumSettlementAmount: effectiveMinAmount,
    requireOrderCompleted: policy.requireOrderCompleted,
    refundHoldDays: effectiveHoldDays > 0 ? effectiveHoldDays : policy.refundHoldDays,
    requireMerchantVerified: policy.requireMerchantVerified,
    requireSettlementAccountVerified: policy.requireSettlementAccountVerified,
    merchantVerified,
    settlementAccountVerified,
    linkedAccountVerified,
    accountSummary: bizSafeCfg,
    eligibleOrdersCount,
    eligibleAmount,
    meetsMinimumThreshold,
    incompleteOrdersBlockedCount,
    holdPeriodBlockedCount,
    pendingAdjustmentsBlockedCount,
    pendingAdjustmentsAmount: fromPaise(pendingAdjustmentsPaise),
    expectedSettlementDate: computeExpectedSettlementDate(
      effectiveFreq,
      policy.configured,
      settlementAccountVerified
    ),
    isEligibleNow:
      eligibleOrdersCount > 0 &&
      meetsMinimumThreshold &&
      (!policy.requireMerchantVerified || merchantVerified) &&
      (!policy.requireSettlementAccountVerified || settlementAccountVerified) &&
      (policy.settlementProviderMode !== 'razorpay_route' || bizSafeCfg.routeEligible),
    blockingReasons,
  };
}

async function sendSettlementNotificationOnce(params: {
  dedupKey: string;
  userId: string;
  title: string;
  message: string;
  relatedId: string;
}) {
  if (!params.userId || !params.relatedId) return;
  try {
    const existing = await Notification.findOne({
      user: String(params.userId),
      relatedId: String(params.relatedId),
      type: params.dedupKey,
    }).lean();
    if (existing) return;
    await Notification.create({
      user: String(params.userId),
      title: params.title,
      message: params.message,
      type: params.dedupKey,
      relatedId: String(params.relatedId),
      isRead: false,
    });
  } catch (err) {
    console.error('Failed to dispatch settlement notification:', err);
  }
}

async function notifyAdminsSettlementAlertOnce(params: {
  dedupKey: string;
  title: string;
  message: string;
  relatedId: string;
}) {
  try {
    const admins = await User.find({ role: { $in: ['admin', 'superadmin'] } })
      .select('_id')
      .limit(20)
      .lean();
    await Promise.all(
      admins.map((adm: any) =>
        sendSettlementNotificationOnce({
          dedupKey: params.dedupKey,
          userId: String(adm._id),
          title: params.title,
          message: params.message,
          relatedId: params.relatedId,
        })
      )
    );
  } catch (err) {
    console.error('Failed to notify admins about settlement alert:', err);
  }
}

export async function createAdminSettlementBatch(params: {
  businessId: unknown;
  orderIds?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  deductions?: unknown;
  notes?: unknown;
  initialStatus?: unknown;
  idempotencyKey?: unknown;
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

  const cleanIdempotencyKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim().slice(0, 140)
      : undefined;

  if (cleanIdempotencyKey) {
    const existingByKey = await Settlement.findOne({ idempotencyKey: cleanIdempotencyKey });
    if (existingByKey) {
      return existingByKey;
    }
  }

  const business = await Business.findById(params.businessId.trim());
  if (!business || business.isDeleted) {
    throw new EarningsError(404, 'Business not found.');
  }

  const bizId = String(business._id);
  const [commissionRule, activeSettings] = await Promise.all([
    resolveCommissionAndPayoutConfig(business),
    resolveActivePlatformSettings(),
  ]);
  const policy = normalizePlatformSettlementPolicy(activeSettings);

  if (policy.requireMerchantVerified && String(business.status) !== 'active') {
    throw new EarningsError(
      400,
      `Merchant store status "${business.status}" does not meet verified settlement eligibility requirements.`
    );
  }
  if (
    policy.requireSettlementAccountVerified &&
    business.settlementConfig?.payoutMethodStatus !== 'verified'
  ) {
    throw new EarningsError(
      400,
      'Merchant settlement account must be verified before creating settlement batches under active platform policy.'
    );
  }

  const initialStatusRaw =
    typeof params.initialStatus === 'string' && params.initialStatus.trim()
      ? params.initialStatus.trim().toLowerCase()
      : 'pending';
  if (
    !['pending', 'under_review', 'eligible', 'approved', 'processing'].includes(initialStatusRaw)
  ) {
    throw new EarningsError(
      400,
      'Initial settlement status must be pending, under_review, eligible, approved, or processing. Completion requires verified confirmation.'
    );
  }
  const initialStatus = initialStatusRaw as SettlementStatus;

  const existingActiveSettlements = await Settlement.find({
    business: bizId,
    status: { $nin: ['failed', 'rejected', 'reversed'] },
  })
    .select('orderIds commissionRecordIds')
    .lean();

  const claimedOrderIds = new Set<string>();
  const claimedCommissionRecordIds = new Set<string>();
  for (const s of existingActiveSettlements) {
    for (const oid of s.orderIds || []) {
      claimedOrderIds.add(String(oid));
    }
    for (const cid of (s as any).commissionRecordIds || []) {
      claimedCommissionRecordIds.add(String(cid));
    }
  }

  const orderFilter: Record<string, any> = {
    business: bizId,
    paymentStatus: { $in: ['paid', 'refunded'] },
    orderStatus: { $nin: ['Cancelled', 'Rejected'] },
  };

  const explicitOrderIdsRequested = Array.isArray(params.orderIds) && params.orderIds.length > 0;
  if (explicitOrderIdsRequested) {
    const cleanIds = Array.from(new Set((params.orderIds as unknown[]).map(String)));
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
  const effectiveHoldDays =
    typeof business.settlementConfig?.holdPeriodDays === 'number'
      ? business.settlementConfig.holdPeriodDays
      : policy.refundHoldDays ?? 0;
  const holdMs = Math.max(0, Number(effectiveHoldDays || 0)) * 86400 * 1000;
  const nowMs = Date.now();

  const eligibleBreakdowns: OrderEarningsBreakdown[] = [];
  for (const ord of candidateOrders) {
    const oid = String(ord._id);
    if (claimedOrderIds.has(oid) || ord.settlementId) {
      if (explicitOrderIdsRequested) {
        throw new EarningsError(
          409,
          `Order ${oid} is already locked in an active or completed settlement.`
        );
      }
      continue;
    }

    if (orderHasPendingFinancialAdjustment(ord)) {
      if (explicitOrderIdsRequested) {
        throw new EarningsError(
          409,
          `Order ${ord.orderNumber || oid} has a pending refund or commission adjustment decision.`
        );
      }
      continue;
    }

    if (policy.requireOrderCompleted && String(ord.orderStatus) !== 'Completed') {
      if (explicitOrderIdsRequested) {
        throw new EarningsError(
          400,
          `Order ${ord.orderNumber || oid} is "${ord.orderStatus}" and does not satisfy the Completed order requirement.`
        );
      }
      continue;
    }

    if (holdMs > 0) {
      const anchor = new Date(
        (ord as any).deliveredAt || (ord as any).paymentConfirmedAt || ord.createdAt || nowMs
      ).getTime();
      if (nowMs - anchor < holdMs) {
        if (explicitOrderIdsRequested) {
          throw new EarningsError(
            400,
            `Order ${ord.orderNumber || oid} is still within the ${effectiveHoldDays}-day settlement hold window.`
          );
        }
        continue;
      }
    }

    const bd = computeOrderEarningsBreakdown(ord, commissionRule);
    if (bd.netMerchantEarnings > 0) {
      eligibleBreakdowns.push(bd);
    }
  }

  if (eligibleBreakdowns.length === 0) {
    if (cleanIdempotencyKey) {
      const concurrentDup = await Settlement.findOne({ idempotencyKey: cleanIdempotencyKey });
      if (concurrentDup) return concurrentDup;
    }
    throw new EarningsError(
      400,
      'No unsettled eligible paid orders found for settlement creation.'
    );
  }

  const orderIds = eligibleBreakdowns.map(bd => bd.orderId);

  // Pull verified CommissionRecord ledger entries associated with these orders
  const ledgerRows = await CommissionRecord.find({
    orderId: { $in: orderIds },
  }).lean();
  const commissionRecordIds: string[] = [];
  let ledgerCommissionAdjPaise = 0;

  for (const lr of ledgerRows) {
    const cid = String(lr._id);
    if (claimedCommissionRecordIds.has(cid)) {
      throw new EarningsError(
        409,
        `Commission ledger entry ${lr.ledgerNumber || cid} has already been settled.`
      );
    }
    commissionRecordIds.push(cid);
    if (lr.entryType === 'refund_adjustment' || lr.entryType === 'cancellation_adjustment') {
      ledgerCommissionAdjPaise += Math.abs(Math.min(0, toPaise(lr.platformCommissionAmount)));
    }
  }

  let grossPaise = 0;
  let refundPaise = 0;
  let commPaise = 0;
  let orderDedPaise = 0;
  let fallbackCommAdjPaise = 0;
  const orderReferences: ISettlementOrderRef[] = [];

  for (const bd of eligibleBreakdowns) {
    grossPaise += toPaise(bd.grossEligibleSales);
    refundPaise += toPaise(bd.refundAmount);
    commPaise += toPaise(bd.platformCommission);
    orderDedPaise += toPaise(bd.otherDeductions);
    fallbackCommAdjPaise += toPaise(bd.commissionAdjustment || 0);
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

  const effectiveMinThreshold = Math.max(
    policy.configured && policy.minSettlementAmount ? policy.minSettlementAmount : 0,
    Number(business.settlementConfig?.minimumPayoutAmount || 0)
  );
  if (effectiveMinThreshold > 0 && fromPaise(netSettlementPaise) < effectiveMinThreshold) {
    throw new EarningsError(
      400,
      `Net settlement amount ₹${fromPaise(netSettlementPaise).toFixed(2)} is below minimum configured threshold of ₹${effectiveMinThreshold.toFixed(2)}.`
    );
  }

  const payoutStatus = getPayoutProviderConfigStatus({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });
  const providerMode: 'internal_ledger' | 'mock_payout' | 'razorpay_route' =
    payoutStatus.mode === 'razorpay_route' && payoutStatus.configured
      ? 'razorpay_route'
      : payoutStatus.mode === 'mock'
        ? 'mock_payout'
        : 'internal_ledger';

  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.floor(100000 + Math.random() * 900000);
  const settlementNumber = `STL-${stamp}-${rand}`;
  const now = new Date();
  const netAmountRupees = fromPaise(netSettlementPaise);

  let settlement: any;
  try {
    settlement = await Settlement.create({
      settlementNumber,
      business: bizId,
      businessName: business.name,
      periodStart: periodStart || eligibleBreakdowns[0].orderDate,
      periodEnd: periodEnd || eligibleBreakdowns[eligibleBreakdowns.length - 1].orderDate,
      currency: 'INR',
      orderIds,
      commissionRecordIds,
      orderReferences,
      grossEligibleSales: fromPaise(grossPaise),
      refundsAndReversals: fromPaise(refundPaise),
      platformCommission: fromPaise(commPaise),
      commissionAdjustmentAmount: fromPaise(Math.max(ledgerCommissionAdjPaise, fallbackCommAdjPaise)),
      otherDeductions: fromPaise(totalDedPaise),
      deductionDetails,
      netSettlementAmount: netAmountRupees,
      commissionConfigured: commissionRule.commissionConfigured,
      commissionRatePercent: commissionRule.commissionRatePercent,
      status: initialStatus,
      providerMode,
      payoutProviderStatus:
        providerMode === 'razorpay_route' || commissionRule.payoutProviderConfigured
          ? 'gateway_verified'
          : 'not_configured',
      payoutReference: '',
      providerPayoutId: '',
      providerTransferStatus: '',
      ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
      initiatedBy: params.actorId,
      initiatedAt: now,
      ...(initialStatus === 'approved' ? { approvedBy: params.actorId, approvedAt: now } : {}),
      notes: typeof params.notes === 'string' ? params.notes.trim().slice(0, 500) : '',
      reconciliation: {
        status: providerMode === 'internal_ledger' ? 'not_applicable' : 'unreconciled',
        expectedAmount: netAmountRupees,
        providerReportedAmount: null,
        discrepancyAmount: 0,
        lastCheckedAt: null,
        notes: '',
        history: [],
      },
      version: 0,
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
  } catch (err: any) {
    if (err?.code === 11000 && cleanIdempotencyKey) {
      const dup = await Settlement.findOne({ idempotencyKey: cleanIdempotencyKey });
      if (dup) return dup;
    }
    throw err;
  }

  // Atomic conditional claim on candidate orders prevents concurrent settlement race conditions
  const claimResult = await Order.updateMany(
    {
      _id: { $in: orderIds },
      $or: [{ settlementId: null }, { settlementId: { $exists: false } }],
    },
    {
      $set: {
        settlementId: String(settlement._id),
        settlementStatus: initialStatus,
      },
    }
  );

  if (claimResult.matchedCount !== orderIds.length) {
    await Order.updateMany(
      { _id: { $in: orderIds }, settlementId: String(settlement._id) },
      { $set: { settlementId: null, settlementStatus: 'unsettled' } }
    );
    await Settlement.deleteOne({ _id: settlement._id });
    if (cleanIdempotencyKey) {
      const concurrentDup = await Settlement.findOne({ idempotencyKey: cleanIdempotencyKey });
      if (concurrentDup) return concurrentDup;
    }
    throw new EarningsError(
      409,
      'One or more orders were claimed concurrently by another settlement batch. Please refresh.'
    );
  }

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
      providerMode,
    },
  });

  await sendSettlementNotificationOnce({
    dedupKey: 'settlement.created',
    userId: String(business.owner),
    title: `Settlement Created: ${settlementNumber}`,
    message: `A settlement batch (${settlementNumber}) for ₹${netAmountRupees.toFixed(2)} across ${orderIds.length} order(s) is ${initialStatus}.`,
    relatedId: String(settlement._id),
  });

  return settlement;
}

export async function updateAdminSettlementStatus(params: {
  settlementId: string;
  targetStatus: unknown;
  confirmed?: unknown;
  payoutReference?: unknown;
  reason?: unknown;
  verifiedProviderConfirmation?: boolean;
  trustedWebhookSystem?: boolean;
  providerReportedAmountPaise?: number | null;
  providerPayoutId?: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
}) {
  const isTrustedWebhook =
    params.trustedWebhookSystem === true &&
    params.actorRole === 'system' &&
    params.actorId === 'gateway_webhook';
  if (!isTrustedWebhook && !isAdminRole(params.actorRole)) {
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

  const activeSettings = await resolveActivePlatformSettings();
  const policy = normalizePlatformSettlementPolicy(activeSettings);

  const cleanRef =
    typeof params.payoutReference === 'string' ? params.payoutReference.trim().slice(0, 120) : '';
  const cleanReason =
    typeof params.reason === 'string' ? params.reason.trim().slice(0, 300) : '';

  if (target === 'completed') {
    const providerManaged =
      policy.settlementProviderMode !== 'disabled' ||
      (settlement as any).providerMode !== 'internal_ledger';
    if (providerManaged && params.verifiedProviderConfirmation !== true) {
      throw new EarningsError(
        400,
        'Cannot manually mark a provider-managed settlement as successful without verified provider payout confirmation.'
      );
    }
    if (params.confirmed !== true || cleanRef.length < 3) {
      throw new EarningsError(
        400,
        'Marking a settlement completed requires explicit confirmation (confirmed: true) and a verified payout/UTR reference (>= 3 chars).'
      );
    }
  }

  if (['failed', 'rejected', 'reversed', 'on_hold'].includes(target) && cleanReason.length < 3) {
    throw new EarningsError(
      400,
      `A reason (>= 3 characters) is required when marking a settlement "${target}".`
    );
  }

  const now = new Date();
  const setUpdates: Record<string, any> = {
    status: target,
  };
  if (cleanRef) {
    setUpdates.payoutReference = cleanRef;
  }
  if (params.providerPayoutId) {
    setUpdates.providerPayoutId = params.providerPayoutId;
  }
  if (target === 'approved') {
    setUpdates.approvedBy = params.actorId;
    setUpdates.approvedAt = now;
  } else if (target === 'processing') {
    setUpdates.processedAt = now;
  } else if (target === 'completed') {
    setUpdates.completedBy = params.actorId;
    setUpdates.completedAt = now;
    setUpdates.processedAt = (settlement as any).processedAt || now;
    if (params.verifiedProviderConfirmation) {
      setUpdates.payoutProviderStatus = 'gateway_verified';
      setUpdates.providerTransferStatus = 'processed';
      setUpdates['reconciliation.status'] = 'matched';
      setUpdates['reconciliation.providerReportedAmount'] =
        typeof params.providerReportedAmountPaise === 'number'
          ? fromPaise(params.providerReportedAmountPaise)
          : settlement.netSettlementAmount;
      setUpdates['reconciliation.discrepancyAmount'] = 0;
      setUpdates['reconciliation.lastCheckedAt'] = now;
    } else if (settlement.payoutProviderStatus === 'not_configured') {
      setUpdates.payoutProviderStatus = 'manual_reference_only';
    }
  } else if (target === 'failed') {
    setUpdates.failureReason = cleanReason;
    setUpdates.providerTransferStatus = params.verifiedProviderConfirmation
      ? 'failed'
      : (settlement as any).providerTransferStatus || '';
    if (params.verifiedProviderConfirmation) {
      setUpdates['reconciliation.status'] = 'failed_at_provider';
      setUpdates['reconciliation.lastCheckedAt'] = now;
    }
  } else if (target === 'rejected') {
    setUpdates.rejectedBy = params.actorId;
    setUpdates.rejectedAt = now;
    setUpdates.rejectionReason = cleanReason;
  } else if (target === 'on_hold') {
    setUpdates.holdReason = cleanReason;
  } else if (target === 'reversed') {
    setUpdates.reversalReason = cleanReason;
    setUpdates.providerTransferStatus = 'reversed';
    setUpdates['reconciliation.status'] = 'reversed_at_provider';
    setUpdates['reconciliation.lastCheckedAt'] = now;
  }

  const currentVersion = Number((settlement as any).version || 0);
  const updated = await Settlement.findOneAndUpdate(
    {
      _id: settlement._id,
      status: current,
      $or: [{ version: currentVersion }, { version: { $exists: false } }],
    },
    {
      $set: setUpdates,
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          previousStatus: current,
          newStatus: target,
          actor: params.actorId,
          actorRole: params.actorRole,
          reference: cleanRef || params.providerPayoutId || '',
          reason: cleanReason || `Transitioned to ${target}`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    throw new EarningsError(
      409,
      'Settlement was concurrently updated by another action. Please refresh and retry.'
    );
  }

  // Release orders back to unsettled if settlement failed, rejected, or reversed
  if (target === 'failed' || target === 'rejected' || target === 'reversed') {
    await Order.updateMany(
      { _id: { $in: updated.orderIds }, settlementId: String(updated._id) },
      {
        $set: {
          settlementId: null,
          settlementStatus: 'unsettled',
        },
      }
    );
  } else {
    await Order.updateMany(
      { _id: { $in: updated.orderIds }, settlementId: String(updated._id) },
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
    targetId: String(updated.business),
    details: {
      settlementId: String(updated._id),
      settlementNumber: updated.settlementNumber,
      previousStatus: current,
      newStatus: target,
      payoutReference: cleanRef,
      reason: cleanReason,
    },
  });

  const bizDoc: any = await Business.findById(updated.business).select('owner name').lean();
  if (bizDoc?.owner && ['approved', 'processing', 'completed', 'failed', 'rejected', 'on_hold', 'reversed'].includes(target)) {
    const labelMap: Record<string, string> = {
      approved: 'Approved',
      processing: 'Payout Processing',
      completed: 'Payout Successful',
      failed: 'Payout Failed',
      rejected: 'Settlement Rejected',
      on_hold: 'Placed On Hold',
      reversed: 'Settlement Reversed',
    };
    await sendSettlementNotificationOnce({
      dedupKey: `settlement.${target}`,
      userId: String(bizDoc.owner),
      title: `Settlement ${labelMap[target] || target}: ${updated.settlementNumber}`,
      message:
        target === 'completed'
          ? `Your settlement ${updated.settlementNumber} of ₹${Number(updated.netSettlementAmount).toFixed(2)} succeeded (Ref: ${updated.payoutReference}).`
          : target === 'failed'
            ? `Payout for settlement ${updated.settlementNumber} failed: ${cleanReason}. Orders have been released to your available balance.`
            : target === 'on_hold'
              ? `Settlement ${updated.settlementNumber} requires verification/hold review: ${cleanReason}.`
              : `Settlement ${updated.settlementNumber} (₹${Number(updated.netSettlementAmount).toFixed(2)}) is now ${target}.${cleanReason ? ` Reason: ${cleanReason}` : ''}`,
      relatedId: String(updated._id),
    });
  }

  if (target === 'failed') {
    await notifyAdminsSettlementAlertOnce({
      dedupKey: `admin.settlement.failed`,
      title: `Merchant Payout Failed: ${updated.settlementNumber}`,
      message: `Settlement ${updated.settlementNumber} for ${updated.businessName} (₹${Number(updated.netSettlementAmount).toFixed(2)}) failed: ${cleanReason}`,
      relatedId: String(updated._id),
    });
  }

  return updated;
}

// ─── Section 7: Immutable Commission Ledger & Verified Payment/Refund Hooks ───

export interface RecordCommissionOptions {
  actorId?: string;
  actorRole?: string;
  providerEventId?: string;
  providerSettlementMode?: 'internal_ledger' | 'razorpay_route';
}

export interface RecordRefundCommissionAdjustmentInput {
  order: any;
  refundTranchePaise: number;
  totalRefundedAfterPaise: number;
  refundReference?: string;
  actorId?: string;
  actorRole?: string;
  reason?: string;
  isCancellation?: boolean;
}

function makeLedgerNumber(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

export function buildNeutralFallbackConfig(settings: any): ResolvedCommissionRule {
  const basis: CommissionCalculationBasis =
    settings?.commissionBasis === 'product_subtotal_after_discount' ||
    settings?.commissionBasis === 'subtotal_minus_discount_plus_tax'
      ? settings.commissionBasis
      : 'order_total';
  const roundingMode: CommissionRoundingMode =
    settings?.commissionRoundingMode === 'floor' || settings?.commissionRoundingMode === 'ceil'
      ? settings.commissionRoundingMode
      : 'half_up';
  const refundPolicy: CommissionRefundPolicy =
    settings?.commissionRefundPolicy === 'full_refund_only' ||
    settings?.commissionRefundPolicy === 'no_reversal' ||
    settings?.commissionRefundPolicy === 'pending_decision'
      ? settings.commissionRefundPolicy
      : 'proportional_reversal';
  const payoutProviderConfigured = Boolean(settings?.payoutProviderConfigured);
  const payoutProviderName = String(settings?.payoutProviderName || '').trim();
  const razorpayRouteEnabled = Boolean(
    settings?.razorpayRouteEnabled &&
      payoutProviderConfigured &&
      payoutProviderName.toLowerCase().includes('route')
  );
  return {
    commissionConfigured:
      typeof settings?.defaultCommissionRate === 'number' &&
      Number.isFinite(settings.defaultCommissionRate),
    commissionEnabled: settings?.commissionEnabled !== false,
    commissionRatePercent:
      typeof settings?.defaultCommissionRate === 'number' ? settings.defaultCommissionRate : null,
    commissionSource:
      settings?.commissionEnabled === false
        ? 'disabled'
        : typeof settings?.defaultCommissionRate === 'number'
          ? 'platform_default'
          : 'unconfigured',
    commissionBasis: basis,
    roundingMode,
    currency: 'INR',
    commissionRefundPolicy: refundPolicy,
    effectiveFrom: settings?.commissionEffectiveFrom ? new Date(settings.commissionEffectiveFrom) : null,
    scheduledCommissionConfig: settings?.scheduledCommissionConfig || null,
    razorpayRouteEnabled,
    providerSettlementMode: razorpayRouteEnabled ? 'razorpay_route' : 'internal_ledger',
    categoryName: '',
    payoutProviderConfigured,
    payoutProviderName,
  };
}

export async function recordVerifiedOrderCommissionOnce(
  orderOrId: any,
  options: RecordCommissionOptions = {}
): Promise<{ record: any | null; created: boolean; skippedReason?: string }> {
  const orderId = typeof orderOrId === 'string' ? orderOrId : String(orderOrId?._id || '');
  if (!orderId) {
    return { record: null, created: false, skippedReason: 'missing_order_id' };
  }

  const order: any =
    typeof orderOrId === 'object' && orderOrId?.paymentStatus
      ? orderOrId
      : await Order.findById(orderId);

  if (!order) {
    return { record: null, created: false, skippedReason: 'order_not_found' };
  }

  // Strictly record commission only once verified payment capture is confirmed
  if (order.paymentStatus !== 'paid' && order.paymentStatus !== 'refunded') {
    return { record: null, created: false, skippedReason: `payment_status_${order.paymentStatus}` };
  }

  // Late captures after cancellation/rejection are flagged for refund and never count as earned commission
  if (order.orderStatus === 'Cancelled' || order.orderStatus === 'Rejected') {
    return { record: null, created: false, skippedReason: `order_status_${order.orderStatus}` };
  }

  const idempotencyKey = `comm:${String(order._id)}`;
  const existing = await CommissionRecord.findOne({ idempotencyKey });
  if (existing) {
    if (order.financialSnapshot && typeof order.financialSnapshot === 'object' && !order.financialSnapshot.ledgerRecordId) {
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            'financialSnapshot.ledgerRecordId': String(existing._id),
            'financialSnapshot.commissionStatus': existing.status,
          },
        }
      );
    }
    return { record: existing, created: false };
  }

  const business = await Business.findById(order.business || order.businessId).lean();
  const fallbackRule = await resolveCommissionAndPayoutConfig(business);
  const breakdown = computeOrderEarningsBreakdown(order, fallbackRule);
  const snap: any = order.financialSnapshot || {};

  const resolvedMode: 'internal_ledger' | 'razorpay_route' =
    options.providerSettlementMode ||
    snap.providerSettlementMode ||
    fallbackRule.providerSettlementMode ||
    'internal_ledger';

  const commissionEnabled = breakdown.commissionEnabled;
  const commissionConfigured = breakdown.commissionConfigured;
  const commissionRatePercent = breakdown.commissionRatePercent;
  const commissionSource = (breakdown.commissionSource || 'unconfigured') as
    | 'business_override'
    | 'category_rate'
    | 'platform_default'
    | 'unconfigured'
    | 'disabled';

  let status: CommissionLedgerStatus = 'recorded';
  if (resolvedMode === 'razorpay_route') {
    status = 'external_route';
  } else if (!commissionEnabled || commissionSource === 'disabled') {
    status = 'disabled';
  } else if (!commissionConfigured || commissionRatePercent === null || commissionSource === 'unconfigured') {
    status = 'pending_config';
  }

  const orderTotalPaise = Math.max(0, toPaise(Number(order.totalAmount || 0)));
  const eligibleBasePaise = Math.max(0, toPaise(breakdown.eligibleCommissionBase));
  const platformCommissionPaise =
    status === 'recorded' ? Math.max(0, toPaise(breakdown.grossPlatformCommission)) : 0;
  const effectiveMerchantEarningsPaise =
    status === 'external_route'
      ? Math.max(0, orderTotalPaise - Math.max(0, toPaise(breakdown.grossPlatformCommission)))
      : Math.max(0, orderTotalPaise - platformCommissionPaise);

  try {
    const record = await CommissionRecord.create({
      ledgerNumber: makeLedgerNumber('COM'),
      entryType: 'commission',
      status,
      idempotencyKey,
      orderId: String(order._id),
      orderNumber: String(order.orderNumber || order._id),
      businessId: String(order.business || order.businessId || ''),
      businessName: String(order.businessName || business?.name || 'Merchant'),
      categoryName: String(snap.categoryName || business?.category || ''),
      paymentMethod: String(order.paymentMethod || 'online'),
      paymentReference: String(order.paymentReference || order.paymentGateway?.providerPaymentId || ''),
      paymentStatus: 'paid',
      refundReference: '',
      commissionConfigured,
      commissionEnabled,
      commissionSource,
      commissionBasis: breakdown.commissionBasis,
      commissionRatePercent,
      roundingMode: snap.roundingMode || fallbackRule.roundingMode || 'half_up',
      commissionRefundPolicy: breakdown.commissionRefundPolicy,
      providerSettlementMode: resolvedMode,
      currency: 'INR',
      itemSubtotal: Number(order.subtotal || 0),
      discountAmount: Number(order.discount || 0),
      deliveryFee: Number(order.deliveryFee || 0),
      taxAmount: Number(order.taxAmount ?? snap.taxAmount ?? 0),
      grossOrderAmount: fromPaise(orderTotalPaise),
      eligibleCommissionBaseAmount: fromPaise(eligibleBasePaise),
      platformCommissionAmount: fromPaise(platformCommissionPaise),
      merchantGrossAmount: fromPaise(orderTotalPaise),
      merchantNetAmount: fromPaise(effectiveMerchantEarningsPaise),
      refundAmountAdjusted: 0,
      reason:
        status === 'external_route'
          ? 'Commission split handled via Razorpay Route; internal payout deduction skipped.'
          : status === 'pending_config'
            ? 'Payment captured while commission configuration is pending.'
            : status === 'disabled'
              ? 'Payment captured while platform commission is disabled.'
              : 'Commission recorded upon verified payment confirmation.',
      actor: String(options.actorId || 'system'),
      actorRole: String(options.actorRole || 'system'),
      calculatedAt: new Date(),
    });

    if (snap && typeof snap === 'object' && snap.capturedAt) {
      await Order.updateOne(
        { _id: order._id },
        {
          $set: {
            'financialSnapshot.commissionStatus': status,
            'financialSnapshot.ledgerRecordId': String(record._id),
          },
        }
      );
    } else {
      const createdSnap = buildOrderFinancialSnapshot({
        subtotal: Number(order.subtotal || 0),
        discount: Number(order.discount || 0),
        taxAmount: Number(order.taxAmount || 0),
        deliveryFee: Number(order.deliveryFee || 0),
        totalAmount: Number(order.totalAmount || 0),
        commissionRule: fallbackRule,
      });
      createdSnap.commissionStatus = status;
      createdSnap.ledgerRecordId = String(record._id);
      await Order.updateOne({ _id: order._id }, { $set: { financialSnapshot: createdSnap } });
    }

    return { record, created: true };
  } catch (err: any) {
    if (err?.code === 11000) {
      const dup = await CommissionRecord.findOne({ idempotencyKey });
      return { record: dup, created: false };
    }
    throw err;
  }
}

export async function recordVerifiedRefundCommissionAdjustmentOnce(
  input: RecordRefundCommissionAdjustmentInput
): Promise<{ record: any | null; created: boolean; skippedReason?: string }> {
  const { order } = input;
  if (!order?._id) {
    return { record: null, created: false, skippedReason: 'missing_order' };
  }

  const refundTranchePaise = Math.max(0, Math.round(Number(input.refundTranchePaise || 0)));
  if (refundTranchePaise <= 0) {
    return { record: null, created: false, skippedReason: 'zero_refund_tranche' };
  }

  // Strictly block adjustments on pending/failed/unverified payments
  if (order.paymentStatus !== 'refunded' && order.paymentStatus !== 'paid') {
    return { record: null, created: false, skippedReason: `payment_status_${order.paymentStatus}` };
  }

  const cleanRef = String(input.refundReference || '').trim();
  const keySuffix =
    cleanRef || `cum_${Math.max(0, Math.round(Number(input.totalRefundedAfterPaise || refundTranchePaise)))}`;
  const idempotencyKey = `adj:${String(order._id)}:${keySuffix}`;

  const existing = await CommissionRecord.findOne({ idempotencyKey });
  if (existing) {
    return { record: existing, created: false };
  }

  const baseRecord: any = await CommissionRecord.findOne({ idempotencyKey: `comm:${String(order._id)}` });
  const business = await Business.findById(order.business || order.businessId).lean();
  const fallbackRule = await resolveCommissionAndPayoutConfig(business);
  const breakdown = computeOrderEarningsBreakdown(order, fallbackRule);
  const snap: any = order.financialSnapshot || {};
  const resolvedMode: 'internal_ledger' | 'razorpay_route' =
    snap.providerSettlementMode || fallbackRule.providerSettlementMode || 'internal_ledger';

  const orderTotalPaise = Math.max(1, toPaise(Number(order.totalAmount || 0)));
  const origCommPaise = baseRecord
    ? Math.max(0, toPaise(Number(baseRecord.platformCommissionAmount || 0)))
    : !breakdown.commissionEnabled || resolvedMode === 'razorpay_route'
      ? 0
      : Math.max(0, toPaise(breakdown.grossPlatformCommission));

  const priorAdjustments = await CommissionRecord.find({
    orderId: String(order._id),
    entryType: { $in: ['refund_adjustment', 'cancellation_adjustment'] },
  }).lean();

  const alreadyReversedCommPaise = priorAdjustments.reduce(
    (sum: number, item: any) => sum + Math.abs(Math.min(0, toPaise(Number(item.platformCommissionAmount || 0)))),
    0
  );
  const remainingReversibleCommPaise = Math.max(0, origCommPaise - alreadyReversedCommPaise);

  const policy: CommissionRefundPolicy = breakdown.commissionRefundPolicy || 'proportional_reversal';
  const roundingMode: CommissionRoundingMode = snap.roundingMode || fallbackRule.roundingMode || 'half_up';
  const totalRefundedAfterPaise = Math.min(
    orderTotalPaise,
    Math.max(refundTranchePaise, Math.round(Number(input.totalRefundedAfterPaise || refundTranchePaise)))
  );

  let commissionReversalPaise = 0;
  let adjustmentStatus: CommissionLedgerStatus = 'recorded';

  if (resolvedMode === 'razorpay_route') {
    commissionReversalPaise = 0;
    adjustmentStatus = 'external_route';
  } else if (origCommPaise <= 0 || !breakdown.commissionEnabled) {
    commissionReversalPaise = 0;
    adjustmentStatus = !breakdown.commissionEnabled ? 'disabled' : 'recorded';
  } else if (policy === 'no_reversal') {
    commissionReversalPaise = 0;
    adjustmentStatus = 'recorded';
  } else if (policy === 'pending_decision') {
    commissionReversalPaise = 0;
    adjustmentStatus = 'pending_decision';
  } else if (policy === 'full_refund_only') {
    if (totalRefundedAfterPaise >= orderTotalPaise) {
      commissionReversalPaise = remainingReversibleCommPaise;
      adjustmentStatus = 'reversed';
    } else {
      commissionReversalPaise = 0;
      adjustmentStatus = 'adjusted';
    }
  } else {
    // proportional_reversal using cumulative precision to eliminate rounding drift across partial tranches
    const targetCumulativeReversalPaise =
      totalRefundedAfterPaise >= orderTotalPaise
        ? origCommPaise
        : roundCommissionPaise(origCommPaise, (totalRefundedAfterPaise * 100) / orderTotalPaise, roundingMode);
    commissionReversalPaise = Math.max(
      0,
      Math.min(remainingReversibleCommPaise, targetCumulativeReversalPaise - alreadyReversedCommPaise)
    );
    adjustmentStatus =
      alreadyReversedCommPaise + commissionReversalPaise >= origCommPaise && origCommPaise > 0
        ? 'reversed'
        : 'adjusted';
  }

  const merchantReductionPaise = Math.max(0, refundTranchePaise - commissionReversalPaise);

  try {
    const adjRecord = await CommissionRecord.create({
      ledgerNumber: makeLedgerNumber('CADJ'),
      entryType: input.isCancellation ? 'cancellation_adjustment' : 'refund_adjustment',
      status: adjustmentStatus,
      idempotencyKey,
      orderId: String(order._id),
      orderNumber: String(order.orderNumber || order._id),
      businessId: String(order.business || order.businessId || ''),
      businessName: String(order.businessName || business?.name || 'Merchant'),
      categoryName: String(snap.categoryName || business?.category || ''),
      paymentMethod: String(order.paymentMethod || 'online'),
      paymentReference: String(order.paymentReference || order.paymentGateway?.providerPaymentId || ''),
      paymentStatus: totalRefundedAfterPaise >= orderTotalPaise ? 'refunded' : 'paid',
      refundReference: cleanRef,
      commissionConfigured: breakdown.commissionConfigured,
      commissionEnabled: breakdown.commissionEnabled,
      commissionSource: (breakdown.commissionSource || 'unconfigured') as
        | 'business_override'
        | 'category_rate'
        | 'platform_default'
        | 'unconfigured'
        | 'disabled',
      commissionBasis: breakdown.commissionBasis,
      commissionRatePercent: breakdown.commissionRatePercent,
      roundingMode,
      commissionRefundPolicy: policy,
      providerSettlementMode: resolvedMode,
      currency: 'INR',
      itemSubtotal: Number(order.subtotal || 0),
      discountAmount: Number(order.discount || 0),
      deliveryFee: Number(order.deliveryFee || 0),
      taxAmount: Number(order.taxAmount ?? snap.taxAmount ?? 0),
      grossOrderAmount: fromPaise(orderTotalPaise),
      eligibleCommissionBaseAmount: refundTranchePaise > 0 ? -fromPaise(refundTranchePaise) : 0,
      platformCommissionAmount: commissionReversalPaise > 0 ? -fromPaise(commissionReversalPaise) : 0,
      merchantGrossAmount: fromPaise(orderTotalPaise),
      merchantNetAmount: merchantReductionPaise > 0 ? -fromPaise(merchantReductionPaise) : 0,
      refundAmountAdjusted: fromPaise(refundTranchePaise),
      reason:
        input.reason ||
        `Refund adjustment (${policy}): refunded INR ${fromPaise(refundTranchePaise).toFixed(2)}, commission reversed INR ${fromPaise(commissionReversalPaise).toFixed(2)}.`,
      actor: String(input.actorId || 'system'),
      actorRole: String(input.actorRole || 'system'),
      calculatedAt: new Date(),
    });

    const newOrderCommStatus: CommissionLedgerStatus =
      policy === 'pending_decision' && origCommPaise > 0
        ? 'pending_decision'
        : totalRefundedAfterPaise >= orderTotalPaise
          ? policy === 'no_reversal'
            ? 'adjusted'
            : origCommPaise > 0
              ? 'reversed'
              : 'recorded'
          : 'adjusted';

    if (snap && typeof snap === 'object' && snap.capturedAt) {
      await Order.updateOne(
        { _id: order._id },
        { $set: { 'financialSnapshot.commissionStatus': newOrderCommStatus } }
      );
    } else {
      const createdSnap = buildOrderFinancialSnapshot({
        subtotal: Number(order.subtotal || 0),
        discount: Number(order.discount || 0),
        taxAmount: Number(order.taxAmount || 0),
        deliveryFee: Number(order.deliveryFee || 0),
        totalAmount: Number(order.totalAmount || 0),
        commissionRule: fallbackRule,
      });
      createdSnap.commissionStatus = newOrderCommStatus;
      await Order.updateOne({ _id: order._id }, { $set: { financialSnapshot: createdSnap } });
    }

    if (baseRecord && baseRecord.status === 'recorded' && commissionReversalPaise > 0) {
      await CommissionRecord.updateOne(
        { _id: baseRecord._id },
        {
          $set: {
            status:
              alreadyReversedCommPaise + commissionReversalPaise >= origCommPaise ? 'reversed' : 'adjusted',
          },
        }
      );
    }

    return { record: adjRecord, created: true };
  } catch (err: any) {
    if (err?.code === 11000) {
      const dup = await CommissionRecord.findOne({ idempotencyKey });
      return { record: dup, created: false };
    }
    throw err;
  }
}

// ─── Section 8: Admin Commission Configuration & Reporting Dashboard ─────────

const VALID_COMMISSION_BASES: CommissionCalculationBasis[] = [
  'order_total',
  'product_subtotal_after_discount',
  'subtotal_minus_discount_plus_tax',
];
const VALID_ROUNDING_MODES: CommissionRoundingMode[] = ['half_up', 'floor', 'ceil'];
const VALID_REFUND_POLICIES: CommissionRefundPolicy[] = [
  'proportional_reversal',
  'full_refund_only',
  'no_reversal',
  'pending_decision',
];

function assertValidRateOrNull(val: unknown, label: string): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0 || num > 100) {
    throw new EarningsError(400, `${label} must be between 0 and 100`);
  }
  return Math.round(num * 100) / 100;
}

export async function getAdminCommissionConfigOverview() {
  const settings: any = (await resolveActivePlatformSettings()) || {};
  const [categories, businesses] = await Promise.all([
    Category.find().sort({ name: 1 }).lean(),
    Business.find()
      .select('name category commissionRate settlementConfig ownerId approvalStatus isActive')
      .sort({ name: 1 })
      .lean(),
  ]);

  return {
    config: {
      defaultCommissionRate:
        typeof settings.defaultCommissionRate === 'number' ? settings.defaultCommissionRate : null,
      commissionEnabled: settings.commissionEnabled !== false,
      commissionBasis: (settings.commissionBasis || 'order_total') as CommissionCalculationBasis,
      commissionCurrency: settings.commissionCurrency || 'INR',
      commissionRoundingMode: (settings.commissionRoundingMode || 'half_up') as CommissionRoundingMode,
      commissionRefundPolicy: (settings.commissionRefundPolicy || 'proportional_reversal') as CommissionRefundPolicy,
      commissionEffectiveFrom: settings.commissionEffectiveFrom || null,
      scheduledCommissionConfig: settings.scheduledCommissionConfig || null,
      razorpayRouteEnabled: Boolean(settings.razorpayRouteEnabled),
      payoutProviderConfigured: Boolean(settings.payoutProviderConfigured),
      payoutProviderName: settings.payoutProviderName || '',
      isConfigured:
        typeof settings.defaultCommissionRate === 'number' && Number.isFinite(settings.defaultCommissionRate),
      history: Array.isArray(settings.commissionConfigHistory)
        ? [...settings.commissionConfigHistory].reverse().slice(0, 100)
        : [],
    },
    categories: categories.map((c: any) => ({
      _id: String(c._id),
      name: c.name,
      slug: c.slug,
      commissionRate: typeof c.commissionRate === 'number' ? c.commissionRate : null,
      isActive: c.isActive !== false,
    })),
    businesses: businesses.map((b: any) => ({
      _id: String(b._id),
      name: b.name,
      category: b.category || '',
      commissionRate: typeof b.commissionRate === 'number' ? b.commissionRate : null,
      settlementConfig: b.settlementConfig || {},
      approvalStatus: b.approvalStatus,
      isActive: b.isActive !== false,
    })),
  };
}

export async function updateAdminCommissionConfig(
  input: {
    defaultCommissionRate?: number | null;
    commissionEnabled?: boolean;
    commissionBasis?: string;
    commissionRoundingMode?: string;
    commissionRefundPolicy?: string;
    razorpayRouteEnabled?: boolean;
    effectiveFrom?: string | null;
    clearScheduled?: boolean;
    reason?: string;
  },
  actor: { actorId: string; actorEmail?: string; actorRole: string }
) {
  let settings: any = await PlatformSetting.findOne({ key: 'global' });
  if (!settings) {
    settings = await PlatformSetting.create({ key: 'global' });
  }

  const prevRate = typeof settings.defaultCommissionRate === 'number' ? settings.defaultCommissionRate : null;
  const prevBasis: CommissionCalculationBasis = settings.commissionBasis || 'order_total';
  const prevEnabled = settings.commissionEnabled !== false;
  const prevRounding: CommissionRoundingMode = settings.commissionRoundingMode || 'half_up';
  const prevPolicy: CommissionRefundPolicy = settings.commissionRefundPolicy || 'proportional_reversal';
  const prevRoute = Boolean(settings.razorpayRouteEnabled);

  if (
    input.commissionBasis !== undefined &&
    !VALID_COMMISSION_BASES.includes(input.commissionBasis as CommissionCalculationBasis)
  ) {
    throw new EarningsError(400, 'Invalid commission calculation basis');
  }
  if (
    input.commissionRoundingMode !== undefined &&
    !VALID_ROUNDING_MODES.includes(input.commissionRoundingMode as CommissionRoundingMode)
  ) {
    throw new EarningsError(400, 'Invalid commission rounding mode');
  }
  if (
    input.commissionRefundPolicy !== undefined &&
    !VALID_REFUND_POLICIES.includes(input.commissionRefundPolicy as CommissionRefundPolicy)
  ) {
    throw new EarningsError(400, 'Invalid commission refund policy');
  }

  const nextRate =
    input.defaultCommissionRate !== undefined
      ? assertValidRateOrNull(input.defaultCommissionRate, 'Default commission rate')
      : prevRate;
  const nextEnabled = input.commissionEnabled !== undefined ? Boolean(input.commissionEnabled) : prevEnabled;
  const nextBasis = (input.commissionBasis || prevBasis) as CommissionCalculationBasis;
  const nextRounding = (input.commissionRoundingMode || prevRounding) as CommissionRoundingMode;
  const nextPolicy = (input.commissionRefundPolicy || prevPolicy) as CommissionRefundPolicy;
  const nextRoute = input.razorpayRouteEnabled !== undefined ? Boolean(input.razorpayRouteEnabled) : prevRoute;

  const effectiveDate = input.effectiveFrom ? new Date(input.effectiveFrom) : null;
  if (effectiveDate && Number.isNaN(effectiveDate.getTime())) {
    throw new EarningsError(400, 'Invalid effectiveFrom timestamp');
  }

  const now = new Date();
  const isFutureSchedule = effectiveDate !== null && effectiveDate.getTime() > now.getTime() + 1000;

  const previousConfig = {
    commissionEnabled: prevEnabled,
    defaultCommissionRate: prevRate,
    commissionBasis: prevBasis,
    commissionRoundingMode: prevRounding,
    commissionRefundPolicy: prevPolicy,
    razorpayRouteEnabled: prevRoute,
  };
  const nextConfigPayload = {
    commissionEnabled: nextEnabled,
    defaultCommissionRate: nextRate,
    commissionBasis: nextBasis,
    commissionRoundingMode: nextRounding,
    commissionRefundPolicy: nextPolicy,
    razorpayRouteEnabled: nextRoute,
  };

  if (input.clearScheduled) {
    settings.scheduledCommissionConfig = null;
  }

  settings.commissionConfigHistory = settings.commissionConfigHistory || [];

  if (isFutureSchedule && effectiveDate) {
    settings.scheduledCommissionConfig = {
      commissionEnabled: nextEnabled,
      defaultCommissionRate: nextRate,
      commissionBasis: nextBasis,
      commissionRoundingMode: nextRounding,
      commissionRefundPolicy: nextPolicy,
      effectiveFrom: effectiveDate,
      scheduledBy: actor.actorId,
      scheduledByEmail: actor.actorEmail || '',
      scheduledAt: now,
      reason: String(input.reason || 'Scheduled future commission configuration').trim(),
    };
    settings.commissionConfigHistory.push({
      scope: 'platform_default',
      targetId: null,
      targetName: 'Global Platform Rule (Scheduled)',
      previousConfig,
      newConfig: nextConfigPayload,
      effectiveFrom: effectiveDate,
      changedBy: actor.actorId,
      changedByEmail: actor.actorEmail || '',
      changedByRole: actor.actorRole,
      reason: String(input.reason || 'Scheduled future commission configuration').trim(),
      timestamp: now,
    });
  } else {
    settings.defaultCommissionRate = nextRate;
    settings.commissionEnabled = nextEnabled;
    settings.commissionBasis = nextBasis;
    settings.commissionRoundingMode = nextRounding;
    settings.commissionRefundPolicy = nextPolicy;
    settings.razorpayRouteEnabled = nextRoute;
    settings.commissionEffectiveFrom = effectiveDate || now;
    if (!input.clearScheduled) {
      settings.scheduledCommissionConfig = null;
    }
    settings.updatedBy = actor.actorId;
    settings.commissionConfigHistory.push({
      scope: 'platform_default',
      targetId: null,
      targetName: 'Global Platform Rule',
      previousConfig,
      newConfig: nextConfigPayload,
      effectiveFrom: settings.commissionEffectiveFrom,
      changedBy: actor.actorId,
      changedByEmail: actor.actorEmail || '',
      changedByRole: actor.actorRole,
      reason: String(input.reason || 'Updated platform commission configuration').trim(),
      timestamp: now,
    });
  }

  await settings.save();

  await AuditLog.create({
    action: isFutureSchedule ? 'commission.config_scheduled' : 'commission.config_updated',
    actor: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail || '',
    targetType: 'platform_setting',
    targetId: String(settings._id),
    details: {
      isFutureSchedule,
      effectiveFrom: effectiveDate ? effectiveDate.toISOString() : now.toISOString(),
      previousConfig,
      newConfig: nextConfigPayload,
      reason: String(input.reason || '').trim(),
    },
  });

  return getAdminCommissionConfigOverview();
}

export async function updateAdminCategoryCommission(
  categoryId: string,
  input: { commissionRate: number | null; reason?: string },
  actor: { actorId: string; actorEmail?: string; actorRole: string }
) {
  const category: any = await Category.findById(categoryId);
  if (!category) {
    throw new EarningsError(404, 'Category not found');
  }

  const prevRate = typeof category.commissionRate === 'number' ? category.commissionRate : null;
  const nextRate = assertValidRateOrNull(input.commissionRate, 'Category commission rate');
  category.commissionRate = nextRate;
  await category.save();

  let settings: any = await PlatformSetting.findOne({ key: 'global' });
  if (!settings) settings = await PlatformSetting.create({ key: 'global' });
  settings.commissionConfigHistory = settings.commissionConfigHistory || [];
  settings.commissionConfigHistory.push({
    scope: 'category_rate',
    targetId: String(category._id),
    targetName: category.name,
    previousConfig: { commissionRate: prevRate },
    newConfig: { commissionRate: nextRate },
    effectiveFrom: new Date(),
    changedBy: actor.actorId,
    changedByEmail: actor.actorEmail || '',
    changedByRole: actor.actorRole,
    reason: String(input.reason || `Updated category commission for ${category.name}`).trim(),
    timestamp: new Date(),
  });
  await settings.save();

  await AuditLog.create({
    action: 'commission.category_updated',
    actor: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail || '',
    targetType: 'category',
    targetId: String(category._id),
    details: {
      categoryName: category.name,
      previousRate: prevRate,
      newRate: nextRate,
      reason: String(input.reason || '').trim(),
    },
  });

  return {
    _id: String(category._id),
    name: category.name,
    slug: category.slug,
    commissionRate: category.commissionRate ?? null,
    isActive: category.isActive !== false,
  };
}

export async function getAdminCommissionDashboard(filters: {
  startDate?: string;
  endDate?: string;
  businessId?: string;
  status?: string;
  search?: string;
}) {
  const query: any = {
    paymentStatus: { $in: ['paid', 'refunded'] },
  };
  if (filters.businessId) {
    query.business = filters.businessId;
  }
  if (filters.startDate || filters.endDate) {
    query.createdAt = {};
    if (filters.startDate) query.createdAt.$gte = new Date(filters.startDate);
    if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate);
  }
  if (filters.search) {
    const clean = String(filters.search).trim();
    if (clean) {
      query.$or = [
        { orderNumber: { $regex: clean, $options: 'i' } },
        { businessName: { $regex: clean, $options: 'i' } },
      ];
    }
  }

  const ledgerQuery: any = {};
  if (filters.businessId) ledgerQuery.businessId = filters.businessId;
  if (filters.status && filters.status !== 'all') ledgerQuery.status = filters.status;
  if (filters.startDate || filters.endDate) {
    ledgerQuery.createdAt = {};
    if (filters.startDate) ledgerQuery.createdAt.$gte = new Date(filters.startDate);
    if (filters.endDate) ledgerQuery.createdAt.$lte = new Date(filters.endDate);
  }

  const [orders, settlements, ledgerEntries, overview, activeSettings, businesses] = await Promise.all([
    Order.find(query).sort({ createdAt: -1 }).limit(500).lean(),
    Settlement.find(filters.businessId ? { business: filters.businessId } : {}).lean(),
    CommissionRecord.find(ledgerQuery).sort({ createdAt: -1 }).limit(500).lean(),
    getAdminCommissionConfigOverview(),
    resolveActivePlatformSettings(),
    Business.find().select('name category commissionRate').lean(),
  ]);

  const bizMap = new Map<string, any>();
  for (const b of businesses) {
    bizMap.set(String(b._id), b);
  }

  const ruleByBizId = new Map<string, ResolvedCommissionRule>();
  const neutralFallback = buildNeutralFallbackConfig(activeSettings);

  for (const b of businesses) {
    ruleByBizId.set(String(b._id), await resolveCommissionAndPayoutConfig(b));
  }

  const byMerchantMap = new Map<string, any>();
  const byDateMap = new Map<string, any>();

  const activeSettlementByOrderId = new Map<string, { settlementId: string; status: string }>();
  for (const s of settlements) {
    const st = String((s as any).status || 'pending');
    if (st === 'failed' || st === 'rejected' || st === 'reversed') continue;
    for (const oid of (s as any).orderIds || []) {
      activeSettlementByOrderId.set(String(oid), {
        settlementId: String((s as any)._id),
        status: st,
      });
    }
  }

  let totalEligibleTransactionValuePaise = 0;
  let grossOrderVolumePaise = 0;
  let grossPlatformCommissionPaise = 0;
  let commissionAdjustmentsReversalsPaise = 0;
  let netPlatformCommissionPaise = 0;
  let commissionSettledPaise = 0;
  let commissionPendingSettlementPaise = 0;
  let totalRefundedPaise = 0;
  let totalMerchantNetEarningsPaise = 0;
  let unconfiguredOrPendingCount = 0;

  const orderBreakdowns = orders
    .filter((o: any) => !((o.orderStatus === 'Cancelled' || o.orderStatus === 'Rejected') && o.paymentStatus === 'paid'))
    .map((order: any) => {
      const bizId = String(order.business || order.businessId || '');
      const bizDoc = bizMap.get(bizId);
      const fallbackRule = ruleByBizId.get(bizId) || neutralFallback;
      const b = computeOrderEarningsBreakdown(order, fallbackRule, activeSettlementByOrderId);

      const grossOrdPaise = toPaise(b.grossEligibleSales);
      const eligiblePaise = toPaise(b.eligibleCommissionBase);
      const grossCommPaise = toPaise(b.grossPlatformCommission);
      const revCommPaise = toPaise(b.commissionAdjustment);
      const netCommPaise = toPaise(b.platformCommission);
      const refundPaise = toPaise(b.refundAmount);
      const netMerchantPaise = toPaise(b.netMerchantEarnings);
      const isOrderSettled = b.settlementStatus === 'completed';

      totalEligibleTransactionValuePaise += eligiblePaise;
      grossOrderVolumePaise += grossOrdPaise;
      grossPlatformCommissionPaise += grossCommPaise;
      commissionAdjustmentsReversalsPaise += revCommPaise;
      netPlatformCommissionPaise += netCommPaise;
      if (isOrderSettled) {
        commissionSettledPaise += netCommPaise;
      } else {
        commissionPendingSettlementPaise += netCommPaise;
      }
      totalRefundedPaise += refundPaise;
      totalMerchantNetEarningsPaise += netMerchantPaise;

      if (b.commissionStatus === 'pending_config' || b.commissionStatus === 'pending_decision') {
        unconfiguredOrPendingCount += 1;
      }

      const existingM = byMerchantMap.get(bizId) || {
        businessId: bizId,
        businessName: order.businessName || bizDoc?.name || 'Unknown Merchant',
        category: bizDoc?.category || order.financialSnapshot?.categoryName || '',
        configuredRate: typeof bizDoc?.commissionRate === 'number' ? bizDoc.commissionRate : null,
        orderCount: 0,
        grossVolumePaise: 0,
        eligibleBasePaise: 0,
        grossCommissionPaise: 0,
        commissionReversalsPaise: 0,
        netCommissionPaise: 0,
        commissionSettledPaise: 0,
        commissionPendingSettlementPaise: 0,
        refundedPaise: 0,
        merchantNetEarningsPaise: 0,
        settledPaidPaise: 0,
        pendingSettlementPaise: 0,
      };
      existingM.orderCount += 1;
      existingM.grossVolumePaise += grossOrdPaise;
      existingM.eligibleBasePaise += eligiblePaise;
      existingM.grossCommissionPaise += grossCommPaise;
      existingM.commissionReversalsPaise += revCommPaise;
      existingM.netCommissionPaise += netCommPaise;
      if (isOrderSettled) {
        existingM.commissionSettledPaise += netCommPaise;
      } else {
        existingM.commissionPendingSettlementPaise += netCommPaise;
      }
      existingM.refundedPaise += refundPaise;
      existingM.merchantNetEarningsPaise += netMerchantPaise;
      byMerchantMap.set(bizId, existingM);

      const dayKey = new Date(order.createdAt).toISOString().slice(0, 10);
      const dayBucket = byDateMap.get(dayKey) || {
        date: dayKey,
        orderCount: 0,
        eligibleVolumePaise: 0,
        grossCommissionPaise: 0,
        netCommissionPaise: 0,
        merchantNetPaise: 0,
      };
      dayBucket.orderCount += 1;
      dayBucket.eligibleVolumePaise += eligiblePaise;
      dayBucket.grossCommissionPaise += grossCommPaise;
      dayBucket.netCommissionPaise += netCommPaise;
      dayBucket.merchantNetPaise += netMerchantPaise;
      byDateMap.set(dayKey, dayBucket);

      return {
        ...b,
        businessId: bizId,
        businessName: order.businessName || bizDoc?.name || 'Merchant',
        categoryName: bizDoc?.category || order.financialSnapshot?.categoryName || '',
      };
    });

  let settledPaidPaise = 0;
  let pendingSettlementPaise = 0;
  for (const s of settlements) {
    const amt = toPaise(Number((s as any).netSettlementAmount || 0));
    const bizId = String((s as any).business || (s as any).businessId || '');
    const mEntry = byMerchantMap.get(bizId);
    if ((s as any).status === 'completed') {
      settledPaidPaise += amt;
      if (mEntry) mEntry.settledPaidPaise += amt;
    } else if (
      (s as any).status === 'pending' ||
      (s as any).status === 'eligible' ||
      (s as any).status === 'processing'
    ) {
      pendingSettlementPaise += amt;
      if (mEntry) mEntry.pendingSettlementPaise += amt;
    }
  }

  const byMerchant = Array.from(byMerchantMap.values())
    .map((m) => ({
      businessId: m.businessId,
      businessName: m.businessName,
      category: m.category,
      configuredRate: m.configuredRate,
      orderCount: m.orderCount,
      grossVolume: fromPaise(m.grossVolumePaise),
      eligibleBase: fromPaise(m.eligibleBasePaise),
      grossCommission: fromPaise(m.grossCommissionPaise),
      commissionReversals: fromPaise(m.commissionReversalsPaise),
      netCommission: fromPaise(m.netCommissionPaise),
      commissionSettled: fromPaise(m.commissionSettledPaise),
      commissionPendingSettlement: fromPaise(m.commissionPendingSettlementPaise),
      refundedAmount: fromPaise(m.refundedPaise),
      merchantNetEarnings: fromPaise(m.merchantNetEarningsPaise),
      settledPaidAmount: fromPaise(m.settledPaidPaise),
      unsettledPayableBalance: fromPaise(
        Math.max(0, m.merchantNetEarningsPaise - m.settledPaidPaise - m.pendingSettlementPaise)
      ),
    }))
    .sort((a, b) => b.netCommission - a.netCommission);

  const byDate = Array.from(byDateMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((d) => ({
      date: d.date,
      orderCount: d.orderCount,
      eligibleVolume: fromPaise(d.eligibleVolumePaise),
      grossCommission: fromPaise(d.grossCommissionPaise),
      netCommission: fromPaise(d.netCommissionPaise),
      merchantNetEarnings: fromPaise(d.merchantNetPaise),
    }));

  const unsettledMerchantPayablePaise = Math.max(
    0,
    totalMerchantNetEarningsPaise - settledPaidPaise - pendingSettlementPaise
  );

  return {
    summary: {
      currency: overview.config.commissionCurrency || 'INR',
      orderCount: orderBreakdowns.length,
      grossOrderVolume: fromPaise(grossOrderVolumePaise),
      totalEligibleTransactionValue: fromPaise(totalEligibleTransactionValuePaise),
      grossPlatformCommission: fromPaise(grossPlatformCommissionPaise),
      commissionAdjustmentsReversals: fromPaise(commissionAdjustmentsReversalsPaise),
      netPlatformCommissionEarned: fromPaise(netPlatformCommissionPaise),
      commissionSettled: fromPaise(commissionSettledPaise),
      commissionPendingSettlement: fromPaise(commissionPendingSettlementPaise),
      totalRefundedAmount: fromPaise(totalRefundedPaise),
      totalMerchantNetEarnings: fromPaise(totalMerchantNetEarningsPaise),
      settledPayoutTotal: fromPaise(settledPaidPaise),
      pendingSettlementTotal: fromPaise(pendingSettlementPaise),
      unsettledMerchantPayable: fromPaise(unsettledMerchantPayablePaise),
      unconfiguredOrPendingCount,
    },
    config: overview.config,
    categories: overview.categories,
    businesses: overview.businesses,
    byMerchant,
    byDate,
    orders: orderBreakdowns.filter((o: any) =>
      filters.status && filters.status !== 'all' ? o.commissionStatus === filters.status : true
    ),
    ledgerEntries: ledgerEntries.map((entry: any) => ({
      _id: String(entry._id),
      ledgerNumber: entry.ledgerNumber,
      orderId: String(entry.orderId),
      orderNumber: entry.orderNumber,
      businessId: String(entry.businessId),
      businessName: entry.businessName,
      categoryName: entry.categoryName || '',
      entryType: entry.entryType,
      status: entry.status,
      idempotencyKey: entry.idempotencyKey,
      paymentMethod: entry.paymentMethod || '',
      paymentReference: entry.paymentReference || '',
      paymentStatus: entry.paymentStatus,
      refundReference: entry.refundReference || '',
      providerSettlementMode: entry.providerSettlementMode,
      commissionSource: entry.commissionSource,
      commissionBasis: entry.commissionBasis,
      roundingMode: entry.roundingMode,
      commissionRefundPolicy: entry.commissionRefundPolicy,
      commissionRatePercent: entry.commissionRatePercent ?? null,
      currency: entry.currency || 'INR',
      grossOrderAmount: entry.grossOrderAmount,
      eligibleCommissionBaseAmount: entry.eligibleCommissionBaseAmount,
      platformCommissionAmount: entry.platformCommissionAmount,
      merchantGrossAmount: entry.merchantGrossAmount,
      merchantNetAmount: entry.merchantNetAmount,
      refundAmountAdjusted: entry.refundAmountAdjusted || 0,
      reason: entry.reason || '',
      actor: entry.actor || '',
      actorRole: entry.actorRole || '',
      calculatedAt: entry.createdAt ? entry.calculatedAt : entry.createdAt,
      createdAt: entry.createdAt,
    })),
  };
}

// ─── Section 9: Complete Settlement Eligibility, Payouts, Provider Sync & Reconciliation ───

export async function getAdminSettlementConfigOverview() {
  const settings = await resolveActivePlatformSettings();
  const policy = normalizePlatformSettlementPolicy(settings);
  const providerStatus = getPayoutProviderConfigStatus({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });
  return {
    policy,
    providerStatus,
  };
}

export async function updateAdminSettlementConfig(
  input: {
    configured?: boolean;
    minSettlementAmount?: number | null;
    settlementFrequency?: string | null;
    requireOrderCompleted?: boolean;
    refundHoldDays?: number | null;
    requireMerchantVerified?: boolean;
    requireSettlementAccountVerified?: boolean;
    settlementProviderMode?: string;
    razorpayRouteApproved?: boolean;
    reason?: string;
  },
  actor: { actorId: string; actorEmail?: string; actorRole: string }
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Only administrators can configure settlement policies.');
  }

  let settings: any = await PlatformSetting.findOne({ key: 'global' });
  if (!settings) {
    settings = await PlatformSetting.create({ key: 'global' });
  }

  const prevPolicy = normalizePlatformSettlementPolicy(settings);
  const validFreqs = ['manual', 'daily', 'weekly', 'biweekly', 'monthly'];
  const validModes = ['disabled', 'mock', 'razorpay_route'];

  if (
    input.settlementFrequency !== undefined &&
    input.settlementFrequency !== null &&
    input.settlementFrequency !== '' &&
    !validFreqs.includes(String(input.settlementFrequency))
  ) {
    throw new EarningsError(400, 'Invalid settlementFrequency.');
  }
  if (
    input.settlementProviderMode !== undefined &&
    !validModes.includes(String(input.settlementProviderMode))
  ) {
    throw new EarningsError(400, 'Invalid settlementProviderMode.');
  }

  let nextMin = prevPolicy.minSettlementAmount;
  if (input.minSettlementAmount !== undefined) {
    if (input.minSettlementAmount === null || input.minSettlementAmount === ('' as any)) {
      nextMin = null;
    } else {
      const parsed = Number(input.minSettlementAmount);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new EarningsError(400, 'minSettlementAmount must be null or >= 0.');
      }
      nextMin = Number(parsed.toFixed(2));
    }
  }

  let nextHold = prevPolicy.refundHoldDays;
  if (input.refundHoldDays !== undefined) {
    if (input.refundHoldDays === null || input.refundHoldDays === ('' as any)) {
      nextHold = null;
    } else {
      const parsed = Math.round(Number(input.refundHoldDays));
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 365) {
        throw new EarningsError(400, 'refundHoldDays must be between 0 and 365.');
      }
      nextHold = parsed;
    }
  }

  const nextFreq =
    input.settlementFrequency !== undefined
      ? input.settlementFrequency === null || input.settlementFrequency === ''
        ? null
        : (input.settlementFrequency as SettlementFrequencyType)
      : prevPolicy.settlementFrequency;

  const nextMode =
    input.settlementProviderMode !== undefined
      ? (input.settlementProviderMode as SettlementProviderMode)
      : prevPolicy.settlementProviderMode;

  const nextRouteApproved =
    input.razorpayRouteApproved !== undefined
      ? Boolean(input.razorpayRouteApproved)
      : prevPolicy.razorpayRouteApproved;

  const now = new Date();
  const nextSettlementConfig: IPlatformSettlementConfig = {
    configured: input.configured !== undefined ? Boolean(input.configured) : true,
    minSettlementAmount: nextMin,
    settlementFrequency: nextFreq,
    requireOrderCompleted:
      input.requireOrderCompleted !== undefined
        ? Boolean(input.requireOrderCompleted)
        : prevPolicy.requireOrderCompleted,
    refundHoldDays: nextHold,
    requireMerchantVerified:
      input.requireMerchantVerified !== undefined
        ? Boolean(input.requireMerchantVerified)
        : prevPolicy.requireMerchantVerified,
    requireSettlementAccountVerified:
      input.requireSettlementAccountVerified !== undefined
        ? Boolean(input.requireSettlementAccountVerified)
        : prevPolicy.requireSettlementAccountVerified,
    settlementProviderMode: nextMode,
    razorpayRouteApproved: nextRouteApproved,
    updatedBy: actor.actorId,
    updatedAt: now,
  };

  settings.settlementConfig = nextSettlementConfig;
  if (nextMode === 'razorpay_route' && nextRouteApproved) {
    settings.payoutProviderConfigured = true;
    settings.payoutProviderName = 'Razorpay Route';
  } else if (nextMode === 'mock') {
    settings.payoutProviderConfigured = true;
    settings.payoutProviderName = 'Mock Sandbox Payouts';
  } else if (input.settlementProviderMode === 'disabled') {
    settings.payoutProviderConfigured = false;
    settings.payoutProviderName = '';
  }

  await settings.save();

  await AuditLog.create({
    actor: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail || '',
    action: 'settlement.config_updated',
    targetType: 'platform_setting',
    targetId: String(settings._id),
    details: {
      previousConfig: prevPolicy,
      newConfig: nextSettlementConfig,
      reason: String(input.reason || '').trim(),
    },
  });

  return getAdminSettlementConfigOverview();
}

export async function getAdminMerchantPayableBalances() {
  const [businesses, activeSettings, activeCategories] = await Promise.all([
    Business.find({ isDeleted: { $ne: true } })
      .select('+settlementConfig.linkedAccountId')
      .sort({ name: 1 })
      .lean(),
    resolveActivePlatformSettings(),
    Category.find({ isActive: true }).select('name commissionRate').lean(),
  ]);

  const categoryRatesByName = new Map<string, number>();
  for (const cat of activeCategories as any[]) {
    if (typeof cat?.commissionRate === 'number' && Number.isFinite(cat.commissionRate)) {
      categoryRatesByName.set(String(cat.name), cat.commissionRate);
    }
  }

  const bizIds = businesses.map((b: any) => String(b._id));
  const [allOrdersBatch, allSettlementsBatch] =
    bizIds.length > 0
      ? await Promise.all([
          Order.find({ business: { $in: bizIds } })
            .select(
              '_id business orderNumber subtotal discount taxAmount deliveryFee refundedAmount totalAmount paymentStatus orderStatus financialSnapshot refunds refundRequest settlementId settlementStatus paymentConfirmedAt deliveredAt createdAt'
            )
            .lean(),
          Settlement.find({ business: { $in: bizIds } })
            .select('_id business status netSettlementAmount deductionDetails orderIds createdAt')
            .sort({ createdAt: -1 })
            .lean(),
        ])
      : [[], []];

  const ordersByBiz = new Map<string, any[]>();
  for (const ord of allOrdersBatch as any[]) {
    const key = String(ord.business || '');
    const arr = ordersByBiz.get(key);
    if (arr) arr.push(ord);
    else ordersByBiz.set(key, [ord]);
  }

  const settlementsByBiz = new Map<string, any[]>();
  for (const stl of allSettlementsBatch as any[]) {
    const key = String(stl.business || '');
    const arr = settlementsByBiz.get(key);
    if (arr) arr.push(stl);
    else settlementsByBiz.set(key, [stl]);
  }

  const rows = [];
  for (const biz of businesses) {
    const bizId = String(biz._id);
    const commissionRule = await resolveCommissionAndPayoutConfig(biz, {
      settings: activeSettings,
      categoryRatesByName,
    });
    const allOrders = ordersByBiz.get(bizId) || [];
    const settlementState = summarizeSettlementsForBusiness(settlementsByBiz.get(bizId) || []);

    let grossPaise = 0;
    let refundPaise = 0;
    let commPaise = 0;
    let otherDedPaise = 0;
    let netEarnedPaise = 0;
    let unsettledPayablePaise = 0;
    let unsettledOrdersCount = 0;

    for (const ord of allOrders) {
      const bd = computeOrderEarningsBreakdown(ord, commissionRule, settlementState.orderMap);
      const netP = toPaise(bd.netMerchantEarnings);
      const grossP = toPaise(bd.grossEligibleSales);
      if (grossP > 0) {
        grossPaise += grossP;
        refundPaise += toPaise(bd.refundAmount);
        commPaise += toPaise(bd.platformCommission);
        otherDedPaise += toPaise(bd.otherDeductions);
        netEarnedPaise += netP;
        if (bd.settlementStatus === 'unsettled' && netP > 0) {
          unsettledPayablePaise += netP;
          unsettledOrdersCount += 1;
        }
      }
    }

    const eligibility = computeMerchantSettlementEligibilitySnapshot({
      business: biz,
      settings: activeSettings,
      orders: allOrders,
      commissionConfig: commissionRule,
      orderMap: settlementState.orderMap,
    });

    rows.push({
      businessId: bizId,
      businessName: biz.name,
      category: biz.category || '',
      businessStatus: biz.status,
      grossTransactionAmount: fromPaise(grossPaise),
      platformCommission: fromPaise(commPaise),
      refundDeductions: fromPaise(refundPaise),
      otherAdjustments: fromPaise(
        otherDedPaise + settlementState.balances.settlementExtraDeductionsPaise
      ),
      previouslySettledAmount: settlementState.balances.settledAmount,
      pendingSettlementAmount: settlementState.balances.pendingSettlementAmount,
      processingSettlementAmount: settlementState.balances.processingSettlementAmount,
      failedSettlementAmount: settlementState.balances.failedSettlementAmount,
      currentPayableBalance: fromPaise(unsettledPayablePaise),
      lifetimeNetEarnings: fromPaise(
        Math.max(0, netEarnedPaise - settlementState.balances.settlementExtraDeductionsPaise)
      ),
      unsettledOrdersCount,
      eligibility,
    });
  }

  return rows;
}

export async function getAdminSettlementsDashboard(filters: {
  businessId?: string;
  status?: string;
  reconciliationStatus?: string;
  startDate?: string;
  endDate?: string;
  q?: string;
  page?: number;
  limit?: number;
}) {
  const query: Record<string, any> = {};
  if (filters.businessId) query.business = filters.businessId;
  if (filters.status && filters.status !== 'all') query.status = filters.status;
  if (filters.reconciliationStatus && filters.reconciliationStatus !== 'all') {
    query['reconciliation.status'] = filters.reconciliationStatus;
  }
  if (filters.startDate || filters.endDate) {
    query.createdAt = {};
    if (filters.startDate) query.createdAt.$gte = new Date(filters.startDate);
    if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate);
  }
  if (filters.q && filters.q.trim()) {
    const clean = filters.q.trim();
    query.$or = [
      { settlementNumber: { $regex: clean, $options: 'i' } },
      { businessName: { $regex: clean, $options: 'i' } },
      { payoutReference: { $regex: clean, $options: 'i' } },
      { providerPayoutId: { $regex: clean, $options: 'i' } },
    ];
  }

  const page = Math.max(1, Number(filters.page || 1) || 1);
  const limit = Math.min(100, Math.max(1, Number(filters.limit || 25) || 25));

  const [allMatching, configOverview, merchantBalances] = await Promise.all([
    Settlement.find(query).sort({ createdAt: -1 }).lean(),
    getAdminSettlementConfigOverview(),
    getAdminMerchantPayableBalances(),
  ]);

  let pendingAmountPaise = 0;
  let approvedAmountPaise = 0;
  let processingAmountPaise = 0;
  let completedAmountPaise = 0;
  let failedAmountPaise = 0;
  let mismatchCount = 0;

  for (const s of allMatching) {
    const amt = toPaise(Number(s.netSettlementAmount || 0));
    if (['pending', 'under_review', 'eligible', 'on_hold'].includes(s.status)) {
      pendingAmountPaise += amt;
    } else if (s.status === 'approved') {
      approvedAmountPaise += amt;
    } else if (s.status === 'processing') {
      processingAmountPaise += amt;
    } else if (s.status === 'completed') {
      completedAmountPaise += amt;
    } else if (s.status === 'failed') {
      failedAmountPaise += amt;
    }
    if ((s as any).reconciliation?.status === 'amount_mismatch' || (s as any).reconciliation?.status === 'duplicate_provider_ref') {
      mismatchCount += 1;
    }
  }

  const total = allMatching.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const items = allMatching.slice((safePage - 1) * limit, safePage * limit);

  return {
    summary: {
      totalBatches: total,
      pendingOrReviewAmount: fromPaise(pendingAmountPaise),
      approvedReadyAmount: fromPaise(approvedAmountPaise),
      processingAmount: fromPaise(processingAmountPaise),
      successfulSettledAmount: fromPaise(completedAmountPaise),
      failedAmount: fromPaise(failedAmountPaise),
      totalMerchantPayableBalance: fromPaise(
        merchantBalances.reduce((sum, m) => sum + toPaise(m.currentPayableBalance), 0)
      ),
      mismatchOrAlertCount: mismatchCount,
    },
    configOverview,
    merchantBalances,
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

export async function getAdminSettlementDetail(settlementId: string) {
  const settlement = await Settlement.findById(settlementId).lean();
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }
  const business = await Business.findById(settlement.business)
    .select('name status category settlementConfig +settlementConfig.linkedAccountId')
    .lean();
  const commissionRecords = await CommissionRecord.find({
    orderId: { $in: settlement.orderIds || [] },
  })
    .sort({ createdAt: 1 })
    .lean();

  return {
    settlement,
    business: business
      ? {
          _id: String(business._id),
          name: business.name,
          status: business.status,
          category: business.category,
          settlementConfig: sanitizeSettlementConfigForViewer(business.settlementConfig),
        }
      : null,
    commissionRecords,
  };
}

export async function reviewAdminSettlement(
  settlementId: string,
  input: { action: unknown; reason?: unknown },
  actor: { actorId: string; actorRole: string; actorEmail?: string }
) {
  const rawAction = String(input.action || '').trim().toLowerCase();
  const map: Record<string, SettlementStatus> = {
    under_review: 'under_review',
    approve: 'approved',
    reject: 'rejected',
    on_hold: 'on_hold',
    eligible: 'eligible',
  };
  const target = map[rawAction];
  if (!target) {
    throw new EarningsError(
      400,
      'Invalid review action. Allowed: under_review, approve, reject, on_hold, eligible.'
    );
  }
  return updateAdminSettlementStatus({
    settlementId,
    targetStatus: target,
    reason: input.reason || `Settlement marked ${target} during admin review`,
    actorId: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail,
  });
}

export async function initiateAdminSettlementPayout(
  settlementId: string,
  params: { idempotencyKey?: unknown; reason?: unknown; simulatedOutcome?: unknown },
  actor: { actorId: string; actorRole: string; actorEmail?: string }
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Only administrators can initiate payouts.');
  }

  const settlement = await Settlement.findById(settlementId);
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }

  const cleanPayoutKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim().slice(0, 140)
      : `payout:${String(settlement._id)}:v${Number((settlement as any).version || 0)}`;

  if (
    (settlement as any).payoutIdempotencyKey === cleanPayoutKey &&
    (settlement.status === 'processing' || settlement.status === 'completed')
  ) {
    return settlement;
  }

  if (settlement.status === 'completed' || (settlement as any).providerPayoutId) {
    throw new EarningsError(
      409,
      'A payout transfer has already been initiated or completed for this settlement.'
    );
  }

  if (settlement.status !== 'approved' && settlement.status !== 'eligible') {
    throw new EarningsError(
      400,
      `Settlement must be in "approved" or "eligible" status before payout initiation (current: "${settlement.status}").`
    );
  }

  const activeSettings = await resolveActivePlatformSettings();
  const policy = normalizePlatformSettlementPolicy(activeSettings);
  const providerStatus = getPayoutProviderConfigStatus({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });
  if (!providerStatus.configured) {
    throw new EarningsError(400, `Payout initiation blocked: ${providerStatus.message}`);
  }

  const business = await Business.findById(settlement.business)
    .select('+settlementConfig.linkedAccountId')
    .lean();
  if (!business || business.isDeleted) {
    throw new EarningsError(404, 'Merchant business not found.');
  }
  if (policy.requireMerchantVerified && String(business.status) !== 'active') {
    throw new EarningsError(400, 'Merchant store must be active/verified before payout.');
  }
  if (
    policy.requireSettlementAccountVerified &&
    business.settlementConfig?.payoutMethodStatus !== 'verified'
  ) {
    throw new EarningsError(400, 'Merchant settlement bank/UPI details must be verified before payout.');
  }

  const linkedAccountId = String(business.settlementConfig?.linkedAccountId || '').trim();
  if (providerStatus.mode === 'razorpay_route') {
    if (!linkedAccountId || business.settlementConfig?.linkedAccountStatus !== 'verified') {
      throw new EarningsError(
        400,
        'Razorpay Route requires a verified merchant linked account ID before payout initiation.'
      );
    }
  }

  const expectedPaise = toPaise(Number(settlement.netSettlementAmount || 0));
  if (expectedPaise <= 0) {
    throw new EarningsError(400, 'Settlement payable amount must be positive.');
  }

  const adapter = getActivePayoutProviderAdapter({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });
  if (!adapter) {
    throw new EarningsError(503, 'Configured payout provider adapter is unavailable.');
  }

  // Acquire concurrency lock by moving approved/eligible -> processing BEFORE external provider request
  const currentVersion = Number((settlement as any).version || 0);
  const now = new Date();
  const locked = await Settlement.findOneAndUpdate(
    {
      _id: settlement._id,
      status: { $in: ['approved', 'eligible'] },
      providerPayoutId: { $in: ['', null] },
      $or: [{ version: currentVersion }, { version: { $exists: false } }],
    },
    {
      $set: {
        status: 'processing',
        providerMode: adapter.providerKey,
        payoutIdempotencyKey: cleanPayoutKey,
        processedAt: now,
      },
      $inc: { version: 1 },
      $push: {
        statusHistory: {
          previousStatus: settlement.status,
          newStatus: 'processing',
          actor: actor.actorId,
          actorRole: actor.actorRole,
          reason:
            typeof params.reason === 'string' && params.reason.trim()
              ? params.reason.trim().slice(0, 300)
              : `Initiating payout via ${adapter.providerLabel}`,
          timestamp: now,
        },
      },
    },
    { returnDocument: 'after' }
  );

  if (!locked) {
    throw new EarningsError(
      409,
      'Duplicate or concurrent payout request prevented. Refresh settlement state.'
    );
  }

  await Order.updateMany(
    { _id: { $in: locked.orderIds }, settlementId: String(locked._id) },
    { $set: { settlementStatus: 'processing' } }
  );

  if (
    adapter.isMockAdapter &&
    params.simulatedOutcome &&
    ['processing', 'processed', 'failed'].includes(String(params.simulatedOutcome))
  ) {
    getMockPayoutAdapterSingleton().planNextTransferOutcome(String(locked._id), {
      status: String(params.simulatedOutcome) as any,
      failureReason:
        String(params.simulatedOutcome) === 'failed'
          ? String(params.reason || 'Simulated sandbox bank transfer failure')
          : undefined,
    });
  }

  let transferResult: SettlementTransferResult;
  try {
    transferResult = await adapter.initiateSettlementTransfer({
      settlementId: String(locked._id),
      settlementNumber: locked.settlementNumber,
      businessId: String(business._id),
      linkedAccountId: linkedAccountId || undefined,
      amountPaise: expectedPaise,
      currency: 'INR',
      idempotencyKey: cleanPayoutKey,
    });
  } catch (err: any) {
    const cleanErr = String(err?.message || 'Provider transfer initiation failed.').slice(0, 300);
    await updateAdminSettlementStatus({
      settlementId: String(locked._id),
      targetStatus: 'failed',
      reason: cleanErr,
      verifiedProviderConfirmation: true,
      actorId: actor.actorId,
      actorRole: actor.actorRole,
      actorEmail: actor.actorEmail,
    });
    throw new EarningsError(502, `Provider payout request failed cleanly: ${cleanErr}`);
  }

  // Persist provider transfer ID immediately
  await Settlement.updateOne(
    { _id: locked._id },
    {
      $set: {
        providerPayoutId: transferResult.providerTransferId,
        payoutReference: transferResult.providerTransferId,
        providerTransferStatus: transferResult.status,
      },
    }
  );

  await AuditLog.create({
    actor: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail || '',
    action: 'settlement.payout_initiated',
    targetType: 'business',
    targetId: String(business._id),
    details: {
      settlementId: String(locked._id),
      settlementNumber: locked.settlementNumber,
      providerMode: adapter.providerKey,
      providerTransferId: transferResult.providerTransferId,
      providerInitialStatus: transferResult.status,
      amount: locked.netSettlementAmount,
    },
  });

  if (transferResult.status === 'processed') {
    return applyVerifiedProviderSettlementOutcome({
      settlementId: String(locked._id),
      providerReference: transferResult.providerTransferId,
      outcome: 'processed',
      reportedAmountPaise: transferResult.amountPaise,
      reportedCurrency: transferResult.currency,
      actorId: actor.actorId,
      actorRole: actor.actorRole,
      note: `Payout confirmed synchronously by ${adapter.providerLabel}`,
    });
  }

  if (transferResult.status === 'failed') {
    return applyVerifiedProviderSettlementOutcome({
      settlementId: String(locked._id),
      providerReference: transferResult.providerTransferId,
      outcome: 'failed',
      reportedAmountPaise: transferResult.amountPaise,
      reportedCurrency: transferResult.currency,
      reason: transferResult.failureReason || 'Provider rejected payout transfer',
      actorId: actor.actorId,
      actorRole: actor.actorRole,
      note: 'Provider failed transfer synchronously',
    });
  }

  await sendSettlementNotificationOnce({
    dedupKey: 'settlement.processing',
    userId: String(business.owner),
    title: `Settlement Processing: ${locked.settlementNumber}`,
    message: `Your payout of ₹${Number(locked.netSettlementAmount).toFixed(2)} has been initiated (Ref: ${transferResult.providerTransferId}) and is awaiting final settlement confirmation.`,
    relatedId: String(locked._id),
  });

  return Settlement.findById(locked._id);
}

async function applyVerifiedProviderSettlementOutcome(params: {
  settlementId: string;
  providerReference: string;
  outcome: 'processing' | 'processed' | 'failed' | 'reversed';
  reportedAmountPaise?: number | null;
  reportedCurrency?: string;
  reason?: string;
  eventId?: string;
  actorId: string;
  actorRole: string;
  note: string;
}) {
  const settlement: any = await Settlement.findById(params.settlementId);
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }

  if (
    params.eventId &&
    Array.isArray(settlement.processedWebhookEventIds) &&
    settlement.processedWebhookEventIds.includes(params.eventId)
  ) {
    return settlement;
  }

  const current = settlement.status as SettlementStatus;
  if (params.eventId) {
    await Settlement.updateOne(
      { _id: settlement._id },
      { $addToSet: { processedWebhookEventIds: params.eventId } }
    );
  }

  // Late / out-of-order events on terminal settlements must not silently revert completed records (except explicit reversal!)
  if (current === 'completed' && (params.outcome === 'processing' || params.outcome === 'failed')) {
    return settlement;
  }
  if (current === 'failed' || current === 'rejected' || current === 'reversed') {
    return settlement;
  }

  const now = new Date();
  const expectedPaise = toPaise(Number(settlement.netSettlementAmount || 0));

  // Check duplicate provider reference used across a DIFFERENT settlement
  if (params.providerReference) {
    const dupOther = await Settlement.findOne({
      _id: { $ne: settlement._id },
      $or: [
        { providerPayoutId: params.providerReference },
        { payoutReference: params.providerReference },
      ],
      status: 'completed',
    }).lean();
    if (dupOther) {
      await Settlement.updateOne(
        { _id: settlement._id },
        {
          $set: {
            'reconciliation.status': 'duplicate_provider_ref',
            'reconciliation.lastCheckedAt': now,
            'reconciliation.notes': `Duplicate provider reference matches settlement ${(dupOther as any).settlementNumber}.`,
          },
          $push: {
            'reconciliation.history': {
              action: 'reconciliation.duplicate_ref',
              outcome: 'duplicate_provider_ref',
              providerReference: params.providerReference,
              expectedAmount: settlement.netSettlementAmount,
              providerAmount:
                typeof params.reportedAmountPaise === 'number'
                  ? fromPaise(params.reportedAmountPaise)
                  : null,
              actor: params.actorId,
              note: `Ref already linked to ${(dupOther as any).settlementNumber}`,
              timestamp: now,
            },
          },
        }
      );
      await notifyAdminsSettlementAlertOnce({
        dedupKey: `admin.settlement.dup_ref`,
        title: `Duplicate Payout Reference Detected: ${settlement.settlementNumber}`,
        message: `Provider reference ${params.providerReference} matches another completed settlement. Investigation required.`,
        relatedId: String(settlement._id),
      });
      if (current === 'processing') {
        return updateAdminSettlementStatus({
          settlementId: String(settlement._id),
          targetStatus: 'on_hold',
          reason: `Duplicate provider reference ${params.providerReference}`,
          trustedWebhookSystem: params.actorRole === 'system' && params.actorId === 'gateway_webhook',
          actorId: params.actorId,
          actorRole: params.actorRole,
        });
      }
      return Settlement.findById(settlement._id);
    }
  }

  if (params.reportedCurrency && params.reportedCurrency.toUpperCase() !== 'INR') {
    throw new EarningsError(400, `Unsupported payout currency "${params.reportedCurrency}" (expected INR).`);
  }

  if (
    params.outcome === 'processed' &&
    typeof params.reportedAmountPaise === 'number' &&
    Math.abs(params.reportedAmountPaise - expectedPaise) > 0
  ) {
    const reportedRupees = fromPaise(params.reportedAmountPaise);
    const diffRupees = fromPaise(Math.abs(params.reportedAmountPaise - expectedPaise));
    await Settlement.updateOne(
      { _id: settlement._id },
      {
        $set: {
          'reconciliation.status': 'amount_mismatch',
          'reconciliation.expectedAmount': settlement.netSettlementAmount,
          'reconciliation.providerReportedAmount': reportedRupees,
          'reconciliation.discrepancyAmount': diffRupees,
          'reconciliation.lastCheckedAt': now,
          'reconciliation.notes': `Provider reported INR ${reportedRupees.toFixed(2)} vs expected INR ${Number(settlement.netSettlementAmount).toFixed(2)}.`,
        },
        $push: {
          'reconciliation.history': {
            action: 'reconciliation.amount_mismatch',
            outcome: 'amount_mismatch',
            providerReference: params.providerReference,
            expectedAmount: settlement.netSettlementAmount,
            providerAmount: reportedRupees,
            actor: params.actorId,
            note: `Amount mismatch: expected INR ${Number(settlement.netSettlementAmount).toFixed(2)}, got INR ${reportedRupees.toFixed(2)}.`,
            timestamp: now,
          },
        },
      }
    );
    await notifyAdminsSettlementAlertOnce({
      dedupKey: `admin.settlement.mismatch`,
      title: `Settlement Amount Mismatch: ${settlement.settlementNumber}`,
      message: `Expected ₹${Number(settlement.netSettlementAmount).toFixed(2)} vs provider ₹${reportedRupees.toFixed(2)}. Settlement placed on hold.`,
      relatedId: String(settlement._id),
    });
    if (current === 'processing') {
      return updateAdminSettlementStatus({
        settlementId: String(settlement._id),
        targetStatus: 'on_hold',
        reason: `Provider payout amount mismatch (expected INR ${Number(settlement.netSettlementAmount).toFixed(2)}, provider reported INR ${reportedRupees.toFixed(2)})`,
        trustedWebhookSystem: params.actorRole === 'system' && params.actorId === 'gateway_webhook',
        actorId: params.actorId,
        actorRole: params.actorRole,
      });
    }
    return Settlement.findById(settlement._id);
  }

  if (params.outcome === 'processing') {
    return settlement;
  }

  const targetStatus: SettlementStatus =
    params.outcome === 'processed'
      ? 'completed'
      : params.outcome === 'reversed'
        ? 'reversed'
        : 'failed';

  const isWebhookSystem = params.actorRole === 'system' && params.actorId === 'gateway_webhook';

  // Ensure direct processing path if webhook arrives slightly before/from eligible/approved
  if ((current === 'approved' || current === 'eligible') && targetStatus === 'completed') {
    await updateAdminSettlementStatus({
      settlementId: String(settlement._id),
      targetStatus: 'processing',
      payoutReference: params.providerReference,
      reason: 'Provider event triggered processing stage before confirmation',
      trustedWebhookSystem: isWebhookSystem,
      actorId: params.actorId,
      actorRole: params.actorRole,
    });
  }

  const updated = await updateAdminSettlementStatus({
    settlementId: String(settlement._id),
    targetStatus,
    confirmed: true,
    verifiedProviderConfirmation: true,
    trustedWebhookSystem: isWebhookSystem,
    payoutReference: params.providerReference || settlement.payoutReference,
    providerPayoutId: params.providerReference || settlement.providerPayoutId,
    providerReportedAmountPaise:
      typeof params.reportedAmountPaise === 'number' ? params.reportedAmountPaise : expectedPaise,
    reason:
      params.reason ||
      params.note ||
      `Provider ${params.outcome} confirmation (${params.providerReference})`,
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  await Settlement.updateOne(
    { _id: updated._id },
    {
      $push: {
        'reconciliation.history': {
          action: `provider.${params.outcome}`,
          outcome:
            targetStatus === 'completed'
              ? 'matched'
              : targetStatus === 'reversed'
                ? 'reversed_at_provider'
                : 'failed_at_provider',
          providerReference: params.providerReference,
          expectedAmount: updated.netSettlementAmount,
          providerAmount:
            typeof params.reportedAmountPaise === 'number'
              ? fromPaise(params.reportedAmountPaise)
              : updated.netSettlementAmount,
          actor: params.actorId,
          note: params.note,
          timestamp: now,
        },
      },
    }
  );

  return Settlement.findById(updated._id);
}

export async function syncAdminSettlementPayoutStatus(
  settlementId: string,
  actor: { actorId: string; actorRole: string; actorEmail?: string }
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Admin access required.');
  }
  const settlement: any = await Settlement.findById(settlementId);
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }
  const ref = String(settlement.providerPayoutId || settlement.payoutReference || '').trim();
  if (!ref) {
    await Settlement.updateOne(
      { _id: settlement._id },
      {
        $set: {
          'reconciliation.status': 'missing_provider_ref',
          'reconciliation.lastCheckedAt': new Date(),
          'reconciliation.notes': 'No provider payout/transfer ID is attached to sync.',
        },
      }
    );
    throw new EarningsError(400, 'Settlement has no provider payout reference to synchronize.');
  }

  const activeSettings = await resolveActivePlatformSettings();
  const policy = normalizePlatformSettlementPolicy(activeSettings);
  const adapter = getActivePayoutProviderAdapter({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });
  if (!adapter) {
    throw new EarningsError(400, 'No electronic payout provider is active on this server.');
  }

  const statusResult = await adapter.retrieveSettlementTransfer(ref);
  return applyVerifiedProviderSettlementOutcome({
    settlementId: String(settlement._id),
    providerReference: statusResult.providerTransferId,
    outcome: statusResult.status,
    reportedAmountPaise: statusResult.amountPaise || undefined,
    reportedCurrency: statusResult.currency,
    reason: statusResult.failureReason,
    actorId: actor.actorId,
    actorRole: actor.actorRole,
    note: `Synchronized from ${adapter.providerLabel}`,
  });
}

export async function reconcileAdminSettlement(
  settlementId: string,
  params: {
    providerReference?: unknown;
    providerAmount?: unknown;
    providerOutcome?: unknown;
    note?: unknown;
  },
  actor: { actorId: string; actorRole: string; actorEmail?: string }
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Admin reconciliation access required.');
  }
  const settlement: any = await Settlement.findById(settlementId);
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }

  const ref =
    typeof params.providerReference === 'string' && params.providerReference.trim()
      ? params.providerReference.trim()
      : String(settlement.providerPayoutId || settlement.payoutReference || '').trim();

  if (!ref) {
    const now = new Date();
    const updatedMiss = await Settlement.findByIdAndUpdate(
      settlement._id,
      {
        $set: {
          'reconciliation.status': 'missing_provider_ref',
          'reconciliation.lastCheckedAt': now,
          'reconciliation.notes': 'Missing provider reference during reconciliation check.',
        },
        $push: {
          'reconciliation.history': {
            action: 'reconcile.manual_check',
            outcome: 'missing_provider_ref',
            expectedAmount: settlement.netSettlementAmount,
            providerAmount: null,
            actor: actor.actorId,
            note: String(params.note || 'Missing provider reference'),
            timestamp: now,
          },
        },
      },
      { returnDocument: 'after' }
    );
    return updatedMiss;
  }

  const reportedAmountPaise =
    params.providerAmount !== undefined && params.providerAmount !== null && params.providerAmount !== ''
      ? toPaise(Number(params.providerAmount))
      : toPaise(Number(settlement.netSettlementAmount || 0));

  const rawOutcome = String(params.providerOutcome || 'processed').trim().toLowerCase();
  const outcome = ['processed', 'failed', 'reversed', 'processing'].includes(rawOutcome)
    ? (rawOutcome as 'processed' | 'failed' | 'reversed' | 'processing')
    : 'processed';

  if (settlement.status === 'completed' && (outcome === 'failed' || outcome === 'processing')) {
    throw new EarningsError(
      409,
      'Completed settlement records are immutable and cannot revert to failed or processing.'
    );
  }

  return applyVerifiedProviderSettlementOutcome({
    settlementId: String(settlement._id),
    providerReference: ref,
    outcome,
    reportedAmountPaise,
    reportedCurrency: 'INR',
    reason: typeof params.note === 'string' ? params.note.trim() : undefined,
    actorId: actor.actorId,
    actorRole: actor.actorRole,
    note:
      typeof params.note === 'string' && params.note.trim()
        ? params.note.trim()
        : 'Admin settlement reconciliation audit',
  });
}

export async function retryAdminFailedSettlement(
  settlementId: string,
  actor: { actorId: string; actorRole: string; actorEmail?: string },
  params: { notes?: unknown; initialStatus?: unknown } = {}
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new EarningsError(403, 'Forbidden. Admin access required to retry failed settlements.');
  }
  const failed: any = await Settlement.findById(settlementId).lean();
  if (!failed) {
    throw new EarningsError(404, 'Settlement record not found.');
  }
  if (failed.status !== 'failed') {
    throw new EarningsError(
      400,
      `Only failed settlements can be retried cleanly (current status: "${failed.status}").`
    );
  }

  // Re-evaluate live unsettled eligible orders (catches refunds/adjustments recorded after original failure!)
  const newSettlement: any = await createAdminSettlementBatch({
    businessId: String(failed.business),
    orderIds: failed.orderIds,
    deductions: failed.deductionDetails,
    notes:
      typeof params.notes === 'string' && params.notes.trim()
        ? params.notes.trim()
        : `Safe retry of failed settlement ${failed.settlementNumber}`,
    initialStatus: params.initialStatus || 'approved',
    idempotencyKey: `retry:${String(failed._id)}:v${Number(failed.retryCount || 0) + 1}`,
    actorId: actor.actorId,
    actorRole: actor.actorRole,
    actorEmail: actor.actorEmail,
  });

  await Settlement.updateOne(
    { _id: newSettlement._id },
    {
      $set: {
        retryOfSettlementId: String(failed._id),
        retryCount: Number(failed.retryCount || 0) + 1,
      },
    }
  );

  return Settlement.findById(newSettlement._id);
}

export async function simulateMockSettlementOutcome(
  settlementId: string,
  params: {
    outcome: 'processed' | 'failed' | 'reversed' | 'amount_mismatch';
    amount?: number;
    reason?: string;
  },
  actor: { actorId: string; actorRole: string; actorEmail?: string }
) {
  if (!isAdminRole(actor.actorRole)) {
    throw new EarningsError(403, 'Forbidden.');
  }
  const activeSettings = await resolveActivePlatformSettings();
  const policy = normalizePlatformSettlementPolicy(activeSettings);
  const providerStatus = getPayoutProviderConfigStatus({
    settlementProviderMode: policy.settlementProviderMode,
    razorpayRouteApproved: policy.razorpayRouteApproved,
  });
  if (providerStatus.mode !== 'mock') {
    throw new EarningsError(403, 'Mock payout outcome simulation is only allowed in sandbox mock mode.');
  }

  const settlement: any = await Settlement.findById(settlementId);
  if (!settlement) {
    throw new EarningsError(404, 'Settlement record not found.');
  }

  const expectedPaise = toPaise(Number(settlement.netSettlementAmount || 0));
  const simPaise =
    params.outcome === 'amount_mismatch'
      ? Math.max(100, expectedPaise - 5000)
      : params.amount !== undefined
        ? toPaise(params.amount)
        : expectedPaise;

  const ref =
    String(settlement.providerPayoutId || '').trim() ||
    `trf_mock_sim_${Date.now().toString(36).toUpperCase()}`;

  const mappedOutcome: 'processed' | 'failed' | 'reversed' =
    params.outcome === 'amount_mismatch' ? 'processed' : params.outcome;

  getMockPayoutAdapterSingleton().registerSimulatedOutcome({
    providerTransferId: ref,
    status: mappedOutcome,
    amountPaise: simPaise,
    failureReason: params.reason,
  });

  return applyVerifiedProviderSettlementOutcome({
    settlementId: String(settlement._id),
    providerReference: ref,
    outcome: mappedOutcome,
    reportedAmountPaise: simPaise,
    reportedCurrency: 'INR',
    reason: params.reason || `Simulated sandbox payout ${params.outcome}`,
    actorId: actor.actorId,
    actorRole: actor.actorRole,
    note: `Sandbox mock adapter simulated outcome: ${params.outcome}`,
  });
}

export async function exportAdminSettlementsCsv(filters: {
  businessId?: string;
  status?: string;
  startDate?: string;
  endDate?: string;
  q?: string;
}) {
  const dash = await getAdminSettlementsDashboard({
    ...filters,
    page: 1,
    limit: 5000,
  });

  const headers = [
    'Settlement Reference',
    'Merchant Name',
    'Initiated Date',
    'Completed Date',
    'Status',
    'Provider Mode',
    'Provider Payout Reference',
    'Reconciliation Status',
    'Orders Count',
    'Gross Eligible Sales (INR)',
    'Refunds (INR)',
    'Platform Commission (INR)',
    'Other Deductions (INR)',
    'Net Payable Amount (INR)',
    'Failure / Rejection / Hold Reason',
  ];

  const rows = dash.items.map((s: any) => [
    s.settlementNumber,
    s.businessName,
    s.initiatedAt ? new Date(s.initiatedAt).toISOString().slice(0, 10) : '',
    s.completedAt ? new Date(s.completedAt).toISOString().slice(0, 10) : '',
    s.status,
    s.providerMode || 'internal_ledger',
    s.providerPayoutId || s.payoutReference || '',
    s.reconciliation?.status || 'not_applicable',
    Array.isArray(s.orderIds) ? s.orderIds.length : 0,
    Number(s.grossEligibleSales || 0).toFixed(2),
    Number(s.refundsAndReversals || 0).toFixed(2),
    Number(s.platformCommission || 0).toFixed(2),
    Number(s.otherDeductions || 0).toFixed(2),
    Number(s.netSettlementAmount || 0).toFixed(2),
    s.failureReason || s.rejectionReason || s.holdReason || s.reversalReason || '',
  ]);

  const csv = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map(r => r.map(sanitizeCsvCell).join(',')),
  ].join('\r\n');

  return {
    filename: `localhub-admin-settlements-${new Date().toISOString().slice(0, 10)}.csv`,
    csv,
  };
}

export async function processSettlementProviderWebhookEvent(
  normalizedEvent: PaymentWebhookNormalizedEvent
): Promise<{
  matched: boolean;
  duplicate: boolean;
  settlement: any | null;
  note: string;
}> {
  const transferRef = String(normalizedEvent.providerTransferId || '').trim();
  const explicitSettlementId = String(normalizedEvent.settlementId || '').trim();
  const receiptRef = String(normalizedEvent.receiptReference || '').trim();

  const orClauses: Record<string, any>[] = [];
  if (explicitSettlementId) orClauses.push({ _id: explicitSettlementId });
  if (transferRef) {
    orClauses.push({ providerPayoutId: transferRef });
    orClauses.push({ payoutReference: transferRef });
  }
  if (receiptRef) orClauses.push({ settlementNumber: receiptRef });

  if (orClauses.length === 0) {
    return {
      matched: false,
      duplicate: false,
      settlement: null,
      note: 'Settlement webhook missing settlement or transfer identifier.',
    };
  }

  const settlement: any = await Settlement.findOne({ $or: orClauses });
  if (!settlement) {
    return {
      matched: false,
      duplicate: false,
      settlement: null,
      note: 'No matching LocalHub settlement found for provider event.',
    };
  }

  if (
    Array.isArray(settlement.processedWebhookEventIds) &&
    settlement.processedWebhookEventIds.includes(normalizedEvent.eventId)
  ) {
    return {
      matched: true,
      duplicate: true,
      settlement,
      note: `Duplicate settlement webhook event ${normalizedEvent.eventId} skipped.`,
    };
  }

  const outcomeMap: Record<string, 'processing' | 'processed' | 'failed' | 'reversed'> = {
    transfer_processing: 'processing',
    transfer_processed: 'processed',
    transfer_failed: 'failed',
    transfer_reversed: 'reversed',
  };
  const mappedOutcome = outcomeMap[normalizedEvent.normalizedStatus];
  if (!mappedOutcome) {
    return {
      matched: true,
      duplicate: false,
      settlement,
      note: `Unhandled transfer webhook normalizedStatus: ${normalizedEvent.normalizedStatus}`,
    };
  }

  const updated = await applyVerifiedProviderSettlementOutcome({
    settlementId: String(settlement._id),
    providerReference: transferRef || settlement.providerPayoutId || normalizedEvent.eventId,
    outcome: mappedOutcome,
    reportedAmountPaise: normalizedEvent.amountPaise,
    reportedCurrency: normalizedEvent.currency || 'INR',
    reason: normalizedEvent.failureReason,
    eventId: normalizedEvent.eventId,
    actorId: 'gateway_webhook',
    actorRole: 'system',
    note: `Verified provider webhook (${normalizedEvent.rawEventName || mappedOutcome})`,
  });

  return {
    matched: true,
    duplicate: false,
    settlement: updated,
    note: `Processed settlement provider webhook (${normalizedEvent.rawEventName || mappedOutcome})`,
  };
}
