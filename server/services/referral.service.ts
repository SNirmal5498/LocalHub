import crypto from 'node:crypto';
import {
  LoyaltyAccount,
  LoyaltyRedemption,
  LoyaltyTransaction,
  Order,
  PlatformSetting,
  ReferralRecord,
  User,
} from '../db/db.js';
import { IPlatformReferralConfig } from '../models/PlatformSetting.js';
import { createSafeAuditLog } from './auditLog.service.js';
import { createSafeOrderNotification } from './orderNotifications.service.js';
import { isSuperAdminRole } from '../middleware/rbac.js';
import {
  applyAtomicLoyaltyCredit,
  applyControlledLoyaltyClawback,
  enforceLoyaltyRateLimit,
  ensureCustomerLoyaltyAccount,
  evaluateAndSyncCustomerTier,
  getEffectiveLoyaltyAndReferralSettings,
  LoyaltyError,
  processOrderLoyaltyPointsOnQualifyingOrder,
  reverseOrderLoyaltyPointsOnRefundOrCancel,
} from './loyalty.service.js';

function normalizeEmailForAliasCheck(email: unknown): string {
  if (typeof email !== 'string') return '';
  const clean = email.trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0) return clean;
  let local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  const plusIdx = local.indexOf('+');
  if (plusIdx > 0) local = local.slice(0, plusIdx);
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

function normalizePhoneDigits(phone: unknown): string {
  if (typeof phone !== 'string') return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export function hashSignupIp(ip: unknown): string {
  if (typeof ip !== 'string' || !ip.trim()) return '';
  return crypto.createHash('sha256').update(ip.trim()).digest('hex').slice(0, 32);
}

function maskCustomerDisplayName(name: unknown): string {
  const clean = typeof name === 'string' ? name.trim() : '';
  if (!clean) return 'Referred Shopper';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) {
    return `${parts[0].slice(0, 2)}${'*'.repeat(Math.max(1, parts[0].length - 2))}`;
  }
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}

export async function validateReferralCodeForSignup(params: {
  code: unknown;
  requesterId?: string | null;
  requesterEmail?: unknown;
  requesterPhone?: unknown;
  ipKey?: string;
}) {
  enforceLoyaltyRateLimit(`ref_val:${params.ipKey || params.requesterId || 'anon'}`, 25, 60_000);
  const { referralConfig } = await getEffectiveLoyaltyAndReferralSettings();
  if (!referralConfig.enabled) {
    throw new LoyaltyError(400, 'Referral program is currently disabled.', 'REFERRALS_DISABLED');
  }
  if (referralConfig.campaignExpiresAt && new Date(referralConfig.campaignExpiresAt) <= new Date()) {
    throw new LoyaltyError(400, 'The referral campaign has ended.', 'REFERRAL_CAMPAIGN_EXPIRED');
  }

  const rawCode = typeof params.code === 'string' ? params.code.trim().toUpperCase() : '';
  if (!rawCode || rawCode.length < 4 || rawCode.length > 32) {
    throw new LoyaltyError(400, 'Please enter a valid referral code.', 'INVALID_REFERRAL_CODE');
  }

  const referrerAcc: any = await LoyaltyAccount.findOne({ referralCode: rawCode }).lean();
  if (!referrerAcc) {
    throw new LoyaltyError(404, 'Referral code not found. Please check and try again.', 'INVALID_REFERRAL_CODE');
  }

  const referrerUser: any = await User.findById(String(referrerAcc.customer))
    .select('_id name email phone role status')
    .lean();
  if (!referrerUser || referrerUser.role !== 'customer' || referrerUser.status !== 'active') {
    throw new LoyaltyError(400, 'This referral code is no longer active.', 'REFERRER_INACTIVE');
  }

  if (params.requesterId && String(params.requesterId) === String(referrerUser._id)) {
    throw new LoyaltyError(400, 'You cannot use your own referral code.', 'SELF_REFERRAL_NOT_ALLOWED');
  }

  const reqAliasEmail = normalizeEmailForAliasCheck(params.requesterEmail);
  if (reqAliasEmail && reqAliasEmail === normalizeEmailForAliasCheck(referrerUser.email)) {
    throw new LoyaltyError(
      400,
      'Self-referral using the same or alias email address is not permitted.',
      'SELF_REFERRAL_NOT_ALLOWED'
    );
  }

  const reqPhone = normalizePhoneDigits(params.requesterPhone);
  const refPhone = normalizePhoneDigits(referrerUser.phone);
  if (reqPhone && refPhone && reqPhone === refPhone) {
    throw new LoyaltyError(
      400,
      'Self-referral sharing the referrer mobile number is not permitted.',
      'SELF_REFERRAL_NOT_ALLOWED'
    );
  }

  if (
    referralConfig.maxSuccessfulReferralsPerUser !== null &&
    referralConfig.maxSuccessfulReferralsPerUser > 0
  ) {
    const rewardedCount = await ReferralRecord.countDocuments({
      referrerCustomer: String(referrerUser._id),
      status: 'rewarded',
    });
    if (rewardedCount >= referralConfig.maxSuccessfulReferralsPerUser) {
      throw new LoyaltyError(
        400,
        'This referrer has reached the maximum allowed successful referrals.',
        'REFERRER_LIMIT_REACHED'
      );
    }
  }

  const firstName = String(referrerUser.name || 'Member').trim().split(/\s+/)[0] || 'Member';
  return {
    valid: true,
    referralCode: rawCode,
    referrerId: String(referrerUser._id),
    referrerFirstName: firstName,
    refereeRewardPoints: referralConfig.refereeRewardPoints,
    minQualifyingOrderAmount: referralConfig.minQualifyingOrderAmount,
    rewardClaimWindowDays: referralConfig.rewardClaimWindowDays,
    campaignExpiresAt: referralConfig.campaignExpiresAt,
  };
}

