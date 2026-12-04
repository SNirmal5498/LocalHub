import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Category,
  Order,
  PlatformSetting,
  Product,
  Settlement,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import earningsRoutes from '../routes/earnings.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runMerchantEarningsTests() {
  const runId = `EARN-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    settlements: [] as string[],
    auditLogs: [] as string[],
  };

  let originalGlobalSettings: any = null;
  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      Settlement.init(),
      PlatformSetting.init(),
      AuditLog.init(),
    ]);

    originalGlobalSettings = await PlatformSetting.findOne({ key: 'global' }).lean();
    // Ensure a clean unconfigured baseline before testing unconfigured transparency
    await PlatformSetting.findOneAndUpdate(
      { key: 'global' },
      {
        $set: {
          defaultCommissionRate: null,
          commissionBasis: 'order_total',
          payoutProviderConfigured: false,
          payoutProviderName: '',
        },
        $setOnInsert: { key: 'global' },
      },
      { upsert: true }
    );

    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'admin' | 'superadmin'
    ) => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9911223344',
        password: 'hashed-test-password',
        role,
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [merchantA, merchantB, pendingMerchant, customer1, superAdmin] = await Promise.all([
      makeUser('Earnings Merchant A', 'owner'),
      makeUser('Earnings Merchant B', 'owner'),
      makeUser('Pending Merchant', 'owner'),
      makeUser('PII Buyer SecretStreet', 'customer'),
      makeUser('Earnings SuperAdmin', 'superadmin'),
    ]);

    const cat = await Category.create({
      name: `${runId} Groceries`,
      slug: `${runId.toLowerCase()}-groceries`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB, bizPending] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Fresh Mart`,
        slug: `${runId.toLowerCase()}-fresh-mart`,
        category: cat.name,
        phone: '9800221101',
        address: '101 Ledger Road',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        commissionRate: null,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Other Store`,
        slug: `${runId.toLowerCase()}-other-store`,
        category: cat.name,
        phone: '9800221102',
        address: '202 Rival Ave',
        city: 'Coimbatore',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
      Business.create({
        owner: String(pendingMerchant.user._id),
        name: `${runId} Pending Shop`,
        slug: `${runId.toLowerCase()}-pending-shop`,
        category: cat.name,
        phone: '9800221103',
        address: '303 Wait St',
        city: 'Coimbatore',
        status: 'pending',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id), String(bizPending._id));

    const [prod400, prod1000, prodDecimal, prod200] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Coffee Beans`,
        category: cat.name,
        price: 400,
        stock: 100,
        sku: `${runId}-COF`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Artisan Olive Oil`,
        category: cat.name,
        price: 1000,
        stock: 100,
        sku: `${runId}-OIL`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Spice Pack`,
        category: cat.name,
        price: 100.1,
        stock: 100,
        sku: `${runId}-SPC`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Honey Jar`,
        category: cat.name,
        price: 200,
        stock: 100,
        sku: `${runId}-HNY`,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(
      String(prod400._id),
      String(prod1000._id),
      String(prodDecimal._id),
      String(prod200._id)
    );

    const app = express();
    app.use(express.json());
    app.use('/api/earnings', earningsRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/admin', adminRoutes);

    server = app.listen(0);
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const reqJson = async (
      path: string,
      method: string,
      token?: string,
      payload?: Record<string, any>
    ) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      return { status: res.status, body, text };
    };

    // =========================================================================
    // [1] Security & Access Control + Protected Business Commission Fields
    // =========================================================================
    {
      const unauth = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET');
      assert.equal(unauth.status, 401);

      const custDenied = await reqJson(
        `/earnings/merchant/${bizA._id}/summary`,
        'GET',
        customer1.token
      );
      assert.equal(custDenied.status, 403);

      const crossMerchant = await reqJson(
        `/earnings/merchant/${bizA._id}/summary`,
        'GET',
        merchantB.token
      );
      assert.equal(crossMerchant.status, 403);

      const pendingDenied = await reqJson(
        `/earnings/merchant/${bizPending._id}/summary`,
        'GET',
        pendingMerchant.token
      );
      assert.equal(pendingDenied.status, 403);

      // Merchant cannot self-modify commissionRate or settlementConfig via business update
      const selfFeeAttempt = await reqJson(
        `/businesses/${bizA._id}`,
        'PUT',
        merchantA.token,
        { commissionRate: 0, tagline: 'Fresh Daily' }
      );
      assert.equal(selfFeeAttempt.status, 403);
      const selfSettleAttempt = await reqJson(
        `/businesses/${bizA._id}`,
        'PUT',
        merchantA.token,
        { settlementConfig: { scheduleLabel: 'Instant' } }
      );
      assert.equal(selfSettleAttempt.status, 403);
      const reloadBizA = await Business.findById(bizA._id).lean();
      assert.equal(reloadBizA?.commissionRate, null);

      console.log('PASS [1]: Unauthenticated/cross-merchant/pending access blocked & commissionRate protected');
    }

    // =========================================================================
    // [2] Unconfigured Commission & Payout Gateway Transparency
    // =========================================================================
    {
      const sumRes = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(sumRes.status, 200);
      assert.equal(sumRes.body.data.commissionConfig.configured, false);
      assert.equal(sumRes.body.data.commissionConfig.ratePercent, null);
      assert.ok(
        String(sumRes.body.data.commissionConfig.statusMessage).toLowerCase().includes('pending configuration')
      );
      assert.equal(sumRes.body.data.payoutConfig.providerConfigured, false);
      assert.equal(sumRes.body.data.summary.grossEligibleSales, 0);
      assert.equal(sumRes.body.data.summary.totalPlatformCommission, 0);

      console.log('PASS [2]: Unconfigured commission/payout clearly reported without fabricating rates');
    }

    // =========================================================================
    // [3] Platform Default & Business Override Commission + Historical Snapshot Immutability
    // =========================================================================
    // Configure Platform Default = 10%
    const setPlatRes = await reqJson('/admin/settings', 'PUT', superAdmin.token, {
      defaultCommissionRate: 10,
      commissionBasis: 'order_total',
      payoutProviderConfigured: false,
    });
    assert.equal(setPlatRes.status, 200);

    // Helper to place a real order via POST /api/orders
    const createRealOrder = async (product: any, quantity = 1) => {
      const createRes = await reqJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(product._id), quantity }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9911223344',
        notes: 'SensitiveCustomerStreetAddress-Flat99',
      });
      assert.equal(createRes.status, 201, `Order create failed: ${JSON.stringify(createRes.body)}`);
      createdIds.orders.push(String(createRes.body.data._id));
      return createRes.body.data;
    };

    // Order 1: ₹400 under Platform Default 10% -> ₹40 commission, ₹360 net
    const ord1 = await createRealOrder(prod400, 1);
    assert.equal(ord1.financialSnapshot.commissionConfigured, true);
    assert.equal(ord1.financialSnapshot.commissionRatePercent, 10);
    assert.equal(ord1.financialSnapshot.commissionSource, 'platform_default');
    assert.equal(ord1.financialSnapshot.platformCommissionAmount, 40);

    const pay1Res = await reqJson(`/orders/${ord1._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: 'POS-1001',
    });
    assert.equal(pay1Res.status, 200);

    // Apply Business Override = 5% on bizA
    const ovBizRes = await reqJson(
      `/admin/businesses/${bizA._id}/financial-config`,
      'PUT',
      superAdmin.token,
      { commissionRate: 5 }
    );
    assert.equal(ovBizRes.status, 200);

    // Order 2: ₹1000 under Business Override 5% -> ₹50 commission, ₹950 net
    const ord2 = await createRealOrder(prod1000, 1);
    assert.equal(ord2.financialSnapshot.commissionRatePercent, 5);
    assert.equal(ord2.financialSnapshot.commissionSource, 'business_override');
    assert.equal(ord2.financialSnapshot.platformCommissionAmount, 50);

    const pay2Res = await reqJson(`/orders/${ord2._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: 'POS-1002',
    });
    assert.equal(pay2Res.status, 200);

    // Mutate rates LATER to 15% business override and 20% platform default -> past orders must NOT change!
    await reqJson(`/admin/businesses/${bizA._id}/financial-config`, 'PUT', superAdmin.token, {
      commissionRate: 15,
    });
    await reqJson('/admin/settings', 'PUT', superAdmin.token, {
      defaultCommissionRate: 20,
    });

    // Insert duplicate 'paid' history log onto Order 1 to ensure zero double-counting of payments
    await Order.findByIdAndUpdate(ord1._id, {
      $push: {
        paymentHistory: {
          previousStatus: 'pending',
          newStatus: 'paid',
          actor: String(merchantA.user._id),
          actorRole: 'owner',
          method: 'pay_at_store',
          amount: 400,
          currency: 'INR',
          reference: 'DUP-POS-1001',
          reason: 'Duplicate entry test',
          timestamp: new Date(),
        },
      },
    });

    {
      const sumRes = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(sumRes.status, 200);
      assert.equal(sumRes.body.data.summary.grossEligibleSales, 1400); // 400 + 1000 (not 1800)
      assert.equal(sumRes.body.data.summary.totalPlatformCommission, 90); // 40 + 50 (snapshots preserved!)
      assert.equal(sumRes.body.data.summary.netMerchantEarnings, 1310);
      console.log('PASS [3]: Platform default, business override, historical snapshot immutability & no duplicate-payment double-counting verified');
    }

    // =========================================================================
    // [4] Exclusion of Pending (Even Completed!), Failed, Cancelled, Rejected Orders
    // =========================================================================
    const ordUnpaidCompleted = await createRealOrder(prod400, 1);
    const ordFailed = await createRealOrder(prod400, 1);
    const ordCancelled = await createRealOrder(prod400, 1);
    const ordRejected = await createRealOrder(prod400, 1);

    await Order.findByIdAndUpdate(ordUnpaidCompleted._id, { orderStatus: 'Completed', paymentStatus: 'pending' });
    await reqJson(`/orders/${ordFailed._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'failed',
      reason: 'Customer card declined',
    });
    await Order.findByIdAndUpdate(ordCancelled._id, { orderStatus: 'Cancelled', paymentStatus: 'pending' });
    await Order.findByIdAndUpdate(ordRejected._id, { orderStatus: 'Rejected', paymentStatus: 'pending' });

    {
      const sumRes = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(sumRes.status, 200);
      const s = sumRes.body.data.summary;
      assert.equal(s.eligibleOrdersCount, 2);
      assert.equal(s.grossEligibleSales, 1400);
      assert.equal(s.unpaidPendingOrdersCount, 1);
      assert.equal(s.unpaidCompletedOrdersCount, 1);
      assert.equal(s.failedOrdersCount, 1);
      assert.equal(s.cancelledOrdersCount, 2);
      console.log('PASS [4]: Unpaid Completed, Failed, Cancelled & Rejected orders strictly excluded from earnings');
    }

    // =========================================================================
    // [5] Partial & Full Refunds + Paise Precision + Duplicate Refund Reference Guard
    // =========================================================================
    // Set bizA commission rate = 10% for Order 7 (₹100.10 -> 1001 paise = ₹10.01 commission)
    await reqJson(`/admin/businesses/${bizA._id}/financial-config`, 'PUT', superAdmin.token, {
      commissionRate: 10,
    });
    const ordPartial = await createRealOrder(prodDecimal, 1);
    assert.equal(ordPartial.totalAmount, 100.1);
    assert.equal(ordPartial.financialSnapshot.platformCommissionAmount, 10.01);

    await reqJson(`/orders/${ordPartial._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: 'POS-DEC-1',
    });

    // Apply partial refund: ₹25.05 -> remaining paid = ₹75.05 (7505 / 10010 of 1001 = 751 paise = ₹7.51 comm -> net ₹67.54)
    const partRefRes = await reqJson(`/orders/${ordPartial._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'refunded',
      refundAmount: 25.05,
      reference: '=CMD|REF-PART-1',
      reason: 'Missing sauce pouch',
    });
    assert.equal(partRefRes.status, 200);
    assert.equal(partRefRes.body.data.paymentStatus, 'paid');
    assert.equal(partRefRes.body.data.refundedAmount, 25.05);

    // Duplicate partial refund reference rejected 409
    const dupRefRes = await reqJson(`/orders/${ordPartial._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'refunded',
      refundAmount: 10,
      reference: '=CMD|REF-PART-1',
      reason: 'Duplicate attempt',
    });
    assert.equal(dupRefRes.status, 409);

    // Full refund order: ₹200 paid, then full refunded
    const ordFullRefund = await createRealOrder(prod200, 1);
    await reqJson(`/orders/${ordFullRefund._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: 'POS-FULL-200',
    });
    const fullRefRes = await reqJson(`/orders/${ordFullRefund._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'refunded',
      reference: 'REF-FULL-200',
      reason: 'Damaged seal returned',
    });
    assert.equal(fullRefRes.status, 200);
    assert.equal(fullRefRes.body.data.paymentStatus, 'refunded');
    assert.equal(fullRefRes.body.data.refundedAmount, 200);

    {
      const sumRes = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(sumRes.status, 200);
      const s = sumRes.body.data.summary;
      // Eligible orders = ord1 (400), ord2 (1000), ordPartial (100.10), ordFullRefund (200) -> 1700.10
      // Refunds = 25.05 + 200 = 225.05 -> collected = 1475.05
      // Commission = 40 + 50 + 7.51 + 0 = 97.51
      // Net Earnings = 1475.05 - 97.51 = 1377.54
      assert.equal(s.grossEligibleSales, 1700.1);
      assert.equal(s.refundAmount, 225.05);
      assert.equal(s.collectedPayments, 1475.05);
      assert.equal(s.totalPlatformCommission, 97.51);
      assert.equal(s.netMerchantEarnings, 1377.54);
      console.log('PASS [5]: Partial & full refunds, paise precision & duplicate refund protection verified');
    }

    // =========================================================================
    // [6] Settlements Workflow, All Statuses, Merchant Mutation Block & Unverified Payout Guard
    // =========================================================================
    // Merchant cannot mutate settlements
    const merchCreateStl = await reqJson(
      `/earnings/merchant/${bizA._id}/settlements`,
      'POST',
      merchantA.token,
      { orderIds: [ord1._id] }
    );
    assert.equal(merchCreateStl.status, 403);

    const merchAdminStl = await reqJson('/admin/settlements', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      orderIds: [ord1._id],
    });
    assert.equal(merchAdminStl.status, 403);

    // Admin creates Batch 1 [ord1, ord2] with extra deduction ₹10 -> net = 1310 - 10 = 1300
    const batch1Res = await reqJson('/admin/settlements', 'POST', superAdmin.token, {
      businessId: String(bizA._id),
      orderIds: [ord1._id, ord2._id],
      deductions: [{ label: '=Packaging Adjustment', amount: 10, reason: '+Crate fee' }],
      initialStatus: 'pending',
    });
    assert.equal(batch1Res.status, 201);
    const batch1 = batch1Res.body.data;
    createdIds.settlements.push(String(batch1._id));
    assert.equal(batch1.status, 'pending');
    assert.equal(batch1.netSettlementAmount, 1300);
    assert.equal(batch1.payoutProviderStatus, 'not_configured');

    // Duplicate settlement attempt on ord1 rejected 409
    const dupBatchRes = await reqJson('/admin/settlements', 'POST', superAdmin.token, {
      businessId: String(bizA._id),
      orderIds: [ord1._id],
    });
    assert.equal(dupBatchRes.status, 409);

    // Merchant cannot update settlement status
    const merchPutStl = await reqJson(
      `/earnings/merchant/${bizA._id}/settlements/${batch1._id}`,
      'PUT',
      merchantA.token,
      { status: 'completed' }
    );
    assert.equal(merchPutStl.status, 403);

    // Pending -> Eligible -> Processing
    const stEligible = await reqJson(
      `/admin/settlements/${batch1._id}/status`,
      'PUT',
      superAdmin.token,
      { status: 'eligible', reason: 'Cleared waiting window' }
    );
    assert.equal(stEligible.status, 200);
    assert.equal(stEligible.body.data.status, 'eligible');

    const stProc = await reqJson(
      `/admin/settlements/${batch1._id}/status`,
      'PUT',
      superAdmin.token,
      { status: 'processing', reason: 'Queued for NEFT payout' }
    );
    assert.equal(stProc.status, 200);
    assert.equal(stProc.body.data.status, 'processing');

    // Cannot mark completed without explicit confirmation + payoutReference
    const unverifiedComp = await reqJson(
      `/admin/settlements/${batch1._id}/status`,
      'PUT',
      superAdmin.token,
      { status: 'completed' }
    );
    assert.equal(unverifiedComp.status, 400);

    const compBatch1 = await reqJson(
      `/admin/settlements/${batch1._id}/status`,
      'PUT',
      superAdmin.token,
      {
        status: 'completed',
        confirmed: true,
        payoutReference: 'UTR99887766',
        reason: 'Bank NEFT settled',
      }
    );
    assert.equal(compBatch1.status, 200);
    assert.equal(compBatch1.body.data.status, 'completed');
    assert.equal(compBatch1.body.data.payoutProviderStatus, 'manual_reference_only');

    // Batch 2 for ordPartial (net 67.54) -> mark failed -> releases ordPartial back to unsettled
    const batch2Res = await reqJson('/admin/settlements', 'POST', superAdmin.token, {
      businessId: String(bizA._id),
      orderIds: [ordPartial._id],
      initialStatus: 'processing',
    });
    assert.equal(batch2Res.status, 201);
    createdIds.settlements.push(String(batch2Res.body.data._id));

    const failBatch2 = await reqJson(
      `/admin/settlements/${batch2Res.body.data._id}/status`,
      'PUT',
      superAdmin.token,
      { status: 'failed', reason: 'Beneficiary bank IFSC timeout' }
    );
    assert.equal(failBatch2.status, 200);
    assert.equal(failBatch2.body.data.status, 'failed');

    // Re-batch ordPartial -> complete -> reverse -> verify released & reversal recorded
    const batch3Res = await reqJson('/admin/settlements', 'POST', superAdmin.token, {
      businessId: String(bizA._id),
      orderIds: [ordPartial._id],
      initialStatus: 'processing',
    });
    assert.equal(batch3Res.status, 201);
    const batch3Id = String(batch3Res.body.data._id);
    createdIds.settlements.push(batch3Id);

    const compBatch3 = await reqJson(`/admin/settlements/${batch3Id}/status`, 'PUT', superAdmin.token, {
      status: 'completed',
      confirmed: true,
      payoutReference: 'UTR55443322',
    });
    assert.equal(compBatch3.status, 200);

    const revBatch3 = await reqJson(`/admin/settlements/${batch3Id}/status`, 'PUT', superAdmin.token, {
      status: 'reversed',
      payoutReference: 'REV55443322',
      reason: '=Bank chargeback reversal',
    });
    assert.equal(revBatch3.status, 200);
    assert.equal(revBatch3.body.data.status, 'reversed');

    {
      // Confirm balances after Batch 1 settled (1300), Batch 2 failed, Batch 3 reversed, ordPartial payable again (67.54)
      const sumRes = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(sumRes.status, 200);
      const b = sumRes.body.data.balances;
      assert.equal(b.settledAmount, 1300);
      assert.equal(b.availablePayableBalance, 67.54);
      assert.equal(b.failedSettlementAmount, 67.54);
      assert.equal(b.reversedSettlementAmount, 67.54);

      const stlList = await reqJson(
        `/earnings/merchant/${bizA._id}/settlements?status=reversed`,
        'GET',
        merchantA.token
      );
      assert.equal(stlList.status, 200);
      assert.equal(stlList.body.data.items.length, 1);

      const stlDetail = await reqJson(
        `/earnings/merchant/${bizA._id}/settlements/${batch1._id}`,
        'GET',
        merchantA.token
      );
      assert.equal(stlDetail.status, 200);
      assert.equal(stlDetail.body.data.orderReferences.length, 2);
      assert.equal(stlDetail.body.data.deductionDetails[0].amount, 10);
      console.log('PASS [6]: All 6 settlement statuses, duplicate prevention, unverified guard & merchant mutation block verified');
    }

    // =========================================================================
    // [7] Order-Level Sum Reconciliation, Filters, Trends & Safe CSV Exports (Zero PII)
    // =========================================================================
    {
      const [ordBreakdown, postStlSum] = await Promise.all([
        reqJson(`/earnings/merchant/${bizA._id}/orders?range=all&limit=50`, 'GET', merchantA.token),
        reqJson(`/earnings/merchant/${bizA._id}/summary?range=all`, 'GET', merchantA.token),
      ]);
      assert.equal(ordBreakdown.status, 200);
      assert.equal(postStlSum.status, 200);
      const tot = ordBreakdown.body.data.totals;
      const sumAfter = postStlSum.body.data.summary;
      assert.equal(tot.grossEligibleSales, 1700.1);
      assert.equal(tot.refundAmount, 225.05);
      assert.equal(tot.platformCommission, 97.51);
      assert.equal(tot.netMerchantEarnings, 1377.54);
      assert.equal(tot.grossEligibleSales, sumAfter.grossEligibleSales);
      assert.equal(tot.refundAmount, sumAfter.refundAmount);
      assert.equal(tot.platformCommission, sumAfter.totalPlatformCommission);
      assert.equal(tot.netMerchantEarnings, sumAfter.netMerchantEarnings);

      const trendsRes = await reqJson(
        `/earnings/merchant/${bizA._id}/trends?range=30d`,
        'GET',
        merchantA.token
      );
      assert.equal(trendsRes.status, 200);
      assert.ok(Array.isArray(trendsRes.body.data.series) && trendsRes.body.data.series.length === 30);

      const todayYmd = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      const customRes = await reqJson(
        `/earnings/merchant/${bizA._id}/summary?range=custom&startDate=${todayYmd}&endDate=${todayYmd}`,
        'GET',
        merchantA.token
      );
      assert.equal(customRes.status, 200);
      assert.equal(customRes.body.data.summary.grossEligibleSales, 1700.1);

      const badRangeRes = await reqJson(
        `/earnings/merchant/${bizA._id}/summary?range=custom`,
        'GET',
        merchantA.token
      );
      assert.equal(badRangeRes.status, 400);

      const ordersCsv = await reqJson(
        `/earnings/merchant/${bizA._id}/export?type=orders&range=all`,
        'GET',
        merchantA.token
      );
      assert.equal(ordersCsv.status, 200);
      assert.ok(ordersCsv.text.includes('Order Reference'));
      assert.ok(ordersCsv.text.includes("'=CMD|REF-PART-1"), 'Formula injection prefix must be neutralized');
      assert.ok(!ordersCsv.text.includes('9911223344'), 'Customer phone must never leak in financial CSV');
      assert.ok(!ordersCsv.text.includes('SensitiveCustomerStreetAddress'), 'Street/notes PII must not leak');
      assert.ok(!ordersCsv.text.includes(customer1.user.email), 'Customer email must not leak');

      const stlCsv = await reqJson(
        `/earnings/merchant/${bizA._id}/export?type=settlements&range=all`,
        'GET',
        merchantA.token
      );
      assert.equal(stlCsv.status, 200);
      assert.ok(stlCsv.text.includes(batch1.settlementNumber));
      assert.ok(stlCsv.text.includes("'=Bank chargeback reversal"), 'Settlement CSV formula injection must be neutralized');

      const earnCsv = await reqJson(
        `/earnings/merchant/${bizA._id}/export?type=earnings&range=30d`,
        'GET',
        merchantA.token
      );
      assert.equal(earnCsv.status, 200);
      assert.ok(earnCsv.text.includes('Net Merchant Earnings (INR)'));

      console.log('PASS [7]: Order reconciliation, trends, date filters & formula-safe PII-free CSV exports verified');
    }

    console.log('\nALL MERCHANT EARNINGS & SETTLEMENTS TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (originalGlobalSettings) {
        await PlatformSetting.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              defaultCommissionRate: originalGlobalSettings.defaultCommissionRate ?? null,
              commissionBasis: originalGlobalSettings.commissionBasis || 'order_total',
              payoutProviderConfigured: Boolean(originalGlobalSettings.payoutProviderConfigured),
              payoutProviderName: originalGlobalSettings.payoutProviderName || '',
            },
          }
        );
      } else {
        await PlatformSetting.deleteMany({ key: 'global' });
      }
      if (createdIds.settlements.length > 0) {
        await Settlement.deleteMany({ _id: { $in: createdIds.settlements } });
      }
      if (createdIds.businesses.length > 0) {
        await AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } });
      }
      await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
      if (createdIds.orders.length > 0) {
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.categories.length > 0) {
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
      if (createdIds.users.length > 0) {
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runMerchantEarningsTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Merchant earnings test failed:', err);
    process.exit(1);
  });
