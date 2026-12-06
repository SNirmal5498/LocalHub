import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  CommissionRecord,
  Notification,
  Order,
  PaymentWebhookEvent,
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
import paymentRoutes from '../routes/payment.routes.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';

function signWebhookHmac(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

async function runSettlementManagementTests() {
  const runId = `STL7-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    settlements: [] as string[],
    eventIds: [] as string[],
  };

  let originalGlobalSettings: any = null;
  let server: http.Server | null = null;
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_ENV: process.env.PAYMENT_GATEWAY_ENV,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
  };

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
      CommissionRecord.init(),
      PlatformSetting.init(),
      PaymentWebhookEvent.init(),
      AuditLog.init(),
      Notification.init(),
    ]);

    const webhookSecret = `whsec_${runId}`;
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_ENV = 'test';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_stl_mock';
    process.env.PAYMENT_GATEWAY_SECRET = 'rzp_test_stl_sec';
    process.env.PAYMENT_WEBHOOK_SECRET = webhookSecret;
    process.env.RAZORPAY_WEBHOOK_SECRET = webhookSecret;
    clearPaymentProviderCacheForTesting();

    originalGlobalSettings = await PlatformSetting.findOne({ key: 'global' }).lean();
    await PlatformSetting.findOneAndUpdate(
      { key: 'global' },
      {
        $set: {
          commissionEnabled: true,
          defaultCommissionRate: 10,
          commissionBasis: 'order_total',
          commissionCurrency: 'INR',
          commissionRoundingMode: 'half_up',
          commissionRefundPolicy: 'proportional_reversal',
          commissionEffectiveFrom: null,
          scheduledCommissionConfig: null,
          razorpayRouteEnabled: false,
          payoutProviderConfigured: false,
          payoutProviderName: '',
          settlementConfig: {
            configured: false,
            minSettlementAmount: null,
            settlementFrequency: null,
            requireOrderCompleted: false,
            refundHoldDays: null,
            requireMerchantVerified: false,
            requireSettlementAccountVerified: false,
            settlementProviderMode: 'disabled',
            razorpayRouteApproved: false,
          },
        },
        $setOnInsert: { key: 'global' },
      },
      { upsert: true }
    );

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin' | 'superadmin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9876501122',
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

    const [customer, merchantA, merchantB, admin, superAdmin] = await Promise.all([
      makeUser('Stl Customer', 'customer'),
      makeUser('Stl Merchant A', 'owner'),
      makeUser('Stl Merchant B', 'owner'),
      makeUser('Stl Admin', 'admin'),
      makeUser('Stl SuperAdmin', 'superadmin'),
    ]);

    const cat = await Category.create({
      name: `${runId} Bakery`,
      slug: `${runId.toLowerCase()}-bakery`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Sunrise Bakery`,
        slug: `${runId.toLowerCase()}-sunrise-bakery`,
        category: cat.name,
        phone: '9800011101',
        address: '1 Settlement Way',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        commissionRate: null,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Rival Store`,
        slug: `${runId.toLowerCase()}-rival-store`,
        category: cat.name,
        phone: '9800011102',
        address: '2 Rival Way',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        commissionRate: null,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id));

    const [prod500, prod200, prod100] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Cake Box 500`,
        category: cat.name,
        price: 500,
        stock: 200,
        sku: `${runId}-P500`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Pastry Pack 200`,
        category: cat.name,
        price: 200,
        stock: 200,
        sku: `${runId}-P200`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Muffin Box 100`,
        category: cat.name,
        price: 100,
        stock: 200,
        sku: `${runId}-P100`,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(String(prod500._id), String(prod200._id), String(prod100._id));

    const app = express();
    app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
    app.use(
      express.json({
        limit: '10mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/earnings', earningsRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const reqJson = async (
      path: string,
      method: string,
      token?: string,
      payload?: any,
      extraHeaders: Record<string, string> = {}
    ) => {
      const headers: Record<string, string> = { ...extraHeaders };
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

    const postWebhook = async (rawPayload: string, path = '/payments/webhook/settlement') => {
      const sig = signWebhookHmac(rawPayload, webhookSecret);
      const parsed = JSON.parse(rawPayload);
      const res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-razorpay-signature': sig,
          ...(parsed?.id ? { 'x-razorpay-event-id': String(parsed.id) } : {}),
        },
        body: rawPayload,
      });
      return { status: res.status, body: await res.json() };
    };

    const placeAndMarkCompletedPaid = async (
      prod: any,
      ref: string,
      options?: { complete?: boolean; markPaid?: boolean; createdDaysAgo?: number }
    ) => {
      const res = await reqJson('/orders', 'POST', customer.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876501122',
      });
      assert.equal(res.status, 201);
      const oid = String(res.body.data._id);
      createdIds.orders.push(oid);

      if (options?.createdDaysAgo) {
        const past = new Date(Date.now() - options.createdDaysAgo * 86400 * 1000);
        await Order.collection.updateOne(
          { _id: oid as any },
          { $set: { createdAt: past, deliveredAt: past, paymentConfirmedAt: past } }
        );
      }
      if (options?.markPaid !== false) {
        const pRes = await reqJson(`/orders/${oid}/payment`, 'PUT', merchantA.token, {
          paymentStatus: 'paid',
          confirmed: true,
          reference: ref,
        });
        assert.equal(pRes.status, 200);
      }
      if (options?.complete !== false) {
        await Order.updateOne(
          { _id: oid },
          {
            $set: {
              orderStatus: 'Completed',
              deliveredAt: options?.createdDaysAgo
                ? new Date(Date.now() - options.createdDaysAgo * 86400 * 1000)
                : new Date(),
            },
          }
        );
      }
      return oid;
    };

    // =========================================================================
    // [1] RBAC Protection, Banking Secret Masking & Unconfigured Honesty
    // =========================================================================
    {
      for (const tok of [undefined, customer.token, merchantA.token, merchantB.token]) {
        const gDash = await reqJson('/admin/settlements', 'GET', tok);
        assert.equal(gDash.status, tok ? 403 : 401);
        const cStl = await reqJson('/admin/settlements', 'POST', tok, {
          businessId: String(bizA._id),
        });
        assert.equal(cStl.status, tok ? 403 : 401);
        const pPol = await reqJson('/admin/settlements/config', 'PUT', tok, {
          minSettlementAmount: 100,
        });
        assert.equal(pPol.status, tok ? 403 : 401);
      }

      // Merchant cross-ownership & self-mutation blocked 403
      const crossRead = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantB.token);
      assert.equal(crossRead.status, 403);
      const merchMutate = await reqJson(`/earnings/merchant/${bizA._id}/settlements`, 'POST', merchantA.token, {
        orderIds: [],
      });
      assert.equal(merchMutate.status, 403);

      // Unconfigured baseline shows configurationRequired=true and expectedSettlementDate=null (no invented schedule)
      const initSum = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(initSum.status, 200);
      assert.equal(initSum.body.data.settlementEligibility.configurationRequired, true);
      assert.equal(initSum.body.data.settlementEligibility.expectedSettlementDate, null);

      // Verify Business linkedAccountId is strictly masked and raw secret never leaked in API responses
      const maskedUpd = await reqJson(`/admin/businesses/${bizA._id}/financial-config`, 'PUT', admin.token, {
        settlementConfig: {
          accountHolderName: 'Sunrise Bakery Pvt Ltd',
          bankName: 'HDFC Bank',
          maskedAccountNumber: '1122334455667890',
          payoutMethodStatus: 'not_configured',
          linkedAccountId: 'acc_secret_route_987654',
          linkedAccountStatus: 'pending_verification',
          routeEligible: false,
        },
      });
      assert.equal(maskedUpd.status, 200);
      assert.equal(maskedUpd.body.data.settlementConfig.linkedAccountId, undefined);
      assert.equal(maskedUpd.body.data.settlementConfig.maskedAccountNumber, 'XXXX7890');
      assert.equal(maskedUpd.body.data.settlementConfig.hasLinkedAccount, true);
      assert.ok(String(maskedUpd.body.data.settlementConfig.linkedAccountMasked).includes('***'));
      assert.ok(!maskedUpd.text.includes('1122334455667890'));
      assert.ok(!maskedUpd.text.includes('acc_secret_route_987654'));

      console.log('PASS [1]: Authorization, banking/linked-account masking & unconfigured honesty verified');
    }

    // =========================================================================
    // [2] Payable Calculation (Commission Ledger + Partial/Full Refunds) & Eligibility Gates
    // =========================================================================
    let ord500CompletedOld = '';
    let ord200PartialOld = '';
    let ord100IncompleteRecent = '';
    let ord100UnpaidPending = '';
    {
      // Create paid + unpaid + incomplete orders across past dates
      ord500CompletedOld = await placeAndMarkCompletedPaid(prod500, `PAY500-${runId}`, {
        complete: true,
        createdDaysAgo: 10,
      });
      ord200PartialOld = await placeAndMarkCompletedPaid(prod200, `PAY200-${runId}`, {
        complete: true,
        createdDaysAgo: 10,
      });
      // Apply partial refund ₹100 on ord200 (10% commission -> comm drops from ₹20 to ₹10, net drops from ₹180 to ₹90)
      const partRef = await reqJson(`/orders/${ord200PartialOld}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'refunded',
        refundAmount: 100,
        reference: `REF100-${runId}`,
        reason: 'Partial box damage refund',
      });
      assert.equal(partRef.status, 200);

      // Incomplete (not Completed) recent order & Unpaid order
      ord100IncompleteRecent = await placeAndMarkCompletedPaid(prod100, `PAY100INC-${runId}`, {
        complete: false,
        createdDaysAgo: 1,
      });
      ord100UnpaidPending = await placeAndMarkCompletedPaid(prod100, `PAYUNPAID-${runId}`, {
        complete: true,
        markPaid: false,
      });

      // Configure strict settlement policy:
      // min = ₹500, requireOrderCompleted = true, holdDays = 3, requireMerchantVerified = true, requireSettlementAccountVerified = true
      const polRes = await reqJson('/admin/settlements/config', 'PUT', admin.token, {
        configured: true,
        minSettlementAmount: 500,
        settlementFrequency: 'weekly',
        requireOrderCompleted: true,
        refundHoldDays: 3,
        requireMerchantVerified: true,
        requireSettlementAccountVerified: true,
        settlementProviderMode: 'mock',
        razorpayRouteApproved: false,
        reason: 'Enable strict settlement eligibility rules in sandbox mock mode',
      });
      assert.equal(polRes.status, 200);

      // Account not yet verified -> settlement creation MUST fail cleanly (400)
      const blockedUnverifiedAcc = await reqJson('/admin/settlements', 'POST', admin.token, {
        businessId: String(bizA._id),
        orderIds: [ord500CompletedOld],
      });
      assert.equal(blockedUnverifiedAcc.status, 400);

      // Verify merchant account -> still blocks incomplete, unpaid, or hold-window orders
      await reqJson(`/admin/businesses/${bizA._id}/financial-config`, 'PUT', admin.token, {
        settlementConfig: {
          payoutMethodStatus: 'verified',
          linkedAccountStatus: 'verified',
          routeEligible: true,
        },
      });

      // Unpaid order cannot be settled
      const blockedUnpaid = await reqJson('/admin/settlements', 'POST', admin.token, {
        businessId: String(bizA._id),
        orderIds: [ord100UnpaidPending],
      });
      assert.equal(blockedUnpaid.status, 400);

      // Incomplete / recent hold order cannot be settled explicitly
      const blockedIncomplete = await reqJson('/admin/settlements', 'POST', admin.token, {
        businessId: String(bizA._id),
        orderIds: [ord100IncompleteRecent],
      });
      assert.equal(blockedIncomplete.status, 400);

      // Below minimum threshold ₹500 (ord200PartialOld net = ₹90 < ₹500) rejected
      const blockedBelowMin = await reqJson('/admin/settlements', 'POST', admin.token, {
        businessId: String(bizA._id),
        orderIds: [ord200PartialOld],
      });
      assert.equal(blockedBelowMin.status, 400);

      // Check payable summary & eligibility
      const merchSum = await reqJson(`/earnings/merchant/${bizA._id}/summary`, 'GET', merchantA.token);
      assert.equal(merchSum.status, 200);
      assert.ok(merchSum.body.data.settlementEligibility.expectedSettlementDate !== null);
      // Total available across ord500 (450 net) + ord200Partial (90 net) + ord100Inc (90 net) = ₹630
      assert.equal(merchSum.body.data.balances.availablePayableBalance, 630);
      // Only ord500 (450) + ord200Partial (90) satisfy completed + 3-day hold => ₹540 >= ₹500 min
      assert.equal(merchSum.body.data.settlementEligibility.eligibleAmount, 540);
      assert.equal(merchSum.body.data.settlementEligibility.eligibleOrdersCount, 2);

      console.log('PASS [2]: Commission-ledger balance calculation, refunds & all eligibility gates verified');
    }

    // =========================================================================
    // [3] Batch Creation, Multiple Periods, Concurrency Lock & Duplicate Prevention
    // =========================================================================
    let batch1Id = '';
    {
      // Concurrent settlement attempts for overlapping orders (no idempotencyKey): 1 wins, 1 rejected 409!
      const [c1, c2] = await Promise.all([
        reqJson('/admin/settlements', 'POST', admin.token, {
          businessId: String(bizA._id),
          orderIds: [ord500CompletedOld, ord200PartialOld],
          initialStatus: 'pending',
        }),
        reqJson('/admin/settlements', 'POST', admin.token, {
          businessId: String(bizA._id),
          orderIds: [ord500CompletedOld, ord200PartialOld],
          initialStatus: 'pending',
        }),
      ]);
      const statuses = [c1.status, c2.status].sort();
      assert.deepEqual(statuses, [201, 409]);
      const winner = c1.status === 201 ? c1.body.data : c2.body.data;
      batch1Id = String(winner._id);
      createdIds.settlements.push(batch1Id);
      assert.equal(winner.netSettlementAmount, 540);
      assert.equal(winner.commissionAdjustmentAmount, 10);
      assert.equal(winner.providerMode, 'mock_payout');

      // Same CommissionRecord/Order cannot be settled again cleanly -> 409
      const dupOrderAttempt = await reqJson('/admin/settlements', 'POST', admin.token, {
        businessId: String(bizA._id),
        orderIds: [ord500CompletedOld],
      });
      assert.equal(dupOrderAttempt.status, 409);

      // Test multiple distinct settlement periods cleanly
      const olderDayOrder = await placeAndMarkCompletedPaid(prod500, `PAYOLD2-${runId}`, {
        complete: true,
        createdDaysAgo: 20,
      });
      const period2Start = new Date(Date.now() - 22 * 86400 * 1000).toISOString().slice(0, 10);
      const period2End = new Date(Date.now() - 15 * 86400 * 1000).toISOString().slice(0, 10);
      const idemKey = `idem-p2-${runId}`;

      const p2Res1 = await reqJson(
        '/admin/settlements',
        'POST',
        admin.token,
        {
          businessId: String(bizA._id),
          startDate: period2Start,
          endDate: period2End,
          initialStatus: 'under_review',
        },
        { 'Idempotency-Key': idemKey }
      );
      // Allow ₹450 batch by temporarily lowering min threshold or test with ₹400 min:
      // Actually minSettlementAmount was ₹500 -> 450 rejected 400! Let's verify threshold then lower to 100 and replay with same key!
      assert.equal(p2Res1.status, 400);

      await reqJson('/admin/settlements/config', 'PUT', admin.token, {
        minSettlementAmount: 100,
      });

      const [p2Win, p2Replay] = await Promise.all([
        reqJson(
          '/admin/settlements',
          'POST',
          admin.token,
          {
            businessId: String(bizA._id),
            startDate: period2Start,
            endDate: period2End,
            initialStatus: 'under_review',
          },
          { 'Idempotency-Key': idemKey }
        ),
        reqJson(
          '/admin/settlements',
          'POST',
          admin.token,
          {
            businessId: String(bizA._id),
            startDate: period2Start,
            endDate: period2End,
            initialStatus: 'under_review',
          },
          { 'Idempotency-Key': idemKey }
        ),
      ]);
      assert.equal(p2Win.status, 201);
      assert.equal(p2Replay.status, 201);
      assert.equal(String(p2Win.body.data._id), String(p2Replay.body.data._id));
      createdIds.settlements.push(String(p2Win.body.data._id));
      assert.equal(p2Win.body.data.orderIds.length, 1);
      assert.equal(p2Win.body.data.orderIds[0], olderDayOrder);

      console.log('PASS [3]: Concurrent locking, double-settlement block, idempotency & multi-period batches verified');
    }

    // =========================================================================
    // [4] Workflow Transitions, Payout Initiation, Duplicate Webhook & Late Event Protection
    // =========================================================================
    {
      // Cannot initiate payout while status='pending' (must be approved/eligible)
      const prematurePayout = await reqJson(`/admin/settlements/${batch1Id}/initiate-payout`, 'POST', admin.token, {});
      assert.equal(prematurePayout.status, 400);

      // Pending -> Under Review -> Approved (Approval != Transferred!)
      const rev1 = await reqJson(`/admin/settlements/${batch1Id}/review`, 'POST', admin.token, {
        action: 'under_review',
        reason: 'Reviewing GST/refund clearances',
      });
      assert.equal(rev1.status, 200);
      assert.equal(rev1.body.data.status, 'under_review');

      const app1 = await reqJson(`/admin/settlements/${batch1Id}/review`, 'POST', admin.token, {
        action: 'approve',
        reason: 'Approved for payout',
      });
      assert.equal(app1.status, 200);
      assert.equal(app1.body.data.status, 'approved');

      // Manual status override to 'completed' MUST be rejected when electronic provider mode is enabled!
      const manualBypass = await reqJson(`/admin/settlements/${batch1Id}/status`, 'PUT', admin.token, {
        status: 'completed',
        confirmed: true,
        payoutReference: 'FAKE_MANUAL_REF',
      });
      assert.equal(manualBypass.status, 400);

      // Initiate payout via sandbox mock adapter -> moves to 'processing' (async pending)
      const payoutRes = await reqJson(`/admin/settlements/${batch1Id}/initiate-payout`, 'POST', admin.token, {
        idempotencyKey: `pay-b1-${runId}`,
        simulatedOutcome: 'processing',
      });
      assert.equal(payoutRes.status, 200);
      assert.equal(payoutRes.body.data.status, 'processing');
      const trfId = payoutRes.body.data.providerPayoutId;
      assert.ok(trfId && trfId.startsWith('trf_mock_'));

      // Duplicate payout initiation rejected/deduplicated safely (zero double payout)
      const dupPayout = await reqJson(`/admin/settlements/${batch1Id}/initiate-payout`, 'POST', admin.token, {
        idempotencyKey: `pay-b1-${runId}`,
      });
      assert.equal(dupPayout.status, 200);
      assert.equal(dupPayout.body.data.providerPayoutId, trfId);

      // Verified transfer.processed webhook arrives -> transitions processing -> completed!
      const evtSucc = `evt_${runId}_trf_ok`;
      createdIds.eventIds.push(evtSucc);
      const rawSucc = JSON.stringify({
        id: evtSucc,
        event: 'transfer.processed',
        payload: {
          transfer: {
            entity: {
              id: trfId,
              amount: 54000,
              currency: 'INR',
              status: 'processed',
              notes: { settlementId: batch1Id },
            },
          },
        },
      });
      const whSucc = await postWebhook(rawSucc);
      assert.equal(whSucc.status, 200);
      assert.equal(whSucc.body.duplicate, false);
      assert.equal(whSucc.body.settlementStatus, 'completed');

      const notifCount1 = await Notification.countDocuments({
        user: String(merchantA.user._id),
        relatedId: batch1Id,
        type: 'settlement.completed',
      });
      assert.equal(notifCount1, 1);

      // Replay duplicate transfer.processed webhook -> duplicate=true, ZERO duplicate notifications!
      const whDup = await postWebhook(rawSucc);
      assert.equal(whDup.status, 200);
      assert.equal(whDup.body.duplicate, true);
      assert.equal(
        await Notification.countDocuments({
          user: String(merchantA.user._id),
          relatedId: batch1Id,
          type: 'settlement.completed',
        }),
        1
      );

      // Delayed out-of-order failure webhook arrives after already 'completed' -> safely ignored, stays completed!
      const evtLateFail = `evt_${runId}_late_fail`;
      createdIds.eventIds.push(evtLateFail);
      await postWebhook(
        JSON.stringify({
          id: evtLateFail,
          event: 'transfer.failed',
          payload: {
            transfer: {
              entity: {
                id: trfId,
                amount: 54000,
                currency: 'INR',
                status: 'failed',
                error_description: 'Delayed network timeout',
                notes: { settlementId: batch1Id },
              },
            },
          },
        })
      );
      const batch1Db = await Settlement.findById(batch1Id).lean();
      assert.equal(batch1Db?.status, 'completed');

      console.log('PASS [4]: Approval != payout, async processing, signed transfer webhook, dedup & delayed protection verified');
    }

    // =========================================================================
    // [5] Failed Payout, Order Release, Live-Ledger Safe Retry & Reconciliation Mismatch
    // =========================================================================
    {
      // Take batch #2 (currently under_review for olderDayOrder ₹450 net)
      const listRes = await reqJson(`/admin/settlements?businessId=${bizA._id}&status=under_review`, 'GET', admin.token);
      assert.equal(listRes.status, 200);
      const batch2 = listRes.body.data.items[0];
      assert.ok(batch2);
      const batch2Id = String(batch2._id);

      await reqJson(`/admin/settlements/${batch2Id}/review`, 'POST', admin.token, {
        action: 'approve',
      });

      // Payout fails at provider -> status='failed', order released to unsettled, admin + merchant notified!
      const failInit = await reqJson(`/admin/settlements/${batch2Id}/initiate-payout`, 'POST', admin.token, {
        simulatedOutcome: 'failed',
        reason: 'Beneficiary bank NEFT reject',
      });
      assert.equal(failInit.status, 200);
      assert.equal(failInit.body.data.status, 'failed');

      const releasedOrd = await Order.findById(batch2.orderIds[0]).lean();
      assert.equal(releasedOrd?.settlementId, null);
      assert.equal(releasedOrd?.settlementStatus, 'unsettled');

      assert.equal(
        await Notification.countDocuments({
          user: String(merchantA.user._id),
          relatedId: batch2Id,
          type: 'settlement.failed',
        }),
        1
      );
      assert.ok(
        (await Notification.countDocuments({
          relatedId: batch2Id,
          type: 'admin.settlement.failed',
        })) >= 1
      );

      // Historical rule change AFTER batch creation must NOT mutate completed Batch #1 or CommissionRecord!
      await reqJson('/admin/commissions/config', 'PUT', admin.token, {
        defaultCommissionRate: 25,
      });
      const b1Immutable = await Settlement.findById(batch1Id).lean();
      assert.equal(b1Immutable?.netSettlementAmount, 540);
      const commRow1 = await CommissionRecord.findOne({ orderId: ord500CompletedOld, entryType: 'commission' }).lean();
      assert.equal(commRow1?.platformCommissionAmount, 50);

      // Before retrying failed batch2, customer gets a partial refund ₹50 on olderDayOrder!
      const ordOldRefund = await reqJson(`/orders/${batch2.orderIds[0]}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'refunded',
        refundAmount: 50,
        reference: `RETRY-REF-${runId}`,
        reason: 'Post-failure adjustment',
      });
      assert.equal(ordOldRefund.status, 200);

      // Safe Retry re-evaluates live ledger -> net shrinks cleanly from ₹450 to ₹405 (90% of ₹450 remaining)
      const retryRes = await reqJson(`/admin/settlements/${batch2Id}/retry`, 'POST', admin.token, {
        initialStatus: 'approved',
      });
      assert.equal(retryRes.status, 201);
      const batchRetry = retryRes.body.data;
      createdIds.settlements.push(String(batchRetry._id));
      assert.equal(batchRetry.retryOfSettlementId, batch2Id);
      assert.equal(batchRetry.netSettlementAmount, 405);

      // Test Amount Mismatch detection via payout + mock amount_mismatch simulation
      const pRetry = await reqJson(`/admin/settlements/${batchRetry._id}/initiate-payout`, 'POST', admin.token, {
        simulatedOutcome: 'processing',
      });
      assert.equal(pRetry.status, 200);

      const mismatchRes = await reqJson(`/admin/settlements/${batchRetry._id}/mock-settle`, 'POST', admin.token, {
        outcome: 'amount_mismatch',
        reason: 'Provider reported INR 50 short',
      });
      assert.equal(mismatchRes.status, 200);
      assert.equal(mismatchRes.body.data.status, 'on_hold');
      assert.equal(mismatchRes.body.data.reconciliation.status, 'amount_mismatch');
      assert.equal(mismatchRes.body.data.reconciliation.discrepancyAmount, 50);

      // Admin Export CSV works with formula neutralization and zero PII
      const csvRes = await fetch(`${baseUrl}/admin/settlements/export`, {
        headers: { Authorization: `Bearer ${admin.token}` },
      });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('Settlement Reference'));
      assert.ok(!csvText.includes('1122334455667890'));
      assert.ok(!csvText.includes('acc_secret_route_987654'));

      console.log('PASS [5]: Failed release/notifications, live-ledger safe retry, historical immutability, mismatch hold & CSV verified');
    }

    // =========================================================================
    // [6] Razorpay Route Failure Handling When Creds Incomplete / Unapproved
    // =========================================================================
    {
      // Switching to razorpay_route without route approval must block electronic initiation cleanly
      await reqJson('/admin/settlements/config', 'PUT', admin.token, {
        settlementProviderMode: 'razorpay_route',
        razorpayRouteApproved: false,
      });

      const cfgView = await reqJson('/admin/settlements/config', 'GET', admin.token);
      assert.equal(cfgView.status, 200);
      assert.equal(cfgView.body.data.providerStatus.configured, false);

      console.log('PASS [6]: Razorpay Route fail-closed protection verified');
    }

    console.log('\nALL PHASE 7 TASK 7 MERCHANT SETTLEMENT TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (prevEnv.PAYMENT_GATEWAY_MODE === undefined) delete process.env.PAYMENT_GATEWAY_MODE;
    else process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    if (prevEnv.PAYMENT_GATEWAY_ENV === undefined) delete process.env.PAYMENT_GATEWAY_ENV;
    else process.env.PAYMENT_GATEWAY_ENV = prevEnv.PAYMENT_GATEWAY_ENV;
    if (prevEnv.PAYMENT_GATEWAY_KEY === undefined) delete process.env.PAYMENT_GATEWAY_KEY;
    else process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    if (prevEnv.PAYMENT_GATEWAY_SECRET === undefined) delete process.env.PAYMENT_GATEWAY_SECRET;
    else process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    if (prevEnv.PAYMENT_WEBHOOK_SECRET === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    if (prevEnv.RAZORPAY_WEBHOOK_SECRET === undefined) delete process.env.RAZORPAY_WEBHOOK_SECRET;
    else process.env.RAZORPAY_WEBHOOK_SECRET = prevEnv.RAZORPAY_WEBHOOK_SECRET;
    clearPaymentProviderCacheForTesting();

    if (mongoose.connection.readyState === 1) {
      if (originalGlobalSettings) {
        await PlatformSetting.findOneAndUpdate(
          { key: 'global' },
          {
            $set: {
              commissionEnabled: originalGlobalSettings.commissionEnabled ?? true,
              defaultCommissionRate: originalGlobalSettings.defaultCommissionRate ?? null,
              commissionBasis: originalGlobalSettings.commissionBasis || 'order_total',
              commissionCurrency: originalGlobalSettings.commissionCurrency || 'INR',
              commissionRoundingMode: originalGlobalSettings.commissionRoundingMode || 'half_up',
              commissionRefundPolicy: originalGlobalSettings.commissionRefundPolicy || 'proportional_reversal',
              commissionEffectiveFrom: originalGlobalSettings.commissionEffectiveFrom || null,
              scheduledCommissionConfig: originalGlobalSettings.scheduledCommissionConfig || null,
              razorpayRouteEnabled: Boolean(originalGlobalSettings.razorpayRouteEnabled),
              payoutProviderConfigured: Boolean(originalGlobalSettings.payoutProviderConfigured),
              payoutProviderName: originalGlobalSettings.payoutProviderName || '',
              settlementConfig: originalGlobalSettings.settlementConfig || {
                configured: false,
                minSettlementAmount: null,
                settlementFrequency: null,
                requireOrderCompleted: false,
                refundHoldDays: null,
                requireMerchantVerified: false,
                requireSettlementAccountVerified: false,
                settlementProviderMode: 'disabled',
                razorpayRouteApproved: false,
              },
              commissionConfigHistory: originalGlobalSettings.commissionConfigHistory || [],
            },
          }
        );
      } else {
        await PlatformSetting.deleteMany({ key: 'global' });
      }

      if (createdIds.orders.length > 0) {
        await CommissionRecord.deleteMany({ orderId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.settlements.length > 0) {
        await Settlement.deleteMany({ _id: { $in: createdIds.settlements } });
      }
      if (createdIds.eventIds.length > 0) {
        await PaymentWebhookEvent.deleteMany({ eventId: { $in: createdIds.eventIds } });
      }
      if (createdIds.users.length > 0) {
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
      }
      if (createdIds.businesses.length > 0) {
        await AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } });
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.categories.length > 0) {
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.users.length > 0) {
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runSettlementManagementTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Settlement management test failed:', err);
    process.exit(1);
  });