export async function attachReferralOnRegistration(params: {
  newUserId: string;
  newUserEmail: string;
  newUserPhone?: string;
  newUserRole: string;
  rawReferralCode: unknown;
  signupIp?: string;
}): Promise<{ attached: boolean; referralRecord?: any }> {
  const rawCode =
    typeof params.rawReferralCode === 'string' ? params.rawReferralCode.trim().toUpperCase() : '';

  // Every new customer still gets their own LoyaltyAccount initialized smoothly
  if (!rawCode) {
    if (params.newUserRole === 'customer') {
      await ensureCustomerLoyaltyAccount(params.newUserId).catch(() => {});
    }
    return { attached: false };
  }

  if (params.newUserRole !== 'customer') {
    throw new LoyaltyError(
      400,
      'Referral codes can only be claimed during customer account registration.',
      'REFERRAL_CUSTOMER_ONLY'
    );
  }

  const validated = await validateReferralCodeForSignup({
    code: rawCode,
    requesterId: params.newUserId,
    requesterEmail: params.newUserEmail,
    requesterPhone: params.newUserPhone,
    ipKey: params.signupIp || params.newUserEmail,
  });

  const { referralConfig } = await getEffectiveLoyaltyAndReferralSettings();
  const now = new Date();
  const ipHash = hashSignupIp(params.signupIp);

  // Detect suspicious patterns for admin review WITHOUT blocking legitimate new users
  const suspiciousFlags: string[] = [];
  const oneDayAgo = new Date(now.getTime() - 86400000);

  const [recentReferrerRefs, recentSameIpCount, referrerUser] = await Promise.all([
    ReferralRecord.countDocuments({
      referrerCustomer: validated.referrerId,
      createdAt: { $gte: oneDayAgo },
    }),
    ipHash
      ? ReferralRecord.countDocuments({
          signupIpHash: ipHash,
          createdAt: { $gte: oneDayAgo },
        })
      : Promise.resolve(0),
    User.findById(validated.referrerId).select('email').lean(),
  ]);

  if (recentReferrerRefs >= (referralConfig.suspiciousDailyReferralThreshold || 5)) {
    suspiciousFlags.push('high_24h_velocity');
  }
  if (ipHash && recentSameIpCount >= 2) {
    suspiciousFlags.push('same_ip_burst');
  }
  if (referrerUser && (referrerUser as any).email) {
    const newLocal = String(params.newUserEmail || '').split('@')[0].replace(/\d+$/, '');
    const refLocal = String((referrerUser as any).email || '').split('@')[0].replace(/\d+$/, '');
    if (newLocal.length >= 4 && newLocal === refLocal) {
      suspiciousFlags.push('similar_email_prefix');
    }
  }

  const claimExpiry = new Date(
    now.getTime() + Math.max(1, referralConfig.rewardClaimWindowDays) * 86400000
  );
  const campaignExpiry = referralConfig.campaignExpiresAt
    ? new Date(referralConfig.campaignExpiresAt)
    : null;
  const expiresAt =
    campaignExpiry && campaignExpiry < claimExpiry ? campaignExpiry : claimExpiry;

  const account = await ensureCustomerLoyaltyAccount(params.newUserId);
  await LoyaltyAccount.updateOne(
    { _id: account._id },
    {
      $set: {
        referredByUserId: validated.referrerId,
        referralCodeUsedAtSignup: validated.referralCode,
      },
    }
  );

  const isFlagged = suspiciousFlags.length > 0;
  try {
    const referralRecord = await ReferralRecord.create({
      referrerCustomer: validated.referrerId,
      referredCustomer: params.newUserId,
      referralCodeUsed: validated.referralCode,
      status: 'pending',
      expiresAt,
      suspiciousFlags,
      isFlaggedForReview: isFlagged,
      adminReviewStatus: isFlagged ? 'under_review' : 'none',
      signupIpHash: ipHash,
    });

    await createSafeAuditLog({
      actor: params.newUserId,
      actorRole: 'customer',
      action: isFlagged ? 'referral.attached_flagged' : 'referral.attached',
      targetType: 'referral',
      targetId: String(referralRecord._id),
      details: {
        referrerCustomer: validated.referrerId,
        referralCodeUsed: validated.referralCode,
        suspiciousFlags,
      },
    });

    return { attached: true, referralRecord };
  } catch (err: any) {
    if (err?.code === 11000) {
      throw new LoyaltyError(
        409,
        'A referral has already been claimed for this customer account.',
        'DUPLICATE_REFERRAL_CLAIM'
      );
    }
    throw err;
  }
}

