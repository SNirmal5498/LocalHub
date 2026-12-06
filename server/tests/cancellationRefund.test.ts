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
  InventoryMovement,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import orderRoutes from '../routes/order.routes.js';
import adminRoutes from '../routes/admin.routes.js';

async function runCancellationRefundTests() {
  const runId = `CANREF-${Date.now()}`;
  const origGatewayKey = process.env.PAYMENT_GATEWAY_KEY;
  const origWebhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;

  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      InventoryMovement.init(),
      AuditLog.init(),
      Notification.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876540001',
        password: 'hashed_password_placeholder',
        role,
        status: 'active',
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const customer1 = await makeUser('Customer One', 'customer');
    const customer2 = await makeUser('Customer Two', 'customer');
    const merchant1 = await makeUser('Merchant One', 'owner');
    const merchant2 = await makeUser('Merchant Two', 'owner');
    const admin1 = await makeUser('Platform Admin', 'admin');

    const biz1 = await Business.create({
      owner: String(merchant1.user._id),
      name: `${runId} Fresh Goods`,
      slug: `${runId.toLowerCase()}-fresh-goods`,
      category: 'Groceries & Essentials',
      phone: '9876500001',
      address: '101 Market Rd',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(biz1._id));

    const trackedProduct = await Product.create({
      business: String(biz1._id),
      name: 'Cold Pressed Oil',
      price: 250,
      stock: 6,
      trackInventory: true,
      isAvailable: true,
      hasVariants: true,
      variantAttributes: ['Size'],
      variants: [
        {
          name: '1 Litre',
          sku: `${runId}-OIL-1L`,
          optionSignature: 'Size=1L',
          options: { Size: '1L' },
          price: 250,
          stock: 6,
          isActive: true,
        },
      ],
    });
    createdIds.products.push(String(trackedProduct._id));
    const oilVariantId = String(trackedProduct.variants![0]._id);

    const untrackedProduct = await Product.create({
      business: String(biz1._id),
      name: 'Made-to-Order Bouquet',
      price: 150,
      stock: 0,
      trackInventory: false,
      isAvailable: true,
    });
    createdIds.products.push(String(untrackedProduct._id));

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string | null,
      body?: any,
      extraHeaders?: Record<string, string>
    ) => {
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(extraHeaders || {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      return { status: res.status, json };
    };

    const seedOrder = async (overrides: Record<string, any>) => {
      const order = await Order.create({
        orderNumber: `${runId}-${Math.floor(1000 + Math.random() * 9000)}-${createdIds.orders.length + 1}`,
        customer: String(customer1.user._id),
        customerName: customer1.user.name,
        business: String(biz1._id),
        businessName: biz1.name,
        items: [
          {
            product: String(trackedProduct._id),
            variantId: oilVariantId,
            variantName: '1 Litre',
            variantSku: `${runId}-OIL-1L`,
            name: trackedProduct.name,
            price: 250,
            quantity: 2,
            lineSubtotal: 500,
          },
          {
            product: String(untrackedProduct._id),
            variantId: null,
            name: untrackedProduct.name,
            price: 150,
            quantity: 1,
            lineSubtotal: 150,
          },
        ],
        subtotal: 650,
        discount: 0,
        deliveryFee: 0,
        taxAmount: 0,
        totalAmount: 650,
        deliveryType: 'pickup',
        phone: '9876540001',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'pending',
        orderStatus: 'Preparing',
        ...overrides,
      });
      createdIds.orders.push(String(order._id));
      return order;
    };

    // =========================================================================
    // 1. Customer Cancellation Eligibility, RBAC & Duplicate Prevention
    // =========================================================================
    const orderCancelTarget = await seedOrder({
      orderStatus: 'Preparing',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
    });

    // Cross-customer cancellation attempt rejected
    const crossCustCancel = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request`,
      'POST',
      customer2.token,
      { reason: 'Ordered by mistake' }
    );
    assert.equal(crossCustCancel.status, 403, 'Cross-customer cancellation request must return 403');

    // Short / invalid reason rejected
    const badReasonCancel = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request`,
      'POST',
      customer1.token,
      { reason: 'x' }
    );
    assert.equal(badReasonCancel.status, 400, 'Short cancellation reason must fail 400');

    // Eligible customer submits cancellation request
    const custCancelRes = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request`,
      'POST',
      customer1.token,
      { reason: 'Ordered by mistake', explanation: 'Picked wrong store pickup slot' }
    );
    assert.equal(custCancelRes.status, 201, `Expected 201, got ${JSON.stringify(custCancelRes.json)}`);
    assert.equal(custCancelRes.json.data.cancellationRequest.status, 'Requested');
    assert.equal(
      custCancelRes.json.data.orderStatus,
      'Preparing',
      'Customer submission must NOT overwrite orderStatus to Cancelled directly'
    );

    // Duplicate cancellation request rejected
    const dupCancelRes = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request`,
      'POST',
      customer1.token,
      { reason: 'Changed my mind' }
    );
    assert.equal(dupCancelRes.status, 409, 'Duplicate cancellation request must return 409');

    // Non-eligible order statuses cannot request cancellation
    const deliveredOrder = await seedOrder({ orderStatus: 'Completed', paymentStatus: 'paid', paymentMethod: 'upi' });
    const inTransitOrder = await seedOrder({ orderStatus: 'Out for Delivery', paymentStatus: 'paid', paymentMethod: 'upi' });
    for (const badOrder of [deliveredOrder, inTransitOrder]) {
      const ineligible = await requestJson(
        `/orders/${badOrder._id}/cancellation-request`,
        'POST',
        customer1.token,
        { reason: 'Delivery/pickup delay' }
      );
      assert.equal(ineligible.status, 400, `${badOrder.orderStatus} order must block cancellation request`);
    }

    // =========================================================================
    // 2. Merchant / Admin RBAC & Approval -> Single Stock Restore + Untracked Safe
    // =========================================================================
    // Other merchant and customer blocked from reviewing cancellation
    const unauthReviewCust = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request/review`,
      'POST',
      customer1.token,
      { action: 'approve' }
    );
    assert.equal(unauthReviewCust.status, 403, 'Customer cannot approve own cancellation');

    const unauthReviewMerc2 = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request/review`,
      'POST',
      merchant2.token,
      { action: 'approve' }
    );
    assert.equal(unauthReviewMerc2.status, 403, 'Other merchant cannot review cancellation');

    // Owning merchant approves cancellation -> stock restored cleanly ONCE, untracked untouched
    const approveCancelRes = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request/review`,
      'POST',
      merchant1.token,
      { action: 'approve' }
    );
    assert.equal(approveCancelRes.status, 200);
    assert.equal(approveCancelRes.json.data.cancellationRequest.status, 'Approved');
    assert.equal(approveCancelRes.json.data.orderStatus, 'Cancelled');
    assert.equal(approveCancelRes.json.data.paymentStatus, 'pending', 'Payment status must remain independent');
    assert.equal(approveCancelRes.json.data.inventoryRestored, true);

    const trackedAfterApprove = await Product.findById(trackedProduct._id).lean();
    assert.equal(trackedAfterApprove!.variants![0].stock, 8, 'Variant stock should increase 6 -> 8 once');
    assert.equal(trackedAfterApprove!.stock, 8, 'Parent aggregate stock should increase 6 -> 8 once');

    const untrackedAfterApprove = await Product.findById(untrackedProduct._id).lean();
    assert.equal(untrackedAfterApprove!.stock, 0, 'Untracked product stock must never be corrupted');

    // Duplicate retry on approve must be idempotent without double-restoring stock
    const retryApproveRes = await requestJson(
      `/orders/${orderCancelTarget._id}/cancellation-request/review`,
      'POST',
      merchant1.token,
      { action: 'approve' }
    );
    assert.equal(retryApproveRes.status, 200);
    assert.equal(retryApproveRes.json.idempotentReplay, true);
    const trackedAfterRetry = await Product.findById(trackedProduct._id).lean();
    assert.equal(trackedAfterRetry!.variants![0].stock, 8, 'Idempotent retry must NOT double-restore stock');

    // Verify InventoryMovement created exactly once for tracked product
    const cancelMovements = await InventoryMovement.find({
      orderId: String(orderCancelTarget._id),
      movementType: 'order_cancellation',
    });
    assert.equal(cancelMovements.length, 1, 'Expected 1 inventory restock movement for tracked item');

    // =========================================================================
    // 3. Cancellation Rejection & Concurrent Incompatible State Blocking
    // =========================================================================
    const orderRejectTarget = await seedOrder({ orderStatus: 'Accepted' });
    await requestJson(`/orders/${orderRejectTarget._id}/cancellation-request`, 'POST', customer1.token, {
      reason: 'Changed my mind',
    });

    // Reject without reason blocked
    const rejectNoReason = await requestJson(
      `/orders/${orderRejectTarget._id}/cancellation-request/review`,
      'POST',
      merchant1.token,
      { action: 'reject', reason: '' }
    );
    assert.equal(rejectNoReason.status, 400, 'Rejecting cancellation requires reason >= 3 chars');

    // Valid reject keeps order active
    const rejectCancelOk = await requestJson(
      `/orders/${orderRejectTarget._id}/cancellation-request/review`,
      'POST',
      merchant1.token,
      { action: 'reject', reason: 'Fresh items already packed for dispatch.' }
    );
    assert.equal(rejectCancelOk.status, 200);
    assert.equal(rejectCancelOk.json.data.cancellationRequest.status, 'Rejected');
    assert.equal(rejectCancelOk.json.data.orderStatus, 'Accepted', 'Rejected cancellation leaves order active');

    // Incompatible transition before approval (e.g. merchant moved order to Out for Delivery / Completed)
    const raceOrder = await seedOrder({ orderStatus: 'Preparing', deliveryType: 'delivery' });
    await requestJson(`/orders/${raceOrder._id}/cancellation-request`, 'POST', customer1.token, {
      reason: 'Delivery/pickup delay',
    });
    await Order.findByIdAndUpdate(raceOrder._id, { $set: { orderStatus: 'Out for Delivery' } });
    const raceApproveFail = await requestJson(
      `/orders/${raceOrder._id}/cancellation-request/review`,
      'POST',
      merchant1.token,
      { action: 'approve' }
    );
    assert.equal(raceApproveFail.status, 400, 'Approval must fail once order leaves Pending/Accepted/Preparing');
    assert.equal(raceApproveFail.json.code, 'INCOMPATIBLE_FULFILMENT_STATE');
    const raceOrderCheck = await Order.findById(raceOrder._id).lean();
    assert.equal(raceOrderCheck!.orderStatus, 'Out for Delivery');
    assert.notEqual(raceOrderCheck!.inventoryRestored, true);

    // =========================================================================
    // 4. Customer Refund Request Eligibility, Amounts & Duplicate Guards
    // =========================================================================
    // Unpaid cancelled order blocked
    const unpaidCancelled = await seedOrder({ orderStatus: 'Cancelled', paymentStatus: 'pending' });
    const unpaidRefundFail = await requestJson(
      `/orders/${unpaidCancelled._id}/refund-request`,
      'POST',
      customer1.token,
      { reason: 'Order cancelled after payment' }
    );
    assert.equal(unpaidRefundFail.status, 400, 'Unpaid orders must be ineligible for monetary refund requests');

    // Paid active order still Preparing blocked
    const paidActiveOrder = await seedOrder({ orderStatus: 'Preparing', paymentStatus: 'paid', paymentMethod: 'upi' });
    const activeRefundFail = await requestJson(
      `/orders/${paidActiveOrder._id}/refund-request`,
      'POST',
      customer1.token,
      { reason: 'Delayed beyond acceptable time' }
    );
    assert.equal(activeRefundFail.status, 400, 'Active Preparing orders cannot bypass cancellation for refund');

    // Paid Cancelled offline order (pay_at_store paid) -> tampering amount > totalAmount blocked
    const paidOfflineCancelled = await seedOrder({
      orderStatus: 'Cancelled',
      paymentMethod: 'pay_at_store',
      paymentStatus: 'paid',
      totalAmount: 650,
    });
    const overAmountFail = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request`,
      'POST',
      customer1.token,
      { reason: 'Order cancelled after payment', requestedAmount: 9999 }
    );
    assert.equal(overAmountFail.status, 400, 'Tampered refund amount > paid order total must be rejected');

    // Customer2 blocked
    const crossCustRefundFail = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request`,
      'POST',
      customer2.token,
      { reason: 'Order cancelled after payment' }
    );
    assert.equal(crossCustRefundFail.status, 403);

    // Valid full refund submission defaults & accepts
    const validOfflineRefundReq = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request`,
      'POST',
      customer1.token,
      { reason: 'Order cancelled after payment', explanation: 'Paid counter cash before store cancel' }
    );
    assert.equal(validOfflineRefundReq.status, 201);
    assert.equal(validOfflineRefundReq.json.data.refundRequest.status, 'Requested');
    assert.equal(validOfflineRefundReq.json.data.refundRequest.requestedAmount, 650);

    // Duplicate active refund request rejected
    const dupRefundFail = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request`,
      'POST',
      customer1.token,
      { reason: 'Duplicate payment' }
    );
    assert.equal(dupRefundFail.status, 409, 'Duplicate active refund request must return 409');

    // =========================================================================
    // 5. Refund Review Lifecycle (Requested -> Under Review -> Approved) & Settlement Verification
    // =========================================================================
    // Move to Under Review
    const underReviewRes = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request/review`,
      'POST',
      merchant1.token,
      { action: 'under_review', reason: 'Checking counter receipt log' }
    );
    assert.equal(underReviewRes.status, 200);
    assert.equal(underReviewRes.json.data.refundRequest.status, 'Under Review');

    // Cannot mark processed BEFORE Approved
    const earlyProcessFail = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request/process`,
      'POST',
      merchant1.token,
      { providerConfirmed: true, providerRefundReference: 'CASH-RCPT-101' }
    );
    assert.equal(earlyProcessFail.status, 400, 'Cannot mark Processed while only Under Review');

    // Approve refund -> MUST NOT mark Processed or set paymentStatus='refunded'
    const approveOfflineRefund = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request/review`,
      'POST',
      merchant1.token,
      { action: 'approve', reason: 'Verified cash receipt in drawer' }
    );
    assert.equal(approveOfflineRefund.status, 200);
    assert.equal(approveOfflineRefund.json.data.refundRequest.status, 'Approved');
    assert.equal(approveOfflineRefund.json.data.paymentStatus, 'paid', 'Approving refund MUST NOT mark paymentStatus refunded');
    assert.equal(approveOfflineRefund.json.data.refundedAmount || 0, 0, 'Approving refund MUST NOT increment refundedAmount yet');

    // Unverified offline settlement attempt (providerConfirmed missing) fails 400
    const unconfirmedProcess = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request/process`,
      'POST',
      merchant1.token,
      { providerConfirmed: false, providerRefundReference: 'CASH-RCPT-101' }
    );
    assert.equal(unconfirmedProcess.status, 400);

    // Verified offline settlement marks Processed + paymentStatus: 'refunded' cleanly
    const verifiedOfflineProcess = await requestJson(
      `/orders/${paidOfflineCancelled._id}/refund-request/process`,
      'POST',
      merchant1.token,
      { providerConfirmed: true, providerRefundReference: 'CASH-RCPT-101', reason: 'Paid in cash at counter' }
    );
    assert.equal(verifiedOfflineProcess.status, 200);
    assert.equal(verifiedOfflineProcess.json.data.refundRequest.status, 'Processed');
    assert.equal(verifiedOfflineProcess.json.data.refundRequest.providerRefundReference, 'CASH-RCPT-101');
    assert.equal(verifiedOfflineProcess.json.data.paymentStatus, 'refunded');
    assert.equal(verifiedOfflineProcess.json.data.refundedAmount, 650);
    assert.equal(verifiedOfflineProcess.json.data.totalAmount, 650, 'Historical totalAmount must remain preserved');

    // =========================================================================
    // 6. Refund Rejection & Resubmission + Online Gateway Webhook Verification
    // =========================================================================
    const paidOnlineCompleted = await seedOrder({
      orderStatus: 'Completed',
      paymentMethod: 'upi',
      paymentStatus: 'paid',
      paymentReference: `pay_${runId}_999`,
      totalAmount: 650,
    });

    // Reject flow requires reason; allows subsequent corrected refund request
    await requestJson(`/orders/${paidOnlineCompleted._id}/refund-request`, 'POST', customer1.token, {
      reason: 'Missing or wrong items',
      requestedAmount: 250,
    });
    const rejectRefundNoReason = await requestJson(
      `/orders/${paidOnlineCompleted._id}/refund-request/review`,
      'POST',
      admin1.token,
      { action: 'reject', reason: 'no' }
    );
    assert.equal(rejectRefundNoReason.status, 400);

    const rejectRefundOk = await requestJson(
      `/orders/${paidOnlineCompleted._id}/refund-request/review`,
      'POST',
      admin1.token,
      { action: 'reject', reason: 'Incorrect item amount selected; please submit item value only.' }
    );
    assert.equal(rejectRefundOk.status, 200);
    assert.equal(rejectRefundOk.json.data.refundRequest.status, 'Rejected');

    // Customer submits corrected partial refund request of ₹250 and admin approves it
    const resubmitRefund = await requestJson(
      `/orders/${paidOnlineCompleted._id}/refund-request`,
      'POST',
      customer1.token,
      { reason: 'Missing or wrong items', requestedAmount: 250 }
    );
    assert.equal(resubmitRefund.status, 201);
    assert.equal(resubmitRefund.json.data.refundRequest.requestedAmount, 250);

    const approveOnlinePartial = await requestJson(
      `/orders/${paidOnlineCompleted._id}/refund-request/review`,
      'POST',
      admin1.token,
      { action: 'approve' }
    );
    assert.equal(approveOnlinePartial.status, 200);
    assert.equal(approveOnlinePartial.json.data.refundRequest.status, 'Approved');

    // Manual /process override for online payment must FAIL without verified webhook confirmation!
    delete process.env.PAYMENT_GATEWAY_KEY;
    delete process.env.PAYMENT_WEBHOOK_SECRET;
    const manualOnlineFail = await requestJson(
      `/orders/${paidOnlineCompleted._id}/refund-request/process`,
      'POST',
      admin1.token,
      { providerConfirmed: true, providerRefundReference: 'FAKE-ADMIN-UTR' }
    );
    assert.equal(
      manualOnlineFail.status,
      503,
      'Online orders MUST NOT be manually marked Processed when no gateway confirmation exists'
    );

    // Configure gateway secrets and test HMAC-SHA256 webhook verification (invalid rejected, valid processed)
    process.env.PAYMENT_GATEWAY_KEY = 'test_gateway_key';
    process.env.PAYMENT_WEBHOOK_SECRET = 'test_webhook_secret_12345';

    const webhookEvent = {
      eventId: `evt_${runId}_001`,
      orderId: String(paidOnlineCompleted._id),
      status: 'refunded',
      amount: 250,
      currency: 'INR',
      transactionId: `rfnd_${runId}_001`,
      reason: 'Gateway confirmed partial refund settlement',
    };
    const rawWebhookPayload = JSON.stringify(webhookEvent);
    const validSig = crypto
      .createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update(rawWebhookPayload)
      .digest('hex');

    const badWebhookRes = await requestJson(
      '/orders/webhook/payment',
      'POST',
      null,
      webhookEvent,
      { 'x-payment-signature': 'invalid_forged_signature' }
    );
    assert.equal(badWebhookRes.status, 401, 'Forged payment refund webhook signature must be rejected');

    const validWebhookRes = await requestJson(
      '/orders/webhook/payment',
      'POST',
      null,
      webhookEvent,
      { 'x-payment-signature': validSig }
    );
    assert.equal(
      validWebhookRes.status,
      200,
      `Expected valid refund webhook to return 200, got ${JSON.stringify(validWebhookRes.json)}`
    );
    assert.equal(validWebhookRes.json.data.duplicate, false);
    assert.equal(validWebhookRes.json.data.order.refundRequest.status, 'Processed');
    assert.equal(validWebhookRes.json.data.order.refundRequest.processedBy, 'gateway_webhook');
    assert.equal(validWebhookRes.json.data.order.refundRequest.providerRefundReference, `rfnd_${runId}_001`);
    assert.equal(validWebhookRes.json.data.order.refundedAmount, 250);
    // Partial refund leaves remaining ₹400 paid unless full amount refunded
    assert.equal(validWebhookRes.json.data.order.paymentStatus, 'paid');

    // Duplicate webhook delivery must be safely ignored without double-refunding
    const duplicateWebhookRes = await requestJson(
      '/orders/webhook/payment',
      'POST',
      null,
      webhookEvent,
      { 'x-payment-signature': validSig }
    );
    assert.equal(duplicateWebhookRes.status, 200);
    assert.equal(duplicateWebhookRes.json.data.duplicate, true);
    assert.equal(duplicateWebhookRes.json.data.order.refundedAmount, 250);

    // Verify AuditLog and List endpoints expose request states accurately
    const myOrdersRes = await requestJson('/orders/my-orders?cancellationStatus=Approved', 'GET', customer1.token);
    assert.equal(myOrdersRes.status, 200);
    assert.ok(
      myOrdersRes.json.data.some((o: any) => o._id === String(orderCancelTarget._id) && o.cancellationRequest?.status === 'Approved'),
      'Customer my-orders should expose filtered cancellationRequest summaries'
    );

    const merchantOrdersRes = await requestJson('/orders/merchant?refundStatus=Processed', 'GET', merchant1.token);
    assert.equal(merchantOrdersRes.status, 200);
    assert.ok(
      merchantOrdersRes.json.data.some((o: any) => o._id === String(paidOfflineCancelled._id) && o.refundRequest?.status === 'Processed'),
      'Merchant orders endpoint should expose refundStatus filter & summaries'
    );

    const auditDocs = await AuditLog.find({ targetId: { $in: createdIds.orders } });
    assert.ok(auditDocs.length >= 6, 'Expected cancellation and refund actions in AuditLog');

    const adminOrdersRes = await requestJson('/admin/orders?refundStatus=Processed', 'GET', admin1.token);
    assert.equal(adminOrdersRes.status, 200);
    assert.ok(
      adminOrdersRes.json.data.some((o: any) => o._id === String(paidOnlineCompleted._id)),
      'Admin orders endpoint should support refundStatus filtering'
    );

    console.log('ALL CANCELLATION & REFUND REQUEST TESTS PASSED');
  } finally {
    if (origGatewayKey === undefined) delete process.env.PAYMENT_GATEWAY_KEY;
    else process.env.PAYMENT_GATEWAY_KEY = origGatewayKey;

    if (origWebhookSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = origWebhookSecret;

    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }

    if (createdIds.orders.length > 0) {
      await InventoryMovement.deleteMany({ orderId: { $in: createdIds.orders } });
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
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

runCancellationRefundTests().catch(err => {
  console.error('CANCELLATION & REFUND TEST FAILED:', err);
  process.exit(1);
});
