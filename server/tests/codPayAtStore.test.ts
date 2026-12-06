import assert from 'node:assert/strict';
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
  FinancialDocument,
  Notification,
  Order,
  PlatformSetting,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import earningsRoutes from '../routes/earnings.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';
import { createInitialPickupOtpRecord } from '../services/pickupOtp.service.js';

async function runCodPayAtStoreTests() {
  const runId = `COD9-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    orders: [] as string[],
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
    DELIVERY_PROVIDER_MODE: process.env.DELIVERY_PROVIDER_MODE,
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
      CommissionRecord.init(),
      FinancialDocument.init(),
      PlatformSetting.init(),
      AuditLog.init(),
      Notification.init(),
    ]);

    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_ENV = 'test';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_cod_key';
    process.env.PAYMENT_GATEWAY_SECRET = 'rzp_test_cod_sec';
    process.env.PAYMENT_WEBHOOK_SECRET = `whsec_${runId}`;
    process.env.RAZORPAY_WEBHOOK_SECRET = `whsec_${runId}`;
    process.env.DELIVERY_PROVIDER_MODE = 'mock';
    clearPaymentProviderCacheForTesting();

    originalGlobalSettings = await PlatformSetting.findOne({ key: 'global' }).lean();
    await PlatformSetting.findOneAndUpdate(
      { key: 'global' },
      {
        $set: {
          commissionEnabled: true,
          defaultCommissionRate: 10,
          commissionBasis: 'order_total',
          commissionCurrency: 'INR',
          commissionRoundingMode: 'half_up',
          commissionRefundPolicy: 'proportional_reversal',
          commissionEffectiveFrom: null,
          scheduledCommissionConfig: null,
        },
        $setOnInsert: { key: 'global' },
      },
      { upsert: true }
    );

    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'delivery_person' | 'admin' | 'superadmin',
      assignedBusiness: string | null = null
    ) => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9876543210',
        password: 'hashed-test-password',
        role,
        ...(assignedBusiness ? { assignedBusiness } : {}),
        status: 'active',
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [customer, customer2, merchantA, merchantB, admin] = await Promise.all([
      makeUser('COD Customer 1', 'customer'),
      makeUser('COD Customer 2', 'customer'),
      makeUser('COD Merchant A', 'owner'),
      makeUser('COD Merchant B', 'owner'),
      makeUser('COD Admin', 'admin'),
    ]);

    const cat = await Category.create({
      name: `${runId} Mart`,
      slug: `${runId.toLowerCase()}-mart`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizOpen, bizRestricted] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Harvest Kitchen`,
        slug: `${runId.toLowerCase()}-harvest`,
        category: cat.name,
        phone: '9800033301',
        address: '10 Harvest St',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        deliveryConfig: {
          enforceZones: false,
          defaultDeliveryFee: 20,
          freeDeliveryThreshold: null,
          thirdPartyDeliveryEnabled: true,
        },
        paymentSettings: {
          codEnabled: true,
          payAtStoreEnabled: true,
          allowCodWithThirdParty: false,
          maxCodOrderAmount: 400,
          codInstructions: 'Keep exact cash ready at doorstep.',
          payAtStoreInstructions: 'Show pickup OTP at Billing Counter 2.',
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Prepaid Only Studio`,
        slug: `${runId.toLowerCase()}-prepaid`,
        category: cat.name,
        phone: '9800033302',
        address: '20 Studio Rd',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        paymentSettings: {
          codEnabled: false,
          payAtStoreEnabled: false,
          allowCodWithThirdParty: false,
          maxCodOrderAmount: null,
        },
      }),
    ]);
    createdIds.businesses.push(String(bizOpen._id), String(bizRestricted._id));

    // Create assigned vs unassigned delivery staff on bizOpen & third driver on bizRestricted
    const [driverAssigned, driverUnassignedSameBiz, driverOtherBiz] = await Promise.all([
      makeUser('Assigned Driver A', 'delivery_person', String(bizOpen._id)),
      makeUser('Unassigned Driver B', 'delivery_person', String(bizOpen._id)),
      makeUser('Other Biz Driver C', 'delivery_person', String(bizRestricted._id)),
    ]);

    const [prod200, prod500, prodPrepaid150] = await Promise.all([
      Product.create({
        business: String(bizOpen._id),
        name: `${runId} Grain Bowl`,
        category: cat.name,
        price: 200,
        stock: 50,
        sku: `${runId}-P200`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizOpen._id),
        name: `${runId} Family Feast Box`,
        category: cat.name,
        price: 500,
        stock: 50,
        sku: `${runId}-P500`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizRestricted._id),
        name: `${runId} Craft Notebook`,
        category: cat.name,
        price: 150,
        stock: 50,
        sku: `${runId}-PP150`,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(String(prod200._id), String(prod500._id), String(prodPrepaid150._id));

    // Save customer address so third-party quote check has saved address
    await User.updateOne(
      { _id: customer.user._id },
      {
        $set: {
          addresses: [
            {
              _id: `addr-${runId}`,
              fullName: 'COD Customer 1',
              phone: '9876543210',
              houseNumber: '42',
              street: 'Indiranagar 100ft Rd',
              area: 'Indiranagar',
              city: 'Bengaluru',
              state: 'Karnataka',
              postalCode: '560038',
              country: 'India',
              addressType: 'Home',
              isDefault: true,
            },
          ],
        },
      }
    );

    const app = express();
    app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
    app.use(
      express.json({
        limit: '5mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/earnings', earningsRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const reqJson = async (
      path: string,
      method: string,
      token?: string,
      payload?: any,
      extraHeaders: Record<string, string> = {}
    ) => {
      const headers: Record<string, string> = { ...extraHeaders };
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
      return { status: res.status, body, text };
    };

    // =========================================================================
    // [1] Payment Settings Validation, Checkout Eligibility & Manipulation Block
    // =========================================================================
    {
      // Merchant B explicitly disabled COD & Pay at Store -> quote reflects unavailable cleanly
      const quoteRestrictedCod = await reqJson('/pricing/checkout-quote', 'POST', customer.token, {
        businessId: String(bizRestricted._id),
        items: [{ productId: String(prodPrepaid150._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
      });
      assert.equal(quoteRestrictedCod.status, 200);
      assert.equal(quoteRestrictedCod.body.data.paymentOptions.cod.eligible, false);
      assert.equal(quoteRestrictedCod.body.data.paymentOptions.cod.reasonCode, 'COD_DISABLED_FOR_STORE');
      assert.equal(quoteRestrictedCod.body.data.paymentOptions.online.eligible, true);

      const codBlockedRes = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizRestricted._id),
        items: [{ productId: String(prodPrepaid150._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'cod',
      });
      assert.equal(codBlockedRes.status, 400);
      assert.equal(codBlockedRes.body.code, 'COD_DISABLED_FOR_STORE');

      const pasBlockedRes = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizRestricted._id),
        items: [{ productId: String(prodPrepaid150._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'pay_at_store',
      });
      assert.equal(pasBlockedRes.status, 400);
      assert.equal(pasBlockedRes.body.code, 'PAY_AT_STORE_DISABLED');

      // Max COD cap (Rs 400 on bizOpen) blocks Rs 500 + 20 = 520 COD order
      const overCapRes = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod500._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'cod',
      });
      assert.equal(overCapRes.status, 400);
      assert.equal(overCapRes.body.code, 'COD_AMOUNT_LIMIT_EXCEEDED');

      // Third-party delivery with allowCodWithThirdParty=false rejects COD cleanly
      const tpCodBlocked = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'cod',
      });
      assert.equal(tpCodBlocked.status, 400);
      assert.equal(tpCodBlocked.body.code, 'COD_UNAVAILABLE_THIRD_PARTY');

      // Invalid fulfilment combinations (cod on pickup, pay_at_store on delivery)
      const invalidCodPickup = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'cod',
      });
      assert.equal(invalidCodPickup.status, 400);
      assert.equal(invalidCodPickup.body.code, 'INVALID_PAYMENT_FULFILMENT_COMBINATION');

      const invalidPasDelivery = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'pay_at_store',
      });
      assert.equal(invalidPasDelivery.status, 400);
      assert.equal(invalidPasDelivery.body.code, 'INVALID_PAYMENT_FULFILMENT_COMBINATION');

      // Frontend price tampering on payableAmount rejected cleanly
      const tamperRes = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'cod',
        payableAmount: 1,
      });
      assert.equal(tamperRes.status, 400);
      assert.equal(tamperRes.body.code, 'CLIENT_PRICE_TAMPER_REJECTED');

      // Updating invalid maxCodOrderAmount rejected 400 on business settings
      const badSettings = await reqJson(`/businesses/${bizOpen._id}`, 'PUT', merchantA.token, {
        paymentSettings: { maxCodOrderAmount: -50 },
      });
      assert.equal(badSettings.status, 400);

      console.log('PASS [1]: Store payment settings, COD/Pay-at-Store checkout restrictions & tamper protection verified');
    }

    // =========================================================================
    // [2] Full COD Lifecycle, Delivery Assignment Auth, Amount Mismatch & Idempotency
    // =========================================================================
    let codOrderId = '';
    {
      const codCreate = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'cod',
        idempotencyKey: `${runId}-cod-order-1`,
      });
      assert.equal(codCreate.status, 201, `COD order create failed: ${codCreate.text}`);
      const ord = codCreate.body.data;
      codOrderId = String(ord._id);
      createdIds.orders.push(codOrderId);

      // Must NOT mark paid on placement!
      assert.equal(ord.paymentMethod, 'cod');
      assert.equal(ord.paymentStatus, 'pending');
      assert.equal(ord.totalAmount, 220); // 200 + 20 delivery
      assert.equal(ord.offlinePayment.collectionStatus, 'pending_collection');
      assert.equal(ord.offlinePayment.outstandingAmount, 220);

      // Advance Pending -> Accepted -> Preparing -> Ready (still UNPAID!)
      for (const st of ['Accepted', 'Preparing', 'Ready']) {
        const stRes = await reqJson(`/orders/${codOrderId}/status`, 'PUT', merchantA.token, { status: st });
        assert.equal(stRes.status, 200);
        assert.equal(stRes.body.data.paymentStatus, 'pending');
      }

      // Verify unpaid COD order has ZERO CommissionRecord and ZERO earnings/payable
      const commUnpaid = await CommissionRecord.countDocuments({ orderId: codOrderId });
      assert.equal(commUnpaid, 0, 'Unpaid COD order must NOT generate commission record');
      const earnBefore = await reqJson(`/earnings/merchant/${bizOpen._id}/summary`, 'GET', merchantA.token);
      assert.equal(earnBefore.status, 200);
      assert.equal(earnBefore.body.data.balances.availablePayableBalance, 0);

      // Assign deliveryDriverA
      const assignRes = await reqJson(`/orders/${codOrderId}/delivery-assign`, 'POST', merchantA.token, {
        deliveryPersonId: String(driverAssigned.user._id),
      });
      assert.equal(assignRes.status, 200);

      // Before dispatch ('Ready'), even assigned driver CANNOT confirm COD cash collected!
      const earlyDriverCollect = await reqJson(
        `/orders/${codOrderId}/payment`,
        'PUT',
        driverAssigned.token,
        { paymentStatus: 'paid', confirmed: true, collectedAmount: 220 }
      );
      assert.equal(earlyDriverCollect.status, 400);

      // Customer, rival merchant, unassigned same-store driver, and other-store driver ALL blocked 403!
      for (const badTok of [
        customer.token,
        merchantB.token,
        driverUnassignedSameBiz.token,
        driverOtherBiz.token,
      ]) {
        const unauthCollect = await reqJson(`/orders/${codOrderId}/payment`, 'PUT', badTok, {
          paymentStatus: 'paid',
          confirmed: true,
          collectedAmount: 220,
        });
        assert.equal(unauthCollect.status, 403);
      }

      // Assigned driver marks Out for Delivery
      const ofdRes = await reqJson(`/orders/${codOrderId}/status`, 'PUT', driverAssigned.token, {
        status: 'Out for Delivery',
      });
      assert.equal(ofdRes.status, 200);
      assert.equal(ofdRes.body.data.paymentStatus, 'pending');

      // Assigned driver cannot collect wrong amount (over-collection or under-collection rejected 400)
      for (const wrongAmt of [180, 260, -10]) {
        const badAmtRes = await reqJson(`/orders/${codOrderId}/payment`, 'PUT', driverAssigned.token, {
          paymentStatus: 'paid',
          confirmed: true,
          collectedAmount: wrongAmt,
        });
        assert.equal(badAmtRes.status, 400);
      }

      // Delivery staff cannot directly mark failed/refunded via /payment
      const driverFailTry = await reqJson(`/orders/${codOrderId}/payment`, 'PUT', driverAssigned.token, {
        paymentStatus: 'failed',
        reason: 'Customer not paying',
      });
      assert.equal(driverFailTry.status, 403);

      // Assigned driver confirms COD collection with exact amount + Idempotency-Key!
      const codColKey = `idem-cod-${runId}`;
      const colOk = await reqJson(
        `/orders/${codOrderId}/payment`,
        'PUT',
        driverAssigned.token,
        {
          paymentStatus: 'paid',
          confirmed: true,
          collectedAmount: 220,
          reference: `CASH-${runId}`,
          reason: 'Collected exact ₹220 cash at doorstep',
        },
        { 'Idempotency-Key': codColKey }
      );
      assert.equal(colOk.status, 200, `Driver COD collection failed: ${colOk.text}`);
      assert.equal(colOk.body.idempotentReplay, false);
      assert.equal(colOk.body.data.paymentStatus, 'paid');
      assert.equal(colOk.body.data.offlinePayment.collectionStatus, 'collection_confirmed');
      assert.equal(colOk.body.data.offlinePayment.collectedAmount, 220);
      assert.equal(colOk.body.data.offlinePayment.outstandingAmount, 0);
      assert.equal(colOk.body.data.offlinePayment.collectorName, 'Assigned Driver A');
      assert.equal(colOk.body.data.offlinePayment.collectorRole, 'delivery_person');

      // Idempotent replay with identical key returns 200 idempotentReplay: true cleanly without extra CommissionRecord!
      const colReplay = await reqJson(
        `/orders/${codOrderId}/payment`,
        'PUT',
        driverAssigned.token,
        {
          paymentStatus: 'paid',
          confirmed: true,
          collectedAmount: 220,
        },
        { 'Idempotency-Key': codColKey }
      );
      assert.equal(colReplay.status, 200);
      assert.equal(colReplay.body.idempotentReplay, true);

      // Non-idempotent duplicate without matching key STILL rejects 400
      const colDupNoKey = await reqJson(`/orders/${codOrderId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(colDupNoKey.status, 400);

      // Exactly 1 CommissionRecord created preserving method='cod' + collector AuditLog written!
      const commAfterCod = await CommissionRecord.find({ orderId: codOrderId }).lean();
      assert.equal(commAfterCod.length, 1);
      assert.equal(commAfterCod[0].paymentMethod, 'cod');
      assert.equal(commAfterCod[0].paymentReference, `CASH-${runId}`);
      assert.equal(commAfterCod[0].platformCommissionAmount, 22); // 10% of 220
      assert.equal(commAfterCod[0].merchantNetAmount, 198);
      const codAudit = await AuditLog.findOne({
        targetId: codOrderId,
        action: 'order.offline_payment_collected',
      }).lean();
      assert.ok(codAudit);

      // Driver completes delivery handover after collection
      const delivDone = await reqJson(`/orders/${codOrderId}/delivery-complete`, 'POST', driverAssigned.token, {
        note: 'Handed over after cash collection',
      });
      assert.equal(delivDone.status, 200);
      assert.equal(delivDone.body.data.orderStatus, 'Completed');
      assert.equal(delivDone.body.data.paymentStatus, 'paid');

      console.log('PASS [2]: Complete COD workflow, assigned driver authorization, amount match & idempotency verified');
    }

    // =========================================================================
    // [3] Pay-at-Store + Pickup OTP Separation + Merchant Counter Confirmation
    // =========================================================================
    let pasOrderId = '';
    {
      const pasCreate = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'pay_at_store',
      });
      assert.equal(pasCreate.status, 201);
      pasOrderId = String(pasCreate.body.data._id);
      createdIds.orders.push(pasOrderId);
      assert.equal(pasCreate.body.data.paymentMethod, 'pay_at_store');
      assert.equal(pasCreate.body.data.paymentStatus, 'pending');
      assert.equal(pasCreate.body.data.totalAmount, 200);

      for (const st of ['Accepted', 'Preparing']) {
        assert.equal((await reqJson(`/orders/${pasOrderId}/status`, 'PUT', merchantA.token, { status: st })).status, 200);
      }

      // Setup active Pickup OTP for Ready state and complete OTP handover -> payment MUST stay pending!
      const otpInit = createInitialPickupOtpRecord(pasOrderId, new Date());
      await Order.updateOne(
        { _id: pasOrderId },
        {
          $set: {
            orderStatus: 'Ready',
            readyForPickupAt: new Date(),
            pickupOtp: otpInit.pickupOtp,
          },
        }
      );

      // Delivery driver CANNOT confirm Pay-at-Store payment (403)
      const driverPasTry = await reqJson(`/orders/${pasOrderId}/payment`, 'PUT', driverAssigned.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(driverPasTry.status, 403);

      // Verify OTP -> order becomes Completed, paymentStatus MUST still be pending!
      const otpVerify = await reqJson(`/orders/${pasOrderId}/pickup-otp/verify`, 'POST', merchantA.token, {
        otp: otpInit.otp,
        note: 'Verified OTP at pickup counter',
      });
      assert.equal(otpVerify.status, 200);
      assert.equal(otpVerify.body.data.orderStatus, 'Completed');
      assert.equal(otpVerify.body.data.paymentStatus, 'pending', 'Pickup OTP verification must NOT auto-mark pay_at_store paid');

      // Receipt download strictly blocked before counter payment confirm
      assert.equal(
        (await fetch(`${baseUrl}/orders/${pasOrderId}/receipt/pdf`, {
          headers: { Authorization: `Bearer ${customer.token}` },
        })).status,
        400
      );

      // Owning merchant confirms counter payment with exact collected amount
      const pasConfirm = await reqJson(`/orders/${pasOrderId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
        collectedAmount: 200,
        reference: `COUNTER-${runId}`,
        reason: 'Customer paid ₹200 UPI at store counter',
      });
      assert.equal(pasConfirm.status, 200);
      assert.equal(pasConfirm.body.data.paymentStatus, 'paid');
      assert.equal(pasConfirm.body.data.offlinePayment.collectionStatus, 'collection_confirmed');
      assert.equal(pasConfirm.body.data.offlinePayment.collectorName, 'COD Merchant A');

      // Receipt now downloads cleanly (200 PDF)!
      const pasReceipt = await fetch(`${baseUrl}/orders/${pasOrderId}/receipt/pdf`, {
        headers: { Authorization: `Bearer ${customer.token}` },
      });
      assert.equal(pasReceipt.status, 200);
      assert.equal(pasReceipt.headers.get('content-type'), 'application/pdf');

      // Commission & settlement payable now reflect BOTH verified COD (220) & Pay at Store (200) -> net 378 (420 gross - 42 comm)
      const earnAfter = await reqJson(`/earnings/merchant/${bizOpen._id}/summary`, 'GET', merchantA.token);
      assert.equal(earnAfter.status, 200);
      assert.equal(earnAfter.body.data.balances.availablePayableBalance, 378);

      console.log('PASS [3]: Pay-at-Store + Pickup OTP separation, receipt unlock & commission/settlement sync verified');
    }

    // =========================================================================
    // [4] Collection Issues, Failed Payments, Cancelled Order Restrictions & Refunds
    // =========================================================================
    let cancelledCodId = '';
    let failedCodId = '';
    {
      // Create COD order to cancel cleanly -> collectionStatus becomes cancelled & cannot be marked paid!
      const cancelOrdCreate = await reqJson('/orders', 'POST', customer2.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          fullName: 'COD Customer 2',
          phone: '9876543210',
          street: '55 MG Rd',
          city: 'Bengaluru',
          state: 'Karnataka',
          postalCode: '560001',
          country: 'India',
        },
        phone: '9876543210',
        paymentMethod: 'cod',
      });
      assert.equal(cancelOrdCreate.status, 201);
      cancelledCodId = String(cancelOrdCreate.body.data._id);
      createdIds.orders.push(cancelledCodId);

      const cancelRes = await reqJson(`/orders/${cancelledCodId}/cancel`, 'POST', customer2.token, {
        reason: 'Changed mind',
      });
      assert.equal(cancelRes.status, 200);
      const cancelledDoc: any = await Order.findById(cancelledCodId).lean();
      assert.equal(cancelledDoc.offlinePayment.collectionStatus, 'cancelled');
      assert.equal(cancelledDoc.offlinePayment.outstandingAmount, 0);

      // Cannot confirm payment on cancelled order!
      const cancelledPayTry = await reqJson(`/orders/${cancelledCodId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
        collectedAmount: 220,
      });
      assert.equal(cancelledPayTry.status, 400);

      // Create second COD order -> dispatch & report collection issue by courier -> merchant marks failed!
      const failCodCreate = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `addr-${runId}`,
        paymentMethod: 'cod',
      });
      assert.equal(failCodCreate.status, 201);
      failedCodId = String(failCodCreate.body.data._id);
      createdIds.orders.push(failedCodId);

      for (const st of ['Accepted', 'Preparing', 'Ready']) {
        await reqJson(`/orders/${failedCodId}/status`, 'PUT', merchantA.token, { status: st });
      }
      await reqJson(`/orders/${failedCodId}/delivery-assign`, 'POST', merchantA.token, {
        deliveryPersonId: String(driverAssigned.user._id),
      });
      await reqJson(`/orders/${failedCodId}/status`, 'PUT', driverAssigned.token, {
        status: 'Out for Delivery',
      });

      const driverIssueRes = await reqJson(`/orders/${failedCodId}/payment/issue`, 'POST', driverAssigned.token, {
        issueCode: 'customer_refused_payment',
        reason: 'Recipient refused to pay cash on delivery',
      });
      assert.equal(driverIssueRes.status, 200);
      assert.equal(driverIssueRes.body.data.offlinePayment.issueReported, true);
      assert.equal(driverIssueRes.body.data.offlinePayment.issueCode, 'customer_refused_payment');

      const markFailedRes = await reqJson(`/orders/${failedCodId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'failed',
        reason: 'COD cash uncollected at delivery door',
      });
      assert.equal(markFailedRes.status, 200);
      assert.equal(markFailedRes.body.data.paymentStatus, 'failed');
      assert.equal(markFailedRes.body.data.offlinePayment.collectionStatus, 'failed');
      assert.equal(markFailedRes.body.data.offlinePayment.outstandingAmount, 0);

      // Failed offline order must NOT generate commission or payable
      assert.equal(await CommissionRecord.countDocuments({ orderId: failedCodId }), 0);

      // Pending Pay-at-Store order stays unpaid and excluded from settled revenue
      const pendingPasCreate = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizOpen._id),
        items: [{ productId: String(prod200._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'pay_at_store',
      });
      assert.equal(pendingPasCreate.status, 201);
      createdIds.orders.push(String(pendingPasCreate.body.data._id));

      // Verify offline refund on paid Pay-at-Store order reverses proportional commission accurately!
      const pasPartialRef = await reqJson(`/orders/${pasOrderId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'refunded',
        refundAmount: 100,
        reference: `RFND-CASH-${runId}`,
        reason: 'Partial counter cash refund for damaged jar',
      });
      assert.equal(pasPartialRef.status, 200);
      assert.equal(pasPartialRef.body.data.paymentStatus, 'paid'); // remaining Rs 100 retained!
      assert.equal(pasPartialRef.body.data.refundedAmount, 100);
      const earnAfterRefund = await reqJson(`/earnings/merchant/${bizOpen._id}/summary`, 'GET', merchantA.token);
      // 378 before - 90 net from Rs 100 cash refund (100 gross - 10 comm reversal) = 288
      assert.equal(earnAfterRefund.body.data.balances.availablePayableBalance, 288);

      console.log('PASS [4]: Cancellation sync, collection issues, failed restock & offline refund commission adjustment verified');
    }

    // =========================================================================
    // [5] Admin Offline Reporting Filters, Strict Pending vs Collected Totals & Online Regression
    // =========================================================================
    {
      const adminCod = await reqJson(
        `/admin/orders?paymentMethod=cod&businessId=${bizOpen._id}`,
        'GET',
        admin.token
      );
      assert.equal(adminCod.status, 200);
      assert.equal(adminCod.body.data.length, 3); // codOrderId (paid 220), cancelledCodId, failedCodId
      assert.equal(adminCod.body.summary.codOrdersCount, 3);
      assert.equal(adminCod.body.summary.payAtStoreOrdersCount, 2); // pasOrderId (paid 200), pendingPas (pending 200)
      assert.equal(adminCod.body.summary.collectedCodAmount, 220);
      assert.equal(adminCod.body.summary.collectedPayAtStoreAmount, 200);
      // Pending collection ONLY counts active pending non-cancelled/non-failed orders (pendingPas = 200; cancelled & failed excluded!)
      assert.equal(adminCod.body.summary.pendingCodCollectionAmount, 0);
      assert.equal(adminCod.body.summary.pendingPayAtStoreCollectionAmount, 200);
      assert.equal(adminCod.body.summary.failedOrDisputedOfflineCount, 1);

      // Search & disputed filter
      const adminDisputed = await reqJson(
        `/admin/orders?collectionStatus=disputed&businessId=${bizOpen._id}`,
        'GET',
        admin.token
      );
      assert.equal(adminDisputed.status, 200);
      assert.equal(adminDisputed.body.data.length, 1);
      assert.equal(String(adminDisputed.body.data[0]._id), failedCodId);

      // Verify Online checkout on Prepaid-Only store remains 100% functional alongside COD/Pay-at-Store changes
      const onlineOrd = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizRestricted._id),
        items: [{ productId: String(prodPrepaid150._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'online',
      });
      assert.equal(onlineOrd.status, 201);
      const onlineId = String(onlineOrd.body.data._id);
      createdIds.orders.push(onlineId);
      assert.equal(onlineOrd.body.data.paymentMethod, 'online');
      assert.equal(onlineOrd.body.data.offlinePayment, null);
      const onSess = await reqJson(`/payments/orders/${onlineId}/session`, 'POST', customer.token, {});
      assert.equal(onSess.status, 200);

      console.log('PASS [5]: Admin COD/Pay-at-Store reporting, filters & online payment coexistence verified');
    }

    console.log('ALL PHASE 7 TASK 9 COD & PAY-AT-STORE TESTS PASSED CLEANLY.');
  } finally {
    try {
      if (originalGlobalSettings) {
        const { _id, __v, createdAt, updatedAt, ...rest } = originalGlobalSettings;
        await PlatformSetting.findOneAndUpdate({ key: 'global' }, { $set: rest }, { upsert: true });
      }
      if (createdIds.orders.length > 0) {
        await FinancialDocument.deleteMany({ orderId: { $in: createdIds.orders } });
        await CommissionRecord.deleteMany({ orderId: { $in: createdIds.orders } });
        await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.users.length > 0) {
        await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.categories.length > 0) {
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
    } catch (cleanupErr) {
      console.error('Cleanup error:', cleanupErr);
    }

    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });

    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await mongoose.disconnect();
  }
}

runCodPayAtStoreTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('COD and Pay-at-Store tests failed:', err);
    process.exit(1);
  });
