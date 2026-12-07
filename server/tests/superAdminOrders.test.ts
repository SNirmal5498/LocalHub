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
  Notification,
  Order,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import orderRoutes from '../routes/order.routes.js';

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

async function runSuperAdminOrdersTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_orders_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      Notification.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (path: string, method = 'GET', token?: string, payload?: any) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const json = (await res.json().catch(() => ({}))) as any;
      return { status: res.status, json };
    };

    const passwordHash = await bcrypt.hash('TestPass123!', 10);
    const secret = getJwtSecret();

    const [superAdmin, stdAdmin, owner1, owner2, customer1, customer2, driver] = await Promise.all([
      User.create({
        name: 'Platform SuperAdmin',
        email: `superadmin_${runId}@localhub.test`,
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
        phone: '+919900000001',
      }),
      User.create({
        name: 'Standard Admin',
        email: `admin_${runId}@localhub.test`,
        password: passwordHash,
        role: 'admin',
        status: 'active',
        phone: '+919900000002',
      }),
      User.create({
        name: 'Asha Bakery Owner',
        email: `merchant1_${runId}@localhub.test`,
        password: passwordHash,
        role: 'owner',
        status: 'active',
        phone: '+919900000003',
      }),
      User.create({
        name: 'Rohan Roasters Owner',
        email: `merchant2_${runId}@localhub.test`,
        password: passwordHash,
        role: 'owner',
        status: 'active',
        phone: '+919900000004',
      }),
      User.create({
        name: 'Priya Sharma',
        email: `priya_${runId}@localhub.test`,
        password: passwordHash,
        role: 'customer',
        status: 'active',
        phone: '+919900000005',
      }),
      User.create({
        name: 'Kabir Verma',
        email: `kabir_${runId}@localhub.test`,
        password: passwordHash,
        role: 'customer',
        status: 'active',
        phone: '+919900000006',
      }),
      User.create({
        name: 'Dev Courier',
        email: `driver_${runId}@localhub.test`,
        password: passwordHash,
        role: 'delivery_person',
        status: 'active',
        phone: '+919900000007',
      }),
    ]);

    const signFor = (user: any) =>
      jwt.sign(
        { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion ?? 0 },
        secret,
        { expiresIn: '2h' }
      );

    const saToken = signFor(superAdmin);
    const adminToken = signFor(stdAdmin);
    const owner1Token = signFor(owner1);
    const cust1Token = signFor(customer1);
    const driverToken = signFor(driver);

    const category = await Category.create({
      name: `Artisan Food ${runId}`,
      slug: `artisan-food-${runId}`,
      description: 'Fresh foods and drinks',
      isActive: true,
    });

    const [biz1, biz2] = await Promise.all([
      Business.create({
        name: 'Asha Hearth Bakery',
        slug: `asha-bakery-${runId}`,
        owner: String(owner1._id),
        category: category.name,
        description: 'Sourdough and bakes',
        address: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        phone: '+918040001111',
        email: `bakery_${runId}@localhub.test`,
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        supportsDelivery: true,
        supportsPickup: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        codEnabled: true,
        payAtStoreEnabled: true,
      }),
      Business.create({
        name: 'Rohan Bean Roasters',
        slug: `rohan-roasters-${runId}`,
        owner: String(owner2._id),
        category: category.name,
        description: 'Specialty beans',
        address: '44 Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
        country: 'India',
        phone: '+918040002222',
        email: `roasters_${runId}@localhub.test`,
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        supportsDelivery: true,
        supportsPickup: true,
        deliveryEnabled: true,
        pickupEnabled: true,
        codEnabled: true,
        payAtStoreEnabled: false,
      }),
    ]);

    const [prod1, prod2, prod3] = await Promise.all([
      Product.create({
        name: 'Butter Croissant',
        business: String(biz1._id),
        category: category.name,
        categoryId: String(category._id),
        price: 100,
        stock: 20,
        trackInventory: true,
        isAvailable: true,
        sku: `CROIS-${runId}`,
      }),
      Product.create({
        name: 'Cold Brew Bottle',
        business: String(biz1._id),
        category: category.name,
        categoryId: String(category._id),
        price: 180,
        stock: 15,
        trackInventory: true,
        isAvailable: true,
        sku: `BREW-${runId}`,
      }),
      Product.create({
        name: 'Single Origin Beans',
        business: String(biz2._id),
        category: category.name,
        categoryId: String(category._id),
        price: 450,
        stock: 30,
        trackInventory: true,
        isAvailable: true,
        sku: `BEAN-${runId}`,
      }),
    ]);

    const now = new Date();
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);

    // Order 1: Pending Pickup + Pay-at-Store + pending_collection
    const ord1 = await Order.create({
      orderNumber: `LH-SA-101-${runId}`,
      customer: String(customer1._id),
      customerName: customer1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [{ product: String(prod1._id), name: prod1.name, price: 100, lineSubtotal: 200, quantity: 2 }],
      subtotal: 200,
      discount: 0,
      taxAmount: 0,
      deliveryFee: 0,
      totalAmount: 200,
      deliveryType: 'pickup',
      phone: customer1.phone,
      paymentMethod: 'pay_at_store',
      paymentStatus: 'pending',
      offlinePayment: {
        paymentMethod: 'pay_at_store',
        collectionStatus: 'pending_collection',
        outstandingAmount: 200,
        collectedAmount: 0,
      },
      orderStatus: 'Pending',
      createdAt: twoHoursAgo,
    });

    // Order 2: Preparing Delivery + Online Paid + Requested Cancellation + sensitive hash to ensure redaction
    const ord2 = await Order.create({
      orderNumber: `LH-SA-102-${runId}`,
      customer: String(customer2._id),
      customerName: customer2.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        { product: String(prod1._id), name: prod1.name, price: 100, lineSubtotal: 200, quantity: 2 },
        { product: String(prod2._id), name: prod2.name, price: 180, lineSubtotal: 350, quantity: 2 },
      ],
      subtotal: 550,
      discount: 0,
      taxAmount: 0,
      deliveryFee: 0,
      totalAmount: 550,
      capturedAmount: 550,
      deliveryType: 'delivery',
      deliveryAddress: {
        street: '100 Feet Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
      },
      phone: customer2.phone,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: `pay_live_987_${runId}`,
      paymentGateway: {
        providerKey: 'razorpay_test',
        providerLabel: 'Razorpay (Test)',
        isMockAdapter: true,
        status: 'successful',
        providerOrderId: `order_rp_${runId}`,
        providerPaymentId: `pay_live_987_${runId}`,
        signatureVerified: true,
        idempotencyRequestHash: 'secret_internal_hash_must_never_leak',
        amount: 550,
        currency: 'INR',
      },
      orderStatus: 'Preparing',
      cancellationRequest: {
        status: 'Requested',
        reason: 'Customer ordered by mistake',
        requestedBy: String(customer2._id),
        requestedAt: now,
      },
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
    });

    // Order 3: Completed Pickup + COD Paid + Verified OTP secrets (must never leak otpHash/salt)
    const ord3 = await Order.create({
      orderNumber: `LH-SA-103-${runId}`,
      customer: String(customer1._id),
      customerName: customer1.name,
      business: String(biz2._id),
      businessName: biz2.name,
      items: [{ product: String(prod3._id), name: prod3.name, price: 420, lineSubtotal: 420, quantity: 1 }],
      subtotal: 420,
      discount: 0,
      totalAmount: 420,
      capturedAmount: 420,
      deliveryType: 'pickup',
      phone: customer1.phone,
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      offlinePayment: {
        paymentMethod: 'cod',
        collectionStatus: 'collection_confirmed',
        outstandingAmount: 0,
        collectedAmount: 420,
        collectorId: String(owner2._id),
        collectorName: owner2.name,
        collectorRole: 'owner',
        collectedAt: now,
      },
      orderStatus: 'Completed',
      pickedUpAt: now,
      pickupOtp: {
        otpHash: 'otp_secret_hash_must_not_leak',
        salt: 'otp_secret_salt_must_not_leak',
        generatedAt: twoHoursAgo,
        expiresAt: new Date(Date.now() + 3600000),
        usedAt: now,
        verifiedAt: now,
        verifiedBy: String(owner2._id),
        verifiedByRole: 'owner',
      },
      createdAt: new Date(Date.now() - 40 * 60 * 1000),
    });

    // Order 4: Out for Delivery + Online Partially Refunded + Pending Refund Request (without handover timestamp)
    const ord4 = await Order.create({
      orderNumber: `LH-SA-104-${runId}`,
      customer: String(customer2._id),
      customerName: customer2.name,
      business: String(biz2._id),
      businessName: biz2.name,
      items: [{ product: String(prod3._id), name: prod3.name, price: 450, lineSubtotal: 900, quantity: 2 }],
      subtotal: 900,
      discount: 0,
      totalAmount: 900,
      capturedAmount: 900,
      refundedAmount: 250,
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'merchant',
      deliveryAssignment: {
        deliveryPersonId: String(driver._id),
        deliveryPersonName: driver.name,
        deliveryPersonPhone: driver.phone,
        assignedBy: String(owner2._id),
        assignedByName: owner2.name,
        assignedByRole: 'owner',
        assignedAt: now,
      },
      deliveryAddress: {
        street: 'Church Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
      },
      phone: customer2.phone,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: `pay_part_${runId}`,
      orderStatus: 'Out for Delivery',
      refundRequest: {
        refundId: `ref_part_${runId}`,
        refundReference: `REF-${runId}-1`,
        status: 'Requested',
        reason: 'Missing one pouch during packing',
        requestedAmount: 200,
        refundType: 'partial',
        requestedBy: String(customer2._id),
        requestedAt: now,
      },
      refunds: [
        {
          refundId: `ref_prev_${runId}`,
          refundReference: `REF-${runId}-0`,
          status: 'Successful',
          reason: 'Initial adjustment',
          requestedAmount: 250,
          approvedAmount: 250,
          refundedAmount: 250,
          refundType: 'partial',
          requestedBy: String(customer2._id),
          requestedAt: twoHoursAgo,
        },
        {
          refundId: `ref_part_${runId}`,
          refundReference: `REF-${runId}-1`,
          status: 'Requested',
          reason: 'Missing one pouch during packing',
          requestedAmount: 200,
          refundType: 'partial',
          requestedBy: String(customer2._id),
          requestedAt: now,
        },
      ],
      createdAt: new Date(Date.now() - 20 * 60 * 1000),
    });

    // Order 5: Historical Cancelled + Refunded Order (10 days old - must stay completely intact)
    const ord5 = await Order.create({
      orderNumber: `LH-SA-105-${runId}`,
      customer: String(customer1._id),
      customerName: customer1.name,
      business: String(biz2._id),
      businessName: biz2.name,
      items: [{ product: String(prod3._id), name: prod3.name, price: 300, lineSubtotal: 300, quantity: 1 }],
      subtotal: 300,
      totalAmount: 300,
      capturedAmount: 300,
      refundedAmount: 300,
      deliveryType: 'pickup',
      phone: customer1.phone,
      paymentMethod: 'online',
      paymentStatus: 'refunded',
      orderStatus: 'Cancelled',
      createdAt: tenDaysAgo,
      updatedAt: tenDaysAgo,
    });

    // Order 6: Ready Pickup + Online Paid (OTP pending_verification, not handed over yet)
    const ord6 = await Order.create({
      orderNumber: `LH-SA-106-${runId}`,
      customer: String(customer1._id),
      customerName: customer1.name,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [{ product: String(prod2._id), name: prod2.name, price: 180, lineSubtotal: 180, quantity: 1 }],
      subtotal: 180,
      totalAmount: 180,
      capturedAmount: 180,
      deliveryType: 'pickup',
      phone: customer1.phone,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: `pay_ready_${runId}`,
      orderStatus: 'Ready',
      pickupOtp: {
        otpHash: 'otp_ready_hash_hidden',
        salt: 'otp_ready_salt_hidden',
        generatedAt: now,
        expiresAt: new Date(Date.now() + 3600000),
      },
      createdAt: now,
    });

    // 1. Authorization / RBAC Enforcement
    const unauthRes = await requestJson('/admin/superadmin/orders');
    assert.equal(unauthRes.status, 401);

    for (const badToken of [cust1Token, owner1Token, driverToken, adminToken]) {
      const forbiddenList = await requestJson('/admin/superadmin/orders', 'GET', badToken);
      assert.equal(forbiddenList.status, 403);
      const forbiddenDetail = await requestJson(`/admin/superadmin/orders/${ord1._id}`, 'GET', badToken);
      assert.equal(forbiddenDetail.status, 403);
      const forbiddenNote = await requestJson(`/admin/superadmin/orders/${ord1._id}/notes`, 'POST', badToken, {
        note: 'Unauthorized note attempt',
      });
      assert.equal(forbiddenNote.status, 403);
    }

    // Legacy admin route must continue to work for standard admin
    const legacyAdminRes = await requestJson('/admin/orders', 'GET', adminToken);
    assert.equal(legacyAdminRes.status, 200);
    assert.equal(legacyAdminRes.json.success, true);

    console.log('PASS [1]: SuperAdmin order RBAC & legacy admin compatibility verified');

    // 2. Listing, Summary KPIs & Server-Side Pagination
    const listPage1 = await requestJson('/admin/superadmin/orders?limit=2&page=1', 'GET', saToken);
    assert.equal(listPage1.status, 200);
    assert.equal(listPage1.json.success, true);
    const { summary, pagination, orders: pageOrders } = listPage1.json.data;
    assert.equal(summary.totalOrders, 6);
    assert.equal(summary.pendingOrders, 1);
    assert.equal(summary.processingOrders, 3);
    assert.equal(summary.completedOrders, 1);
    assert.equal(summary.cancelledOrders, 1);
    assert.equal(summary.awaitingPaymentOrders, 1);
    assert.equal(summary.awaitingFulfilmentOrders, 4);
    assert.equal(summary.pendingCancellationRequests, 1);
    assert.equal(summary.pendingRefundRequests, 1);
    assert.equal(pageOrders.length, 2);
    assert.equal(pagination.total, 6);
    assert.equal(pagination.totalPages, 3);

    console.log('PASS [2]: Summary KPIs and server-side pagination verified');

    // 3. Combinable Search, Filter & Sorting Queries
    const searchByPayRef = await requestJson(`/admin/superadmin/orders?q=pay_live_987_${runId}`, 'GET', saToken);
    assert.equal(searchByPayRef.status, 200);
    assert.equal(searchByPayRef.json.data.orders.length, 1);
    assert.equal(searchByPayRef.json.data.orders[0]._id, String(ord2._id));

    const comboPickupCod = await requestJson(
      '/admin/superadmin/orders?fulfilmentMethod=pickup&paymentMethod=cod&orderStatus=Completed',
      'GET',
      saToken
    );
    assert.equal(comboPickupCod.json.data.orders.length, 1);
    assert.equal(comboPickupCod.json.data.orders[0]._id, String(ord3._id));

    const partialRefundRes = await requestJson(
      '/admin/superadmin/orders?paymentStatus=partially_refunded',
      'GET',
      saToken
    );
    assert.equal(partialRefundRes.json.data.orders.length, 1);
    assert.equal(partialRefundRes.json.data.orders[0]._id, String(ord4._id));
    assert.equal(partialRefundRes.json.data.orders[0].effectivePaymentStatus, 'partially_refunded');

    const awaitingPayRes = await requestJson('/admin/superadmin/orders?paymentStatus=awaiting_payment', 'GET', saToken);
    assert.equal(awaitingPayRes.json.data.orders.length, 1);
    assert.equal(awaitingPayRes.json.data.orders[0]._id, String(ord1._id));

    const rangeAndAmountSort = await requestJson(
      '/admin/superadmin/orders?minAmount=500&maxAmount=950&sort=amount_desc',
      'GET',
      saToken
    );
    assert.equal(rangeAndAmountSort.json.data.orders.length, 2);
    assert.equal(rangeAndAmountSort.json.data.orders[0]._id, String(ord4._id));
    assert.equal(rangeAndAmountSort.json.data.orders[1]._id, String(ord2._id));

    const startDay = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const endDay = new Date().toISOString().slice(0, 10);
    const customDateRes = await requestJson(
      `/admin/superadmin/orders?range=custom&startDate=${startDay}&endDate=${endDay}&sort=oldest`,
      'GET',
      saToken
    );
    assert.equal(customDateRes.json.data.orders.length, 5);
    assert.equal(
      customDateRes.json.data.orders.some((o: any) => o._id === String(ord5._id)),
      false
    );

    console.log('PASS [3]: Combinable search, date range, amount range, derived payment filter & sorting verified');

    // 4. Detail View & Strict Redaction of Secrets
    const ord3Detail = await requestJson(`/admin/superadmin/orders/${ord3._id}`, 'GET', saToken);
    assert.equal(ord3Detail.status, 200);
    const detail3Str = JSON.stringify(ord3Detail.json.data);
    assert.equal(detail3Str.includes('otp_secret_hash_must_not_leak'), false);
    assert.equal(detail3Str.includes('otp_secret_salt_must_not_leak'), false);
    assert.equal(detail3Str.includes('passwordHash'), false);
    assert.equal(ord3Detail.json.data.order.pickupOtp?.status, 'verified');
    assert.equal(ord3Detail.json.data.customer.email, customer1.email);
    assert.equal(ord3Detail.json.data.merchant.email, owner2.email);

    const ord2Detail = await requestJson(`/admin/superadmin/orders/${ord2._id}`, 'GET', saToken);
    assert.equal(ord2Detail.status, 200);
    assert.equal(JSON.stringify(ord2Detail.json.data).includes('secret_internal_hash_must_never_leak'), false);

    console.log('PASS [4]: Detail inspection and sensitive credential/hash redaction verified');

    // 5. Internal Admin Notes, Escalation/Resolution & Isolation from Customers/Merchants
    const shortNoteRes = await requestJson(`/admin/superadmin/orders/${ord1._id}/notes`, 'POST', saToken, {
      note: 'ab',
    });
    assert.equal(shortNoteRes.status, 400);

    const addNoteRes = await requestJson(`/admin/superadmin/orders/${ord1._id}/notes`, 'POST', saToken, {
      note: 'Internal fraud monitor note: verify pickup identity',
    });
    assert.equal(addNoteRes.status, 200);
    assert.equal(addNoteRes.json.data.order.adminNotes.length, 1);

    const escalateRes = await requestJson(`/admin/superadmin/orders/${ord1._id}/escalation`, 'POST', saToken, {
      action: 'escalate',
      priority: 'critical',
      reason: 'Duplicate pay-at-store risk flagged',
    });
    assert.equal(escalateRes.status, 200);
    assert.equal(escalateRes.json.data.order.investigation.isEscalated, true);
    assert.equal(escalateRes.json.data.order.investigation.priority, 'critical');

    // Duplicate escalation blocked
    const dupEscalateRes = await requestJson(`/admin/superadmin/orders/${ord1._id}/escalation`, 'POST', saToken, {
      action: 'escalate',
      priority: 'high',
      reason: 'Second attempt',
    });
    assert.equal(dupEscalateRes.status, 409);

    const escalatedFilter = await requestJson('/admin/superadmin/orders?escalatedOnly=true', 'GET', saToken);
    assert.equal(escalatedFilter.json.data.orders.length, 1);
    assert.equal(escalatedFilter.json.data.orders[0]._id, String(ord1._id));

    // Customer & Merchant APIs must NEVER leak adminNotes or investigation
    const custViewOrd1 = await requestJson(`/orders/${ord1._id}`, 'GET', cust1Token);
    assert.equal(custViewOrd1.status, 200);
    assert.equal(custViewOrd1.json.data.adminNotes, undefined);
    assert.equal(custViewOrd1.json.data.investigation, undefined);

    const merchViewOrders = await requestJson(`/orders/merchant?businessId=${biz1._id}`, 'GET', owner1Token);
    assert.equal(merchViewOrders.status, 200);
    const merchOrd1 = merchViewOrders.json.data.find((o: any) => String(o._id) === String(ord1._id));
    assert.ok(merchOrd1);
    assert.equal(merchOrd1.adminNotes, undefined);
    assert.equal(merchOrd1.investigation, undefined);

    const resolveEscalateRes = await requestJson(`/admin/superadmin/orders/${ord1._id}/escalation`, 'POST', saToken, {
      action: 'resolve',
      reason: 'Verified customer account cleanly',
    });
    assert.equal(resolveEscalateRes.status, 200);
    assert.equal(resolveEscalateRes.json.data.order.investigation.isEscalated, false);

    const dupResolveRes = await requestJson(`/admin/superadmin/orders/${ord1._id}/escalation`, 'POST', saToken, {
      action: 'resolve',
      reason: 'Already resolved',
    });
    assert.equal(dupResolveRes.status, 409);

    console.log('PASS [5]: Internal admin notes, escalation lifecycle & customer/merchant redaction verified');

    // 6. Safeguards Against Arbitrary Paid Overrides, Stage Skipping & Evidence-Less Completion
    const patchPaidRes = await requestJson(`/admin/superadmin/orders/${ord1._id}`, 'PATCH', saToken, {
      paymentStatus: 'paid',
      totalAmount: 1,
    });
    assert.equal(patchPaidRes.status, 403);
    assert.equal(patchPaidRes.json.code, 'PROTECTED_ORDER_MUTATION');

    const statusWithPaidOverride = await requestJson(
      `/admin/superadmin/orders/${ord1._id}/status`,
      'PUT',
      saToken,
      { orderStatus: 'Accepted', paymentStatus: 'paid' }
    );
    assert.equal(statusWithPaidOverride.status, 403);

    const skipToCompleted = await requestJson(`/admin/superadmin/orders/${ord1._id}/status`, 'PUT', saToken, {
      orderStatus: 'Completed',
    });
    assert.equal(skipToCompleted.status, 400);

    const readyPickupWithoutOtp = await requestJson(`/admin/superadmin/orders/${ord6._id}/status`, 'PUT', saToken, {
      orderStatus: 'Completed',
    });
    assert.equal(readyPickupWithoutOtp.status, 400);
    assert.equal(readyPickupWithoutOtp.json.code, 'FULFILMENT_EVIDENCE_REQUIRED');

    const deliveryWithoutHandover = await requestJson(
      `/admin/superadmin/orders/${ord4._id}/status`,
      'PUT',
      saToken,
      { orderStatus: 'Completed' }
    );
    assert.equal(deliveryWithoutHandover.status, 400);
    assert.equal(deliveryWithoutHandover.json.code, 'FULFILMENT_EVIDENCE_REQUIRED');

    const directCancelViaStatus = await requestJson(`/admin/superadmin/orders/${ord1._id}/status`, 'PUT', saToken, {
      orderStatus: 'Cancelled',
    });
    assert.equal(directCancelViaStatus.status, 400);
    assert.equal(directCancelViaStatus.json.code, 'USE_CANCEL_WORKFLOW');

    console.log('PASS [6]: Unpaid->Paid tampering, stage skipping & unverified completion safeguards verified');

    // 7. Controlled Cancellation, Inventory Restock, COD/Pay-at-Store Sync & Paid Auto-Refund Request
    const prod1StockBefore = (await Product.findById(prod1._id).lean())!.stock;
    const prod2StockBefore = (await Product.findById(prod2._id).lean())!.stock;

    const emptyReasonCancel = await requestJson(`/admin/superadmin/orders/${ord1._id}/cancel`, 'POST', saToken, {
      reason: 'no',
    });
    assert.equal(emptyReasonCancel.status, 400);

    // Cancel Pending Pay-at-Store order 1
    const cancelOrd1Res = await requestJson(`/admin/superadmin/orders/${ord1._id}/cancel`, 'POST', saToken, {
      reason: 'Customer requested cancellation via support phone call',
    });
    assert.equal(cancelOrd1Res.status, 200);
    assert.equal(cancelOrd1Res.json.data.order.orderStatus, 'Cancelled');
    assert.equal(cancelOrd1Res.json.data.order.paymentStatus, 'pending');
    assert.equal(cancelOrd1Res.json.data.order.offlinePayment.collectionStatus, 'cancelled');
    assert.equal(cancelOrd1Res.json.data.refundRequestCreated, false);

    const prod1StockAfterOrd1 = (await Product.findById(prod1._id).lean())!.stock;
    assert.equal(prod1StockAfterOrd1, prod1StockBefore + 2);

    // Duplicate cancel rejected with 409
    const dupCancelOrd1 = await requestJson(`/admin/superadmin/orders/${ord1._id}/cancel`, 'POST', saToken, {
      reason: 'Duplicate attempt',
    });
    assert.equal(dupCancelOrd1.status, 409);

    // Completed order cannot be cancelled
    const cancelCompletedOrd3 = await requestJson(`/admin/superadmin/orders/${ord3._id}/cancel`, 'POST', saToken, {
      reason: 'Cannot cancel completed order',
    });
    assert.equal(cancelCompletedOrd3.status, 400);
    assert.equal(cancelCompletedOrd3.json.code, 'CANNOT_CANCEL_COMPLETED');

    // Cancel Online Paid Ready Order 6 -> must queue automatic RefundRequest & keep paymentStatus='paid' until refund executes
    const cancelOrd6Res = await requestJson(`/admin/superadmin/orders/${ord6._id}/cancel`, 'POST', saToken, {
      reason: 'Merchant oven breakdown prevented pickup',
    });
    assert.equal(cancelOrd6Res.status, 200);
    assert.equal(cancelOrd6Res.json.data.order.orderStatus, 'Cancelled');
    assert.equal(cancelOrd6Res.json.data.order.paymentStatus, 'paid');
    assert.equal(cancelOrd6Res.json.data.refundRequestCreated, true);
    assert.equal(cancelOrd6Res.json.data.order.refundRequest.status, 'Requested');
    assert.equal(cancelOrd6Res.json.data.order.refundRequest.requestedAmount, 180);

    const prod2StockAfterOrd6 = (await Product.findById(prod2._id).lean())!.stock;
    assert.equal(prod2StockAfterOrd6, prod2StockBefore + 1);

    console.log('PASS [7]: Controlled cancellation, stock restock, offline sync & refund queuing verified');

    // 8. Cancellation Request Review & Refund Request Review via SuperAdmin Endpoints
    const reviewCancelOrd2 = await requestJson(
      `/admin/superadmin/orders/${ord2._id}/cancellation-request/review`,
      'POST',
      saToken,
      { action: 'approve', reason: 'Approved by SuperAdmin support' }
    );
    assert.equal(reviewCancelOrd2.status, 200);
    assert.equal(reviewCancelOrd2.json.data.order.orderStatus, 'Cancelled');
    assert.equal(reviewCancelOrd2.json.data.order.cancellationRequest.status, 'Approved');

    const reviewRefundOrd4 = await requestJson(
      `/admin/superadmin/orders/${ord4._id}/refunds/ref_part_${runId}/review`,
      'POST',
      saToken,
      { action: 'approve', reason: 'Confirmed missing unit during audit' }
    );
    assert.equal(reviewRefundOrd4.status, 200);
    assert.equal(reviewRefundOrd4.json.refund.status, 'Approved');

    console.log('PASS [8]: SuperAdmin cancellation & refund request review endpoints verified');

    // 9. AuditLog Entries & Historical Order Integrity
    const auditActions = await AuditLog.distinct('action', { targetType: 'order' });
    for (const action of [
      'superadmin.order.note_added',
      'superadmin.order.escalated',
      'superadmin.order.escalation_resolved',
      'superadmin.order.cancelled',
    ]) {
      assert.ok(auditActions.includes(action), `Missing AuditLog action ${action}`);
    }

    const histOrd5 = await Order.findById(ord5._id).lean();
    assert.ok(histOrd5);
    assert.equal(histOrd5!.orderStatus, 'Cancelled');
    assert.equal(histOrd5!.paymentStatus, 'refunded');
    assert.equal(histOrd5!.totalAmount, 300);
    assert.equal(histOrd5!.refundedAmount, 300);

    console.log('PASS [9]: AuditLog persistence & historical financial integrity verified');
    console.log('\nALL PHASE 8 TASK 5 SUPERADMIN ORDERS MANAGEMENT TESTS PASSED CLEANLY.');
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
  }
}

runSuperAdminOrdersTests().catch((err) => {
  console.error('SUPERADMIN ORDERS TESTS FAILED:', err);
  process.exitCode = 1;
});
