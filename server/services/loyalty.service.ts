import crypto from 'node:crypto';
import mongoose from 'mongoose';
import {
  AuditLog,
  LoyaltyAccount,
  LoyaltyRedemption,
  LoyaltyReward,
  LoyaltyTransaction,
  Offer,
  Order,
  PlatformSetting,
  User,
} from '../db/db.js';
import { LoyaltyTierKey } from '../models/LoyaltyAccount.js';
import {
  IPlatformLoyaltyConfig,
  IPlatformLoyaltyTierConfig,
  IPlatformReferralConfig,
  LoyaltyTierKeySetting,
} from '../models/PlatformSetting.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { generateUniqueCouponCode } from './offer.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import { isSuperAdminRole } from '../middleware/rbac.js';

export class LoyaltyError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, any>;

  constructor(
    statusCode: number,
    message: string,
    code = 'LOYALTY_ERROR',
    details?: Record<string, any>
  ) {
    super(message);
    this.name = 'LoyaltyError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const LOYALTY_TIER_ORDER: LoyaltyTierKeySetting[] = [
  'bronze',
  'silver',
  'gold',
  'platinum',
];

export const DEFAULT_LOYALTY_TIERS: IPlatformLoyaltyTierConfig[] = [
  {
    key: 'bronze',
    name: 'Bronze',
    description: 'Entry loyalty tier for every LocalHub customer.',
    minQualifyingPoints: 0,
    minQualifyingSpend: 0,
    bonusEarnMultiplier: 1.0,
    badgeColor: '#b45309',
    benefits: ['Earn standard loyalty points on completed paid orders', 'Redeem points for platform checkout vouchers'],
  },
  {
    key: 'silver',
    name: 'Silver',
    description: '25% bonus points earning rate across eligible orders.',
    minQualifyingPoints: 500,
    minQualifyingSpend: 15000,
    bonusEarnMultiplier: 1.25,
    badgeColor: '#64748b',
    benefits: ['1.25x points earning rate', 'Unlock Silver-tier platform rewards'],
  },
  {
    key: 'gold',
    name: 'Gold',
    description: '50% bonus points earning rate & exclusive discount perks.',
    minQualifyingPoints: 2000,
    minQualifyingSpend: 50000,
    bonusEarnMultiplier: 1.5,
    badgeColor: '#d97706',
    benefits: ['1.5x points earning rate', 'Priority access to Gold-tier rewards'],
  },
  {
    key: 'platinum',
    name: 'Platinum',
    description: 'Double points earning power and VIP platform rewards.',
    minQualifyingPoints: 5000,
    minQualifyingSpend: 125000,
    bonusEarnMultiplier: 2.0,
    badgeColor: '#7c3aed',
    benefits: ['2.0x points earning rate', 'All VIP platform reward vouchers unlocked'],
  },
];

export const DEFAULT_LOYALTY_CONFIG: IPlatformLoyaltyConfig = {
  enabled: true,
  pointsPerAmount: 1,
  amountStep: 100,
  roundingMode: 'floor',
  qualifyingOrderStatuses: ['Completed'],
  minOrderAmountForPoints: 100,
  maxPointsPerOrder: null,
  includeTaxAndDelivery: false,
  pointsToInrRate: 1,
  minRedemptionPoints: 50,
  maxRedemptionPointsPerReward: 5000,
  rewardValidityDays: 30,
  pointsExpiryDays: 365,
  expiryReminderDays: 14,
  reversePointsOnRefundOrCancel: true,
  clawbackShortfallPolicy: 'clamp_zero',
  tierEvaluationWindowDays: 365,
  tierDowngradePolicy: 'rolling_window_step_down',
  tiers: DEFAULT_LOYALTY_TIERS,
};

export const DEFAULT_REFERRAL_CONFIG: IPlatformReferralConfig = {
  enabled: true,
  referrerRewardPoints: 150,
  refereeRewardPoints: 100,
  qualifyingAction: 'first_completed_paid_order',
  minQualifyingOrderAmount: 200,
  maxSuccessfulReferralsPerUser: 25,
  rewardClaimWindowDays: 30,
  campaignExpiresAt: null,
  reverseOnQualifyingOrderRefund: true,
  suspiciousDailyReferralThreshold: 5,
};

// Sliding-window rate limit for validation and redemption endpoints
const loyaltyRateBuckets = new Map<string, number[]>();

export function clearLoyaltyRateLimitsForTesting(): void {
  loyaltyRateBuckets.clear();
}

export function enforceLoyaltyRateLimit(
  bucketKey: string,
  maxRequests = 30,
  windowMs = 60_000
): void {
  const key = String(bucketKey || 'anon').slice(0, 160);
  const now = Date.now();
  const recent = (loyaltyRateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= maxRequests) {
    loyaltyRateBuckets.set(key, recent);
    throw new LoyaltyError(
      429,
      'Too many loyalty or referral requests. Please wait a minute and try again.',
      'LOYALTY_RATE_LIMITED'
    );
  }
  recent.push(now);
  loyaltyRateBuckets.set(key, recent);
}

function normalizeTierList(rawTiers: unknown): IPlatformLoyaltyTierConfig[] {
  const map = new Map<LoyaltyTierKeySetting, IPlatformLoyaltyTierConfig>();
  for (const def of DEFAULT_LOYALTY_TIERS) {
    map.set(def.key, { ...def, benefits: [...def.benefits] });
  }
  if (Array.isArray(rawTiers)) {
    for (const item of rawTiers) {
      if (!item || typeof item !== 'object') continue;
      const key = String(item.key || '').trim().toLowerCase() as LoyaltyTierKeySetting;
      if (!LOYALTY_TIER_ORDER.includes(key)) continue;
      const existing = map.get(key)!;
      map.set(key, {
        key,
        name:
          typeof item.name === 'string' && item.name.trim()
            ? item.name.trim().slice(0, 40)
            : existing.name,
        description:
          typeof item.description === 'string'
            ? item.description.trim().slice(0, 240)
            : existing.description,
        minQualifyingPoints:
          typeof item.minQualifyingPoints === 'number' && Number.isFinite(item.minQualifyingPoints)
            ? Math.max(0, Math.round(item.minQualifyingPoints))
            : existing.minQualifyingPoints,
        minQualifyingSpend:
          typeof item.minQualifyingSpend === 'number' && Number.isFinite(item.minQualifyingSpend)
            ? Math.max(0, Math.round(item.minQualifyingSpend))
            : existing.minQualifyingSpend,
        bonusEarnMultiplier:
          typeof item.bonusEarnMultiplier === 'number' && Number.isFinite(item.bonusEarnMultiplier)
            ? Math.max(1, Math.min(5, Number(item.bonusEarnMultiplier)))
            : existing.bonusEarnMultiplier,
        badgeColor:
          typeof item.badgeColor === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(item.badgeColor.trim())
            ? item.badgeColor.trim()
            : existing.badgeColor,
        benefits: Array.isArray(item.benefits)
          ? item.benefits
              .map((b: any) => String(b || '').trim())
              .filter(Boolean)
              .slice(0, 6)
          : existing.benefits,
      });
    }
  }
  // Ensure bronze stays accessible at 0
  const bronze = map.get('bronze')!;
  bronze.minQualifyingPoints = 0;
  bronze.minQualifyingSpend = 0;

  return LOYALTY_TIER_ORDER.map((k) => map.get(k)!);
}

