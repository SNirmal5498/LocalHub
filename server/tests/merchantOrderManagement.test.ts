import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  InventoryMovement,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import notificationRoutes from '../routes/notification.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runMerchantOrderManagementTests() {
  const runId = `MOM-${Date.now()}`;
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
      Notification.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9400000001',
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

    const [merchantA, merchantB, cust1, cust2] = await Promise.all([
      makeUser('Order Merchant A', 'owner'),
      makeUser('Order Merchant B', 'owner'),
      makeUser('Order Buyer One', 'customer'),
      makeUser('Order Buyer Two', 'customer'),
    ]);

    const [bizA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Corner Bakery`,
        slug: `${runId.toLowerCase()}-corner-bakery`,
        category: 'Food & Bakery',
        phone: '9411111111',
        address: '10 Bakery St',
        city: 'Bengaluru',
        state: 'KA',
        status: 'active',
        isActive: true,
        isDeleted: false,
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Rival Store`,
        slug: `${runId.toLowerCase()}-rival-store`,
        category: 'Grocery',
        phone: '9422222222',
        address: '20 Rival Ave',
        city: 'Bengaluru',
        state: 'KA',
        status: 'active',
        isActive: true,
        isDeleted: false,
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id));

    const prodA = await Product.create({
      business: String(bizA._id),
      name: `${runId} Brioche Loaf`,
      price: 250,
      discountPrice: 200,
      stock: 20,
      sku: `${runId}-BRL-01`,
      images: ['https://example.com/brioche.jpg'],
      isAvailable: true,
    });
    const prodB = await Product.create({
      business: String(bizB._id),
      name: `${runId} Olive Oil`,
      price: 600,
      stock: 15,
      sku: `${runId}-OIL-01`,
      isAvailable: true,
    });
    createdIds.products.push(String(prodA._id), String(prodB._id));

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/notifications', notificationRoutes);

    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server!.once('listening', () => resolve()));
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
      token?: string,
      body?: Record<string, any>
    ) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (method === 'POST' && path === '/orders' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // Place 4 test orders across Biz A and Biz B
    const oPickupRes = await requestJson('/orders', 'POST', cust1.token, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodA._id), quantity: 2 }],
      deliveryType: 'pickup',
      phone: '9400001001',
      notes: 'Pack separately please',
    });
    assert.equal(oPickupRes.status, 201);
    const oPickup = oPickupRes.body.data; // 400 INR, Pending

    const oDeliveryRes = await requestJson('/orders', 'POST', cust1.token, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodA._id), quantity: 5 }],
      deliveryType: 'delivery',
      deliveryAddress: { street: '88 Garden Rd', city: 'Bengaluru', state: 'KA', postalCode: '560001' },
      paymentMethod: 'cod',
      phone: '9400001002',
    });
    assert.equal(oDeliveryRes.status, 201);
    const oDelivery = oDeliveryRes.body.data; // 1000 INR, Pending

    const oRejectRes = await requestJson('/orders', 'POST', cust2.token, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodA._id), quantity: 3 }],
      deliveryType: 'pickup',
      phone: '9400001003',
    });
    assert.equal(oRejectRes.status, 201);
    const oReject = oRejectRes.body.data; // 600 INR, Pending

    const oOtherMerchantRes = await requestJson('/orders', 'POST', cust2.token, {
      businessId: String(bizB._id),
      items: [{ productId: String(prodB._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9499999999',
    });
    assert.equal(oOtherMerchantRes.status, 201);
    const oOther = oOtherMerchantRes.body.data;

    // Checkout deducted 2 + 5 + 3 = 10 from prodA (20 -> 10)
    const prodAfterCheckout = await Product.findById(prodA._id).lean();
    assert.equal(prodAfterCheckout!.stock, 10);

    // 1 & 2. Cross-merchant isolation + ID tampering protection
    {
      const listB = await requestJson(`/orders/business/${bizA._id}`, 'GET', merchantB.token);
      assert.equal(listB.status, 403);
      const getOther = await requestJson(`/orders/${oOther._id}`, 'GET', merchantA.token);
      assert.equal(getOther.status, 403);
      const acceptOther = await requestJson(`/orders/${oOther._id}/accept`, 'POST', merchantA.token, {
        businessId: String(bizA._id),
      });
      assert.equal(acceptOther.status, 403);
      const rejectOther = await requestJson(`/orders/${oOther._id}/reject`, 'POST', merchantA.token, {
        reason: 'Cross merchant hijack',
      });
      assert.equal(rejectOther.status, 403);

      const listA = await requestJson(`/orders/business/${bizA._id}`, 'GET', merchantA.token);
      assert.equal(listA.status, 200);
      assert.equal(listA.body.data.length, 3);
      assert.equal(listA.body.summaryCounts.totalOrders, 3);
      assert.equal(listA.body.summaryCounts.newOrders, 3);
      assert.ok(!JSON.stringify(listA.body).includes(oOther.orderNumber));
    }

    // 14. Customer cannot invoke any merchant order actions
    {
      for (const [path, method, body] of [
        ['/orders/merchant', 'GET', undefined],
        [`/orders/business/${bizA._id}`, 'GET', undefined],
        [`/orders/${oPickup._id}/accept`, 'POST', undefined],
        [`/orders/${oReject._id}/reject`, 'POST', { reason: 'Customer tamper' }],
        [`/orders/${oPickup._id}/progress`, 'POST', { note: 'Customer progress tamper' }],
        [`/orders/${oPickup._id}/status`, 'PUT', { status: 'Accepted' }],
        [`/orders/${oPickup._id}/payment`, 'PUT', { paymentStatus: 'paid', confirmed: true }],
      ] as Array<[string, string, any]>) {
        const res = await requestJson(path, method, cust1.token, body);
        assert.equal(res.status, 403, `Expected 403 for customer calling ${method} ${path}`);
      }
      // Customer 2 also cannot inspect Customer 1's order
      assert.equal((await requestJson(`/orders/${oPickup._id}`, 'GET', cust2.token)).status, 403);
    }

    // 4 & 10. Accepting eligible order transitions Pending -> Accepted without double-deducting inventory
    {
      const accRes = await requestJson(`/orders/${oPickup._id}/accept`, 'POST', merchantA.token, {
        reason: 'Received & queued for oven',
      });
      assert.equal(accRes.status, 200);
      assert.equal(accRes.body.data.orderStatus, 'Accepted');
      assert.equal(accRes.body.data.statusHistory.length, 2);
      assert.equal(accRes.body.data.statusHistory[1].reason, 'Received & queued for oven');

      // Stock MUST remain 10 (never deducted twice on accept!)
      const prodAfterAccept = await Product.findById(prodA._id).lean();
      assert.equal(prodAfterAccept!.stock, 10);

      // Accepting again fails cleanly
      const accAgain = await requestJson(`/orders/${oPickup._id}/accept`, 'POST', merchantA.token);
      assert.equal(accAgain.status, 400);
    }

    // 5 & 11. Rejecting eligible order requires reason >= 3 chars, restores stock once, keeps paymentStatus pending
    {
      const rejectNoReason = await requestJson(`/orders/${oReject._id}/reject`, 'POST', merchantA.token, {});
      assert.equal(rejectNoReason.status, 400);

      const rejectBlankStatus = await requestJson(`/orders/${oReject._id}/status`, 'PUT', merchantA.token, {
        status: 'Rejected',
        reason: '  ',
      });
      assert.equal(rejectBlankStatus.status, 400);

      const rejectOk = await requestJson(`/orders/${oReject._id}/reject`, 'POST', merchantA.token, {
        reason: 'Fresh sourdough starter exhausted',
      });
      assert.equal(rejectOk.status, 200);
      assert.equal(rejectOk.body.data.orderStatus, 'Rejected');
      assert.equal(rejectOk.body.data.paymentStatus, 'pending', 'Rejected pending order must NOT be falsely refunded');
      assert.equal(rejectOk.body.data.inventoryRestored, true);

      // Stock restored 10 + 3 = 13 ONCE
      const prodAfterReject = await Product.findById(prodA._id).lean();
      assert.equal(prodAfterReject!.stock, 13);

      // Re-rejecting or reopening fails (stock stays 13)
      const dupReject = await requestJson(`/orders/${oReject._id}/reject`, 'POST', merchantA.token, {
        reason: 'Double restock attempt',
      });
      assert.equal(dupReject.status, 400);
      assert.equal((await Product.findById(prodA._id).lean())!.stock, 13);

      // Rejection cannot apply to already Accepted orders
      const rejectAccepted = await requestJson(`/orders/${oPickup._id}/reject`, 'POST', merchantA.token, {
        reason: 'Too late',
      });
      assert.equal(rejectAccepted.status, 400);
    }

    // 6, 7, 8, 9 & 12. Pickup & Delivery fulfillment progression, progress note, skip guard, payment protection, and immutable snapshots
    {
      // Skip Pending -> Ready blocked on oDelivery
      const skipRes = await requestJson(`/orders/${oDelivery._id}/status`, 'PUT', merchantA.token, {
        status: 'Ready',
      });
      assert.equal(skipRes.status, 400);

      // Pickup workflow: Accepted -> Preparing -> Ready -> Out for Delivery (blocked!) -> Completed
      await requestJson(`/orders/${oPickup._id}/status`, 'PUT', merchantA.token, { status: 'Preparing' });
      const progPickup = await requestJson(`/orders/${oPickup._id}/progress`, 'POST', merchantA.token, {
        note: 'Sealed in paper bag #4',
      });
      assert.equal(progPickup.status, 200);
      assert.equal(progPickup.body.data.statusHistory.slice(-1)[0].reason, 'Sealed in paper bag #4');

      let pickupOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) pickupOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      await requestJson(`/orders/${oPickup._id}/status`, 'PUT', merchantA.token, { status: 'Ready' });
      const pickupOutInvalid = await requestJson(`/orders/${oPickup._id}/status`, 'PUT', merchantA.token, {
        status: 'Out for Delivery',
      });
      assert.equal(pickupOutInvalid.status, 400);

      const completePickup = await requestJson(`/orders/${oPickup._id}/status`, 'PUT', merchantA.token, {
        status: 'Completed',
        otp: pickupOtp,
      });
      assert.equal(completePickup.status, 200);
      assert.equal(completePickup.body.data.paymentStatus, 'pending', 'Completion must not mark unpaid order paid');

      // Progress note blocked on Completed terminal order
      const progTerminal = await requestJson(`/orders/${oPickup._id}/progress`, 'POST', merchantA.token, {
        note: 'Too late update',
      });
      assert.equal(progTerminal.status, 400);

      // Unpaid order cannot be marked refunded
      const fakeRefund = await requestJson(`/orders/${oPickup._id}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'refunded',
        reason: 'False refund on unpaid order',
      });
      assert.equal(fakeRefund.status, 400);

      // Delivery workflow: Accept -> Preparing -> Ready -> Out for Delivery -> Completed + offline COD confirmation
      assert.equal((await requestJson(`/orders/${oDelivery._id}/accept`, 'POST', merchantA.token)).status, 200);
      assert.equal((await requestJson(`/orders/${oDelivery._id}/status`, 'PUT', merchantA.token, { status: 'Preparing' })).status, 200);
      assert.equal((await requestJson(`/orders/${oDelivery._id}/status`, 'PUT', merchantA.token, { status: 'Ready' })).status, 200);

      // Delivery cannot skip Out for Delivery
      assert.equal(
        (await requestJson(`/orders/${oDelivery._id}/status`, 'PUT', merchantA.token, { status: 'Completed' })).status,
        400
      );

      assert.equal(
        (
          await requestJson(`/orders/${oDelivery._id}/status`, 'PUT', merchantA.token, {
            status: 'Out for Delivery',
            reason: 'With courier Arun',
          })
        ).status,
        200
      );
      assert.equal(
        (await requestJson(`/orders/${oDelivery._id}/status`, 'PUT', merchantA.token, { status: 'Completed' })).status,
        200
      );

      // Payment confirmed separately via verified offline /payment flow
      const codPaidRes = await requestJson(`/orders/${oDelivery._id}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: 'COD-901',
      });
      assert.equal(codPaidRes.status, 200);
      assert.equal(codPaidRes.body.data.paymentStatus, 'paid');

      // Historical snapshot check: edit prodA name/price/sku and confirm existing orders remain untouched
      await requestJson(`/products/${prodA._id}`, 'PUT', merchantA.token, {
        name: `${runId} Brioche Renamed`,
        price: 999,
        discountPrice: null,
        sku: `${runId}-BRL-NEW`,
      });
      const histPickup = (await requestJson(`/orders/${oPickup._id}`, 'GET', merchantA.token)).body.data;
      assert.equal(histPickup.items[0].name, `${runId} Brioche Loaf`);
      assert.equal(histPickup.items[0].price, 200);
      assert.equal(histPickup.items[0].sku, `${runId}-BRL-01`);
    }

    // 3. Summary counts, search, filters, date range, sorting, and pagination
    {
      const todayStr = new Date().toISOString().slice(0, 10);
      const searchPhone = await requestJson(
        `/orders/business/${bizA._id}?q=9400001002`,
        'GET',
        merchantA.token
      );
      assert.equal(searchPhone.status, 200);
      assert.equal(searchPhone.body.data.length, 1);
      assert.equal(searchPhone.body.data[0]._id, oDelivery._id);

      const filterPaidDelivery = await requestJson(
        `/orders/business/${bizA._id}?status=Completed&paymentStatus=paid&deliveryType=delivery&dateFrom=${todayStr}&dateTo=${todayStr}`,
        'GET',
        merchantA.token
      );
      assert.equal(filterPaidDelivery.status, 200);
      assert.equal(filterPaidDelivery.body.data.length, 1);
      assert.equal(filterPaidDelivery.body.data[0]._id, oDelivery._id);

      const sortedByValue = await requestJson(
        `/orders/business/${bizA._id}?sort=amount_desc&page=1&limit=2`,
        'GET',
        merchantA.token
      );
      assert.equal(sortedByValue.status, 200);
      assert.equal(sortedByValue.body.data.length, 2);
      assert.equal(sortedByValue.body.data[0].totalAmount, 1000);
      assert.equal(sortedByValue.body.data[1].totalAmount, 600);
      assert.equal(sortedByValue.body.pagination.total, 3);
      assert.equal(sortedByValue.body.pagination.totalPages, 2);
      assert.equal(sortedByValue.body.summaryCounts.totalOrders, 3);
      assert.equal(sortedByValue.body.summaryCounts.completedOrders, 2);
      assert.equal(sortedByValue.body.summaryCounts.rejectedOrders, 1);
      assert.equal(sortedByValue.body.summaryCounts.newOrders, 0);

      // Invalid filter params rejected cleanly with 400
      assert.equal(
        (await requestJson(`/orders/business/${bizA._id}?paymentStatus=hacked`, 'GET', merchantA.token)).status,
        400
      );
      assert.equal(
        (await requestJson(`/orders/business/${bizA._id}?dateFrom=2099-01-01&dateTo=2020-01-01`, 'GET', merchantA.token)).status,
        400
      );
    }

    // 13 & 15. Customer order history, detail & notifications reflect merchant actions; single-merchant checkout preserved
    {
      const myOrdersCust1 = await requestJson('/orders/my-orders', 'GET', cust1.token);
      assert.equal(myOrdersCust1.status, 200);
      assert.equal(myOrdersCust1.body.data.length, 2);
      assert.ok(myOrdersCust1.body.data.every((o: any) => o.orderStatus === 'Completed'));

      const rejDetailCust2 = await requestJson(`/orders/${oReject._id}`, 'GET', cust2.token);
      assert.equal(rejDetailCust2.status, 200);
      assert.equal(rejDetailCust2.body.data.orderStatus, 'Rejected');
      assert.equal(rejDetailCust2.body.data.statusHistory.slice(-1)[0].reason, 'Fresh sourdough starter exhausted');

      const custNotifs = await requestJson('/notifications', 'GET', cust2.token);
      assert.equal(custNotifs.status, 200);
      assert.ok(
        custNotifs.body.data.some((n: any) => String(n.message || '').includes('Fresh sourdough starter exhausted'))
      );

      // Single-merchant-per-order rule remains enforced at checkout
      const mixedOrderAttempt = await requestJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodA._id), quantity: 1 },
          { productId: String(prodB._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9400001001',
      });
      assert.equal(mixedOrderAttempt.status, 400);
    }

    console.log('ALL MERCHANT ORDER MANAGEMENT TESTS PASSED!');
  } finally {
    setEmailTransportForTesting(null);
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await InventoryMovement.deleteMany({ product: { $in: createdIds.products } });
      await Notification.deleteMany({
        $or: [
          { user: { $in: createdIds.users } },
          { relatedId: { $in: createdIds.orders } },
        ],
      });
      await Order.deleteMany({ _id: { $in: createdIds.orders } });
      await Product.deleteMany({ _id: { $in: createdIds.products } });
      await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      await User.deleteMany({ _id: { $in: createdIds.users } });
      await mongoose.disconnect();
    }
  }
}

runMerchantOrderManagementTests().catch(err => {
  console.error('Merchant order management test suite failed:', err);
  process.exit(1);
});