export async function processReferralQualificationForOrder(params: {
  order: any;
  actorId?: string;
  actorRole?: string;
}): Promise<{ qualified: boolean; referralId?: string }> {
  const { order } = params;
  if (!order) return { qualified: false };
  if (order.orderStatus !== 'Completed' || order.paymentStatus !== 'paid') {
    return { qualified: false };
  }

  const { referralConfig, inAppNotificationsEnabled } =
    await getEffectiveLoyaltyAndReferralSettings();
  if (!referralConfig.enabled) return { qualified: false };

  const now = new Date();
  if (referralConfig.campaignExpiresAt && new Date(referralConfig.campaignExpiresAt) <= now) {
    return { qualified: false };
  }

  const customerId = String(order.customer || '');
  const pendingRef: any = await ReferralRecord.findOne({
    referredCustomer: customerId,
    status: 'pending',
  });
  if (!pendingRef) return { qualified: false };

  if (pendingRef.expiresAt && new Date(pendingRef.expiresAt) <= now) {
    await ReferralRecord.updateOne(
      { _id: pendingRef._id, status: 'pending' },
      { $set: { status: 'expired' } }
    );
    return { qualified: false };
  }

  // Strictly block self-referral and confirmed-abuse referrals
  if (
    String(pendingRef.referrerCustomer) === customerId ||
    pendingRef.adminReviewStatus === 'confirmed_abuse'
  ) {
    return { qualified: false };
  }

  // Final order amount after discounts
  const qualifyingOrderAmount = Math.max(0, Number(order.totalAmount || 0));
  if (qualifyingOrderAmount < referralConfig.minQualifyingOrderAmount) {
    return { qualified: false };
  }

  // Enforce "first completed paid order" strictly (no other prior qualifying order for referee)
  const priorCompletedCount = await Order.countDocuments({
    _id: { $ne: order._id },
    customer: customerId,
    orderStatus: 'Completed',
    paymentStatus: 'paid',
  });
  if (priorCompletedCount > 0) {
    return { qualified: false };
  }

  // Enforce per-referrer cap before rewarding
  if (
    referralConfig.maxSuccessfulReferralsPerUser !== null &&
    referralConfig.maxSuccessfulReferralsPerUser > 0
  ) {
    const existingRewarded = await ReferralRecord.countDocuments({
      referrerCustomer: String(pendingRef.referrerCustomer),
      status: 'rewarded',
    });
    if (existingRewarded >= referralConfig.maxSuccessfulReferralsPerUser) {
      return { qualified: false };
    }
  }

  // Atomic state lock: pending -> rewarded guarantees single reward execution even under concurrency
  const lockedRef = await ReferralRecord.findOneAndUpdate(
    { _id: pendingRef._id, status: 'pending' },
    {
      $set: {
        status: 'rewarded',
        qualifyingOrderId: String(order._id),
        qualifyingOrderNumber: String(order.orderNumber || ''),
        qualifyingOrderAmount,
        qualifiedAt: now,
        rewardedAt: now,
        referrerPointsAwarded: referralConfig.referrerRewardPoints,
        refereePointsAwarded: referralConfig.refereeRewardPoints,
      },
    },
    { returnDocument: 'after' }
  );
  if (!lockedRef) {
    return { qualified: false };
  }

  const { loyaltyConfig } = await getEffectiveLoyaltyAndReferralSettings();
  const expiresAt =
    loyaltyConfig.pointsExpiryDays !== null && loyaltyConfig.pointsExpiryDays > 0
      ? new Date(now.getTime() + loyaltyConfig.pointsExpiryDays * 86400000)
      : null;

  const [referrerCredit, refereeCredit] = await Promise.all([
    referralConfig.referrerRewardPoints > 0
      ? applyAtomicLoyaltyCredit({
          customerId: String(lockedRef.referrerCustomer),
          points: referralConfig.referrerRewardPoints,
          type: 'referral_referrer_bonus',
          source: 'referral',
          reason: `Referral reward earned after your invitee completed qualifying Order #${order.orderNumber}`,
          idempotencyKey: `referral_referrer:${String(lockedRef._id)}`,
          orderId: String(order._id),
          orderNumber: String(order.orderNumber || ''),
          referralId: String(lockedRef._id),
          expiresAt,
          actorId: params.actorId || 'system',
          actorRole: params.actorRole || 'system',
        })
      : Promise.resolve(null),
    referralConfig.refereeRewardPoints > 0
      ? applyAtomicLoyaltyCredit({
          customerId,
          points: referralConfig.refereeRewardPoints,
          type: 'referral_referee_bonus',
          source: 'referral',
          reason: `Referral welcome bonus unlocked after completing Order #${order.orderNumber}`,
          idempotencyKey: `referral_referee:${String(lockedRef._id)}`,
          orderId: String(order._id),
          orderNumber: String(order.orderNumber || ''),
          referralId: String(lockedRef._id),
          expiresAt,
          actorId: params.actorId || 'system',
          actorRole: params.actorRole || 'system',
        })
      : Promise.resolve(null),
  ]);

  await ReferralRecord.updateOne(
    { _id: lockedRef._id },
    {
      $set: {
        referrerTransactionId: referrerCredit?.transaction?._id
          ? String(referrerCredit.transaction._id)
          : null,
        refereeTransactionId: refereeCredit?.transaction?._id
          ? String(refereeCredit.transaction._id)
          : null,
      },
    }
  );

  await Promise.all([
    evaluateAndSyncCustomerTier(String(lockedRef.referrerCustomer), 'Referral reward tier sync'),
    evaluateAndSyncCustomerTier(customerId, 'Referral welcome bonus tier sync'),
  ]);

  await createSafeAuditLog({
    actor: params.actorId || 'system',
    actorRole: params.actorRole || 'system',
    action: 'referral.rewarded',
    targetType: 'referral',
    targetId: String(lockedRef._id),
    details: {
      referrerCustomer: String(lockedRef.referrerCustomer),
      referredCustomer: customerId,
      qualifyingOrderId: String(order._id),
      referrerPointsAwarded: referralConfig.referrerRewardPoints,
      refereePointsAwarded: referralConfig.refereeRewardPoints,
    },
  });

  if (inAppNotificationsEnabled) {
    await Promise.all([
      createSafeOrderNotification({
        userId: String(lockedRef.referrerCustomer),
        recipientRole: 'customer',
        title: `Referral Completed! +${referralConfig.referrerRewardPoints} pts`,
        message: `Your referral completed their first qualifying order and earned you ${referralConfig.referrerRewardPoints} loyalty point(s)!`,
        type: 'loyalty',
        eventType: 'referral_completed',
        eventKey: `referral_completed:${String(lockedRef._id)}`,
        metadata: {
          referralId: String(lockedRef._id),
          pointsAwarded: referralConfig.referrerRewardPoints,
        },
      }),
      referralConfig.refereeRewardPoints > 0
        ? createSafeOrderNotification({
            userId: customerId,
            recipientRole: 'customer',
            title: `Referral Bonus Credited! +${referralConfig.refereeRewardPoints} pts`,
            message: `You earned ${referralConfig.refereeRewardPoints} bonus loyalty point(s) from your referral welcome offer on Order #${order.orderNumber}!`,
            type: 'loyalty',
            eventType: 'referral_reward_credited',
            orderId: String(order._id),
            eventKey: `referral_referee:${String(lockedRef._id)}`,
            metadata: {
              referralId: String(lockedRef._id),
              pointsAwarded: referralConfig.refereeRewardPoints,
            },
          })
        : Promise.resolve(),
    ]);
  }

  return { qualified: true, referralId: String(lockedRef._id) };
}