export async function getEffectiveLoyaltyAndReferralSettings(): Promise<{
  loyaltyConfig: IPlatformLoyaltyConfig;
  referralConfig: IPlatformReferralConfig;
  inAppNotificationsEnabled: boolean;
}> {
  const setting: any = await PlatformSetting.findOne({ key: 'global' }).lean();
  const storedL = setting?.loyaltyConfig && typeof setting.loyaltyConfig === 'object' ? setting.loyaltyConfig : {};
  const storedR = setting?.referralConfig && typeof setting.referralConfig === 'object' ? setting.referralConfig : {};

  const loyaltyConfig: IPlatformLoyaltyConfig = {
    enabled: storedL.enabled !== undefined ? Boolean(storedL.enabled) : DEFAULT_LOYALTY_CONFIG.enabled,
    pointsPerAmount:
      typeof storedL.pointsPerAmount === 'number' && storedL.pointsPerAmount > 0
        ? storedL.pointsPerAmount
        : DEFAULT_LOYALTY_CONFIG.pointsPerAmount,
    amountStep:
      typeof storedL.amountStep === 'number' && storedL.amountStep >= 1
        ? storedL.amountStep
        : DEFAULT_LOYALTY_CONFIG.amountStep,
    roundingMode: ['floor', 'round', 'ceil'].includes(storedL.roundingMode)
      ? storedL.roundingMode
      : DEFAULT_LOYALTY_CONFIG.roundingMode,
    qualifyingOrderStatuses:
      Array.isArray(storedL.qualifyingOrderStatuses) && storedL.qualifyingOrderStatuses.length > 0
        ? storedL.qualifyingOrderStatuses.map((s: any) => String(s))
        : [...DEFAULT_LOYALTY_CONFIG.qualifyingOrderStatuses],
    minOrderAmountForPoints:
      typeof storedL.minOrderAmountForPoints === 'number' && storedL.minOrderAmountForPoints >= 0
        ? storedL.minOrderAmountForPoints
        : DEFAULT_LOYALTY_CONFIG.minOrderAmountForPoints,
    maxPointsPerOrder:
      typeof storedL.maxPointsPerOrder === 'number' && storedL.maxPointsPerOrder > 0
        ? Math.floor(storedL.maxPointsPerOrder)
        : null,
    includeTaxAndDelivery:
      storedL.includeTaxAndDelivery !== undefined
        ? Boolean(storedL.includeTaxAndDelivery)
        : DEFAULT_LOYALTY_CONFIG.includeTaxAndDelivery,
    pointsToInrRate:
      typeof storedL.pointsToInrRate === 'number' && storedL.pointsToInrRate > 0
        ? Number(storedL.pointsToInrRate)
        : DEFAULT_LOYALTY_CONFIG.pointsToInrRate,
    minRedemptionPoints:
      typeof storedL.minRedemptionPoints === 'number' && storedL.minRedemptionPoints >= 1
        ? Math.floor(storedL.minRedemptionPoints)
        : DEFAULT_LOYALTY_CONFIG.minRedemptionPoints,
    maxRedemptionPointsPerReward:
      typeof storedL.maxRedemptionPointsPerReward === 'number' &&
      storedL.maxRedemptionPointsPerReward >= 1
        ? Math.floor(storedL.maxRedemptionPointsPerReward)
        : DEFAULT_LOYALTY_CONFIG.maxRedemptionPointsPerReward,
    rewardValidityDays:
      typeof storedL.rewardValidityDays === 'number' && storedL.rewardValidityDays >= 1
        ? Math.floor(storedL.rewardValidityDays)
        : DEFAULT_LOYALTY_CONFIG.rewardValidityDays,
    pointsExpiryDays:
      storedL.pointsExpiryDays === null
        ? null
        : typeof storedL.pointsExpiryDays === 'number' && storedL.pointsExpiryDays >= 1
          ? Math.floor(storedL.pointsExpiryDays)
          : DEFAULT_LOYALTY_CONFIG.pointsExpiryDays,
    expiryReminderDays:
      typeof storedL.expiryReminderDays === 'number' && storedL.expiryReminderDays >= 0
        ? Math.floor(storedL.expiryReminderDays)
        : DEFAULT_LOYALTY_CONFIG.expiryReminderDays,
    reversePointsOnRefundOrCancel:
      storedL.reversePointsOnRefundOrCancel !== undefined
        ? Boolean(storedL.reversePointsOnRefundOrCancel)
        : DEFAULT_LOYALTY_CONFIG.reversePointsOnRefundOrCancel,
    clawbackShortfallPolicy:
      storedL.clawbackShortfallPolicy === 'allow_negative' ? 'allow_negative' : 'clamp_zero',
    tierEvaluationWindowDays:
      storedL.tierEvaluationWindowDays === null
        ? null
        : typeof storedL.tierEvaluationWindowDays === 'number' && storedL.tierEvaluationWindowDays >= 7
          ? Math.floor(storedL.tierEvaluationWindowDays)
          : DEFAULT_LOYALTY_CONFIG.tierEvaluationWindowDays,
    tierDowngradePolicy:
      storedL.tierDowngradePolicy === 'never_downgrade'
        ? 'never_downgrade'
        : 'rolling_window_step_down',
    tiers: normalizeTierList(storedL.tiers),
    updatedBy: storedL.updatedBy || '',
    updatedAt: storedL.updatedAt || null,
  };

  const referralConfig: IPlatformReferralConfig = {
    enabled: storedR.enabled !== undefined ? Boolean(storedR.enabled) : DEFAULT_REFERRAL_CONFIG.enabled,
    referrerRewardPoints:
      typeof storedR.referrerRewardPoints === 'number' && storedR.referrerRewardPoints >= 0
        ? Math.floor(storedR.referrerRewardPoints)
        : DEFAULT_REFERRAL_CONFIG.referrerRewardPoints,
    refereeRewardPoints:
      typeof storedR.refereeRewardPoints === 'number' && storedR.refereeRewardPoints >= 0
        ? Math.floor(storedR.refereeRewardPoints)
        : DEFAULT_REFERRAL_CONFIG.refereeRewardPoints,
    qualifyingAction: 'first_completed_paid_order',
    minQualifyingOrderAmount:
      typeof storedR.minQualifyingOrderAmount === 'number' && storedR.minQualifyingOrderAmount >= 0
        ? Number(storedR.minQualifyingOrderAmount)
        : DEFAULT_REFERRAL_CONFIG.minQualifyingOrderAmount,
    maxSuccessfulReferralsPerUser:
      storedR.maxSuccessfulReferralsPerUser === null
        ? null
        : typeof storedR.maxSuccessfulReferralsPerUser === 'number' &&
            storedR.maxSuccessfulReferralsPerUser >= 1
          ? Math.floor(storedR.maxSuccessfulReferralsPerUser)
          : DEFAULT_REFERRAL_CONFIG.maxSuccessfulReferralsPerUser,
    rewardClaimWindowDays:
      typeof storedR.rewardClaimWindowDays === 'number' && storedR.rewardClaimWindowDays >= 1
        ? Math.floor(storedR.rewardClaimWindowDays)
        : DEFAULT_REFERRAL_CONFIG.rewardClaimWindowDays,
    campaignExpiresAt: storedR.campaignExpiresAt ? new Date(storedR.campaignExpiresAt) : null,
    reverseOnQualifyingOrderRefund:
      storedR.reverseOnQualifyingOrderRefund !== undefined
        ? Boolean(storedR.reverseOnQualifyingOrderRefund)
        : DEFAULT_REFERRAL_CONFIG.reverseOnQualifyingOrderRefund,
    suspiciousDailyReferralThreshold:
      typeof storedR.suspiciousDailyReferralThreshold === 'number' &&
      storedR.suspiciousDailyReferralThreshold >= 1
        ? Math.floor(storedR.suspiciousDailyReferralThreshold)
        : DEFAULT_REFERRAL_CONFIG.suspiciousDailyReferralThreshold,
    updatedBy: storedR.updatedBy || '',
    updatedAt: storedR.updatedAt || null,
  };

  const inAppNotificationsEnabled = setting?.notificationConfig?.inAppEnabled !== false;
  return { loyaltyConfig, referralConfig, inAppNotificationsEnabled };
}

async function ensureDefaultRewardsCatalogSeeded(): Promise<void> {
  const existingCount = await LoyaltyReward.countDocuments();
  if (existingCount > 0) return;

  const starters = [
    {
      title: '₹50 Checkout Discount Voucher',
      description: 'Save ₹50 on any store order above ₹250 across LocalHub.',
      rewardType: 'fixed_checkout_discount',
      pointsRequired: 50,
      rewardValue: 50,
      discountType: 'fixed',
      minimumOrder: 250,
      validityDays: 30,
      maxRedemptionsPerCustomer: null,
      minTierRequired: 'bronze',
      isActive: true,
      isDefaultSeeded: true,
    },
    {
      title: '₹150 Marketplace Coupon',
      description: 'Get ₹150 off platform orders above ₹600.',
      rewardType: 'discount_coupon',
      pointsRequired: 140,
      rewardValue: 150,
      discountType: 'fixed',
      minimumOrder: 600,
      validityDays: 30,
      maxRedemptionsPerCustomer: null,
      minTierRequired: 'bronze',
      isActive: true,
      isDefaultSeeded: true,
    },
    {
      title: '15% Silver Member Special',
      description: 'Special one-time 15% savings (up to ₹300) for Silver+ members.',
      rewardType: 'special_reward',
      pointsRequired: 200,
      rewardValue: 15,
      discountType: 'percentage',
      minimumOrder: 500,
      maximumDiscount: 300,
      validityDays: 45,
      maxRedemptionsPerCustomer: 1,
      minTierRequired: 'silver',
      isActive: true,
      isDefaultSeeded: true,
    },
  ];
  await LoyaltyReward.insertMany(starters).catch(() => {});
}

