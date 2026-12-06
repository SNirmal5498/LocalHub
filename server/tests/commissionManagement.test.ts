import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Category,
  CommissionRecord,
  Notification,
  Order,
  PaymentWebhookEvent,
  PlatformSetting,
  Product,
  Settlement,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import earningsRoutes from '../routes/earnings.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';

function signWebhookHmac(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

async function runCommissionManagementTests() {
  const runId = `COMM-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    settlements: [] as string[],
    eventIds: [] as string[],
  };

  let originalGlobalSettings: any = null;
  let server: http.Server | null = null;
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_ENV: process.env.PAYMENT_GATEWAY_ENV,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
  };

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      Settlement.init(),
      CommissionRecord.init(),
      PlatformSetting.init(),
      PaymentWebhookEvent.init(),
      AuditLog.init(),
    ]);

    const webhookSecret = `whsec_${runId}`;
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_ENV = 'test';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_mock_key';
    process.env.PAYMENT_GATEWAY_SECRET = 'rzp_test_mock_secret';
    process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
    clearPaymentProviderCacheForTesting();

    originalGlobalSettings = await PlatformSetting.findOne({ key: 'global' }).lean();
    await PlatformSetting.findOneAndUpdate(
      { key: 'global' },
      {
        $set: {
          commissionEnabled: true,
          defaultCommissionRate: null,
          commissionBasis: 'order_total',
          commissionCurrency: 'INR',
          commissionRoundingMode: 'half_up',
          commissionRefundPolicy: 'proportional_reversal',
          commissionEffectiveFrom: null,
          scheduledCommissionConfig: null,
          razorpayRouteEnabled: false,
          payoutProviderConfigured: false,
          payoutProviderName: '',
          commissionConfigHistory: [],
        },
        $setOnInsert: { key: 'global' },
      },
      { upsert: true }
    );

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin' | 'superadmin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9988776655',
        password: 'hashed-test-password',
        role,
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign({ id: String(user._id), email: user.email, role: user.role }, getJwtSecret(), {
        expiresIn: '1h',
      });
      return { user, token };
    };

    const [customer, merchant1, merchant2, merchant3, admin, superAdmin] = await Promise.all([
      makeUser('Comm Customer', 'customer'),
      makeUser('Comm Merchant One', 'owner'),
      makeUser('Comm Merchant Two', 'owner'),
      makeUser('Comm Merchant Three', 'owner'),
      makeUser('Comm Admin', 'admin'),
      makeUser('Comm SuperAdmin', 'superadmin'),
    ]);

    const [catSpecial, catStandard] = await Promise.all([
      Category.create({
        name: `${runId} Electronics`,
        slug: `${runId.toLowerCase()}-electronics`,
        commissionRate: null,
        isActive: true,
      }),
      Category.create({
        name: `${runId} Pantry`,
        slug: `${runId.toLowerCase()}-pantry`,
        commissionRate: null,
        isActive: true,
      }),
    ]);
    createdIds.categories.push(String(catSpecial._id), String(catStandard._id));

    const [bizDefault, bizCategory, bizOverride] = await Promise.all([
      Business.create({
        owner: String(merchant1.user._id),
        name: `${runId} Pantry Mart`,
        slug: `${runId.toLowerCase()}-pantry-mart`,
        category: catStandard.name,
        phone: '9876500001',
        address: '10 Ledger Lane',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        commissionRate: null,
        deliveryConfig: { enforceZones: false, defaultDeliveryFee: 20 },
      }),
      Business.create({
        owner: String(merchant2.user._id),
        name: `${runId} Tech Hub`,
        slug: `${runId.toLowerCase()}-tech-hub`,
        category: catSpecial.name,
        phone: '9876500002',
        address: '20 Silicon Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        commissionRate: null,
        deliveryConfig: { enforceZones: false, defaultDeliveryFee: 20 },
      }),
      Business.create({
        owner: String(merchant3.user._id),
        name: `${runId} VIP Tech Flagship`,
        slug: `${runId.toLowerCase()}-vip-tech`,
        category: catSpecial.name,
        phone: '9876500003',
        address: '30 Flagship Ave',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        commissionRate: null,
        deliveryConfig: { enforceZones: false, defaultDeliveryFee: 20 },
      }),
    ]);
    createdIds.businesses.push(String(bizDefault._id), String(bizCategory._id), String(bizOverride._id));

    const [prod1, prod2, prod3, prodRound] = await Promise.all([
      Product.create({
        business: String(bizDefault._id),
        name: `${runId} Organic Honey`,
        category: catStandard.name,
        price: 100,
        stock: 200,
        sku: `${runId}-HNY`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizCategory._id),
        name: `${runId} USB Dock`,
        category: catSpecial.name,
        price: 200,
        stock: 200,
        sku: `${runId}-USB`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizOverride._id),
        name: `${runId} Smartwatch`,
        category: catSpecial.name,
        price: 400,
        stock: 200,
        sku: `${runId}-WTC`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizDefault._id),
        name: `${runId} Precision Item`,
        category: catStandard.name,
        price: 100.05,
        stock: 200,
        sku: `${runId}-PRC`,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(
      String(prod1._id),
      String(prod2._id),
      String(prod3._id),
      String(prodRound._id)
    );

    const app = express();
    app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
    app.use(
      express.json({
        limit: '10mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/earnings', earningsRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const reqJson = async (path: string, method: string, token?: string, payload?: any) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      return { status: res.status, body };
    };

    const postWebhook = async (rawPayload: string, secret = webhookSecret) => {
      const sig = signWebhookHmac(rawPayload, secret);
      const parsed = JSON.parse(rawPayload);
      const res = await fetch(`${baseUrl}/payments/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': sig,
          ...(parsed?.id ? { 'x-razorpay-event-id': String(parsed.id) } : {}),
        },
        body: rawPayload,
      });
      return { status: res.status, body: await res.json() };
    };

    const placeOrder = async (
      businessId: string,
      productId: string,
      paymentMethod: 'cod' | 'pay_at_store' | 'online',
      deliveryType: 'delivery' | 'pickup' = 'pickup'
    ) => {
      const payload: any = {
        businessId,
        items: [{ productId, quantity: 1 }],
        deliveryType,
        paymentMethod,
        phone: '9988776655',
      };
      if (deliveryType === 'delivery') {
        payload.deliveryAddress = {
          fullName: customer.user.name,
          phone: '9988776655',
          houseNumber: '42',
          street: 'Test Avenue',
          area: 'MG Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
          country: 'India',
        };
      }
      const res = await reqJson('/orders', 'POST', customer.token, payload);
      if (res.body?.data?._id) createdIds.orders.push(String(res.body.data._id));
      return res;
    };

    // =========================================================================
    // [1] RBAC Security & Invalid Config Validation + Unconfigured Baseline
    // =========================================================================
    {
      const unauth = await reqJson('/admin/commissions/config', 'GET');
      assert.equal(unauth.status, 401);

      for (const actorToken of [customer.token, merchant1.token]) {
        const g1 = await reqJson('/admin/commissions/config', 'GET', actorToken);
        assert.equal(g1.status, 403);
        const p1 = await reqJson('/admin/commissions/config', 'PUT', actorToken, { defaultCommissionRate: 12 });
        assert.equal(p1.status, 403);
        const c1 = await reqJson(`/admin/categories/${catSpecial._id}/commission`, 'PUT', actorToken, {
          commissionRate: 12,
        });
        assert.equal(c1.status, 403);
        const d1 = await reqJson('/admin/commissions/dashboard', 'GET', actorToken);
        assert.equal(d1.status, 403);
      }

      // Invalid rate percentages and invalid policy/basis rejected
      for (const badRate of [-1, 100.5, 'not-a-number']) {
        const r = await reqJson('/admin/commissions/config', 'PUT', admin.token, {
          defaultCommissionRate: badRate,
        });
        assert.equal(r.status, 400);
      }
      const badBasis = await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionBasis: 'invalid_basis',
      });
      assert.equal(badBasis.status, 400);
      const badPolicy = await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionRefundPolicy: 'magic_refund',
      });
      assert.equal(badPolicy.status, 400);

      // Unconfigured baseline order must never invent a rate & must record pending_config ledger when paid
      const ordUnconf = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      assert.equal(ordUnconf.status, 201);
      // Customer detail response must never expose internal financialSnapshot
      const custView = await reqJson(`/orders/${ordUnconf.body.data._id}`, 'GET', customer.token);
      assert.equal(custView.status, 200);
      assert.equal(custView.body.data.financialSnapshot, undefined);

      const ordUnconfDb = await Order.findById(ordUnconf.body.data._id).lean();
      assert.equal(ordUnconfDb?.financialSnapshot?.commissionConfigured, false);
      assert.equal(ordUnconfDb?.financialSnapshot?.commissionRatePercent, null);
      assert.equal(ordUnconfDb?.financialSnapshot?.commissionSource, 'unconfigured');
      assert.equal(ordUnconfDb?.financialSnapshot?.platformCommissionAmount, 0);

      // Before payment verification -> ZERO CommissionRecord
      assert.equal(await CommissionRecord.countDocuments({ orderId: String(ordUnconfDb?._id) }), 0);

      // Confirm payment offline -> creates 1 pending_config ledger record with 0 fee
      const payRes = await reqJson(`/orders/${ordUnconf.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `UNCONF-PAY-${runId}`,
      });
      assert.equal(payRes.status, 200);
      const ledgerUnconf = await CommissionRecord.find({ orderId: String(ordUnconfDb?._id) }).lean();
      assert.equal(ledgerUnconf.length, 1);
      assert.equal(ledgerUnconf[0].status, 'pending_config');
      assert.equal(ledgerUnconf[0].platformCommissionAmount, 0);

      console.log('PASS [1]: RBAC protection, invalid config validation, customer hiding, & unconfigured honesty verified');
    }

    // =========================================================================
    // [2] Rule Precedence (Merchant > Category > Default) + Basis + Rounding Modes
    // =========================================================================
    {
      // Platform default = 10%, basis = order_total, rounding = half_up
      const setGlobal = await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 10,
        commissionEnabled: true,
        commissionBasis: 'order_total',
        commissionRoundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
        reason: 'Configure baseline platform default',
      });
      assert.equal(setGlobal.status, 200);
      assert.equal(setGlobal.body.data.config.defaultCommissionRate, 10);

      // Category Electronics override = 15%
      const setCat = await reqJson(`/admin/categories/${catSpecial._id}/commission`, 'PUT', admin.token, {
        commissionRate: 15,
        reason: 'Electronics category rate',
      });
      assert.equal(setCat.status, 200);
      assert.equal(setCat.body.data.commissionRate, 15);

      // Merchant VIP override = 7.5% (same Electronics category -> merchant override wins!)
      const setMerch = await reqJson(`/admin/businesses/${bizOverride._id}/financial-config`, 'PUT', admin.token, {
        commissionRate: 7.5,
        reason: 'VIP partner rate',
      });
      assert.equal(setMerch.status, 200);

      const [oDef, oCat, oMerch] = await Promise.all([
        placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup'),
        placeOrder(String(bizCategory._id), String(prod2._id), 'pay_at_store', 'pickup'),
        placeOrder(String(bizOverride._id), String(prod3._id), 'pay_at_store', 'pickup'),
      ]);
      assert.equal(oDef.status, 201);
      assert.equal(oCat.status, 201);
      assert.equal(oMerch.status, 201);

      const [dDef, dCat, dMerch] = await Promise.all([
        Order.findById(oDef.body.data._id).lean(),
        Order.findById(oCat.body.data._id).lean(),
        Order.findById(oMerch.body.data._id).lean(),
      ]);

      assert.equal(dDef?.financialSnapshot?.commissionSource, 'platform_default');
      assert.equal(dDef?.financialSnapshot?.commissionRatePercent, 10);

      assert.equal(dCat?.financialSnapshot?.commissionSource, 'category_rate');
      assert.equal(dCat?.financialSnapshot?.commissionRatePercent, 15);

      assert.equal(dMerch?.financialSnapshot?.commissionSource, 'business_override');
      assert.equal(dMerch?.financialSnapshot?.commissionRatePercent, 7.5);

      // Test Calculation Bases: product_subtotal_after_discount (excl tax & delivery) vs subtotal_minus_discount_plus_tax
      // bizDefault has defaultDeliveryFee=20; prod1 price=100 -> total includes deliveryFee (and any configured tax)
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionBasis: 'product_subtotal_after_discount',
        defaultCommissionRate: 10,
      });
      const oSubOnly = await placeOrder(String(bizDefault._id), String(prod1._id), 'cod', 'delivery');
      assert.equal(oSubOnly.status, 201, `Delivery order failed: ${JSON.stringify(oSubOnly.body)}`);
      const dSubOnly = await Order.findById(oSubOnly.body.data._id).lean();
      assert.equal(dSubOnly?.subtotal, 100);
      assert.equal(dSubOnly?.deliveryFee, 20);
      assert.equal(dSubOnly?.financialSnapshot?.commissionBaseAmount, 100);
      assert.equal(dSubOnly?.financialSnapshot?.platformCommissionAmount, 10);

      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionBasis: 'subtotal_minus_discount_plus_tax',
        defaultCommissionRate: 10,
      });
      const oSubTax = await placeOrder(String(bizDefault._id), String(prod1._id), 'cod', 'delivery');
      assert.equal(oSubTax.status, 201);
      const dSubTax = await Order.findById(oSubTax.body.data._id).lean();
      const expectedSubPlusTax = Number(dSubTax?.subtotal || 0) - Number(dSubTax?.discount || 0) + Number(dSubTax?.taxAmount || 0);
      assert.equal(dSubTax?.financialSnapshot?.commissionBaseAmount, expectedSubPlusTax);
      assert.equal(
        dSubTax?.financialSnapshot?.platformCommissionAmount,
        Math.round(expectedSubPlusTax * 10) / 100
      );

      // Test Rounding Modes on ₹100.05 (pickup, 0 delivery/tax if subtotal basis = 10005 paise * 10% = 1000.5 paise)
      // half_up -> ₹10.01; floor -> ₹10.00; ceil -> ₹10.01
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionBasis: 'product_subtotal_after_discount',
        commissionRoundingMode: 'floor',
        defaultCommissionRate: 10,
      });
      const oFloor = await placeOrder(String(bizDefault._id), String(prodRound._id), 'pay_at_store', 'pickup');
      const dFloor = await Order.findById(oFloor.body.data._id).lean();
      assert.equal(dFloor?.financialSnapshot?.platformCommissionAmount, 10.0);

      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionRoundingMode: 'ceil',
        defaultCommissionRate: 10,
      });
      const oCeil = await placeOrder(String(bizDefault._id), String(prodRound._id), 'pay_at_store', 'pickup');
      const dCeil = await Order.findById(oCeil.body.data._id).lean();
      assert.equal(dCeil?.financialSnapshot?.platformCommissionAmount, 10.01);

      // Historical snapshot check: update defaultCommissionRate to 25% -> previously placed orders must stay at 10%
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionBasis: 'order_total',
        commissionRoundingMode: 'half_up',
        defaultCommissionRate: 25,
      });
      const dSubOnlyAfter = await Order.findById(oSubOnly.body.data._id).lean();
      assert.equal(dSubOnlyAfter?.financialSnapshot?.commissionRatePercent, 10);
      assert.equal(dSubOnlyAfter?.financialSnapshot?.platformCommissionAmount, 10);

      console.log('PASS [2]: Rule precedence, calculation bases, rounding modes, & snapshot immutability verified');
    }

    // =========================================================================
    // [3] Future Scheduling, Transition, and Commission Disable Toggle
    // =========================================================================
    {
      // Reset live default to 10%, then schedule 18% 1 hour into future
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 10,
        commissionEnabled: true,
        commissionBasis: 'order_total',
        commissionRoundingMode: 'half_up',
      });

      const futureIso = new Date(Date.now() + 3600 * 1000).toISOString();
      const schedRes = await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 18,
        commissionEnabled: true,
        effectiveFrom: futureIso,
        reason: 'Scheduled Q4 rate increase',
      });
      assert.equal(schedRes.status, 200);
      assert.equal(schedRes.body.data.config.defaultCommissionRate, 10);
      assert.equal(schedRes.body.data.config.scheduledCommissionConfig.defaultCommissionRate, 18);

      // Order placed before effectiveFrom STILL gets 10%
      const ordBeforeSched = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      const dbBeforeSched = await Order.findById(ordBeforeSched.body.data._id).lean();
      assert.equal(dbBeforeSched?.financialSnapshot?.commissionRatePercent, 10);

      // Simulate effectiveFrom passing -> automatically promotes 18%
      await PlatformSetting.updateOne(
        { key: 'global' },
        { $set: { 'scheduledCommissionConfig.effectiveFrom': new Date(Date.now() - 5000) } }
      );
      const ordAfterSched = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      const dbAfterSched = await Order.findById(ordAfterSched.body.data._id).lean();
      assert.equal(dbAfterSched?.financialSnapshot?.commissionRatePercent, 18);

      // Disabled toggle -> 0% commission recorded & 'disabled' status
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionEnabled: false,
        reason: 'Promotional commission holiday',
      });
      const ordDisabled = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      const dbDisabled = await Order.findById(ordDisabled.body.data._id).lean();
      assert.equal(dbDisabled?.financialSnapshot?.commissionEnabled, false);
      assert.equal(dbDisabled?.financialSnapshot?.commissionSource, 'disabled');
      assert.equal(dbDisabled?.financialSnapshot?.platformCommissionAmount, 0);

      await reqJson(`/orders/${ordDisabled.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `DIS-PAY-${runId}`,
      });
      const disabledLedger = await CommissionRecord.findOne({ orderId: String(ordDisabled.body.data._id) }).lean();
      assert.equal(disabledLedger?.status, 'disabled');
      assert.equal(disabledLedger?.platformCommissionAmount, 0);

      // Re-enable at clean 10% for subsequent payment & refund tests
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        commissionEnabled: true,
        defaultCommissionRate: 10,
        commissionBasis: 'order_total',
        commissionRoundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
      });

      console.log('PASS [3]: Scheduled future activation and commission disable toggle verified');
    }

    // =========================================================================
    // [4] Verified Online Webhook Capture + Strict Duplicate Idempotency
    // =========================================================================
    let paidOnlineOrderId = '';
    let paidOnlineTotalPaise = 0;
    {
      // Create an online order (pickup)
      const oOnline = await placeOrder(String(bizDefault._id), String(prod1._id), 'online', 'pickup');
      assert.equal(oOnline.status, 201);
      paidOnlineOrderId = String(oOnline.body.data._id);

      // Create payment gateway session
      const sessRes = await reqJson(`/payments/orders/${paidOnlineOrderId}/session`, 'POST', customer.token, {});
      assert.equal(sessRes.status, 200, `Session create failed: ${JSON.stringify(sessRes.body)}`);
      const providerOrderId = sessRes.body.data.providerOrderId;
      paidOnlineTotalPaise = Math.round(Number(oOnline.body.data.totalAmount) * 100);
      const amountPaise = paidOnlineTotalPaise;
      const mockPaymentId = `pay_${runId}_cap1`;

      // Before payment capture -> zero CommissionRecord
      assert.equal(await CommissionRecord.countDocuments({ orderId: paidOnlineOrderId }), 0);

      const whEvent1 = `evt_${runId}_cap1`;
      createdIds.eventIds.push(whEvent1);
      const rawWh1 = JSON.stringify({
        id: whEvent1,
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: mockPaymentId,
              order_id: providerOrderId,
              amount: amountPaise,
              currency: 'INR',
              status: 'captured',
              method: 'upi',
              notes: { localhub_order_id: paidOnlineOrderId },
            },
          },
        },
      });
      const whRes1 = await postWebhook(rawWh1);
      assert.equal(whRes1.status, 200);
      assert.equal(whRes1.body.duplicate, false);

      const ledgerAfter1 = await CommissionRecord.find({ orderId: paidOnlineOrderId, entryType: 'commission' }).lean();
      assert.equal(ledgerAfter1.length, 1);
      assert.equal(ledgerAfter1[0].status, 'recorded');
      assert.equal(ledgerAfter1[0].idempotencyKey, `comm:${paidOnlineOrderId}`);
      assert.equal(ledgerAfter1[0].platformCommissionAmount, Math.round((amountPaise / 100) * 10) / 100);

      // Duplicate webhook with different event ID for same captured payment -> STILL ONLY 1 commission ledger row!
      const whEvent2 = `evt_${runId}_cap_dup`;
      createdIds.eventIds.push(whEvent2);
      const rawWh2 = JSON.stringify({
        id: whEvent2,
        event: 'order.paid',
        payload: {
          payment: {
            entity: {
              id: mockPaymentId,
              order_id: providerOrderId,
              amount: amountPaise,
              currency: 'INR',
              status: 'captured',
              method: 'upi',
            },
          },
        },
      });
      const whRes2 = await postWebhook(rawWh2);
      assert.equal(whRes2.status, 200);
      assert.equal(await CommissionRecord.countDocuments({ orderId: paidOnlineOrderId, entryType: 'commission' }), 1);

      // Failed / pending online orders must NEVER produce commission entries
      const oFailed = await placeOrder(String(bizDefault._id), String(prod1._id), 'online', 'pickup');
      const sessFail = await reqJson(`/payments/orders/${oFailed.body.data._id}/session`, 'POST', customer.token, {});
      assert.equal(sessFail.status, 200);
      const failEvt = `evt_${runId}_fail`;
      createdIds.eventIds.push(failEvt);
      await postWebhook(
        JSON.stringify({
          id: failEvt,
          event: 'payment.failed',
          payload: {
            payment: {
              entity: {
                id: `pay_${runId}_failed`,
                order_id: sessFail.body.data.providerOrderId,
                amount: Math.round(Number(oFailed.body.data.totalAmount) * 100),
                currency: 'INR',
                status: 'failed',
                error_description: 'Insufficient funds',
              },
            },
          },
        })
      );
      assert.equal(await CommissionRecord.countDocuments({ orderId: String(oFailed.body.data._id) }), 0);

      console.log('PASS [4]: Verified webhook payment capture, idempotency, and failed/pending exclusion verified');
    }

    // =========================================================================
    // [5] Refund Commission Adjustments (Proportional, Full-Only, No-Reversal, Pending-Decision)
    // =========================================================================
    {
      // A) Proportional Reversal across partial tranches -> exact sum with immutable original row
      const baseLedgerBefore = await CommissionRecord.findOne({ orderId: paidOnlineOrderId, entryType: 'commission' }).lean();
      const origCommAmt = Number(baseLedgerBefore!.platformCommissionAmount);
      const tranche1Paise = Math.floor(paidOnlineTotalPaise / 2);
      const tranche2Paise = paidOnlineTotalPaise - tranche1Paise;

      // Mark completed so refund-request is eligible -> pending state MUST NOT adjust commission!
      await Order.updateOne({ _id: paidOnlineOrderId }, { $set: { orderStatus: 'Completed' } });
      const reqRefRes = await reqJson(`/orders/${paidOnlineOrderId}/refund-request`, 'POST', customer.token, {
        requestedAmount: tranche1Paise / 100,
        reason: 'Partial return test',
      });
      assert.equal(reqRefRes.status, 201, `Refund request failed: ${JSON.stringify(reqRefRes.body)}`);
      assert.equal(await CommissionRecord.countDocuments({ orderId: paidOnlineOrderId, entryType: 'refund_adjustment' }), 0);

      // Refund 1 via webhook
      const refEvt1 = `evt_${runId}_ref1`;
      createdIds.eventIds.push(refEvt1);
      const rfndId1 = `rfnd_${runId}_1`;
      const mockPayId = baseLedgerBefore!.paymentReference;
      const whRef1 = await postWebhook(
        JSON.stringify({
          id: refEvt1,
          event: 'refund.processed',
          payload: {
            refund: {
              entity: {
                id: rfndId1,
                payment_id: mockPayId,
                amount: tranche1Paise,
                currency: 'INR',
                status: 'processed',
              },
            },
          },
        })
      );
      assert.equal(whRef1.status, 200);

      const adjsAfter1 = await CommissionRecord.find({
        orderId: paidOnlineOrderId,
        entryType: 'refund_adjustment',
      }).lean();
      assert.equal(adjsAfter1.length, 1);
      assert.ok(adjsAfter1[0].platformCommissionAmount < 0);
      // Original commission entry amount MUST stay immutable
      const baseAfter1 = await CommissionRecord.findOne({ orderId: paidOnlineOrderId, entryType: 'commission' }).lean();
      assert.equal(baseAfter1?.platformCommissionAmount, origCommAmt);

      // Replay exact same refund webhook -> idempotent, STILL 1 adjustment record
      await postWebhook(
        JSON.stringify({
          id: refEvt1,
          event: 'refund.processed',
          payload: {
            refund: {
              entity: {
                id: rfndId1,
                payment_id: mockPayId,
                amount: tranche1Paise,
                currency: 'INR',
                status: 'processed',
              },
            },
          },
        })
      );
      assert.equal(
        await CommissionRecord.countDocuments({ orderId: paidOnlineOrderId, entryType: 'refund_adjustment' }),
        1
      );

      // Refund 2 via webhook -> cumulative reversal = exact original commission (net commission = 0)
      const refEvt2 = `evt_${runId}_ref2`;
      createdIds.eventIds.push(refEvt2);
      const rfndId2 = `rfnd_${runId}_2`;
      await postWebhook(
        JSON.stringify({
          id: refEvt2,
          event: 'refund.processed',
          payload: {
            refund: {
              entity: {
                id: rfndId2,
                payment_id: mockPayId,
                amount: tranche2Paise,
                currency: 'INR',
                status: 'processed',
              },
            },
          },
        })
      );
      const allLedgersOnline = await CommissionRecord.find({ orderId: paidOnlineOrderId }).lean();
      assert.equal(allLedgersOnline.length, 3); // 1 commission + 2 refund_adjustment
      const netCommOnline = allLedgersOnline.reduce((s, r) => s + Number(r.platformCommissionAmount || 0), 0);
      assert.equal(Math.round(netCommOnline * 100), 0);

      // B) full_refund_only policy test using offline order
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 10,
        commissionRefundPolicy: 'full_refund_only',
      });
      const oFullOnly = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      const fullOnlyId = String(oFullOnly.body.data._id);
      const fullOnlyTotal = Number(oFullOnly.body.data.totalAmount);
      const foPart1 = Math.floor((fullOnlyTotal * 100) / 2) / 100;
      const foPart2 = Number((fullOnlyTotal - foPart1).toFixed(2));
      const foComm = Math.round(fullOnlyTotal * 10) / 100;

      const foPayRes = await reqJson(`/orders/${fullOnlyId}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `FO-PAY-${runId}`,
      });
      assert.equal(foPayRes.status, 200);
      // Partial refund -> 0 commission reversal under full_refund_only
      const foRefRes1 = await reqJson(`/orders/${fullOnlyId}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'refunded',
        confirmed: true,
        refundAmount: foPart1,
        reference: `FO-REF1-${runId}`,
        reason: 'Partial refund under full_refund_only policy',
      });
      assert.equal(foRefRes1.status, 200, `Partial refund failed: ${JSON.stringify(foRefRes1.body)}`);
      const foAdj1 = await CommissionRecord.findOne({ idempotencyKey: `adj:${fullOnlyId}:FO-REF1-${runId}` }).lean();
      assert.equal(foAdj1?.platformCommissionAmount, 0);

      // Remainder -> reverses full commission
      const foRefRes2 = await reqJson(`/orders/${fullOnlyId}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'refunded',
        confirmed: true,
        refundAmount: foPart2,
        reference: `FO-REF2-${runId}`,
        reason: 'Final refund completing full refund reversal',
      });
      assert.equal(foRefRes2.status, 200);
      const foAdj2 = await CommissionRecord.findOne({ idempotencyKey: `adj:${fullOnlyId}:FO-REF2-${runId}` }).lean();
      assert.equal(foAdj2?.platformCommissionAmount, -foComm);

      // C) no_reversal & pending_decision policies
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 10,
        commissionRefundPolicy: 'no_reversal',
      });
      const oNoRev = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      const nrPay = await reqJson(`/orders/${oNoRev.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `NR-PAY-${runId}`,
      });
      assert.equal(nrPay.status, 200);
      const nrRef = await reqJson(`/orders/${oNoRev.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'refunded',
        confirmed: true,
        reference: `NR-REF-${runId}`,
        reason: 'Refund under no_reversal policy',
      });
      assert.equal(nrRef.status, 200);
      const nrAdj = await CommissionRecord.findOne({ orderId: String(oNoRev.body.data._id), entryType: 'refund_adjustment' }).lean();
      assert.equal(nrAdj?.platformCommissionAmount, 0);

      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 10,
        commissionRefundPolicy: 'pending_decision',
      });
      const oPendDec = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      const pdPay = await reqJson(`/orders/${oPendDec.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `PD-PAY-${runId}`,
      });
      assert.equal(pdPay.status, 200);
      const pdRef = await reqJson(`/orders/${oPendDec.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'refunded',
        confirmed: true,
        reference: `PD-REF-${runId}`,
        reason: 'Refund under pending_decision policy',
      });
      assert.equal(pdRef.status, 200);
      const pdAdj = await CommissionRecord.findOne({ orderId: String(oPendDec.body.data._id), entryType: 'refund_adjustment' }).lean();
      assert.equal(pdAdj?.status, 'pending_decision');
      assert.equal(pdAdj?.platformCommissionAmount, 0);

      console.log('PASS [5]: Proportional, full-only, no-reversal, & pending-decision refund adjustments + idempotency verified');
    }

    // =========================================================================
    // [6] Razorpay Route Flag (No Double-Deduction) & Admin Dashboard Reconciliation
    // =========================================================================
    {
      await reqJson('/admin/settings', 'PUT', superAdmin.token, {
        payoutProviderConfigured: true,
        payoutProviderName: 'Razorpay Route',
        razorpayRouteEnabled: true,
        defaultCommissionRate: 10,
        commissionEnabled: true,
        commissionRefundPolicy: 'proportional_reversal',
      });
      const oRoute = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      await reqJson(`/orders/${oRoute.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `RTE-PAY-${runId}`,
      });
      const routeLedger = await CommissionRecord.findOne({ orderId: String(oRoute.body.data._id), entryType: 'commission' }).lean();
      assert.equal(routeLedger?.providerSettlementMode, 'razorpay_route');
      assert.equal(routeLedger?.status, 'external_route');
      // Platform balance commission is 0 internally so merchant payout is never double-deducted
      assert.equal(routeLedger?.platformCommissionAmount, 0);

      // Reset route mode and place one clean settled order on bizDefault to verify Admin Dashboard KPIs vs Merchant Earnings
      await reqJson('/admin/settings', 'PUT', superAdmin.token, {
        payoutProviderConfigured: false,
        payoutProviderName: '',
        razorpayRouteEnabled: false,
      });
      const oFinalPaid = await placeOrder(String(bizDefault._id), String(prod1._id), 'pay_at_store', 'pickup');
      await Order.updateOne({ _id: oFinalPaid.body.data._id }, { $set: { orderStatus: 'Completed' } });
      await reqJson(`/orders/${oFinalPaid.body.data._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `FIN-PAY-${runId}`,
      });

      // Settle oFinalPaid so dashboard shows settled vs unsettled separation
      const stlRes = await reqJson('/admin/settlements', 'POST', admin.token, {
        businessId: String(bizDefault._id),
        orderIds: [String(oFinalPaid.body.data._id)],
        initialStatus: 'processing',
        payoutReference: `STL-${runId}`,
      });
      assert.equal(stlRes.status, 201, `Settlement failed: ${JSON.stringify(stlRes.body)}`);
      createdIds.settlements.push(String(stlRes.body.data._id));

      const stlCompleteRes = await reqJson(`/admin/settlements/${stlRes.body.data._id}/status`, 'PUT', admin.token, {
        status: 'completed',
        confirmed: true,
        payoutReference: `STL-${runId}`,
        reason: 'Commission dashboard test payout verification',
      });
      assert.equal(stlCompleteRes.status, 200, `Settlement complete failed: ${JSON.stringify(stlCompleteRes.body)}`);

      const dashRes = await reqJson(`/admin/commissions/dashboard?businessId=${bizDefault._id}`, 'GET', admin.token);
      assert.equal(dashRes.status, 200);
      const dash = dashRes.body.data;
      assert.ok(dash.summary.settledPayoutTotal >= 90);
      assert.ok(dash.summary.netPlatformCommissionEarned >= 0);
      assert.equal(dash.byMerchant.length, 1);
      assert.equal(dash.byMerchant[0].businessId, String(bizDefault._id));
      assert.ok(dash.ledgerEntries.length > 0);
      assert.ok(dash.config.history.length > 0);

      // Cross-check merchant ownership security
      const rivalRes = await reqJson(`/earnings/merchant/${bizDefault._id}/summary`, 'GET', merchant2.token);
      assert.equal(rivalRes.status, 403);

      console.log('PASS [6]: Razorpay Route safeguard, Admin Dashboard DB aggregations, & settlement separation verified');
    }

    console.log('\nALL COMMISSION MANAGEMENT TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (prevEnv.PAYMENT_GATEWAY_MODE === undefined) delete process.env.PAYMENT_GATEWAY_MODE;
    else process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    if (prevEnv.PAYMENT_GATEWAY_ENV === undefined) delete process.env.PAYMENT_GATEWAY_ENV;
    else process.env.PAYMENT_GATEWAY_ENV = prevEnv.PAYMENT_GATEWAY_ENV;
    if (prevEnv.PAYMENT_GATEWAY_KEY === undefined) delete process.env.PAYMENT_GATEWAY_KEY;
    else process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    if (prevEnv.PAYMENT_GATEWAY_SECRET === undefined) delete process.env.PAYMENT_GATEWAY_SECRET;
    else process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    if (prevEnv.PAYMENT_WEBHOOK_SECRET === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    if (prevEnv.RAZORPAY_WEBHOOK_SECRET === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevEnv.RAZORPAY_WEBHOOK_SECRET;
    clearPaymentProviderCacheForTesting();

    if (mongoose.connection.readyState === 1) {
      if (originalGlobalSettings) {
        await PlatformSetting.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              commissionEnabled: originalGlobalSettings.commissionEnabled ?? true,
              defaultCommissionRate: originalGlobalSettings.defaultCommissionRate ?? null,
              commissionBasis: originalGlobalSettings.commissionBasis || 'order_total',
              commissionCurrency: originalGlobalSettings.commissionCurrency || 'INR',
              commissionRoundingMode: originalGlobalSettings.commissionRoundingMode || 'half_up',
              commissionRefundPolicy: originalGlobalSettings.commissionRefundPolicy || 'proportional_reversal',
              commissionEffectiveFrom: originalGlobalSettings.commissionEffectiveFrom || null,
              scheduledCommissionConfig: originalGlobalSettings.scheduledCommissionConfig || null,
              razorpayRouteEnabled: Boolean(originalGlobalSettings.razorpayRouteEnabled),
              payoutProviderConfigured: Boolean(originalGlobalSettings.payoutProviderConfigured),
              payoutProviderName: originalGlobalSettings.payoutProviderName || '',
              commissionConfigHistory: originalGlobalSettings.commissionConfigHistory || [],
            },
          }
        );
      } else {
        await PlatformSetting.deleteMany({ key: 'global' });
      }

      if (createdIds.orders.length > 0) {
        await CommissionRecord.deleteMany({ orderId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.eventIds.length > 0) {
        await PaymentWebhookEvent.deleteMany({ eventId: { $in: createdIds.eventIds } });
      }
      if (createdIds.settlements.length > 0) {
        await Settlement.deleteMany({ _id: { $in: createdIds.settlements } });
      }
      if (createdIds.businesses.length > 0) {
        await AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } });
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.categories.length > 0) {
        await AuditLog.deleteMany({ targetId: { $in: createdIds.categories } });
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.users.length > 0) {
        await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runCommissionManagementTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Commission management test failed:', err);
    process.exit(1);
  });
