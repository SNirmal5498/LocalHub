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

async function runFulfillmentTests() {
  const runId = `test-fulfillment-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const owner = await User.create({
      name: 'Fulfillment Test Owner',
      email: `${runId}-owner@example.com`,
      phone: '9000000301',
      password: 'hashed-test-password',
      role: 'owner',
    });
    const customer = await User.create({
      name: 'Fulfillment Test Customer',
      email: `${runId}-cust@example.com`,
      phone: '9000000302',
      password: 'hashed-test-password',
      role: 'customer',
    });
    createdIds.users.push(String(owner._id), String(customer._id));

    const token = jwt.sign(
      { id: String(customer._id), email: customer.email, role: customer.role },
      getJwtSecret(),
      { expiresIn: '1h' }
    );

    const createBizAndProd = async (
      label: string,
      opts: { status?: 'active' | 'suspended'; pickupAvailable: boolean; deliveryAvailable: boolean }
    ) => {
      const biz = await Business.create({
        owner: String(owner._id),
        name: `${runId} ${label}`,
        slug: `${runId}-${label.toLowerCase().replace(/\s+/g, '-')}`,
        category: 'Food & Bakery',
        phone: '9876543210',
        address: '100 Market St',
        city: 'Coimbatore',
        status: opts.status || 'active',
        pickupAvailable: opts.pickupAvailable,
        deliveryAvailable: opts.deliveryAvailable,
      });
      const prod = await Product.create({
        business: String(biz._id),
        name: `${label} Product`,
        price: 100,
        stock: 10,
        isAvailable: true,
      });
      createdIds.businesses.push(String(biz._id));
      createdIds.products.push(String(prod._id));
      return { biz, prod };
    };

    const pickupOnly = await createBizAndProd('Pickup Only', {
      pickupAvailable: true,
      deliveryAvailable: false,
    });
    const deliveryOnly = await createBizAndProd('Delivery Only', {
      pickupAvailable: false,
      deliveryAvailable: true,
    });
    const bothSupported = await createBizAndProd('Both Supported', {
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    const neitherSupported = await createBizAndProd('Neither Supported', {
      pickupAvailable: false,
      deliveryAvailable: false,
    });
    const inactiveBiz = await createBizAndProd('Inactive Store', {
      status: 'suspended',
      pickupAvailable: true,
      deliveryAvailable: true,
    });

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/api/orders`;

    const postOrder = async (body: Record<string, any>) => {
      const res = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const validAddress = {
      street: '42 Main St',
      city: 'Coimbatore',
      state: 'TN',
      postalCode: '641001',
    };

    // 1 & 9. Pickup-only business: pickup without delivery address accepted (stock 10 -> 9)
    {
      const res = await postOrder({
        businessId: String(pickupOnly.biz._id),
        items: [{ productId: String(pickupOnly.prod._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000302',
      });
      assert.equal(res.status, 201, `Scenario 1/9 failed: ${res.body.message}`);
      assert.equal(res.body.data.deliveryType, 'pickup');
      assert.equal(res.body.data.deliveryAddress, null);
      assert.equal((await Product.findById(pickupOnly.prod._id))?.stock, 9);
      console.log('PASS [1 & 9]: Pickup-only business accepted pickup without delivery address (stock 10 -> 9)');
    }

    // 2 & 12. Pickup-only business: delivery rejected, stock unchanged (9)
    {
      const res = await postOrder({
        businessId: String(pickupOnly.biz._id),
        items: [{ productId: String(pickupOnly.prod._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: validAddress,
        phone: '9000000302',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /delivery is not available/i);
      assert.equal((await Product.findById(pickupOnly.prod._id))?.stock, 9);
      console.log('PASS [2 & 12]: Pickup-only business rejected delivery; stock unchanged (9)');
    }

    // 3. Delivery-only business: delivery accepted (stock 10 -> 8)
    {
      const res = await postOrder({
        businessId: String(deliveryOnly.biz._id),
        items: [{ productId: String(deliveryOnly.prod._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: validAddress,
        phone: '9000000302',
      });
      assert.equal(res.status, 201, `Scenario 3 failed: ${res.body.message}`);
      assert.equal(res.body.data.deliveryType, 'delivery');
      assert.equal(res.body.data.deliveryAddress.street, '42 Main St');
      assert.equal((await Product.findById(deliveryOnly.prod._id))?.stock, 8);
      console.log('PASS [3]: Delivery-only business accepted delivery (stock 10 -> 8)');
    }

    // 4 & 12. Delivery-only business: pickup rejected (explicit and omitted), stock unchanged (8)
    {
      const explicitPickup = await postOrder({
        businessId: String(deliveryOnly.biz._id),
        items: [{ productId: String(deliveryOnly.prod._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000302',
      });
      assert.equal(explicitPickup.status, 400);
      assert.match(explicitPickup.body.message, /pickup is not available/i);
      assert.equal((await Product.findById(deliveryOnly.prod._id))?.stock, 8);
      console.log('PASS [4 & 12]: Delivery-only business rejected pickup; stock unchanged (8)');
    }

    // 5. Business supporting both: both pickup and delivery accepted (stock 10 -> 9 -> 8)
    {
      const rPickup = await postOrder({
        businessId: String(bothSupported.biz._id),
        items: [{ productId: String(bothSupported.prod._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000302',
      });
      assert.equal(rPickup.status, 201);
      assert.equal(rPickup.body.data.deliveryType, 'pickup');

      const rDelivery = await postOrder({
        businessId: String(bothSupported.biz._id),
        items: [{ productId: String(bothSupported.prod._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: validAddress,
        phone: '9000000302',
      });
      assert.equal(rDelivery.status, 201);
      assert.equal(rDelivery.body.data.deliveryType, 'delivery');
      assert.equal((await Product.findById(bothSupported.prod._id))?.stock, 8);
      console.log('PASS [5]: Business supporting both accepted pickup and delivery (stock 10 -> 8)');
    }

    // 6. Business supporting neither: both pickup and delivery rejected, stock unchanged (10)
    {
      for (const mode of ['pickup', 'delivery']) {
        const res = await postOrder({
          businessId: String(neitherSupported.biz._id),
          items: [{ productId: String(neitherSupported.prod._id), quantity: 1 }],
          deliveryType: mode,
          deliveryAddress: mode === 'delivery' ? validAddress : null,
          phone: '9000000302',
        });
        assert.equal(res.status, 400);
        assert.match(res.body.message, /no fulfillment methods/i);
      }
      assert.equal((await Product.findById(neitherSupported.prod._id))?.stock, 10);
      console.log('PASS [6]: Business supporting neither rejected checkout; stock unchanged (10)');
    }

    // 7. Inactive business: checkout rejected, stock unchanged (10)
    {
      const res = await postOrder({
        businessId: String(inactiveBiz.biz._id),
        items: [{ productId: String(inactiveBiz.prod._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000302',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /inactive|unavailable/i);
      assert.equal((await Product.findById(inactiveBiz.prod._id))?.stock, 10);
      console.log('PASS [7]: Inactive business rejected checkout; stock unchanged (10)');
    }

    // 8. Delivery with missing/blank address: rejected, stock unchanged
    {
      for (const badAddr of [undefined, null, {}, { street: '   ' }, ['123 St']]) {
        const res = await postOrder({
          businessId: String(bothSupported.biz._id),
          items: [{ productId: String(bothSupported.prod._id), quantity: 1 }],
          deliveryType: 'delivery',
          deliveryAddress: badAddr,
          phone: '9000000302',
        });
        assert.equal(res.status, 400, `Expected 400 for deliveryAddress=${JSON.stringify(badAddr)}`);
        assert.match(res.body.message, /delivery address is required/i);
      }
      assert.equal((await Product.findById(bothSupported.prod._id))?.stock, 8);
      console.log('PASS [8]: Delivery with missing/invalid address rejected; stock unchanged (8)');
    }

    // 10. Invalid fulfilment type: rejected, stock unchanged
    {
      for (const badType of ['drone', 'express', '', null, 123]) {
        const res = await postOrder({
          businessId: String(bothSupported.biz._id),
          items: [{ productId: String(bothSupported.prod._id), quantity: 1 }],
          deliveryType: badType,
          phone: '9000000302',
        });
        assert.equal(res.status, 400, `Expected 400 for deliveryType=${JSON.stringify(badType)}`);
        assert.match(res.body.message, /invalid deliverytype/i);
      }
      assert.equal((await Product.findById(bothSupported.prod._id))?.stock, 8);
      console.log('PASS [10]: Invalid fulfilment types rejected; stock unchanged (8)');
    }

    // 11. Manipulated frontend delivery charge & spoofed availability flags: ignored / rejected
    {
      const spoofedChargeRes = await postOrder({
        businessId: String(deliveryOnly.biz._id),
        items: [{ productId: String(deliveryOnly.prod._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: validAddress,
        deliveryFee: -50,
        deliveryCharge: -100,
        fulfillmentFee: 999,
        phone: '9000000302',
      });
      assert.equal(spoofedChargeRes.status, 201);
      assert.equal(spoofedChargeRes.body.data.subtotal, 200);
      assert.equal(spoofedChargeRes.body.data.totalAmount, 200);

      const spoofedAvailRes = await postOrder({
        businessId: String(pickupOnly.biz._id),
        items: [{ productId: String(pickupOnly.prod._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: validAddress,
        deliveryAvailable: true,
        pickupAvailable: true,
        phone: '9000000302',
      });
      assert.equal(spoofedAvailRes.status, 400);
      assert.equal((await Product.findById(pickupOnly.prod._id))?.stock, 9);
      console.log('PASS [11]: Manipulated delivery charges ignored (total=200) and spoofed availability rejected');
    }

    console.log('\nALL 12 FULFILLMENT SCENARIOS PASSED SUCCESSFULLY.');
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

runFulfillmentTests().catch(err => {
  console.error('FULFILLMENT SUITE FAILED:', err);
  process.exit(1);
});
