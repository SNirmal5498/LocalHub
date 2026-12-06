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
  PaymentWebhookEvent,
  Product,
  RefreshToken,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { handleOnlinePaymentWebhook } from '../services/payment.service.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';

function signWebhookHmac(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

async function runPaymentWebhookTests() {
  const runId = `test-wh-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    eventIds: [] as string[],
  };

  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_ENV: process.env.PAYMENT_GATEWAY_ENV,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
    PAYMENT_MAX_ATTEMPTS: process.env.PAYMENT_MAX_ATTEMPTS,
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await Promise.all([RefreshToken.init(), PaymentWebhookEvent.init()]);

    // Mirror exact server.ts middleware order: express.raw BEFORE express.json on webhook routes!
    const app = express();
    app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
    app.use('/api/orders/webhook/payment', express.raw({ type: '*/*', limit: '2mb' }));
    app.use(
      express.json({
        limit: '10mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestRaw = async (
      path: string,
      method: string,
      token?: string,
      rawBody?: string,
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
        body: rawBody,
      });
      const json = await res.json();
      return { status: res.status, body: json };
    };

    const requestJson = async (
      path: string,
      method: string,
      token?: string,
      body?: Record<string, any>,
      extraHeaders: Record<string, string> = {}
    ) => {
      return requestRaw(
        path,
        method,
        token,
        body === undefined ? undefined : JSON.stringify(body),
        extraHeaders
      );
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

    const passwordHash = await bcrypt.hash('WebhookTestPass123!', 10);
    const makeUser = async (name: string, role: 'customer' | 'owner') => {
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
            houseNumber: '42',
            street: 'MG Road',
            area: 'Ashok Nagar',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560001',
            country: 'India',
            isDefault: true,
          },
        ],
      });
      createdIds.users.push(String(user._id));
      return { user, token: signToken(user) };
    };

    const merchant = await makeUser('Webhook Merchant', 'owner');
    const customer = await makeUser('Webhook Customer', 'customer');

    const business = await Business.create({
      name: `Webhook Bakery ${runId}`,
      slug: `${runId}-bakery`,
      category: 'Bakery',
      description: 'Webhook test store',
      address: '100 Brigade Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      phone: '9876509999',
      email: `${runId}-biz@example.com`,
      owner: String(merchant.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(business._id));

    const product = await Product.create({
      business: String(business._id),
      name: `Artisan Croissant Box ${runId}`,
      description: 'Fresh croissants',
      price: 300,
      category: 'Bakery',
      stock: 30,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    createdIds.products.push(String(product._id));

    const WH_SECRET = 'whsec_rzp_verified_test_secret_8899';

    // =========================================================================
    // [1] UNCONFIGURED FAIL-CLOSED + SIGNATURE & RAW BODY ENFORCEMENT
    // =========================================================================
    {
      delete process.env.PAYMENT_GATEWAY_MODE;
      delete process.env.PAYMENT_GATEWAY_KEY;
      delete process.env.PAYMENT_GATEWAY_SECRET;
      delete process.env.PAYMENT_WEBHOOK_SECRET;
      delete process.env.RAZORPAY_WEBHOOK_SECRET;
      clearPaymentProviderCacheForTesting();

      const disabledRes = await requestJson('/payments/webhook/razorpay', 'POST', undefined, {
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_x' } } },
      });
      assert.equal(disabledRes.status, 503);

      // Enable Razorpay webhook verification mode using test secret (no outbound gateway API calls needed)
      process.env.PAYMENT_GATEWAY_MODE = 'razorpay';
      process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_wh_suite';
      process.env.PAYMENT_GATEWAY_SECRET = 'rzp_test_sec_wh_suite';
      process.env.RAZORPAY_WEBHOOK_SECRET = WH_SECRET;
      clearPaymentProviderCacheForTesting();

      // Missing signature header -> 401 (never exposes webhook secret)
      const missingSig = await requestRaw(
        '/payments/webhook/razorpay',
        'POST',
        undefined,
        JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1' } } } })
      );
      assert.equal(missingSig.status, 401);
      assert.equal(JSON.stringify(missingSig.body).includes(WH_SECRET), false);

      // Malformed JSON WITHOUT valid signature MUST fail signature verification FIRST (401, not 400 parse leak!)
      const badJsonNoSig = await requestRaw(
        '/payments/webhook/razorpay',
        'POST',
        undefined,
        '{ broken-json',
        { 'X-Razorpay-Signature': 'tampered-sig' }
      );
      assert.equal(badJsonNoSig.status, 401);

      // Valid signature on malformed JSON fails cleanly at post-signature parser (400 MALFORMED_WEBHOOK_PAYLOAD)
      const malformedSignedRaw = '{ broken-json';
      const malformedSigned = await requestRaw(
        '/payments/webhook/razorpay',
        'POST',
        undefined,
        malformedSignedRaw,
        { 'X-Razorpay-Signature': signWebhookHmac(malformedSignedRaw, WH_SECRET) }
      );
      assert.equal(malformedSigned.status, 400);
      assert.equal(malformedSigned.body.code, 'MALFORMED_WEBHOOK_PAYLOAD');

      // Non-canonical whitespace / pretty-printed raw wire body verification succeeds!
      const prettyUnknownRaw = '{\n  "event":  "settlement.processed",\n  "payload": {\n    "settlement": {\n      "entity": {\n        "id": "setl_test_1"\n      }\n    }\n  }\n}';
      // Note: minified JSON.stringify has a DIFFERENT HMAC than prettyUnknownRaw!
      assert.notEqual(
        signWebhookHmac(prettyUnknownRaw, WH_SECRET),
        signWebhookHmac(JSON.stringify(JSON.parse(prettyUnknownRaw)), WH_SECRET)
      );
      const evtPrettyId = `evt_pretty_${runId}`;
      createdIds.eventIds.push(evtPrettyId);
      const prettyRes = await requestRaw(
        '/payments/webhook/razorpay',
        'POST',
        undefined,
        prettyUnknownRaw,
        {
          'X-Razorpay-Signature': signWebhookHmac(prettyUnknownRaw, WH_SECRET),
          'X-Razorpay-Event-Id': evtPrettyId,
        }
      );
      assert.equal(prettyRes.status, 200);
      assert.equal(prettyRes.body.ignoredUnsupportedEvent, true);
      assert.equal(prettyRes.body.processingStatus, 'ignored_unsupported');
      const storedUnknown = await PaymentWebhookEvent.findOne({ eventId: evtPrettyId }).lean();
      assert.equal(storedUnknown?.processingStatus, 'ignored_unsupported');
      assert.equal(storedUnknown?.signatureVerified, true);

      // Direct service check: enforceRawBody blocks empty rawBody
      await assert.rejects(
        () =>
          handleOnlinePaymentWebhook({
            rawBody: '',
            signatureHeader: 'abc',
            enforceRawBody: true,
            requireRazorpaySignatureVerification: true,
          }),
        /MISSING_RAW_WEBHOOK_BODY|raw/i
      );

      console.log('PASS [1]: Unconfigured gate, missing/invalid signatures, raw-body whitespace fidelity & unknown events verified');
    }

    // Switch gateway order creation to mock mode (while keeping webhook signature secret) to create real online checkout orders cleanly
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_wh_suite';
    process.env.PAYMENT_GATEWAY_SECRET = 'rzp_test_sec_wh_suite';
    process.env.PAYMENT_WEBHOOK_SECRET = WH_SECRET;
    delete process.env.RAZORPAY_WEBHOOK_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = '4';
    clearPaymentProviderCacheForTesting();

    const createOnlineOrderWithSession = async (qty = 1) => {
      const res = await requestJson('/orders/checkout', 'POST', customer.token, {
        businessId: String(business._id),
        items: [{ productId: String(product._id), quantity: qty }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(res.status, 201);
      const ord = res.body.data.order;
      const sess = res.body.data.paymentSession;
      createdIds.orders.push(String(ord._id));
      return { ord, sess };
    };

    // =========================================================================
    // [2] RAZORPAY AUTHORIZED -> CAPTURED -> ORDER.PAID -> DUPLICATE -> LATE FAIL
    // =========================================================================
    {
      const { ord, sess } = await createOnlineOrderWithSession(2); // 2 * 300 = 600 INR = 60000 paise
      const rzpPayId = `pay_rzp_life_${runId}`;
      const stockAfterCheckout = (await Product.findById(product._id))!.stock;

      // 2A. payment.authorized -> updates processing ONLY; MUST NOT mark order paid or notify paid!
      const evtAuth = `evt_auth_${runId}`;
      createdIds.eventIds.push(evtAuth);
      const authPayload = JSON.stringify({
        entity: 'event',
        event: 'payment.authorized',
        contains: ['payment'],
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          payment: {
            entity: {
              id: rzpPayId,
              entity: 'payment',
              amount: 60000,
              currency: 'INR',
              status: 'authorized',
              order_id: sess.providerOrderId,
              method: 'upi',
              captured: false,
              notes: { internalOrderId: ord._id },
            },
          },
        },
      });
      const authRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, authPayload, {
        'X-Razorpay-Signature': signWebhookHmac(authPayload, WH_SECRET),
        'X-Razorpay-Event-Id': evtAuth,
      });
      assert.equal(authRes.status, 200);
      assert.equal(authRes.body.paymentStatus, 'pending');
      assert.equal(authRes.body.gatewayStatus, 'authorized');
      assert.equal(authRes.body.processingStatus, 'processed');

      const notifBeforeCapture = await Notification.countDocuments({
        relatedId: String(ord._id),
        title: /Payment Confirmed|Online Payment Received/i,
      });
      assert.equal(notifBeforeCapture, 0);

      // 2B. Concurrent duplicate payment.captured webhooks (4 simultaneous requests!) -> ONLY ONCE!
      const evtCap = `evt_cap_${runId}`;
      createdIds.eventIds.push(evtCap);
      const capPayload = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        contains: ['payment'],
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          payment: {
            entity: {
              id: rzpPayId,
              entity: 'payment',
              amount: 60000,
              currency: 'INR',
              status: 'captured',
              order_id: sess.providerOrderId,
              method: 'upi',
              captured: true,
              notes: { internalOrderId: ord._id },
            },
          },
        },
      });
      const capSig = signWebhookHmac(capPayload, WH_SECRET);
      const concurrentCaps = await Promise.all(
        [0, 1, 2, 3].map(() =>
          requestRaw('/payments/webhook/razorpay', 'POST', undefined, capPayload, {
            'X-Razorpay-Signature': capSig,
            'X-Razorpay-Event-Id': evtCap,
          })
        )
      );
      for (const r of concurrentCaps) {
        assert.equal(r.status, 200);
        // Zero customer/order PII exposed in webhook response!
        assert.equal(r.body.phone, undefined);
        assert.equal(r.body.deliveryAddress, undefined);
      }
      const paidOrder = await Order.findById(ord._id).lean();
      assert.equal(paidOrder?.paymentStatus, 'paid');
      assert.equal(paidOrder?.paymentReference, rzpPayId);
      assert.equal(paidOrder?.paymentGateway?.status, 'successful');
      assert.equal(paidOrder?.paymentGateway?.verifiedSource, 'provider_webhook');
      // Only 1 'paid' entry in paymentHistory & strictly 1 customer + 1 merchant payment notification!
      const paidHistCount = (paidOrder?.paymentHistory || []).filter(
        (h: any) => h.newStatus === 'paid'
      ).length;
      assert.equal(paidHistCount, 1);
      const notifAfterCap = await Notification.countDocuments({
        relatedId: String(ord._id),
        title: /Payment Confirmed|Online Payment Received/i,
      });
      assert.equal(notifAfterCap, 2); // 1 customer + 1 merchant
      // Stock remains reserved cleanly (never restocked on capture)
      assert.equal((await Product.findById(product._id))!.stock, stockAfterCheckout);

      // 2C. Repeated identical eventId delivery -> idempotent duplicate: true
      const dupCap = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, capPayload, {
        'X-Razorpay-Signature': capSig,
        'X-Razorpay-Event-Id': evtCap,
      });
      assert.equal(dupCap.status, 200);
      assert.equal(dupCap.body.duplicate, true);
      assert.equal(
        await Notification.countDocuments({
          relatedId: String(ord._id),
          title: /Payment Confirmed|Online Payment Received/i,
        }),
        2
      );

      // 2D. Subsequent order.paid event with DIFFERENT eventId for SAME rzpPayId -> 200 duplicate cleanly!
      const evtOrdPaidSame = `evt_ordpaid_same_${runId}`;
      createdIds.eventIds.push(evtOrdPaidSame);
      const ordPaidSamePayload = JSON.stringify({
        entity: 'event',
        event: 'order.paid',
        contains: ['payment', 'order'],
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          payment: {
            entity: {
              id: rzpPayId,
              entity: 'payment',
              amount: 60000,
              currency: 'INR',
              status: 'captured',
              order_id: sess.providerOrderId,
              method: 'upi',
              captured: true,
            },
          },
          order: {
            entity: {
              id: sess.providerOrderId,
              entity: 'order',
              amount: 60000,
              amount_paid: 60000,
              amount_due: 0,
              currency: 'INR',
              status: 'paid',
              receipt: sess.receiptReference,
              notes: { internalOrderId: ord._id },
            },
          },
        },
      });
      const ordPaidSameRes = await requestRaw(
        '/payments/webhook/razorpay',
        'POST',
        undefined,
        ordPaidSamePayload,
        {
          'X-Razorpay-Signature': signWebhookHmac(ordPaidSamePayload, WH_SECRET),
          'X-Razorpay-Event-Id': evtOrdPaidSame,
        }
      );
      assert.equal(ordPaidSameRes.status, 200);
      assert.equal(ordPaidSameRes.body.duplicate, true);
      assert.equal(ordPaidSameRes.body.paymentStatus, 'paid');

      // 2E. Delayed out-of-order payment.failed & payment.authorized after 'paid' -> ignored safely!
      const evtLateFail = `evt_late_fail_${runId}`;
      createdIds.eventIds.push(evtLateFail);
      const lateFailPayload = JSON.stringify({
        entity: 'event',
        event: 'payment.failed',
        contains: ['payment'],
        payload: {
          payment: {
            entity: {
              id: `pay_late_${runId}`,
              order_id: sess.providerOrderId,
              amount: 60000,
              currency: 'INR',
              status: 'failed',
              error_description: 'Delayed failure webhook',
            },
          },
        },
      });
      const lateFailRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, lateFailPayload, {
        'X-Razorpay-Signature': signWebhookHmac(lateFailPayload, WH_SECRET),
        'X-Razorpay-Event-Id': evtLateFail,
      });
      assert.equal(lateFailRes.status, 200);
      assert.equal(lateFailRes.body.ignoredOutOfOrder, true);
      assert.equal((await Order.findById(ord._id))!.paymentStatus, 'paid');
      assert.equal((await Product.findById(product._id))!.stock, stockAfterCheckout);

      // 2F. Standalone order.paid on fresh pending order succeeds!
      const freshOrd = await createOnlineOrderWithSession(1); // 300 INR = 30000 paise
      const evtOrdPaid = `evt_ordpaid_standalone_${runId}`;
      createdIds.eventIds.push(evtOrdPaid);
      const ordPaidRaw = JSON.stringify({
        entity: 'event',
        event: 'order.paid',
        contains: ['payment', 'order'],
        payload: {
          payment: {
            entity: {
              id: `pay_ordpaid_${runId}`,
              order_id: freshOrd.sess.providerOrderId,
              amount: 30000,
              currency: 'INR',
              status: 'captured',
              method: 'card',
              captured: true,
            },
          },
          order: {
            entity: {
              id: freshOrd.sess.providerOrderId,
              entity: 'order',
              amount: 30000,
              amount_paid: 30000,
              amount_due: 0,
              currency: 'INR',
              status: 'paid',
              receipt: freshOrd.sess.receiptReference,
            },
          },
        },
      });
      const ordPaidRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, ordPaidRaw, {
        'X-Razorpay-Signature': signWebhookHmac(ordPaidRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtOrdPaid,
      });
      assert.equal(ordPaidRes.status, 200);
      assert.equal(ordPaidRes.body.duplicate, false);
      assert.equal(ordPaidRes.body.paymentStatus, 'paid');

      console.log('PASS [2]: Authorized -> concurrent captured -> order.paid -> duplicate -> delayed failure verified');
    }

    // =========================================================================
    // [3] PAYMENT.FAILED (RETRYABLE + TERMINAL), AMOUNT/CURRENCY MISMATCH, CROSS-ORDER, UNMATCHED & DB RECOVERY
    // =========================================================================
    {
      // 3A. Retryable payment.failed on Attempt 1 + late Attempt 1 fail after Attempt 2 started + Attempt 2 paid!
      const { ord: oRetry, sess: s1 } = await createOnlineOrderWithSession(1); // 30000 paise
      const stockBeforeTerminal = (await Product.findById(product._id))!.stock;

      const evtFail1 = `evt_fail_retryable_${runId}`;
      createdIds.eventIds.push(evtFail1);
      const fail1Raw = JSON.stringify({
        entity: 'event',
        event: 'payment.failed',
        contains: ['payment'],
        payload: {
          payment: {
            entity: {
              id: `pay_fail_a1_${runId}`,
              order_id: s1.providerOrderId,
              amount: 30000,
              currency: 'INR',
              status: 'failed',
              error_description: 'UPI bank server busy',
            },
          },
        },
      });
      const fail1Res = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, fail1Raw, {
        'X-Razorpay-Signature': signWebhookHmac(fail1Raw, WH_SECRET),
        'X-Razorpay-Event-Id': evtFail1,
      });
      assert.equal(fail1Res.status, 200);
      assert.equal(fail1Res.body.paymentStatus, 'pending'); // retries remain!
      assert.equal(fail1Res.body.gatewayStatus, 'failed');
      // NEVER auto-issues refund on failed payment & preserves reserved inventory while retryable
      const oAfterFail1 = await Order.findById(oRetry._id).lean();
      assert.equal(oAfterFail1?.refundRequest || null, null);
      assert.equal((oAfterFail1?.refundedAmount || 0), 0);
      assert.equal((await Product.findById(product._id))!.stock, stockBeforeTerminal);

      // Customer creates Attempt 2
      const s2Res = await requestJson(`/payments/orders/${oRetry._id}/session`, 'POST', customer.token, {
        retry: true,
      });
      assert.equal(s2Res.status, 200);
      const s2OrderId = s2Res.body.data.providerOrderId;
      assert.notEqual(s2OrderId, s1.providerOrderId);

      // Late Attempt 1 failure arriving WHILE Attempt 2 is active -> ignoredOutOfOrder, Attempt 2 remains active & pending!
      const evtLateA1 = `evt_late_a1_while_a2_${runId}`;
      createdIds.eventIds.push(evtLateA1);
      const lateA1Raw = JSON.stringify({
        entity: 'event',
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: `pay_late_a1_${runId}`,
              order_id: s1.providerOrderId,
              amount: 30000,
              currency: 'INR',
              status: 'failed',
              error_description: 'Delayed failure from Attempt 1',
            },
          },
        },
      });
      const lateA1Res = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, lateA1Raw, {
        'X-Razorpay-Signature': signWebhookHmac(lateA1Raw, WH_SECRET),
        'X-Razorpay-Event-Id': evtLateA1,
      });
      assert.equal(lateA1Res.status, 200);
      assert.equal(lateA1Res.body.ignoredOutOfOrder, true);
      assert.equal((await Order.findById(oRetry._id))!.paymentStatus, 'pending');
      assert.equal((await Order.findById(oRetry._id))!.paymentGateway?.activeProviderOrderId, s2OrderId);

      // Amount mismatch -> 400 (even 1 paise off!)
      const evtAmt = `evt_amt_mismatch_${runId}`;
      createdIds.eventIds.push(evtAmt);
      const badAmtRaw = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_bad_amt_${runId}`,
              order_id: s2OrderId,
              amount: 29999,
              currency: 'INR',
              status: 'captured',
              captured: true,
            },
          },
        },
      });
      const badAmtRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, badAmtRaw, {
        'X-Razorpay-Signature': signWebhookHmac(badAmtRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtAmt,
      });
      assert.equal(badAmtRes.status, 400);
      assert.equal(badAmtRes.body.code, 'AMOUNT_MISMATCH');
      assert.equal((await Order.findById(oRetry._id))!.paymentStatus, 'pending');

      // Currency mismatch -> 400
      const evtCurr = `evt_curr_mismatch_${runId}`;
      createdIds.eventIds.push(evtCurr);
      const badCurrRaw = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_bad_curr_${runId}`,
              order_id: s2OrderId,
              amount: 30000,
              currency: 'USD',
              status: 'captured',
              captured: true,
            },
          },
        },
      });
      const badCurrRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, badCurrRaw, {
        'X-Razorpay-Signature': signWebhookHmac(badCurrRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtCurr,
      });
      assert.equal(badCurrRes.status, 400);
      assert.equal(badCurrRes.body.code, 'CURRENCY_MISMATCH');

      // DB failure during Attempt 2 capture -> marks PaymentWebhookEvent failed + retryable: true & returns 500, THEN safe recovery retry succeeds cleanly!
      const evtDbRecover = `evt_db_recover_${runId}`;
      createdIds.eventIds.push(evtDbRecover);
      const s2PaidObj = {
        entity: 'event',
        event: 'payment.captured',
        contains: ['payment'],
        payload: {
          payment: {
            entity: {
              id: `pay_s2_recover_${runId}`,
              order_id: s2OrderId,
              amount: 30000,
              currency: 'INR',
              status: 'captured',
              method: 'card',
              captured: true,
            },
          },
        },
      };
      const s2PaidRaw = JSON.stringify(s2PaidObj);
      const s2PaidSig = signWebhookHmac(s2PaidRaw, WH_SECRET);

      await assert.rejects(
        () =>
          handleOnlinePaymentWebhook(
            {
              rawBody: s2PaidRaw,
              signatureHeader: s2PaidSig,
              headerEventId: evtDbRecover,
              sourceEndpoint: '/api/payments/webhook/razorpay',
              enforceRawBody: true,
              requireRazorpaySignatureVerification: true,
            },
            {
              persistWebhookOrderUpdate: async () => {
                throw new Error('Simulated transient Mongo write error');
              },
            }
          ),
        /WEBHOOK_PROCESSING_FAILED|Transient webhook database processing failure/i
      );

      const failedEventRec = await PaymentWebhookEvent.findOne({ eventId: evtDbRecover }).lean();
      assert.equal(failedEventRec?.processingStatus, 'failed');
      assert.equal(failedEventRec?.retryable, true);
      assert.equal(failedEventRec?.errorCode, 'WEBHOOK_DB_ERROR');
      assert.equal((await Order.findById(oRetry._id))!.paymentStatus, 'pending');

      // Controlled retry via HTTP endpoint recovers seamlessly and notifies strictly once!
      const recoveredRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, s2PaidRaw, {
        'X-Razorpay-Signature': s2PaidSig,
        'X-Razorpay-Event-Id': evtDbRecover,
      });
      assert.equal(recoveredRes.status, 200);
      assert.equal(recoveredRes.body.duplicate, false);
      assert.equal(recoveredRes.body.paymentStatus, 'paid');

      const recoveredEventRec = await PaymentWebhookEvent.findOne({ eventId: evtDbRecover }).lean();
      assert.equal(recoveredEventRec?.processingStatus, 'processed');
      assert.equal(recoveredEventRec?.attemptCount, 2);
      assert.equal(recoveredEventRec?.deliveryCount, 2);

      // 3B. Unmatched payment reference -> 404 & quarantined
      const evtUnmatched = `evt_unmatched_${runId}`;
      createdIds.eventIds.push(evtUnmatched);
      const unmatchedRaw = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_ghost_${runId}`,
              order_id: `order_ghost_${runId}`,
              amount: 30000,
              currency: 'INR',
              status: 'captured',
              captured: true,
            },
          },
        },
      });
      const unmatchedRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, unmatchedRaw, {
        'X-Razorpay-Signature': signWebhookHmac(unmatchedRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtUnmatched,
      });
      assert.equal(unmatchedRes.status, 404);
      const unmatchedRec = await PaymentWebhookEvent.findOne({ eventId: evtUnmatched }).lean();
      assert.equal(unmatchedRec?.processingStatus, 'unmatched');

      // 3C. Cross-order payment swap attempt (notes.internalOrderId of another order vs providerOrderId of oRetry) -> rejected 409!
      const { ord: oVictim, sess: sVictim } = await createOnlineOrderWithSession(1);
      const evtSwap = `evt_swap_${runId}`;
      createdIds.eventIds.push(evtSwap);
      const swapRaw = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_s2_recover_${runId}`,
              order_id: sVictim.providerOrderId,
              amount: 30000,
              currency: 'INR',
              status: 'captured',
              captured: true,
              notes: { internalOrderId: oRetry._id },
            },
          },
        },
      });
      const swapRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, swapRaw, {
        'X-Razorpay-Signature': signWebhookHmac(swapRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtSwap,
      });
      assert.ok([400, 409].includes(swapRes.status));
      assert.equal((await Order.findById(oVictim._id))!.paymentStatus, 'pending');

      // 3D. Terminal failure when maxAttempts reached -> paymentStatus: 'failed' + restock once!
      process.env.PAYMENT_MAX_ATTEMPTS = '1';
      clearPaymentProviderCacheForTesting();
      const stockBeforeTerm = (await Product.findById(product._id))!.stock;
      const { ord: oTerm, sess: sTerm } = await createOnlineOrderWithSession(2); // stock drops by 2
      assert.equal((await Product.findById(product._id))!.stock, stockBeforeTerm - 2);

      const evtTermFail = `evt_term_fail_${runId}`;
      createdIds.eventIds.push(evtTermFail);
      const termFailRaw = JSON.stringify({
        entity: 'event',
        event: 'payment.failed',
        payload: {
          payment: {
            entity: {
              id: `pay_term_fail_${runId}`,
              order_id: sTerm.providerOrderId,
              amount: 60000,
              currency: 'INR',
              status: 'failed',
              error_description: 'Card expired',
            },
          },
        },
      });
      const termFailRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, termFailRaw, {
        'X-Razorpay-Signature': signWebhookHmac(termFailRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtTermFail,
      });
      assert.equal(termFailRes.status, 200);
      assert.equal(termFailRes.body.paymentStatus, 'failed');
      assert.equal((await Product.findById(product._id))!.stock, stockBeforeTerm);

      // 3E. COD & pay_at_store orders rejected from Razorpay webhooks + intact checkout/confirmation regressions!
      const codRes = await requestJson('/orders/checkout', 'POST', customer.token, {
        businessId: String(business._id),
        items: [{ productId: String(product._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: String(customer.user.addresses[0]._id),
        paymentMethod: 'cod',
        phone: '9876543210',
      });
      assert.equal(codRes.status, 201);
      const codOrderId = String(codRes.body.data.order._id);
      createdIds.orders.push(codOrderId);
      assert.equal(codRes.body.data.order.paymentMethod, 'cod');

      const storeRes = await requestJson('/orders/checkout', 'POST', customer.token, {
        businessId: String(business._id),
        items: [{ productId: String(product._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876543210',
      });
      assert.equal(storeRes.status, 201);
      const storeOrderId = String(storeRes.body.data.order._id);
      createdIds.orders.push(storeOrderId);
      assert.equal(storeRes.body.data.order.paymentMethod, 'pay_at_store');

      // Razorpay webhook MUST NOT mark COD order paid!
      const evtCodTarget = `evt_cod_target_${runId}`;
      createdIds.eventIds.push(evtCodTarget);
      const codWhRaw = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: `pay_for_cod_${runId}`,
              amount: 30000,
              currency: 'INR',
              status: 'captured',
              captured: true,
              notes: { internalOrderId: codOrderId },
            },
          },
        },
      });
      const codWhRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, codWhRaw, {
        'X-Razorpay-Signature': signWebhookHmac(codWhRaw, WH_SECRET),
        'X-Razorpay-Event-Id': evtCodTarget,
      });
      assert.equal(codWhRes.status, 400);
      assert.equal(codWhRes.body.code, 'NOT_ONLINE_PAYMENT_ORDER');
      assert.equal((await Order.findById(codOrderId))!.paymentStatus, 'pending');

      // Manual COD & pay_at_store offline confirmation still succeed cleanly
      const confirmCod = await requestJson(`/orders/${codOrderId}/payment`, 'PUT', merchant.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: 'CASH-DELIVERY-01',
      });
      assert.equal(confirmCod.status, 200);
      assert.equal(confirmCod.body.data.paymentStatus, 'paid');

      const confirmStore = await requestJson(`/orders/${storeOrderId}/payment`, 'PUT', merchant.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: 'COUNTER-POS-01',
      });
      assert.equal(confirmStore.status, 200);
      assert.equal(confirmStore.body.data.paymentStatus, 'paid');

      console.log('PASS [3]: Retries, amount/currency mismatches, DB recovery, cross-order/unmatched quarantine & COD/pay_at_store verified');
    }

    console.log('\nAll Verified Payment Webhooks integration tests passed!');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_ENV = prevEnv.PAYMENT_GATEWAY_ENV;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    process.env.RAZORPAY_WEBHOOK_SECRET = prevEnv.RAZORPAY_WEBHOOK_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = prevEnv.PAYMENT_MAX_ATTEMPTS;
    clearPaymentProviderCacheForTesting();

    if (createdIds.eventIds.length > 0) {
      await PaymentWebhookEvent.deleteMany({ eventId: { $in: createdIds.eventIds } }).catch(() => {});
      await AuditLog.deleteMany({ targetId: { $in: createdIds.eventIds } }).catch(() => {});
    }
    if (createdIds.orders.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } }).catch(() => {});
      await Notification.deleteMany({ relatedId: { $in: createdIds.orders } }).catch(() => {});
      await InventoryMovement.deleteMany({ orderId: { $in: createdIds.orders } }).catch(() => {});
      await Order.deleteMany({ _id: { $in: createdIds.orders } }).catch(() => {});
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

runPaymentWebhookTests().catch(err => {
  console.error('Verified payment webhooks integration tests failed:', err);
  process.exit(1);
});
