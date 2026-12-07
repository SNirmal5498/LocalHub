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
  CommissionRecord,
  Order,
  PlatformSetting,
  Product,
  Settlement,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import { createSafeAuditLog } from '../services/auditLog.service.js';
import {
  auditRequestContextStorage,
  generateCorrelationId,
} from '../utils/auditContext.js';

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

async function runSuperAdminReportsAndAuditTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_rep_aud_test_${runId}`);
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
      CommissionRecord.init(),
      Settlement.init(),
      PlatformSetting.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((req: any, res, next) => {
      const incoming =
        (typeof req.headers['x-correlation-id'] === 'string' &&
          req.headers['x-correlation-id'].trim()) ||
        '';
      const correlationId = incoming || generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/admin', adminRoutes);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server!.address() as any;
    const baseUrl = `http://127.0.0.1:${address.port}/api`;

    const hash = await bcrypt.hash('TestPass123!', 10);
    const [superAdmin, stdAdmin, merch1, merch2, cust1, cust2] = await User.insertMany([
      {
        _id: `u_sa_${runId}`,
        name: 'Chief SuperAdmin',
        email: `sa_rep_${runId}@localhub.test`,
        password: hash,
        role: 'superadmin',
        status: 'active',
      },
      {
        _id: `u_adm_${runId}`,
        name: 'Standard Admin',
        email: `adm_rep_${runId}@localhub.test`,
        password: hash,
        role: 'admin',
        status: 'active',
      },
      {
        _id: `u_m1_${runId}`,
        name: 'Meera Owner',
        email: `m1_rep_${runId}@localhub.test`,
        password: hash,
        role: 'owner',
        status: 'active',
      },
      {
        _id: `u_m2_${runId}`,
        name: 'Rohan Owner',
        email: `m2_rep_${runId}@localhub.test`,
        password: hash,
        role: 'owner',
        status: 'active',
      },
      {
        _id: `u_c1_${runId}`,
        name: 'Ananya Kapoor',
        email: `c1_secret_email_${runId}@private.test`,
        phone: '+919999888877',
        password: hash,
        role: 'customer',
        status: 'active',
      },
      {
        _id: `u_c2_${runId}`,
        name: 'Dev Patel',
        email: `c2_rep_${runId}@localhub.test`,
        password: hash,
        role: 'customer',
        status: 'active',
      },
    ]);

    const sign = (u: any) =>
      jwt.sign(
        { id: String(u._id), role: u.role, email: u.email, tokenVersion: u.tokenVersion ?? 0 },
        getJwtSecret(),
        { expiresIn: '2h' }
      );

    const saToken = sign(superAdmin);
    const admToken = sign(stdAdmin);
    const merchToken = sign(merch1);
    const custToken = sign(cust1);

    const request = async (
      method: string,
      path: string,
      token: string | null,
      body?: any,
      extraHeaders?: Record<string, string>
    ) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(extraHeaders || {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        return { status: res.status, json: await res.json(), text: '' };
      }
      return { status: res.status, json: null, text: await res.text() };
    };

    await Category.insertMany([
      { _id: `cat_groc_${runId}`, name: 'Groceries', slug: `groc-${runId}`, isActive: true },
      { _id: `cat_elec_${runId}`, name: 'Electronics', slug: `elec-${runId}`, isActive: true },
    ]);

    const [biz1, biz2] = await Business.insertMany([
      {
        _id: `biz1_${runId}`,
        owner: String(merch1._id),
        name: 'Green Basket Organics',
        slug: `green-basket-${runId}`,
        category: 'Groceries',
        address: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        phone: '+919800011111',
        email: `gb.${runId}@localhub.test`,
        status: 'active',
        isVerified: true,
        rating: 4.8,
        reviewCount: 12,
      },
      {
        _id: `biz2_${runId}`,
        owner: String(merch2._id),
        name: 'Tech Spark Gear',
        slug: `tech-spark-${runId}`,
        category: 'Electronics',
        address: '55 Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
        country: 'India',
        phone: '+919800022222',
        email: `ts.${runId}@localhub.test`,
        status: 'active',
        isVerified: true,
        rating: 4.2,
        reviewCount: 5,
      },
    ]);

    const [p1, p2, p3] = await Product.insertMany([
      {
        _id: `prod1_${runId}`,
        business: String(biz1._id),
        name: 'Organic Almonds 1kg',
        sku: `ALM-${runId}`,
        category: 'Groceries',
        price: 500,
        stock: 25,
        isAvailable: true,
      },
      {
        _id: `prod2_${runId}`,
        business: String(biz2._id),
        name: 'USB-C Fast Hub',
        sku: `USB-${runId}`,
        category: 'Electronics',
        price: 500,
        stock: 3, // Low stock (1..5)
        isAvailable: true,
      },
      {
        _id: `prod3_${runId}`,
        business: String(biz2._id),
        name: 'Mechanical Keycap Set',
        sku: `KEY-${runId}`,
        category: 'Electronics',
        price: 300,
        stock: 0, // Out of stock
        isAvailable: false,
      },
    ]);

    const now = new Date();
    const prevMonthDate = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 10, 0, 0)
    );

    // Seed verified orders across statuses and payment methods:
    // Order 1 (today, biz1, online, paid, Completed): ₹1000, comm ₹100, net ₹900
    // Order 2 (today, biz2, online, paid w/ partial refund ₹200, Completed): ₹500 -> net collected ₹300, refunded ₹200
    // Order 3 (today, biz1, cod, pending collection, Accepted): ₹400 -> NEVER counts as collected revenue!
    // Order 4 (today, biz2, online, failed, Pending): ₹300 -> failed payment
    // Order 5 (today, biz1, cod, pending, Cancelled): ₹250 -> cancelled, excluded from gross non-cancelled & revenue
    // Order 6 (previous month, biz1, online, paid, Completed): ₹800, comm ₹80, net ₹720
    const [ord1, ord2, , , , ord6] = await Order.insertMany([
      {
        _id: `ord1_${runId}`,
        orderNumber: `ORD-R1-${runId}`,
        customer: String(cust1._id),
        customerName: cust1.name,
        phone: '+919999888877',
        business: String(biz1._id),
        businessName: biz1.name,
        deliveryType: 'delivery',
        deliveryAddress: 'Secret Flat 4B Indiranagar',
        items: [{ product: String(p1._id), name: p1.name, price: 500, lineSubtotal: 1000, quantity: 2 }],
        subtotal: 1000,
        totalAmount: 1000,
        capturedAmount: 1000,
        refundedAmount: 0,
        orderStatus: 'Completed',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        paymentGateway: { secretSignatureSample: 'gw_secret_never_leak', status: 'successful' },
        financialSnapshot: {
          commissionConfigured: true,
          commissionEnabled: true,
          platformCommissionAmount: 100,
          merchantNetEarningsAmount: 900,
        },
        settlementStatus: 'completed',
        createdAt: now,
      },
      {
        _id: `ord2_${runId}`,
        orderNumber: `ORD-R2-${runId}`,
        customer: String(cust2._id),
        customerName: cust2.name,
        phone: '+919000011122',
        business: String(biz2._id),
        businessName: biz2.name,
        deliveryType: 'pickup',
        items: [{ product: String(p2._id), name: p2.name, price: 500, lineSubtotal: 500, quantity: 1 }],
        subtotal: 500,
        totalAmount: 500,
        capturedAmount: 500,
        refundedAmount: 200,
        orderStatus: 'Completed',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        financialSnapshot: {
          commissionConfigured: true,
          commissionEnabled: true,
          platformCommissionAmount: 30,
          merchantNetEarningsAmount: 270,
        },
        settlementStatus: 'unsettled',
        createdAt: now,
      },
      {
        _id: `ord3_${runId}`,
        orderNumber: `ORD-R3-${runId}`,
        customer: String(cust1._id),
        customerName: cust1.name,
        phone: '+919999888877',
        business: String(biz1._id),
        businessName: biz1.name,
        deliveryType: 'delivery',
        deliveryAddress: '10 Koramangala',
        items: [{ product: String(p1._id), name: p1.name, price: 400, lineSubtotal: 400, quantity: 1 }],
        subtotal: 400,
        totalAmount: 400,
        orderStatus: 'Accepted',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        createdAt: now,
      },
      {
        _id: `ord4_${runId}`,
        orderNumber: `ORD-R4-${runId}`,
        customer: String(cust2._id),
        customerName: cust2.name,
        phone: '+919000011122',
        business: String(biz2._id),
        businessName: biz2.name,
        deliveryType: 'delivery',
        items: [{ product: String(p2._id), name: p2.name, price: 300, lineSubtotal: 300, quantity: 1 }],
        subtotal: 300,
        totalAmount: 300,
        orderStatus: 'Pending',
        paymentMethod: 'online',
        paymentStatus: 'failed',
        createdAt: now,
      },
      {
        _id: `ord5_${runId}`,
        orderNumber: `ORD-R5-${runId}`,
        customer: String(cust1._id),
        customerName: cust1.name,
        phone: '+919999888877',
        business: String(biz1._id),
        businessName: biz1.name,
        deliveryType: 'delivery',
        items: [{ product: String(p1._id), name: p1.name, price: 250, lineSubtotal: 250, quantity: 1 }],
        subtotal: 250,
        totalAmount: 250,
        orderStatus: 'Cancelled',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        createdAt: now,
      },
      {
        _id: `ord6_${runId}`,
        orderNumber: `ORD-R6-${runId}`,
        customer: String(cust1._id),
        customerName: cust1.name,
        phone: '+919999888877',
        business: String(biz1._id),
        businessName: biz1.name,
        deliveryType: 'pickup',
        items: [{ product: String(p1._id), name: p1.name, price: 800, lineSubtotal: 800, quantity: 1 }],
        subtotal: 800,
        totalAmount: 800,
        capturedAmount: 800,
        refundedAmount: 0,
        orderStatus: 'Completed',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        financialSnapshot: {
          commissionConfigured: true,
          commissionEnabled: true,
          platformCommissionAmount: 80,
          merchantNetEarningsAmount: 720,
        },
        settlementStatus: 'completed',
        createdAt: prevMonthDate,
      },
    ]);

    await CommissionRecord.insertMany([
      {
        _id: `cr1_${runId}`,
        ledgerNumber: `LED-1-${runId}`,
        idempotencyKey: `idem_cr1_${runId}`,
        orderId: String(ord1._id),
        orderNumber: ord1.orderNumber,
        businessId: String(biz1._id),
        businessName: biz1.name,
        entryType: 'commission',
        status: 'recorded',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 1000,
        grossOrderAmount: 1000,
        eligibleCommissionBaseAmount: 1000,
        platformCommissionAmount: 100,
        merchantGrossAmount: 1000,
        merchantNetAmount: 900,
        calculatedAt: now,
      },
      {
        _id: `cr2_${runId}`,
        ledgerNumber: `LED-2-${runId}`,
        idempotencyKey: `idem_cr2_${runId}`,
        orderId: String(ord2._id),
        orderNumber: ord2.orderNumber,
        businessId: String(biz2._id),
        businessName: biz2.name,
        entryType: 'commission',
        status: 'recorded',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 500,
        grossOrderAmount: 500,
        eligibleCommissionBaseAmount: 500,
        platformCommissionAmount: 50,
        merchantGrossAmount: 500,
        merchantNetAmount: 450,
        calculatedAt: now,
      },
      {
        _id: `cr2rev_${runId}`,
        ledgerNumber: `LED-2R-${runId}`,
        idempotencyKey: `idem_cr2rev_${runId}`,
        orderId: String(ord2._id),
        orderNumber: ord2.orderNumber,
        businessId: String(biz2._id),
        businessName: biz2.name,
        entryType: 'refund_adjustment',
        status: 'reversed',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 200,
        grossOrderAmount: 200,
        eligibleCommissionBaseAmount: 200,
        platformCommissionAmount: -20,
        merchantGrossAmount: -200,
        merchantNetAmount: -180,
        calculatedAt: now,
      },
      {
        _id: `cr6_${runId}`,
        ledgerNumber: `LED-6-${runId}`,
        idempotencyKey: `idem_cr6_${runId}`,
        orderId: String(ord6._id),
        orderNumber: ord6.orderNumber,
        businessId: String(biz1._id),
        businessName: biz1.name,
        entryType: 'commission',
        status: 'recorded',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        commissionConfigured: true,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionRatePercent: 10,
        itemSubtotal: 800,
        grossOrderAmount: 800,
        eligibleCommissionBaseAmount: 800,
        platformCommissionAmount: 80,
        merchantGrossAmount: 800,
        merchantNetAmount: 720,
        calculatedAt: prevMonthDate,
      },
    ]);

    await Settlement.create({
      _id: `stl1_${runId}`,
      settlementNumber: `STL-${runId}`,
      business: String(biz1._id),
      businessName: biz1.name,
      orders: [
        {
          orderId: String(ord1._id),
          orderNumber: ord1.orderNumber,
          orderDate: now,
          grossEligibleAmount: 1000,
          platformCommission: 100,
          netMerchantEarnings: 900,
        },
      ],
      orderIds: [String(ord1._id)],
      orderCount: 1,
      grossEligibleSales: 1000,
      platformCommission: 100,
      netSettlementAmount: 900,
      status: 'completed',
      payoutMode: 'manual',
      initiatedBy: String(superAdmin._id),
      completedAt: now,
      createdAt: now,
    });

    // -------------------------------------------------------------
    // 1. SuperAdmin RBAC Checks
    // -------------------------------------------------------------
    assert.equal((await request('GET', '/admin/superadmin/reports/overview', admToken)).status, 403);
    assert.equal((await request('GET', '/admin/superadmin/reports/overview', merchToken)).status, 403);
    assert.equal((await request('GET', '/admin/superadmin/reports/overview', custToken)).status, 403);
    assert.equal((await request('GET', '/admin/superadmin/audit-logs', admToken)).status, 403);
    assert.equal((await request('GET', '/admin/audit-logs', admToken)).status, 403);

    // -------------------------------------------------------------
    // 2. Date Filtering, Consistency & Accurate Math Verification
    // -------------------------------------------------------------
    // Invalid custom dates rejected
    assert.equal(
      (
        await request(
          'GET',
          '/admin/superadmin/reports/overview?range=custom&startDate=2026-12-10&endDate=2026-12-01',
          saToken
        )
      ).status,
      400
    );

    // Today report: excludes ord6 (prevMonthDate)
    const todayRep = await request(
      'GET',
      '/admin/superadmin/reports/overview?range=today&timezone=UTC',
      saToken
    );
    assert.equal(todayRep.status, 200);
    const td = todayRep.json.data;
    assert.equal(td.sales.totalOrders, 5, '5 orders created today (excludes prev month ord6)');
    assert.equal(td.sales.completedOrders, 2);
    assert.equal(td.sales.cancelledOrders, 1);
    // Gross non-cancelled: ord1(1000)+ord2(500)+ord3(400)+ord4(300) = 2200
    assert.equal(td.sales.grossPlacedOrderValue, 2200);
    // Collected gross: ord1(1000)+ord2(500) = 1500 (unpaid cod ord3=400 NOT included!)
    assert.equal(td.financial.collectedRevenueGross, 1500);
    // Refunded: ord2(200)
    assert.equal(td.financial.refundedAmount, 200);
    // Collected net: 1500 - 200 = 1300
    assert.equal(td.financial.collectedRevenueNet, 1300);
    // Pending COD: ord3(400), Failed online: ord4(300)
    assert.equal(td.financial.pendingPaymentsAmount, 400);
    assert.equal(td.financial.failedPaymentsAmount, 300);
    // Commission: 100 + 50 - 20 = 130
    assert.equal(td.financial.platformCommissionNet, 130);
    assert.equal(td.financial.platformCommissionReversals, 20);
    assert.equal(td.financial.completedSettlementsAmount, 900);
    // Payable unsettled: ord2 had net 270 - 200 refunded? Look: merchantNetEarningsAmount(270) - min(refundedAmount(200), totalAmount(500)) = 70
    assert.equal(td.financial.merchantPayableBalance, 70);

    // Dashboard consistency check for range=today
    const dashOverview = await request(
      'GET',
      '/admin/superadmin/overview?range=today&timezone=UTC',
      saToken
    );
    assert.equal(dashOverview.status, 200);
    assert.equal(
      dashOverview.json.data.kpis.totalMarketplaceRevenue,
      td.financial.collectedRevenueNet,
      'Reports collectedRevenueNet must match SuperAdmin Dashboard Overview exactly'
    );
    assert.equal(
      dashOverview.json.data.kpis.platformCommissionEarned,
      td.financial.platformCommissionNet,
      'Reports platformCommissionNet must match SuperAdmin Dashboard Overview exactly'
    );

    // Previous month report: ONLY ord6 (₹800, comm ₹80)
    const prevMonthRep = await request(
      'GET',
      '/admin/superadmin/reports/overview?range=previous_month&timezone=UTC',
      saToken
    );
    assert.equal(prevMonthRep.status, 200);
    assert.equal(prevMonthRep.json.data.sales.totalOrders, 1);
    assert.equal(prevMonthRep.json.data.financial.collectedRevenueNet, 800);
    assert.equal(prevMonthRep.json.data.financial.platformCommissionNet, 80);

    // Merchant & Category filters
    const elecRep = await request(
      'GET',
      '/admin/superadmin/reports/overview?range=today&timezone=UTC&category=Electronics',
      saToken
    );
    assert.equal(elecRep.status, 200);
    assert.equal(elecRep.json.data.sales.totalOrders, 2, 'Only Electronics orders (ord2, ord4)');

    const biz1Sales = await request(
      'GET',
      `/admin/superadmin/reports/sales?range=all&businessId=${biz1._id}`,
      saToken
    );
    assert.equal(biz1Sales.status, 200);
    assert.equal(biz1Sales.json.data.items.length, 4);
    assert.ok(
      !JSON.stringify(biz1Sales.json.data).includes('gw_secret_never_leak'),
      'Payment gateway secret must never appear in report output'
    );
    assert.ok(
      !JSON.stringify(biz1Sales.json.data).includes('9999888877'),
      'Customer private phone must never appear in report output'
    );

    // Financial reconciliation, Products inventory & Merchant Performance endpoints
    const finRep = await request(
      'GET',
      '/admin/superadmin/reports/financial?range=today&timezone=UTC',
      saToken
    );
    assert.equal(finRep.status, 200);
    const codRecon = finRep.json.data.paymentReconciliation.find(
      (r: any) => r.paymentMethod === 'cod'
    );
    assert.equal(codRecon.pendingCollectionAmount, 400);
    assert.equal(codRecon.collectedAmount, 0);

    const prodRep = await request('GET', '/admin/superadmin/reports/products?range=all', saToken);
    assert.equal(prodRep.status, 200);
    assert.equal(prodRep.json.data.lowStockProducts.length, 1);
    assert.equal(prodRep.json.data.outOfStockProducts.length, 1);

    const merchPerf = await request('GET', '/admin/superadmin/reports/merchants?range=all', saToken);
    assert.equal(merchPerf.status, 200);
    assert.equal(merchPerf.json.data.items.length, 2);

    // -------------------------------------------------------------
    // 3. Backend CSV Export Accuracy & Sensitive Data Exclusion
    // -------------------------------------------------------------
    const csvRes = await request(
      'GET',
      `/admin/superadmin/reports/export?section=sales&range=today&timezone=UTC&businessId=${biz1._id}`,
      saToken
    );
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.text.includes('LocalHub SuperAdmin SALES Report'));
    assert.ok(csvRes.text.includes('ORD-R1-'));
    assert.ok(!csvRes.text.includes('ORD-R2-'), 'Filtered export must exclude other merchant');
    assert.ok(csvRes.text.includes('Ananya K.'), 'Customer display should be masked in export');
    assert.ok(!csvRes.text.includes('c1_secret_email'), 'Customer email must never export');
    assert.ok(!csvRes.text.includes('gw_secret_never_leak'), 'Gateway secrets must never export');
    assert.ok(csvRes.text.includes('₹1000.00'));

    // -------------------------------------------------------------
    // 4. Audit Logs Security, Redaction, Correlation, Deduplication & Immutability
    // -------------------------------------------------------------
    const testCorrId = `corr-test-${runId}`;
    // Update settings passing forged actor fields + sensitive fields inside body
    const setRes = await request(
      'PUT',
      '/admin/settings',
      saToken,
      {
        supportEmail: 'audit-verify@localhub.platform',
        forgedActor: 'hacker_user',
      },
      { 'X-Correlation-Id': testCorrId }
    );
    assert.equal(setRes.status, 200);

    // Create explicit audit event containing sensitive keys + before/after + idempotencyKey
    await createSafeAuditLog({
      actor: String(superAdmin._id),
      actorRole: 'superadmin',
      actorEmail: superAdmin.email,
      action: 'user.status_updated',
      targetType: 'user',
      targetId: String(cust2._id),
      reason: 'Audited suspension reversal',
      previousValue: { status: 'suspended', secret: 'SHOULD_BE_REDACTED', passwordHash: 'HASH' },
      newValue: { status: 'active', token: 'JWT_SECRET_TOKEN', bearerNote: 'Bearer abc.def.ghi' },
      details: { apiKey: 'sk_live_12345', linkedAccountId: 'acct_secret_99' },
      correlationId: testCorrId,
      idempotencyKey: `idem_aud_${runId}`,
    });

    // Retry same idempotencyKey -> MUST NOT create duplicate audit event
    await createSafeAuditLog({
      actor: String(superAdmin._id),
      actorRole: 'superadmin',
      action: 'user.status_updated',
      targetType: 'user',
      targetId: String(cust2._id),
      correlationId: testCorrId,
      idempotencyKey: `idem_aud_${runId}`,
    });

    const dupAuditCount = await AuditLog.countDocuments({ idempotencyKey: `idem_aud_${runId}` });
    assert.equal(dupAuditCount, 1, 'Retried operation with same idempotencyKey must not duplicate audit log');

    const auditListRes = await request(
      'GET',
      `/admin/superadmin/audit-logs?correlationId=${testCorrId}&page=1&limit=10`,
      saToken
    );
    assert.equal(auditListRes.status, 200);
    assert.ok(auditListRes.json.data.items.length >= 2);

    const statusEvent = auditListRes.json.data.items.find(
      (l: any) => l.action === 'user.status_updated'
    );
    assert.ok(statusEvent);
    assert.equal(statusEvent.actor, String(superAdmin._id));
    assert.equal(statusEvent.actorRole, 'superadmin');
    assert.equal(statusEvent.correlationId, testCorrId);
    assert.equal(statusEvent.previousValue.secret, '[REDACTED]');
    assert.equal(statusEvent.previousValue.passwordHash, '[REDACTED]');
    assert.equal(statusEvent.newValue.token, '[REDACTED]');
    assert.ok(!JSON.stringify(statusEvent).includes('sk_live_12345'));
    assert.ok(!JSON.stringify(statusEvent).includes('acct_secret_99'));
    assert.ok(!JSON.stringify(statusEvent).includes('abc.def.ghi'));

    const detailRes = await request(
      'GET',
      `/admin/superadmin/audit-logs/${statusEvent._id}`,
      saToken
    );
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.json.data.event.reason, 'Audited suspension reversal');

    const auditCsvRes = await request(
      'GET',
      `/admin/superadmin/audit-logs/export?correlationId=${testCorrId}`,
      saToken
    );
    assert.equal(auditCsvRes.status, 200);
    assert.ok(auditCsvRes.text.includes('LocalHub SuperAdmin Audit Logs Export'));
    assert.ok(auditCsvRes.text.includes(testCorrId));

    // Read-only / Immutability enforcement (HTTP + Mongoose)
    assert.equal(
      (await request('PATCH', `/admin/superadmin/audit-logs/${statusEvent._id}`, saToken, { reason: 'tamper' })).status,
      403
    );
    assert.equal(
      (await request('PUT', `/admin/superadmin/audit-logs/${statusEvent._id}`, saToken, { reason: 'tamper' })).status,
      403
    );
    assert.equal(
      (await request('DELETE', `/admin/superadmin/audit-logs/${statusEvent._id}`, saToken)).status,
      403
    );
    assert.equal(
      (await request('DELETE', `/admin/audit-logs/${statusEvent._id}`, saToken)).status,
      403
    );

    await assert.rejects(
      async () => AuditLog.updateOne({ _id: statusEvent._id }, { $set: { action: 'tampered' } }),
      /append-only/i
    );
    await assert.rejects(
      async () => AuditLog.deleteOne({ _id: statusEvent._id }),
      /append-only/i
    );

    console.log('ALL_SUPERADMIN_REPORTS_AND_AUDIT_LOGS_TESTS_PASSED');
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

runSuperAdminReportsAndAuditTests().catch((err) => {
  console.error('SUPERADMIN_REPORTS_AUDIT_TEST_FAILED:', err);
  process.exit(1);
});
