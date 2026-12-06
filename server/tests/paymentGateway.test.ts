import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  InventoryMovement,
  Notification,
  Order,
  Product,
  RefreshToken,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import {
  clearPaymentProviderCacheForTesting,
  getActivePaymentProviderAdapter,
} from '../services/paymentProvider/registry.js';
import { MockPaymentProviderAdapter } from '../services/paymentProvider/adapters/mock.adapter.js';

function signHmac(raw: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

async function runPaymentGatewayTests() {
  const runId = `test-pgw-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_ENV: process.env.PAYMENT_GATEWAY_ENV,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    PAYMENT_MAX_ATTEMPTS: process.env.PAYMENT_MAX_ATTEMPTS,
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(
      express.json({
        limit: '10mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string,
      body?: Record<string, any> | string,
      extraHeaders: Record<string, string> = {}
    ) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...extraHeaders,
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers,
        body:
          body === undefined
            ? undefined
            : typeof body === 'string'
              ? body
              : JSON.stringify(body),
      });
      const json = await res.json();
      return { status: res.status, body: json };
    };

    const signToken = (user: any) =>
      jwt.sign(
        {
          id: String(user._id),
          email: user.email,
          role: user.role,
          tokenVersion: Number(user.tokenVersion || 0),
          type: 'access',
        },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '1h' }
      );

    const passwordHash = await bcrypt.hash('PayGatewayTest123!', 10);
    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'admin',
      extra: Record<string, any> = {}
    ) => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9876543210',
        password: passwordHash,
        role,
        status: 'active',
        addresses: [
          {
            _id: `${runId}-${name.replace(/[^a-z0-9]/gi, '')}-addr-1`,
            label: 'Home',
            addressType: 'Home',
            fullName: name,
            phone: '9876543210',
            houseNumber: '88',
            street: 'Indiranagar 12th Main',
            area: 'Indiranagar',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560038',
            country: 'India',
            isDefault: true,
          },
        ],
        ...extra,
      });
      createdIds.users.push(String(user._id));
      return { user, token: signToken(user) };
    };

    const adminUser = await makeUser('Admin Pay', 'admin');
    const merchantA = await makeUser('Merchant Pay A', 'owner');
    const merchantB = await makeUser('Merchant Pay B', 'owner');
    const customer1 = await makeUser('Customer Pay 1', 'customer');
    const customer2 = await makeUser('Customer Pay 2', 'customer');

    const bizA = await Business.create({
      name: `Pay Test Store ${runId}`,
      slug: `${runId}-store`,
      category: 'Grocery',
      description: 'Store for payment gateway tests',
      address: '20 Residency Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560025',
      country: 'India',
      phone: '9876500111',
      email: `${runId}-biz@example.com`,
      owner: String(merchantA.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
      deliveryConfig: {
        enforceZones: false,
        defaultDeliveryFee: 30,
        freeDeliveryThreshold: null,
      },
    });
    createdIds.businesses.push(String(bizA._id));

    const prodA = await Product.create({
      business: String(bizA._id),
      name: `Cold Pressed Oil ${runId}`,
      description: 'Test item',
      price: 250,
      category: 'Oils',
      stock: 40,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    createdIds.products.push(String(prodA._id));

    // =========================================================================
    // [1] UNCONFIGURED GATEWAY FAILS CLOSED & PRESERVES COD / PAY AT STORE
    // =========================================================================
    {
      delete process.env.PAYMENT_GATEWAY_MODE;
      delete process.env.PAYMENT_GATEWAY_KEY;
      delete process.env.PAYMENT_GATEWAY_SECRET;
      delete process.env.PAYMENT_WEBHOOK_SECRET;
      clearPaymentProviderCacheForTesting();

      const cfgDisabled = await requestJson('/payments/config-status', 'GET');
      assert.equal(cfgDisabled.status, 200);
      assert.equal(cfgDisabled.body.data.configured, false);
      assert.equal(cfgDisabled.body.data.mode, 'disabled');

      const blockedOnlineOrder = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(blockedOnlineOrder.status, 400);

      const blockedWebhook = await requestJson('/payments/webhook', 'POST', undefined, {
        eventId: 'evt-unconf',
        orderId: 'fake',
        status: 'paid',
      });
      assert.equal(blockedWebhook.status, 503);

      // Existing COD and pay_at_store remain unbroken
      const codOrder = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: String(customer1.user.addresses[0]._id),
        paymentMethod: 'cod',
        phone: '9876543210',
      });
      assert.equal(codOrder.status, 201);
      createdIds.orders.push(String(codOrder.body.data._id));
      assert.equal(codOrder.body.data.paymentMethod, 'cod');
      assert.equal(codOrder.body.data.paymentStatus, 'pending');

      const storeOrder = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876543210',
      });
      assert.equal(storeOrder.status, 201);
      createdIds.orders.push(String(storeOrder.body.data._id));
      assert.equal(storeOrder.body.data.paymentMethod, 'pay_at_store');
      assert.equal(storeOrder.body.data.paymentStatus, 'pending');

      console.log('PASS [1]: Unconfigured gateway fails closed while COD & pay_at_store remain intact');
    }

    // =========================================================================
    // [2] MOCK ADAPTER ACTIVE: AUTHORITATIVE AMOUNT, SESSION IDEMPOTENCY & RBAC
    // =========================================================================
    const GATEWAY_SECRET = 'pgw-secret-sandbox-localhub-7788';
    const WEBHOOK_SECRET = 'pgw-webhook-secret-localhub-9900';
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_KEY = 'pk_test_sandbox_public';
    process.env.PAYMENT_GATEWAY_SECRET = GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = '5';
    clearPaymentProviderCacheForTesting();

    let orderAId = '';
    let orderAProviderOrderId = '';

    {
      const cfg = await requestJson('/payments/config-status', 'GET');
      assert.equal(cfg.status, 200);
      assert.equal(cfg.body.data.configured, true);
      assert.equal(cfg.body.data.isMockAdapter, true);
      // Secrets must never leak anywhere in public config or order responses
      assert.equal(JSON.stringify(cfg.body).includes(GATEWAY_SECRET), false);
      assert.equal(JSON.stringify(cfg.body).includes(WEBHOOK_SECRET), false);

      // Server-side amount calculation: client-supplied totalAmount=1 is logged & overridden with authoritative 530 INR!
      const tampered = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddressId: String(customer1.user.addresses[0]._id),
        paymentMethod: 'online',
        phone: '9876543210',
        totalAmount: 1,
      });
      assert.equal(tampered.status, 201);
      createdIds.orders.push(String(tampered.body.data._id));
      assert.equal(tampered.body.data.totalAmount, 530);

      // Client-supplied paymentStatus='paid' or paymentGateway must still be strictly rejected (400)
      const spoofedPaid = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        phone: '9876543210',
      });
      assert.equal(spoofedPaid.status, 400);

      // Valid pending online order created via server pricing: 2*250 + 30 delivery = 530 INR (53000 paise)
      const created = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddressId: String(customer1.user.addresses[0]._id),
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(created.status, 201);
      orderAId = String(created.body.data._id);
      createdIds.orders.push(orderAId);
      assert.equal(created.body.data.totalAmount, 530);
      assert.equal(created.body.data.paymentMethod, 'online');
      assert.equal(created.body.data.paymentStatus, 'pending');
      assert.equal(created.body.data.paymentGateway.amount, 530);
      assert.equal(created.body.data.paymentGateway.status, 'pending');

      // Unauthorized users cannot create session for orderA
      const cust2Session = await requestJson(
        `/payments/orders/${orderAId}/session`,
        'POST',
        customer2.token
      );
      assert.equal(cust2Session.status, 403);
      const merchSession = await requestJson(
        `/payments/orders/${orderAId}/session`,
        'POST',
        merchantA.token
      );
      assert.equal(merchSession.status, 403);

      // Create payment session with idempotency key -> creates unique receiptReference & providerOrderId
      const sess1 = await requestJson(
        `/payments/orders/${orderAId}/session`,
        'POST',
        customer1.token,
        {},
        { 'Idempotency-Key': `sess-key-a-${runId}` }
      );
      assert.equal(sess1.status, 200);
      assert.equal(sess1.body.idempotentReplay, false);
      assert.equal(sess1.body.data.amount, 530);
      assert.equal(sess1.body.data.amountPaise, 53000);
      assert.equal(sess1.body.data.currency, 'INR');
      assert.ok(sess1.body.data.receiptReference.includes('PAY-'));
      assert.ok(sess1.body.data.providerOrderId.startsWith('order_mock_'));
      orderAProviderOrderId = sess1.body.data.providerOrderId;

      // Repeating session request (duplicate click or same idempotency key) reuses active session without duplicate attempt!
      const sessReplay = await requestJson(
        `/payments/orders/${orderAId}/session`,
        'POST',
        customer1.token
      );
      assert.equal(sessReplay.status, 200);
      assert.equal(sessReplay.body.idempotentReplay, true);
      assert.equal(sessReplay.body.data.providerOrderId, orderAProviderOrderId);

      // Create second order B to verify cross-order swap protection later
      const orderB = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(orderB.status, 201);
      const orderBId = String(orderB.body.data._id);
      createdIds.orders.push(orderBId);

      const sessB = await requestJson(
        `/payments/orders/${orderBId}/session`,
        'POST',
        customer1.token
      );
      assert.equal(sessB.status, 200);

      // Attempting to apply Order A's providerOrderId on Order B MUST fail (prevents cross-order payment swap)
      const paymentIdSwap = 'pay_mock_swap_001';
      const swapRes = await requestJson(`/payments/orders/${orderBId}/verify`, 'POST', customer1.token, {
        providerOrderId: orderAProviderOrderId,
        providerPaymentId: paymentIdSwap,
        signature: signHmac(`${orderAProviderOrderId}|${paymentIdSwap}`, GATEWAY_SECRET),
      });
      assert.equal(swapRes.status, 400);
      assert.equal(swapRes.body.code, 'PAYMENT_ORDER_MISMATCH');

      console.log('PASS [2]: Server-side pricing, session idempotency, RBAC & cross-order swap protection verified');
    }

    // =========================================================================
    // [3] SIGNATURE / AMOUNT / CURRENCY VALIDATION, CANCEL, RETRY & VERIFICATION
    // =========================================================================
    {
      const adapter = getActivePaymentProviderAdapter() as MockPaymentProviderAdapter;
      assert.ok(adapter && adapter.isMockAdapter);

      // Bad signature rejected cleanly (401)
      const badSigRes = await requestJson(`/payments/orders/${orderAId}/verify`, 'POST', customer1.token, {
        providerOrderId: orderAProviderOrderId,
        providerPaymentId: 'pay_mock_bad_sig',
        signature: 'forged-invalid-signature-0000',
      });
      assert.equal(badSigRes.status, 401);
      assert.equal((await Order.findById(orderAId))?.paymentStatus, 'pending');

      // Amount mismatch rejected cleanly (400)
      const badAmtSim = adapter.registerSimulatedPaymentOutcome({
        providerOrderId: orderAProviderOrderId,
        amountPaise: 10000, // expected 53000 paise
        currency: 'INR',
        status: 'successful',
      });
      const badAmtRes = await requestJson(`/payments/orders/${orderAId}/verify`, 'POST', customer1.token, {
        providerOrderId: badAmtSim.providerOrderId,
        providerPaymentId: badAmtSim.providerPaymentId,
        signature: badAmtSim.signature,
      });
      assert.equal(badAmtRes.status, 400);
      assert.equal(badAmtRes.body.code, 'AMOUNT_MISMATCH');
      assert.equal((await Order.findById(orderAId))?.paymentStatus, 'pending');

      // Currency mismatch rejected cleanly (400)
      const badCurrSim = adapter.registerSimulatedPaymentOutcome({
        providerOrderId: orderAProviderOrderId,
        amountPaise: 53000,
        currency: 'USD',
        status: 'successful',
      });
      const badCurrRes = await requestJson(`/payments/orders/${orderAId}/verify`, 'POST', customer1.token, {
        providerOrderId: badCurrSim.providerOrderId,
        providerPaymentId: badCurrSim.providerPaymentId,
        signature: badCurrSim.signature,
      });
      assert.equal(badCurrRes.status, 400);
      assert.equal(badCurrRes.body.code, 'CURRENCY_MISMATCH');

      // Customer cancels attempt 1 -> status: 'cancelled', Order.paymentStatus still 'pending' for safe retry
      const cancelAtt1 = await requestJson(
        `/payments/orders/${orderAId}/attempt-outcome`,
        'POST',
        customer1.token,
        {
          providerOrderId: orderAProviderOrderId,
          status: 'cancelled',
          reason: 'Dismissed modal to switch payment app',
        }
      );
      assert.equal(cancelAtt1.status, 200);
      assert.equal(cancelAtt1.body.data.paymentStatus, 'pending');
      assert.equal(cancelAtt1.body.data.paymentGateway.status, 'cancelled');

      // Customer initiates retry -> attempt 2 issued with brand new providerOrderId & receiptReference on SAME order
      const retrySess2 = await requestJson(
        `/payments/orders/${orderAId}/session`,
        'POST',
        customer1.token,
        { retry: true }
      );
      assert.equal(retrySess2.status, 200);
      assert.equal(retrySess2.body.idempotentReplay, false);
      assert.equal(retrySess2.body.data.attemptNumber, 2);
      assert.notEqual(retrySess2.body.data.providerOrderId, orderAProviderOrderId);
      const orderAOrderId2 = retrySess2.body.data.providerOrderId;

      // Simulate attempt 2 failing cleanly via sandbox mock simulator
      const simFail2 = await requestJson(
        `/payments/orders/${orderAId}/mock-complete`,
        'POST',
        customer1.token,
        {
          providerOrderId: orderAOrderId2,
          outcome: 'failed',
          method: 'upi',
          reason: 'UPI collect timeout',
        }
      );
      assert.equal(simFail2.status, 200);
      assert.equal(simFail2.body.verified, false);
      assert.equal(simFail2.body.data.paymentStatus, 'pending');
      assert.equal(simFail2.body.data.paymentGateway.status, 'failed');

      // Merchant STILL blocked from marking online payment manually paid!
      const merchManualFail = await requestJson(`/orders/${orderAId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(merchManualFail.status, 400);

      // Customer retries attempt 3 and completes verified signature payment cleanly!
      const retrySess3 = await requestJson(
        `/payments/orders/${orderAId}/session`,
        'POST',
        customer1.token,
        { retry: true }
      );
      assert.equal(retrySess3.status, 200);
      assert.equal(retrySess3.body.data.attemptNumber, 3);
      const orderAOrderId3 = retrySess3.body.data.providerOrderId;

      const payId3 = `pay_mock_verified_${runId}`;
      const sig3 = signHmac(`${orderAOrderId3}|${payId3}`, GATEWAY_SECRET);
      const verifyOk = await requestJson(`/payments/orders/${orderAId}/verify`, 'POST', customer1.token, {
        providerOrderId: orderAOrderId3,
        providerPaymentId: payId3,
        signature: sig3,
      });
      assert.equal(verifyOk.status, 200);
      assert.equal(verifyOk.body.verified, true);
      assert.equal(verifyOk.body.idempotentReplay, false);
      assert.equal(verifyOk.body.data.paymentStatus, 'paid');
      assert.equal(verifyOk.body.data.paymentReference, payId3);
      assert.equal(verifyOk.body.data.paymentGateway.status, 'successful');

      // Duplicate verify callback is idempotent and does NOT duplicate paymentHistory entries
      const histCountAfterPay = (await Order.findById(orderAId))!.paymentHistory!.length;
      const verifyDup = await requestJson(`/payments/orders/${orderAId}/verify`, 'POST', customer1.token, {
        providerOrderId: orderAOrderId3,
        providerPaymentId: payId3,
        signature: sig3,
      });
      assert.equal(verifyDup.status, 200);
      assert.equal(verifyDup.body.idempotentReplay, true);
      assert.equal((await Order.findById(orderAId))!.paymentHistory!.length, histCountAfterPay);

      // Delayed failure callback / webhook MUST NOT overwrite verified successful payment!
      const delayedFailOutcome = await requestJson(
        `/payments/orders/${orderAId}/attempt-outcome`,
        'POST',
        customer1.token,
        {
          providerOrderId: orderAOrderId2,
          status: 'failed',
          reason: 'Late UI failure event',
        }
      );
      assert.equal(delayedFailOutcome.status, 200);
      assert.equal(delayedFailOutcome.body.ignoredAlreadyPaid, true);
      assert.equal((await Order.findById(orderAId))?.paymentStatus, 'paid');

      const delayedWebhookBody = JSON.stringify({
        eventId: `evt-late-fail-${runId}`,
        orderId: orderAId,
        providerOrderId: orderAOrderId2,
        transactionId: 'pay_mock_late_fail',
        status: 'failed',
        amount: 530,
        currency: 'INR',
      });
      const delayedWebhook = await requestJson(
        '/payments/webhook',
        'POST',
        undefined,
        delayedWebhookBody,
        { 'x-payment-signature': signHmac(delayedWebhookBody, WEBHOOK_SECRET) }
      );
      assert.equal(delayedWebhook.status, 200);
      assert.equal(delayedWebhook.body.ignoredOutOfOrder, true);
      assert.equal((await Order.findById(orderAId))?.paymentStatus, 'paid');

      // Status view RBAC: merchant & admin authorized, customer2 blocked (403), secrets absent
      const statusOther = await requestJson(`/payments/orders/${orderAId}/status`, 'GET', customer2.token);
      assert.equal(statusOther.status, 403);
      const statusOtherMerch = await requestJson(`/payments/orders/${orderAId}/status`, 'GET', merchantB.token);
      assert.equal(statusOtherMerch.status, 403);

      const statusMerch = await requestJson(`/payments/orders/${orderAId}/status`, 'GET', merchantA.token);
      assert.equal(statusMerch.status, 200);
      assert.equal(statusMerch.body.data.paymentStatus, 'paid');
      assert.equal(statusMerch.body.data.paymentGateway.attempts, undefined);
      assert.equal(JSON.stringify(statusMerch.body).includes(GATEWAY_SECRET), false);

      const statusAdmin = await requestJson(`/payments/orders/${orderAId}/status`, 'GET', adminUser.token);
      assert.equal(statusAdmin.status, 200);
      assert.equal(statusAdmin.body.data.paymentGateway.attempts.length, 3);
      assert.equal(JSON.stringify(statusAdmin.body).includes(GATEWAY_SECRET), false);

      console.log('PASS [3]: Signature/amount/currency validation, cancel/retry, idempotent verify & delayed-failure protection verified');
    }

    // =========================================================================
    // [4] WEBHOOK CAPTURE, REFUND VIA ADAPTER & RETRY EXHAUSTION RESTOCK
    // =========================================================================
    {
      // 4A. Create paid online pickup order verified via signed webhook, then cancel & refund cleanly through adapter!
      const webhookOrderRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(webhookOrderRes.status, 201);
      const whOrderId = String(webhookOrderRes.body.data._id);
      createdIds.orders.push(whOrderId);

      const whSess = await requestJson(`/payments/orders/${whOrderId}/session`, 'POST', customer1.token);
      assert.equal(whSess.status, 200);

      // Invalid webhook signature -> 401
      const badWhBody = JSON.stringify({
        eventId: `evt-cap-${runId}`,
        orderId: whOrderId,
        providerOrderId: whSess.body.data.providerOrderId,
        transactionId: `pay_wh_${runId}`,
        status: 'captured',
        amount: 250,
        currency: 'INR',
      });
      const badWh = await requestJson('/payments/webhook', 'POST', undefined, badWhBody, {
        'x-payment-signature': 'tampered-hmac',
      });
      assert.equal(badWh.status, 401);

      // Valid webhook capture -> marks order 'paid'
      const goodWh = await requestJson('/payments/webhook', 'POST', undefined, badWhBody, {
        'x-payment-signature': signHmac(badWhBody, WEBHOOK_SECRET),
      });
      assert.equal(goodWh.status, 200);
      assert.equal(goodWh.body.duplicate, false);
      assert.equal(goodWh.body.data.paymentStatus, 'paid');

      // Duplicate webhook eventId -> ignored idempotently
      const dupWh = await requestJson('/payments/webhook', 'POST', undefined, badWhBody, {
        'x-payment-signature': signHmac(badWhBody, WEBHOOK_SECRET),
      });
      assert.equal(dupWh.status, 200);
      assert.equal(dupWh.body.duplicate, true);

      // Existing cancellation + refund workflow enforces Admin-only gateway refund approval & async settlement
      await requestJson(`/orders/${whOrderId}/cancellation-request`, 'POST', customer1.token, {
        reason: 'Changed my mind',
      });
      await requestJson(`/orders/${whOrderId}/cancellation-request/review`, 'POST', merchantA.token, {
        action: 'approve',
      });
      await requestJson(`/orders/${whOrderId}/refund-request`, 'POST', customer1.token, {
        reason: 'Order cancelled after payment',
      });

      // Merchant must NOT be able to approve or initiate gateway refunds (403)
      const merchantApproveOnline = await requestJson(
        `/orders/${whOrderId}/refund-request/review`,
        'POST',
        merchantA.token,
        { action: 'approve' }
      );
      assert.equal(merchantApproveOnline.status, 403);

      // Admin reviews, approves, and initiates gateway refund -> enters Pending (NOT prematurely settled)
      await requestJson(`/orders/${whOrderId}/refund-request/review`, 'POST', adminUser.token, {
        action: 'under_review',
      });
      await requestJson(`/orders/${whOrderId}/refund-request/review`, 'POST', adminUser.token, {
        action: 'approve',
      });
      const refundProcessRes = await requestJson(
        `/orders/${whOrderId}/refund-request/process`,
        'POST',
        adminUser.token,
        {}
      );
      assert.equal(refundProcessRes.status, 200);
      assert.equal(refundProcessRes.body.data.refundRequest.status, 'Pending');
      assert.equal(refundProcessRes.body.data.paymentStatus, 'paid');
      const gwRefundRef = String(refundProcessRes.body.data.refundRequest.providerRefundReference);
      assert.ok(gwRefundRef.startsWith('rfnd_mock_'));

      // Verified refund.processed webhook completes settlement
      const whRefundBody = JSON.stringify({
        event: 'refund.processed',
        event_id: `evt-gw-rfnd-${runId}`,
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          refund: {
            entity: {
              id: gwRefundRef,
              entity: 'refund',
              amount: Math.round(Number(refundProcessRes.body.data.totalAmount) * 100),
              currency: 'INR',
              payment_id: refundProcessRes.body.data.paymentGateway.providerPaymentId,
              status: 'processed',
              notes: { internalOrderId: whOrderId },
            },
          },
        },
      });
      const whRefundSettle = await requestJson('/payments/webhook/razorpay', 'POST', undefined, whRefundBody, {
        'x-razorpay-signature': signHmac(whRefundBody, WEBHOOK_SECRET),
      });
      assert.equal(whRefundSettle.status, 200);
      assert.equal(whRefundSettle.body.paymentStatus, 'refunded');
      const finalWhOrder = await Order.findById(whOrderId).lean();
      assert.equal(finalWhOrder?.refundRequest?.status, 'Successful');

      // 4B. Retry cap exhaustion (PAYMENT_MAX_ATTEMPTS = 2) -> final fail + single inventory restock
      process.env.PAYMENT_MAX_ATTEMPTS = '2';
      clearPaymentProviderCacheForTesting();

      const stockBeforeFailOrder = (await Product.findById(prodA._id))!.stock;
      const capOrderRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 3 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(capOrderRes.status, 201);
      const capOrderId = String(capOrderRes.body.data._id);
      createdIds.orders.push(capOrderId);
      assert.equal((await Product.findById(prodA._id))!.stock, stockBeforeFailOrder - 3);

      const capS1 = await requestJson(`/payments/orders/${capOrderId}/session`, 'POST', customer1.token);
      assert.equal(capS1.status, 200);
      await requestJson(`/payments/orders/${capOrderId}/mock-complete`, 'POST', customer1.token, {
        providerOrderId: capS1.body.data.providerOrderId,
        outcome: 'failed',
        reason: 'Card insufficient funds',
      });

      const capS2 = await requestJson(`/payments/orders/${capOrderId}/session`, 'POST', customer1.token, {
        retry: true,
      });
      assert.equal(capS2.status, 200);
      const capFail2 = await requestJson(
        `/payments/orders/${capOrderId}/mock-complete`,
        'POST',
        customer1.token,
        {
          providerOrderId: capS2.body.data.providerOrderId,
          outcome: 'failed',
          reason: 'Retry 2 failed too',
        }
      );
      assert.equal(capFail2.status, 200);
      assert.equal(capFail2.body.data.paymentStatus, 'failed');
      // Stock must be cleanly restored once after max attempts fail!
      assert.equal((await Product.findById(prodA._id))!.stock, stockBeforeFailOrder);

      // 4C. Mock simulator endpoint MUST return 403 when mode switches to razorpay
      process.env.PAYMENT_GATEWAY_MODE = 'razorpay';
      process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_dummy';
      process.env.PAYMENT_GATEWAY_SECRET = 'dummy_sec';
      process.env.PAYMENT_WEBHOOK_SECRET = 'dummy_wh';
      clearPaymentProviderCacheForTesting();

      const mockBlockedInExternal = await requestJson(
        `/payments/orders/${capOrderId}/mock-complete`,
        'POST',
        customer1.token,
        { outcome: 'successful' }
      );
      assert.equal(mockBlockedInExternal.status, 403);
      assert.equal(mockBlockedInExternal.body.code, 'MOCK_MODE_ONLY');

      console.log('PASS [4]: Signed webhook capture, dedup, gateway refund settlement, max-attempts restock & mode isolation verified');
    }

    console.log('\nAll Online Payment Gateway integration tests passed!');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_ENV = prevEnv.PAYMENT_GATEWAY_ENV;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = prevEnv.PAYMENT_MAX_ATTEMPTS;
    clearPaymentProviderCacheForTesting();

    if (createdIds.orders.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } }).catch(() => {});
      await Notification.deleteMany({ relatedId: { $in: createdIds.orders } }).catch(() => {});
      await InventoryMovement.deleteMany({ orderId: { $in: createdIds.orders } }).catch(() => {});
      await Order.deleteMany({ _id: { $in: createdIds.orders } }).catch(() => {});
    }
    if (createdIds.businesses.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } }).catch(() => {});
    }
    if (createdIds.products.length > 0) {
      await Product.deleteMany({ _id: { $in: createdIds.products } }).catch(() => {});
    }
    if (createdIds.businesses.length > 0) {
      await Business.deleteMany({ _id: { $in: createdIds.businesses } }).catch(() => {});
    }
    if (createdIds.users.length > 0) {
      await User.deleteMany({ _id: { $in: createdIds.users } }).catch(() => {});
    }
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

runPaymentGatewayTests().catch(err => {
  console.error('Payment gateway integration tests failed:', err);
  process.exit(1);
});
