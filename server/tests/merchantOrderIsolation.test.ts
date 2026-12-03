import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import notificationRoutes from '../routes/notification.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runMerchantIsolationTests() {
  const runId = `test-merchant-iso-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9000000500',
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

    const merchantA = await makeUser('Merchant A', 'owner');
    const merchantB = await makeUser('Merchant B', 'owner');
    const customer = await makeUser('Buyer One', 'customer');
    const admin = await makeUser('Super Admin', 'admin');

    const createBiz = async (ownerId: string, label: string) => {
      const biz = await Business.create({
        owner: ownerId,
        name: `${runId} ${label}`,
        slug: `${runId}-${label.toLowerCase().replace(/\s+/g, '-')}`,
        category: 'Food & Bakery',
        phone: '9876543500',
        address: `100 ${label} St`,
        city: 'Coimbatore',
        status: 'active',
      });
      const prod = await Product.create({
        business: String(biz._id),
        name: `${label} Item`,
        price: 150,
        stock: 20,
        isAvailable: true,
      });
      createdIds.businesses.push(String(biz._id));
      createdIds.products.push(String(prod._id));
      return { biz, prod };
    };

    // Merchant A owns TWO businesses; Merchant B owns ONE business
    const bizA1 = await createBiz(String(merchantA.user._id), 'Biz A1');
    const bizA2 = await createBiz(String(merchantA.user._id), 'Biz A2');
    const bizB = await createBiz(String(merchantB.user._id), 'Biz B');

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);
    app.use('/api/analytics', analyticsRoutes);
    app.use('/api/notifications', notificationRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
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
      const json = await res.json();
      if (method === 'POST' && path === '/orders' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // Place orders in Biz A1, Biz A2, and Biz B (with distinct customer phone/address for leak checks)
    const orderA1 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizA1.biz._id),
        items: [{ productId: String(bizA1.prod._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: 'A1 Secret Lane', city: 'Coimbatore' },
        phone: '9111111111',
      })
    ).body.data;
    const orderA2 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizA2.biz._id),
        items: [{ productId: String(bizA2.prod._id), quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9222222222',
      })
    ).body.data;
    const orderB = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizB.biz._id),
        items: [{ productId: String(bizB.prod._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: 'B Private Avenue 999', city: 'Chennai' },
        phone: '9333333333',
      })
    ).body.data;

    assert.ok(orderA1?._id && orderA2?._id && orderB?._id, 'All 3 baseline orders must be created');

    // 1 & 6. Merchant A lists their own orders (single business + multi-business /orders/merchant)
    {
      const mAAll = await requestJson('/orders/merchant', 'GET', merchantA.token);
      assert.equal(mAAll.status, 200);
      const idsA = mAAll.body.data.map((o: any) => String(o._id));
      assert.equal(idsA.length, 2, 'Merchant A should see exactly 2 orders across Biz A1 and Biz A2');
      assert.ok(idsA.includes(String(orderA1._id)) && idsA.includes(String(orderA2._id)));
      assert.ok(!idsA.includes(String(orderB._id)), 'Merchant A must NOT see Merchant B order');

      const mABiz1 = await requestJson(`/orders/business/${bizA1.biz._id}`, 'GET', merchantA.token);
      assert.equal(mABiz1.status, 200);
      assert.equal(mABiz1.body.data.length, 1);
      assert.equal(String(mABiz1.body.data[0]._id), String(orderA1._id));

      const mAFiltered = await requestJson(`/orders/merchant?businessId=${bizA2.biz._id}`, 'GET', merchantA.token);
      assert.equal(mAFiltered.status, 200);
      assert.equal(mAFiltered.body.data.length, 1);
      assert.equal(String(mAFiltered.body.data[0]._id), String(orderA2._id));
      console.log('PASS [1 & 6]: Merchant A sees orders from both Biz A1 & Biz A2 only');
    }

    // 2. Merchant B lists their own orders
    {
      const mBAll = await requestJson('/orders/merchant', 'GET', merchantB.token);
      assert.equal(mBAll.status, 200);
      assert.equal(mBAll.body.data.length, 1);
      assert.equal(String(mBAll.body.data[0]._id), String(orderB._id));

      const mBBiz = await requestJson(`/orders/business/${bizB.biz._id}`, 'GET', merchantB.token);
      assert.equal(mBBiz.status, 200);
      assert.equal(mBBiz.body.data.length, 1);
      assert.equal(String(mBBiz.body.data[0]._id), String(orderB._id));
      console.log('PASS [2]: Merchant B sees only Biz B order');
    }

    // 3 & 5. Merchant A cannot view Merchant B's order or customer information
    {
      const detailRes = await requestJson(`/orders/${orderB._id}`, 'GET', merchantA.token);
      assert.equal(detailRes.status, 403);
      assert.equal(detailRes.body.data, undefined);

      const listBizB = await requestJson(`/orders/business/${bizB.biz._id}`, 'GET', merchantA.token);
      assert.equal(listBizB.status, 403);
      assert.equal(listBizB.body.data, undefined);

      const queryBizB = await requestJson(`/orders/merchant?businessId=${bizB.biz._id}`, 'GET', merchantA.token);
      assert.equal(queryBizB.status, 403);
      assert.equal(queryBizB.body.data, undefined);

      // Verify zero leakage of Merchant B customer phone/address in any Merchant A response
      const mAAll = await requestJson('/orders/merchant', 'GET', merchantA.token);
      const serialized = JSON.stringify(mAAll.body);
      assert.ok(!serialized.includes('9333333333'), 'Merchant B customer phone must not appear');
      assert.ok(!serialized.includes('B Private Avenue 999'), 'Merchant B customer address must not appear');
      console.log('PASS [3 & 5]: Merchant A blocked from Merchant B orders and customer info (403, zero leakage)');
    }

    // 4. Merchant A cannot update Merchant B's order
    {
      const updRes = await requestJson(`/orders/${orderB._id}/status`, 'PUT', merchantA.token, {
        status: 'Accepted',
        businessId: String(bizA1.biz._id),
      });
      assert.equal(updRes.status, 403);
      assert.equal((await Order.findById(orderB._id))?.orderStatus, 'Pending');
      console.log('PASS [4]: Merchant A blocked (403) from updating Merchant B order');
    }

    // 7. Customer cannot use merchant-only endpoints
    {
      for (const [path, method, body] of [
        ['/orders/merchant', 'GET', undefined],
        [`/orders/business/${bizA1.biz._id}`, 'GET', undefined],
        [`/orders/${orderA1._id}/status`, 'PUT', { status: 'Accepted' }],
        [`/analytics/business/${bizA1.biz._id}`, 'GET', undefined],
      ] as Array<[string, string, Record<string, any> | undefined]>) {
        const res = await requestJson(path, method, customer.token, body);
        assert.equal(res.status, 403, `Expected 403 for customer calling ${method} ${path}`);
      }
      console.log('PASS [7]: Customer blocked (403) from all merchant-only endpoints');
    }

    // 8. Unauthenticated user cannot access merchant orders or analytics
    {
      for (const [path, method, body] of [
        ['/orders/merchant', 'GET', undefined],
        [`/orders/business/${bizA1.biz._id}`, 'GET', undefined],
        [`/orders/${orderA1._id}`, 'GET', undefined],
        [`/orders/${orderA1._id}/status`, 'PUT', { status: 'Accepted' }],
        [`/analytics/business/${bizA1.biz._id}`, 'GET', undefined],
        ['/notifications', 'GET', undefined],
      ] as Array<[string, string, Record<string, any> | undefined]>) {
        const res = await requestJson(path, method, undefined, body);
        assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${path}`);
      }
      console.log('PASS [8]: Unauthenticated requests rejected with 401');
    }

    // 9. Admin retains authorized platform-wide access, while merchants are blocked from admin endpoints
    {
      const adminList = await requestJson('/admin/orders', 'GET', admin.token);
      assert.equal(adminList.status, 200);
      const adminOrderIds = adminList.body.data.map((o: any) => String(o._id));
      assert.ok(
        adminOrderIds.includes(String(orderA1._id)) &&
          adminOrderIds.includes(String(orderA2._id)) &&
          adminOrderIds.includes(String(orderB._id))
      );

      const adminMerchEndpoint = await requestJson('/orders/merchant', 'GET', admin.token);
      assert.equal(adminMerchEndpoint.status, 200);

      const adminDetailB = await requestJson(`/orders/${orderB._id}`, 'GET', admin.token);
      assert.equal(adminDetailB.status, 200);

      const merchantAdminAttempt = await requestJson('/admin/orders', 'GET', merchantA.token);
      assert.equal(merchantAdminAttempt.status, 403);
      console.log('PASS [9]: Admin retains platform-wide access; merchants blocked from admin routes (403)');
    }

    // 10. Manipulating order IDs or business IDs does not bypass authorization
    {
      const fakeBizId = new mongoose.Types.ObjectId().toString();
      const missingBiz = await requestJson(`/orders/business/${fakeBizId}`, 'GET', merchantA.token);
      assert.equal(missingBiz.status, 404);

      const fakeOrderId = new mongoose.Types.ObjectId().toString();
      const missingOrder = await requestJson(`/orders/${fakeOrderId}`, 'GET', merchantA.token);
      assert.equal(missingOrder.status, 404);

      const spoofedQuery = await requestJson(
        `/orders/merchant?businessId=${bizB.biz._id}`,
        'GET',
        merchantA.token
      );
      assert.equal(spoofedQuery.status, 403);
      console.log('PASS [10]: Manipulated orderId/businessId queries rejected without bypass');
    }

    // 11. Merchant analytics & notifications return only their own business data
    {
      const anaA1 = await requestJson(`/analytics/business/${bizA1.biz._id}`, 'GET', merchantA.token);
      assert.equal(anaA1.status, 200);
      assert.equal(anaA1.body.data.summary.totalOrders, 1);

      const anaBByA = await requestJson(`/analytics/business/${bizB.biz._id}`, 'GET', merchantA.token);
      assert.equal(anaBByA.status, 403);

      const notifA = await requestJson('/notifications', 'GET', merchantA.token);
      assert.equal(notifA.status, 200);
      const notifARelated = notifA.body.data.map((n: any) => String(n.relatedId));
      assert.ok(!notifARelated.includes(String(orderB._id)), 'Merchant A must not receive Merchant B order notifications');

      const notifB = await requestJson('/notifications', 'GET', merchantB.token);
      assert.equal(notifB.status, 200);
      const notifBRelated = notifB.body.data.map((n: any) => String(n.relatedId));
      assert.ok(notifBRelated.includes(String(orderB._id)));
      assert.ok(!notifBRelated.includes(String(orderA1._id)));
      console.log('PASS [11]: Merchant analytics & notifications strictly isolated per owning merchant');
    }

    // 12. Existing legitimate merchant order workflow continues to work
    {
      for (const nextStatus of ['Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed']) {
        const res = await requestJson(`/orders/${orderA1._id}/status`, 'PUT', merchantA.token, {
          status: nextStatus,
        });
        assert.equal(res.status, 200, `Expected 200 for ${nextStatus}: ${res.body.message}`);
        assert.equal(res.body.data.orderStatus, nextStatus);
      }
      const anaAfter = await requestJson(`/analytics/business/${bizA1.biz._id}`, 'GET', merchantA.token);
      assert.equal(anaAfter.body.data.summary.completedOrdersCount, 1);
      assert.equal(anaAfter.body.data.summary.totalRevenue, 150);
      console.log('PASS [12]: Legitimate merchant workflow & revenue analytics verified');
    }

    console.log('\nALL 12 MERCHANT ORDER ISOLATION TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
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
      await mongoose.disconnect();
    }
  }
}

runMerchantIsolationTests().catch(err => {
  console.error('MERCHANT ISOLATION SUITE FAILED:', err);
  process.exit(1);
});
