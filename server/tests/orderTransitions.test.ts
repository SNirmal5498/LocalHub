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
import orderRoutes from '../routes/order.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runTransitionTests() {
  const runId = `test-transitions-${Date.now()}`;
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
        phone: '9000000700',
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
    const customer = await makeUser('Customer One', 'customer');
    const admin = await makeUser('Admin One', 'admin');

    const biz1 = await Business.create({
      owner: String(merchant1.user._id),
      name: `${runId} Store 1`,
      slug: `${runId}-store-1`,
      category: 'Food & Bakery',
      phone: '9876543701',
      address: '10 Lifecycle St',
      city: 'Coimbatore',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(biz1._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'Lifecycle Item',
      price: 100,
      stock: 50,
      isAvailable: true,
    });
    createdIds.products.push(String(prod1._id));

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const ordersBase = `http://127.0.0.1:${port}/api/orders`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string,
      body?: Record<string, any>
    ) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${ordersBase}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      if (method === 'POST' && path === '' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const createOrder = async (deliveryType: 'pickup' | 'delivery') => {
      const res = await requestJson('', 'POST', customer.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType,
        deliveryAddress: deliveryType === 'delivery' ? { street: '55 Delivery Ave', city: 'Coimbatore' } : null,
        paymentMethod: deliveryType === 'delivery' ? 'cod' : 'pay_at_store',
        phone: '9000000700',
      });
      assert.equal(res.status, 201, `Failed creating order: ${res.body.message}`);
      return res.body.data;
    };

    const deliveryOrder = await createOrder('delivery');
    const pickupOrder = await createOrder('pickup');
    const cancelOrder = await createOrder('pickup');
    const rejectOrder = await createOrder('pickup');
    const concurrentOrder = await createOrder('pickup');

    // 1, 2, 3, 4 & 14. Delivery lifecycle: Pending -> Accepted -> Preparing -> Ready -> Out for Delivery -> Completed
    {
      const r1 = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Accepted',
        reason: 'Confirmed stock in kitchen',
      });
      assert.equal(r1.status, 200);
      assert.equal(r1.body.data.orderStatus, 'Accepted');
      console.log('PASS [1]: Valid Pending -> Accepted transition');

      const r2 = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Preparing',
      });
      assert.equal(r2.status, 200);
      assert.equal(r2.body.data.orderStatus, 'Preparing');
      console.log('PASS [2]: Valid Accepted -> Preparing transition');

      const r3 = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Ready',
      });
      assert.equal(r3.status, 200);
      assert.equal(r3.body.data.orderStatus, 'Ready');
      console.log('PASS [3]: Valid Preparing -> Ready transition');

      // Delivery order cannot skip Out for Delivery directly to Completed
      const skipOutForDelivery = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Completed',
      });
      assert.equal(skipOutForDelivery.status, 400);

      const r4 = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Out for Delivery',
        reason: 'Dispatched with local courier',
      });
      assert.equal(r4.status, 200);
      assert.equal(r4.body.data.orderStatus, 'Out for Delivery');
      console.log('PASS [4]: Valid delivery transition Ready -> Out for Delivery (and skipping blocked)');

      const r5 = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Completed',
      });
      assert.equal(r5.status, 200);
      assert.equal(r5.body.data.orderStatus, 'Completed');
      // Payment status must NOT automatically flip to paid on Completed!
      assert.equal(r5.body.data.paymentStatus, 'pending');

      // Verify full statusHistory audit trail
      const dbDelivery = await Order.findById(deliveryOrder._id);
      assert.equal(dbDelivery?.statusHistory?.length, 6);
      assert.deepEqual(
        dbDelivery?.statusHistory?.map((h: any) => h.newStatus),
        ['Pending', 'Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed']
      );
      assert.equal(dbDelivery?.statusHistory?.[1].previousStatus, 'Pending');
      assert.equal(dbDelivery?.statusHistory?.[1].actor, String(merchant1.user._id));
      assert.equal(dbDelivery?.statusHistory?.[1].reason, 'Confirmed stock in kitchen');
    }

    // 5. Valid pickup completion: Pending -> Accepted -> Preparing -> Ready -> Completed (with verified Pickup OTP; Out for Delivery blocked)
    {
      let pickupOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) pickupOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      for (const s of ['Accepted', 'Preparing', 'Ready']) {
        const res = await requestJson(`/${pickupOrder._id}/status`, 'PUT', merchant1.token, { status: s });
        assert.equal(res.status, 200);
      }

      const pickupOut = await requestJson(`/${pickupOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Out for Delivery',
      });
      assert.equal(pickupOut.status, 400);

      const pickupDone = await requestJson(`/${pickupOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Completed',
        otp: pickupOtp,
      });
      assert.equal(pickupDone.status, 200);
      assert.equal(pickupDone.body.data.orderStatus, 'Completed');
      assert.equal(pickupDone.body.data.paymentStatus, 'pending');
      console.log('PASS [5]: Valid pickup completion Ready -> Completed (Out for Delivery blocked for pickup)');
    }

    // 6. Invalid status transitions (Pending -> Ready, Accepted -> Accepted)
    {
      const skipRes = await requestJson(`/${rejectOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Ready',
      });
      assert.equal(skipRes.status, 400);
      assert.match(skipRes.body.message, /invalid status transition/i);

      const sameRes = await requestJson(`/${rejectOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Pending',
      });
      assert.equal(sameRes.status, 400);
      console.log('PASS [6]: Invalid stage-skip and same-status transitions rejected (400)');
    }

    // 7. Attempt to reopen a cancelled order
    {
      const cRes = await requestJson(`/${cancelOrder._id}/cancel`, 'POST', customer.token, {
        reason: 'Changed mind',
      });
      assert.equal(cRes.status, 200);
      assert.equal(cRes.body.data.orderStatus, 'Cancelled');

      for (const tok of [merchant1.token, admin.token]) {
        const reopen = await requestJson(`/${cancelOrder._id}/status`, 'PUT', tok, {
          status: 'Accepted',
        });
        assert.equal(reopen.status, 400);
      }
      console.log('PASS [7]: Cancelled order cannot be reopened (400)');
    }

    // 8. Attempt to reopen a rejected order
    {
      const rejRes = await requestJson(`/${rejectOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Rejected',
        reason: 'Out of ingredients',
      });
      assert.equal(rejRes.status, 200);
      assert.equal(rejRes.body.data.orderStatus, 'Rejected');

      for (const tok of [merchant1.token, admin.token]) {
        const reopen = await requestJson(`/${rejectOrder._id}/status`, 'PUT', tok, {
          status: 'Accepted',
        });
        assert.equal(reopen.status, 400);
      }
      console.log('PASS [8]: Rejected order cannot be reopened (400)');
    }

    // 9. Attempt to modify a completed order
    {
      for (const tok of [merchant1.token, admin.token]) {
        const mod = await requestJson(`/${pickupOrder._id}/status`, 'PUT', tok, {
          status: 'Preparing',
        });
        assert.equal(mod.status, 400);
      }
      console.log('PASS [9]: Completed order cannot be moved back to processing (400)');
    }

    // 10. Customer attempts merchant-only status update
    {
      const custRes = await requestJson(`/${concurrentOrder._id}/status`, 'PUT', customer.token, {
        status: 'Accepted',
      });
      assert.equal(custRes.status, 403);
      console.log('PASS [10]: Customer blocked (403) from merchant-only status update');
    }

    // 11. Merchant attempts another merchant's order update
    {
      const otherRes = await requestJson(`/${concurrentOrder._id}/status`, 'PUT', merchant2.token, {
        status: 'Accepted',
      });
      assert.equal(otherRes.status, 403);
      console.log('PASS [11]: Other merchant blocked (403) from updating order');
    }

    // 12. Unauthorized payment status modification & separate verified offline payment confirmation
    {
      // Cannot manipulate paymentStatus through /status
      const tamperStatus = await requestJson(`/${deliveryOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Completed',
        paymentStatus: 'paid',
      });
      assert.equal(tamperStatus.status, 400);

      // Customer and other merchant cannot confirm payment via /payment
      const custPay = await requestJson(`/${deliveryOrder._id}/payment`, 'PUT', customer.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(custPay.status, 403);

      const otherPay = await requestJson(`/${deliveryOrder._id}/payment`, 'PUT', merchant2.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(otherPay.status, 403);

      // Cannot confirm payment on cancelled order
      const cancelPay = await requestJson(`/${cancelOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(cancelPay.status, 400);

      // Owning merchant confirms verified COD payment via /payment
      const okPay = await requestJson(`/${deliveryOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(okPay.status, 200);
      assert.equal(okPay.body.data.paymentStatus, 'paid');
      console.log('PASS [12]: Payment status separated from order status; unauthorized modification blocked');
    }

    // 13. Two simultaneous status update requests -> 1 succeeds (200), 1 rejected (409 Conflict)
    {
      const [rA, rB] = await Promise.all([
        requestJson(`/${concurrentOrder._id}/status`, 'PUT', merchant1.token, {
          status: 'Accepted',
        }),
        requestJson(`/${concurrentOrder._id}/status`, 'PUT', merchant1.token, {
          status: 'Rejected',
          reason: 'Concurrent reject test',
        }),
      ]);
      const statuses = [rA.status, rB.status].sort((a, b) => a - b);
      assert.equal(statuses[0], 200, `Expected one 200, got ${JSON.stringify(statuses)}`);
      assert.ok(
        statuses[1] === 409 || statuses[1] === 400,
        `Expected concurrent loser to fail with 409 or 400, got ${JSON.stringify(statuses)}`
      );

      const dbConc = await Order.findById(concurrentOrder._id);
      assert.equal(dbConc?.statusHistory?.length, 2, 'Only 1 concurrent transition should be appended to statusHistory');
      console.log(`PASS [13]: Concurrent status updates -> [${statuses.join(', ')}], single statusHistory entry appended`);
    }

    // 14. Admin override requires admin role + reason and logs audit entry
    {
      const merchOverride = await requestJson(`/${concurrentOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Cancelled',
        adminOverride: true,
        reason: 'Trying override',
      });
      assert.equal(merchOverride.status, 403);

      const adminOverrideNoReason = await requestJson(`/${concurrentOrder._id}/status`, 'PUT', admin.token, {
        status: 'Cancelled',
        adminOverride: true,
      });
      assert.equal(adminOverrideNoReason.status, 400);

      const adminOverrideOk = await requestJson(`/${concurrentOrder._id}/status`, 'PUT', admin.token, {
        status: 'Cancelled',
        adminOverride: true,
        reason: 'Customer requested support cancellation',
      });
      assert.equal(adminOverrideOk.status, 200);
      const latestEntry = adminOverrideOk.body.data.statusHistory.slice(-1)[0];
      assert.match(latestEntry.reason, /^\[Admin Override\]/);
      assert.equal(latestEntry.actorRole, 'admin');
      console.log('PASS [14]: Controlled admin override logged in statusHistory; merchant override blocked');
    }

    console.log('\nALL 14 ORDER STATUS TRANSITION & PAYMENT INTEGRITY TESTS PASSED SUCCESSFULLY.');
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

runTransitionTests().catch(err => {
  console.error('TRANSITIONS SUITE FAILED:', err);
  process.exit(1);
});
