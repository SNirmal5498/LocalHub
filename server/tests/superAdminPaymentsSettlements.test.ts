import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  Notification,
  Order,
  PaymentWebhookEvent,
  PlatformSetting,
  Product,
  Settlement,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import earningsRoutes from '../routes/earnings.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';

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

async function runSuperAdminPaymentsSettlementsTests() {
  const runId = Date.now();
  const prevGwMode = process.env.PAYMENT_GATEWAY_MODE;
  const prevWhSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  const testWebhookSecret = `sa_wh_secret_${runId}`;
  process.env.PAYMENT_GATEWAY_MODE = 'mock';
  process.env.PAYMENT_WEBHOOK_SECRET = testWebhookSecret;
  clearPaymentProviderCacheForTesting();

  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_pay_stl_test_${runId}`);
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
      Settlement.init(),
      CommissionRecord.init(),
      PaymentWebhookEvent.init(),
      PlatformSetting.init(),
      Notification.init(),
      AuditLog.init(),
    ]);

    const app = express();
    // Preserve rawBody for webhook signature verification exactly like server.ts
    app.use('/api/payments/webhook', express.raw({ type: '*/*' }), (req: any, _res, next) => {
      if (Buffer.isBuffer(req.body)) {
        req.rawBody = req.body.toString('utf8');
        try {
          req.body = JSON.parse(req.rawBody);
        } catch {
          // Leave rawBody for invalid payload verification
        }
      }
      next();
    });
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/earnings', earningsRoutes);

    server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
      token?: string,
      payload?: any,
      extraHeaders?: Record<string, string>
    ) => {
      const headers: Record<string, string> = { ...(extraHeaders || {}) };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body:
          payload === undefined
            ? undefined
            : typeof payload === 'string'
              ? payload
              : JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as any;
      return { status: res.status, json };
    };

    const passwordHash = await bcrypt.hash('TestPass#2026!', 10);
    const secret = getJwtSecret();

    const [superAdmin, stdAdmin, ownerA, ownerB, cust1, cust2, driver] = await Promise.all([
      User.create({
        name: 'Finance SuperAdmin',
        email: `superadmin.fin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
        phone: '+919900110001',
      }),
      User.create({
        name: 'Standard Admin',
        email: `admin.fin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'admin',
        status: 'active',
        phone: '+919900110002',
      }),
      User.create({
        name: 'Meera Bakers Owner',
        email: `ownerA.${runId}@localhub.test`,
        password: passwordHash,
        role: 'owner',
        status: 'active',
        phone: '+919900110003',
      }),
      User.create({
        name: 'Kiran Fresh Owner',
        email: `ownerB.${runId}@localhub.test`,
        password: passwordHash,
        role: 'owner',
        status: 'active',
        phone: '+919900110004',
      }),
      User.create({
        name: 'Neha Rao',
        email: `neha.${runId}@localhub.test`,
        password: passwordHash,
        role: 'customer',
        status: 'active',
        phone: '+919900110005',
      }),
      User.create({
        name: 'Arjun Nair',
        email: `arjun.${runId}@localhub.test`,
        password: passwordHash,
        role: 'customer',
        status: 'active',
        phone: '+919900110006',
      }),
      User.create({
        name: 'Suresh Delivery',
        email: `driver.fin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'delivery_person',
        status: 'active',
        phone: '+919900110007',
      }),
    ]);

    const signToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion ?? 0 },
        secret,
        { expiresIn: '2h' }
      );

    const saToken = signToken(superAdmin);
    const adminToken = signToken(stdAdmin);
    const ownerAToken = signToken(ownerA);
    const custToken = signToken(cust1);
    const driverToken = signToken(driver);

    const cat = await Category.create({
      name: `Specialty Foods ${runId}`,
      slug: `specialty-foods-${runId}`,
      description: 'Specialty marketplace food',
      commissionRate: 8,
      isActive: true,
    });

    const [bizA, bizB] = await Promise.all([
      Business.create({
        name: 'Meera Artisanal Bakery',
        slug: `meera-bakery-${runId}`,
        owner: String(ownerA._id),
        category: cat.name,
        address: '10 Residency Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560025',
        country: 'India',
        phone: '+918041110001',
        email: `meera.biz.${runId}@localhub.test`,
        status: 'active',
        commissionRate: 12,
        deliveryAvailable: true,
        pickupAvailable: true,
        supportsDelivery: true,
        supportsPickup: true,
        codEnabled: true,
        payAtStoreEnabled: true,
        settlementConfig: {
          payoutMethodStatus: 'verified',
          bankName: 'HDFC Bank',
          maskedAccountNumber: 'XXXX4321',
          accountHolderName: 'Meera Bakers Pvt Ltd',
          payoutAccountSummary: 'HDFC Bank (XXXX4321)',
          minimumPayoutAmount: 100,
          settlementFrequency: 'weekly',
          holdPeriodDays: 0,
        },
      }),
      Business.create({
        name: 'Kiran Organic Greens',
        slug: `kiran-greens-${runId}`,
        owner: String(ownerB._id),
        category: cat.name,
        address: '88 Koramangala',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560034',
        country: 'India',
        phone: '+918041110002',
        email: `kiran.biz.${runId}@localhub.test`,
        status: 'active',
        commissionRate: null,
        deliveryAvailable: true,
        pickupAvailable: true,
        supportsDelivery: true,
        supportsPickup: true,
        codEnabled: true,
        payAtStoreEnabled: true,
        settlementConfig: {
          payoutMethodStatus: 'verified',
          bankName: 'ICICI Bank',
          maskedAccountNumber: 'XXXX8765',
          accountHolderName: 'Kiran Greens',
        },
      }),
    ]);

    const prodA = await Product.create({
      name: 'Sourdough Loaf',
      business: String(bizA._id),
      category: cat.name,
      categoryId: String(cat._id),
      price: 333.33,
      stock: 50,
      trackInventory: true,
      isAvailable: true,
      sku: `SL-${runId}`,
    });

    // Configure platform commission & settlement policy via SuperAdmin APIs
    const commCfgRes = await requestJson('/admin/superadmin/commissions/config', 'PUT', saToken, {
      defaultCommissionRate: 10,
      commissionEnabled: true,
      commissionBasis: 'order_total',
      commissionRoundingMode: 'half_up',
      commissionRefundPolicy: 'proportional_reversal',
      reason: 'Initial SuperAdmin Task 6 policy setup',
    });
    assert.equal(commCfgRes.status, 200);

    const stlCfgRes = await requestJson('/admin/superadmin/settlements/config', 'PUT', saToken, {
      configured: true,
      minSettlementAmount: 100,
      settlementFrequency: 'weekly',
      requireOrderCompleted: true,
      refundHoldDays: 0,
      requireMerchantVerified: true,
      requireSettlementAccountVerified: true,
      settlementProviderMode: 'mock',
      razorpayRouteApproved: false,
      reason: 'Enable sandbox mock payout testing',
    });
    assert.equal(stlCfgRes.status, 200);

    // Seed verified realistic orders & settlements in MongoDB
    const now = new Date();
    const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

    // Order 1: Decimal precision test (333.33 * 12% = 40.00 commission, 293.33 net) + Completed Settlement
    const ord1 = await Order.create({
      orderNumber: `LH-FIN-101-${runId}`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(bizA._id),
      businessName: bizA.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 333.33, lineSubtotal: 333.33, quantity: 1 }],
      subtotal: 333.33,
      discount: 0,
      totalAmount: 333.33,
      capturedAmount: 333.33,
      refundedAmount: 0,
      deliveryType: 'pickup',
      phone: cust1.phone,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: `pay_101_${runId}`,
      paymentConfirmedAt: threeDaysAgo,
      paymentGateway: {
        providerKey: 'mock_pay',
        providerLabel: 'LocalHub Test Payment Gateway (Sandbox)',
        isMockAdapter: true,
        status: 'successful',
        providerOrderId: `ord_rp_101_${runId}`,
        providerPaymentId: `pay_101_${runId}`,
        signatureVerified: true,
        amount: 333.33,
        currency: 'INR',
        verifiedAt: threeDaysAgo,
        verifiedSource: 'checkout_verify',
      },
      financialSnapshot: {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: 12,
        commissionSource: 'business_override',
        commissionBasis: 'order_total',
        commissionBaseAmount: 333.33,
        platformCommissionAmount: 40.0,
        grossOrderAmount: 333.33,
        merchantGrossAmount: 333.33,
        merchantNetEarningsAmount: 293.33,
        roundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
        commissionStatus: 'recorded',
        providerSettlementMode: 'internal_ledger',
        capturedAt: threeDaysAgo,
      },
      orderStatus: 'Completed',
      pickedUpAt: threeDaysAgo,
      deliveredAt: threeDaysAgo,
      createdAt: threeDaysAgo,
    });

    // Completed settlement for Ord 1
    const stl1 = await Settlement.create({
      settlementNumber: `STL-INIT-${runId}`,
      business: String(bizA._id),
      businessName: bizA.name,
      periodStart: threeDaysAgo,
      periodEnd: threeDaysAgo,
      currency: 'INR',
      orderIds: [String(ord1._id)],
      orderReferences: [
        {
          orderId: String(ord1._id),
          orderNumber: ord1.orderNumber,
          orderDate: threeDaysAgo,
          grossEligibleAmount: 333.33,
          refundAmount: 0,
          commissionAmount: 40.0,
          deductionAmount: 0,
          netMerchantEarnings: 293.33,
        },
      ],
      grossEligibleSales: 333.33,
      refundsAndReversals: 0,
      platformCommission: 40.0,
      otherDeductions: 0,
      netSettlementAmount: 293.33,
      commissionConfigured: true,
      commissionRatePercent: 12,
      status: 'completed',
      providerMode: 'mock_payout',
      payoutProviderStatus: 'gateway_verified',
      payoutReference: `UTR-DONE-${runId}`,
      providerPayoutId: `trf_done_${runId}`,
      initiatedBy: String(superAdmin._id),
      initiatedAt: twoDaysAgo,
      completedBy: String(superAdmin._id),
      completedAt: twoDaysAgo,
      reconciliation: {
        status: 'matched',
        expectedAmount: 293.33,
        providerReportedAmount: 293.33,
        discrepancyAmount: 0,
        lastCheckedAt: twoDaysAgo,
        history: [],
      },
    });
    await Order.updateOne(
      { _id: ord1._id },
      { $set: { settlementId: String(stl1._id), settlementStatus: 'completed' } }
    );

    // Order 2: Online Paid 500 with Partial Refund 150 (12% => gross comm 60 -> remaining 70% => net comm 42.00, net merchant 308.00) - Unsettled!
    const ord2 = await Order.create({
      orderNumber: `LH-FIN-102-${runId}`,
      customer: String(cust2._id),
      customerName: cust2.name,
      business: String(bizA._id),
      businessName: bizA.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 500, lineSubtotal: 500, quantity: 1 }],
      subtotal: 500,
      totalAmount: 500,
      capturedAmount: 500,
      refundedAmount: 150,
      deliveryType: 'delivery',
      phone: cust2.phone,
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: `pay_102_${runId}`,
      paymentConfirmedAt: twoDaysAgo,
      paymentGateway: {
        providerKey: 'mock_pay',
        providerLabel: 'LocalHub Test Payment Gateway (Sandbox)',
        isMockAdapter: true,
        status: 'successful',
        providerOrderId: `ord_rp_102_${runId}`,
        providerPaymentId: `pay_102_${runId}`,
        signatureVerified: true,
        amount: 500,
        currency: 'INR',
        verifiedAt: twoDaysAgo,
        verifiedSource: 'provider_webhook',
      },
      financialSnapshot: {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: 12,
        commissionSource: 'business_override',
        commissionBasis: 'order_total',
        commissionBaseAmount: 500,
        platformCommissionAmount: 60.0,
        grossOrderAmount: 500,
        merchantGrossAmount: 500,
        merchantNetEarningsAmount: 440.0,
        roundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
        commissionStatus: 'adjusted',
        providerSettlementMode: 'internal_ledger',
        capturedAt: twoDaysAgo,
      },
      refundRequest: {
        refundId: `ref_ord2_${runId}`,
        refundReference: `REF-${runId}-102`,
        status: 'Successful',
        reason: 'Partial item damage refund',
        requestedAmount: 150,
        approvedAmount: 150,
        refundedAmount: 150,
        refundType: 'partial',
        requestedBy: String(cust2._id),
        requestedAt: twoDaysAgo,
        processedAt: now,
      },
      refunds: [
        {
          refundId: `ref_ord2_${runId}`,
          refundReference: `REF-${runId}-102`,
          status: 'Successful',
          reason: 'Partial item damage refund',
          requestedAmount: 150,
          approvedAmount: 150,
          refundedAmount: 150,
          refundType: 'partial',
          requestedBy: String(cust2._id),
          requestedAt: twoDaysAgo,
          processedAt: now,
        },
      ],
      orderStatus: 'Completed',
      deliveredAt: twoDaysAgo,
      createdAt: twoDaysAgo,
    });

    // Order 3: Confirmed COD Collected 250 by Driver (12% comm => 30.00, net merchant 220.00) - Unsettled!
    const ord3 = await Order.create({
      orderNumber: `LH-FIN-103-${runId}`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(bizA._id),
      businessName: bizA.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 250, lineSubtotal: 250, quantity: 1 }],
      subtotal: 250,
      totalAmount: 250,
      capturedAmount: 250,
      deliveryType: 'delivery',
      phone: cust1.phone,
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      paymentReference: `COD-COL-${runId}`,
      paymentConfirmedAt: now,
      offlinePayment: {
        paymentMethod: 'cod',
        collectionStatus: 'collection_confirmed',
        outstandingAmount: 0,
        collectedAmount: 250,
        collectorId: String(driver._id),
        collectorName: driver.name,
        collectorRole: 'delivery_person',
        collectionReference: `COD-COL-${runId}`,
        collectedAt: now,
      },
      financialSnapshot: {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: 12,
        commissionSource: 'business_override',
        commissionBasis: 'order_total',
        commissionBaseAmount: 250,
        platformCommissionAmount: 30.0,
        grossOrderAmount: 250,
        merchantGrossAmount: 250,
        merchantNetEarningsAmount: 220.0,
        roundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
        commissionStatus: 'recorded',
        providerSettlementMode: 'internal_ledger',
        capturedAt: now,
      },
      orderStatus: 'Completed',
      deliveredAt: now,
      createdAt: now,
    });

    // Order 4: Uncollected COD Pending 400 (Must NEVER be counted in collected payments or payables!)
    const ord4 = await Order.create({
      orderNumber: `LH-FIN-104-${runId}`,
      customer: String(cust2._id),
      customerName: cust2.name,
      business: String(bizA._id),
      businessName: bizA.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 400, lineSubtotal: 400, quantity: 1 }],
      subtotal: 400,
      totalAmount: 400,
      deliveryType: 'delivery',
      phone: cust2.phone,
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      offlinePayment: {
        paymentMethod: 'cod',
        collectionStatus: 'pending_collection',
        outstandingAmount: 400,
        collectedAmount: 0,
      },
      orderStatus: 'Out for Delivery',
      createdAt: now,
    });

    // Order 5: Pending Pay-at-Store 150 + Online Webhook Target Order
    const ord5 = await Order.create({
      orderNumber: `LH-FIN-105-${runId}`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(bizB._id),
      businessName: bizB.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 150, lineSubtotal: 150, quantity: 1 }],
      subtotal: 150,
      totalAmount: 150,
      deliveryType: 'pickup',
      phone: cust1.phone,
      paymentMethod: 'pay_at_store',
      paymentStatus: 'pending',
      offlinePayment: {
        paymentMethod: 'pay_at_store',
        collectionStatus: 'pending_collection',
        outstandingAmount: 150,
        collectedAmount: 0,
      },
      orderStatus: 'Preparing',
      createdAt: now,
    });

    // Order 6: Failed Online Payment 220
    const ord6 = await Order.create({
      orderNumber: `LH-FIN-106-${runId}`,
      customer: String(cust2._id),
      customerName: cust2.name,
      business: String(bizB._id),
      businessName: bizB.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 220, lineSubtotal: 220, quantity: 1 }],
      subtotal: 220,
      totalAmount: 220,
      deliveryType: 'pickup',
      phone: cust2.phone,
      paymentMethod: 'online',
      paymentStatus: 'failed',
      paymentGateway: {
        providerKey: 'mock_pay',
        providerLabel: 'LocalHub Test Payment Gateway (Sandbox)',
        isMockAdapter: true,
        status: 'failed',
        providerOrderId: `ord_rp_106_${runId}`,
        lastError: 'Bank authentication failed',
        amount: 220,
        currency: 'INR',
      },
      orderStatus: 'Cancelled',
      createdAt: now,
    });

    // Order 7: Fully Refunded Online Order 300
    const ord7 = await Order.create({
      orderNumber: `LH-FIN-107-${runId}`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(bizA._id),
      businessName: bizA.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 300, lineSubtotal: 300, quantity: 1 }],
      subtotal: 300,
      totalAmount: 300,
      capturedAmount: 300,
      refundedAmount: 300,
      deliveryType: 'pickup',
      phone: cust1.phone,
      paymentMethod: 'online',
      paymentStatus: 'refunded',
      paymentReference: `pay_107_${runId}`,
      paymentConfirmedAt: threeDaysAgo,
      financialSnapshot: {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: 12,
        commissionSource: 'business_override',
        commissionBasis: 'order_total',
        commissionBaseAmount: 300,
        platformCommissionAmount: 36.0,
        grossOrderAmount: 300,
        merchantGrossAmount: 300,
        merchantNetEarningsAmount: 264.0,
        roundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
        commissionStatus: 'reversed',
        providerSettlementMode: 'internal_ledger',
        capturedAt: threeDaysAgo,
      },
      orderStatus: 'Cancelled',
      createdAt: threeDaysAgo,
    });

    // Pending online order for signed webhook duplicate test
    const ordWebhook = await Order.create({
      orderNumber: `LH-FIN-WH-${runId}`,
      customer: String(cust1._id),
      customerName: cust1.name,
      business: String(bizB._id),
      businessName: bizB.name,
      items: [{ product: String(prodA._id), name: prodA.name, price: 100, lineSubtotal: 100, quantity: 1 }],
      subtotal: 100,
      totalAmount: 100,
      deliveryType: 'pickup',
      phone: cust1.phone,
      paymentMethod: 'online',
      paymentStatus: 'pending',
      paymentGateway: {
        providerKey: 'mock_pay',
        providerLabel: 'LocalHub Test Payment Gateway (Sandbox)',
        isMockAdapter: true,
        status: 'pending',
        providerOrderId: `ord_rp_wh_${runId}`,
        activeProviderOrderId: `ord_rp_wh_${runId}`,
        amount: 100,
        amountPaise: 10000,
        currency: 'INR',
      },
      orderStatus: 'Pending',
      createdAt: now,
    });

    // ─── TEST 1: SuperAdmin Authorization (401/403) & Standard Admin Isolation ───
    assert.equal((await requestJson('/admin/superadmin/payments')).status, 401);
    for (const tok of [custToken, ownerAToken, driverToken, adminToken]) {
      assert.equal((await requestJson('/admin/superadmin/payments', 'GET', tok)).status, 403);
      assert.equal((await requestJson('/admin/superadmin/payments/cod-reconciliation', 'GET', tok)).status, 403);
      assert.equal((await requestJson('/admin/superadmin/settlements', 'GET', tok)).status, 403);
      assert.equal((await requestJson('/admin/superadmin/commissions/dashboard', 'GET', tok)).status, 403);
    }
    // Standard admin legacy routes still work cleanly
    assert.equal((await requestJson('/admin/settlements', 'GET', adminToken)).status, 200);
    assert.equal((await requestJson('/admin/commissions/dashboard', 'GET', adminToken)).status, 200);
    console.log('PASS [1]: SuperAdmin financial authorization & legacy admin route compatibility verified');

    // ─── TEST 2: Payments Dashboard 8 KPIs, Filters, Sort & Pagination ───
    const payRes = await requestJson('/admin/superadmin/payments?limit=3&page=1', 'GET', saToken);
    assert.equal(payRes.status, 200);
    const { summary, transactions, pagination } = payRes.json.data;
    assert.equal(summary.totalCollectedPayments, 1383.33); // 333.33 + 500 + 250 + 300 (excludes pending ord4/5/wh & failed ord6!)
    assert.equal(summary.pendingPayments, 650); // 400 + 150 + 100
    assert.equal(summary.failedPayments, 220);
    assert.equal(summary.refundedAmount, 450); // 150 + 300
    assert.equal(summary.totalPlatformCommission, 112); // 40 + 42 + 30
    assert.equal(summary.merchantPayableBalance, 528); // Biz A unsettled: 308 (ord2) + 220 (ord3)
    assert.equal(summary.totalSettlementsCompleted, 293.33);
    assert.equal(summary.settlementsAwaitingProcessing, 0);
    assert.equal(transactions.length, 3);
    assert.equal(pagination.total, 8);

    const partialPayRes = await requestJson(
      '/admin/superadmin/payments?paymentStatus=partially_refunded',
      'GET',
      saToken
    );
    assert.equal(partialPayRes.json.data.transactions.length, 1);
    assert.equal(partialPayRes.json.data.transactions[0]._id, String(ord2._id));
    assert.equal(partialPayRes.json.data.transactions[0].paymentStatus, 'partially_refunded');

    const codSearch = await requestJson(
      `/admin/superadmin/payments?paymentMethod=cod&q=COD-COL-${runId}&sort=amount_desc`,
      'GET',
      saToken
    );
    assert.equal(codSearch.json.data.transactions.length, 1);
    assert.equal(codSearch.json.data.transactions[0]._id, String(ord3._id));

    console.log('PASS [2]: 8 financial KPI cards, decimal precision, filters, search, sorting & pagination verified');

    // ─── TEST 3: Block Manual Payment Fabrication & Verify Transaction Detail ───
    const markPaidBlock = await requestJson(
      `/admin/superadmin/payments/${ord4._id}/mark-paid`,
      'POST',
      saToken,
      { reason: 'Attempt to force unpaid COD to paid' }
    );
    assert.equal(markPaidBlock.status, 403);
    assert.equal(markPaidBlock.json.code, 'MANUAL_PAYMENT_FABRICATION_FORBIDDEN');

    const patchPayBlock = await requestJson(`/admin/superadmin/payments/${ord5._id}`, 'PATCH', saToken, {
      paymentStatus: 'paid',
    });
    assert.equal(patchPayBlock.status, 403);
    assert.equal((await Order.findById(ord5._id).lean())!.paymentStatus, 'pending');

    const detailOrd2 = await requestJson(`/admin/superadmin/payments/${ord2._id}`, 'GET', saToken);
    assert.equal(detailOrd2.status, 200);
    assert.equal(detailOrd2.json.data.financials.refundedAmount, 150);
    assert.equal(detailOrd2.json.data.financials.remainingRefundableAmount, 350);
    assert.equal(detailOrd2.json.data.commissionBreakdown.platformCommission, 42);
    assert.equal(detailOrd2.json.data.commissionBreakdown.netMerchantEarnings, 308);
    assert.equal(detailOrd2.json.data.refunds.length, 1);

    console.log('PASS [3]: Anti-fabrication guards & detailed payment/commission/refund inspector verified');

    // ─── TEST 4: Webhook Verification, Replay Idempotency & COD/Pay-at-Store Reconciliation ───
    const whPayloadObj = {
      event: 'payment.captured',
      created_at: Math.floor(Date.now() / 1000),
      payload: {
        payment: {
          entity: {
            id: `pay_wh_${runId}`,
            order_id: `ord_rp_wh_${runId}`,
            amount: 10000,
            currency: 'INR',
            status: 'captured',
            method: 'upi',
          },
        },
      },
    };
    const whRaw = JSON.stringify(whPayloadObj);
    const validSig = crypto.createHmac('sha256', testWebhookSecret).update(whRaw).digest('hex');

    // Tampered signature must fail
    const badSigRes = await requestJson(
      '/payments/webhook/razorpay',
      'POST',
      undefined,
      whRaw,
      {
        'Content-Type': 'application/json',
        'x-razorpay-signature': 'invalid_signature_hex',
        'x-razorpay-event-id': `evt_${runId}`,
      }
    );
    assert.ok(badSigRes.status >= 400);

    // Valid webhook succeeds & confirms paid ₹100
    const whOkRes = await requestJson(
      '/payments/webhook/razorpay',
      'POST',
      undefined,
      whRaw,
      {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': `evt_${runId}`,
      }
    );
    assert.equal(whOkRes.status, 200);
    assert.equal(whOkRes.json.paymentStatus, 'paid');

    // Duplicate replay webhook handled idempotently (does NOT double-count payment)
    const whDupRes = await requestJson(
      '/payments/webhook/razorpay',
      'POST',
      undefined,
      whRaw,
      {
        'Content-Type': 'application/json',
        'x-razorpay-signature': validSig,
        'x-razorpay-event-id': `evt_${runId}`,
      }
    );
    assert.equal(whDupRes.status, 200);
    assert.equal(whDupRes.json.duplicate, true);

    const whLogs = await requestJson('/admin/superadmin/payments/webhooks', 'GET', saToken);
    assert.equal(whLogs.status, 200);
    assert.ok(whLogs.json.data.events.some((e: any) => e.eventId === `evt_${runId}` && e.deliveryCount >= 2));

    const codRecon = await requestJson('/admin/superadmin/payments/cod-reconciliation', 'GET', saToken);
    assert.equal(codRecon.status, 200);
    assert.equal(codRecon.json.data.summary.collectedCashTotal, 250);
    assert.equal(codRecon.json.data.summary.pendingCollectionTotal, 550); // 400 COD pending + 150 pay_at_store pending
    console.log('PASS [4]: Signed webhook idempotency & COD/Pay-at-Store honest reconciliation verified');

    // ─── TEST 5: Commission Dashboard, Settled vs Pending Split & Historical Preservation ───
    const commDashBefore = await requestJson('/admin/superadmin/commissions/dashboard', 'GET', saToken);
    assert.equal(commDashBefore.status, 200);
    // ord1=40 (settled), ord2=42 (pending settlement), ord3=30 (pending settlement), ordWebhook=8 (cat 8% on 100 pending)
    assert.equal(commDashBefore.json.data.summary.commissionSettled, 40);
    assert.equal(commDashBefore.json.data.summary.commissionPendingSettlement, 80); // 42 + 30 + 8

    // Updating platform & merchant rates must NOT retroactively mutate historical ord1/ord2 snapshots
    await requestJson('/admin/superadmin/commissions/config', 'PUT', saToken, {
      defaultCommissionRate: 25,
      reason: 'Rate bump should affect only future orders',
    });
    const ord1AfterRateBump = await Order.findById(ord1._id).lean();
    assert.equal(ord1AfterRateBump!.financialSnapshot!.commissionRatePercent, 12);
    assert.equal(ord1AfterRateBump!.financialSnapshot!.platformCommissionAmount, 40);

    console.log('PASS [5]: Commission settled/pending split & historical rate immutability verified');

    // ─── TEST 6: Settlement Lifecycle, Duplicate Block, Failure/Retry & Completed Immutability ───
    // Duplicate settlement attempt on already-settled ord1 must return 409
    const dupSettleOrd1 = await requestJson('/admin/superadmin/settlements', 'POST', saToken, {
      businessId: String(bizA._id),
      orderIds: [String(ord1._id)],
    });
    assert.equal(dupSettleOrd1.status, 409);

    // Create settlement for Biz A unsettled eligible orders (ord2 + ord3 = 308 + 220 = 528.00)
    const createBatchRes = await requestJson('/admin/superadmin/settlements', 'POST', saToken, {
      businessId: String(bizA._id),
      initialStatus: 'approved',
      notes: 'Weekly batch including partial refund + COD collected',
      idempotencyKey: `batch_bizA_${runId}`,
    });
    assert.equal(createBatchRes.status, 201);
    const stlBatch = createBatchRes.json.data;
    assert.equal(stlBatch.netSettlementAmount, 528);

    // Initiate payout in mock mode -> simulate FAILURE -> verify orders released & retry creates new batch
    const initRes = await requestJson(
      `/admin/superadmin/settlements/${stlBatch._id}/initiate-payout`,
      'POST',
      saToken,
      { simulatedOutcome: 'processing' }
    );
    assert.equal(initRes.status, 200);
    assert.equal(initRes.json.data.status, 'processing');

    const failRes = await requestJson(
      `/admin/superadmin/settlements/${stlBatch._id}/mock-settle`,
      'POST',
      saToken,
      { outcome: 'failed', reason: 'Simulated NEFT timeout' }
    );
    assert.equal(failRes.status, 200);
    assert.equal(failRes.json.data.status, 'failed');
    assert.equal((await Order.findById(ord2._id).lean())!.settlementId, null);

    // Safe retry failed settlement & complete payout cleanly
    const retryRes = await requestJson(
      `/admin/superadmin/settlements/${stlBatch._id}/retry`,
      'POST',
      saToken,
      { initialStatus: 'approved' }
    );
    assert.equal(retryRes.status, 201);
    const stlRetry = retryRes.json.data;
    assert.equal(stlRetry.netSettlementAmount, 528);

    const completeRetryRes = await requestJson(
      `/admin/superadmin/settlements/${stlRetry._id}/initiate-payout`,
      'POST',
      saToken,
      { simulatedOutcome: 'processed' }
    );
    assert.equal(completeRetryRes.status, 200);
    assert.equal(completeRetryRes.json.data.status, 'completed');

    // Completed settlement immutability guards
    const patchCompleted = await requestJson(`/admin/superadmin/settlements/${stl1._id}`, 'PATCH', saToken, {
      netSettlementAmount: 99999,
    });
    assert.equal(patchCompleted.status, 403);
    assert.equal(patchCompleted.json.code, 'PROTECTED_SETTLEMENT_IMMUTABILITY');

    const holdCompleted = await requestJson(
      `/admin/superadmin/settlements/${stl1._id}/review`,
      'POST',
      saToken,
      { action: 'on_hold', reason: 'Should fail on completed' }
    );
    assert.equal(holdCompleted.status, 400);

    const reconcileFailCompleted = await requestJson(
      `/admin/superadmin/settlements/${stl1._id}/reconcile`,
      'POST',
      saToken,
      { providerOutcome: 'failed', note: 'Attempted revert on immutable completed batch' }
    );
    assert.equal(reconcileFailCompleted.status, 409);

    const dupInitiateCompleted = await requestJson(
      `/admin/superadmin/settlements/${stlRetry._id}/initiate-payout`,
      'POST',
      saToken,
      {}
    );
    assert.equal(dupInitiateCompleted.status, 409);

    // AuditLog persistence check
    const auditActions = await AuditLog.distinct('action', {});
    for (const expectedAction of [
      'commission.config_updated',
      'settlement.create',
      'settlement.payout_initiated',
      'settlement.failed',
      'settlement.completed',
    ]) {
      assert.ok(auditActions.includes(expectedAction), `Missing AuditLog action ${expectedAction}`);
    }

    console.log('PASS [6]: Settlement eligibility, duplicate blocks, failure/retry, immutability & AuditLogs verified');
    console.log('\nALL PHASE 8 TASK 6 SUPERADMIN PAYMENTS & SETTLEMENTS TESTS PASSED CLEANLY.');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevGwMode;
    process.env.PAYMENT_WEBHOOK_SECRET = prevWhSecret;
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

runSuperAdminPaymentsSettlementsTests().catch((err) => {
  console.error('SUPERADMIN PAYMENTS & SETTLEMENTS TESTS FAILED:', err);
  process.exitCode = 1;
});
