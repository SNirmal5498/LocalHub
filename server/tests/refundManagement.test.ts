import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();

import {
  AuditLog,
  Business,
  InventoryMovement,
  Notification,
  Order,
  PaymentWebhookEvent,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import {
  clearPaymentProviderCacheForTesting,
  getActivePaymentProviderAdapter,
} from '../services/paymentProvider/registry.js';
import { MockPaymentProviderAdapter } from '../services/paymentProvider/adapters/mock.adapter.js';

function signHmac(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

async function runRefundManagementTests() {
  const runId = `RFNDMGT-${Date.now()}`;
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };

  process.env.PAYMENT_GATEWAY_MODE = 'mock';
  process.env.PAYMENT_GATEWAY_KEY = 'pk_test_mock_localhub';
  process.env.PAYMENT_GATEWAY_SECRET = 'mock_gw_secret_refund_test';
  process.env.PAYMENT_WEBHOOK_SECRET = 'mock_wh_secret_refund_test';
  clearPaymentProviderCacheForTesting();

  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    webhookEvents: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      Notification.init(),
      AuditLog.init(),
      InventoryMovement.init(),
      PaymentWebhookEvent.init(),
    ]);

    const app = express();
    app.use(
      '/api/payments/webhook',
      express.raw({ type: '*/*' }),
      (req, _res, next) => {
        if (Buffer.isBuffer(req.body)) {
          (req as any).rawBody = req.body.toString('utf8');
        }
        next();
      }
    );
    app.use('/api/payments/webhook/razorpay', (_req, _res, next) => next());
    app.use(express.json());
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string | null,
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

    const pwHash = await bcrypt.hash('RefundPass123!', 10);
    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const u = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876543210',
        password: pwHash,
        role,
        status: 'active',
        addresses: [
          {
            _id: `${runId}-${name.replace(/\s+/g, '')}-addr`,
            label: 'Home',
            addressType: 'Home',
            fullName: name,
            phone: '9876543210',
            houseNumber: '42',
            street: 'MG Road',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560001',
            country: 'India',
            isDefault: true,
          },
        ],
      });
      createdIds.users.push(String(u._id));
      return { user: u, token: signToken(u) };
    };

    const admin1 = await makeUser('Admin Refund', 'admin');
    const merchant1 = await makeUser('Merchant One', 'owner');
    const merchant2 = await makeUser('Merchant Two', 'owner');
    const customer1 = await makeUser('Customer One', 'customer');
    const customer2 = await makeUser('Customer Two', 'customer');

    const biz1 = await Business.create({
      owner: String(merchant1.user._id),
      name: `${runId} Gourmet Market`,
      slug: `${runId.toLowerCase()}-gourmet`,
      category: 'Grocery',
      phone: '9876500001',
      address: '10 Church St',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(biz1._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'Artisan Espresso Beans',
      price: 500,
      stock: 100,
      trackInventory: true,
      isAvailable: true,
    });
    createdIds.products.push(String(prod1._id));

    const createPaidOnlineOrder = async (amountRupees: number, overrides: Record<string, any> = {}) => {
      const qty = Math.max(1, Math.round(amountRupees / 500));
      const orderNum = `${runId}-${createdIds.orders.length + 1}-${Math.floor(100 + Math.random() * 899)}`;
      const payRef = `pay_mock_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const ordRef = `order_mock_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
      const ord = await Order.create({
        orderNumber: orderNum,
        customer: String(customer1.user._id),
        customerName: customer1.user.name,
        business: String(biz1._id),
        businessName: biz1.name,
        items: [
          {
            product: String(prod1._id),
            name: prod1.name,
            price: amountRupees / qty,
            quantity: qty,
            lineSubtotal: amountRupees,
          },
        ],
        subtotal: amountRupees,
        discount: 0,
        deliveryFee: 0,
        taxAmount: 0,
        totalAmount: amountRupees,
        capturedAmount: amountRupees,
        refundedAmount: 0,
        refundVersion: 0,
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        paymentReference: payRef,
        paymentConfirmedBy: 'payment_gateway',
        paymentConfirmedAt: new Date(),
        orderStatus: 'Completed',
        paymentGateway: {
          providerKey: 'mock_pay',
          providerLabel: 'LocalHub Test Payment Gateway (Sandbox)',
          isMockAdapter: true,
          status: 'successful',
          providerOrderId: ordRef,
          providerPaymentId: payRef,
          providerMethod: 'upi',
          amount: amountRupees,
          amountPaise: Math.round(amountRupees * 100),
          currency: 'INR',
          attemptCount: 1,
          maxAttempts: 5,
          verifiedAt: new Date(),
          verifiedSource: 'checkout_verify',
        },
        ...overrides,
      });
      createdIds.orders.push(String(ord._id));
      return ord;
    };

    // =========================================================================
    // [1] Eligibility, Ownership RBAC, Merchant Restriction & Admin Rejection
    // =========================================================================
    {
      // Ineligible: unpaid order, authorized-only (uncaptured), active Preparing order
      const unpaidOrd = await createPaidOnlineOrder(500, {
        paymentStatus: 'pending',
        capturedAmount: 0,
        orderStatus: 'Cancelled',
        'paymentGateway.status': 'pending',
      });
      const authOnlyOrd = await createPaidOnlineOrder(500, {
        paymentStatus: 'pending',
        capturedAmount: 0,
        orderStatus: 'Cancelled',
        paymentGateway: {
          providerKey: 'mock_pay',
          providerLabel: 'Sandbox',
          isMockAdapter: true,
          status: 'authorized',
          providerOrderId: 'order_mock_AUTHONLY',
          providerPaymentId: 'pay_mock_AUTHONLY',
          amount: 500,
          amountPaise: 50000,
          currency: 'INR',
        },
      });
      const preparingPaidOrd = await createPaidOnlineOrder(500, { orderStatus: 'Preparing' });
      const failedFulfilOrd = await createPaidOnlineOrder(500, {
        orderStatus: 'Out for Delivery',
        deliveryType: 'delivery',
        deliveryFailure: {
          status: 'final_failure',
          code: 'delivery_attempt_failed',
          category: 'final',
          reason: 'Max delivery attempts exhausted',
          nextAction: 'Refund eligible',
          source: 'merchant',
          attemptCount: 3,
          maxAttempts: 3,
          retryCount: 3,
          maxRetries: 3,
          canRetry: false,
          requiresManualAction: true,
          providerCancellationStatus: 'not_applicable',
        },
      });

      const rUnpaid = await requestJson(`/orders/${unpaidOrd._id}/refund-request`, 'POST', customer1.token, {
        reason: 'Order cancelled after payment',
      });
      assert.equal(rUnpaid.status, 400);

      const rAuth = await requestJson(`/orders/${authOnlyOrd._id}/refund-request`, 'POST', customer1.token, {
        reason: 'Order cancelled after payment',
      });
      assert.equal(rAuth.status, 400);

      const rPrep = await requestJson(
        `/orders/${preparingPaidOrd._id}/refund-request`,
        'POST',
        customer1.token,
        { reason: 'Changed my mind' }
      );
      assert.equal(rPrep.status, 400);

      // Failed fulfilment IS eligible!
      const rFailFul = await requestJson(
        `/orders/${failedFulfilOrd._id}/refund-request`,
        'POST',
        customer1.token,
        { reason: 'Fulfilment or delivery failed', explanation: '3 failed delivery attempts' }
      );
      assert.equal(rFailFul.status, 201);

      // Unauthorized customer blocked (403)
      const crossCustReq = await requestJson(
        `/orders/${failedFulfilOrd._id}/refund-request`,
        'POST',
        customer2.token,
        { reason: 'Order cancelled after payment' }
      );
      assert.equal(crossCustReq.status, 403);

      const crossCustRead = await requestJson(
        `/orders/${failedFulfilOrd._id}/refunds`,
        'GET',
        customer2.token
      );
      assert.equal(crossCustRead.status, 403);

      // Merchant2 (other merchant) cannot access Merchant1's order refunds or add notes
      const otherMercNote = await requestJson(
        `/orders/${failedFulfilOrd._id}/refund-request/merchant-note`,
        'POST',
        merchant2.token,
        { note: 'Spoofed store note' }
      );
      assert.equal(otherMercNote.status, 403);

      // Owning merchant CAN add informational review note, CANNOT approve or initiate gateway refund (403)!
      const mercNote = await requestJson(
        `/orders/${failedFulfilOrd._id}/refund-request/merchant-note`,
        'POST',
        merchant1.token,
        { note: 'Confirmed with driver that package returned to store.' }
      );
      assert.equal(mercNote.status, 200);
      assert.equal(
        mercNote.body.data.refundRequest.merchantNote,
        'Confirmed with driver that package returned to store.'
      );

      const mercApprove = await requestJson(
        `/orders/${failedFulfilOrd._id}/refund-request/review`,
        'POST',
        merchant1.token,
        { action: 'approve' }
      );
      assert.equal(mercApprove.status, 403, 'Merchant MUST be blocked (403) from approving gateway refund');

      const mercAdminReviewRoute = await requestJson(
        `/admin/refunds/${mercNote.body.data.refundRequest.refundId}/review`,
        'POST',
        merchant1.token,
        { action: 'approve' }
      );
      assert.equal(mercAdminReviewRoute.status, 403);

      const mercAdminInitiateRoute = await requestJson(
        `/admin/refunds/${mercNote.body.data.refundRequest.refundId}/initiate`,
        'POST',
        merchant1.token,
        {}
      );
      assert.equal(mercAdminInitiateRoute.status, 403);

      const mercManualOutcome = await requestJson(
        `/orders/${failedFulfilOrd._id}/payment`,
        'PUT',
        merchant1.token,
        { paymentStatus: 'refunded', reason: 'Try force online refund', reference: 'MANUAL-REF' }
      );
      assert.equal(mercManualOutcome.status, 403, 'Direct manual refunded mutation blocked for online orders');

      // Admin can inspect via /admin/refunds and reject cleanly with reason
      const refundIdFF = String(mercNote.body.data.refundRequest.refundId);
      const adminListRes = await requestJson('/admin/refunds?status=Requested', 'GET', admin1.token);
      assert.equal(adminListRes.status, 200);
      assert.ok(adminListRes.body.data.some((x: any) => x.refund.refundId === refundIdFF));

      const adminRejectNoReason = await requestJson(
        `/admin/refunds/${refundIdFF}/review`,
        'POST',
        admin1.token,
        { action: 'reject', reason: 'no' }
      );
      assert.equal(adminRejectNoReason.status, 400);

      const adminRejectOk = await requestJson(
        `/admin/refunds/${refundIdFF}/review`,
        'POST',
        admin1.token,
        { action: 'reject', reason: 'Redelivery rescheduled with customer agreement.' }
      );
      assert.equal(adminRejectOk.status, 200);
      assert.equal(adminRejectOk.body.data.refund.status, 'Rejected');

      console.log('PASS [1]: Eligibility, ownership RBAC, merchant info note vs 403 gateway block & admin rejection verified');
    }

    // =========================================================================
    // [2] Full Refund Lifecycle: Approve != Refunded -> Initiate Pending -> Sync / Webhook -> Deduplicated Settlement
    // =========================================================================
    {
      const fullOrd = await createPaidOnlineOrder(750, { orderStatus: 'Cancelled' });

      // Idempotent duplicate submit via Idempotency-Key + non-key double-click rejection
      const idemKey = `idem-${runId}-full`;
      const sub1 = await requestJson(
        `/orders/${fullOrd._id}/refund-request`,
        'POST',
        customer1.token,
        { reason: 'Order cancelled after payment', explanation: 'Customer cancelled in time' },
        { 'Idempotency-Key': idemKey }
      );
      assert.equal(sub1.status, 201);
      const refundId = String(sub1.body.data.refundRequest.refundId);
      assert.ok(String(sub1.body.data.refundRequest.refundReference).startsWith(`RFND-${fullOrd.orderNumber}-`));

      const subReplay = await requestJson(
        `/orders/${fullOrd._id}/refund-request`,
        'POST',
        customer1.token,
        { reason: 'Order cancelled after payment' },
        { 'Idempotency-Key': idemKey }
      );
      assert.equal(subReplay.status, 201);
      assert.equal(subReplay.body.data.refunds.length, 1, 'Idempotency-Key replay must not duplicate refund record');

      // Double-click without key on full-covered order rejected 409
      const dupSub = await requestJson(`/orders/${fullOrd._id}/refund-request`, 'POST', customer1.token, {
        reason: 'Duplicate payment',
      });
      assert.equal(dupSub.status, 409);

      // Admin Approve -> Status is Approved, paymentStatus STILL paid, refundedAmount STILL 0
      const appr = await requestJson(`/admin/refunds/${refundId}/review`, 'POST', admin1.token, {
        action: 'approve',
        reason: 'Eligible cancellation verified',
      });
      assert.equal(appr.status, 200);
      assert.equal(appr.body.data.refund.status, 'Approved');
      assert.equal(appr.body.data.order.paymentStatus, 'paid');
      assert.equal(appr.body.data.order.refundedAmount || 0, 0);

      // Concurrent duplicate provider initiation blocked/deduplicated (only 1 mock refund created!)
      const [initA, initB] = await Promise.all([
        requestJson(`/admin/refunds/${refundId}/initiate`, 'POST', admin1.token, {}),
        requestJson(`/admin/refunds/${refundId}/initiate`, 'POST', admin1.token, {}),
      ]);
      const statuses = [initA.status, initB.status].sort();
      assert.ok(statuses.includes(200), 'One concurrent initiate must succeed');
      const winInit = initA.status === 200 ? initA : initB;
      assert.equal(
        winInit.body.data.refund.status,
        'Pending',
        'Gateway initiation must enter Pending rather than falsely marking Successful'
      );
      assert.equal(winInit.body.data.order.paymentStatus, 'paid');
      assert.equal(winInit.body.data.order.refundedAmount || 0, 0);
      const rfndRef = String(winInit.body.data.refund.providerRefundReference);
      assert.ok(rfndRef.startsWith('rfnd_mock_'));

      // Verify notifications exist for customer (received, approved, pending) & admin (new request)
      const custNotifsBefore = await Notification.countDocuments({
        user: String(customer1.user._id),
        relatedId: String(fullOrd._id),
      });
      assert.ok(custNotifsBefore >= 3, 'Customer should receive received, approved, and pending notifications');
      const adminNotifs = await Notification.countDocuments({
        user: String(admin1.user._id),
        relatedId: String(fullOrd._id),
      });
      assert.ok(adminNotifs >= 1, 'Admin should receive notification for new refund request');

      // Verified refund.processed webhook arrives twice -> first settles cleanly, second deduplicated without duplicate notification
      const whPayload = {
        event: 'refund.processed',
        event_id: `evt-${runId}-full-proc`,
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          refund: {
            entity: {
              id: rfndRef,
              entity: 'refund',
              amount: 75000,
              currency: 'INR',
              payment_id: fullOrd.paymentReference,
              receipt: winInit.body.data.refund.refundReference,
              status: 'processed',
              notes: { internalOrderId: String(fullOrd._id) },
            },
          },
        },
      };
      const rawWh = JSON.stringify(whPayload);
      const sigWh = signHmac(rawWh, process.env.PAYMENT_WEBHOOK_SECRET!);

      const wh1 = await requestJson('/payments/webhook/razorpay', 'POST', undefined, rawWh, {
        'x-razorpay-signature': sigWh,
      });
      assert.equal(wh1.status, 200);
      assert.equal(wh1.body.duplicate, false);
      assert.equal(wh1.body.paymentStatus, 'refunded');

      const custNotifsAfterSettle = await Notification.countDocuments({
        user: String(customer1.user._id),
        relatedId: String(fullOrd._id),
      });
      assert.equal(custNotifsAfterSettle, custNotifsBefore + 1);

      const whDup = await requestJson('/payments/webhook/razorpay', 'POST', undefined, rawWh, {
        'x-razorpay-signature': sigWh,
      });
      assert.equal(whDup.status, 200);
      assert.equal(whDup.body.duplicate, true);
      assert.equal(
        await Notification.countDocuments({
          user: String(customer1.user._id),
          relatedId: String(fullOrd._id),
        }),
        custNotifsAfterSettle,
        'Duplicate refund webhook MUST NOT create duplicate customer notifications'
      );

      // Delayed out-of-order refund.created & refund.failed webhooks MUST NOT downgrade Successful refund!
      const delayedCreated = JSON.stringify({
        ...whPayload,
        event: 'refund.created',
        event_id: `evt-${runId}-late-created`,
        payload: { refund: { entity: { ...whPayload.payload.refund.entity, status: 'pending' } } },
      });
      const dcRes = await requestJson('/payments/webhook/razorpay', 'POST', undefined, delayedCreated, {
        'x-razorpay-signature': signHmac(delayedCreated, process.env.PAYMENT_WEBHOOK_SECRET!),
      });
      assert.equal(dcRes.status, 200);
      assert.equal(dcRes.body.ignoredOutOfOrder, true);

      const delayedFailed = JSON.stringify({
        ...whPayload,
        event: 'refund.failed',
        event_id: `evt-${runId}-late-failed`,
        payload: {
          refund: {
            entity: { ...whPayload.payload.refund.entity, status: 'failed', error_description: 'Late noise' },
          },
        },
      });
      const dfRes = await requestJson('/payments/webhook/razorpay', 'POST', undefined, delayedFailed, {
        'x-razorpay-signature': signHmac(delayedFailed, process.env.PAYMENT_WEBHOOK_SECRET!),
      });
      assert.equal(dfRes.status, 200);
      assert.equal(dfRes.body.ignoredOutOfOrder, true);

      const finalOrd = await Order.findById(fullOrd._id).lean();
      assert.equal(finalOrd?.paymentStatus, 'refunded');
      assert.equal(finalOrd?.refundedAmount, 750);
      assert.equal(finalOrd?.refunds?.[0]?.status, 'Successful');
      assert.ok((finalOrd?.refunds?.[0]?.history?.length || 0) >= 5, 'Full audit history preserved');

      // Secrets must never appear in API responses
      assert.equal(JSON.stringify(appr.body).includes('mock_wh_secret'), false);

      console.log('PASS [2]: Full refund async Pending -> webhook Successful -> duplicate/delayed protection verified');
    }

    // =========================================================================
    // [3] Partial & Multiple Partial Refunds + Concurrent Requests Balance Guard
    // =========================================================================
    {
      const multiOrd = await createPaidOnlineOrder(1000, { orderStatus: 'Completed' });

      // Two concurrent ₹600 requests against ₹1,000 balance -> strictly 1 wins, 1 rejected!
      const [cA, cB] = await Promise.all([
        requestJson(`/orders/${multiOrd._id}/refund-request`, 'POST', customer1.token, {
          reason: 'Missing or wrong items',
          requestedAmount: 600,
        }),
        requestJson(`/orders/${multiOrd._id}/refund-request`, 'POST', customer1.token, {
          reason: 'Damaged or poor quality',
          requestedAmount: 600,
        }),
      ]);
      const okConc = [cA, cB].filter((r) => r.status === 201);
      const failConc = [cA, cB].filter((r) => r.status !== 201);
      assert.equal(okConc.length, 1, 'Only one concurrent ₹600 request may fit in ₹1000 balance');
      assert.equal(failConc.length, 1);

      // Submit valid second partial refund for remaining ₹400 simultaneously while first is active!
      const overRemain = await requestJson(
        `/orders/${multiOrd._id}/refund-request`,
        'POST',
        customer1.token,
        { reason: 'Approved return or dispute', requestedAmount: 450 }
      );
      assert.equal(overRemain.status, 400, 'Cannot request ₹450 when ₹600 is reserved in active request');

      const sub2 = await requestJson(
        `/orders/${multiOrd._id}/refund-request`,
        'POST',
        customer1.token,
        { reason: 'Approved return or dispute', requestedAmount: 400 }
      );
      assert.equal(sub2.status, 201);
      assert.equal(sub2.body.data.refunds.length, 2);

      const r1Id = String(sub2.body.data.refunds[0].refundId);
      const r2Id = String(sub2.body.data.refunds[1].refundId);

      // Approve and initiate both partial refunds -> Admin uses sync endpoint after settling mock refunds
      await requestJson(`/admin/refunds/${r1Id}/review`, 'POST', admin1.token, { action: 'approve' });
      const init1 = await requestJson(`/admin/refunds/${r1Id}/initiate`, 'POST', admin1.token, {});
      assert.equal(init1.status, 200);
      const rfnd1Ref = String(init1.body.data.refund.providerRefundReference);

      await requestJson(`/admin/refunds/${r2Id}/review`, 'POST', admin1.token, { action: 'approve' });
      const init2 = await requestJson(`/admin/refunds/${r2Id}/initiate`, 'POST', admin1.token, {});
      assert.equal(init2.status, 200);
      const rfnd2Ref = String(init2.body.data.refund.providerRefundReference);
      assert.notEqual(rfnd1Ref, rfnd2Ref, 'Each partial refund must receive distinct provider refund reference');

      // Settle R1 via mock adapter state + admin sync endpoint
      const mockAdapter = getActivePaymentProviderAdapter() as MockPaymentProviderAdapter;
      mockAdapter.setMockRefundOutcome(rfnd1Ref, 'processed');
      const sync1 = await requestJson(`/admin/refunds/${r1Id}/sync`, 'POST', admin1.token, {});
      assert.equal(sync1.status, 200);
      assert.equal(sync1.body.data.refund.status, 'Successful');
      assert.equal(sync1.body.data.order.refundedAmount, 600);
      assert.equal(sync1.body.data.order.paymentStatus, 'paid', 'Partial refund ₹600/₹1000 keeps paymentStatus=paid');

      // Settle R2 via admin mock-settle webhook trigger
      const settle2 = await requestJson(`/admin/refunds/${r2Id}/mock-settle`, 'POST', admin1.token, {
        outcome: 'processed',
      });
      assert.equal(settle2.status, 200);
      assert.equal(settle2.body.data.refund.status, 'Successful');
      assert.equal(settle2.body.data.order.refundedAmount, 1000);
      assert.equal(settle2.body.data.order.paymentStatus, 'refunded', 'Full cumulative ₹1000 marks paymentStatus=refunded');

      console.log('PASS [3]: Concurrent partial requests, multiple distinct partial refunds & cumulative cap verified');
    }

    // =========================================================================
    // [4] Provider Refund Failure & Admin Retry Recovery + Balance Release
    // =========================================================================
    {
      const failOrd = await createPaidOnlineOrder(400, { orderStatus: 'Cancelled' });
      const reqFail = await requestJson(`/orders/${failOrd._id}/refund-request`, 'POST', customer1.token, {
        reason: '[MOCK_FAIL_REFUND] Order cancelled after payment',
      });
      assert.equal(reqFail.status, 201);
      const rfId = String(reqFail.body.data.refundRequest.refundId);

      await requestJson(`/admin/refunds/${rfId}/review`, 'POST', admin1.token, { action: 'approve' });
      const initFail = await requestJson(`/admin/refunds/${rfId}/initiate`, 'POST', admin1.token, {});
      assert.equal(initFail.status, 502);

      const afterFail = await Order.findById(failOrd._id).lean();
      assert.equal(afterFail?.refundRequest?.status, 'Failed');
      assert.equal(afterFail?.paymentStatus, 'paid', 'Failed refund must keep paymentStatus=paid');
      assert.equal(afterFail?.refundedAmount || 0, 0, 'Failed refund must NOT increment refundedAmount');

      // Customer & Admin received failure notification
      const failNotifs = await Notification.countDocuments({
        relatedId: String(failOrd._id),
        title: /Refund Failed/i,
      });
      assert.ok(failNotifs >= 2);

      // Admin retries without fail marker -> enters Pending cleanly, then settles!
      const retryOk = await requestJson(`/admin/refunds/${rfId}/initiate`, 'POST', admin1.token, {
        retry: true,
        reason: 'Retrying after provider recovery',
      });
      assert.equal(retryOk.status, 200);
      assert.equal(retryOk.body.data.refund.status, 'Pending');

      const settleRetry = await requestJson(`/admin/refunds/${rfId}/mock-settle`, 'POST', admin1.token, {
        outcome: 'processed',
      });
      assert.equal(settleRetry.status, 200);
      assert.equal(settleRetry.body.data.refund.status, 'Successful');
      assert.equal(settleRetry.body.data.order.paymentStatus, 'refunded');
      assert.equal(settleRetry.body.data.order.refundedAmount, 400);

      console.log('PASS [4]: Provider refund failure preserved balance & recovered via admin retry');
    }

    console.log('\nAll Phase 7 Task 5 Refund Management tests passed!');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    clearPaymentProviderCacheForTesting();

    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await PaymentWebhookEvent.deleteMany({ orderId: { $in: createdIds.orders } });
        await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } });
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.users.length > 0) {
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runRefundManagementTests().catch((err) => {
  console.error('REFUND MANAGEMENT TEST FAILED:', err);
  process.exit(1);
});