export async function generateUniqueReferralCode(nameHint?: string): Promise<string> {
  const prefixRaw = String(nameHint || 'LH')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
  const prefix = prefixRaw || 'LH';

  for (let i = 0; i < 8; i++) {
    const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const candidate = `REF-${prefix}-${suffix}`;
    const conflict = await LoyaltyAccount.findOne({ referralCode: candidate }).select('_id').lean();
    if (!conflict) return candidate;
  }
  return `REF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export async function ensureCustomerLoyaltyAccount(customerId: string): Promise<any> {
  const cleanId = String(customerId || '').trim();
  if (!cleanId) {
    throw new LoyaltyError(400, 'Customer identifier is required.', 'INVALID_CUSTOMER');
  }
  const existing = await LoyaltyAccount.findOne({ customer: cleanId });
  if (existing) return existing;

  const user: any = await User.findById(cleanId).select('_id role name').lean();
  if (!user) {
    throw new LoyaltyError(404, 'Customer account not found.', 'USER_NOT_FOUND');
  }
  if (user.role !== 'customer') {
    throw new LoyaltyError(
      403,
      'Loyalty and referral accounts are exclusively available for customer accounts.',
      'CUSTOMER_ROLE_REQUIRED'
    );
  }

  const referralCode = await generateUniqueReferralCode(user.name);
  try {
    return await LoyaltyAccount.create({
      customer: cleanId,
      referralCode,
      availablePoints: 0,
      lifetimePointsEarned: 0,
      lifetimePointsRedeemed: 0,
      lifetimePointsExpired: 0,
      lifetimePointsReversed: 0,
      qualifyingSpendTotal: 0,
      currentTier: 'bronze',
      highestTierReached: 'bronze',
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      const raced = await LoyaltyAccount.findOne({ customer: cleanId });
      if (raced) return raced;
    }
    throw err;
  }
}

export async function consumePointsFifoFromCredits(
  customerId: string,
  pointsToConsume: number
): Promise<void> {
  let remainingToConsume = Math.max(0, Math.floor(pointsToConsume));
  if (remainingToConsume <= 0) return;

  const activeCredits = await LoyaltyTransaction.find({
    customer: customerId,
    pointsDelta: { $gt: 0 },
    remainingPoints: { $gt: 0 },
    status: 'completed',
  }).sort({ expiresAt: 1, createdAt: 1 });

  for (const credit of activeCredits) {
    if (remainingToConsume <= 0) break;
    const avail = Number(credit.remainingPoints || 0);
    if (avail <= 0) continue;
    const take = Math.min(avail, remainingToConsume);
    const updated = await LoyaltyTransaction.findOneAndUpdate(
      { _id: credit._id, remainingPoints: { $gte: take } },
      { $inc: { remainingPoints: -take } },
      { returnDocument: 'after' }
    );
    if (updated) {
      remainingToConsume -= take;
    }
  }
}

export async function applyAtomicLoyaltyCredit(params: {
  customerId: string;
  points: number;
  type:
    | 'earn_order'
    | 'referral_referrer_bonus'
    | 'referral_referee_bonus'
    | 'admin_credit';
  source: 'order' | 'referral' | 'superadmin';
  reason: string;
  idempotencyKey: string;
  orderId?: string | null;
  orderNumber?: string;
  qualifyingSpendIncrement?: number;
  referralId?: string | null;
  expiresAt?: Date | null;
  actorId?: string;
  actorRole?: string;
  metadata?: Record<string, any>;
}): Promise<{ credited: boolean; transaction: any; account: any }> {
  const pts = Math.floor(Number(params.points || 0));
  if (!Number.isFinite(pts) || pts <= 0) {
    const account = await ensureCustomerLoyaltyAccount(params.customerId);
    return { credited: false, transaction: null, account };
  }

  const account = await ensureCustomerLoyaltyAccount(params.customerId);

  // Check pre-existing idempotent ledger entry before incrementing balance
  const existingTx = await LoyaltyTransaction.findOne({ idempotencyKey: params.idempotencyKey }).lean();
  if (existingTx) {
    return { credited: false, transaction: existingTx, account };
  }

  const newBalanceGuess = Number(account.availablePoints || 0) + pts;
  let tx: any;
  try {
    tx = await LoyaltyTransaction.create({
      customer: params.customerId,
      type: params.type,
      pointsDelta: pts,
      remainingPoints: pts,
      balanceAfter: newBalanceGuess,
      status: 'completed',
      source: params.source,
      orderId: params.orderId || null,
      orderNumber: params.orderNumber || '',
      referralId: params.referralId || null,
      expiresAt: params.expiresAt || null,
      reason: params.reason.slice(0, 500),
      actorId: params.actorId || 'system',
      actorRole: params.actorRole || 'system',
      idempotencyKey: params.idempotencyKey,
      metadata: params.metadata,
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      const dupe = await LoyaltyTransaction.findOne({ idempotencyKey: params.idempotencyKey }).lean();
      return { credited: false, transaction: dupe, account };
    }
    throw err;
  }

  const updatedAcc = await LoyaltyAccount.findOneAndUpdate(
    { _id: account._id },
    {
      $inc: {
        availablePoints: pts,
        lifetimePointsEarned: pts,
        ...(params.qualifyingSpendIncrement && params.qualifyingSpendIncrement > 0
          ? { qualifyingSpendTotal: params.qualifyingSpendIncrement }
          : {}),
      },
    },
    { returnDocument: 'after' }
  );

  if (updatedAcc && updatedAcc.availablePoints !== newBalanceGuess) {
    await LoyaltyTransaction.updateOne(
      { _id: tx._id },
      { $set: { balanceAfter: updatedAcc.availablePoints } }
    );
    tx.balanceAfter = updatedAcc.availablePoints;
  }

  return { credited: true, transaction: tx, account: updatedAcc || account };
}

export async function applyControlledLoyaltyClawback(params: {
  customerId: string;
  requestedDebitPoints: number;
  type: 'reverse_refund' | 'reverse_cancel' | 'referral_clawback' | 'admin_debit';
  source: 'order' | 'referral' | 'superadmin';
  reason: string;
  idempotencyKey: string;
  orderId?: string | null;
  orderNumber?: string;
  referralId?: string | null;
  qualifyingSpendDecrement?: number;
  shortfallPolicy: 'clamp_zero' | 'allow_negative';
  actorId?: string;
  actorRole?: string;
  metadata?: Record<string, any>;
}): Promise<{ debitedPoints: number; shortfallPoints: number; duplicate: boolean; account: any }> {
  const reqPts = Math.floor(Number(params.requestedDebitPoints || 0));
  if (!Number.isFinite(reqPts) || reqPts <= 0) {
    const account = await ensureCustomerLoyaltyAccount(params.customerId);
    return { debitedPoints: 0, shortfallPoints: 0, duplicate: false, account };
  }

  const account = await ensureCustomerLoyaltyAccount(params.customerId);
  const existingTx = await LoyaltyTransaction.findOne({ idempotencyKey: params.idempotencyKey }).lean();
  if (existingTx) {
    return {
      debitedPoints: Math.abs(Number(existingTx.pointsDelta || 0)),
      shortfallPoints: Number(existingTx.metadata?.shortfallPoints || 0),
      duplicate: true,
      account,
    };
  }

  // Insert idempotency ledger placeholder AFTER computing actual permitted delta atomically
  let updatedAcc: any = null;
  let actualDebit = reqPts;
  let shortfallPoints = 0;

  if (params.shortfallPolicy === 'allow_negative') {
    updatedAcc = await LoyaltyAccount.findOneAndUpdate(
      { _id: account._id },
      {
        $inc: {
          availablePoints: -reqPts,
          lifetimePointsReversed: params.type === 'admin_debit' ? 0 : reqPts,
          ...(params.qualifyingSpendDecrement && params.qualifyingSpendDecrement > 0
            ? { qualifyingSpendTotal: -params.qualifyingSpendDecrement }
            : {}),
        },
      },
      { returnDocument: 'after' }
    );
  } else {
    // Atomic CAS loop / conditional clamp to >= 0 so balance never unexpectedly turns negative
    for (let attempt = 0; attempt < 5; attempt++) {
      const fresh = await LoyaltyAccount.findById(account._id).lean();
      if (!fresh) break;
      const currentBal = Math.max(0, Number((fresh as any).availablePoints || 0));
      actualDebit = Math.min(currentBal, reqPts);
      shortfallPoints = Math.max(0, reqPts - actualDebit);
      updatedAcc = await LoyaltyAccount.findOneAndUpdate(
        {
          _id: account._id,
          availablePoints: (fresh as any).availablePoints,
        },
        {
          $inc: {
            availablePoints: -actualDebit,
            ...(params.type !== 'admin_debit' && actualDebit > 0
              ? { lifetimePointsReversed: actualDebit }
              : {}),
            ...(params.qualifyingSpendDecrement && params.qualifyingSpendDecrement > 0
              ? { qualifyingSpendTotal: -Math.min(Number((fresh as any).qualifyingSpendTotal || 0), params.qualifyingSpendDecrement) }
              : {}),
          },
        },
        { returnDocument: 'after' }
      );
      if (updatedAcc) break;
    }
  }

  const finalBalance = Number(updatedAcc?.availablePoints ?? account.availablePoints ?? 0);

  try {
    await LoyaltyTransaction.create({
      customer: params.customerId,
      type: params.type,
      pointsDelta: -actualDebit,
      remainingPoints: 0,
      balanceAfter: finalBalance,
      status: 'completed',
      source: params.source,
      orderId: params.orderId || null,
      orderNumber: params.orderNumber || '',
      referralId: params.referralId || null,
      reason: params.reason.slice(0, 500),
      actorId: params.actorId || 'system',
      actorRole: params.actorRole || 'system',
      idempotencyKey: params.idempotencyKey,
      metadata: {
        ...params.metadata,
        requestedDebitPoints: reqPts,
        actualDebitedPoints: actualDebit,
        shortfallPoints,
        shortfallPolicy: params.shortfallPolicy,
      },
    });
  } catch (err: any) {
    if (err?.code === 11000) {
      // Undo speculative increment if concurrent duplicate raced in
      if (actualDebit > 0) {
        await LoyaltyAccount.updateOne(
          { _id: account._id },
          {
            $inc: {
              availablePoints: actualDebit,
              ...(params.type !== 'admin_debit' ? { lifetimePointsReversed: -actualDebit } : {}),
            },
          }
        );
      }
      return { debitedPoints: 0, shortfallPoints: 0, duplicate: true, account };
    }
    throw err;
  }

  if (actualDebit > 0) {
    await consumePointsFifoFromCredits(params.customerId, actualDebit);
  }

  return {
    debitedPoints: actualDebit,
    shortfallPoints,
    duplicate: false,
    account: updatedAcc || account,
  };
}

export async function syncCustomerPointsExpiryAndNotifications(customerId: string): Promise<{
  expiredNow: number;
  pointsExpiringSoon: number;
  nextExpiryDate: Date | null;
}> {
  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  const account = await ensureCustomerLoyaltyAccount(customerId);
  const now = new Date();

  const expiredBatches = await LoyaltyTransaction.find({
    customer: customerId,
    pointsDelta: { $gt: 0 },
    remainingPoints: { $gt: 0 },
    status: 'completed',
    expiresAt: { $ne: null, $lte: now },
  }).sort({ expiresAt: 1 });

  let expiredNow = 0;
  for (const batch of expiredBatches) {
    const batchPts = Math.floor(Number(batch.remainingPoints || 0));
    if (batchPts <= 0) continue;

    // Atomically flip batch so two concurrent reads never expire the same batch twice
    const lockedBatch = await LoyaltyTransaction.findOneAndUpdate(
      { _id: batch._id, status: 'completed', remainingPoints: { $gt: 0 } },
      { $set: { status: 'expired', remainingPoints: 0, expiredAt: now } },
      { returnDocument: 'after' }
    );
    if (!lockedBatch) continue;

    const idemp = `expire:${String(batch._id)}`;
    let updatedAcc: any = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const currAcc: any = await LoyaltyAccount.findById(account._id).select('availablePoints').lean();
      if (!currAcc) break;
      const deduct = Math.min(Math.max(0, Number(currAcc.availablePoints || 0)), batchPts);
      updatedAcc = await LoyaltyAccount.findOneAndUpdate(
        { _id: account._id, availablePoints: currAcc.availablePoints },
        { $inc: { availablePoints: -deduct, lifetimePointsExpired: deduct } },
        { returnDocument: 'after' }
      );
      if (updatedAcc) break;
    }

    await LoyaltyTransaction.create({
      customer: customerId,
      type: 'points_expired',
      pointsDelta: -batchPts,
      remainingPoints: 0,
      balanceAfter: Number(updatedAcc?.availablePoints || 0),
      status: 'completed',
      source: 'expiry_job',
      reason: `Expired ${batchPts} unused loyalty point(s) past validity period.`,
      actorId: 'system',
      actorRole: 'system',
      idempotencyKey: idemp,
      metadata: { expiredTransactionId: String(batch._id), expiresAt: batch.expiresAt },
    }).catch(() => {});

    expiredNow += batchPts;
  }

  // Compute upcoming expiry summary
  const upcomingBatches = await LoyaltyTransaction.find({
    customer: customerId,
    pointsDelta: { $gt: 0 },
    remainingPoints: { $gt: 0 },
    status: 'completed',
    expiresAt: { $gt: now },
  })
    .sort({ expiresAt: 1 })
    .select('remainingPoints expiresAt')
    .lean();

  const nextExpiryDate =
    upcomingBatches.length > 0 && upcomingBatches[0].expiresAt
      ? new Date(upcomingBatches[0].expiresAt)
      : null;

  let pointsExpiringSoon = 0;
  if (loyaltyConfig.expiryReminderDays > 0 && upcomingBatches.length > 0) {
    const cutoff = new Date(now.getTime() + loyaltyConfig.expiryReminderDays * 86400000);
    for (const b of upcomingBatches) {
      if (b.expiresAt && new Date(b.expiresAt) <= cutoff) {
        pointsExpiringSoon += Number(b.remainingPoints || 0);
      }
    }

    if (pointsExpiringSoon > 0 && nextExpiryDate && inAppNotificationsEnabled) {
      const dateStamp = nextExpiryDate.toISOString().slice(0, 10);
      const reminderKey = `expiring:${dateStamp}`;
      if (account.expiryReminderSentKey !== reminderKey) {
        await LoyaltyAccount.updateOne(
          { _id: account._id },
          { $set: { expiryReminderSentKey: reminderKey } }
        );
        await createSafeOrderNotification({
          userId: customerId,
          recipientRole: 'customer',
          title: `${pointsExpiringSoon} Loyalty Point(s) Expiring Soon`,
          message: `You have ${pointsExpiringSoon} loyalty point(s) expiring on ${nextExpiryDate.toLocaleDateString()}. Redeem them before expiry for checkout discounts.`,
          type: 'loyalty',
          eventType: 'loyalty_points_expiring_soon',
          eventKey: `loyalty_expiring:${customerId}:${dateStamp}`,
          metadata: { pointsExpiringSoon, nextExpiryDate: nextExpiryDate.toISOString() },
        });
      }
    }
  }

  return { expiredNow, pointsExpiringSoon, nextExpiryDate };
}

export async function evaluateAndSyncCustomerTier(
  customerId: string,
  reason = 'Tier eligibility evaluation'
): Promise<{
  previousTier: LoyaltyTierKeySetting;
  currentTier: LoyaltyTierKeySetting;
  changed: boolean;
  upgraded: boolean;
  downgraded: boolean;
  qualifyingPointsInWindow: number;
  qualifyingSpendInWindow: number;
  tierConfig: IPlatformLoyaltyTierConfig;
  nextTier: IPlatformLoyaltyTierConfig | null;
}> {
  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  const account = await ensureCustomerLoyaltyAccount(customerId);
  const now = new Date();

  const windowStart =
    loyaltyConfig.tierEvaluationWindowDays !== null
      ? new Date(now.getTime() - loyaltyConfig.tierEvaluationWindowDays * 86400000)
      : null;

  const txMatch: Record<string, any> = {
    customer: customerId,
    type: {
      $in: [
        'earn_order',
        'referral_referrer_bonus',
        'referral_referee_bonus',
        'admin_credit',
        'reverse_refund',
        'reverse_cancel',
        'referral_clawback',
        'admin_debit',
      ],
    },
    ...(windowStart ? { createdAt: { $gte: windowStart } } : {}),
  };

  const orderMatch: Record<string, any> = {
    customer: customerId,
    orderStatus: { $in: loyaltyConfig.qualifyingOrderStatuses },
    paymentStatus: 'paid',
    ...(windowStart ? { createdAt: { $gte: windowStart } } : {}),
  };

  const [txAgg, spendAgg] = await Promise.all([
    LoyaltyTransaction.aggregate([
      { $match: txMatch },
      {
        $group: {
          _id: null,
          netPoints: {
            $sum: {
              $cond: [
                { $in: ['$type', ['reverse_refund', 'reverse_cancel', 'referral_clawback']] },
                { $multiply: [-1, { $ifNull: ['$metadata.requestedDebitPoints', { $abs: '$pointsDelta' }] }] },
                '$pointsDelta',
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
          _id: null,
          totalSpend: {
            $sum: {
              $max: [
                0,
                {
                  $subtract: [
                    { $subtract: ['$subtotal', { $ifNull: ['$discount', 0] }] },
                    { $ifNull: ['$refundedAmount', 0] },
                  ],
                },
              ],
            },
          },
        },
      },
    ]),
  ]);

  const qualifyingPointsInWindow = Math.max(0, Math.floor(Number(txAgg[0]?.netPoints || 0)));
  const qualifyingSpendInWindow = Math.max(0, Number(spendAgg[0]?.totalSpend || 0));

  const sortedTiers = [...loyaltyConfig.tiers].sort(
    (a, b) => LOYALTY_TIER_ORDER.indexOf(a.key) - LOYALTY_TIER_ORDER.indexOf(b.key)
  );

  let eligibleTier: IPlatformLoyaltyTierConfig = sortedTiers[0];
  for (const t of sortedTiers) {
    const meetsPoints = qualifyingPointsInWindow >= t.minQualifyingPoints;
    const meetsSpend = t.minQualifyingSpend > 0 && qualifyingSpendInWindow >= t.minQualifyingSpend;
    if (meetsPoints || meetsSpend) {
      eligibleTier = t;
    }
  }

  const prevTierKey = (account.currentTier || 'bronze') as LoyaltyTierKeySetting;
  const prevRank = LOYALTY_TIER_ORDER.indexOf(prevTierKey);
  const eligibleRank = LOYALTY_TIER_ORDER.indexOf(eligibleTier.key);

  let targetTierKey = eligibleTier.key;
  if (
    eligibleRank < prevRank &&
    loyaltyConfig.tierDowngradePolicy === 'never_downgrade'
  ) {
    targetTierKey = prevTierKey;
  }

  const targetRank = LOYALTY_TIER_ORDER.indexOf(targetTierKey);
  const targetTierConfig =
    sortedTiers.find((t) => t.key === targetTierKey) || sortedTiers[0];
  const nextTier =
    targetRank + 1 < sortedTiers.length ? sortedTiers[targetRank + 1] : null;

  const upgraded = targetRank > prevRank;
  const downgraded = targetRank < prevRank;
  const changed = upgraded || downgraded;

  const updateSet: Record<string, any> = {
    tierEvaluatedAt: now,
  };
  if (changed) {
    updateSet.currentTier = targetTierKey;
    updateSet.tierUpdatedAt = now;
    if (
      LOYALTY_TIER_ORDER.indexOf((account.highestTierReached || 'bronze') as LoyaltyTierKeySetting) <
      targetRank
    ) {
      updateSet.highestTierReached = targetTierKey;
    }
  }
  await LoyaltyAccount.updateOne({ _id: account._id }, { $set: updateSet });

  if (changed) {
    await createSafeAuditLog({
      actor: 'system',
      actorRole: 'system',
      action: upgraded ? 'loyalty.tier_upgraded' : 'loyalty.tier_downgraded',
      targetType: 'loyalty_account',
      targetId: String(account._id),
      previousValue: { tier: prevTierKey },
      newValue: { tier: targetTierKey },
      reason,
      details: {
        customerId,
        qualifyingPointsInWindow,
        qualifyingSpendInWindow,
        downgradePolicy: loyaltyConfig.tierDowngradePolicy,
      },
    });

    if (inAppNotificationsEnabled) {
      await createSafeOrderNotification({
        userId: customerId,
        recipientRole: 'customer',
        title: upgraded
          ? `Congratulations! You reached ${targetTierConfig.name} Tier`
          : `Loyalty Tier Updated to ${targetTierConfig.name}`,
        message: upgraded
          ? `Your loyalty tier upgraded from ${prevTierKey.toUpperCase()} to ${targetTierConfig.name} (${targetTierConfig.bonusEarnMultiplier}x points earning rate).`
          : `Based on our ${loyaltyConfig.tierEvaluationWindowDays || 'rolling'}-day rolling activity policy, your loyalty tier updated to ${targetTierConfig.name}.`,
        type: 'loyalty',
        eventType: upgraded ? 'loyalty_tier_upgraded' : 'loyalty_tier_changed',
        eventKey: `loyalty_tier:${customerId}:${targetTierKey}:${now.toISOString().slice(0, 13)}`,
        metadata: { previousTier: prevTierKey, currentTier: targetTierKey },
      });
    }
  }

  return {
    previousTier: prevTierKey,
    currentTier: targetTierKey,
    changed,
    upgraded,
    downgraded,
    qualifyingPointsInWindow,
    qualifyingSpendInWindow,
    tierConfig: targetTierConfig,
    nextTier,
  };
}

export function calculateEligibleOrderPoints(
  order: any,
  loyaltyConfig: IPlatformLoyaltyConfig,
  tierConfig?: IPlatformLoyaltyTierConfig | null
): number {
  if (!loyaltyConfig.enabled) return 0;

  const orderSubtotalMinusDiscount = Math.max(
    0,
    Number(order?.subtotal || 0) - Number(order?.discount || 0)
  );
  const rawEligibleAmount = loyaltyConfig.includeTaxAndDelivery
    ? Math.max(0, Number(order?.totalAmount || 0))
    : Math.min(Math.max(0, Number(order?.totalAmount || 0)), orderSubtotalMinusDiscount);

  if (rawEligibleAmount < loyaltyConfig.minOrderAmountForPoints) {
    return 0;
  }

  const multiplier = Math.max(1, Number(tierConfig?.bonusEarnMultiplier || 1));
  const rawPoints =
    (rawEligibleAmount / Math.max(1, loyaltyConfig.amountStep)) *
    loyaltyConfig.pointsPerAmount *
    multiplier;

  let points =
    loyaltyConfig.roundingMode === 'ceil'
      ? Math.ceil(rawPoints - 1e-9)
      : loyaltyConfig.roundingMode === 'round'
        ? Math.round(rawPoints)
        : Math.floor(rawPoints + 1e-9);

  if (
    loyaltyConfig.maxPointsPerOrder !== null &&
    typeof loyaltyConfig.maxPointsPerOrder === 'number'
  ) {
    points = Math.min(points, loyaltyConfig.maxPointsPerOrder);
  }
  return Math.max(0, points);
}

export async function processOrderLoyaltyPointsOnQualifyingOrder(params: {
  order: any;
  actorId?: string;
  actorRole?: string;
}): Promise<{ awardedPoints: number; alreadyProcessed: boolean }> {
  const { order } = params;
  if (!order) return { awardedPoints: 0, alreadyProcessed: false };

  const orderStatus = String(order.orderStatus || '');
  const paymentStatus = String(order.paymentStatus || '');
  if (
    orderStatus === 'Cancelled' ||
    orderStatus === 'Rejected' ||
    paymentStatus !== 'paid'
  ) {
    return { awardedPoints: 0, alreadyProcessed: false };
  }

  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  if (!loyaltyConfig.enabled) {
    return { awardedPoints: 0, alreadyProcessed: false };
  }

  if (!loyaltyConfig.qualifyingOrderStatuses.includes(orderStatus)) {
    return { awardedPoints: 0, alreadyProcessed: false };
  }

  const customerId = String(order.customer || '');
  const custUser: any = await User.findById(customerId).select('_id role').lean();
  if (!custUser || custUser.role !== 'customer') {
    return { awardedPoints: 0, alreadyProcessed: false };
  }

  const account = await ensureCustomerLoyaltyAccount(customerId);
  const tierConfig =
    loyaltyConfig.tiers.find((t) => t.key === account.currentTier) || loyaltyConfig.tiers[0];
  const pts = calculateEligibleOrderPoints(order, loyaltyConfig, tierConfig);
  if (pts <= 0) {
    return { awardedPoints: 0, alreadyProcessed: false };
  }

  const expiresAt =
    loyaltyConfig.pointsExpiryDays !== null && loyaltyConfig.pointsExpiryDays > 0
      ? new Date(Date.now() + loyaltyConfig.pointsExpiryDays * 86400000)
      : null;

  const eligibleAmount = Math.max(
    0,
    Number(order.subtotal || 0) - Number(order.discount || 0)
  );

  const creditRes = await applyAtomicLoyaltyCredit({
    customerId,
    points: pts,
    type: 'earn_order',
    source: 'order',
    reason: `Earned ${pts} loyalty point(s) on completed paid Order #${order.orderNumber}`,
    idempotencyKey: `earn_order:${String(order._id)}`,
    orderId: String(order._id),
    orderNumber: String(order.orderNumber || ''),
    qualifyingSpendIncrement: eligibleAmount,
    expiresAt,
    actorId: params.actorId || 'system',
    actorRole: params.actorRole || 'system',
    metadata: {
      eligibleAmount,
      tierAtEarning: account.currentTier,
      tierMultiplier: tierConfig.bonusEarnMultiplier,
      pointsPerAmount: loyaltyConfig.pointsPerAmount,
      amountStep: loyaltyConfig.amountStep,
    },
  });

  if (!creditRes.credited) {
    return { awardedPoints: 0, alreadyProcessed: true };
  }

  await Order.updateOne(
    { _id: order._id },
    {
      $set: {
        loyaltyPointsAwarded: pts,
        loyaltyTransactionId: String(creditRes.transaction._id),
      },
    }
  );

  await evaluateAndSyncCustomerTier(customerId, `Earned points from Order #${order.orderNumber}`);

  if (inAppNotificationsEnabled) {
    await createSafeOrderNotification({
      userId: customerId,
      recipientRole: 'customer',
      title: `+${pts} Loyalty Points Earned!`,
      message: `You earned ${pts} loyalty point(s) from Order #${order.orderNumber}. Available balance: ${creditRes.account.availablePoints} pts.`,
      type: 'loyalty',
      eventType: 'loyalty_points_earned',
      orderId: String(order._id),
      eventKey: `loyalty_earn:${String(order._id)}`,
      metadata: {
        pointsEarned: pts,
        orderNumber: order.orderNumber,
        availablePoints: creditRes.account.availablePoints,
      },
    });
  }

  return { awardedPoints: pts, alreadyProcessed: false };
}

