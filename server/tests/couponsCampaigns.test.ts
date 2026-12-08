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
  Campaign,
  Category,
  Notification,
  Offer,
  OfferRedemption,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import notificationRoutes from '../routes/notification.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import { clearCouponValidationRateLimitsForTesting } from '../services/offer.service.js';
import { createOrderWithInventory } from '../services/order.service.js';
import { applyVerifiedGatewayRefundSettlement } from '../services/payment.service.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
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

async function runCouponsCampaignsTests() {
  const runId = Date.now();
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };

  process.env.PAYMENT_GATEWAY_MODE = 'mock';
  process.env.PAYMENT_GATEWAY_KEY = 'pk_test_mock_coupons';
  process.env.PAYMENT_GATEWAY_SECRET = 'mock_gw_secret_coupons_test';
  process.env.PAYMENT_WEBHOOK_SECRET = 'mock_wh_secret_coupons_test';
  clearPaymentProviderCacheForTesting();
  clearCouponValidationRateLimitsForTesting();

  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_coupons_campaigns_test_${runId}`);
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
      OfferRedemption.init(),
      Campaign.init(),
      Order.init(),
      Notification.init(),
      AuditLog.init(),
      PlatformSetting.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/offers', offerRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/notifications', notificationRoutes);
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
      return { status: res.status, body: json, headers: res.headers };
    };

    const secret = getJwtSecret();
    const passHash = await bcrypt.hash('Test@12345', 8);

    const [
      custOptedOut,
      custOptedIn,
      custOldAccount,
      custNewConcurrentA,
      custNewConcurrentB,
      merchA,
      merchB,
      regularAdmin,
      superAdmin,
    ] = await Promise.all([
      User.create({
        name: 'Riya OptOut',
        email: `cust_out_${runId}@test.local`,
        phone: '9800000001',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Karan OptIn',
        email: `cust_in_${runId}@test.local`,
        phone: '9800000002',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
        notificationPreferences: { promotionalCampaignOptIn: true },
      }),
      User.create({
        name: 'Ananya Veteran',
        email: `cust_old_${runId}@test.local`,
        phone: '9800000003',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Vikram RaceA',
        email: `cust_race_a_${runId}@test.local`,
        phone: '9800000004',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Neha RaceB',
        email: `cust_race_b_${runId}@test.local`,
        phone: '9800000005',
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Merchant Alpha',
        email: `merch_a_${runId}@test.local`,
        phone: '9700000001',
        password: passHash,
        role: 'business_owner',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Merchant Beta',
        email: `merch_b_${runId}@test.local`,
        phone: '9700000002',
        password: passHash,
        role: 'business_owner',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Regular Admin',
        email: `admin_reg_${runId}@test.local`,
        phone: '9700000003',
        password: passHash,
        role: 'admin',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Platform SuperAdmin',
        email: `superadmin_${runId}@test.local`,
        phone: '9700000004',
        password: passHash,
        role: 'superadmin',
        status: 'active',
        isActive: true,
      }),
    ]);

    // Backdate custOldAccount by 45 days so newCustomerWindowDays=7 rejects it cleanly
    await User.collection.updateOne(
      { _id: custOldAccount._id },
      { $set: { createdAt: new Date(Date.now() - 45 * 86400000) } }
    );

    const signToken = (u: any) =>
      jwt.sign({ id: String(u._id), role: u.role, tokenVersion: u.tokenVersion || 0 }, secret, {
        expiresIn: '1h',
      });

    const tokens = {
      custOut: signToken(custOptedOut),
      custIn: signToken(custOptedIn),
      custOld: signToken(custOldAccount),
      custRaceA: signToken(custNewConcurrentA),
      custRaceB: signToken(custNewConcurrentB),
      merchA: signToken(merchA),
      merchB: signToken(merchB),
      regAdmin: signToken(regularAdmin),
      superAdmin: signToken(superAdmin),
    };

    const [catElectronics, catGrocery] = await Promise.all([
      Category.create({ name: `Electronics_${runId}`, slug: `elec-${runId}`, isActive: true }),
      Category.create({ name: `Groceries_${runId}`, slug: `groc-${runId}`, isActive: true }),
    ]);

    const [bizA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchA._id),
        name: 'Alpha Electronics Hub',
        slug: `alpha-hub-${runId}`,
        category: String(catElectronics._id),
        categoryName: catElectronics.name,
        email: `biza_${runId}@test.local`,
        phone: '9700000001',
        address: '101 MG Road',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
        country: 'India',
        status: 'active',
        isActive: true,
        deliveryEnabled: false,
        pickupEnabled: true,
        paymentSettings: { acceptCOD: true, acceptOnline: true },
      }),
      Business.create({
        owner: String(merchB._id),
        name: 'Beta Fresh Mart',
        slug: `beta-mart-${runId}`,
        category: String(catGrocery._id),
        categoryName: catGrocery.name,
        email: `bizb_${runId}@test.local`,
        phone: '9700000002',
        address: '202 Indiranagar',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
        country: 'India',
        status: 'active',
        isActive: true,
        deliveryEnabled: false,
        pickupEnabled: true,
        paymentSettings: { acceptCOD: true, acceptOnline: true },
      }),
    ]);

    const [prodHeadphones, prodApples] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: 'Studio Headphones',
        category: catElectronics.name,
        categoryId: String(catElectronics._id),
        price: 1500,
        stock: 100,
        trackInventory: true,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizB._id),
        name: 'Organic Apples Pack',
        category: catGrocery.name,
        categoryId: String(catGrocery._id),
        price: 500,
        stock: 100,
        trackInventory: true,
        isAvailable: true,
      }),
    ]);

    const pastStart = new Date(Date.now() - 86400000).toISOString();
    const futureEnd = new Date(Date.now() + 7 * 86400000).toISOString();
    const expiredEnd = new Date(Date.now() - 3600000).toISOString();

    // =========================================================================
    // 1. SuperAdmin Campaign CRUD, Lifecycle & RBAC Isolation
    // =========================================================================
    for (const [label, tok] of [
      ['customer', tokens.custOut],
      ['merchant', tokens.merchA],
      ['regular admin', tokens.regAdmin],
    ] as const) {
      const deniedCamp = await requestJson('/admin/superadmin/campaigns', 'GET', tok);
      assert.equal(deniedCamp.status, 403, `${label} must get 403 on superadmin campaigns`);
      const deniedCoup = await requestJson('/admin/superadmin/coupons', 'POST', tok, { title: 'Hacked' });
      assert.equal(deniedCoup.status, 403, `${label} must get 403 on superadmin coupons`);
    }

    const createCampRes = await requestJson('/admin/superadmin/campaigns', 'POST', tokens.superAdmin, {
      title: 'Diwali Mega Festival',
      description: 'Festive marketplace discounts across participating stores',
      campaignType: 'festival_promotion',
      status: 'draft',
      startDate: pastStart,
      endDate: futureEnd,
      scope: 'platform_wide',
      priority: 10,
      highlightBadge: 'FESTIVAL DEAL',
    });
    assert.equal(createCampRes.status, 201);
    const campaign = createCampRes.body.data;
    assert.equal(campaign.status, 'draft');
    assert.equal(campaign.campaignType, 'festival_promotion');

    const activateCampRes = await requestJson(
      `/admin/superadmin/campaigns/${campaign._id}/status`,
      'PATCH',
      tokens.superAdmin,
      { status: 'active' }
    );
    assert.equal(activateCampRes.status, 200);
    assert.equal(activateCampRes.body.data.status, 'active');

    // =========================================================================
    // 2. SuperAdmin Platform & Campaign Coupons + Code Generation + Lifecycle
    // =========================================================================
    const genAdminCodeRes = await requestJson(
      '/admin/superadmin/coupons/generate-code',
      'POST',
      tokens.superAdmin,
      { prefix: 'DIWALI' }
    );
    assert.equal(genAdminCodeRes.status, 200);
    assert.match(genAdminCodeRes.body.data.couponCode, /^DIWALI-[A-Z0-9]{6}$/);

    // Campaign coupon with restoreOnCancel=true, restoreOnFullRefund=true, usageLimit=2, perCustomerLimit=1
    const campCouponRes = await requestJson('/admin/superadmin/coupons', 'POST', tokens.superAdmin, {
      title: 'Diwali 25% Off',
      description: '25% up to ₹300',
      ownershipType: 'campaign',
      campaignId: campaign._id,
      couponCode: 'diwali25',
      discountType: 'percentage',
      discountValue: 25,
      maximumDiscount: 300,
      minimumOrder: 400,
      scope: 'platform_wide',
      startDate: pastStart,
      endDate: futureEnd,
      usageLimit: 2,
      perCustomerLimit: 1,
      restoreOnCancel: true,
      restoreOnFullRefund: true,
    });
    assert.equal(campCouponRes.status, 201);
    const campCoupon = campCouponRes.body.data;
    assert.equal(campCoupon.couponCode, 'DIWALI25');
    assert.equal(campCoupon.ownershipType, 'campaign');
    assert.equal(campCoupon.restoreOnCancel, true);
    assert.equal(campCoupon.restoreOnFullRefund, true);

    // Duplicate active platform/campaign code rejected
    const dupPlatformRes = await requestJson('/admin/superadmin/coupons', 'POST', tokens.superAdmin, {
      title: 'Duplicate Code',
      ownershipType: 'platform',
      couponCode: 'DIWALI25',
      discountType: 'fixed',
      discountValue: 50,
      scope: 'platform_wide',
      startDate: pastStart,
      endDate: futureEnd,
    });
    assert.equal(dupPlatformRes.status, 400);

    // Platform New-Customer + First-Order Coupon (category-scoped to Groceries + 10-day account window)
    const platNewCustRes = await requestJson('/admin/superadmin/coupons', 'POST', tokens.superAdmin, {
      title: 'Welcome New Buyer ₹200 Off',
      ownershipType: 'platform',
      couponCode: 'WELCOME200',
      discountType: 'fixed',
      discountValue: 200,
      scope: 'categories',
      applicableCategories: [catGrocery.name],
      minimumOrder: 300,
      firstOrderOnly: true,
      newCustomerOnly: true,
      newCustomerWindowDays: 10,
      startDate: pastStart,
      endDate: futureEnd,
      restoreOnCancel: false,
    });
    assert.equal(platNewCustRes.status, 201);

    // Expired platform coupon rejected during validation
    await requestJson('/admin/superadmin/coupons', 'POST', tokens.superAdmin, {
      title: 'Expired Flash',
      ownershipType: 'platform',
      couponCode: 'EXPIRED99',
      discountType: 'fixed',
      discountValue: 99,
      scope: 'platform_wide',
      startDate: new Date(Date.now() - 2 * 86400000).toISOString(),
      endDate: expiredEnd,
    });

    // Pausing campaign temporarily blocks Campaign coupon validation, reactivating re-enables it
    assert.equal(
      (
        await requestJson(`/admin/superadmin/campaigns/${campaign._id}/status`, 'PATCH', tokens.superAdmin, {
          status: 'paused',
        })
      ).status,
      200
    );
    const pausedValRes = await requestJson('/offers/validate', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      couponCode: 'DIWALI25',
      items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
    });
    assert.equal(pausedValRes.status, 400);
    assert.equal(
      (
        await requestJson(`/admin/superadmin/campaigns/${campaign._id}/status`, 'PATCH', tokens.superAdmin, {
          status: 'active',
        })
      ).status,
      200
    );

    // =========================================================================
    // 3. Merchant Coupon Ownership Isolation & SuperAdmin Suspension Control
    // =========================================================================
    const genMerchCode = await requestJson('/offers/generate-code', 'POST', tokens.merchA, {
      businessId: String(bizA._id),
      prefix: 'ALPHA',
    });
    assert.equal(genMerchCode.status, 200);
    assert.match(genMerchCode.body.data.couponCode, /^ALPHA-[A-Z0-9]{6}$/);

    // Merchant blocked from creating platform or campaign coupons
    const spoofOwnershipRes = await requestJson('/offers', 'POST', tokens.merchA, {
      businessId: String(bizA._id),
      title: 'Spoofed Platform Coupon',
      ownershipType: 'platform',
      couponCode: 'FAKEPLAT',
      discountType: 'fixed',
      discountValue: 100,
      startDate: pastStart,
      endDate: futureEnd,
    });
    assert.equal(spoofOwnershipRes.status, 403);

    // Create legitimate Merchant A coupon (non-restorable restoreOnCancel: false)
    const merchACoupRes = await requestJson('/offers', 'POST', tokens.merchA, {
      businessId: String(bizA._id),
      title: 'Alpha Store ₹150 Off',
      couponCode: 'ALPHA150',
      discountType: 'fixed',
      discountValue: 150,
      scope: 'storewide',
      startDate: pastStart,
      endDate: futureEnd,
      perCustomerLimit: 1,
      restoreOnCancel: false,
    });
    assert.equal(merchACoupRes.status, 201);
    const merchACoup = merchACoupRes.body.data;
    assert.equal(merchACoup.ownershipType, 'merchant');

    // Merchant B cannot view/modify Merchant A coupon; Merchant A coupon invalid on Store B
    const merchBHack = await requestJson(`/offers/${merchACoup._id}/status`, 'PATCH', tokens.merchB, {
      isActive: false,
    });
    assert.equal(merchBHack.status, 403);

    const crossStoreVal = await requestJson('/offers/validate', 'POST', tokens.custOut, {
      businessId: String(bizB._id),
      couponCode: 'ALPHA150',
      items: [{ productId: String(prodApples._id), quantity: 1 }],
    });
    assert.equal(crossStoreVal.status, 404);

    // SuperAdmin suspends Merchant A coupon -> blocked at validate + Merchant A cannot un-suspend
    const suspendMerchRes = await requestJson(
      `/admin/superadmin/coupons/${merchACoup._id}/suspend`,
      'PATCH',
      tokens.superAdmin,
      { action: 'suspend', reason: 'Misleading promo wording' }
    );
    assert.equal(suspendMerchRes.status, 200);
    assert.equal(suspendMerchRes.body.data.isSuspendedByAdmin, true);

    const suspendedValRes = await requestJson('/offers/validate', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      couponCode: 'ALPHA150',
      items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
    });
    assert.equal(suspendedValRes.status, 400);
    assert.equal(suspendedValRes.body.code, 'COUPON_SUSPENDED');

    const merchUnsuspendAttempt = await requestJson(`/offers/${merchACoup._id}/status`, 'PATCH', tokens.merchA, {
      isActive: true,
    });
    assert.equal(merchUnsuspendAttempt.status, 403);

    // SuperAdmin unsuspends it back
    assert.equal(
      (
        await requestJson(`/admin/superadmin/coupons/${merchACoup._id}/suspend`, 'PATCH', tokens.superAdmin, {
          action: 'unsuspend',
          reason: 'Wording corrected',
        })
      ).status,
      200
    );

    // Merchant sees active marketplace campaigns
    const merchCampRes = await requestJson(
      `/offers/merchant/campaigns?businessId=${String(bizA._id)}`,
      'GET',
      tokens.merchA
    );
    assert.equal(merchCampRes.status, 200);
    assert.equal(
      merchCampRes.body.data.some((c: any) => String(c._id) === String(campaign._id)),
      true
    );

    // =========================================================================
    // 4. Customer Discovery, Validation Rules, Stacking, Tampering & Rate Limiting
    // =========================================================================
    const availRes = await requestJson('/offers/available', 'GET', tokens.custOut);
    assert.equal(availRes.status, 200);
    assert.equal(availRes.body.data.campaigns.length, 1);
    assert.equal(
      availRes.body.data.coupons.some((c: any) => c.couponCode === 'DIWALI25'),
      true
    );
    assert.equal(
      availRes.body.data.coupons.some((c: any) => c.couponCode === 'EXPIRED99'),
      false,
      'Expired coupon must not appear in available coupons'
    );

    // Old customer rejected for WELCOME200 (expired newCustomerWindowDays=10), while new customer accepted
    const oldAcctNewCustVal = await requestJson('/offers/validate', 'POST', tokens.custOld, {
      businessId: String(bizB._id),
      couponCode: 'WELCOME200',
      items: [{ productId: String(prodApples._id), quantity: 1 }],
    });
    assert.equal(oldAcctNewCustVal.status, 400);
    assert.equal(oldAcctNewCustVal.body.code, 'NEW_CUSTOMER_WINDOW_EXPIRED');

    // Category mismatch rejected (WELCOME200 scoped to Groceries, not Electronics)
    const catMismatchVal = await requestJson('/offers/validate', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      couponCode: 'WELCOME200',
      items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
    });
    assert.equal(catMismatchVal.status, 400);

    // Anti-stacking rejection (comma / pipe / array)
    for (const stacked of ['DIWALI25,ALPHA150', 'DIWALI25|ALPHA150', ['DIWALI25', 'ALPHA150']]) {
      const stackRes = await requestJson('/offers/validate', 'POST', tokens.custOut, {
        businessId: String(bizA._id),
        couponCode: stacked,
        items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
      });
      assert.equal(stackRes.status, 400);
      assert.equal(stackRes.body.code, 'COUPON_STACKING_NOT_ALLOWED');
    }

    // Checkout quote ignores spoofed price/totals and caps DIWALI25 (25% of ₹1500 = 375 -> capped at ₹300)
    const quoteRes = await requestJson('/pricing/checkout-quote', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodHeadphones._id), quantity: 1, price: 1 }],
      deliveryType: 'pickup',
      couponCode: 'DIWALI25',
    });
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteRes.body.data.subtotal, 1500);
    assert.equal(quoteRes.body.data.discount, 300);
    assert.equal(quoteRes.body.data.appliedOfferSnapshot.ownershipType, 'campaign');
    assert.equal(String(quoteRes.body.data.appliedOfferSnapshot.campaignId), String(campaign._id));

    // Customer OptOut notification preference defaults false; Customer OptIn is true
    const prefOutRes = await requestJson('/notifications/preferences', 'GET', tokens.custOut);
    assert.equal(prefOutRes.status, 200);
    assert.equal(prefOutRes.body.data.userPreferences.promotionalCampaignOptIn, false);

    // =========================================================================
    // 5. Coupon Application, Tamper Resistance, Transactional Notification & Restore-on-Cancel
    // =========================================================================
    // Place COD order with DIWALI25 (tamper attempt with discount=1499, totalAmount=1 must be ignored)
    const orderDiwaliRes = await requestJson('/orders', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodHeadphones._id), quantity: 1, price: 1 }],
      deliveryType: 'pickup',
      phone: '9800000001',
      couponCode: 'DIWALI25',
      discount: 1499,
      totalAmount: 1,
    });
    assert.equal(orderDiwaliRes.status, 201);
    const diwaliOrder = orderDiwaliRes.body.data;
    assert.equal(diwaliOrder.subtotal, 1500);
    assert.equal(diwaliOrder.discount, 300);
    assert.equal(diwaliOrder.totalAmount, 1200);
    assert.equal(diwaliOrder.couponCode, 'DIWALI25');
    assert.equal(diwaliOrder.appliedOfferSnapshot.ownershipType, 'campaign');
    assert.equal(diwaliOrder.appliedOfferSnapshot.campaignTitle, 'Diwali Mega Festival');

    // Transactional coupon_applied notification delivered even when promotionalCampaignOptIn=false!
    const custOutAppliedNotif = await Notification.findOne({
      user: String(custOptedOut._id),
      eventType: 'coupon_applied',
      relatedOrder: String(diwaliOrder._id),
    }).lean();
    assert.ok(custOutAppliedNotif, 'Customer must receive transactional coupon_applied notification');

    // Once custOut has an order, firstOrderOnly on WELCOME200 blocks them!
    const firstOrderBlocked = await requestJson('/offers/validate', 'POST', tokens.custOut, {
      businessId: String(bizB._id),
      couponCode: 'WELCOME200',
      items: [{ productId: String(prodApples._id), quantity: 1 }],
    });
    assert.equal(firstOrderBlocked.status, 400);
    assert.equal(firstOrderBlocked.body.code, 'FIRST_ORDER_ONLY');

    // Same customer cannot redeem DIWALI25 twice while perCustomerLimit=1 (order still active)
    const secondAttemptSameCust = await requestJson('/orders', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9800000001',
      couponCode: 'DIWALI25',
    });
    assert.equal(secondAttemptSameCust.status, 400);

    // Cancel diwaliOrder (restoreOnCancel: true) -> restores usedCount + frees slot + sends coupon_restored
    const cancelDiwaliRes = await requestJson(`/orders/${diwaliOrder._id}/cancel`, 'POST', tokens.custOut, {
      reason: 'Ordered wrong color',
    });
    assert.equal(cancelDiwaliRes.status, 200);

    const campOfferAfterRestore = await Offer.findById(campCoupon._id).lean();
    assert.equal(campOfferAfterRestore!.usedCount, 0, 'restoreOnCancel=true must decrement usedCount back to 0');
    const restoredRedemption = await OfferRedemption.findOne({ order: diwaliOrder._id }).lean();
    assert.equal(restoredRedemption!.status, 'restored');
    assert.equal(restoredRedemption!.slotIndex, null);
    const dbDiwaliOrder = await Order.findById(diwaliOrder._id).lean();
    assert.equal(dbDiwaliOrder!.couponRestored, true);

    const restoredNotif = await Notification.findOne({
      user: String(custOptedOut._id),
      eventType: 'coupon_restored',
      relatedOrder: String(diwaliOrder._id),
    }).lean();
    assert.ok(restoredNotif, 'Customer must receive transactional coupon_restored notification');

    // Customer can now RE-REDEEM DIWALI25 because restore freed slotIndex!
    const reRedeemRes = await requestJson('/orders', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9800000001',
      couponCode: 'DIWALI25',
    });
    assert.equal(reRedeemRes.status, 201);
    assert.equal((await Offer.findById(campCoupon._id).lean())!.usedCount, 1);

    // Non-restorable coupon (ALPHA150 with restoreOnCancel=false) must NOT restore on cancel!
    const nonRestoreOrderRes = await requestJson('/orders', 'POST', tokens.custOut, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9800000001',
      couponCode: 'ALPHA150',
    });
    assert.equal(nonRestoreOrderRes.status, 201);
    assert.equal(
      (await requestJson(`/orders/${nonRestoreOrderRes.body.data._id}/cancel`, 'POST', tokens.custOut)).status,
      200
    );
    assert.equal(
      (await Offer.findById(merchACoup._id).lean())!.usedCount,
      1,
      'Non-restorable coupon (restoreOnCancel=false) MUST remain consumed after cancellation'
    );

    // =========================================================================
    // 6. Concurrency Enforcement & Failed Persistence Rollback & Verified Refund Restoration
    // =========================================================================
    // DIWALI25 currently has usedCount=1 and usageLimit=2 -> 2 parallel new customers race for the 1 remaining slot!
    const [raceA, raceB] = await Promise.all([
      requestJson('/orders', 'POST', tokens.custRaceA, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9800000004',
        paymentMethod: 'online',
        couponCode: 'DIWALI25',
      }),
      requestJson('/orders', 'POST', tokens.custRaceB, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodHeadphones._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9800000005',
        paymentMethod: 'online',
        couponCode: 'DIWALI25',
      }),
    ]);
    const raceWins = [raceA, raceB].filter((r) => r.status === 201);
    const raceLosses = [raceA, raceB].filter((r) => r.status === 400);
    assert.equal(raceWins.length, 1, `Expected strictly 1 winner for remaining DIWALI25 slot, got ${raceWins.length}`);
    assert.equal(raceLosses.length, 1);
    assert.equal((await Offer.findById(campCoupon._id).lean())!.usedCount, 2);

    // Failed DB persistence rolls back coupon cleanly on a fresh platform coupon
    const rollbackTestRes = await requestJson('/admin/superadmin/coupons', 'POST', tokens.superAdmin, {
      title: 'Rollback Check Coupon',
      ownershipType: 'platform',
      couponCode: 'ROLLBACK50',
      discountType: 'fixed',
      discountValue: 50,
      scope: 'platform_wide',
      startDate: pastStart,
      endDate: futureEnd,
    });
    assert.equal(rollbackTestRes.status, 201);
    await assert.rejects(
      async () => {
        await createOrderWithInventory(
          {
            userId: String(custOptedIn._id),
            userName: custOptedIn.name,
            businessId: String(bizB._id),
            items: [{ productId: String(prodApples._id), quantity: 1 }],
            deliveryType: 'pickup',
            phone: '9800000002',
            couponCode: 'ROLLBACK50',
          },
          {
            persistOrder: async () => {
              throw new Error('Simulated DB write failure');
            },
          }
        );
      },
      /Simulated DB write failure/
    );
    assert.equal((await Offer.findById(rollbackTestRes.body.data._id).lean())!.usedCount, 0);

    // Verified Full Refund on the winning online order (DIWALI25 has restoreOnFullRefund=true):
    const wonOnlineOrder = raceWins[0].body.data;
    const wonCustomerToken = raceA.status === 201 ? tokens.custRaceA : tokens.custRaceB;
    await requestJson(`/payments/orders/${wonOnlineOrder._id}/session`, 'POST', wonCustomerToken, {});
    const paySimRes = await requestJson(
      `/payments/orders/${wonOnlineOrder._id}/mock-complete`,
      'POST',
      wonCustomerToken,
      { outcome: 'successful', method: 'upi' }
    );
    assert.equal(paySimRes.status, 200);
    assert.equal(paySimRes.body.verified, true);

    // Partial refund settlement must NOT restore coupon
    await applyVerifiedGatewayRefundSettlement({
      orderId: String(wonOnlineOrder._id),
      providerRefundRef: `rfnd_partial_${runId}`,
      amountPaise: 200 * 100,
      actorId: String(superAdmin._id),
      actorRole: 'superadmin',
      completedStatus: 'Processed',
      source: 'gateway_webhook',
      eventId: `evt_partial_${runId}`,
      note: 'Partial return settlement',
    });
    assert.equal((await Offer.findById(campCoupon._id).lean())!.usedCount, 2, 'Partial refund must NOT restore coupon');

    // Full verified refund settlement (remaining tranche pushes refundedAmount to totalAmount) restores coupon idempotently
    await applyVerifiedGatewayRefundSettlement({
      orderId: String(wonOnlineOrder._id),
      providerRefundRef: `rfnd_full_${runId}`,
      amountPaise: (wonOnlineOrder.totalAmount - 200) * 100,
      actorId: String(superAdmin._id),
      actorRole: 'superadmin',
      completedStatus: 'Processed',
      source: 'gateway_webhook',
      eventId: `evt_full_${runId}`,
      note: 'Full verified refund settlement',
    });
    assert.equal((await Offer.findById(campCoupon._id).lean())!.usedCount, 1, 'Full refund must restore coupon when restoreOnFullRefund=true');

    // Repeat verified refund settlement with same providerRefundRef must remain idempotent (never decrement below 1)
    const dupSettle = await applyVerifiedGatewayRefundSettlement({
      orderId: String(wonOnlineOrder._id),
      providerRefundRef: `rfnd_full_${runId}`,
      amountPaise: (wonOnlineOrder.totalAmount - 200) * 100,
      actorId: String(superAdmin._id),
      actorRole: 'superadmin',
      completedStatus: 'Processed',
      source: 'gateway_webhook',
      eventId: `evt_full_${runId}`,
      note: 'Duplicate webhook delivery',
    });
    assert.equal(dupSettle.duplicate, true);
    assert.equal((await Offer.findById(campCoupon._id).lean())!.usedCount, 1);

    // =========================================================================
    // 7. Promotional Notifications Opt-In Isolation & Customer Redemption History
    // =========================================================================
    const promoSendRes = await requestJson(
      `/admin/superadmin/campaigns/${campaign._id}/notify`,
      'POST',
      tokens.superAdmin,
      { trigger: 'campaign_launched' }
    );
    assert.equal(promoSendRes.status, 200);
    assert.equal(promoSendRes.body.data.notifiedCount, 1, 'Strictly 1 opted-in customer should receive promo notification');

    assert.equal(
      await Notification.countDocuments({ user: String(custOptedIn._id), type: 'offer', eventType: 'campaign_launched' }),
      1
    );
    assert.equal(
      await Notification.countDocuments({ user: String(custOptedOut._id), eventType: 'campaign_launched' }),
      0,
      'Opted-out customer must NOT receive promotional campaign notifications'
    );

    const custHistoryRes = await requestJson('/offers/my-redemptions', 'GET', tokens.custOut);
    assert.equal(custHistoryRes.status, 200);
    assert.ok(custHistoryRes.body.data.redemptions.length >= 2);

    // =========================================================================
    // 8. Real Aggregated Campaign Analytics, PII Masking & Validation Rate Limiting
    // =========================================================================
    const campDetailRes = await requestJson(`/admin/superadmin/campaigns/${campaign._id}`, 'GET', tokens.superAdmin);
    assert.equal(campDetailRes.status, 200);
    assert.equal(campDetailRes.body.data.performance.couponCount, 1);
    assert.equal(campDetailRes.body.data.performance.totalRedemptions, 1);
    assert.equal(campDetailRes.body.data.performance.totalDiscountGiven, 300);

    const redemptionsAnonRes = await requestJson(
      `/admin/superadmin/coupons/${campCoupon._id}/redemptions`,
      'GET',
      tokens.superAdmin
    );
    assert.equal(redemptionsAnonRes.status, 200);
    assert.ok(redemptionsAnonRes.body.data.redemptions.length >= 1);
    const firstAnon = redemptionsAnonRes.body.data.redemptions[0];
    assert.ok(typeof firstAnon.customerMasked === 'string' && firstAnon.customerMasked.length > 0);
    assert.equal(firstAnon.email, undefined, 'SuperAdmin coupon redemptions must not expose raw email PII');
    assert.equal(firstAnon.phone, undefined, 'SuperAdmin coupon redemptions must not expose raw phone PII');

    // Validation rate limiter test (>30 calls triggers 429)
    clearCouponValidationRateLimitsForTesting();
    let got429 = false;
    for (let i = 0; i < 35; i++) {
      const rlRes = await requestJson('/offers/validate', 'POST', tokens.custIn, {
        businessId: String(bizA._id),
        couponCode: 'NONEXISTENT',
        subtotal: 500,
      });
      if (rlRes.status === 429) {
        got429 = true;
        assert.equal(rlRes.body.code, 'COUPON_VALIDATION_RATE_LIMIT');
        break;
      }
    }
    assert.equal(got429, true, 'Rapid coupon validation brute-forcing must trigger 429 rate limit');

    // Audit log sanity check
    const campAuditCount = await AuditLog.countDocuments({ targetType: 'campaign', targetId: String(campaign._id) });
    assert.ok(campAuditCount >= 3, 'Campaign lifecycle and broadcast actions must write AuditLog entries');

    console.log('ALL COUPONS & CAMPAIGNS MANAGEMENT INTEGRATION TESTS PASSED!');
  } finally {
    clearCouponValidationRateLimitsForTesting();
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

runCouponsCampaignsTests().catch((err) => {
  console.error('COUPONS & CAMPAIGNS TEST FAILED:', err);
  process.exit(1);
});
