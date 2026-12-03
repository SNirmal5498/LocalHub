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
import { isOnlineGatewayConfigured } from '../services/payment.service.js';

async function runPaymentProtectionTests() {
  const runId = `test-payment-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    assert.equal(isOnlineGatewayConfigured(), false, 'No online gateway should be configured by default');

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9000000800',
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
      name: `${runId} Store`,
      slug: `${runId}-store`,
      category: 'Food & Bakery',
      phone: '9876543801',
      address: '10 Payment Ave',
      city: 'Coimbatore',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(biz1._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'Payment Test Item',
      price: 120,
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

    // 3. Frontend cannot directly set paymentStatus='paid' or unsupported online method during order creation
    {
      const spoofedCreate = await requestJson('', 'POST', customer.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        phone: '9000000800',
      });
      assert.equal(spoofedCreate.status, 400);
      assert.match(spoofedCreate.body.message, /protected payment field/i);

      const unsupportedOnline = await requestJson('', 'POST', customer.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9000000800',
      });
      assert.equal(unsupportedOnline.status, 400);
      assert.match(unsupportedOnline.body.message, /unsupported payment method/i);
      console.log('PASS [3a]: Order creation rejected client-supplied paymentStatus and unsupported online method');
    }

    const pickupOrder = (
      await requestJson('', 'POST', customer.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9000000800',
      })
    ).body.data;
    assert.equal(pickupOrder.paymentStatus, 'pending');
    assert.equal(pickupOrder.paymentHistory.length, 1);

    const codOrder = (
      await requestJson('', 'POST', customer.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '22 COD Street', city: 'Coimbatore' },
        paymentMethod: 'cod',
        phone: '9000000800',
      })
    ).body.data;
    assert.equal(codOrder.paymentStatus, 'pending');

    // 1, 2, 3b, 10, 14. Accepting and completing Pay at Store order does NOT mark it paid; status endpoint blocks payment fields
    {
      const acc = await requestJson(`/${pickupOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Accepted',
      });
      assert.equal(acc.status, 200);
      assert.equal(acc.body.data.paymentStatus, 'pending');

      const tamperStatus = await requestJson(`/${pickupOrder._id}/status`, 'PUT', merchant1.token, {
        status: 'Preparing',
        paymentStatus: 'paid',
      });
      assert.equal(tamperStatus.status, 400);

      for (const s of ['Preparing', 'Ready', 'Completed']) {
        const res = await requestJson(`/${pickupOrder._id}/status`, 'PUT', merchant1.token, { status: s });
        assert.equal(res.status, 200);
        assert.equal(res.body.data.paymentStatus, 'pending');
      }
      console.log('PASS [1, 2, 3b, 10, 14]: Pay at Store remained pending through Accepted -> Completed');
    }

    // 4. Merchant cannot falsely confirm an online payment
    {
      const onlineOrderId = new mongoose.Types.ObjectId().toString();
      await Order.create({
        _id: onlineOrderId,
        orderNumber: `LH-ONL-${Date.now().toString(36).toUpperCase()}`,
        customer: String(customer.user._id),
        customerName: customer.user.name,
        business: String(biz1._id),
        businessName: biz1.name,
        items: [{ product: String(prod1._id), name: prod1.name, price: 120, quantity: 1 }],
        subtotal: 120,
        discount: 0,
        totalAmount: 120,
        deliveryType: 'pickup',
        phone: '9000000800',
        paymentMethod: 'online',
        paymentStatus: 'pending',
        orderStatus: 'Accepted',
      });
      createdIds.orders.push(onlineOrderId);

      const res = await requestJson(`/${onlineOrderId}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /offline payment methods/i);
      assert.equal((await Order.findById(onlineOrderId))?.paymentStatus, 'pending');
      console.log('PASS [4]: Merchant blocked (400) from manually confirming an online payment');
    }

    // 5. Customer and unrelated merchant cannot confirm payment
    {
      const custPay = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', customer.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(custPay.status, 403);

      const otherMerchPay = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', merchant2.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(otherMerchPay.status, 403);
      assert.equal((await Order.findById(pickupOrder._id))?.paymentStatus, 'pending');
      console.log('PASS [5]: Customer and other merchant blocked (403) from confirming payment');
    }

    // 6. Invalid payment confirmation rejected (missing confirmed:true, invalid target, cancelled order)
    {
      const missingConfirmed = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
      });
      assert.equal(missingConfirmed.status, 400);

      const badTarget = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'pending',
      });
      assert.equal(badTarget.status, 400);

      const webhookDisabled = await requestJson('/webhook/payment', 'POST', undefined, {
        eventId: 'evt_spoof',
        orderId: pickupOrder._id,
        status: 'paid',
      });
      assert.equal(webhookDisabled.status, 503);
      console.log('PASS [6]: Invalid payment confirmations (400) and unconfigured webhook (503) rejected');
    }

    // 7, 10, 11. Verified offline confirmation works for Pay at Store and COD, records audit metadata, and blocks duplicates
    {
      const payStoreRes = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: 'COUNTER-RCPT-01',
        reason: 'Received UPI/Cash at counter',
      });
      assert.equal(payStoreRes.status, 200);
      assert.equal(payStoreRes.body.data.paymentStatus, 'paid');
      assert.equal(payStoreRes.body.data.paymentConfirmedBy, String(merchant1.user._id));
      assert.equal(payStoreRes.body.data.paymentReference, 'COUNTER-RCPT-01');
      assert.equal(payStoreRes.body.data.paymentHistory.length, 2);

      // Duplicate confirmation rejected
      const dupPay = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(dupPay.status, 400);
      assert.match(dupPay.body.message, /already been confirmed/i);

      // COD stays pending until Out for Delivery + authorized collection confirmation
      for (const s of ['Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed']) {
        const res = await requestJson(`/${codOrder._id}/status`, 'PUT', merchant1.token, { status: s });
        assert.equal(res.status, 200);
        assert.equal(res.body.data.paymentStatus, 'pending');
      }
      const codConfirm = await requestJson(`/${codOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'paid',
        confirmed: true,
        reference: 'COD-DRIVER-88',
      });
      assert.equal(codConfirm.status, 200);
      assert.equal(codConfirm.body.data.paymentStatus, 'paid');
      console.log('PASS [7, 10, 11]: Pay at Store and COD confirmed via authorized workflow; duplicates blocked');
    }

    // 9. Failed payment remains unpaid and cannot be silently marked paid
    {
      const failOrder = (
        await requestJson('', 'POST', customer.token, {
          businessId: String(biz1._id),
          items: [{ productId: String(prod1._id), quantity: 1 }],
          deliveryType: 'delivery',
          deliveryAddress: { street: '99 Retry Rd', city: 'Coimbatore' },
          paymentMethod: 'cod',
          phone: '9000000800',
        })
      ).body.data;

      const markFailed = await requestJson(`/${failOrder._id}/payment`, 'PUT', merchant1.token, {
        paymentStatus: 'failed',
        reason: 'Customer refused COD payment on arrival',
      });
      assert.equal(markFailed.status, 200);
      assert.equal(markFailed.body.data.paymentStatus, 'failed');

      const reviveToPaid = await requestJson(`/${failOrder._id}/payment`, 'PUT', admin.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(reviveToPaid.status, 400);
      assert.match(reviveToPaid.body.message, /cannot mark a failed payment as paid/i);
      assert.equal((await Order.findById(failOrder._id))?.paymentStatus, 'failed');
      console.log('PASS [9]: Failed payment remains failed and cannot be silently marked paid');
    }

    // 12. Refunded payment cannot be silently marked paid
    {
      const refundRes = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', admin.token, {
        paymentStatus: 'refunded',
        reason: 'Customer returned damaged pastry',
        reference: 'REFUND-001',
      });
      assert.equal(refundRes.status, 200);
      assert.equal(refundRes.body.data.paymentStatus, 'refunded');

      const rePaid = await requestJson(`/${pickupOrder._id}/payment`, 'PUT', admin.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(rePaid.status, 400);
      assert.match(rePaid.body.message, /cannot mark a refunded payment as paid/i);
      assert.equal((await Order.findById(pickupOrder._id))?.paymentStatus, 'refunded');
      console.log('PASS [12]: Refunded payment cannot be silently marked paid');
    }

    console.log('\nALL EXECUTABLE PAYMENT PROTECTION TESTS PASSED SUCCESSFULLY.');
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

runPaymentProtectionTests().catch(err => {
  console.error('PAYMENT PROTECTION SUITE FAILED:', err);
  process.exit(1);
});