export async function reverseOrderLoyaltyPointsOnRefundOrCancel(params: {
  order: any;
  trigger: 'cancelled' | 'partial_refund' | 'full_refund';
  refundAmount?: number;
  trancheKey: string;
  actorId?: string;
  actorRole?: string;
  reason?: string;
}): Promise<{ reversedPoints: number; shortfallPoints: number }> {
  const { order } = params;
  if (!order) return { reversedPoints: 0, shortfallPoints: 0 };

  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  if (!loyaltyConfig.reversePointsOnRefundOrCancel) {
    return { reversedPoints: 0, shortfallPoints: 0 };
  }

  const earnedTx: any = await LoyaltyTransaction.findOne({
    orderId: String(order._id),
    type: 'earn_order',
  }).lean();
  if (!earnedTx || Number(earnedTx.pointsDelta || 0) <= 0) {
    return { reversedPoints: 0, shortfallPoints: 0 };
  }

  const earnedTotal = Number(earnedTx.pointsDelta || 0);
  const prevReversals = await LoyaltyTransaction.aggregate([
    {
      $match: {
        orderId: String(order._id),
        type: { $in: ['reverse_refund', 'reverse_cancel'] },
      },
    },
    { $group: { _id: null, requestedSum: { $sum: { $ifNull: ['$metadata.requestedDebitPoints', { $abs: '$pointsDelta' }] } } } },
  ]);
  const alreadyProcessedReversal = Number(prevReversals[0]?.requestedSum || 0);
  const remainingReversible = Math.max(0, earnedTotal - alreadyProcessedReversal);
  if (remainingReversible <= 0) {
    return { reversedPoints: 0, shortfallPoints: 0 };
  }

  let requestedDebit = remainingReversible;
  if (params.trigger === 'partial_refund' && typeof params.refundAmount === 'number') {
    const orderTotal = Math.max(1, Number(order.totalAmount || 0));
    const ratio = Math.min(1, Math.max(0, params.refundAmount / orderTotal));
    requestedDebit = Math.min(remainingReversible, Math.floor(earnedTotal * ratio));
  }
  if (requestedDebit <= 0) {
    return { reversedPoints: 0, shortfallPoints: 0 };
  }

  const txType = params.trigger === 'cancelled' ? 'reverse_cancel' : 'reverse_refund';
  const eligibleAmount = Math.max(
    0,
    Number(order.subtotal || 0) - Number(order.discount || 0)
  );
  const spendDec =
    params.trigger === 'partial_refund' && typeof params.refundAmount === 'number'
      ? Math.round(
          eligibleAmount * Math.min(1, Math.max(0, params.refundAmount / Math.max(1, Number(order.totalAmount || 1))))
        )
      : eligibleAmount;

  const clawback = await applyControlledLoyaltyClawback({
    customerId: String(order.customer),
    requestedDebitPoints: requestedDebit,
    type: txType,
    source: 'order',
    reason:
      params.reason ||
      `Loyalty points adjusted (${params.trigger.replace('_', ' ')}) for Order #${order.orderNumber}`,
    idempotencyKey: `reverse_order:${String(order._id)}:${params.trancheKey}`,
    orderId: String(order._id),
    orderNumber: String(order.orderNumber || ''),
    qualifyingSpendDecrement: spendDec,
    shortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
    actorId: params.actorId || 'system',
    actorRole: params.actorRole || 'system',
    metadata: { trigger: params.trigger, earnedTotal },
  });

  if (clawback.duplicate || clawback.debitedPoints <= 0) {
    return { reversedPoints: 0, shortfallPoints: clawback.shortfallPoints };
  }

  await Order.updateOne(
    { _id: order._id },
    { $inc: { loyaltyPointsReversed: clawback.debitedPoints } }
  );

  await evaluateAndSyncCustomerTier(
    String(order.customer),
    `Tier check after ${params.trigger.replace('_', ' ')} on Order #${order.orderNumber}`
  );

  if (inAppNotificationsEnabled) {
    await createSafeOrderNotification({
      userId: String(order.customer),
      recipientRole: 'customer',
      title: `Loyalty Points Adjusted (-${clawback.debitedPoints} pts)`,
      message: `${clawback.debitedPoints} loyalty point(s) earned from Order #${order.orderNumber} were reversed following order ${params.trigger.replace('_', ' ')}.`,
      type: 'loyalty',
      eventType: 'loyalty_points_reversed',
      orderId: String(order._id),
      eventKey: `loyalty_rev:${String(order._id)}:${params.trancheKey}`,
      metadata: {
        reversedPoints: clawback.debitedPoints,
        shortfallPoints: clawback.shortfallPoints,
        orderNumber: order.orderNumber,
      },
    });
  }

  return {
    reversedPoints: clawback.debitedPoints,
    shortfallPoints: clawback.shortfallPoints,
  };
}

