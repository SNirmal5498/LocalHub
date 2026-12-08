import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Category,
  LoyaltyAccount,
  LoyaltyRedemption,
  LoyaltyReward,
  LoyaltyTransaction,
  Notification,
  Offer,
  Order,
  PlatformSetting,
  Product,
  ReferralRecord,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import loyaltyRoutes from '../routes/loyalty.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import {
  clearLoyaltyRateLimitsForTesting,
} from '../services/loyalty.service.js';
import { applyVerifiedGatewayRefundSettlement } from '../services/payment.service.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';
import { processOrderLoyaltyAndReferralOnStateChange } from '../services/referral.service.js';
import { auditRequestContextStorage, generateCorrelationId } from '../utils/auditContext.js';

function resolveIsolatedTestMongoUri(dbName: string): string {
  const baseUri = process.env.MONGO_URI?.trim() || 'mongodb://127.0.0.1:27017/localhub';
  if (baseUri.startsWith('mongodb+srv://')) {
    return `mongodb://127.0.0.1:27017/${dbName}`;
  }
  try {
    const u = new URL(baseUri);
    u.pathname = `/${dbName}`;
    return u.toString();
  } catch {
    return `mongodb://127.0.0.1:27017/${dbName}`;
  }
}

async function runLoyaltyReferralsTests() {
  const runId = Date.now();
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };

  process.env.PAYMENT_GATEWAY_MODE = 'mock';
  process.env.PAYMENT_GATEWAY_KEY = 'pk_test_mock_loyalty';
  process.env.PAYMENT_GATEWAY_SECRET = 'mock_gw_secret_loyalty_test';
  process.env.PAYMENT_WEBHOOK_SECRET = 'mock_wh_secret_loyalty_test';
  clearPaymentProviderCacheForTesting();
  clearLoyaltyRateLimitsForTesting();

  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_loyalty_referrals_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    setEmailTransportForTesting(null);
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Offer.init(),
      Order.init(),
      Notification.init(),
      AuditLog.init(),
      PlatformSetting.init(),
      LoyaltyAccount.init(),
      LoyaltyTransaction.init(),
      LoyaltyReward.init(),
      LoyaltyRedemption.init(),
      ReferralRecord.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/auth', authRoutes);
    app.use('/api/loyalty', loyaltyRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/admin', adminRoutes);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}/api`;

    const requestJson = async (path: string, method = 'GET', token?: string, body?: any) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = { raw: text };
      }
      return { status: res.status, body: json };
    };

    const secret = getJwtSecret();
    const passHash = await bcrypt.hash('Test@12345', 8);

    const [custA, custOther, merchOwner, regularAdmin, superAdmin] = await Promise.all([
      User.create({
        name: 'Alice Shopper',
        email: `alice_${runId}@test.local`,
        phone: '9800001001',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Bob Unrelated',
        email: `bob_${runId}@test.local`,
        phone: '9800001002',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Store Merchant',
        email: `merch_${runId}@test.local`,
        phone: '9800001003',
        password: passHash,
        role: 'business_owner',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Regular Admin',
        email: `admin_${runId}@test.local`,
        phone: '9800001004',
        password: passHash,
        role: 'admin',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Chief SuperAdmin',
        email: `superadmin_${runId}@test.local`,
        phone: '9800001005',
        password: passHash,
        role: 'superadmin',
        status: 'active',
        isActive: true,
      }),
    ]);

    const signToken = (u: any) =>
      jwt.sign({ id: String(u._id), role: u.role, tokenVersion: u.tokenVersion || 0 }, secret, {
        expiresIn: '1h',
      });

    const tokens = {
      custA: signToken(custA),
      custOther: signToken(custOther),
      merchant: signToken(merchOwner),
      regAdmin: signToken(regularAdmin),
      superAdmin: signToken(superAdmin),
    };

    const cat = await Category.create({ name: `Bakery_${runId}`, slug: `bakery-${runId}`, isActive: true });
    const biz = await Business.create({
      owner: String(merchOwner._id),
      name: 'Sunrise Artisan Bakery',
      slug: `sunrise-bakery-${runId}`,
      category: String(cat._id),
      categoryName: cat.name,
      email: `biz_${runId}@test.local`,
      phone: '9800001003',
      address: '42 Indiranagar Main Rd',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560038',
      country: 'India',
      status: 'active',
      isActive: true,
      deliveryEnabled: false,
      pickupEnabled: true,
      paymentSettings: { acceptCOD: true, acceptOnline: true },
    });

    const [prodCoffeeBox, prodCake] = await Promise.all([
      Product.create({
        business: String(biz._id),
        name: 'Artisan Coffee Gift Box',
        category: cat.name,
        categoryId: String(cat._id),
        price: 1000,
        stock: 100,
        trackInventory: true,
        isAvailable: true,
      }),
      Product.create({
        business: String(biz._id),
        name: 'Celebration Espresso Cake',
        category: cat.name,
        categoryId: String(cat._id),
        price: 2500,
        stock: 100,
        trackInventory: true,
        isAvailable: true,
      }),
    ]);

    // Helper: complete a pickup order through SuperAdmin handover override
    const advanceAndCompletePickupOrder = async (orderId: string) => {
      assert.equal(
        (await requestJson(`/orders/${orderId}/status`, 'PUT', tokens.merchant, { status: 'Accepted' })).status,
        200
      );
      assert.equal(
        (await requestJson(`/orders/${orderId}/status`, 'PUT', tokens.merchant, { status: 'Preparing' })).status,
        200
      );
      assert.equal(
        (await requestJson(`/orders/${orderId}/status`, 'PUT', tokens.merchant, { status: 'Ready' })).status,
        200
      );
      const compRes = await requestJson(`/orders/${orderId}/status`, 'PUT', tokens.superAdmin, {
        status: 'Completed',
        adminOverride: true,
        reason: 'Verified pickup handover for loyalty verification',
      });
      assert.equal(compRes.status, 200);
      return compRes.body.data;
    };

    // =========================================================================
    // 1. Authorization & Participation Isolation (SuperAdmin vs Merchant vs Customer)
    // =========================================================================
    for (const [label, tok] of [
      ['customer', tokens.custA],
      ['merchant', tokens.merchant],
      ['regular admin', tokens.regAdmin],
    ] as const) {
      assert.equal(
        (await requestJson('/admin/superadmin/loyalty/dashboard', 'GET', tok)).status,
        403,
        `${label} must receive 403 on SuperAdmin loyalty dashboard`
      );
      assert.equal(
        (await requestJson('/admin/superadmin/loyalty/config', 'PUT', tok, { enabled: false })).status,
        403,
        `${label} must receive 403 on SuperAdmin loyalty config update`
      );
    }

    // Merchant cannot access customer loyalty endpoints or hold customer balance
    assert.equal((await requestJson('/loyalty/summary', 'GET', tokens.merchant)).status, 403);
    assert.equal((await requestJson('/loyalty/summary', 'GET')).status, 401);

    // =========================================================================
    // 2. SuperAdmin Configures Rules & Tiers, Verified Points Earn & No Unpaid/Cancelled Earn
    // =========================================================================
    const cfgUpdateRes = await requestJson('/admin/superadmin/loyalty/config', 'PUT', tokens.superAdmin, {
      enabled: true,
      pointsPerAmount: 1,
      amountStep: 100,
      minOrderAmountForPoints: 100,
      pointsToInrRate: 1,
      minRedemptionPoints: 50,
      pointsExpiryDays: 365,
      expiryReminderDays: 14,
      reversePointsOnRefundOrCancel: true,
      clawbackShortfallPolicy: 'clamp_zero',
      tierDowngradePolicy: 'rolling_window_step_down',
      tiers: [
        { key: 'bronze', name: 'Bronze', minQualifyingPoints: 0, minQualifyingSpend: 0, bonusEarnMultiplier: 1.0 },
        { key: 'silver', name: 'Silver', minQualifyingPoints: 20, minQualifyingSpend: 2000, bonusEarnMultiplier: 1.5 },
        { key: 'gold', name: 'Gold', minQualifyingPoints: 60, minQualifyingSpend: 6000, bonusEarnMultiplier: 2.0 },
        { key: 'platinum', name: 'Platinum', minQualifyingPoints: 150, minQualifyingSpend: 15000, bonusEarnMultiplier: 2.5 },
      ],
    });
    assert.equal(cfgUpdateRes.status, 200);

    // Place unpaid pay_at_store pickup order (₹1,000), mark Completed BEFORE collecting payment -> 0 pts
    const unpaidOrdRes = await requestJson('/orders', 'POST', tokens.custA, {
      businessId: String(biz._id),
      items: [{ productId: String(prodCoffeeBox._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '9800001001',
    });
    assert.equal(unpaidOrdRes.status, 201);
    const unpaidOrdId = String(unpaidOrdRes.body.data._id);
    await advanceAndCompletePickupOrder(unpaidOrdId);

    const sumUnpaid = await requestJson('/loyalty/summary', 'GET', tokens.custA);
    assert.equal(sumUnpaid.status, 200);
    assert.equal(sumUnpaid.body.data.account.availablePoints, 0, 'Unpaid completed order must NOT award points');

    // Place another order and cancel it -> 0 pts
    const cancelOrdRes = await requestJson('/orders', 'POST', tokens.custA, {
      businessId: String(biz._id),
      items: [{ productId: String(prodCoffeeBox._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '9800001001',
    });
    assert.equal(cancelOrdRes.status, 201);
    assert.equal(
      (await requestJson(`/orders/${cancelOrdRes.body.data._id}/cancel`, 'POST', tokens.custA)).status,
      200
    );
    assert.equal((await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean())!.availablePoints, 0);

    // Now confirm payment collected on unpaidOrdId -> earns 10 pts (₹1,000 / 100 * 1.0x)
    const payCollectRes = await requestJson(`/orders/${unpaidOrdId}/payment`, 'PUT', tokens.merchant, {
      paymentStatus: 'paid',
      confirmed: true,
      collectedAmount: 1000,
    });
    assert.equal(payCollectRes.status, 200);

    const sumAfter1 = await requestJson('/loyalty/summary', 'GET', tokens.custA);
    assert.equal(sumAfter1.body.data.account.availablePoints, 10);
    assert.equal(sumAfter1.body.data.account.currentTier, 'bronze');

    // Duplicate retry of post-order processing MUST NOT double-credit points!
    const freshOrd1 = await Order.findById(unpaidOrdId);
    await processOrderLoyaltyAndReferralOnStateChange({ order: freshOrd1 });
    assert.equal((await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean())!.availablePoints, 10);

    // =========================================================================
    // 3. Tier Upgrades, Multiplier Earnings & Refund Clamped Reversal + Downgrade
    // =========================================================================
    // Order 2: Online paid Celebration Cake (₹2,500) -> completes & upgrades Bronze -> Silver (25 + 10 = 35 >= 20 pts)!
    const ord2Res = await requestJson('/orders', 'POST', tokens.custA, {
      businessId: String(biz._id),
      items: [{ productId: String(prodCake._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'online',
      phone: '9800001001',
    });
    assert.equal(ord2Res.status, 201);
    const ord2Id = String(ord2Res.body.data._id);
    await requestJson(`/payments/orders/${ord2Id}/session`, 'POST', tokens.custA, {});
    const mockPay2 = await requestJson(`/payments/orders/${ord2Id}/mock-complete`, 'POST', tokens.custA, {
      outcome: 'successful',
      method: 'upi',
    });
    assert.equal(mockPay2.status, 200);
    await advanceAndCompletePickupOrder(ord2Id);

    const sumAfter2 = await requestJson('/loyalty/summary', 'GET', tokens.custA);
    assert.equal(sumAfter2.body.data.account.availablePoints, 35);
    assert.equal(sumAfter2.body.data.account.currentTier, 'silver', 'Must auto-upgrade to Silver at >= 20 pts');

    // Verify customer received loyalty_tier_upgraded notification
    const tierUpNotif = await Notification.findOne({
      user: String(custA._id),
      eventType: 'loyalty_tier_upgraded',
    }).lean();
    assert.ok(tierUpNotif, 'Customer must receive tier upgrade notification');

    // =========================================================================
    // 4. Rewards Catalog, Insufficient Balance, Concurrent 1-Per-Cust Guard & Personal Voucher Isolation
    // =========================================================================
    // Create a Silver+ 1-per-customer Special Reward (costs 20 pts -> ₹100 fixed discount)
    const createRewardRes = await requestJson('/admin/superadmin/loyalty/rewards', 'POST', tokens.superAdmin, {
      title: 'Silver VIP ₹100 Voucher',
      description: 'Exclusive one-time reward for Silver+ members',
      rewardType: 'special_reward',
      pointsRequired: 20,
      rewardValue: 100,
      discountType: 'fixed',
      minimumOrder: 200,
      maxRedemptionsPerCustomer: 1,
      minTierRequired: 'silver',
      isActive: true,
    });
    assert.equal(createRewardRes.status, 201);
    const vipReward = createRewardRes.body.data;

    // Customer with 0 points gets 400 INSUFFICIENT_POINTS on regular 50-pt voucher conversion
    const lowBalRes = await requestJson('/loyalty/redeem-points', 'POST', tokens.custOther, {
      pointsToRedeem: 50,
    });
    assert.equal(lowBalRes.status, 400);
    assert.equal(lowBalRes.body.code, 'INSUFFICIENT_POINTS');

    // Fire 3 concurrent redemptions of the 1-per-customer vipReward for custA -> strictly 1 succeeds!
    const [red1, red2, red3] = await Promise.all([
      requestJson('/loyalty/redeem', 'POST', tokens.custA, { rewardId: vipReward._id }),
      requestJson('/loyalty/redeem', 'POST', tokens.custA, { rewardId: vipReward._id }),
      requestJson('/loyalty/redeem', 'POST', tokens.custA, { rewardId: vipReward._id }),
    ]);
    const redWins = [red1, red2, red3].filter((r) => r.status === 201);
    const redFails = [red1, red2, red3].filter((r) => r.status === 400);
    assert.equal(redWins.length, 1, `Expected strictly 1 concurrent redemption win, got ${redWins.length}`);
    assert.equal(redFails.length, 2);
    const vipCouponCode = redWins[0].body.data.couponCode;
    assert.equal((await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean())!.availablePoints, 15);

    // custOther CANNOT steal/apply custA's personal LYL voucher!
    const stealVoucherRes = await requestJson('/offers/validate', 'POST', tokens.custOther, {
      businessId: String(biz._id),
      couponCode: vipCouponCode,
      items: [{ productId: String(prodCoffeeBox._id), quantity: 1 }],
    });
    assert.equal(stealVoucherRes.status, 403);
    assert.equal(stealVoucherRes.body.code, 'COUPON_RESTRICTED_TO_OWNER');

    // Owner custA CAN apply their LYL voucher at checkout (₹1,000 - ₹100 = ₹900), then cancel restores voucher!
    const voucherOrderRes = await requestJson('/orders', 'POST', tokens.custA, {
      businessId: String(biz._id),
      items: [{ productId: String(prodCoffeeBox._id), quantity: 1 }],
      deliveryType: 'pickup',
      couponCode: vipCouponCode,
      phone: '9800001001',
    });
    assert.equal(voucherOrderRes.status, 201);
    assert.equal(voucherOrderRes.body.data.discount, 100);
    assert.equal(voucherOrderRes.body.data.totalAmount, 900);
    assert.equal(
      (await LoyaltyRedemption.findOne({ couponCode: vipCouponCode }).lean())!.status,
      'used'
    );
    assert.equal(
      (await requestJson(`/orders/${voucherOrderRes.body.data._id}/cancel`, 'POST', tokens.custA)).status,
      200
    );
    assert.equal(
      (await LoyaltyRedemption.findOne({ couponCode: vipCouponCode }).lean())!.status,
      'active',
      'Cancelled order using restorable personal loyalty voucher must reactivate LoyaltyRedemption'
    );

    // Verified Full Refund on Order 2 (25 pts earned, balance currently 15 pts):
    // Under clawbackShortfallPolicy='clamp_zero', balance clamps cleanly to 0 without going negative & tier drops back to Bronze!
    await applyVerifiedGatewayRefundSettlement({
      orderId: ord2Id,
      providerRefundRef: `rfnd_loyalty_ord2_${runId}`,
      amountPaise: 2500 * 100,
      actorId: String(superAdmin._id),
      actorRole: 'superadmin',
      completedStatus: 'Processed',
      source: 'gateway_webhook',
      eventId: `evt_rfnd_${runId}`,
      note: 'Full refund clawback test',
    });
    const accAfterRefund: any = await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean();
    assert.equal(accAfterRefund.availablePoints, 0, 'Clawback shortfall policy clamp_zero must prevent negative balance');
    assert.equal(accAfterRefund.currentTier, 'bronze', 'Rolling window downgrade policy must step tier back to Bronze after full refund');

    // =========================================================================
    // 5. Points Expiry Enforcement & Expiring-Soon Reminder Notification
    // =========================================================================
    await LoyaltyTransaction.create({
      customer: String(custOther._id),
      type: 'admin_credit',
      pointsDelta: 40,
      remainingPoints: 40,
      balanceAfter: 40,
      status: 'completed',
      source: 'superadmin',
      expiresAt: new Date(Date.now() - 86400000), // already expired!
      reason: 'Seed expired points batch',
      idempotencyKey: `seed_exp_${runId}`,
    });
    await LoyaltyTransaction.create({
      customer: String(custOther._id),
      type: 'admin_credit',
      pointsDelta: 25,
      remainingPoints: 25,
      balanceAfter: 65,
      status: 'completed',
      source: 'superadmin',
      expiresAt: new Date(Date.now() + 5 * 86400000), // expires in 5 days (<14 reminder window)
      reason: 'Seed soon-to-expire batch',
      idempotencyKey: `seed_soon_${runId}`,
    });
    await LoyaltyAccount.findOneAndUpdate(
      { customer: String(custOther._id) },
      { $setOnInsert: { referralCode: `REF-BOB-${runId}` }, $set: { availablePoints: 65 } },
      { upsert: true }
    );

    const custOtherSumRes = await requestJson('/loyalty/summary', 'GET', tokens.custOther);
    assert.equal(custOtherSumRes.status, 200);
    assert.equal(custOtherSumRes.body.data.account.availablePoints, 25, 'Expired batch (40 pts) must be deducted cleanly');
    assert.equal(custOtherSumRes.body.data.expiry.pointsExpiringSoon, 25);
    assert.ok(
      await Notification.findOne({
        user: String(custOther._id),
        eventType: 'loyalty_points_expiring_soon',
      }).lean(),
      'Customer must receive expiring soon reminder'
    );

    // =========================================================================
    // 6. Referral Validation, Anti-Self-Referral, Fraud Flags, Qualification & Reversal
    // =========================================================================
    const custARefRes = await requestJson('/loyalty/referrals', 'GET', tokens.custA);
    assert.equal(custARefRes.status, 200);
    const refCodeA = custARefRes.body.data.referralCode;
    assert.match(refCodeA, /^REF-/);

    // Self-referral via +alias email, own auth session, or same phone MUST fail at /auth/register & /loyalty/referral/validate
    const selfValAlias = await requestJson(
      `/loyalty/referral/validate?code=${encodeURIComponent(refCodeA)}&email=${encodeURIComponent(`alice_${runId}+hack@test.local`)}`,
      'GET'
    );
    assert.equal(selfValAlias.status, 400);
    assert.equal(selfValAlias.body.code, 'SELF_REFERRAL_NOT_ALLOWED');

    const selfValOwnSession = await requestJson(
      `/loyalty/referral/validate?code=${encodeURIComponent(refCodeA)}`,
      'GET',
      tokens.custA
    );
    assert.equal(selfValOwnSession.status, 400);
    assert.equal(selfValOwnSession.body.code, 'SELF_REFERRAL_NOT_ALLOWED');

    const selfRegPhone = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Alice Clone',
      email: `alice_clone_${runId}@test.local`,
      phone: '9800001001',
      password: 'Password123!',
      role: 'customer',
      referralCode: refCodeA,
    });
    assert.equal(selfRegPhone.status, 400);
    assert.equal(selfRegPhone.body.code, 'SELF_REFERRAL_NOT_ALLOWED');

    // Merchant registration cannot claim customer referrals
    const merchRefAttempt = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Greedy Shop',
      email: `greedy_shop_${runId}@test.local`,
      phone: '9800009991',
      password: 'Password123!',
      role: 'business_owner',
      referralCode: refCodeA,
    });
    assert.equal(merchRefAttempt.status, 400);
    assert.equal(merchRefAttempt.body.code, 'REFERRAL_CUSTOMER_ONLY');

    // Configure suspiciousDailyReferralThreshold = 2 & referral rewards: 150 referrer, 100 referee, minOrder ₹200
    assert.equal(
      (
        await requestJson('/admin/superadmin/loyalty/referral-config', 'PUT', tokens.superAdmin, {
          enabled: true,
          referrerRewardPoints: 150,
          refereeRewardPoints: 100,
          minQualifyingOrderAmount: 200,
          suspiciousDailyReferralThreshold: 2,
          reverseOnQualifyingOrderRefund: true,
        })
      ).status,
      200
    );

    // Register Customer C with refCodeA -> succeeds, status=pending, 0 points on registration alone!
    const regCustC = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Charlie Invitee',
      email: `charlie_${runId}@test.local`,
      phone: '9800002001',
      password: 'Password123!',
      role: 'customer',
      referralCode: refCodeA,
    });
    assert.equal(regCustC.status, 201);
    const custCId = String(regCustC.body.data.user._id);
    const custCToken = regCustC.body.data.token;

    assert.equal((await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean())!.availablePoints, 0);
    assert.equal((await LoyaltyAccount.findOne({ customer: custCId }).lean())!.availablePoints, 0);
    const refRecordC: any = await ReferralRecord.findOne({ referredCustomer: custCId }).lean();
    assert.ok(refRecordC && refRecordC.status === 'pending');

    // Register 2 more friends rapidly so 3rd triggers 'high_24h_velocity' flag without blocking signup
    const regCustD = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Dia Friend',
      email: `dia_${runId}@test.local`,
      phone: '9800002002',
      password: 'Password123!',
      role: 'customer',
      referralCode: refCodeA,
    });
    assert.equal(regCustD.status, 201);

    const regCustE = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Eshan Velocity',
      email: `eshan_${runId}@test.local`,
      phone: '9800002003',
      password: 'Password123!',
      role: 'customer',
      referralCode: refCodeA,
    });
    assert.equal(regCustE.status, 201);
    const flaggedRefE: any = await ReferralRecord.findOne({
      referredCustomer: String(regCustE.body.data.user._id),
    }).lean();
    assert.equal(flaggedRefE.isFlaggedForReview, true);
    assert.ok(flaggedRefE.suspiciousFlags.includes('high_24h_velocity'));

    // SuperAdmin reviews flagged queue cleanly (clear)
    const flaggedQueueRes = await requestJson('/admin/superadmin/referrals?flaggedOnly=true', 'GET', tokens.superAdmin);
    assert.equal(flaggedQueueRes.status, 200);
    assert.ok(flaggedQueueRes.body.data.referrals.some((r: any) => String(r._id) === String(flaggedRefE._id)));
    assert.equal(
      (
        await requestJson(`/admin/superadmin/referrals/${flaggedRefE._id}/review`, 'PATCH', tokens.superAdmin, {
          decision: 'clear',
          reason: 'Verified university campus referral event',
        })
      ).status,
      200
    );

    // Charlie completes qualifying first paid order (₹1,000 >= ₹200 min) -> Referrer (+150) & Referee (+100 + 10 order pts) credited once!
    const charlieOrdRes = await requestJson('/orders', 'POST', custCToken, {
      businessId: String(biz._id),
      items: [{ productId: String(prodCoffeeBox._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'online',
      phone: '9800002001',
    });
    assert.equal(charlieOrdRes.status, 201);
    const charlieOrdId = String(charlieOrdRes.body.data._id);
    await requestJson(`/payments/orders/${charlieOrdId}/session`, 'POST', custCToken, {});
    assert.equal(
      (
        await requestJson(`/payments/orders/${charlieOrdId}/mock-complete`, 'POST', custCToken, {
          outcome: 'successful',
          method: 'upi',
        })
      ).status,
      200
    );
    await advanceAndCompletePickupOrder(charlieOrdId);

    // Race concurrent replay triggers on Charlie's order -> no double reward!
    const charlieOrderDoc = await Order.findById(charlieOrdId);
    await Promise.all([
      processOrderLoyaltyAndReferralOnStateChange({ order: charlieOrderDoc }),
      processOrderLoyaltyAndReferralOnStateChange({ order: charlieOrderDoc }),
    ]);

    const refCRewarded: any = await ReferralRecord.findById(refRecordC._id).lean();
    assert.equal(refCRewarded.status, 'rewarded');
    assert.equal((await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean())!.availablePoints, 150);
    assert.equal((await LoyaltyAccount.findOne({ customer: custCId }).lean())!.availablePoints, 110); // 10 order + 100 referral welcome

    // Cancel / Full Refund Charlie's qualifying order -> referral reverses idempotently!
    await applyVerifiedGatewayRefundSettlement({
      orderId: charlieOrdId,
      providerRefundRef: `rfnd_charlie_${runId}`,
      amountPaise: 1000 * 100,
      actorId: String(superAdmin._id),
      actorRole: 'superadmin',
      completedStatus: 'Processed',
      source: 'gateway_webhook',
      eventId: `evt_charlie_${runId}`,
      note: 'Qualifying referral order refunded in full',
    });
    assert.equal((await ReferralRecord.findById(refRecordC._id).lean())!.status, 'reversed');
    assert.equal((await LoyaltyAccount.findOne({ customer: String(custA._id) }).lean())!.availablePoints, 0);
    assert.equal((await LoyaltyAccount.findOne({ customer: custCId }).lean())!.availablePoints, 0);

    // =========================================================================
    // 7. SuperAdmin Manual Point Adjustment Audit + Referral Validation Rate Limit
    // =========================================================================
    const badAdjRes = await requestJson(
      `/admin/superadmin/loyalty/customers/${custCId}/adjust`,
      'POST',
      tokens.superAdmin,
      { action: 'credit', points: 75, reason: 'ok' }
    );
    assert.equal(badAdjRes.status, 400);
    assert.equal(badAdjRes.body.code, 'REASON_REQUIRED');

    const goodAdjRes = await requestJson(
      `/admin/superadmin/loyalty/customers/${custCId}/adjust`,
      'POST',
      tokens.superAdmin,
      { action: 'credit', points: 75, reason: 'Goodwill loyalty credit after order refund' }
    );
    assert.equal(goodAdjRes.status, 200);
    assert.equal(goodAdjRes.body.data.account.availablePoints, 75);

    clearLoyaltyRateLimitsForTesting();
    let got429 = false;
    for (let i = 0; i < 30; i++) {
      const r = await requestJson(`/loyalty/referral/validate?code=NONEXISTENT`, 'GET', tokens.custOther);
      if (r.status === 429) {
        got429 = true;
        assert.equal(r.body.code, 'LOYALTY_RATE_LIMITED');
        break;
      }
    }
    assert.equal(got429, true, 'Rapid referral validation requests must trigger 429 rate limit');

    console.log('ALL LOYALTY & REFERRALS INTEGRATION TESTS PASSED!');
  } finally {
    clearLoyaltyRateLimitsForTesting();
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    clearPaymentProviderCacheForTesting();

    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      try {
        await mongoose.connection.dropDatabase();
      } catch {
        // ignore cleanup error
      }
      await mongoose.disconnect();
    }
  }
}

runLoyaltyReferralsTests().catch((err) => {
  console.error('LOYALTY & REFERRALS TEST FAILED:', err);
  process.exit(1);
});