export async function reverseReferralForOrderIfPermitted(params: {
  order: any;
  trigger: 'cancelled' | 'partial_refund' | 'full_refund';
  actorId?: string;
  actorRole?: string;
  reason?: string;
}): Promise<{ reversed: boolean }> {
  const { order } = params;
  if (!order) return { reversed: false };
  if (params.trigger === 'partial_refund') return { reversed: false };

  const { referralConfig, loyaltyConfig, inAppNotificationsEnabled } =
    await getEffectiveLoyaltyAndReferralSettings();
  if (!referralConfig.reverseOnQualifyingOrderRefund) {
    return { reversed: false };
  }

  const now = new Date();
  const reason =
    params.reason ||
    `Qualifying order #${order.orderNumber} was ${params.trigger.replace('_', ' ')}`;

  const locked = await ReferralRecord.findOneAndUpdate(
    { qualifyingOrderId: String(order._id), status: 'rewarded' },
    {
      $set: {
        status: 'reversed',
        reversedAt: now,
        reversalReason: reason.slice(0, 300),
      },
    },
    { returnDocument: 'after' }
  );
  if (!locked) return { reversed: false };

  const [revReferrer, revReferee] = await Promise.all([
    locked.referrerPointsAwarded > 0
      ? applyControlledLoyaltyClawback({
          customerId: String(locked.referrerCustomer),
          requestedDebitPoints: locked.referrerPointsAwarded,
          type: 'referral_clawback',
          source: 'referral',
          reason: `Referral reward reversed (${reason})`,
          idempotencyKey: `referral_clawback_referrer:${String(locked._id)}`,
          orderId: String(order._id),
          orderNumber: String(order.orderNumber || ''),
          referralId: String(locked._id),
          shortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
          actorId: params.actorId || 'system',
          actorRole: params.actorRole || 'system',
        })
      : Promise.resolve(null),
    locked.refereePointsAwarded > 0
      ? applyControlledLoyaltyClawback({
          customerId: String(locked.referredCustomer),
          requestedDebitPoints: locked.refereePointsAwarded,
          type: 'referral_clawback',
          source: 'referral',
          reason: `Referral welcome bonus reversed (${reason})`,
          idempotencyKey: `referral_clawback_referee:${String(locked._id)}`,
          orderId: String(order._id),
          orderNumber: String(order.orderNumber || ''),
          referralId: String(locked._id),
          shortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
          actorId: params.actorId || 'system',
          actorRole: params.actorRole || 'system',
        })
      : Promise.resolve(null),
  ]);

  await Promise.all([
    evaluateAndSyncCustomerTier(String(locked.referrerCustomer), 'Referral clawback tier check'),
    evaluateAndSyncCustomerTier(String(locked.referredCustomer), 'Referral clawback tier check'),
  ]);

  await createSafeAuditLog({
    actor: params.actorId || 'system',
    actorRole: params.actorRole || 'system',
    action: 'referral.reversed',
    targetType: 'referral',
    targetId: String(locked._id),
    reason,
    details: {
      qualifyingOrderId: String(order._id),
      referrerDebited: revReferrer?.debitedPoints || 0,
      refereeDebited: revReferee?.debitedPoints || 0,
    },
  });

  if (inAppNotificationsEnabled && (revReferrer?.debitedPoints || 0) > 0) {
    await createSafeOrderNotification({
      userId: String(locked.referrerCustomer),
      recipientRole: 'customer',
      title: `Referral Reward Reversed (-${revReferrer!.debitedPoints} pts)`,
      message: `A referred order (#${order.orderNumber}) was ${params.trigger.replace('_', ' ')}, so ${revReferrer!.debitedPoints} referral point(s) were adjusted.`,
      type: 'loyalty',
      eventType: 'loyalty_points_reversed',
      eventKey: `ref_rev_notifier:${String(locked._id)}`,
    });
  }

  return { reversed: true };
}