export async function listLoyaltyRewardsForCustomer(customerId?: string | null) {
  await ensureDefaultRewardsCatalogSeeded();
  const { loyaltyConfig } = await getEffectiveLoyaltyAndReferralSettings();
  const now = new Date();
  const rewards = await LoyaltyReward.find({ isActive: true })
    .sort({ pointsRequired: 1, createdAt: 1 })
    .lean();

  let customerTier: LoyaltyTierKeySetting = 'bronze';
  const countMap = new Map<string, number>();
  if (customerId) {
    const [acc, counts] = await Promise.all([
      LoyaltyAccount.findOne({ customer: customerId }).select('currentTier').lean(),
      LoyaltyRedemption.aggregate([
        { $match: { customer: customerId, rewardId: { $ne: null }, status: { $ne: 'revoked' } } },
        { $group: { _id: '$rewardId', cnt: { $sum: 1 } } },
      ]),
    ]);
    if (acc && (acc as any).currentTier) {
      customerTier = (acc as any).currentTier;
    }
    for (const c of counts) {
      countMap.set(String(c._id), Number(c.cnt || 0));
    }
  }

  const custRank = LOYALTY_TIER_ORDER.indexOf(customerTier);
  return rewards.map((r: any) => {
    const usedByCustomer = countMap.get(String(r._id)) || 0;
    const reqRank = LOYALTY_TIER_ORDER.indexOf((r.minTierRequired || 'bronze') as LoyaltyTierKeySetting);
    const tierEligible = custRank >= reqRank;
    const customerLimitReached =
      typeof r.maxRedemptionsPerCustomer === 'number' &&
      r.maxRedemptionsPerCustomer > 0 &&
      usedByCustomer >= r.maxRedemptionsPerCustomer;
    const globalExhausted =
      typeof r.totalQuota === 'number' && r.totalQuota > 0 && r.redeemedCount >= r.totalQuota;

    return {
      ...r,
      usedByCustomer,
      tierEligible,
      customerLimitReached,
      globalExhausted,
      canRedeemNow:
        loyaltyConfig.enabled &&
        r.isActive &&
        tierEligible &&
        !customerLimitReached &&
        !globalExhausted &&
        now >= new Date(0),
    };
  });
}

async function createPersonalVoucherOfferForRedemption(params: {
  customerId: string;
  title: string;
  discountType: 'fixed' | 'percentage';
  discountValue: number;
  minimumOrder: number;
  maximumDiscount?: number | null;
  validityDays: number;
}) {
  const couponCode = await generateUniqueCouponCode({
    prefix: 'LYL',
    ownershipType: 'platform',
  });
  const now = new Date();
  const expiresAt = new Date(now.getTime() + Math.max(1, params.validityDays) * 86400000);

  const offer = await Offer.create({
    ownershipType: 'platform',
    business: null,
    campaign: null,
    restrictedToCustomerId: params.customerId,
    title: params.title,
    description: 'Loyalty reward voucher redeemed using LocalHub loyalty points.',
    discountType: params.discountType,
    discountValue: params.discountValue,
    scope: 'platform_wide',
    couponCode,
    startDate: now.toISOString(),
    endDate: expiresAt.toISOString(),
    minimumOrder: Math.max(0, params.minimumOrder || 0),
    maximumDiscount:
      params.discountType === 'percentage' && params.maximumDiscount
        ? params.maximumDiscount
        : null,
    usageLimit: 1,
    perCustomerLimit: 1,
    restoreOnCancel: true,
    restoreOnFullRefund: true,
    isActive: true,
    createdBy: params.customerId,
    createdByRole: 'customer',
  });

  return { offer, couponCode, expiresAt };
}

