import { Router, Request, Response } from 'express';
import { authenticateToken, AuthRequest, optionalAuth } from '../middleware/auth.js';
import {
  calculateEligibleOrderPoints,
  convertPointsToCheckoutVoucher,
  getCustomerLoyaltyRedemptions,
  getCustomerLoyaltySummary,
  getCustomerLoyaltyTransactions,
  getEffectiveLoyaltyAndReferralSettings,
  listLoyaltyRewardsForCustomer,
  LoyaltyError,
  redeemCatalogReward,
} from '../services/loyalty.service.js';
import {
  getCustomerReferralSummary,
  validateReferralCodeForSignup,
} from '../services/referral.service.js';

import { createRateLimiter, RATE_LIMIT_POLICIES } from '../middleware/rateLimit.js';

const router = Router();
const loyaltyMutationLimiter = createRateLimiter(RATE_LIMIT_POLICIES.couponValidate);
router.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  return loyaltyMutationLimiter(req as AuthRequest, res, next);
});

function handleLoyaltyRouteError(res: Response, error: any, fallback: string) {
  if (error instanceof LoyaltyError) {
    return res.status(error.statusCode).json({
      success: false,
      code: error.code,
      message: error.message,
      ...(error.details ? { data: error.details } : {}),
    });
  }
  return res.status(500).json({
    success: false,
    message: error?.message || fallback,
  });
}

function requireCustomerRole(req: AuthRequest, res: Response): boolean {
  if (!req.user) {
    res.status(401).json({ success: false, message: 'Authentication required.' });
    return false;
  }
  if (req.user.role !== 'customer') {
    res.status(403).json({
      success: false,
      code: 'CUSTOMER_ROLE_REQUIRED',
      message: 'Loyalty points and referral rewards are available strictly to customer accounts.',
    });
    return false;
  }
  return true;
}

// Public/Pre-signup Referral Code Validation (rate-limited, never exposes sensitive user PII)
router.get('/referral/validate', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const result = await validateReferralCodeForSignup({
      code: req.query.code,
      requesterId: req.user?._id ? String(req.user._id) : null,
      requesterEmail: typeof req.query.email === 'string' ? req.query.email : req.user?.email,
      requesterPhone: typeof req.query.phone === 'string' ? req.query.phone : undefined,
      ipKey: req.ip || 'anon',
    });
    return res.json({ success: true, data: result });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Unable to validate referral code.');
  }
});

// Customer: Loyalty Dashboard Summary (Balance, Tier, Expiry, Config, Active Vouchers)
router.get('/summary', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const data = await getCustomerLoyaltySummary(String(req.user!._id));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Failed to load loyalty summary.');
  }
});

// Customer: Estimated points for a checkout amount (authoritative backend rules)
router.get('/estimate-order', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const amount = Math.max(0, Number(req.query.amount || 0));
    const [summary, settings] = await Promise.all([
      getCustomerLoyaltySummary(String(req.user!._id)),
      getEffectiveLoyaltyAndReferralSettings(),
    ]);
    const estimatedPoints = calculateEligibleOrderPoints(
      { subtotal: amount, discount: 0, totalAmount: amount },
      settings.loyaltyConfig,
      summary.tier.current
    );
    return res.json({
      success: true,
      data: {
        eligibleAmount: amount,
        estimatedPoints,
        tierName: summary.tier.current.name,
        multiplier: summary.tier.current.bonusEarnMultiplier,
        loyaltyEnabled: settings.loyaltyConfig.enabled,
      },
    });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Failed to estimate loyalty points.');
  }
});

// Customer: Points Transaction Ledger
router.get('/transactions', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const data = await getCustomerLoyaltyTransactions({
      customerId: String(req.user!._id),
      page: req.query.page,
      limit: req.query.limit,
      type: req.query.type,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Failed to load loyalty transactions.');
  }
});

// Customer: Available Reward Catalog
router.get('/rewards', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const data = await listLoyaltyRewardsForCustomer(String(req.user!._id));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Failed to load loyalty rewards catalog.');
  }
});

// Customer: Reward Redemption History
router.get('/redemptions', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const data = await getCustomerLoyaltyRedemptions({
      customerId: String(req.user!._id),
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Failed to load reward redemption history.');
  }
});

// Customer: Redeem a Reward Catalog Item into a personal voucher coupon
router.post('/redeem', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const rewardId = typeof req.body?.rewardId === 'string' ? req.body.rewardId.trim() : '';
    if (!rewardId) {
      return res.status(400).json({
        success: false,
        code: 'REWARD_ID_REQUIRED',
        message: 'rewardId is required.',
      });
    }
    const result = await redeemCatalogReward({
      customerId: String(req.user!._id),
      rewardId,
    });
    return res.status(201).json({
      success: true,
      message: `Reward redeemed! Use voucher code ${result.couponCode} at checkout.`,
      data: result,
    });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Unable to redeem selected reward.');
  }
});

// Customer: Convert points directly into a personal fixed-value checkout discount coupon
router.post('/redeem-points', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const result = await convertPointsToCheckoutVoucher({
      customerId: String(req.user!._id),
      pointsToRedeem: req.body?.pointsToRedeem,
    });
    return res.status(201).json({
      success: true,
      message: `Converted points into checkout voucher ${result.couponCode}.`,
      data: result,
    });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Unable to convert loyalty points.');
  }
});

// Customer: Referral Code, Stats & Masked History
router.get('/referrals', authenticateToken, async (req: AuthRequest, res: Response) => {
  if (!requireCustomerRole(req, res)) return;
  try {
    const data = await getCustomerReferralSummary(String(req.user!._id));
    return res.json({ success: true, data });
  } catch (error: any) {
    return handleLoyaltyRouteError(res, error, 'Failed to load referral summary.');
  }
});

export default router;
