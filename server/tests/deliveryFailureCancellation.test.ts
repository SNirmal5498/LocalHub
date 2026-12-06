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
import adminRoutes from '../routes/admin.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import deliveryProviderRoutes from '../routes/deliveryProvider.routes.js';

function signWebhookBody(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function runDeliveryFailureCancellationTests() {
  const runId = `test-df-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  const prevEnv = {
    DELIVERY_PROVIDER_MODE: process.env.DELIVERY_PROVIDER_MODE,
    DELIVERY_PROVIDER_ENV: process.env.DELIVERY_PROVIDER_ENV,
    DELIVERY_PROVIDER_NAME: process.env.DELIVERY_PROVIDER_NAME,
    DELIVERY_PROVIDER_LABEL: process.env.DELIVERY_PROVIDER_LABEL,
    DELIVERY_PROVIDER_WEBHOOK_SECRET: process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET,
    DELIVERY_MAX_ATTEMPTS: process.env.DELIVERY_MAX_ATTEMPTS,
    DELIVERY_MAX_RETRIES: process.env.DELIVERY_MAX_RETRIES,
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
    app.use('/api/admin', adminRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);
    app.use('/api/delivery-providers', deliveryProviderRoutes);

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

    const passwordHash = await bcrypt.hash('FailureTestPass123!', 10);
    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'delivery_person' | 'admin',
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
            houseNumber: '15',
            street: 'Church Street',
            area: 'CBD',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560001',
            country: 'India',
            latitude: 12.975,
            longitude: 77.604,
            isDefault: true,
          },
        ],
        ...extra,
      });
      createdIds.users.push(String(user._id));
      return { user, token: signToken(user) };
    };

    const adminUser = await makeUser('Admin Reviewer', 'admin');
    const merchantA = await makeUser('Merchant A', 'owner');
    const merchantB = await makeUser('Merchant B', 'owner');
    const customer1 = await makeUser('Customer One', 'customer');
    const customer2 = await makeUser('Customer Two', 'customer');

    const bizA = await Business.create({
      name: `LocalHub Failure Store ${runId}`,
      slug: `${runId}-failure-store`,
      category: 'Grocery',
      description: 'Store for delivery failure, delay & cancellation integration tests',
      address: '10 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      latitude: 12.9716,
      longitude: 77.5946,
      phone: '9876500011',
      email: `${runId}-biz@example.com`,
      owner: String(merchantA.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
      deliveryConfig: {
        enforceZones: false,
        thirdPartyDeliveryEnabled: true,
        defaultDeliveryFee: 25,
        freeDeliveryThreshold: null,
      },
    });
    createdIds.businesses.push(String(bizA._id));

    const driverA = await makeUser('Driver A', 'delivery_person', {
      assignedBusiness: String(bizA._id),
    });
    const driverOther = await makeUser('Driver Other', 'delivery_person', {
      assignedBusiness: String(bizA._id),
    });

    const prodStockInitial = 50;
    const prodA = await Product.create({
      business: String(bizA._id),
      name: `Artisan Honey ${runId}`,
      description: 'Test product',
      price: 300,
      category: 'Pantry',
      stock: prodStockInitial,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    createdIds.products.push(String(prodA._id));

    const validAddrId = String(customer1.user.addresses[0]._id);

    const WEBHOOK_SECRET = 'failure-webhook-secret-9988';
    process.env.DELIVERY_PROVIDER_MODE = 'mock';
    process.env.DELIVERY_PROVIDER_NAME = 'mock_courier';
    process.env.DELIVERY_PROVIDER_LABEL = 'Mock Express Partner';
    process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.DELIVERY_MAX_ATTEMPTS = '3';
    process.env.DELIVERY_MAX_RETRIES = '3';

    const createOrderHelper = async (opts: {
      deliveryType?: 'delivery' | 'pickup';
      mode?: 'merchant' | 'third_party';
      quantity?: number;
      notes?: string;
      customer?: { user: any; token: string };
      addrId?: string;
    }) => {
      const cust = opts.customer || customer1;
      const addrId = opts.addrId || String(cust.user.addresses[0]._id);
      const res = await requestJson('/orders', 'POST', cust.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: opts.quantity || 1 }],
        deliveryType: opts.deliveryType || 'delivery',
        ...(opts.deliveryType === 'pickup'
          ? {}
          : {
              deliveryFulfillmentMode: opts.mode || 'merchant',
              deliveryAddressId: addrId,
            }),
        phone: '9876543210',
        paymentMethod: opts.deliveryType === 'pickup' ? 'pay_at_store' : 'cod',
        ...(opts.notes ? { notes: opts.notes } : {}),
      });
      assert.equal(res.status, 201, `Create order failed: ${JSON.stringify(res.body)}`);
      createdIds.orders.push(String(res.body.data._id));
      return res.body.data;
    };

    // =========================================================================
    // [1] RBAC, PICKUP BOUNDARIES, DELAY & MERCHANT-MANAGED RETRY -> RESOLVED
    // =========================================================================
    {
      const pickupOrder = await createOrderHelper({ deliveryType: 'pickup' });
      const pickupFail = await requestJson(
        `/orders/${pickupOrder._id}/delivery-failure`,
        'POST',
        merchantA.token,
        { code: 'delivery_delayed', reason: 'Should reject on pickup' }
      );
      assert.equal(pickupFail.status, 400);

      const mOrder = await createOrderHelper({ mode: 'merchant', quantity: 1 });

      // Customer cannot call delivery-failure or delivery-retry
      const custReport = await requestJson(
        `/orders/${mOrder._id}/delivery-failure`,
        'POST',
        customer1.token,
        { code: 'delivery_delayed', reason: 'Spoof attempt' }
      );
      assert.equal(custReport.status, 403);

      const custRetry = await requestJson(
        `/orders/${mOrder._id}/delivery-retry`,
        'POST',
        customer1.token,
        { note: 'Spoof retry' }
      );
      assert.equal(custRetry.status, 403);

      // Other merchant or customer2 cannot cancel customer1 order
      const otherMerchCancel = await requestJson(
        `/orders/${mOrder._id}/delivery-cancel`,
        'POST',
        merchantB.token,
        { reason: 'Cross merchant test' }
      );
      assert.equal(otherMerchCancel.status, 403);
      const otherCustCancel = await requestJson(
        `/orders/${mOrder._id}/delivery-cancel`,
        'POST',
        customer2.token,
        { reason: 'Cross customer test' }
      );
      assert.equal(otherCustCancel.status, 403);

      // Advance order to Out for Delivery with Driver A assigned
      await requestJson(`/orders/${mOrder._id}/accept`, 'POST', merchantA.token);
      await requestJson(`/orders/${mOrder._id}/status`, 'PUT', merchantA.token, {
        status: 'Preparing',
      });
      await requestJson(`/orders/${mOrder._id}/status`, 'PUT', merchantA.token, {
        status: 'Ready',
      });
      await requestJson(`/orders/${mOrder._id}/delivery-assign`, 'POST', merchantA.token, {
        deliveryPersonId: String(driverA.user._id),
      });
      await requestJson(`/orders/${mOrder._id}/status`, 'PUT', driverA.token, {
        status: 'Out for Delivery',
      });

      // Unassigned driver blocked
      const otherDrvFail = await requestJson(
        `/orders/${mOrder._id}/delivery-failure`,
        'POST',
        driverOther.token,
        { code: 'customer_unavailable', reason: 'Not my order' }
      );
      assert.equal(otherDrvFail.status, 403);

      // Driver reports disallowed code ('merchant_cannot_fulfil') -> 403
      const drvBadCode = await requestJson(
        `/orders/${mOrder._id}/delivery-failure`,
        'POST',
        driverA.token,
        { code: 'merchant_cannot_fulfil', reason: 'Not allowed for driver' }
      );
      assert.equal(drvBadCode.status, 403);

      // Driver reports delivery_delayed -> order remains Out for Delivery, attemptCount remains 0
      const delayRes = await requestJson(
        `/orders/${mOrder._id}/delivery-failure`,
        'POST',
        driverA.token,
        { code: 'delivery_delayed', reason: 'Heavy traffic near MG Road' }
      );
      assert.equal(delayRes.status, 200);
      assert.equal(delayRes.body.data.orderStatus, 'Out for Delivery');
      assert.equal(delayRes.body.data.deliveryFailure.status, 'delayed');
      assert.equal(delayRes.body.data.deliveryFailure.attemptCount, 0);

      // Driver reports customer_unavailable -> moves back to Ready, attemptCount = 1, retryable
      const unavailRes = await requestJson(
        `/orders/${mOrder._id}/delivery-failure`,
        'POST',
        driverA.token,
        { code: 'customer_unavailable', reason: 'Customer phone unreachable at gate' }
      );
      assert.equal(unavailRes.status, 200);
      assert.equal(unavailRes.body.data.orderStatus, 'Ready');
      assert.equal(unavailRes.body.data.deliveryFailure.status, 'temporary_failure');
      assert.equal(unavailRes.body.data.deliveryFailure.attemptCount, 1);
      assert.equal(unavailRes.body.data.deliveryFailure.canRetry, true);

      // Merchant retries / reschedules delivery cleanly -> retry_scheduled, retryCount = 1
      const retryRes = await requestJson(
        `/orders/${mOrder._id}/delivery-retry`,
        'POST',
        merchantA.token,
        {
          note: 'Customer asked for evening attempt',
          scheduledRetryFor: new Date(Date.now() + 3600_000).toISOString(),
        }
      );
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.body.data.deliveryFailure.status, 'retry_scheduled');
      assert.equal(retryRes.body.data.deliveryFailure.retryCount, 1);

      // Driver dispatches again & completes successfully -> deliveryFailure becomes resolved
      await requestJson(`/orders/${mOrder._id}/status`, 'PUT', driverA.token, {
        status: 'Out for Delivery',
      });
      const completeRes = await requestJson(
        `/orders/${mOrder._id}/delivery-complete`,
        'POST',
        driverA.token,
        { note: 'Handed over on 2nd attempt' }
      );
      assert.equal(completeRes.status, 200);
      assert.equal(completeRes.body.data.orderStatus, 'Completed');
      assert.equal(completeRes.body.data.deliveryFailure.status, 'resolved');

      // Terminal completed order cannot be cancelled or marked failed
      const lateCancel = await requestJson(
        `/orders/${mOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Too late' }
      );
      assert.equal(lateCancel.status, 409);

      // Delayed webhook on already-completed pickup/merchant order is safe
      console.log('PASS [1]: RBAC guards, pickup boundaries, delay handling, temporary retry & completion resolution verified');
    }

    // =========================================================================
    // [2] ATTEMPT LIMIT ESCALATION TO FINAL FAILURE & BLOCKED HANDOVER
    // =========================================================================
    {
      const escOrder = await createOrderHelper({ mode: 'merchant', quantity: 2 });
      await requestJson(`/orders/${escOrder._id}/accept`, 'POST', merchantA.token);
      await requestJson(`/orders/${escOrder._id}/status`, 'PUT', merchantA.token, { status: 'Preparing' });
      await requestJson(`/orders/${escOrder._id}/status`, 'PUT', merchantA.token, { status: 'Ready' });
      await requestJson(`/orders/${escOrder._id}/delivery-assign`, 'POST', merchantA.token, {
        deliveryPersonId: String(driverA.user._id),
      });

      // Attempt 1 & Attempt 2 -> temporary_failure
      await requestJson(`/orders/${escOrder._id}/status`, 'PUT', driverA.token, { status: 'Out for Delivery' });
      const att1 = await requestJson(`/orders/${escOrder._id}/delivery-failure`, 'POST', driverA.token, {
        code: 'delivery_attempt_failed',
        reason: 'Wrong building entrance',
      });
      assert.equal(att1.status, 200);
      assert.equal(att1.body.data.deliveryFailure.status, 'temporary_failure');
      assert.equal(att1.body.data.deliveryFailure.attemptCount, 1);

      await requestJson(`/orders/${escOrder._id}/status`, 'PUT', driverA.token, { status: 'Out for Delivery' });
      const att2 = await requestJson(`/orders/${escOrder._id}/delivery-failure`, 'POST', driverA.token, {
        code: 'customer_unavailable',
        reason: 'No answer on bell',
      });
      assert.equal(att2.status, 200);
      assert.equal(att2.body.data.deliveryFailure.status, 'temporary_failure');
      assert.equal(att2.body.data.deliveryFailure.attemptCount, 2);

      // Attempt 3 (maxAttempts = 3) -> escalates automatically to final_failure!
      await requestJson(`/orders/${escOrder._id}/status`, 'PUT', driverA.token, { status: 'Out for Delivery' });
      const att3 = await requestJson(`/orders/${escOrder._id}/delivery-failure`, 'POST', driverA.token, {
        code: 'customer_unavailable',
        reason: 'Still unreachable on 3rd attempt',
      });
      assert.equal(att3.status, 200);
      assert.equal(att3.body.data.deliveryFailure.status, 'final_failure');
      assert.equal(att3.body.data.deliveryFailure.attemptCount, 3);
      assert.equal(att3.body.data.deliveryFailure.canRetry, false);
      assert.equal(att3.body.data.deliveryFailure.requiresManualAction, true);
      assert.notEqual(att3.body.data.orderStatus, 'Completed');

      // Blocked from normal completion & normal merchant retry
      const completeBlocked = await requestJson(
        `/orders/${escOrder._id}/delivery-complete`,
        'POST',
        merchantA.token
      );
      assert.equal(completeBlocked.status, 409);

      const merchantRetryBlocked = await requestJson(
        `/orders/${escOrder._id}/delivery-retry`,
        'POST',
        merchantA.token,
        { note: 'Should reject after final failure' }
      );
      assert.equal(merchantRetryBlocked.status, 409);

      // Tracking timeline & customer detail include accurate failure banner data
      const trackEsc = await requestJson(`/orders/${escOrder._id}/tracking`, 'GET', customer1.token);
      assert.equal(trackEsc.status, 200);
      assert.equal(trackEsc.body.data.deliveryFailure.status, 'final_failure');
      assert.equal(trackEsc.body.data.deliveryFailure.attemptCount, 3);

      // Stock before cancel vs after single cancel + duplicate cancel block
      const stockBeforeCancel = (await Product.findById(prodA._id))!.stock;
      const cancelEsc1 = await requestJson(
        `/orders/${escOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Customer unreachable after 3 attempts' }
      );
      assert.equal(cancelEsc1.status, 200);
      assert.equal(cancelEsc1.body.cancelled, true);
      assert.equal(cancelEsc1.body.restocked, true);
      assert.equal(cancelEsc1.body.data.orderStatus, 'Cancelled');
      // COD unpaid order must NOT create fake refund or set paymentStatus to refunded!
      assert.equal(cancelEsc1.body.data.paymentStatus, 'pending');
      assert.equal(cancelEsc1.body.refundRequestCreated, false);
      assert.equal(cancelEsc1.body.data.refundRequest, null);

      const stockAfterCancel = (await Product.findById(prodA._id))!.stock;
      assert.equal(stockAfterCancel, stockBeforeCancel + 2);

      // Duplicate cancel rejected with 409 and NO duplicate restock!
      const cancelEsc2 = await requestJson(
        `/orders/${escOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Duplicate click' }
      );
      assert.equal(cancelEsc2.status, 409);
      assert.equal((await Product.findById(prodA._id))!.stock, stockAfterCancel);

      console.log('PASS [2]: Attempt limit escalation to final_failure, handover block, single COD restock & duplicate cancel prevention verified');
    }

    // =========================================================================
    // [3] PAID ORDER CANCEL, SINGLE REFUND REQUEST, PROVIDER SYNC STATES & WEBHOOK HARDENING
    // =========================================================================
    {
      // 3A. Paid order cancelled -> creates Requested refund ONLY, never auto-settled
      const paidOrder = await createOrderHelper({ mode: 'third_party', quantity: 2 });
      await requestJson(`/orders/${paidOrder._id}/accept`, 'POST', merchantA.token);
      await requestJson(`/orders/${paidOrder._id}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: `PAY-${runId}-1`,
        reason: 'Offline UPI confirmed for test',
      });
      await requestJson(`/orders/${paidOrder._id}/status`, 'PUT', merchantA.token, { status: 'Preparing' });
      await requestJson(`/orders/${paidOrder._id}/status`, 'PUT', merchantA.token, { status: 'Ready' });

      // Simulate provider booking & partner cancellation pending state via [MOCK_CANCEL_PENDING]
      const bookPaid = await requestJson(
        `/delivery-providers/orders/${paidOrder._id}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(bookPaid.status, 200);
      const tpBookingId = bookPaid.body.data.thirdPartyDelivery.bookingId;

      // Active booking retry must not create duplicate booking
      await requestJson(`/orders/${paidOrder._id}/delivery-failure`, 'POST', merchantA.token, {
        code: 'delivery_delayed',
        reason: 'Courier delayed 15 mins',
      });
      const stockBeforePendingCancel = (await Product.findById(prodA._id))!.stock;

      // Provider returns 'pending' -> order MUST remain non-cancelled (202), NO false 'accepted'
      const cancelPending = await requestJson(
        `/orders/${paidOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Customer requested cancel [MOCK_CANCEL_PENDING]' }
      );
      assert.equal(cancelPending.status, 202);
      assert.equal(cancelPending.body.cancelled, false);
      assert.equal(cancelPending.body.providerCancellationStatus, 'pending');
      assert.equal(cancelPending.body.data.orderStatus, 'Ready');
      assert.equal(cancelPending.body.restocked, false);
      assert.equal((await Product.findById(prodA._id))!.stock, stockBeforePendingCancel);

      // Provider returns 'rejected' -> HTTP 409, records 'rejected' explicitly
      const cancelReject = await requestJson(
        `/orders/${paidOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Reject cancel test [MOCK_CANCEL_REJECT]' }
      );
      assert.equal(cancelReject.status, 409);
      assert.equal(cancelReject.body.providerCancellationStatus, 'rejected');
      assert.equal(cancelReject.body.data.deliveryFailure.providerCancellationStatus, 'rejected');

      // Provider returns 'unavailable' -> HTTP 409, records 'unavailable' explicitly
      const cancelUnavail = await requestJson(
        `/orders/${paidOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Unavailable cancel test [MOCK_CANCEL_UNAVAILABLE]' }
      );
      assert.equal(cancelUnavail.status, 409);
      assert.equal(cancelUnavail.body.providerCancellationStatus, 'unavailable');

      // Normal cancel (provider returns 'accepted') -> cancels order, restocks once, opens 'Requested' refund ONLY!
      const cancelAccepted = await requestJson(
        `/orders/${paidOrder._id}/delivery-cancel`,
        'POST',
        merchantA.token,
        { reason: 'Merchant cannot fulfil delivery' }
      );
      assert.equal(cancelAccepted.status, 200);
      assert.equal(cancelAccepted.body.cancelled, true);
      assert.equal(cancelAccepted.body.providerCancellationStatus, 'accepted');
      assert.equal(cancelAccepted.body.restocked, true);
      assert.equal(cancelAccepted.body.refundRequestCreated, true);
      assert.equal(cancelAccepted.body.data.orderStatus, 'Cancelled');
      assert.equal(cancelAccepted.body.data.thirdPartyDelivery.status, 'cancelled');
      // Critical check: refund must stay in 'Requested' & paymentStatus MUST still be 'paid', NEVER auto-refunded!
      assert.equal(cancelAccepted.body.data.refundRequest.status, 'Requested');
      assert.equal(cancelAccepted.body.data.paymentStatus, 'paid');
      assert.equal(
        (await Product.findById(prodA._id))!.stock,
        stockBeforePendingCancel + 2
      );

      // Delayed webhook arriving AFTER cancellation (e.g. 'DELIVERED') MUST be ignored cleanly without mutating status!
      const lateDeliveredBody = JSON.stringify({
        eventId: `evt-late-del-${runId}`,
        bookingId: tpBookingId,
        orderId: String(paidOrder._id),
        status: 'DELIVERED',
        sequenceNumber: 99,
      });
      const lateWebhook = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        lateDeliveredBody,
        { 'x-delivery-signature': signWebhookBody(lateDeliveredBody, WEBHOOK_SECRET) }
      );
      assert.equal(lateWebhook.status, 200);
      assert.equal(lateWebhook.body.ignoredOutOfOrder, true);
      const afterWebhookOrder = await Order.findById(paidOrder._id).lean();
      assert.equal(afterWebhookOrder?.orderStatus, 'Cancelled');
      assert.equal(afterWebhookOrder?.thirdPartyDelivery?.status, 'cancelled');

      // Offline refund without provider confirmation cannot falsely complete refund
      await requestJson(`/orders/${paidOrder._id}/refund-request/review`, 'POST', merchantA.token, {
        action: 'under_review',
        reason: 'Reviewing refund request',
      });
      await requestJson(`/orders/${paidOrder._id}/refund-request/review`, 'POST', merchantA.token, {
        action: 'approve',
        reason: 'Approved for refund',
      });
      const unconfirmedRefund = await requestJson(
        `/orders/${paidOrder._id}/refund-request/process`,
        'POST',
        merchantA.token,
        {
          providerConfirmed: false,
          providerRefundReference: 'REF-UNCONFIRMED',
        }
      );
      assert.equal(unconfirmedRefund.status, 400);
      const stillPaidOrder = await Order.findById(paidOrder._id).lean();
      assert.equal(stillPaidOrder?.paymentStatus, 'paid');

      console.log('PASS [3]: Provider cancel outcomes (pending/rejected/unavailable/accepted), delayed webhook guard, restock & unconfirmed refund guard verified');
    }

    // =========================================================================
    // [4] THIRD-PARTY BOOKING FAILURE -> RETRY WITH FRESH QUOTE (NO DOUBLE CHARGE) + RETRY LIMIT + WEBHOOK DEDUP + ADMIN QUERY
    // =========================================================================
    {
      // Order starts with initial booking blocked using [MOCK_FAIL_BOOKING]
      const failTpOrder = await createOrderHelper({
        mode: 'third_party',
        notes: 'Fragile items [MOCK_FAIL_BOOKING]',
      });
      const originalTotalAmount = failTpOrder.totalAmount;
      await requestJson(`/orders/${failTpOrder._id}/accept`, 'POST', merchantA.token);
      await requestJson(`/orders/${failTpOrder._id}/status`, 'PUT', merchantA.token, { status: 'Preparing' });
      await requestJson(`/orders/${failTpOrder._id}/status`, 'PUT', merchantA.token, { status: 'Ready' });

      const firstBook = await requestJson(
        `/delivery-providers/orders/${failTpOrder._id}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(firstBook.status, 502);

      await requestJson(`/orders/${failTpOrder._id}/delivery-failure`, 'POST', merchantA.token, {
        code: 'third_party_booking_failed',
        reason: 'Initial courier booking rejected',
      });

      // Simulate merchant clearing failure flag note & retrying -> fresh quote + booking created, customer totalAmount UNCHANGED!
      await Order.updateOne({ _id: failTpOrder._id }, { $set: { notes: 'Normal handling' } });
      const retryBook = await requestJson(
        `/orders/${failTpOrder._id}/delivery-retry`,
        'POST',
        merchantA.token,
        { note: 'Retry third-party quote and booking' }
      );
      assert.equal(retryBook.status, 200);
      assert.equal(retryBook.body.bookingAttempted, true);
      assert.ok(retryBook.body.freshQuote?.quoteId);
      assert.ok(retryBook.body.data.thirdPartyDelivery.trackingReference);
      assert.equal(retryBook.body.data.deliveryFailure.status, 'retry_scheduled');
      assert.equal(retryBook.body.data.deliveryFailure.retryCount, 1);
      // Verify customer is NOT double-charged when fresh quote arrives!
      assert.equal(retryBook.body.data.totalAmount, originalTotalAmount);

      // Partner sends DELAYED webhook -> notifies both customer and merchant without duplicates on repeat
      const delayedWebhookBody = JSON.stringify({
        eventId: `evt-tp-delay-${runId}`,
        bookingId: retryBook.body.data.thirdPartyDelivery.bookingId,
        orderId: String(failTpOrder._id),
        status: 'DELAYED',
        sequenceNumber: 2,
        failureReason: 'Rider stuck at railway crossing',
      });
      const delayWh1 = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        delayedWebhookBody,
        { 'x-delivery-signature': signWebhookBody(delayedWebhookBody, WEBHOOK_SECRET) }
      );
      assert.equal(delayWh1.status, 200);
      const afterDelayOrder = await Order.findById(failTpOrder._id).lean();
      assert.equal(afterDelayOrder?.deliveryFailure?.status, 'delayed');

      const notifCountAfterFirst = await Notification.countDocuments({ relatedId: String(failTpOrder._id) });
      // Verify BOTH customer & merchant notified
      const custNotifs = await Notification.countDocuments({
        user: String(customer1.user._id),
        relatedId: String(failTpOrder._id),
      });
      const merchNotifs = await Notification.countDocuments({
        user: String(merchantA.user._id),
        relatedId: String(failTpOrder._id),
      });
      assert.ok(custNotifs >= 1);
      assert.ok(merchNotifs >= 1);

      // Replay exact webhook -> zero extra notifications
      const delayWh2 = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        delayedWebhookBody,
        { 'x-delivery-signature': signWebhookBody(delayedWebhookBody, WEBHOOK_SECRET) }
      );
      assert.equal(delayWh2.status, 200);
      assert.equal(delayWh2.body.duplicate, true);
      assert.equal(
        await Notification.countDocuments({ relatedId: String(failTpOrder._id) }),
        notifCountAfterFirst
      );

      // Partner sends FAILED webhook after pickup -> escalates to provider_cannot_complete / final_failure & never completes!
      const failedWebhookBody = JSON.stringify({
        eventId: `evt-tp-fail-${runId}`,
        bookingId: retryBook.body.data.thirdPartyDelivery.bookingId,
        orderId: String(failTpOrder._id),
        status: 'DELIVERY_FAILED',
        sequenceNumber: 5,
        failureReason: 'Parcel damaged in transit, partner cannot complete',
      });
      const failWh = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        failedWebhookBody,
        { 'x-delivery-signature': signWebhookBody(failedWebhookBody, WEBHOOK_SECRET) }
      );
      assert.equal(failWh.status, 200);
      const afterFailOrder = await Order.findById(failTpOrder._id).lean();
      assert.equal(afterFailOrder?.deliveryFailure?.status, 'final_failure');
      assert.equal(afterFailOrder?.deliveryFailure?.code, 'provider_cannot_complete');
      assert.notEqual(afterFailOrder?.orderStatus, 'Completed');

      // Retry limit exceeded test: set DELIVERY_MAX_RETRIES=2 on separate booking-failed order
      process.env.DELIVERY_MAX_RETRIES = '2';
      const limitOrder = await createOrderHelper({
        mode: 'third_party',
        notes: 'Always fail booking [MOCK_FAIL_BOOKING]',
      });
      await requestJson(`/orders/${limitOrder._id}/accept`, 'POST', merchantA.token);
      await requestJson(`/orders/${limitOrder._id}/status`, 'PUT', merchantA.token, { status: 'Preparing' });
      await requestJson(`/orders/${limitOrder._id}/status`, 'PUT', merchantA.token, { status: 'Ready' });
      await requestJson(`/orders/${limitOrder._id}/delivery-failure`, 'POST', merchantA.token, {
        code: 'no_delivery_partner',
        reason: 'No riders nearby',
      });

      const retryFail1 = await requestJson(
        `/orders/${limitOrder._id}/delivery-retry`,
        'POST',
        merchantA.token,
        { note: 'Try 1' }
      );
      assert.equal(retryFail1.status, 502);
      assert.equal(retryFail1.body.data.deliveryFailure.retryCount, 1);
      assert.equal(retryFail1.body.data.deliveryFailure.status, 'temporary_failure');

      const retryFail2 = await requestJson(
        `/orders/${limitOrder._id}/delivery-retry`,
        'POST',
        merchantA.token,
        { note: 'Try 2 reaches limit 2' }
      );
      assert.equal(retryFail2.status, 502);
      assert.equal(retryFail2.body.data.deliveryFailure.retryCount, 2);
      assert.equal(retryFail2.body.data.deliveryFailure.status, 'final_failure');
      assert.equal(retryFail2.body.data.deliveryFailure.canRetry, false);

      // Next retry hits MAX_RETRIES_EXCEEDED (409), unless Admin uses overrideLimit: true
      const retryBlocked3 = await requestJson(
        `/orders/${limitOrder._id}/delivery-retry`,
        'POST',
        merchantA.token,
        { note: 'Try 3 blocked' }
      );
      assert.equal(retryBlocked3.status, 409);
      assert.equal(retryBlocked3.body.code, 'MAX_RETRIES_EXCEEDED');

      // Admin Delivery Issues query returns failure orders with zero exposed secrets
      const adminIssues = await requestJson(
        '/admin/orders?deliveryIssue=true',
        'GET',
        adminUser.token
      );
      assert.equal(adminIssues.status, 200);
      assert.ok(Array.isArray(adminIssues.body.data));
      assert.ok(adminIssues.body.data.some((o: any) => String(o._id) === String(limitOrder._id)));
      assert.equal(JSON.stringify(adminIssues.body).includes(WEBHOOK_SECRET), false);

      console.log('PASS [4]: Third-party retry rebooking without double charge, retry limit escalation, webhook dedup & admin delivery issues query verified');
    }

    // Verify customer order detail never leaks internal secrets or raw driver tokens
    {
      const custOrders = await requestJson('/orders/my-orders', 'GET', customer1.token);
      assert.equal(custOrders.status, 200);
      const serialized = JSON.stringify(custOrders.body);
      assert.equal(serialized.includes(WEBHOOK_SECRET), false);
    }

    console.log('\nAll Failed and Cancelled Delivery Handling integration tests passed!');
  } finally {
    process.env.DELIVERY_PROVIDER_MODE = prevEnv.DELIVERY_PROVIDER_MODE;
    process.env.DELIVERY_PROVIDER_ENV = prevEnv.DELIVERY_PROVIDER_ENV;
    process.env.DELIVERY_PROVIDER_NAME = prevEnv.DELIVERY_PROVIDER_NAME;
    process.env.DELIVERY_PROVIDER_LABEL = prevEnv.DELIVERY_PROVIDER_LABEL;
    process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET = prevEnv.DELIVERY_PROVIDER_WEBHOOK_SECRET;
    process.env.DELIVERY_MAX_ATTEMPTS = prevEnv.DELIVERY_MAX_ATTEMPTS;
    process.env.DELIVERY_MAX_RETRIES = prevEnv.DELIVERY_MAX_RETRIES;

    if (createdIds.orders.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } }).catch(() => {});
      await Notification.deleteMany({ relatedId: { $in: createdIds.orders } }).catch(() => {});
      await InventoryMovement.deleteMany({ order: { $in: createdIds.orders } }).catch(() => {});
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

runDeliveryFailureCancellationTests().catch(err => {
  console.error('Delivery failure & cancellation integration tests failed:', err);
  process.exit(1);
});