export async function redeemCatalogReward(params: {
  customerId: string;
  rewardId: string;
}): Promise<{ redemption: any; transaction: any; availablePoints: number; couponCode: string }> {
  enforceLoyaltyRateLimit(`redeem:${params.customerId}`, 15, 60_000);
  await ensureDefaultRewardsCatalogSeeded();
  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  if (!loyaltyConfig.enabled) {
    throw new LoyaltyError(400, 'Loyalty program is currently paused by the administrator.', 'LOYALTY_DISABLED');
  }

  await syncCustomerPointsExpiryAndNotifications(params.customerId);
  const account = await ensureCustomerLoyaltyAccount(params.customerId);
  const reward: any = await LoyaltyReward.findById(String(params.rewardId)).lean();
  if (!reward || !reward.isActive) {
    throw new LoyaltyError(404, 'Selected reward is unavailable or inactive.', 'REWARD_NOT_FOUND');
  }

  const custRank = LOYALTY_TIER_ORDER.indexOf((account.currentTier || 'bronze') as LoyaltyTierKeySetting);
  const reqRank = LOYALTY_TIER_ORDER.indexOf((reward.minTierRequired || 'bronze') as LoyaltyTierKeySetting);
  if (custRank < reqRank) {
    throw new LoyaltyError(
      403,
      `This reward requires ${String(reward.minTierRequired).toUpperCase()} tier or higher.`,
      'TIER_REQUIREMENT_NOT_MET'
    );
  }

  const pointsRequired = Math.max(1, Math.floor(Number(reward.pointsRequired)));

  // Check global quota atomically if configured
  if (typeof reward.totalQuota === 'number' && reward.totalQuota > 0) {
    const quotaInc = await LoyaltyReward.findOneAndUpdate(
      { _id: reward._id, isActive: true, redeemedCount: { $lt: reward.totalQuota } },
      { $inc: { redeemedCount: 1 } },
      { returnDocument: 'after' }
    );
    if (!quotaInc) {
      throw new LoyaltyError(400, 'This reward has reached its total redemption quota.', 'REWARD_QUOTA_EXHAUSTED');
    }
  } else {
    await LoyaltyReward.updateOne({ _id: reward._id }, { $inc: { redeemedCount: 1 } });
  }

  let debitedBalance = false;
  let updatedAccount: any = null;
  let createdOfferId: string | null = null;
  let nextSlotIndex: number | null = null;

  try {
    // Determine slot index if maxRedemptionsPerCustomer is enforced
    if (typeof reward.maxRedemptionsPerCustomer === 'number' && reward.maxRedemptionsPerCustomer > 0) {
      const priorRedemptions = await LoyaltyRedemption.find({
        customer: params.customerId,
        rewardId: String(reward._id),
        status: { $ne: 'revoked' },
      })
        .select('slotIndex')
        .lean();

      const usedSlots = new Set(priorRedemptions.map((r: any) => Number(r.slotIndex || 0)).filter((n) => n >= 1));
      for (let s = 1; s <= reward.maxRedemptionsPerCustomer; s++) {
        if (!usedSlots.has(s)) {
          nextSlotIndex = s;
          break;
        }
      }
      if (!nextSlotIndex) {
        throw new LoyaltyError(
          400,
          `You have already claimed the maximum (${reward.maxRedemptionsPerCustomer}) allowed redemption(s) for this reward.`,
          'REWARD_ALREADY_REDEEMED'
        );
      }
    }

    // Atomically deduct balance strictly when availablePoints >= pointsRequired
    updatedAccount = await LoyaltyAccount.findOneAndUpdate(
      { _id: account._id, availablePoints: { $gte: pointsRequired } },
      {
        $inc: {
          availablePoints: -pointsRequired,
          lifetimePointsRedeemed: pointsRequired,
        },
      },
      { returnDocument: 'after' }
    );
    if (!updatedAccount) {
      throw new LoyaltyError(
        400,
        `Insufficient loyalty points. You need ${pointsRequired} pts (Available: ${Math.max(0, Number(account.availablePoints || 0))} pts).`,
        'INSUFFICIENT_POINTS'
      );
    }
    debitedBalance = true;

    const { offer, couponCode, expiresAt } = await createPersonalVoucherOfferForRedemption({
      customerId: params.customerId,
      title: reward.title,
      discountType: reward.discountType === 'percentage' ? 'percentage' : 'fixed',
      discountValue: Number(reward.rewardValue),
      minimumOrder: Number(reward.minimumOrder || 0),
      maximumDiscount: reward.maximumDiscount ?? null,
      validityDays: Number(reward.validityDays || loyaltyConfig.rewardValidityDays || 30),
    });
    createdOfferId = String(offer._id);

    const redemptionId = new mongoose.Types.ObjectId().toString();
    const tx = await LoyaltyTransaction.create({
      customer: params.customerId,
      type: 'redeem_reward',
      pointsDelta: -pointsRequired,
      remainingPoints: 0,
      balanceAfter: updatedAccount.availablePoints,
      status: 'completed',
      source: 'redemption',
      rewardId: String(reward._id),
      redemptionId,
      couponCode,
      reason: `Redeemed "${reward.title}" for coupon ${couponCode}`,
      actorId: params.customerId,
      actorRole: 'customer',
      idempotencyKey: `redeem:${redemptionId}`,
      metadata: {
        rewardType: reward.rewardType,
        rewardValue: reward.rewardValue,
        discountType: reward.discountType,
        offerId: createdOfferId,
      },
    });

    const redemption = await LoyaltyRedemption.create({
      _id: redemptionId,
      customer: params.customerId,
      rewardId: String(reward._id),
      rewardTitle: reward.title,
      rewardType: reward.rewardType,
      pointsSpent: pointsRequired,
      rewardValue: Number(reward.rewardValue),
      discountType: reward.discountType === 'percentage' ? 'percentage' : 'fixed',
      minimumOrder: Number(reward.minimumOrder || 0),
      maximumDiscount: reward.maximumDiscount ?? null,
      couponCode,
      offerId: createdOfferId,
      slotIndex: nextSlotIndex,
      status: 'active',
      expiresAt,
      transactionId: String(tx._id),
    });

    await consumePointsFifoFromCredits(params.customerId, pointsRequired);

    await createSafeAuditLog({
      actor: params.customerId,
      actorRole: 'customer',
      action: 'loyalty.reward_redeemed',
      targetType: 'loyalty_reward',
      targetId: String(reward._id),
      details: {
        redemptionId,
        pointsSpent: pointsRequired,
        couponCode,
        offerId: createdOfferId,
      },
    });

    if (inAppNotificationsEnabled) {
      await createSafeOrderNotification({
        userId: params.customerId,
        recipientRole: 'customer',
        title: `Reward Redeemed: ${couponCode}`,
        message: `You redeemed ${pointsRequired} pts for "${reward.title}". Apply code ${couponCode} at checkout before ${expiresAt.toLocaleDateString()}.`,
        type: 'loyalty',
        eventType: 'loyalty_reward_redeemed',
        eventKey: `loyalty_redeem:${redemptionId}`,
        metadata: { couponCode, pointsSpent: pointsRequired, offerId: createdOfferId },
      });
    }

    return {
      redemption,
      transaction: tx,
      availablePoints: updatedAccount.availablePoints,
      couponCode,
    };
  } catch (err: any) {
    // Clean compensating rollback if slot conflict / persistence error happened after decrement
    await LoyaltyReward.updateOne({ _id: reward._id, redeemedCount: { $gt: 0 } }, { $inc: { redeemedCount: -1 } }).catch(() => {});
    if (debitedBalance) {
      await LoyaltyAccount.updateOne(
        { _id: account._id },
        {
          $inc: {
            availablePoints: pointsRequired,
            lifetimePointsRedeemed: -pointsRequired,
          },
        }
      ).catch(() => {});
    }
    if (createdOfferId) {
      await Offer.deleteOne({ _id: createdOfferId }).catch(() => {});
    }
    if (err?.code === 11000) {
      throw new LoyaltyError(
        400,
        'This reward has already been redeemed up to its allowed limit.',
        'REWARD_ALREADY_REDEEMED'
      );
    }
    throw err;
  }
}

export async function convertPointsToCheckoutVoucher(params: {
  customerId: string;
  pointsToRedeem: unknown;
}): Promise<{ redemption: any; transaction: any; availablePoints: number; couponCode: string }> {
  enforceLoyaltyRateLimit(`redeem:${params.customerId}`, 15, 60_000);
  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  if (!loyaltyConfig.enabled) {
    throw new LoyaltyError(400, 'Loyalty program is currently paused by the administrator.', 'LOYALTY_DISABLED');
  }

  const pts = Number(params.pointsToRedeem);
  if (!Number.isInteger(pts) || pts < loyaltyConfig.minRedemptionPoints) {
    throw new LoyaltyError(
      400,
      `You must redeem at least ${loyaltyConfig.minRedemptionPoints} loyalty point(s).`,
      'MIN_REDEMPTION_NOT_MET'
    );
  }
  if (pts > loyaltyConfig.maxRedemptionPointsPerReward) {
    throw new LoyaltyError(
      400,
      `Maximum ${loyaltyConfig.maxRedemptionPointsPerReward} point(s) allowed per conversion.`,
      'MAX_REDEMPTION_EXCEEDED'
    );
  }

  await syncCustomerPointsExpiryAndNotifications(params.customerId);
  const account = await ensureCustomerLoyaltyAccount(params.customerId);

  const discountValue = Number((pts * loyaltyConfig.pointsToInrRate).toFixed(2));
  if (!Number.isFinite(discountValue) || discountValue < 1) {
    throw new LoyaltyError(400, 'Converted discount value must be at least ₹1.', 'INVALID_CONVERSION');
  }

  const updatedAccount = await LoyaltyAccount.findOneAndUpdate(
    { _id: account._id, availablePoints: { $gte: pts } },
    {
      $inc: {
        availablePoints: -pts,
        lifetimePointsRedeemed: pts,
      },
    },
    { returnDocument: 'after' }
  );
  if (!updatedAccount) {
    throw new LoyaltyError(
      400,
      `Insufficient loyalty points. You requested ${pts} pts (Available: ${Math.max(0, Number(account.availablePoints || 0))} pts).`,
      'INSUFFICIENT_POINTS'
    );
  }

  let createdOfferId: string | null = null;
  try {
    const title = `₹${discountValue} Loyalty Points Checkout Discount`;
    const { offer, couponCode, expiresAt } = await createPersonalVoucherOfferForRedemption({
      customerId: params.customerId,
      title,
      discountType: 'fixed',
      discountValue,
      minimumOrder: discountValue,
      validityDays: loyaltyConfig.rewardValidityDays || 30,
    });
    createdOfferId = String(offer._id);

    const redemptionId = new mongoose.Types.ObjectId().toString();
    const tx = await LoyaltyTransaction.create({
      customer: params.customerId,
      type: 'redeem_reward',
      pointsDelta: -pts,
      remainingPoints: 0,
      balanceAfter: updatedAccount.availablePoints,
      status: 'completed',
      source: 'redemption',
      redemptionId,
      couponCode,
      reason: `Converted ${pts} pts into ₹${discountValue} voucher (${couponCode})`,
      actorId: params.customerId,
      actorRole: 'customer',
      idempotencyKey: `redeem:${redemptionId}`,
      metadata: {
        conversionRate: loyaltyConfig.pointsToInrRate,
        discountValue,
        offerId: createdOfferId,
      },
    });

    const redemption = await LoyaltyRedemption.create({
      _id: redemptionId,
      customer: params.customerId,
      rewardId: null,
      rewardTitle: title,
      rewardType: 'points_conversion',
      pointsSpent: pts,
      rewardValue: discountValue,
      discountType: 'fixed',
      minimumOrder: discountValue,
      couponCode,
      offerId: createdOfferId,
      status: 'active',
      expiresAt,
      transactionId: String(tx._id),
    });

    await consumePointsFifoFromCredits(params.customerId, pts);

    if (inAppNotificationsEnabled) {
      await createSafeOrderNotification({
        userId: params.customerId,
        recipientRole: 'customer',
        title: `Voucher Created: ₹${discountValue} Off (${couponCode})`,
        message: `You converted ${pts} loyalty point(s) into a ₹${discountValue} checkout voucher (${couponCode}).`,
        type: 'loyalty',
        eventType: 'loyalty_reward_redeemed',
        eventKey: `loyalty_convert:${redemptionId}`,
        metadata: { couponCode, discountValue, pointsSpent: pts },
      });
    }

    return {
      redemption,
      transaction: tx,
      availablePoints: updatedAccount.availablePoints,
      couponCode,
    };
  } catch (err) {
    await LoyaltyAccount.updateOne(
      { _id: account._id },
      { $inc: { availablePoints: pts, lifetimePointsRedeemed: -pts } }
    ).catch(() => {});
    if (createdOfferId) {
      await Offer.deleteOne({ _id: createdOfferId }).catch(() => {});
    }
    throw err;
  }
}