/**
 * Unified idempotent post-order hook called after completion & verified payment confirmation.
 */
export async function processOrderLoyaltyAndReferralOnStateChange(params: {
  order: any;
  actorId?: string;
  actorRole?: string;
}): Promise<void> {
  await processOrderLoyaltyPointsOnQualifyingOrder(params);
  await processReferralQualificationForOrder(params);
}

/**
 * Unified idempotent reversal hook called when orders are cancelled or refunded.
 */
export async function reverseOrderLoyaltyAndReferralOnRefundOrCancel(params: {
  order: any;
  trigger: 'cancelled' | 'partial_refund' | 'full_refund';
  refundAmount?: number;
  trancheKey: string;
  actorId?: string;
  actorRole?: string;
  reason?: string;
}): Promise<void> {
  await reverseOrderLoyaltyPointsOnRefundOrCancel(params);
  if (params.trigger === 'cancelled' || params.trigger === 'full_refund') {
    await reverseReferralForOrderIfPermitted({
      order: params.order,
      trigger: params.trigger,
      actorId: params.actorId,
      actorRole: params.actorRole,
      reason: params.reason,
    });
  }
}

export async function getCustomerReferralSummary(customerId: string) {
  const account = await ensureCustomerLoyaltyAccount(customerId);
  const { referralConfig } = await getEffectiveLoyaltyAndReferralSettings();
  const now = new Date();

  // Auto-expire overdue pending referrals before displaying status
  await ReferralRecord.updateMany(
    { referrerCustomer: customerId, status: 'pending', expiresAt: { $ne: null, $lte: now } },
    { $set: { status: 'expired' } }
  );

  const referrals = await ReferralRecord.find({ referrerCustomer: customerId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();

  const referredIds = referrals.map((r: any) => String(r.referredCustomer));
  const users = referredIds.length
    ? await User.find({ _id: { $in: referredIds } }).select('_id name').lean()
    : [];
  const nameMap = new Map(users.map((u: any) => [String(u._id), maskCustomerDisplayName(u.name)]));

  let pendingCount = 0;
  let rewardedCount = 0;
  let reversedCount = 0;
  let totalPointsEarnedFromReferrals = 0;

  for (const r of referrals as any[]) {
    if (r.status === 'pending') pendingCount += 1;
    if (r.status === 'rewarded') {
      rewardedCount += 1;
      totalPointsEarnedFromReferrals += Number(r.referrerPointsAwarded || 0);
    }
    if (r.status === 'reversed') reversedCount += 1;
  }

  // Also check if this user themselves was referred
  const ownIncomingReferral: any = await ReferralRecord.findOne({
    referredCustomer: customerId,
  })
    .select('status referralCodeUsed refereePointsAwarded qualifyingOrderNumber rewardedAt expiresAt')
    .lean();

  return {
    referralCode: account.referralCode,
    sharePath: `/register?ref=${encodeURIComponent(account.referralCode)}`,
    config: {
      enabled: referralConfig.enabled,
      referrerRewardPoints: referralConfig.referrerRewardPoints,
      refereeRewardPoints: referralConfig.refereeRewardPoints,
      qualifyingAction: referralConfig.qualifyingAction,
      minQualifyingOrderAmount: referralConfig.minQualifyingOrderAmount,
      maxSuccessfulReferralsPerUser: referralConfig.maxSuccessfulReferralsPerUser,
      rewardClaimWindowDays: referralConfig.rewardClaimWindowDays,
      campaignExpiresAt: referralConfig.campaignExpiresAt,
    },
    stats: {
      totalReferred: referrals.length,
      pendingCount,
      rewardedCount,
      reversedCount,
      totalPointsEarnedFromReferrals,
      remainingQuota:
        referralConfig.maxSuccessfulReferralsPerUser !== null
          ? Math.max(0, referralConfig.maxSuccessfulReferralsPerUser - rewardedCount)
          : null,
    },
    incomingReferral: ownIncomingReferral,
    referrals: referrals.map((r: any) => ({
      _id: String(r._id),
      referredDisplayName: nameMap.get(String(r.referredCustomer)) || 'Shopper',
      status: r.status,
      referrerPointsAwarded: Number(r.referrerPointsAwarded || 0),
      qualifyingOrderAmount: Number(r.qualifyingOrderAmount || 0),
      qualifiedAt: r.qualifiedAt || null,
      rewardedAt: r.rewardedAt || null,
      expiresAt: r.expiresAt || null,
      createdAt: r.createdAt,
    })),
  };
}

// =========================================================================
// SuperAdmin Referral Config, Reporting & Suspicious Review Queue
// =========================================================================

export async function updateSuperAdminReferralConfig(params: {
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  payload: Record<string, any>;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const { referralConfig: current } = await getEffectiveLoyaltyAndReferralSettings();
  const b = params.payload || {};

  const next: IPlatformReferralConfig = {
    enabled: b.enabled !== undefined ? Boolean(b.enabled) : current.enabled,
    referrerRewardPoints:
      b.referrerRewardPoints !== undefined
        ? Math.floor(Number(b.referrerRewardPoints))
        : current.referrerRewardPoints,
    refereeRewardPoints:
      b.refereeRewardPoints !== undefined
        ? Math.floor(Number(b.refereeRewardPoints))
        : current.refereeRewardPoints,
    qualifyingAction: 'first_completed_paid_order',
    minQualifyingOrderAmount:
      b.minQualifyingOrderAmount !== undefined
        ? Number(b.minQualifyingOrderAmount)
        : current.minQualifyingOrderAmount,
    maxSuccessfulReferralsPerUser:
      b.maxSuccessfulReferralsPerUser === null || b.maxSuccessfulReferralsPerUser === ''
        ? null
        : b.maxSuccessfulReferralsPerUser !== undefined
          ? Math.floor(Number(b.maxSuccessfulReferralsPerUser))
          : current.maxSuccessfulReferralsPerUser,
    rewardClaimWindowDays:
      b.rewardClaimWindowDays !== undefined
        ? Math.floor(Number(b.rewardClaimWindowDays))
        : current.rewardClaimWindowDays,
    campaignExpiresAt:
      b.campaignExpiresAt === null || b.campaignExpiresAt === ''
        ? null
        : b.campaignExpiresAt !== undefined
          ? new Date(b.campaignExpiresAt)
          : current.campaignExpiresAt,
    reverseOnQualifyingOrderRefund:
      b.reverseOnQualifyingOrderRefund !== undefined
        ? Boolean(b.reverseOnQualifyingOrderRefund)
        : current.reverseOnQualifyingOrderRefund,
    suspiciousDailyReferralThreshold:
      b.suspiciousDailyReferralThreshold !== undefined
        ? Math.floor(Number(b.suspiciousDailyReferralThreshold))
        : current.suspiciousDailyReferralThreshold,
    updatedBy: String(params.actorId),
    updatedAt: new Date(),
  };

  if (next.referrerRewardPoints < 0 || next.referrerRewardPoints > 50000) {
    throw new LoyaltyError(400, 'referrerRewardPoints must be between 0 and 50,000.', 'INVALID_CONFIG');
  }
  if (next.refereeRewardPoints < 0 || next.refereeRewardPoints > 50000) {
    throw new LoyaltyError(400, 'refereeRewardPoints must be between 0 and 50,000.', 'INVALID_CONFIG');
  }
  if (!Number.isFinite(next.minQualifyingOrderAmount) || next.minQualifyingOrderAmount < 0) {
    throw new LoyaltyError(400, 'minQualifyingOrderAmount cannot be negative.', 'INVALID_CONFIG');
  }
  if (next.rewardClaimWindowDays < 1 || next.rewardClaimWindowDays > 365) {
    throw new LoyaltyError(400, 'rewardClaimWindowDays must be between 1 and 365.', 'INVALID_CONFIG');
  }
  if (next.campaignExpiresAt && Number.isNaN(next.campaignExpiresAt.getTime())) {
    throw new LoyaltyError(400, 'Invalid campaignExpiresAt date.', 'INVALID_DATE');
  }

  await PlatformSetting.findOneAndUpdate(
    { key: 'global' },
    {
      $set: {
        referralConfig: next,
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
    action: 'referral.config_updated',
    targetType: 'loyalty_config',
    targetId: 'global',
    previousValue: current,
    newValue: next,
    reason: typeof b.reason === 'string' ? b.reason.trim().slice(0, 300) : 'SuperAdmin referral rule update',
  });

  return next;
}

export async function getAdminLoyaltyReferralDashboard(actorRole: string) {
  if (!isSuperAdminRole(actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }

  const [settings, accStats, tierBreakdown, refStats, recentRedemptions] = await Promise.all([
    getEffectiveLoyaltyAndReferralSettings(),
    LoyaltyAccount.aggregate([
      {
        $group: {
          _id: null,
          totalAccounts: { $sum: 1 },
          totalAvailablePoints: { $sum: '$availablePoints' },
          totalLifetimeEarned: { $sum: '$lifetimePointsEarned' },
          totalLifetimeRedeemed: { $sum: '$lifetimePointsRedeemed' },
          totalLifetimeExpired: { $sum: '$lifetimePointsExpired' },
          totalLifetimeReversed: { $sum: '$lifetimePointsReversed' },
        },
      },
    ]),
    LoyaltyAccount.aggregate([
      { $group: { _id: '$currentTier', count: { $sum: 1 } } },
    ]),
    ReferralRecord.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          referrerPoints: { $sum: '$referrerPointsAwarded' },
          refereePoints: { $sum: '$refereePointsAwarded' },
        },
      },
    ]),
    LoyaltyRedemption.find().sort({ createdAt: -1 }).limit(15).lean(),
  ]);

  const flaggedReferralsCount = await ReferralRecord.countDocuments({
    isFlaggedForReview: true,
    adminReviewStatus: 'under_review',
  });

  const acc = accStats[0] || {
    totalAccounts: 0,
    totalAvailablePoints: 0,
    totalLifetimeEarned: 0,
    totalLifetimeRedeemed: 0,
    totalLifetimeExpired: 0,
    totalLifetimeReversed: 0,
  };

  const tierMap: Record<string, number> = { bronze: 0, silver: 0, gold: 0, platinum: 0 };
  for (const t of tierBreakdown) {
    if (t._id) tierMap[String(t._id)] = Number(t.count || 0);
  }

  const referralFunnel: Record<string, number> = {
    total: 0,
    pending: 0,
    rewarded: 0,
    reversed: 0,
    rejected: 0,
    expired: 0,
    totalPointsIssued: 0,
    flaggedUnderReview: flaggedReferralsCount,
  };
  for (const r of refStats) {
    const st = String(r._id || '');
    const cnt = Number(r.count || 0);
    referralFunnel.total += cnt;
    if (st in referralFunnel) referralFunnel[st] = cnt;
    if (st === 'rewarded') {
      referralFunnel.totalPointsIssued +=
        Number(r.referrerPoints || 0) + Number(r.refereePoints || 0);
    }
  }

  return {
    loyaltyConfig: settings.loyaltyConfig,
    referralConfig: settings.referralConfig,
    metrics: {
      loyalty: {
        totalAccounts: acc.totalAccounts,
        totalAvailablePoints: acc.totalAvailablePoints,
        estimatedInrLiability: Number(
          (acc.totalAvailablePoints * settings.loyaltyConfig.pointsToInrRate).toFixed(2)
        ),
        totalLifetimeEarned: acc.totalLifetimeEarned,
        totalLifetimeRedeemed: acc.totalLifetimeRedeemed,
        totalLifetimeExpired: acc.totalLifetimeExpired,
        totalLifetimeReversed: acc.totalLifetimeReversed,
        tierBreakdown: tierMap,
      },
      referrals: referralFunnel,
    },
    recentRedemptions,
  };
}

export async function listAdminReferrals(params: {
  actorRole: string;
  status?: unknown;
  flaggedOnly?: unknown;
  page?: unknown;
  limit?: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const page = Math.max(1, Math.floor(Number(params.page || 1)) || 1);
  const limit = Math.min(50, Math.max(1, Math.floor(Number(params.limit || 20)) || 20));
  const query: Record<string, any> = {};
  if (typeof params.status === 'string' && params.status.trim() && params.status !== 'all') {
    query.status = params.status.trim();
  }
  if (params.flaggedOnly === true || params.flaggedOnly === 'true') {
    query.isFlaggedForReview = true;
  }

  const [records, total] = await Promise.all([
    ReferralRecord.find(query)
      .sort({ isFlaggedForReview: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ReferralRecord.countDocuments(query),
  ]);

  const userIds = Array.from(
    new Set(
      records.flatMap((r: any) => [String(r.referrerCustomer), String(r.referredCustomer)])
    )
  );
  const users = await User.find({ _id: { $in: userIds } }).select('_id name email').lean();
  const userMap = new Map(users.map((u: any) => [String(u._id), u]));

  return {
    referrals: records.map((r: any) => ({
      ...r,
      referrerName: (userMap.get(String(r.referrerCustomer)) as any)?.name || 'Customer',
      referrerEmailMasked: maskCustomerDisplayName(
        (userMap.get(String(r.referrerCustomer)) as any)?.name
      ),
      referredName: (userMap.get(String(r.referredCustomer)) as any)?.name || 'Customer',
      referredEmailMasked: maskCustomerDisplayName(
        (userMap.get(String(r.referredCustomer)) as any)?.name
      ),
    })),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

export async function reviewAdminReferralRecord(params: {
  referralId: string;
  actorId: string;
  actorRole: string;
  actorEmail?: string;
  decision: 'clear' | 'confirm_abuse' | 'reject';
  reason: unknown;
}) {
  if (!isSuperAdminRole(params.actorRole)) {
    throw new LoyaltyError(403, 'Forbidden. SuperAdmin authorization required.', 'FORBIDDEN');
  }
  const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 500) : '';
  if (cleanReason.length < 5) {
    throw new LoyaltyError(400, 'Mandatory review reason (min 5 characters) is required.', 'REASON_REQUIRED');
  }

  const record: any = await ReferralRecord.findById(String(params.referralId));
  if (!record) {
    throw new LoyaltyError(404, 'Referral record not found.', 'REFERRAL_NOT_FOUND');
  }

  const now = new Date();
  const { loyaltyConfig } = await getEffectiveLoyaltyAndReferralSettings();

  if (params.decision === 'clear') {
    record.adminReviewStatus = 'cleared';
    record.isFlaggedForReview = false;
    record.adminReviewNote = cleanReason;
    record.reviewedBy = String(params.actorId);
    record.reviewedAt = now;
    await record.save();
  } else {
    const prevStatus = record.status;
    record.adminReviewStatus = 'confirmed_abuse';
    record.isFlaggedForReview = true;
    record.status = prevStatus === 'rewarded' ? 'reversed' : 'rejected';
    record.adminReviewNote = cleanReason;
    record.reviewedBy = String(params.actorId);
    record.reviewedAt = now;
    if (prevStatus === 'rewarded') {
      record.reversedAt = now;
      record.reversalReason = cleanReason;
    }
    await record.save();

    if (prevStatus === 'rewarded') {
      await Promise.all([
        record.referrerPointsAwarded > 0
          ? applyControlledLoyaltyClawback({
              customerId: String(record.referrerCustomer),
              requestedDebitPoints: record.referrerPointsAwarded,
              type: 'referral_clawback',
              source: 'superadmin',
              reason: `SuperAdmin referral abuse clawback: ${cleanReason}`,
              idempotencyKey: `admin_ref_abuse_referrer:${String(record._id)}`,
              referralId: String(record._id),
              shortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
              actorId: String(params.actorId),
              actorRole: String(params.actorRole),
            })
          : Promise.resolve(),
        record.refereePointsAwarded > 0
          ? applyControlledLoyaltyClawback({
              customerId: String(record.referredCustomer),
              requestedDebitPoints: record.refereePointsAwarded,
              type: 'referral_clawback',
              source: 'superadmin',
              reason: `SuperAdmin referral abuse clawback: ${cleanReason}`,
              idempotencyKey: `admin_ref_abuse_referee:${String(record._id)}`,
              referralId: String(record._id),
              shortfallPolicy: loyaltyConfig.clawbackShortfallPolicy,
              actorId: String(params.actorId),
              actorRole: String(params.actorRole),
            })
          : Promise.resolve(),
      ]);
    }
  }

  await createSafeAuditLog({
    actor: String(params.actorId),
    actorRole: String(params.actorRole),
    actorEmail: String(params.actorEmail || ''),
    action: `referral.admin_${params.decision}`,
    targetType: 'referral',
    targetId: String(record._id),
    reason: cleanReason,
    newValue: {
      status: record.status,
      adminReviewStatus: record.adminReviewStatus,
      isFlaggedForReview: record.isFlaggedForReview,
    },
  });

  return record;
}
