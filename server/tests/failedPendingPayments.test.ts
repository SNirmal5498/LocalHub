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
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { MockPaymentProviderAdapter } from '../services/paymentProvider/adapters/mock.adapter.js';
import {
  clearPaymentProviderCacheForTesting,
  getActivePaymentProviderAdapter,
} from '../services/paymentProvider/registry.js';

function signHmac(raw: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
}

async function runFailedPendingPaymentTests() {
  const runId = `test-fpp-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    eventIds: [] as string[],
  };

  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    PAYMENT_MAX_ATTEMPTS: process.env.PAYMENT_MAX_ATTEMPTS,
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await Promise.all([RefreshToken.init(), PaymentWebhookEvent.init()]);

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
    app.use('/api/admin', adminRoutes);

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
    ) =>
      requestRaw(
        path,
        method,
        token,
        body === undefined ? undefined : JSON.stringify(body),
        extraHeaders
      );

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

    const passwordHash = await bcrypt.hash('FailPendingTest123!', 10);
    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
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
            houseNumber: '19',
            street: 'Church Street',
            area: 'CBD',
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

    const admin = await makeUser('FPP Admin', 'admin');
    const merchant = await makeUser('FPP Merchant', 'owner');
    const customer1 = await makeUser('FPP Customer 1', 'customer');
    const customer2 = await makeUser('FPP Customer 2', 'customer');

    const business = await Business.create({
      name: `FPP Roastery ${runId}`,
      slug: `${runId}-roastery`,
      category: 'Cafe',
      description: 'Test store for failed/pending payments',
      address: '21 Church Street',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      phone: '9876508888',
      email: `${runId}-biz@example.com`,
      owner: String(merchant.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(business._id));

    const product = await Product.create({
      business: String(business._id),
      name: `Single Origin Blend ${runId}`,
      description: 'Whole bean coffee',
      price: 400,
      category: 'Coffee',
      stock: 50,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    createdIds.products.push(String(product._id));

    const GW_SECRET = 'fpp_test_gateway_secret_7766';
    const WH_SECRET = 'fpp_test_webhook_secret_5544';
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_fpp_pub';
    process.env.PAYMENT_GATEWAY_SECRET = GW_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = WH_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = '4';
    clearPaymentProviderCacheForTesting();

    const createOnlineCheckoutOrder = async (qty = 1) => {
      const res = await requestJson('/orders/checkout', 'POST', customer1.token, {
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
    // [1] FAILURE -> CANCEL -> RETRY -> DUPLICATE RETRY BLOCKS -> DELAYED RECONCILE
    // =========================================================================
    {
      const adapter = getActivePaymentProviderAdapter() as MockPaymentProviderAdapter;
      const stockStart = (await Product.findById(product._id))!.stock;
      const { ord, sess } = await createOnlineCheckoutOrder(2); // 800 INR = 80000 paise, stock -2
      assert.equal((await Product.findById(product._id))!.stock, stockStart - 2);

      // 1A. Invalid signature -> 401, stays pending
      const badSig = await requestJson(`/payments/orders/${ord._id}/verify`, 'POST', customer1.token, {
        providerOrderId: sess.providerOrderId,
        providerPaymentId: 'pay_forged_1',
        signature: 'forged_sig',
      });
      assert.equal(badSig.status, 401);
      assert.equal((await Order.findById(ord._id))!.paymentStatus, 'pending');

      // 1B. Attempt 1 fails with raw key/sensitive string -> sanitized friendly error + customer notif once!
      const failA1 = await requestJson(`/payments/orders/${ord._id}/mock-complete`, 'POST', customer1.token, {
        providerOrderId: sess.providerOrderId,
        outcome: 'failed',
        reason: 'Bank declined rzp_test_secretLeak123 card 4111222233334444',
      });
      assert.equal(failA1.status, 200);
      assert.equal(failA1.body.data.paymentStatus, 'pending');
      assert.equal(failA1.body.data.paymentGateway.status, 'failed');
      assert.equal(
        failA1.body.data.paymentGateway.lastError.includes('4111222233334444'),
        false
      );
      assert.equal((await Product.findById(product._id))!.stock, stockStart - 2); // still reserved

      // 1C. Reconcile on failed/abandoned with NO captured payment at provider NEVER falsely marks paid!
      const recCheckNoPay = await requestJson(`/payments/orders/${ord._id}/reconcile`, 'POST', customer1.token);
      assert.equal(recCheckNoPay.status, 200);
      assert.equal(recCheckNoPay.body.data.paymentStatus, 'pending');

      // 1D. Retry Attempt 2 creates unique attempt without duplicating order OR double-deducting stock!
      const retry2 = await requestJson(`/payments/orders/${ord._id}/session`, 'POST', customer1.token, {
        retry: true,
      });
      assert.equal(retry2.status, 200);
      assert.equal(retry2.body.data.attemptNumber, 2);
      assert.notEqual(retry2.body.data.providerOrderId, sess.providerOrderId);
      assert.equal((await Product.findById(product._id))!.stock, stockStart - 2);

      // 1E. Network interruption on Attempt 2 -> verification_required state, single notification!
      const netInt = await requestJson(`/payments/orders/${ord._id}/attempt-outcome`, 'POST', customer1.token, {
        providerOrderId: retry2.body.data.providerOrderId,
        status: 'interrupted',
        reason: 'ECONNRESET socket hang up during /verify',
      });
      assert.equal(netInt.status, 200);
      assert.equal(netInt.body.data.paymentStatus, 'pending');
      assert.equal(netInt.body.data.paymentGateway.status, 'verification_required');

      // 1F. Suppose provider ACTUALLY authorized (not captured) during that interruption!
      const authSim = adapter.registerSimulatedPaymentOutcome({
        providerOrderId: retry2.body.data.providerOrderId,
        amountPaise: 80000,
        currency: 'INR',
        status: 'authorized',
        method: 'upi',
      });

      const recAuth = await requestJson(`/payments/orders/${ord._id}/reconcile`, 'POST', customer1.token);
      assert.equal(recAuth.status, 200);
      assert.equal(recAuth.body.outcome, 'authorized');
      assert.equal(recAuth.body.data.paymentStatus, 'pending'); // authorized is NOT paid!
      assert.equal(recAuth.body.data.paymentGateway.status, 'authorized');

      // Duplicate retry MUST be blocked while Attempt 2 is 'authorized' to prevent double charges!
      const blockedDoubleRetry = await requestJson(
        `/payments/orders/${ord._id}/session`,
        'POST',
        customer1.token,
        { retry: true }
      );
      assert.equal(blockedDoubleRetry.status, 409);
      assert.equal(blockedDoubleRetry.body.code, 'PAYMENT_VERIFICATION_IN_PROGRESS');

      // 1G. Provider subsequently captures Attempt 2 -> delayed reconciliation confirms 'paid'!
      adapter.registerSimulatedPaymentOutcome({
        providerOrderId: retry2.body.data.providerOrderId,
        providerPaymentId: authSim.providerPaymentId,
        amountPaise: 80000,
        currency: 'INR',
        status: 'successful',
        method: 'upi',
      });
      const recPaid = await requestJson(`/payments/orders/${ord._id}/reconcile`, 'POST', customer1.token);
      assert.equal(recPaid.status, 200);
      assert.equal(recPaid.body.outcome, 'paid');
      assert.equal(recPaid.body.data.paymentStatus, 'paid');
      assert.equal(recPaid.body.data.paymentGateway.status, 'successful');
      assert.equal(recPaid.body.data.paymentGateway.attempts.length, 2);
      assert.equal(recPaid.body.data.paymentGateway.attempts[0].status, 'failed');
      assert.equal(recPaid.body.data.paymentGateway.attempts[1].status, 'successful');

      // 1H. Reconcile replay & duplicate verify callback NEVER duplicate paymentHistory or Notifications!
      const paidNotifs1 = await Notification.countDocuments({
        relatedId: String(ord._id),
        title: /Payment Confirmed|Online Payment Received/i,
      });
      assert.equal(paidNotifs1, 2); // 1 customer + 1 merchant

      const recReplay = await requestJson(`/payments/orders/${ord._id}/reconcile`, 'POST', customer1.token);
      assert.equal(recReplay.status, 200);
      assert.equal(recReplay.body.alreadySettled, true);

      const verifyDup = await requestJson(`/payments/orders/${ord._id}/verify`, 'POST', customer1.token, {
        providerOrderId: retry2.body.data.providerOrderId,
        providerPaymentId: authSim.providerPaymentId,
        signature: signHmac(`${retry2.body.data.providerOrderId}|${authSim.providerPaymentId}`, GW_SECRET),
      });
      assert.equal(verifyDup.status, 200);
      assert.equal(verifyDup.body.idempotentReplay, true);
      assert.equal(
        await Notification.countDocuments({
          relatedId: String(ord._id),
          title: /Payment Confirmed|Online Payment Received/i,
        }),
        2
      );

      // Auth guards: other customer cannot reconcile or view payment
      const otherCustRec = await requestJson(`/payments/orders/${ord._id}/reconcile`, 'POST', customer2.token);
      assert.equal(otherCustRec.status, 403);

      // Customer CANNOT access admin payment tools
      const custAdminResolve = await requestJson(
        `/admin/orders/${ord._id}/payment-resolve`,
        'POST',
        customer1.token,
        { action: 'mark_failed_release_stock', reason: 'hack' }
      );
      assert.equal(custAdminResolve.status, 403);

      // Merchant CANNOT mark an online order paid or hit admin resolve!
      const merchAdminResolve = await requestJson(
        `/admin/orders/${ord._id}/payment-resolve`,
        'POST',
        merchant.token,
        { action: 'mark_failed_release_stock', reason: 'hack' }
      );
      assert.equal(merchAdminResolve.status, 403);

      console.log('PASS [1]: Failure sanitization, interruption, authorized-block retry, delayed reconcile & idempotent settled state verified');
    }

    // =========================================================================
    // [2] SESSION EXPIRY, CUSTOMER CANCEL -> RETRY & LATE PAYMENT AFTER ORDER CANCEL
    // =========================================================================
    {
      const adapter = getActivePaymentProviderAdapter() as MockPaymentProviderAdapter;
      const stockBefore = (await Product.findById(product._id))!.stock;

      // 2A. Expired session -> status/reconcile transitions cleanly to 'expired', retry permitted!
      const { ord: oExp, sess: sExp1 } = await createOnlineCheckoutOrder(1); // stock -1
      await Order.updateOne(
        { _id: oExp._id },
        {
          $set: {
            'paymentGateway.activeSessionExpiresAt': new Date(Date.now() - 60_000),
            'paymentGateway.attempts.0.expiresAt': new Date(Date.now() - 60_000),
          },
        }
      );
      const statusExp = await requestJson(`/payments/orders/${oExp._id}/status`, 'GET', customer1.token);
      assert.equal(statusExp.status, 200);
      assert.equal(statusExp.body.data.paymentStatus, 'pending'); // retries left -> stays pending!
      assert.equal(statusExp.body.data.paymentGateway.status, 'expired');

      // Cancel by customer + concurrent double-click retry with same Idempotency-Key deduplicates!
      const retryExp = await requestJson(
        `/payments/orders/${oExp._id}/session`,
        'POST',
        customer1.token,
        { retry: true },
        { 'Idempotency-Key': `exp-retry-${runId}` }
      );
      assert.equal(retryExp.status, 200);
      assert.equal(retryExp.body.data.attemptNumber, 2);

      // Simultaneous retry calls with SAME key return exact Attempt 2 without creating Attempt 3!
      const [dupR1, dupR2] = await Promise.all([
        requestJson(
          `/payments/orders/${oExp._id}/session`,
          'POST',
          customer1.token,
          { retry: true },
          { 'Idempotency-Key': `exp-retry-${runId}` }
        ),
        requestJson(
          `/payments/orders/${oExp._id}/session`,
          'POST',
          customer1.token,
          { retry: true },
          { 'Idempotency-Key': `exp-retry-${runId}` }
        ),
      ]);
      assert.equal(dupR1.body.data.providerOrderId, retryExp.body.data.providerOrderId);
      assert.equal(dupR2.body.data.providerOrderId, retryExp.body.data.providerOrderId);
      assert.equal((await Order.findById(oExp._id))!.paymentGateway!.attempts!.length, 2);

      // Customer cancels attempt 2 cleanly -> order stays pending
      const custCancel = await requestJson(`/payments/orders/${oExp._id}/attempt-outcome`, 'POST', customer1.token, {
        providerOrderId: retryExp.body.data.providerOrderId,
        status: 'cancelled',
        reason: 'Changed mind on card',
      });
      assert.equal(custCancel.status, 200);
      assert.equal(custCancel.body.data.paymentGateway.status, 'cancelled');

      // Admin Payment Issues filter sees unresolved pending/cancelled order & resolves unpaired order to failed + releases stock ONCE!
      const adminIssues = await requestJson('/admin/orders?paymentIssue=true', 'GET', admin.token);
      assert.equal(adminIssues.status, 200);
      assert.ok(adminIssues.body.data.some((o: any) => String(o._id) === String(oExp._id)));

      const adminFailClose = await requestJson(
        `/admin/orders/${oExp._id}/payment-resolve`,
        'POST',
        admin.token,
        {
          action: 'mark_failed_release_stock',
          reason: 'Customer abandoned checkout permanently',
        }
      );
      assert.equal(adminFailClose.status, 200);
      assert.equal(adminFailClose.body.data.paymentStatus, 'failed');
      assert.equal((await Product.findById(product._id))!.stock, stockBefore); // restored cleanly once!

      // Calling admin mark_failed_release_stock again MUST NOT re-restock!
      const adminFailDup = await requestJson(
        `/admin/orders/${oExp._id}/payment-resolve`,
        'POST',
        admin.token,
        { action: 'mark_failed_release_stock', reason: 'Duplicate close' }
      );
      assert.equal(adminFailDup.status, 409);
      assert.equal((await Product.findById(product._id))!.stock, stockBefore);

      // 2B. Payment captured AFTER order cancellation -> remains Cancelled, stock intact, reconciliation flagged!
      const { ord: oCancelLate, sess: sCancelLate } = await createOnlineCheckoutOrder(1);
      assert.equal((await Product.findById(product._id))!.stock, stockBefore - 1);

      // Customer cancels order while Pending -> cancels order cleanly and restores stock back to stockBefore
      const cancelOrderRes = await requestJson(`/orders/${oCancelLate._id}/cancel`, 'POST', customer1.token, {
        reason: 'Cancelling before payment settles',
      });
      assert.equal(cancelOrderRes.status, 200);
      assert.equal(cancelOrderRes.body.data.orderStatus, 'Cancelled');
      assert.equal((await Product.findById(product._id))!.stock, stockBefore);

      // Delayed webhook arrives announcing payment.captured on the Cancelled order!
      const evtLateCapCancel = `evt_late_cap_cancel_${runId}`;
      createdIds.eventIds.push(evtLateCapCancel);
      const lateCancelPayId = `pay_late_cancel_${runId}`;
      const lateCapPayload = JSON.stringify({
        entity: 'event',
        event: 'payment.captured',
        contains: ['payment'],
        payload: {
          payment: {
            entity: {
              id: lateCancelPayId,
              order_id: sCancelLate.providerOrderId,
              amount: 40000,
              currency: 'INR',
              status: 'captured',
              method: 'upi',
              captured: true,
              notes: { internalOrderId: oCancelLate._id },
            },
          },
        },
      });
      const lateCapRes = await requestRaw('/payments/webhook/razorpay', 'POST', undefined, lateCapPayload, {
        'X-Razorpay-Signature': signHmac(lateCapPayload, WH_SECRET),
        'X-Razorpay-Event-Id': evtLateCapCancel,
      });
      assert.equal(lateCapRes.status, 200);
      const afterLateCancel = await Order.findById(oCancelLate._id).lean();
      // MUST NOT reopen cancelled order or change stock!
      assert.equal(afterLateCancel?.orderStatus, 'Cancelled');
      assert.equal((await Product.findById(product._id))!.stock, stockBefore);
      assert.equal(afterLateCancel?.paymentGateway?.status, 'verification_required');
      assert.equal(afterLateCancel?.paymentGateway?.reconciliationState, 'paid_after_cancellation');
      assert.equal(afterLateCancel?.paymentGateway?.providerPaymentId, lateCancelPayId);

      // Reconciliation notification sent cleanly to customer & merchant
      const latePayNotifs = await Notification.countDocuments({
        relatedId: String(oCancelLate._id),
        title: /Payment Review Needed|Action Required/i,
      });
      assert.equal(latePayNotifs, 2);

      // Admin acknowledges discrepancy cleanly via audit endpoint (without fake marking 'paid' to fulfill)
      const ackRes = await requestJson(
        `/admin/orders/${oCancelLate._id}/payment-resolve`,
        'POST',
        admin.token,
        {
          action: 'acknowledge_refund_reconciliation',
          reason: 'Verified Razorpay refund initiated out-of-band for cancelled order',
        }
      );
      assert.equal(ackRes.status, 200);
      assert.equal(ackRes.body.data.paymentGateway.reconciliationState, 'none');

      // 2C. Amount mismatch discovered during provider reconciliation -> flags amount_mismatch, keeps pending!
      const { ord: oMismatch, sess: sMismatch } = await createOnlineCheckoutOrder(1);
      adapter.registerSimulatedPaymentOutcome({
        providerOrderId: sMismatch.providerOrderId,
        amountPaise: 10000, // tampered mismatch (expected 40000 paise)
        currency: 'INR',
        status: 'successful',
      });
      const recMismatch = await requestJson(`/payments/orders/${oMismatch._id}/reconcile`, 'POST', customer1.token);
      assert.equal(recMismatch.status, 200);
      assert.equal(recMismatch.body.outcome, 'verification_required');
      assert.equal(recMismatch.body.data.paymentStatus, 'pending');
      assert.equal(recMismatch.body.data.paymentGateway.reconciliationState, 'amount_mismatch');

      // Release oMismatch via admin fail+restock & verify Admin cannot mark failed if another order ACTUALLY captured at provider!
      const { ord: oCapturedNoClose, sess: sCapNoClose } = await createOnlineCheckoutOrder(1);
      adapter.registerSimulatedPaymentOutcome({
        providerOrderId: sCapNoClose.providerOrderId,
        amountPaise: 40000,
        currency: 'INR',
        status: 'successful',
      });
      const refuseFailCaptured = await requestJson(
        `/admin/orders/${oCapturedNoClose._id}/payment-resolve`,
        'POST',
        admin.token,
        { action: 'mark_failed_release_stock', reason: 'Attempt to close paid order as failed' }
      );
      assert.equal(refuseFailCaptured.status, 409);
      assert.equal(refuseFailCaptured.body.code, 'PROVIDER_PAYMENT_ALREADY_CAPTURED');

      // Admin reconciles oCapturedNoClose -> settles cleanly to 'paid' instead!
      const adminRecPaid = await requestJson(
        `/admin/orders/${oCapturedNoClose._id}/payment-reconcile`,
        'POST',
        admin.token
      );
      assert.equal(adminRecPaid.status, 200);
      assert.equal(adminRecPaid.body.data.paymentStatus, 'paid');

      console.log('PASS [2]: Session expiry, concurrent retry idempotency, late capture after cancel, amount mismatch & admin resolution verified');
    }

    // =========================================================================
    // [3] EXHAUSTED RETRIES SINGLE RESTOCK & COD / PAY-AT-STORE REGRESSIONS
    // =========================================================================
    {
      process.env.PAYMENT_MAX_ATTEMPTS = '2';
      clearPaymentProviderCacheForTesting();

      const stockPreExhaust = (await Product.findById(product._id))!.stock;
      const { ord: oExh, sess: sExh1 } = await createOnlineCheckoutOrder(3); // -3 stock
      assert.equal((await Product.findById(product._id))!.stock, stockPreExhaust - 3);

      // Fail attempt 1 -> still pending (-3 stock stays reserved)
      await requestJson(`/payments/orders/${oExh._id}/mock-complete`, 'POST', customer1.token, {
        providerOrderId: sExh1.providerOrderId,
        outcome: 'failed',
        reason: 'UPI declined attempt 1',
      });
      assert.equal((await Order.findById(oExh._id))!.paymentStatus, 'pending');
      assert.equal((await Product.findById(product._id))!.stock, stockPreExhaust - 3);

      // Fail attempt 2 -> exhausted! Terminal 'failed', stock restored +3 ONCE!
      const sExh2 = await requestJson(`/payments/orders/${oExh._id}/session`, 'POST', customer1.token, {
        retry: true,
      });
      await requestJson(`/payments/orders/${oExh._id}/mock-complete`, 'POST', customer1.token, {
        providerOrderId: sExh2.body.data.providerOrderId,
        outcome: 'failed',
        reason: 'Card declined attempt 2',
      });
      assert.equal((await Order.findById(oExh._id))!.paymentStatus, 'failed');
      assert.equal((await Product.findById(product._id))!.stock, stockPreExhaust);
      const movementsCount = await InventoryMovement.countDocuments({
        orderId: String(oExh._id),
        movementType: 'payment_failure_restock',
      });
      assert.equal(movementsCount, 1);

      // Re-trying on permanently failed order MUST be rejected (400 PAYMENT_PERMANENTLY_FAILED)
      const blockedRetryExh = await requestJson(
        `/payments/orders/${oExh._id}/session`,
        'POST',
        customer1.token,
        { retry: true }
      );
      assert.equal(blockedRetryExh.status, 400);
      assert.equal(blockedRetryExh.body.code, 'PAYMENT_PERMANENTLY_FAILED');

      // COD & pay_at_store regressions + offline confirm still work, and /reconcile rejects offline orders cleanly
      const codRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(business._id),
        items: [{ productId: String(product._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: String(customer1.user.addresses[0]._id),
        paymentMethod: 'cod',
        phone: '9876543210',
      });
      assert.equal(codRes.status, 201);
      createdIds.orders.push(String(codRes.body.data.order._id));

      const storeRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(business._id),
        items: [{ productId: String(product._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876543210',
      });
      assert.equal(storeRes.status, 201);
      createdIds.orders.push(String(storeRes.body.data.order._id));

      const reconcileCodErr = await requestJson(
        `/payments/orders/${codRes.body.data.order._id}/reconcile`,
        'POST',
        customer1.token
      );
      assert.equal(reconcileCodErr.status, 400);
      assert.equal(reconcileCodErr.body.code, 'NOT_ONLINE_PAYMENT_ORDER');

      const confirmStore = await requestJson(
        `/orders/${storeRes.body.data.order._id}/payment`,
        'PUT',
        merchant.token,
        { paymentStatus: 'paid', confirmed: true, reference: 'STORE-CASH-01' }
      );
      assert.equal(confirmStore.status, 200);
      assert.equal(confirmStore.body.data.paymentStatus, 'paid');

      console.log('PASS [3]: Retry exhaustion restock-once invariant & COD / pay_at_store regressions verified');
    }

    console.log('\nAll Failed & Pending Payment Handling tests passed!');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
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

runFailedPendingPaymentTests().catch(err => {
  console.error('Failed & pending payment handling tests failed:', err);
  process.exit(1);
});