export async function markLoyaltyVoucherUsedOrRestored(params: {
  offerId: string;
  orderId: string;
  used: boolean;
}) {
  if (!params.offerId) return;
  if (params.used) {
    await LoyaltyRedemption.updateOne(
      { offerId: String(params.offerId), status: 'active' },
      { $set: { status: 'used', usedOnOrderId: String(params.orderId), usedAt: new Date() } }
    ).catch(() => {});
  } else {
    await LoyaltyRedemption.updateOne(
      { offerId: String(params.offerId), usedOnOrderId: String(params.orderId) },
      { $set: { status: 'active', usedOnOrderId: null, usedAt: null } }
    ).catch(() => {});
  }
}

export async function getCustomerLoyaltySummary(customerId: string) {
  const expiryStats = await syncCustomerPointsExpiryAndNotifications(customerId);
  const tierInfo = await evaluateAndSyncCustomerTier(customerId, 'Profile summary sync');
  const { loyaltyConfig, referralConfig } = await getEffectiveLoyaltyAndReferralSettings();
  const account = await ensureCustomerLoyaltyAccount(customerId);

  // Also sync any expired redemptions in view
  const now = new Date();
  await LoyaltyRedemption.updateMany(
    { customer: customerId, status: 'active', expiresAt: { $lte: now } },
    { $set: { status: 'expired' } }
  );

  const activeVouchers = await LoyaltyRedemption.find({
    customer: customerId,
    status: 'active',
    expiresAt: { $gt: now },
  })
    .sort({ expiresAt: 1 })
    .lean();

  const pointsNeededForNextTier = tierInfo.nextTier
    ? Math.max(0, tierInfo.nextTier.minQualifyingPoints - tierInfo.qualifyingPointsInWindow)
    : 0;
  const spendNeededForNextTier =
    tierInfo.nextTier && tierInfo.nextTier.minQualifyingSpend > 0
      ? Math.max(0, tierInfo.nextTier.minQualifyingSpend - tierInfo.qualifyingSpendInWindow)
      : 0;

  return {
    account: {
      _id: String(account._id),
      customer: String(account.customer),
      referralCode: account.referralCode,
      availablePoints: Number(account.availablePoints || 0),
      lifetimePointsEarned: Number(account.lifetimePointsEarned || 0),
      lifetimePointsRedeemed: Number(account.lifetimePointsRedeemed || 0),
      lifetimePointsExpired: Number(account.lifetimePointsExpired || 0),
      lifetimePointsReversed: Number(account.lifetimePointsReversed || 0),
      qualifyingSpendTotal: Number(account.qualifyingSpendTotal || 0),
      currentTier: tierInfo.currentTier,
      highestTierReached: account.highestTierReached,
      tierUpdatedAt: account.tierUpdatedAt,
    },
    expiry: {
      pointsExpiryDays: loyaltyConfig.pointsExpiryDays,
      pointsExpiringSoon: expiryStats.pointsExpiringSoon,
      nextExpiryDate: expiryStats.nextExpiryDate,
    },
    tier: {
      current: tierInfo.tierConfig,
      next: tierInfo.nextTier,
      allTiers: loyaltyConfig.tiers,
      qualifyingPointsInWindow: tierInfo.qualifyingPointsInWindow,
      qualifyingSpendInWindow: tierInfo.qualifyingSpendInWindow,
      pointsNeededForNextTier,
      spendNeededForNextTier,
      evaluationWindowDays: loyaltyConfig.tierEvaluationWindowDays,
      downgradePolicy: loyaltyConfig.tierDowngradePolicy,
    },
    programConfig: {
      loyaltyEnabled: loyaltyConfig.enabled,
      referralEnabled: referralConfig.enabled,
      pointsPerAmount: loyaltyConfig.pointsPerAmount,
      amountStep: loyaltyConfig.amountStep,
      minOrderAmountForPoints: loyaltyConfig.minOrderAmountForPoints,
      pointsToInrRate: loyaltyConfig.pointsToInrRate,
      minRedemptionPoints: loyaltyConfig.minRedemptionPoints,
      maxRedemptionPointsPerReward: loyaltyConfig.maxRedemptionPointsPerReward,
      rewardValidityDays: loyaltyConfig.rewardValidityDays,
      reversePointsOnRefundOrCancel: loyaltyConfig.reversePointsOnRefundOrCancel,
      clawbackShortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
      qualifyingOrderStatuses: loyaltyConfig.qualifyingOrderStatuses,
    },
    activeVouchers,
  };
}

export async function getCustomerLoyaltyTransactions(params: {
  customerId: string;
  page?: unknown;
  limit?: unknown;
  type?: unknown;
}) {
  const page = Math.max(1, Math.floor(Number(params.page || 1)) || 1);
  const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit || 20)) || 20));
  const query: Record<string, any> = { customer: params.customerId };
  if (typeof params.type === 'string' && params.type.trim() && params.type !== 'all') {
    query.type = params.type.trim();
  }

  const [transactions, total] = await Promise.all([
    LoyaltyTransaction.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    LoyaltyTransaction.countDocuments(query),
  ]);

  return {
    transactions,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getCustomerLoyaltyRedemptions(params: {
  customerId: string;
  page?: unknown;
  limit?: unknown;
}) {
  const page = Math.max(1, Math.floor(Number(params.page || 1)) || 1);
  const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit || 20)) || 20));
  const query = { customer: params.customerId };

  const [redemptions, total] = await Promise.all([
    LoyaltyRedemption.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    LoyaltyRedemption.countDocuments(query),
  ]);

  return {
    redemptions,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

// =========================================================================
// SuperAdmin Loyalty Settings, Rewards Catalog & Customer Adjustments
// =========================================================================

export async function updateSuperAdminLoyaltyConfig(params: {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  payload: Record<string, any>;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const { loyaltyConfig: current } = await getEffectiveLoyaltyAndReferralSettings();
  const body = params.payload || {};

  const next: IPlatformLoyaltyConfig = {
    enabled: body.enabled !== undefined ? Boolean(body.enabled) : current.enabled,
    pointsPerAmount:
      body.pointsPerAmount !== undefined
        ? Number(body.pointsPerAmount)
        : current.pointsPerAmount,
    amountStep:
      body.amountStep !== undefined ? Number(body.amountStep) : current.amountStep,
    roundingMode:
      body.roundingMode !== undefined && ['floor', 'round', 'ceil'].includes(body.roundingMode)
        ? body.roundingMode
        : current.roundingMode,
    qualifyingOrderStatuses: Array.isArray(body.qualifyingOrderStatuses)
      ? Array.from(new Set(body.qualifyingOrderStatuses.map((s: any) => String(s).trim()).filter(Boolean)))
      : current.qualifyingOrderStatuses,
    minOrderAmountForPoints:
      body.minOrderAmountForPoints !== undefined
        ? Number(body.minOrderAmountForPoints)
        : current.minOrderAmountForPoints,
    maxPointsPerOrder:
      body.maxPointsPerOrder === null || body.maxPointsPerOrder === ''
        ? null
        : body.maxPointsPerOrder !== undefined
          ? Number(body.maxPointsPerOrder)
          : current.maxPointsPerOrder,
    includeTaxAndDelivery:
      body.includeTaxAndDelivery !== undefined
        ? Boolean(body.includeTaxAndDelivery)
        : current.includeTaxAndDelivery,
    pointsToInrRate:
      body.pointsToInrRate !== undefined
        ? Number(body.pointsToInrRate)
        : current.pointsToInrRate,
    minRedemptionPoints:
      body.minRedemptionPoints !== undefined
        ? Number(body.minRedemptionPoints)
        : current.minRedemptionPoints,
    maxRedemptionPointsPerReward:
      body.maxRedemptionPointsPerReward !== undefined
        ? Number(body.maxRedemptionPointsPerReward)
        : current.maxRedemptionPointsPerReward,
    rewardValidityDays:
      body.rewardValidityDays !== undefined
        ? Number(body.rewardValidityDays)
        : current.rewardValidityDays,
    pointsExpiryDays:
      body.pointsExpiryDays === null || body.pointsExpiryDays === ''
        ? null
        : body.pointsExpiryDays !== undefined
          ? Number(body.pointsExpiryDays)
          : current.pointsExpiryDays,
    expiryReminderDays:
      body.expiryReminderDays !== undefined
        ? Number(body.expiryReminderDays)
        : current.expiryReminderDays,
    reversePointsOnRefundOrCancel:
      body.reversePointsOnRefundOrCancel !== undefined
        ? Boolean(body.reversePointsOnRefundOrCancel)
        : current.reversePointsOnRefundOrCancel,
    clawbackShortfallPolicy:
      body.clawbackShortfallPolicy === 'allow_negative' || body.clawbackShortfallPolicy === 'clamp_zero'
        ? body.clawbackShortfallPolicy
        : current.clawbackShortfallPolicy,
    tierEvaluationWindowDays:
      body.tierEvaluationWindowDays === null || body.tierEvaluationWindowDays === ''
        ? null
        : body.tierEvaluationWindowDays !== undefined
          ? Number(body.tierEvaluationWindowDays)
          : current.tierEvaluationWindowDays,
    tierDowngradePolicy:
      body.tierDowngradePolicy === 'never_downgrade' ||
      body.tierDowngradePolicy === 'rolling_window_step_down'
        ? body.tierDowngradePolicy
        : current.tierDowngradePolicy,
    tiers: body.tiers !== undefined ? normalizeTierList(body.tiers) : current.tiers,
    updatedBy: String(params.actorId),
    updatedAt: new Date(),
  };

  if (!Number.isFinite(next.pointsPerAmount) || next.pointsPerAmount <= 0 || next.pointsPerAmount > 1000) {
    throw new LoyaltyError(400, 'pointsPerAmount must be between 0.01 and 1000.', 'INVALID_CONFIG');
  }
  if (!Number.isFinite(next.amountStep) || next.amountStep < 1 || next.amountStep > 100000) {
    throw new LoyaltyError(400, 'amountStep must be between ₹1 and ₹100,000.', 'INVALID_CONFIG');
  }
  if (!Number.isFinite(next.pointsToInrRate) || next.pointsToInrRate <= 0 || next.pointsToInrRate > 100) {
    throw new LoyaltyError(400, 'pointsToInrRate must be between 0.01 and 100 INR.', 'INVALID_CONFIG');
  }
  if (
    !Number.isInteger(next.minRedemptionPoints) ||
    next.minRedemptionPoints < 1 ||
    next.minRedemptionPoints > next.maxRedemptionPointsPerReward
  ) {
    throw new LoyaltyError(
      400,
      'minRedemptionPoints must be a positive integer <= maxRedemptionPointsPerReward.',
      'INVALID_CONFIG'
    );
  }
  if (next.qualifyingOrderStatuses.length === 0) {
    throw new LoyaltyError(400, 'At least one qualifying order status is required.', 'INVALID_CONFIG');
  }

  // Ensure monotonic thresholds across Bronze -> Silver -> Gold -> Platinum
  for (let i = 1; i < next.tiers.length; i++) {
    if (next.tiers[i].minQualifyingPoints < next.tiers[i - 1].minQualifyingPoints) {
      throw new LoyaltyError(
        400,
        `${next.tiers[i].name} minimum points must be >= ${next.tiers[i - 1].name} minimum points.`,
        'INVALID_TIER_ORDER'
      );
    }
  }

  await PlatformSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $set: {
        loyaltyConfig: next,
        updatedBy: String(params.actorId),
        updatedByEmail: String(params.actorEmail || ''),
        updatedByRole: String(params.actorRole),
        lastUpdatedAt: new Date(),
      },
      $inc: { settingsVersion: 1 },
    },
    { upsert: true, returnDocument: 'after' }
  );

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: 'loyalty.config_updated',
    targetType: 'loyalty_config',
    targetId: 'global',
    previousValue: current,
    newValue: next,
    reason: typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : 'SuperAdmin loyalty rule update',
  });

  return next;
}

