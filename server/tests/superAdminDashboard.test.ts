import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

dotenv.config();

import {
  AuditLog,
  Business,
  CommissionRecord,
  Order,
  Product,
  Review,
  Settlement,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import orderRoutes from '../routes/order.routes.js';
import {
  getSuperAdminDashboardActivity,
  getSuperAdminDashboardOverview,
  getSuperAdminDashboardTrends,
} from '../services/superAdminAnalytics.service.js';
import { SuperAdminKpiGrid } from '../../src/components/admin/SuperAdminKpiGrid.js';
import { SuperAdminChartsSection } from '../../src/components/admin/SuperAdminChartsSection.js';
import { SuperAdminRecentActivitySection } from '../../src/components/admin/SuperAdminRecentActivitySection.js';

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

function makeOrderPayload(overrides: Record<string, any>) {
  return {
    orderNumber: `ORD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    customer: 'cust-id',
    customerName: 'Default Customer Name',
    business: 'biz-id',
    businessName: 'Default Store',
    items: [
      {
        product: 'prod-id',
        name: 'Sample Product',
        price: 100,
        lineSubtotal: 100,
        quantity: 1,
      },
    ],
    subtotal: 100,
    discount: 0,
    deliveryFee: 0,
    totalAmount: 100,
    deliveryType: 'delivery',
    phone: '9999999999',
    deliveryAddress: {
      street: '101 Secret Private Street',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001',
    },
    paymentMethod: 'online',
    paymentStatus: 'paid',
    orderStatus: 'Completed',
    ...overrides,
  };
}

async function runSuperAdminDashboardTests() {
  const runId = Date.now();
  const isolatedDbName = `localhub_superadmin_test_${runId}`;
  const testMongoUri = resolveIsolatedTestMongoUri(isolatedDbName);

  let server: http.Server | null = null;
  let connected = false;

  try {
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      CommissionRecord.init(),
      Settlement.init(),
      Review.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use('/api/admin', adminRoutes);
    app.use('/api/analytics', analyticsRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (path: string, token?: string) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${baseUrl}${path}`, { headers });
      const body = await res.json().catch(() => ({}));
      return { status: res.status, body };
    };

    const signToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );

    // -------------------------------------------------------------
    // 1. Completely Empty Database Handling (Service + HTTP)
    // -------------------------------------------------------------
    const [emptyOverview, emptyTrends, emptyActivity] = await Promise.all([
      getSuperAdminDashboardOverview({ range: 'all' }),
      getSuperAdminDashboardTrends({ range: 'all', granularity: 'daily' }),
      getSuperAdminDashboardActivity({ range: 'all', page: 1, limit: 6 }),
    ]);

    assert.equal(emptyOverview.kpis.totalCustomers, 0);
    assert.equal(emptyOverview.kpis.totalMerchants, 0);
    assert.equal(emptyOverview.kpis.totalApprovedBusinesses, 0);
    assert.equal(emptyOverview.kpis.pendingBusinessApprovals, 0);
    assert.equal(emptyOverview.kpis.totalProducts, 0);
    assert.equal(emptyOverview.kpis.totalOrders, 0);
    assert.equal(emptyOverview.kpis.totalMarketplaceRevenue, 0);
    assert.equal(emptyOverview.kpis.platformCommissionEarned, 0);
    assert.equal(emptyOverview.kpis.pendingMerchantSettlements, 0);
    assert.deepEqual(emptyOverview.topBusinesses, []);
    assert.deepEqual(emptyOverview.bestSellingProducts, []);
    assert.deepEqual(emptyTrends.ordersAndRevenue, []);
    assert.deepEqual(emptyTrends.userGrowth, []);
    assert.equal(emptyActivity.recentOrders.items.length, 0);
    assert.equal(emptyActivity.recentPlatformActivity.items.length, 0);

    // Create SuperAdmin ONLY and verify HTTP endpoints work on 0 business/order/customer DB
    const saUser = await User.create({
      name: 'Root SuperAdmin',
      email: 'root-sa@localhub.test',
      password: 'hashed-secret-password',
      role: 'superadmin',
      status: 'active',
    });
    const saToken = signToken(saUser);

    const emptyHttpOv = await requestJson('/admin/superadmin/overview?range=all', saToken);
    assert.equal(emptyHttpOv.status, 200);
    assert.equal(emptyHttpOv.body.data.kpis.totalMarketplaceRevenue, 0);
    assert.equal(emptyHttpOv.body.data.kpis.totalOrders, 0);
    console.log('PASS [1]: Completely empty database handled cleanly without errors or fake metrics');

    // -------------------------------------------------------------
    // 2. SuperAdmin Authorization & Unauthorized Access Rejection
    // -------------------------------------------------------------
    const [adminUser, customerUser1, customerUser2, merchantUser1, merchantUser2, driverUser] =
      await Promise.all([
        User.create({
          name: 'Standard Admin',
          email: 'std-admin@localhub.test',
          password: 'hashed-password-admin',
          phone: '9000000001',
          role: 'admin',
        }),
        User.create({
          name: 'Alice Johnson',
          email: 'alice.johnson@localhub.test',
          password: 'hashed-secret-customer1',
          phone: '9888811111',
          role: 'customer',
          addresses: [
            {
              fullName: 'Alice Johnson',
              phone: '9888811111',
              houseNumber: '42',
              street: 'Private Lane',
              city: 'Bengaluru',
              state: 'KA',
              postalCode: '560001',
              country: 'India',
              addressType: 'Home',
            },
          ],
          createdAt: new Date(),
        }),
        User.create({
          name: 'Bob Smith',
          email: 'bob.smith@localhub.test',
          password: 'hashed-secret-customer2',
          phone: '9888822222',
          role: 'customer',
          createdAt: new Date(Date.now() - 12 * 86400000), // 12 days ago (in 30d, outside 7d/today)
        }),
        User.create({
          name: 'Fresh Bakery Owner',
          email: 'bakery-owner@localhub.test',
          password: 'hashed-secret-owner1',
          phone: '9777711111',
          role: 'owner',
          createdAt: new Date(),
        }),
        User.create({
          name: 'Craft Coffee Owner',
          email: 'coffee-owner@localhub.test',
          password: 'hashed-secret-owner2',
          phone: '9777722222',
          role: 'business_owner',
          createdAt: new Date(Date.now() - 45 * 86400000), // 45 days ago (outside 30d)
        }),
        User.create({
          name: 'Courier Ravi',
          email: 'courier@localhub.test',
          password: 'hashed-secret-driver',
          phone: '9666611111',
          role: 'delivery_person',
        }),
      ]);

    const adminToken = signToken(adminUser);
    const custToken = signToken(customerUser1);
    const merchToken = signToken(merchantUser1);
    const driverToken = signToken(driverUser);

    for (const ep of [
      '/admin/superadmin/overview',
      '/admin/superadmin/trends',
      '/admin/superadmin/activity',
    ]) {
      assert.equal((await requestJson(ep)).status, 401, `Unauthenticated must be 401 for ${ep}`);
      assert.equal((await requestJson(ep, custToken)).status, 403, `Customer must be 403 for ${ep}`);
      assert.equal((await requestJson(ep, merchToken)).status, 403, `Merchant must be 403 for ${ep}`);
      assert.equal((await requestJson(ep, driverToken)).status, 403, `Delivery staff must be 403 for ${ep}`);
      assert.equal((await requestJson(ep, adminToken)).status, 403, `Non-SuperAdmin admin must be 403 for ${ep}`);
      assert.equal((await requestJson(ep, saToken)).status, 200, `SuperAdmin must succeed (200) for ${ep}`);
    }

    // Legacy /admin/analytics preserves existing admin + superadmin compatibility
    assert.equal((await requestJson('/admin/analytics', adminToken)).status, 200);
    assert.equal((await requestJson('/admin/analytics', saToken)).status, 200);
    assert.equal((await requestJson('/admin/analytics', merchToken)).status, 403);
    console.log('PASS [2]: SuperAdmin RBAC enforced strictly on all new endpoints while legacy admin/analytics preserved');

    // -------------------------------------------------------------
    // 3. Seed Businesses, Products, Orders, Commissions, Settlements & AuditLogs
    // -------------------------------------------------------------
    const oldDate45d = new Date(Date.now() - 45 * 86400000);
    const midDate12d = new Date(Date.now() - 12 * 86400000);
    const nowDate = new Date();

    const [bizActive1, bizActive2, bizPending1, bizPending2] = await Business.create([
      {
        owner: String(merchantUser1._id),
        name: 'Artisan Bakery',
        slug: 'artisan-bakery',
        category: 'Bakery',
        phone: '9777711111',
        address: '10 Flour St',
        city: 'Bengaluru',
        status: 'active',
        rating: 4.8,
        reviewCount: 12,
        createdAt: nowDate,
      },
      {
        owner: String(merchantUser2._id),
        name: 'Craft Coffee Co',
        slug: 'craft-coffee-co',
        category: 'Cafe',
        phone: '9777722222',
        address: '20 Roast Ave',
        city: 'Mumbai',
        status: 'active',
        rating: 4.5,
        reviewCount: 5,
        createdAt: oldDate45d,
      },
      {
        owner: String(merchantUser1._id),
        name: 'Pending Organic Farm',
        slug: 'pending-organic-farm',
        category: 'Grocery',
        phone: '9777711112',
        address: '30 Farm Rd',
        city: 'Pune',
        status: 'pending',
        submittedAt: nowDate,
        createdAt: nowDate,
      },
      {
        owner: String(merchantUser2._id),
        name: 'Review Stationery Hub',
        slug: 'review-stationery-hub',
        category: 'Stationery',
        phone: '9777722223',
        address: '40 Paper Ln',
        city: 'Delhi',
        status: 'under_review',
        submittedAt: midDate12d,
        createdAt: midDate12d,
      },
    ]);

    const [prodCroissant, prodLatte, prodBeans] = await Product.create([
      {
        business: String(bizActive1._id),
        name: 'Butter Croissant',
        price: 250,
        category: 'Bakery',
        sku: 'CROI-01',
        stock: 30,
        isAvailable: true,
        createdAt: nowDate,
      },
      {
        business: String(bizActive1._id),
        name: 'Cold Brew Bottle',
        price: 200,
        category: 'Beverages',
        sku: 'CB-01',
        stock: 20,
        isAvailable: true,
        createdAt: nowDate,
      },
      {
        business: String(bizActive2._id),
        name: 'Espresso Beans 500g',
        price: 500,
        category: 'Coffee',
        sku: 'BEAN-01',
        stock: 15,
        isAvailable: false,
        createdAt: oldDate45d,
      },
    ]);

    // Orders carefully crafted to verify ALL KPI and revenue/commission/settlement edge cases:
    // Order 1 (Today): Online PAID ₹1000, Completed, Commission ₹100 (CommissionRecord), NOT in settlement -> Unsettled payable = ₹900
    const ord1 = await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1001',
        customer: String(customerUser1._id),
        customerName: customerUser1.name,
        business: String(bizActive1._id),
        businessName: bizActive1.name,
        items: [
          {
            product: String(prodCroissant._id),
            name: prodCroissant.name,
            price: 250,
            lineSubtotal: 1000,
            quantity: 4,
          },
        ],
        subtotal: 1000,
        totalAmount: 1000,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        paymentConfirmedAt: nowDate,
        createdAt: nowDate,
      })
    );

    // Order 2 (Today): COD Completed, paymentStatus STILL 'pending' ₹600 -> MUST BE EXCLUDED from collected revenue & commissions!
    const ord2 = await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1002',
        customer: String(customerUser1._id),
        customerName: customerUser1.name,
        business: String(bizActive1._id),
        businessName: bizActive1.name,
        items: [
          {
            product: String(prodColdBrewName(prodLatte)),
            name: prodLatte.name,
            price: 200,
            lineSubtotal: 600,
            quantity: 3,
          },
        ],
        subtotal: 600,
        totalAmount: 600,
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        orderStatus: 'Completed',
        offlinePayment: {
          paymentMethod: 'cod',
          collectionStatus: 'pending_collection',
          outstandingAmount: 600,
          collectedAmount: 0,
        },
        createdAt: nowDate,
      })
    );

    // Order 3 (12 days ago): Pay-at-Store PAID (confirmed offline collection) ₹400, partially refunded ₹100 -> Net collected ₹300!
    // Uses financialSnapshot commission fallback (no CommissionRecord) = ₹40 base -> proportional remaining (300/400) = ₹30!
    // Unsettled payable = 300 - 30 = ₹270!
    const ord3 = await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1003',
        customer: String(customerUser2._id),
        customerName: customerUser2.name,
        business: String(bizActive1._id),
        businessName: bizActive1.name,
        items: [
          {
            product: String(prodLatte._id),
            name: prodLatte.name,
            price: 200,
            lineSubtotal: 400,
            quantity: 2,
          },
        ],
        subtotal: 400,
        totalAmount: 400,
        refundedAmount: 100,
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        paymentConfirmedAt: midDate12d,
        createdAt: midDate12d,
        financialSnapshot: {
          commissionConfigured: true,
          commissionEnabled: true,
          commissionSource: 'platform_default',
          commissionBasis: 'order_total',
          commissionRatePercent: 10,
          roundingMode: 'half_up',
          commissionRefundPolicy: 'proportional_reversal',
          providerSettlementMode: 'internal_ledger',
          commissionBaseAmount: 400,
          platformCommissionAmount: 40,
          grossOrderAmount: 400,
          merchantGrossAmount: 400,
          merchantNetEarningsAmount: 360,
          otherDeductionsAmount: 0,
          currency: 'INR',
          commissionStatus: 'recorded',
        },
      })
    );

    // Order 4 (45 days ago): Online PAID ₹500 on Coffee Co, included in a PENDING Settlement batch (net ₹450, commission ₹50)
    const ord4 = await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1004',
        customer: String(customerUser2._id),
        customerName: customerUser2.name,
        business: String(bizActive2._id),
        businessName: bizActive2.name,
        items: [
          {
            product: String(prodBeans._id),
            name: prodBeans.name,
            price: 500,
            lineSubtotal: 500,
            quantity: 1,
          },
        ],
        subtotal: 500,
        totalAmount: 500,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        settlementStatus: 'pending',
        paymentConfirmedAt: oldDate45d,
        createdAt: oldDate45d,
      })
    );

    // Order 5 (Today): Pending order (Accepted, unpaid COD ₹300)
    await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1005',
        customer: String(customerUser1._id),
        customerName: customerUser1.name,
        business: String(bizActive2._id),
        businessName: bizActive2.name,
        items: [
          {
            product: String(prodBeans._id),
            name: prodBeans.name,
            price: 300,
            lineSubtotal: 300,
            quantity: 1,
          },
        ],
        subtotal: 300,
        totalAmount: 300,
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        orderStatus: 'Accepted',
        createdAt: nowDate,
      })
    );

    // Order 6 (Today): Cancelled & Refunded ₹200 -> 0 collected revenue, +200 refunded
    await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1006',
        customer: String(customerUser1._id),
        customerName: customerUser1.name,
        business: String(bizActive1._id),
        businessName: bizActive1.name,
        items: [
          {
            product: String(prodCroissant._id),
            name: prodCroissant.name,
            price: 200,
            lineSubtotal: 200,
            quantity: 1,
          },
        ],
        subtotal: 200,
        totalAmount: 200,
        refundedAmount: 200,
        paymentMethod: 'online',
        paymentStatus: 'refunded',
        orderStatus: 'Cancelled',
        paymentConfirmedAt: nowDate,
        createdAt: nowDate,
      })
    );

    // Order 7 (Today): Completed ONLINE order already in a COMPLETED settlement batch -> 0 pending settlement
    const ord7 = await Order.create(
      makeOrderPayload({
        orderNumber: 'ORD-SA-1007',
        customer: String(customerUser1._id),
        customerName: customerUser1.name,
        business: String(bizActive2._id),
        businessName: bizActive2.name,
        items: [
          {
            product: String(prodBeans._id),
            name: prodBeans.name,
            price: 500,
            lineSubtotal: 500,
            quantity: 1,
          },
        ],
        subtotal: 500,
        totalAmount: 500,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        settlementStatus: 'completed',
        paymentConfirmedAt: nowDate,
        createdAt: nowDate,
      })
    );

    // Ledger entries for ord1, ord4, ord7, plus ord6 commission + full reversal!
    await CommissionRecord.create([
      {
        ledgerNumber: 'COMM-SA-1',
        entryType: 'commission',
        status: 'recorded',
        idempotencyKey: `comm:${ord1._id}`,
        orderId: String(ord1._id),
        orderNumber: ord1.orderNumber,
        businessId: String(bizActive1._id),
        businessName: bizActive1.name,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionEnabled: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 1000,
        grossOrderAmount: 1000,
        eligibleCommissionBaseAmount: 1000,
        platformCommissionAmount: 100,
        merchantGrossAmount: 1000,
        merchantNetAmount: 900,
        calculatedAt: nowDate,
      },
      {
        ledgerNumber: 'COMM-SA-4',
        entryType: 'commission',
        status: 'recorded',
        idempotencyKey: `comm:${ord4._id}`,
        orderId: String(ord4._id),
        orderNumber: ord4.orderNumber,
        businessId: String(bizActive2._id),
        businessName: bizActive2.name,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionEnabled: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 500,
        grossOrderAmount: 500,
        eligibleCommissionBaseAmount: 500,
        platformCommissionAmount: 50,
        merchantGrossAmount: 500,
        merchantNetAmount: 450,
        calculatedAt: oldDate45d,
      },
      {
        ledgerNumber: 'COMM-SA-6-ORIG',
        entryType: 'commission',
        status: 'reversed',
        idempotencyKey: 'comm:ord6',
        orderId: 'ord-cancelled-id',
        orderNumber: 'ORD-SA-1006',
        businessId: String(bizActive1._id),
        businessName: bizActive1.name,
        paymentMethod: 'online',
        paymentStatus: 'refunded',
        commissionConfigured: true,
        commissionEnabled: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 200,
        grossOrderAmount: 200,
        eligibleCommissionBaseAmount: 200,
        platformCommissionAmount: 20,
        merchantGrossAmount: 200,
        merchantNetAmount: 180,
        calculatedAt: nowDate,
      },
      {
        ledgerNumber: 'COMM-SA-6-REV',
        entryType: 'refund_adjustment',
        status: 'reversed',
        idempotencyKey: 'comm-adj:ord6',
        orderId: 'ord-cancelled-id',
        orderNumber: 'ORD-SA-1006',
        businessId: String(bizActive1._id),
        businessName: bizActive1.name,
        paymentMethod: 'online',
        paymentStatus: 'refunded',
        commissionConfigured: true,
        commissionEnabled: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 200,
        grossOrderAmount: 200,
        eligibleCommissionBaseAmount: 200,
        platformCommissionAmount: -20,
        merchantGrossAmount: 0,
        merchantNetAmount: -180,
        calculatedAt: nowDate,
      },
      {
        ledgerNumber: 'COMM-SA-7',
        entryType: 'commission',
        status: 'recorded',
        idempotencyKey: `comm:${ord7._id}`,
        orderId: String(ord7._id),
        orderNumber: ord7.orderNumber,
        businessId: String(bizActive2._id),
        businessName: bizActive2.name,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionEnabled: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 500,
        grossOrderAmount: 500,
        eligibleCommissionBaseAmount: 500,
        platformCommissionAmount: 50,
        merchantGrossAmount: 500,
        merchantNetAmount: 450,
        calculatedAt: nowDate,
      },
    ]);

    // Settlement batches: 1 pending (₹450 for ord4 @45d), 1 completed (₹450 for ord7 @today)
    await Settlement.create([
      {
        settlementNumber: 'STL-SA-PENDING',
        business: String(bizActive2._id),
        businessName: bizActive2.name,
        orderIds: [String(ord4._id)],
        grossEligibleSales: 500,
        platformCommission: 50,
        netSettlementAmount: 450,
        status: 'pending',
        initiatedBy: String(saUser._id),
        createdAt: oldDate45d,
      },
      {
        settlementNumber: 'STL-SA-DONE',
        business: String(bizActive2._id),
        businessName: bizActive2.name,
        orderIds: [String(ord7._id)],
        grossEligibleSales: 500,
        platformCommission: 50,
        netSettlementAmount: 450,
        status: 'completed',
        initiatedBy: String(saUser._id),
        createdAt: nowDate,
      },
    ]);

    // AuditLog entries
    await AuditLog.create([
      {
        actor: String(saUser._id),
        actorRole: 'superadmin',
        actorEmail: saUser.email,
        action: 'business.status.active',
        targetType: 'business',
        targetId: String(bizActive1._id),
        createdAt: nowDate,
      },
      {
        actor: String(adminUser._id),
        actorRole: 'admin',
        actorEmail: adminUser.email,
        action: 'platform_setting.update',
        targetType: 'platform_setting',
        targetId: 'global',
        createdAt: midDate12d,
      },
    ]);

    // -------------------------------------------------------------
    // 4. Verify Exact KPIs (All Time)
    // -------------------------------------------------------------
    const ovAll = await requestJson('/admin/superadmin/overview?range=all', saToken);
    assert.equal(ovAll.status, 200);
    const kAll = ovAll.body.data.kpis;

    assert.equal(kAll.totalCustomers, 2);
    assert.equal(kAll.totalMerchants, 2);
    assert.equal(kAll.totalApprovedBusinesses, 2);
    assert.equal(kAll.pendingBusinessApprovals, 2);
    assert.equal(kAll.totalProducts, 3);
    assert.equal(kAll.totalOrders, 7);
    assert.equal(kAll.pendingOrders, 1); // ord5 Accepted
    assert.equal(kAll.completedOrders, 5); // ord1, ord2 (unpaid COD), ord3, ord4, ord7
    assert.equal(kAll.cancelledOrders, 1); // ord6
    // Net Collected Revenue: ord1(1000) + ord3(400-100=300) + ord4(500) + ord7(500) = 2300.
    // Specifically EXCLUDES ord2 (₹600 Completed COD pending), ord5 (₹300 pending), ord6 (₹200 cancelled/refunded)!
    assert.equal(kAll.totalMarketplaceRevenue, 2300);
    assert.equal(kAll.refundedAmount, 300); // ord3 partial ₹100 + ord6 full ₹200
    assert.equal(kAll.unpaidCompletedOrdersCount, 1);
    assert.equal(kAll.unpaidCompletedAmount, 600);
    // Commission Earned: ord1(100) + ord4(50) + (20-20=0) + ord7(50) + ord3 snapshot fallback (30) = 230
    assert.equal(kAll.platformCommissionEarned, 230);
    // Pending Merchant Settlements: pending batch ₹450 (ord4) + unsettled ord1(₹900) + unsettled ord3(₹270) = 1620
    assert.equal(kAll.pendingSettlementBatchesAmount, 450);
    assert.equal(kAll.unsettledPayableAmount, 1170);
    assert.equal(kAll.pendingMerchantSettlements, 1620);
    console.log('PASS [3]: All 12 KPI calculations match DB financial, order, store, product & user records accurately');

    // -------------------------------------------------------------
    // 5. Verify Date Range Filtering & Error Validation
    // -------------------------------------------------------------
    const ov7d = await requestJson('/admin/superadmin/overview?range=7d', saToken);
    assert.equal(ov7d.status, 200);
    // 7d excludes customer2 (-12d), owner2 (-45d), biz2 (-45d), biz4 (-12d), prod3 (-45d), ord3 (-12d), ord4 (-45d)
    assert.equal(ov7d.body.data.kpis.totalCustomers, 1);
    assert.equal(ov7d.body.data.kpis.totalOrders, 5); // ord1, ord2, ord5, ord6, ord7
    assert.equal(ov7d.body.data.kpis.totalMarketplaceRevenue, 1500); // ord1(1000) + ord7(500)
    assert.equal(ov7d.body.data.kpis.platformCommissionEarned, 150); // ord1(100) + ord7(50)

    const ov30d = await requestJson('/admin/superadmin/overview?range=30d', saToken);
    assert.equal(ov30d.status, 200);
    // 30d includes ord3 (-12d) & customer2 (-12d), still excludes ord4 (-45d)
    assert.equal(ov30d.body.data.kpis.totalCustomers, 2);
    assert.equal(ov30d.body.data.kpis.totalOrders, 6);
    assert.equal(ov30d.body.data.kpis.totalMarketplaceRevenue, 1800); // 1000 + 300 + 500
    assert.equal(ov30d.body.data.kpis.platformCommissionEarned, 180); // 100 + 30 + 50

    // Custom date range targeting ONLY around midDate12d (between 14d ago and 10d ago)
    const fmtYmd = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
    const d14 = fmtYmd(new Date(Date.now() - 14 * 86400000));
    const d10 = fmtYmd(new Date(Date.now() - 10 * 86400000));
    const ovCustom = await requestJson(
      `/admin/superadmin/overview?range=custom&startDate=${d14}&endDate=${d10}`,
      saToken
    );
    assert.equal(ovCustom.status, 200);
    assert.equal(ovCustom.body.data.kpis.totalOrders, 1); // ONLY ord3
    assert.equal(ovCustom.body.data.kpis.totalMarketplaceRevenue, 300);

    // Invalid custom & preset parameters must return 400 cleanly
    assert.equal(
      (await requestJson('/admin/superadmin/overview?range=invalid_preset', saToken)).status,
      400
    );
    assert.equal(
      (await requestJson('/admin/superadmin/overview?range=custom&startDate=2026-12-10&endDate=2026-12-01', saToken)).status,
      400
    );

    // Today & This Month / This Year presets succeed
    assert.equal((await requestJson('/admin/superadmin/overview?range=today', saToken)).status, 200);
    assert.equal((await requestJson('/admin/superadmin/overview?range=this_month', saToken)).status, 200);
    assert.equal((await requestJson('/admin/superadmin/overview?range=this_year', saToken)).status, 200);
    console.log('PASS [4]: Date range presets (today, 7d, 30d, this_month, this_year, custom, all) and 400 validation verified');

    // -------------------------------------------------------------
    // 6. Verify Charts, Leaderboards, Trends & Paginated Privacy-Safe Activity
    // -------------------------------------------------------------
    assert.equal(ovAll.body.data.topBusinesses.length, 2);
    assert.equal(ovAll.body.data.topBusinesses[0].businessName, 'Artisan Bakery');
    assert.equal(ovAll.body.data.topBusinesses[0].collectedRevenue, 1300); // ord1 + ord3
    assert.equal(ovAll.body.data.bestSellingProducts[0].productName, 'Butter Croissant');
    assert.equal(ovAll.body.data.bestSellingProducts[0].paidUnitsSold, 4);

    const pmMap = new Map<string, any>(
      ovAll.body.data.charts.paymentMethodBreakdown.map((p: any) => [p.paymentMethod, p])
    );
    assert.equal(pmMap.get('online')?.orderCount, 4);
    assert.equal(pmMap.get('cod')?.collectedRevenue, 0);
    assert.equal(pmMap.get('pay_at_store')?.collectedRevenue, 300);

    for (const gran of ['daily', 'weekly', 'monthly']) {
      const trRes = await requestJson(
        `/admin/superadmin/trends?range=30d&granularity=${gran}`,
        saToken
      );
      assert.equal(trRes.status, 200);
      assert.equal(trRes.body.data.granularity, gran);
      assert.ok(trRes.body.data.ordersAndRevenue.length >= 1);
      assert.ok(trRes.body.data.userGrowth.length >= 1);
    }

    // Recent Activity Pagination & Privacy Check
    const actPage1 = await requestJson(
      '/admin/superadmin/activity?range=all&section=orders&page=1&limit=3',
      saToken
    );
    const actPage2 = await requestJson(
      '/admin/superadmin/activity?range=all&section=orders&page=2&limit=3',
      saToken
    );
    assert.equal(actPage1.status, 200);
    assert.equal(actPage1.body.data.recentOrders.items.length, 3);
    assert.equal(actPage1.body.data.recentOrders.pagination.total, 7);
    assert.equal(actPage1.body.data.recentOrders.pagination.hasNextPage, true);
    assert.equal(actPage2.body.data.recentOrders.items.length, 3);

    const actAll = await requestJson('/admin/superadmin/activity?range=all&limit=10', saToken);
    assert.equal(actAll.status, 200);
    assert.equal(actAll.body.data.pendingApprovals.items.length, 2);
    assert.equal(actAll.body.data.recentPlatformActivity.items.length, 2);

    // Ensure sensitive PII & secret fields are never serialized in activity payloads
    const serialized = JSON.stringify(actAll.body.data);
    assert.equal(serialized.includes('hashed-secret-'), false, 'Passwords must not leak');
    assert.equal(serialized.includes('9888811111'), false, 'Customer phone must not leak');
    assert.equal(serialized.includes('101 Secret Private Street'), false, 'Street address must not leak');
    assert.equal(serialized.includes('alice.johnson@localhub.test'), false, 'Raw customer email must be masked');
    console.log('PASS [5]: Charts, leaderboards, daily/weekly/monthly trends, paginated activity & PII redaction verified');

    // -------------------------------------------------------------
    // 7. React UI Component Render, Empty/Loading States, & Responsive Grid Checks
    // -------------------------------------------------------------
    const kpiHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SuperAdminKpiGrid, {
          kpis: ovAll.body.data.kpis,
          isAllTime: true,
        })
      )
    );
    for (const expectedTitle of [
      'Total Registered Customers',
      'Total Registered Merchants',
      'Total Approved Businesses',
      'Pending Business Approvals',
      'Total Products Listed',
      'Total Orders',
      'Pending Orders',
      'Completed Orders',
      'Cancelled Orders',
      'Total Marketplace Revenue',
      'Platform Commission Earned',
      'Pending Merchant Settlements',
    ]) {
      assert.ok(kpiHtml.includes(expectedTitle), `KPI grid must render "${expectedTitle}"`);
    }
    assert.ok(
      kpiHtml.includes('grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'),
      'KPI grid must include mobile/tablet/desktop responsive grid classes'
    );
    assert.ok(kpiHtml.includes('/admin/commissions'));
    assert.ok(kpiHtml.includes('/admin/settlements'));
    assert.ok(kpiHtml.includes('/admin/businesses?status=pending'));

    // Empty database UI charts & leaderboards empty states render cleanly
    const emptyChartsHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SuperAdminChartsSection, {
          overview: emptyOverview,
          trends: emptyTrends,
          granularity: 'daily',
          onChangeGranularity: () => {},
          trendsLoading: false,
        })
      )
    );
    assert.ok(emptyChartsHtml.includes('No order volume in this window'));
    assert.ok(emptyChartsHtml.includes('No verified revenue trend data yet'));
    assert.ok(emptyChartsHtml.includes('No payment method records in this window'));
    assert.ok(emptyChartsHtml.includes('No business order performance in this period'));
    assert.ok(emptyChartsHtml.includes('No product sales recorded in this period'));

    // Loading state for charts renders cleanly
    const loadingChartsHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SuperAdminChartsSection, {
          overview: ovAll.body.data,
          trends: null,
          granularity: 'weekly',
          onChangeGranularity: () => {},
          trendsLoading: true,
        })
      )
    );
    assert.ok(loadingChartsHtml.includes('Loading orders time-series...'));
    assert.ok(loadingChartsHtml.includes('Loading financial trends...'));
    assert.ok(loadingChartsHtml.includes('Artisan Bakery'));
    assert.ok(loadingChartsHtml.includes('Butter Croissant'));

    // Activity feeds + loading + pagination controls
    const actLoadingHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SuperAdminRecentActivitySection, {
          activity: null,
          loading: true,
          activeSection: 'all',
          page: 1,
          onChangeSection: () => {},
          onChangePage: () => {},
        })
      )
    );
    assert.ok(actLoadingHtml.includes('Loading platform activity feeds...'));

    const actPopulatedHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(SuperAdminRecentActivitySection, {
          activity: actPage1.body.data,
          loading: false,
          activeSection: 'orders',
          page: 1,
          onChangeSection: () => {},
          onChangePage: () => {},
        })
      )
    );
    assert.ok(actPopulatedHtml.includes('Page 1 of 3 (7)'));
    assert.ok(actPopulatedHtml.includes('Next'));
    assert.ok(actPopulatedHtml.includes('/admin/orders'));
    console.log('PASS [6]: UI components render all 12 KPIs, loading/empty states, pagination & responsive grid classes cleanly');

    console.log('\nALL PHASE 8 TASK 1 SUPERADMIN DASHBOARD TESTS PASSED CLEANLY.');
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

function prodColdBrewName(p: any) {
  return p._id ? String(p._id) : 'prod';
}

runSuperAdminDashboardTests().catch((err) => {
  console.error('SUPERADMIN DASHBOARD TESTS FAILED:', err);
  process.exitCode = 1;
});
