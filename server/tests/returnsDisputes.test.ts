import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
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
  Dispute,
  Notification,
  Order,
  PlatformSetting,
  Product,
  ReturnRequest,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import disputeRoutes from '../routes/dispute.routes.js';
import orderRoutes from '../routes/order.routes.js';
import returnRoutes from '../routes/return.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import {
  clearPaymentProviderCacheForTesting,
  getActivePaymentProviderAdapter,
} from '../services/paymentProvider/registry.js';
import { MockPaymentProviderAdapter } from '../services/paymentProvider/adapters/mock.adapter.js';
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

const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;

async function runReturnsDisputesTests() {
  const runId = Date.now();
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  };

  process.env.PAYMENT_GATEWAY_MODE = 'mock';
  process.env.PAYMENT_GATEWAY_KEY = 'pk_test_mock_returns';
  process.env.PAYMENT_GATEWAY_SECRET = 'mock_gw_secret_returns_test';
  process.env.PAYMENT_WEBHOOK_SECRET = 'mock_wh_secret_returns_test';
  clearPaymentProviderCacheForTesting();

  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_returns_disputes_test_${runId}`);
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
      Order.init(),
      Notification.init(),
      PlatformSetting.init(),
      AuditLog.init(),
      Dispute.init(),
      ReturnRequest.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/orders', orderRoutes);
    app.use('/api/returns', returnRoutes);
    app.use('/api/disputes', disputeRoutes);
    app.use('/api/admin', adminRoutes);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
      token?: string,
      body?: any
    ) => {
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

    const requestRaw = async (path: string, token?: string) => {
      const res = await fetch(`${baseUrl}${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, headers: res.headers, buffer: buf };
    };

    const secret = getJwtSecret();
    const passHash = await bcrypt.hash('Test@12345', 8);

    const [cust1, cust2, merch1, merch2, regularAdmin, superAdmin] = await Promise.all([
      User.create({
        name: 'Aarav Customer',
        email: `cust1_${runId}@test.local`,
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Other Customer',
        email: `cust2_${runId}@test.local`,
        password: passHash,
        role: 'customer',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Meera Merchant',
        email: `merch1_${runId}@test.local`,
        password: passHash,
        role: 'business_owner',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Other Merchant',
        email: `merch2_${runId}@test.local`,
        password: passHash,
        role: 'business_owner',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Basic Admin',
        email: `admin_${runId}@test.local`,
        password: passHash,
        role: 'admin',
        status: 'active',
        isActive: true,
      }),
      User.create({
        name: 'Chief SuperAdmin',
        email: `superadmin_${runId}@test.local`,
        password: passHash,
        role: 'superadmin',
        status: 'active',
        isActive: true,
      }),
    ]);

    const tok = (u: any) =>
      jwt.sign({ id: String(u._id), role: u.role, tokenVersion: 0 }, secret, {
        expiresIn: '1h',
      });

    const cust1Token = tok(cust1);
    const cust2Token = tok(cust2);
    const merch1Token = tok(merch1);
    const merch2Token = tok(merch2);
    const adminToken = tok(regularAdmin);
    const superToken = tok(superAdmin);

    const cat = await Category.create({
      name: `Electronics ${runId}`,
      slug: `elec-${runId}`,
      isActive: true,
    });

    const [biz1, biz2] = await Promise.all([
      Business.create({
        name: 'Meera Craft & Tech',
        slug: `meera-craft-${runId}`,
        owner: String(merch1._id),
        category: String(cat._id),
        categoryName: cat.name,
        email: 'biz1@test.local',
        phone: '9876543210',
        address: '100 Main Road',
        city: 'Pune',
        state: 'MH',
        postalCode: '411001',
        country: 'India',
        status: 'active',
        policies: {
          returnPolicy: '7 days return for undamaged sealed or defective electronics.',
          returnsEnabled: true,
          returnWindowDays: 7,
        },
      }),
      Business.create({
        name: 'Second Store',
        slug: `second-store-${runId}`,
        owner: String(merch2._id),
        category: String(cat._id),
        categoryName: cat.name,
        email: 'biz2@test.local',
        phone: '9876543211',
        address: '200 Market St',
        city: 'Pune',
        state: 'MH',
        postalCode: '411002',
        country: 'India',
        status: 'active',
      }),
    ]);

    const [prodReturnable1, prodReturnable2, prodNonReturnable, prodShortWindow] = await Promise.all([
      Product.create({
        business: String(biz1._id),
        name: 'Ceramic Tea Kettle',
        price: 500,
        category: cat.name,
        categoryId: String(cat._id),
        stock: 20,
        isAvailable: true,
        isReturnable: true,
      }),
      Product.create({
        business: String(biz1._id),
        name: 'Bamboo Pour Stand',
        price: 300,
        category: cat.name,
        categoryId: String(cat._id),
        stock: 20,
        isAvailable: true,
        isReturnable: true,
      }),
      Product.create({
        business: String(biz1._id),
        name: 'Fresh Ground Coffee (Perishable)',
        price: 250,
        category: cat.name,
        categoryId: String(cat._id),
        stock: 20,
        isAvailable: true,
        isReturnable: false,
      }),
      Product.create({
        business: String(biz1._id),
        name: 'Short Window Accessory',
        price: 400,
        category: cat.name,
        categoryId: String(cat._id),
        stock: 20,
        isAvailable: true,
        isReturnable: true,
        returnWindowDays: 3,
      }),
    ]);

    const now = new Date();
    const twelveDaysAgo = new Date(Date.now() - 12 * 86_400_000);

    // Order 1: Completed recent online paid order (items subtotal 800 + 50 delivery = 850 total)
    const payRefOnline = `pay_mock_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const ordRefOnline = `order_mock_${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
    const orderOnlineCompleted = await Order.create({
      orderNumber: `LH-${runId}-101`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        {
          product: String(prodReturnable1._id),
          name: prodReturnable1.name,
          price: 500,
          lineSubtotal: 500,
          quantity: 1,
        },
        {
          product: String(prodReturnable2._id),
          name: prodReturnable2.name,
          price: 300,
          lineSubtotal: 300,
          quantity: 1,
        },
        {
          product: String(prodNonReturnable._id),
          name: prodNonReturnable.name,
          price: 250,
          lineSubtotal: 250,
          quantity: 1,
        },
      ],
      subtotal: 1050,
      discount: 0,
      taxAmount: 0,
      deliveryFee: 50,
      totalAmount: 1100,
      capturedAmount: 1100,
      refundedAmount: 0,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: payRefOnline,
      paymentGateway: {
        providerKey: 'mock_pay',
        providerLabel: 'Sandbox',
        isMockAdapter: true,
        status: 'successful',
        providerOrderId: ordRefOnline,
        providerPaymentId: payRefOnline,
        amount: 1100,
        amountPaise: 110000,
        currency: 'INR',
        attemptCount: 1,
        maxAttempts: 5,
      },
      orderStatus: 'Completed',
      deliveryHandover: {
        completedAt: now,
        completedBy: String(merch1._id),
        completedByRole: 'business_owner',
      },
      deliveryType: 'delivery',
      deliveryAddress: '10 Park Lane, Pune',
      phone: '9876543210',
    });

    // Order 2: In-progress order (Preparing -> cannot be returned)
    const orderPreparing = await Order.create({
      orderNumber: `LH-${runId}-102`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        {
          product: String(prodReturnable1._id),
          name: prodReturnable1.name,
          price: 500,
          lineSubtotal: 500,
          quantity: 1,
        },
      ],
      subtotal: 500,
      deliveryFee: 0,
      totalAmount: 500,
      capturedAmount: 500,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      orderStatus: 'Preparing',
      deliveryType: 'pickup',
      phone: '9876543210',
    });

    // Order 3: Completed 12 days ago -> Return window expired
    const orderExpired = await Order.create({
      orderNumber: `LH-${runId}-103`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        {
          product: String(prodShortWindow._id),
          name: prodShortWindow.name,
          price: 400,
          lineSubtotal: 400,
          quantity: 1,
        },
      ],
      subtotal: 400,
      deliveryFee: 0,
      totalAmount: 400,
      capturedAmount: 400,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
      deliveryHandover: {
        completedAt: twelveDaysAgo,
        completedBy: String(merch1._id),
        completedByRole: 'business_owner',
      },
      deliveryType: 'pickup',
      phone: '9876543210',
    });

    // Order 4: Unpaid COD Completed order (paymentStatus: 'pending') -> Refund blocked
    const orderCodUnpaid = await Order.create({
      orderNumber: `LH-${runId}-104`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        {
          product: String(prodReturnable1._id),
          name: prodReturnable1.name,
          price: 500,
          lineSubtotal: 500,
          quantity: 1,
        },
      ],
      subtotal: 500,
      deliveryFee: 0,
      totalAmount: 500,
      capturedAmount: 0,
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      offlinePayment: {
        paymentMethod: 'cod',
        collectionStatus: 'pending_collection',
        outstandingAmount: 500,
        collectedAmount: 0,
      },
      orderStatus: 'Completed',
      deliveryHandover: {
        completedAt: now,
        completedBy: String(merch1._id),
        completedByRole: 'business_owner',
      },
      deliveryType: 'delivery',
      deliveryAddress: '10 Park Lane, Pune',
      phone: '9876543210',
    });

    // Order 5: Paid/collected COD Completed order -> Requires explicit manual confirmation & reference
    const orderCodPaid = await Order.create({
      orderNumber: `LH-${runId}-105`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        {
          product: String(prodReturnable2._id),
          name: prodReturnable2.name,
          price: 300,
          lineSubtotal: 300,
          quantity: 1,
        },
      ],
      subtotal: 300,
      deliveryFee: 0,
      totalAmount: 300,
      capturedAmount: 300,
      refundedAmount: 0,
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      paymentReference: 'COD_COLL_105',
      offlinePayment: {
        paymentMethod: 'cod',
        collectionStatus: 'collection_confirmed',
        outstandingAmount: 0,
        collectedAmount: 300,
        collectionReference: 'COD_COLL_105',
        collectedAt: now,
      },
      orderStatus: 'Completed',
      deliveryHandover: {
        completedAt: now,
        completedBy: String(merch1._id),
        completedByRole: 'business_owner',
      },
      deliveryType: 'delivery',
      deliveryAddress: '10 Park Lane, Pune',
      phone: '9876543210',
    });

    // ---------------------------------------------------------
    // 1. Policy, Eligibility, Validation & Spoofing Checks
    // ---------------------------------------------------------
    const eligRes = await requestJson('/returns/eligible-orders', 'GET', cust1Token);
    assert.equal(eligRes.status, 200);
    const eligibleList: any[] = eligRes.body.data.orders;
    assert.ok(eligibleList.every((o) => o.orderStatus === 'Completed'));
    const ord1Elig = eligibleList.find((o) => o._id === String(orderOnlineCompleted._id));
    assert.ok(ord1Elig);
    const nonRetItem = ord1Elig.items.find((i: any) => i.product === String(prodNonReturnable._id));
    assert.equal(nonRetItem.eligible, false);
    assert.equal(nonRetItem.ineligibleReason, 'ITEM_NOT_RETURNABLE');

    const ord3Elig = eligibleList.find((o) => o._id === String(orderExpired._id));
    assert.equal(ord3Elig.items[0].eligible, false);
    assert.equal(ord3Elig.items[0].ineligibleReason, 'RETURN_WINDOW_EXPIRED');

    // In-progress order rejected
    const prepAttempt = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderPreparing._id),
      items: [{ product: String(prodReturnable1._id), quantity: 1 }],
      reason: 'Damaged product',
      description: 'Attempting return on an order still being prepared',
    });
    assert.equal(prepAttempt.status, 400);
    assert.equal(prepAttempt.body.code, 'ORDER_NOT_DELIVERED');

    // Non-returnable product rejected
    const nonRetAttempt = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderOnlineCompleted._id),
      items: [{ product: String(prodNonReturnable._id), quantity: 1 }],
      reason: 'Quality issue',
      description: 'Perishable item should be rejected by return policy enforcement',
    });
    assert.equal(nonRetAttempt.status, 400);
    assert.equal(nonRetAttempt.body.code, 'ITEM_NOT_RETURNABLE');

    // Expired window rejected
    const expiredAttempt = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderExpired._id),
      items: [{ product: String(prodShortWindow._id), quantity: 1 }],
      reason: 'Other',
      description: 'Past the configured 3-day return window limit',
    });
    assert.equal(expiredAttempt.status, 400);
    assert.equal(expiredAttempt.body.code, 'RETURN_WINDOW_EXPIRED');

    // Client spoofing blocked
    const spoofAttempt = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderOnlineCompleted._id),
      items: [{ product: String(prodReturnable1._id), quantity: 1 }],
      reason: 'Damaged product',
      description: 'Spoofing approved refund amount in body',
      approvedRefundAmount: 9999,
      status: 'Refunded',
    });
    assert.equal(spoofAttempt.status, 403);
    assert.equal(spoofAttempt.body.code, 'FORBIDDEN_RETURN_SPOOFING');

    // Excessive quantity rejected
    const overQtyAttempt = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderOnlineCompleted._id),
      items: [{ product: String(prodReturnable1._id), quantity: 3 }],
      reason: 'Damaged product',
      description: 'Quantity exceeds ordered quantity of 1',
    });
    assert.equal(overQtyAttempt.status, 400);
    assert.equal(overQtyAttempt.body.code, 'INVALID_RETURN_QUANTITY');

    console.log('PASS [1]: Return eligibility, non-returnable policy, window expiry & anti-spoofing verified');

    // ---------------------------------------------------------
    // 2. Customer Return Submission, Evidence, Duplicate Block & Notifications
    // ---------------------------------------------------------
    const ret1Create = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderOnlineCompleted._id),
      items: [{ product: String(prodReturnable1._id), quantity: 1 }],
      reason: 'Damaged product',
      description: 'Ceramic kettle arrived with a cracked handle.',
      attachments: [
        {
          fileName: 'cracked-kettle.png',
          mimeType: 'image/png',
          dataUrl: VALID_PNG_DATA_URL,
        },
      ],
    });
    assert.equal(ret1Create.status, 201);
    const ret1 = ret1Create.body.data;
    assert.ok(ret1.requestRef.startsWith('RET-'));
    assert.equal(ret1.status, 'Requested');
    assert.equal(ret1.eligibleRefundAmount, 500);
    assert.equal(ret1.attachments.length, 1);

    // Merchant received notification for new return request
    const merchNotifsAfterCreate = await Notification.find({
      user: String(merch1._id),
      type: 'return',
      'metadata.returnRequestId': String(ret1._id),
    }).lean();
    assert.equal(merchNotifsAfterCreate.length, 1);

    // Duplicate active request on same order item MUST fail 409
    const dupRet1 = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderOnlineCompleted._id),
      items: [{ product: String(prodReturnable1._id), quantity: 1 }],
      reason: 'Damaged product',
      description: 'Duplicate active return request for the same kettle item',
    });
    assert.equal(dupRet1.status, 409);
    assert.equal(dupRet1.body.code, 'DUPLICATE_ACTIVE_RETURN_ITEM');

    // Separate item on same order succeeds
    const ret2Create = await requestJson('/returns', 'POST', cust1Token, {
      orderId: String(orderOnlineCompleted._id),
      items: [{ product: String(prodReturnable2._id), quantity: 1 }],
      reason: 'Product not as described',
      description: 'Bamboo stand finish does not match store photos.',
    });
    assert.equal(ret2Create.status, 201);
    const ret2 = ret2Create.body.data;
    assert.equal(ret2.eligibleRefundAmount, 300);

    console.log('PASS [2]: Customer return creation, evidence upload, duplicate item blocking & merchant alert verified');

    // ---------------------------------------------------------
    // 3. Cross-Customer / Cross-Merchant Isolation & Private Evidence
    // ---------------------------------------------------------
    const otherCustGet = await requestJson(`/returns/${ret1._id}`, 'GET', cust2Token);
    assert.equal(otherCustGet.status, 403);

    const otherCustFile = await requestRaw(
      `/returns/${ret1._id}/attachments/${ret1.attachments[0].attachmentId}`,
      cust2Token
    );
    assert.equal(otherCustFile.status, 403);

    const otherMerchList = await requestJson('/returns/merchant', 'GET', merch2Token);
    assert.equal(otherMerchList.status, 200);
    assert.equal(otherMerchList.body.data.requests.length, 0);

    const otherMerchReview = await requestJson(
      `/returns/${ret1._id}/merchant-review`,
      'POST',
      merch2Token,
      { action: 'approve' }
    );
    assert.equal(otherMerchReview.status, 403);

    // Direct tampering rejected
    const directPatch = await requestJson(`/returns/${ret1._id}`, 'PATCH', cust1Token, {
      status: 'Refunded',
    });
    assert.equal(directPatch.status, 403);

    // Authorized attachment download checks security headers
    const authFile = await requestRaw(
      `/returns/${ret1._id}/attachments/${ret1.attachments[0].attachmentId}`,
      merch1Token
    );
    assert.equal(authFile.status, 200);
    assert.equal(authFile.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(authFile.headers.get('cache-control'), 'private, no-store');

    console.log('PASS [3]: Strict IDOR isolation, anti-tampering & private evidence headers verified');

    // ---------------------------------------------------------
    // 4. Merchant Review Workflow: Request Info -> Customer Reply -> Approve (No Fake Refund!) -> Receipt
    // ---------------------------------------------------------
    const mStart = await requestJson(`/returns/${ret1._id}/merchant-review`, 'POST', merch1Token, {
      action: 'start_review',
    });
    assert.equal(mStart.status, 200);
    assert.equal(mStart.body.data.status, 'Under Merchant Review');

    const mReqInfo = await requestJson(`/returns/${ret1._id}/merchant-review`, 'POST', merch1Token, {
      action: 'request_info',
      message: 'Please confirm outer box condition before pickup.',
    });
    assert.equal(mReqInfo.status, 200);
    assert.equal(mReqInfo.body.data.status, 'Awaiting Customer Information');

    const cRespInfo = await requestJson(
      `/returns/${ret1._id}/customer-action`,
      'POST',
      cust1Token,
      {
        action: 'respond_info',
        message: 'Outer box is intact and repacked securely.',
      }
    );
    assert.equal(cRespInfo.status, 200);
    assert.equal(cRespInfo.body.data.status, 'Under Merchant Review');

    // Merchant cannot spoof financial fields on approve
    const mSpoofApprove = await requestJson(
      `/returns/${ret1._id}/merchant-review`,
      'POST',
      merch1Token,
      { action: 'approve', refundedAmount: 500 }
    );
    assert.equal(mSpoofApprove.status, 403);

    // Merchant approves return -> MUST NOT mark payment refunded!
    const mApprove = await requestJson(`/returns/${ret1._id}/merchant-review`, 'POST', merch1Token, {
      action: 'approve',
      note: 'Drop off or hand to pickup courier.',
    });
    assert.equal(mApprove.status, 200);
    assert.equal(mApprove.body.data.status, 'Approved');
    assert.equal(mApprove.body.data.refundedAmount, 0);

    const ordAfterMerchApprove = await Order.findById(orderOnlineCompleted._id).lean();
    assert.equal(ordAfterMerchApprove?.paymentStatus, 'paid');
    assert.equal(Number(ordAfterMerchApprove?.refundedAmount || 0), 0);

    // Customer marks Return In Transit -> Merchant confirms item received
    const cTransit = await requestJson(
      `/returns/${ret1._id}/customer-action`,
      'POST',
      cust1Token,
      { action: 'mark_in_transit', trackingNote: 'Handed over via Local Courier #442' }
    );
    assert.equal(cTransit.status, 200);
    assert.equal(cTransit.body.data.status, 'Return In Transit');

    const mRecv = await requestJson(`/returns/${ret1._id}/merchant-review`, 'POST', merch1Token, {
      action: 'confirm_received',
      note: 'Item received in cracked condition, ready for verified refund.',
    });
    assert.equal(mRecv.status, 200);
    assert.equal(mRecv.body.data.status, 'Returned to Merchant');

    console.log('PASS [4]: Merchant review, info exchange, non-premature approval & item receipt verified');

    // ---------------------------------------------------------
    // 5. Merchant Reject -> Customer Dispute Escalation -> Internal Notes Isolation
    // ---------------------------------------------------------
    // Reject without reason fails 400
    const mRejNoReason = await requestJson(
      `/returns/${ret2._id}/merchant-review`,
      'POST',
      merch1Token,
      { action: 'reject', reason: 'no' }
    );
    assert.equal(mRejNoReason.status, 400);

    const mRej = await requestJson(`/returns/${ret2._id}/merchant-review`, 'POST', merch1Token, {
      action: 'reject',
      reason: 'Minor natural bamboo grain variation does not qualify as defect.',
    });
    assert.equal(mRej.status, 200);
    assert.equal(mRej.body.data.status, 'Rejected');

    // Customer opens platform dispute on ret2
    const cDisp = await requestJson(`/returns/${ret2._id}/customer-action`, 'POST', cust1Token, {
      action: 'open_dispute',
      reason: 'Listing showed matte black stain, received pale natural wood finish.',
    });
    assert.equal(cDisp.status, 200);
    assert.equal(cDisp.body.data.status, 'Under Dispute Review');
    assert.equal(cDisp.body.data.disputeRaised, true);
    assert.ok(cDisp.body.data.linkedDisputeId);
    assert.ok(cDisp.body.data.linkedDisputeNumber?.startsWith('DSP-'));

    // Regular admin blocked from SuperAdmin returns console
    const regAdminTry = await requestJson('/admin/superadmin/returns', 'GET', adminToken);
    assert.equal(regAdminTry.status, 403);

    // SuperAdmin adds internal note -> MUST be hidden from customer & merchant!
    const saNote = await requestJson(`/admin/superadmin/returns/${ret2._id}/notes`, 'POST', superToken, {
      note: 'Confidential SLA check: store had 2 prior photo mismatch complaints this month.',
    });
    assert.equal(saNote.status, 200);
    assert.equal(saNote.body.data.internalNotes.length, 1);

    const custCheckRet2 = await requestJson(`/returns/${ret2._id}`, 'GET', cust1Token);
    assert.equal(custCheckRet2.body.data.internalNotes, undefined, 'Customer MUST NEVER see internalNotes');
    const merchCheckRet2 = await requestJson(`/returns/${ret2._id}`, 'GET', merch1Token);
    assert.equal(merchCheckRet2.body.data.internalNotes, undefined, 'Merchant MUST NEVER see internalNotes');

    console.log('PASS [5]: Rejection, dispute escalation with linked Dispute doc & internal notes isolation verified');

    // ---------------------------------------------------------
    // 6. SuperAdmin Resolution + Verified Gateway Refund Processing -> Sync Settled + Over-Refund & Failure Guards
    // ---------------------------------------------------------
    // Over-refund attempt rejected strictly
    const overRefundAttempt = await requestJson(
      `/admin/superadmin/returns/${ret1._id}/execute-refund`,
      'POST',
      superToken,
      { approvedRefundAmount: 5000, reason: 'Over-refund test' }
    );
    assert.equal(overRefundAttempt.status, 400);
    assert.equal(overRefundAttempt.body.code, 'EXCEEDS_REFUNDABLE_BALANCE');

    // Execute real verified refund for ret1 (₹500) -> enters Refund Processing via mock async payment adapter
    const execRet1 = await requestJson(
      `/admin/superadmin/returns/${ret1._id}/execute-refund`,
      'POST',
      superToken,
      { approvedRefundAmount: 500, reason: 'Verified ceramic kettle return refund' }
    );
    assert.equal(execRet1.status, 200);
    assert.equal(execRet1.body.data.status, 'Refund Processing');
    assert.ok(execRet1.body.data.linkedRefundId);

    const linkedOrderMid = await Order.findById(orderOnlineCompleted._id).lean();
    const orderRf1 = (linkedOrderMid?.refunds || []).find(
      (r: any) => r.refundId === execRet1.body.data.linkedRefundId
    );
    assert.ok(orderRf1?.providerRefundReference);

    // Simulate payment provider processing completion -> sync_refund moves ReturnRequest to Refunded!
    const mockAdapter = getActivePaymentProviderAdapter() as MockPaymentProviderAdapter;
    mockAdapter.setMockRefundOutcome(orderRf1!.providerRefundReference!, 'processed');

    const syncRet1 = await requestJson(
      `/admin/superadmin/returns/${ret1._id}/sync-refund`,
      'POST',
      superToken,
      {}
    );
    assert.equal(syncRet1.status, 200);
    assert.equal(syncRet1.body.data.status, 'Refunded');
    assert.equal(syncRet1.body.data.refundedAmount, 500);

    const ordAfterRet1Settled = await Order.findById(orderOnlineCompleted._id).lean();
    assert.equal(ordAfterRet1Settled?.refundedAmount, 500);
    // Partial refund keeps order paymentStatus as 'paid' for remaining balance
    assert.equal(ordAfterRet1Settled?.paymentStatus, 'paid');

    const settledNotif = await Notification.findOne({
      user: String(cust1._id),
      type: 'return',
      eventType: 'return_refunded',
      'metadata.returnRequestId': String(ret1._id),
    }).lean();
    assert.ok(settledNotif, 'Customer must receive return_refunded notification on verified refund settlement');

    // Duplicate refund execution blocked 409
    const dupExecRet1 = await requestJson(
      `/admin/superadmin/returns/${ret1._id}/execute-refund`,
      'POST',
      superToken,
      { approvedRefundAmount: 500 }
    );
    assert.equal(dupExecRet1.status, 409);
    assert.equal(dupExecRet1.body.code, 'DUPLICATE_REFUND_BLOCKED');

    // SuperAdmin resolves ret2 dispute (mandatory reason enforced) -> syncs linked Dispute & tests failure revert
    const badRes = await requestJson(
      `/admin/superadmin/returns/${ret2._id}/resolve`,
      'POST',
      superToken,
      { outcome: 'partial_refund', reason: 'no' }
    );
    assert.equal(badRes.status, 400);

    const resRet2 = await requestJson(
      `/admin/superadmin/returns/${ret2._id}/resolve`,
      'POST',
      superToken,
      {
        outcome: 'partial_refund',
        approvedRefundAmount: 150,
        reason: 'Partial ₹150 compensation approved for finish discrepancy.',
      }
    );
    assert.equal(resRet2.status, 200);
    assert.equal(resRet2.body.data.approvedRefundAmount, 150);
    assert.equal(resRet2.body.data.refundedAmount, 0);

    const linkedDisputeAfter = await Dispute.findById(cDisp.body.data.linkedDisputeId).lean();
    assert.equal(linkedDisputeAfter?.status, 'resolved');

    // Execute ret2 refund -> mark failed via mock adapter -> sync_refund reverts from Refund Processing cleanly!
    const execRet2 = await requestJson(
      `/admin/superadmin/returns/${ret2._id}/execute-refund`,
      'POST',
      superToken,
      { approvedRefundAmount: 150, reason: 'Dispute partial refund' }
    );
    assert.equal(execRet2.status, 200);
    assert.equal(execRet2.body.data.status, 'Refund Processing');

    const ordMid2 = await Order.findById(orderOnlineCompleted._id).lean();
    const orderRf2 = (ordMid2?.refunds || []).find(
      (r: any) => r.refundId === execRet2.body.data.linkedRefundId
    );
    mockAdapter.setMockRefundOutcome(
      orderRf2!.providerRefundReference!,
      'failed',
      'MOCK_GATEWAY_DECLINED'
    );

    const syncFailRet2 = await requestJson(
      `/admin/superadmin/returns/${ret2._id}/sync-refund`,
      'POST',
      superToken,
      {}
    );
    assert.equal(syncFailRet2.status, 200);
    assert.equal(syncFailRet2.body.data.status, 'Under Dispute Review');
    assert.equal(syncFailRet2.body.data.refundedAmount, 0);

    console.log('PASS [6]: Verified gateway Refund Processing -> Refunded sync, duplicate block & failure rollback verified');

    // ---------------------------------------------------------
    // 7. COD Unpaid vs Paid Manual Offline Refund Guard
    // ---------------------------------------------------------
    const retCodUnpaid = (
      await requestJson('/returns', 'POST', cust1Token, {
        orderId: String(orderCodUnpaid._id),
        items: [{ product: String(prodReturnable1._id), quantity: 1 }],
        reason: 'Missing item',
        description: 'Testing unpaid COD return refund safeguard.',
      })
    ).body.data;
    assert.equal(retCodUnpaid.eligibleRefundAmount, 0);

    const execCodUnpaid = await requestJson(
      `/admin/superadmin/returns/${retCodUnpaid._id}/execute-refund`,
      'POST',
      superToken,
      {
        approvedRefundAmount: 100,
        manualOfflineConfirmed: true,
        manualRefundReference: 'CASH-9999',
      }
    );
    assert.equal(execCodUnpaid.status, 400);
    assert.equal(execCodUnpaid.body.code, 'ORDER_NOT_PAID');

    const retCodPaid = (
      await requestJson('/returns', 'POST', cust1Token, {
        orderId: String(orderCodPaid._id),
        items: [{ product: String(prodReturnable2._id), quantity: 1 }],
        reason: 'Damaged product',
        description: 'Collected COD return requiring explicit manual refund confirmation.',
      })
    ).body.data;
    assert.equal(retCodPaid.eligibleRefundAmount, 300);

    // Without explicit offline confirmation + reference -> MUST fail!
    const execCodNoConfirm = await requestJson(
      `/admin/superadmin/returns/${retCodPaid._id}/execute-refund`,
      'POST',
      superToken,
      { approvedRefundAmount: 300 }
    );
    assert.equal(execCodNoConfirm.status, 400);
    assert.equal(execCodNoConfirm.body.code, 'OFFLINE_REFUND_CONFIRMATION_REQUIRED');

    // With explicit offline confirmation + valid reference -> succeeds cleanly!
    const execCodConfirmed = await requestJson(
      `/admin/superadmin/returns/${retCodPaid._id}/execute-refund`,
      'POST',
      superToken,
      {
        approvedRefundAmount: 300,
        manualOfflineConfirmed: true,
        manualRefundReference: 'UPI-REFUND-449812',
      }
    );
    assert.equal(execCodConfirmed.status, 200);
    assert.equal(execCodConfirmed.body.data.status, 'Refunded');
    assert.equal(execCodConfirmed.body.data.refundedAmount, 300);

    // Search & filter checks on SuperAdmin list endpoint
    const saList = await requestJson(
      `/admin/superadmin/returns?q=${encodeURIComponent(ret1.requestRef)}&status=Refunded`,
      'GET',
      superToken
    );
    assert.equal(saList.status, 200);
    assert.equal(saList.body.data.requests.length, 1);
    assert.ok(saList.body.data.stats.total >= 4);

    console.log('PASS [7]: Unpaid COD block, collected COD manual confirmation guard & SuperAdmin KPI/filter search verified');
    console.log('\nALL RETURNS & DISPUTES TESTS PASSED CLEANLY.');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    clearPaymentProviderCacheForTesting();

    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
  }
}

runReturnsDisputesTests().catch((err) => {
  console.error('returnsDisputes.test.ts FAILED:', err);
  process.exit(1);
});