export async function listAdminLoyaltyRewards(actorRole: string) {
  if (!isSuperAdminRole(actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  await ensureDefaultRewardsCatalogSeeded();
  return LoyaltyReward.find().sort({ isActive: -1, pointsRequired: 1 }).lean();
}

export async function createOrUpdateSuperAdminLoyaltyReward(params: {
  rewardId?: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  payload: Record<string, any>;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const b = params.payload || {};
  const title = typeof b.title === 'string' ? b.title.trim().slice(0, 140) : '';
  if (title.length < 3) {
    throw new LoyaltyError(400, 'Reward title must be at least 3 characters.', 'INVALID_REWARD');
  }
  const pointsRequired = Number(b.pointsRequired);
  const rewardValue = Number(b.rewardValue);
  if (!Number.isInteger(pointsRequired) || pointsRequired < 1) {
    throw new LoyaltyError(400, 'pointsRequired must be a positive integer.', 'INVALID_REWARD');
  }
  if (!Number.isFinite(rewardValue) || rewardValue <= 0) {
    throw new LoyaltyError(400, 'rewardValue must be positive.', 'INVALID_REWARD');
  }

  const discountType = b.discountType === 'percentage' ? 'percentage' : 'fixed';
  if (discountType === 'percentage' && rewardValue > 90) {
    throw new LoyaltyError(400, 'Percentage reward value cannot exceed 90%.', 'INVALID_REWARD');
  }

  const docData = {
    title,
    description: typeof b.description === 'string' ? b.description.trim().slice(0, 500) : '',
    rewardType: ['discount_coupon', 'fixed_checkout_discount', 'special_reward'].includes(b.rewardType)
      ? b.rewardType
      : 'discount_coupon',
    pointsRequired,
    rewardValue,
    discountType,
    minimumOrder: Math.max(0, Number(b.minimumOrder || 0)),
    maximumDiscount:
      discountType === 'percentage' &&
      b.maximumDiscount !== undefined &&
      b.maximumDiscount !== null &&
      b.maximumDiscount !== '' &&
      Number.isFinite(Number(b.maximumDiscount))
        ? Math.max(1, Number(b.maximumDiscount))
        : null,
    validityDays: Math.min(
      365,
      Math.max(
        1,
        Math.floor(
          Number.isFinite(Number(b.validityDays)) && Number(b.validityDays) > 0
            ? Number(b.validityDays)
            : 30
        )
      )
    ),
    maxRedemptionsPerCustomer:
      b.maxRedemptionsPerCustomer === undefined ||
      b.maxRedemptionsPerCustomer === null ||
      b.maxRedemptionsPerCustomer === '' ||
      !Number.isFinite(Number(b.maxRedemptionsPerCustomer))
        ? null
        : Math.max(1, Math.floor(Number(b.maxRedemptionsPerCustomer))),
    totalQuota:
      b.totalQuota === undefined ||
      b.totalQuota === null ||
      b.totalQuota === '' ||
      !Number.isFinite(Number(b.totalQuota))
        ? null
        : Math.max(1, Math.floor(Number(b.totalQuota))),
    minTierRequired: LOYALTY_TIER_ORDER.includes(b.minTierRequired) ? b.minTierRequired : 'bronze',
    isActive: b.isActive !== undefined ? Boolean(b.isActive) : true,
    updatedBy: String(params.actorId),
  };

  let reward: any;
  if (params.rewardId) {
    reward = await LoyaltyReward.findByIdAndUpdate(
      String(params.rewardId),
      { $set: docData },
      { returnDocument: 'after' }
    );
    if (!reward) {
      throw new LoyaltyError(404, 'Loyalty reward not found.', 'REWARD_NOT_FOUND');
    }
  } else {
    reward = await LoyaltyReward.create({
      ...docData,
      createdBy: String(params.actorId),
      isDefaultSeeded: false,
    });
  }

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: params.rewardId ? 'loyalty.reward_updated' : 'loyalty.reward_created',
    targetType: 'loyalty_reward',
    targetId: String(reward._id),
    newValue: docData,
  });

  return reward;
}

export async function searchAdminLoyaltyCustomers(params: {
  actorRole: string;
  q?: unknown;
  tier?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const page = Math.max(1, Math.floor(Number(params.page || 1)) || 1);
  const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit || 20)) || 20));
  const qStr = typeof params.q === 'string' ? params.q.trim() : '';

  const userFilter: Record<string, any> = { role: 'customer' };
  if (qStr) {
    const rx = new RegExp(qStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    userFilter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
  }

  const matchedUsers = qStr
    ? await User.find(userFilter).select('_id name email status').limit(200).lean()
    : [];
  const accountQuery: Record<string, any> = {};
  if (typeof params.tier === 'string' && LOYALTY_TIER_ORDER.includes(params.tier as LoyaltyTierKeySetting)) {
    accountQuery.currentTier = params.tier;
  }
  if (qStr) {
    const matchedIds = matchedUsers.map((u: any) => String(u._id));
    accountQuery.$or = [
      { customer: { $in: matchedIds } },
      { referralCode: new RegExp(qStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
    ];
  }

  const [accounts, total] = await Promise.all([
    LoyaltyAccount.find(accountQuery)
      .sort({ availablePoints: -1, lifetimePointsEarned: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    LoyaltyAccount.countDocuments(accountQuery),
  ]);

  const userIds = accounts.map((a: any) => String(a.customer));
  const users = await User.find({ _id: { $in: userIds } })
    .select('_id name email status createdAt')
    .lean();
  const userMap = new Map(users.map((u: any) => [String(u._id), u]));

  return {
    customers: accounts.map((a: any) => {
      const u: any = userMap.get(String(a.customer));
      return {
        ...a,
        customerName: u?.name || 'Customer',
        customerEmail: u?.email || '',
        customerStatus: u?.status || 'active',
      };
    }),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function getAdminCustomerLoyaltyDetail(params: {
  actorRole: string;
  customerId: string;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const [user, account, transactions, redemptions] = await Promise.all([
    User.findById(String(params.customerId)).select('_id name email phone role status createdAt').lean(),
    ensureCustomerLoyaltyAccount(String(params.customerId)),
    LoyaltyTransaction.find({ customer: String(params.customerId) }).sort({ createdAt: -1 }).limit(50).lean(),
    LoyaltyRedemption.find({ customer: String(params.customerId) }).sort({ createdAt: -1 }).limit(30).lean(),
  ]);
  return { user, account, transactions, redemptions };
}

export async function superAdminAdjustCustomerLoyaltyPoints(params: {
  customerId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  action: 'credit' | 'debit';
  points: unknown;
  reason: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }

  const pts = Number(params.points);
  if (!Number.isInteger(pts) || pts < 1 || pts > 100000) {
    throw new LoyaltyError(400, 'Points adjustment must be an integer between 1 and 100,000.', 'INVALID_POINTS');
  }
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';
  if (cleanReason.length < 5) {
    throw new LoyaltyError(400, 'Mandatory adjustment reason (min 5 characters) is required.', 'REASON_REQUIRED');
  }

  const { loyaltyConfig, inAppNotificationsEnabled } = await getEffectiveLoyaltyAndReferralSettings();
  const opKey = `admin_adj:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`;

  let resultAccount: any;
  let actualDelta = 0;

  if (params.action === 'credit') {
    const expiresAt =
      loyaltyConfig.pointsExpiryDays !== null && loyaltyConfig.pointsExpiryDays > 0
        ? new Date(Date.now() + loyaltyConfig.pointsExpiryDays * 86400000)
        : null;
    const res = await applyAtomicLoyaltyCredit({
      customerId: params.customerId,
      points: pts,
      type: 'admin_credit',
      source: 'superadmin',
      reason: cleanReason,
      idempotencyKey: opKey,
      expiresAt,
      actorId: String(params.actorId),
      actorRole: String(params.actorRole),
      metadata: { actorEmail: params.actorEmail || '' },
    });
    resultAccount = res.account;
    actualDelta = pts;
  } else {
    const deb = await applyControlledLoyaltyClawback({
      customerId: params.customerId,
      requestedDebitPoints: pts,
      type: 'admin_debit',
      source: 'superadmin',
      reason: cleanReason,
      idempotencyKey: opKey,
      shortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
      actorId: String(params.actorId),
      actorRole: String(params.actorRole),
      metadata: { actorEmail: params.actorEmail || '' },
    });
    resultAccount = deb.account;
    actualDelta = -deb.debitedPoints;
  }

  const tierInfo = await evaluateAndSyncCustomerTier(
    params.customerId,
    `SuperAdmin adjustment: ${cleanReason}`
  );

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: params.action === 'credit' ? 'loyalty.admin_credit' : 'loyalty.admin_debit',
    targetType: 'loyalty_account',
    targetId: String(resultAccount._id),
    reason: cleanReason,
    newValue: {
      availablePoints: resultAccount.availablePoints,
      pointsDelta: actualDelta,
      tier: tierInfo.currentTier,
    },
  });

  if (inAppNotificationsEnabled && actualDelta !== 0) {
    await createSafeOrderNotification({
      userId: params.customerId,
      recipientRole: 'customer',
      title:
        actualDelta > 0
          ? `+${actualDelta} Loyalty Points Credited`
          : `Loyalty Balance Adjusted (${actualDelta} pts)`,
      message: `Platform support adjusted your loyalty points by ${actualDelta > 0 ? '+' : ''}${actualDelta} pts (${cleanReason}).`,
      type: 'loyalty',
      eventType: actualDelta > 0 ? 'loyalty_points_earned' : 'loyalty_points_reversed',
      eventKey: `loyalty_adj:${opKey}`,
    });
  }

  return {
    account: resultAccount,
    pointsDelta: actualDelta,
    currentTier: tierInfo.currentTier,
  };
}
