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
import orderRoutes from '../routes/order.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runAuthorizationTests() {
  const runId = `test-authz-${Date.now()}`;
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
        phone: '9000000400',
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

    const merchant1 = await makeUser('Merchant One', 'owner');
    const merchant2 = await makeUser('Merchant Two', 'owner');
    const customer1 = await makeUser('Customer One', 'customer');
    const customer2 = await makeUser('Customer Two', 'customer');
    const adminUser = await makeUser('Platform Admin', 'admin');

    const biz1 = await Business.create({
      owner: String(merchant1.user._id),
      name: `${runId} Merchant 1 Store`,
      slug: `${runId}-m1-store`,
      category: 'Food & Bakery',
      phone: '9876543401',
      address: '10 Merchant Rd',
      city: 'Coimbatore',
      status: 'active',
    });
    const biz2 = await Business.create({
      owner: String(merchant2.user._id),
      name: `${runId} Merchant 2 Store`,
      slug: `${runId}-m2-store`,
      category: 'Tech & Repairs',
      phone: '9876543402',
      address: '20 Other Rd',
      city: 'Coimbatore',
      status: 'active',
    });
    createdIds.businesses.push(String(biz1._id), String(biz2._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'AuthZ Test Item',
      price: 100,
      stock: 50,
      isAvailable: true,
    });
    createdIds.products.push(String(prod1._id));

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const ordersBase = `http://127.0.0.1:${port}/api/orders`;
    const adminBase = `http://127.0.0.1:${port}/api/admin`;

    const requestJson = async (
      url: string,
      method: string,
      token?: string,
      body?: Record<string, any>
    ) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (method === 'POST' && url === ordersBase && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const createCustomer1Order = async (deliveryType: 'pickup' | 'delivery' = 'pickup') => {
      const res = await requestJson(ordersBase, 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType,
        deliveryAddress: deliveryType === 'delivery' ? { street: '123 Road' } : null,
        phone: '9000000400',
      });
      assert.equal(res.status, 201, `Failed to create test order: ${res.body.message}`);
      return res.body.data;
    };

    const orderMain = await createCustomer1Order('pickup');
    const orderCancelTarget = await createCustomer1Order('pickup');

    // 1 & 12. Merchant updates an order belonging to their own business (full workflow Pending -> Accepted -> Preparing -> Ready -> Completed)
    {
      let capturedPickupOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) capturedPickupOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      for (const nextStatus of ['Accepted', 'Preparing', 'Ready', 'Completed']) {
        const res = await requestJson(
          `${ordersBase}/${orderMain._id}/status`,
          'PUT',
          merchant1.token,
          nextStatus === 'Completed' ? { status: nextStatus, otp: capturedPickupOtp } : { status: nextStatus }
        );
        assert.equal(res.status, 200, `Expected 200 for ${nextStatus}, got ${res.status}: ${res.body.message}`);
        assert.equal(res.body.data.orderStatus, nextStatus);
      }
      const completedOrder = await Order.findById(orderMain._id);
      assert.equal(completedOrder?.orderStatus, 'Completed');
      assert.equal(completedOrder?.paymentStatus, 'pending');
      console.log('PASS [1 & 12]: Owning merchant progressed order Pending -> Accepted -> Preparing -> Ready -> Completed (paymentStatus kept pending)');
    }

    // 2. Merchant attempts to update another merchant's order (including spoofed businessId/merchantId)
    {
      const res = await requestJson(
        `${ordersBase}/${orderCancelTarget._id}/status`,
        'PUT',
        merchant2.token,
        {
          status: 'Accepted',
          businessId: String(biz2._id),
          merchantId: String(merchant2.user._id),
        }
      );
      assert.equal(res.status, 403);
      assert.match(res.body.message, /do not own|forbidden/i);

      // Also verify merchant2 cannot view merchant1's order via GET /:id or GET /business/:id
      const getRes = await requestJson(`${ordersBase}/${orderCancelTarget._id}`, 'GET', merchant2.token);
      assert.equal(getRes.status, 403);
      const bizOrdersRes = await requestJson(`${ordersBase}/business/${biz1._id}`, 'GET', merchant2.token);
      assert.equal(bizOrdersRes.status, 403);
      console.log('PASS [2]: Other merchant blocked (403) from updating or viewing another business order');
    }

    // 3. Customer attempts to update internal order status via PUT /:id/status
    {
      for (const attemptedStatus of ['Accepted', 'Completed', 'Cancelled']) {
        const res = await requestJson(
          `${ordersBase}/${orderCancelTarget._id}/status`,
          'PUT',
          customer1.token,
          { status: attemptedStatus }
        );
        assert.equal(res.status, 403, `Expected 403 for customer status update=${attemptedStatus}`);
      }
      const unchanged = await Order.findById(orderCancelTarget._id);
      assert.equal(unchanged?.orderStatus, 'Pending');
      console.log('PASS [3]: Customer blocked (403) from directly updating order status via PUT /:id/status');
    }

    // 4. Customer accesses another customer's order (GET and cancel)
    {
      const getOther = await requestJson(`${ordersBase}/${orderCancelTarget._id}`, 'GET', customer2.token);
      assert.equal(getOther.status, 403);

      const cancelOther = await requestJson(`${ordersBase}/${orderCancelTarget._id}/cancel`, 'POST', customer2.token);
      assert.equal(cancelOther.status, 403);

      const getOwn = await requestJson(`${ordersBase}/${orderCancelTarget._id}`, 'GET', customer1.token);
      assert.equal(getOwn.status, 200);
      console.log('PASS [4]: Customer blocked (403) from accessing/cancelling another customer order; own order accessible (200)');
    }

    // 5. Admin accesses an order & admin-only route blocked for non-admins
    {
      const adminGet = await requestJson(`${ordersBase}/${orderCancelTarget._id}`, 'GET', adminUser.token);
      assert.equal(adminGet.status, 200);
      assert.equal(adminGet.body.data._id, orderCancelTarget._id);

      const adminList = await requestJson(`${adminBase}/orders`, 'GET', adminUser.token);
      assert.equal(adminList.status, 200);

      const custAdmin = await requestJson(`${adminBase}/orders`, 'GET', customer1.token);
      assert.equal(custAdmin.status, 403);
      const merchAdmin = await requestJson(`${adminBase}/orders`, 'GET', merchant1.token);
      assert.equal(merchAdmin.status, 403);
      console.log('PASS [5]: Admin accessed orders (200); customer/merchant blocked from admin endpoints (403)');
    }

    // 6. Unauthenticated user attempts an update / view / cancel
    {
      const unauthStatus = await requestJson(`${ordersBase}/${orderCancelTarget._id}/status`, 'PUT', undefined, {
        status: 'Accepted',
      });
      assert.equal(unauthStatus.status, 401);

      const unauthCancel = await requestJson(`${ordersBase}/${orderCancelTarget._id}/cancel`, 'POST');
      assert.equal(unauthCancel.status, 401);

      const unauthGet = await requestJson(`${ordersBase}/${orderCancelTarget._id}`, 'GET');
      assert.equal(unauthGet.status, 401);
      console.log('PASS [6]: Unauthenticated requests rejected with 401');
    }

    // 7. Invalid / non-existent order ID
    {
      const missingId = new mongoose.Types.ObjectId().toString();
      const missingStatus = await requestJson(`${ordersBase}/${missingId}/status`, 'PUT', merchant1.token, {
        status: 'Accepted',
      });
      assert.equal(missingStatus.status, 404);

      const missingGet = await requestJson(`${ordersBase}/${missingId}`, 'GET', customer1.token);
      assert.equal(missingGet.status, 404);
      console.log('PASS [7]: Non-existent order ID returns 404');
    }

    // 8. Invalid order status
    {
      const invalidStatus = await requestJson(
        `${ordersBase}/${orderCancelTarget._id}/status`,
        'PUT',
        merchant1.token,
        { status: 'ShippedViaRocket' }
      );
      assert.equal(invalidStatus.status, 400);
      assert.match(invalidStatus.body.message, /invalid status/i);
      console.log('PASS [8]: Invalid order status value rejected (400)');
    }

    // 9. Invalid status transitions (Pending -> Completed directly, Pending -> Preparing directly, Pickup -> Out for Delivery)
    {
      const jumpComplete = await requestJson(
        `${ordersBase}/${orderCancelTarget._id}/status`,
        'PUT',
        merchant1.token,
        { status: 'Completed' }
      );
      assert.equal(jumpComplete.status, 400);
      assert.match(jumpComplete.body.message, /invalid status transition/i);

      const jumpPrep = await requestJson(
        `${ordersBase}/${orderCancelTarget._id}/status`,
        'PUT',
        merchant1.token,
        { status: 'Preparing' }
      );
      assert.equal(jumpPrep.status, 400);

      // Reopen completed orderMain -> rejected (400)
      const reopenCompleted = await requestJson(
        `${ordersBase}/${orderMain._id}/status`,
        'PUT',
        merchant1.token,
        { status: 'Preparing' }
      );
      assert.equal(reopenCompleted.status, 400);
      console.log('PASS [9]: Invalid status transitions rejected (400)');
    }

    // 10. Customer cancels Pending order via authorized endpoint, then Cancelled order cannot be reopened
    {
      const cancelRes = await requestJson(
        `${ordersBase}/${orderCancelTarget._id}/cancel`,
        'POST',
        customer1.token
      );
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.body.data.orderStatus, 'Cancelled');

      // Re-cancelling or merchant/admin attempting to reopen Cancelled -> rejected (400)
      const recancel = await requestJson(
        `${ordersBase}/${orderCancelTarget._id}/cancel`,
        'POST',
        customer1.token
      );
      assert.equal(recancel.status, 400);

      for (const roleToken of [merchant1.token, adminUser.token]) {
        const reopen = await requestJson(
          `${ordersBase}/${orderCancelTarget._id}/status`,
          'PUT',
          roleToken,
          { status: 'Accepted' }
        );
        assert.equal(reopen.status, 400);
        assert.match(reopen.body.message, /invalid status transition/i);
      }
      assert.equal((await Order.findById(orderCancelTarget._id))?.orderStatus, 'Cancelled');
      console.log('PASS [10]: Cancelled order cannot be reopened by merchant or admin (400)');
    }

    // 11. Payment status cannot be manipulated through the status API
    {
      const orderPayTest = await createCustomer1Order('delivery');
      const tamperPay = await requestJson(
        `${ordersBase}/${orderPayTest._id}/status`,
        'PUT',
        merchant1.token,
        { status: 'Accepted', paymentStatus: 'paid' }
      );
      assert.equal(tamperPay.status, 400);
      assert.match(tamperPay.body.message, /payment status cannot be modified/i);

      const dbOrder = await Order.findById(orderPayTest._id);
      assert.equal(dbOrder?.orderStatus, 'Pending');
      assert.equal(dbOrder?.paymentStatus, 'pending');
      console.log('PASS [11]: Payment status manipulation via status API blocked (400), paymentStatus stays pending');
    }

    console.log('\nALL 12 AUTHORIZATION & STATUS TRANSITION TESTS PASSED SUCCESSFULLY.');
  } finally {
    setEmailTransportForTesting(null);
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

runAuthorizationTests().catch(err => {
  console.error('AUTHORIZATION SUITE FAILED:', err);
  process.exit(1);
});
