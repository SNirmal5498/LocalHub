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

async function runOwnershipTests() {
  const runId = `test-ownership-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const owner1 = await User.create({
      name: 'Owner One',
      email: `${runId}-owner1@example.com`,
      phone: '9000000201',
      password: 'hashed-test-password',
      role: 'owner',
    });
    const owner2 = await User.create({
      name: 'Owner Two',
      email: `${runId}-owner2@example.com`,
      phone: '9000000202',
      password: 'hashed-test-password',
      role: 'owner',
    });
    const customer = await User.create({
      name: 'Ownership Customer',
      email: `${runId}-cust@example.com`,
      phone: '9000000203',
      password: 'hashed-test-password',
      role: 'customer',
    });
    createdIds.users.push(String(owner1._id), String(owner2._id), String(customer._id));

    const token = jwt.sign(
      { id: String(customer._id), email: customer.email, role: customer.role },
      getJwtSecret(),
      { expiresIn: '1h' }
    );

    const bizA = await Business.create({
      owner: String(owner1._id),
      name: `${runId} Active Store A`,
      slug: `${runId}-store-a`,
      category: 'Food & Bakery',
      phone: '9876543201',
      address: '10 Alpha Rd',
      city: 'Coimbatore',
      status: 'active',
    });
    const bizB = await Business.create({
      owner: String(owner2._id),
      name: `${runId} Active Store B`,
      slug: `${runId}-store-b`,
      category: 'Tech & Repairs',
      phone: '9876543202',
      address: '20 Beta Rd',
      city: 'Coimbatore',
      status: 'active',
    });
    const bizSuspended = await Business.create({
      owner: String(owner2._id),
      name: `${runId} Suspended Store C`,
      slug: `${runId}-store-c`,
      category: 'Apparel & Boutique',
      phone: '9876543203',
      address: '30 Gamma Rd',
      city: 'Coimbatore',
      status: 'suspended',
    });
    const bizPending = await Business.create({
      owner: String(owner2._id),
      name: `${runId} Pending Store D`,
      slug: `${runId}-store-d`,
      category: 'Home & Crafts',
      phone: '9876543204',
      address: '40 Delta Rd',
      city: 'Coimbatore',
      status: 'pending',
    });
    createdIds.businesses.push(
      String(bizA._id),
      String(bizB._id),
      String(bizSuspended._id),
      String(bizPending._id)
    );

    const prodA = await Product.create({
      business: String(bizA._id),
      name: 'Store A Pastry',
      price: 80,
      stock: 10,
      isAvailable: true,
    });
    const prodB = await Product.create({
      business: String(bizB._id),
      name: 'Store B Charger',
      price: 250,
      stock: 10,
      isAvailable: true,
    });
    const prodSuspended = await Product.create({
      business: String(bizSuspended._id),
      name: 'Suspended Store Scarf',
      price: 150,
      stock: 5,
      isAvailable: true,
    });
    const prodPending = await Product.create({
      business: String(bizPending._id),
      name: 'Pending Store Vase',
      price: 300,
      stock: 5,
      isAvailable: true,
    });
    createdIds.products.push(
      String(prodA._id),
      String(prodB._id),
      String(prodSuspended._id),
      String(prodPending._id)
    );

    // Insert raw unassociated/orphan products directly in collection to test missing business association
    const orphanBlankId = new mongoose.Types.ObjectId().toString();
    const orphanNullId = new mongoose.Types.ObjectId().toString();
    await Product.collection.insertMany([
      {
        _id: orphanBlankId as any,
        business: '   ',
        name: 'Orphan Blank Business Product',
        price: 50,
        stock: 5,
        isAvailable: true,
      },
      {
        _id: orphanNullId as any,
        business: null as any,
        name: 'Orphan Null Business Product',
        price: 50,
        stock: 5,
        isAvailable: true,
      },
    ]);
    createdIds.products.push(orphanBlankId, orphanNullId);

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

    // 1. Valid business ID with its own products
    {
      const res = await postOrder({
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${res.body.message}`);
      assert.equal(res.body.data.business, String(bizA._id));
      assert.equal(res.body.data.businessName, bizA.name);
      assert.equal(res.body.data.items[0].product, String(prodA._id));
      assert.equal((await Product.findById(prodA._id))?.stock, 8);
      console.log('PASS [1]: Valid business with its own product ordered (stock 10 -> 8)');
    }

    // 2. Valid business ID with another business's product (including spoofed item businessId)
    {
      const res = await postOrder({
        businessId: String(bizA._id),
        items: [
          {
            productId: String(prodB._id),
            businessId: String(bizA._id),
            business: String(bizA._id),
            quantity: 1,
          },
        ],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /does not belong to the selected business/i);
      assert.equal((await Product.findById(prodB._id))?.stock, 10);
      console.log('PASS [2]: Rejected another business product despite spoofed item businessId');
    }

    // 3. Non-existent product ID
    {
      const res = await postOrder({
        businessId: String(bizA._id),
        items: [{ productId: new mongoose.Types.ObjectId().toString(), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /does not exist/i);
      console.log('PASS [3]: Rejected non-existent product ID');
    }

    // 4. Invalid / non-existent business IDs
    {
      const notFoundRes = await postOrder({
        businessId: new mongoose.Types.ObjectId().toString(),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(notFoundRes.status, 404);
      assert.match(notFoundRes.body.message, /business not found/i);

      for (const badBiz of ['', '   ', null, 12345]) {
        const badRes = await postOrder({
          businessId: badBiz,
          items: [{ productId: String(prodA._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9000000203',
        });
        assert.equal(badRes.status, 400, `Expected 400 for businessId=${JSON.stringify(badBiz)}`);
      }
      assert.equal((await Product.findById(prodA._id))?.stock, 8);
      console.log('PASS [4]: Rejected invalid and non-existent business IDs without changing stock');
    }

    // 5. Products without a valid business association
    {
      for (const orphanId of [orphanBlankId, orphanNullId]) {
        const res = await postOrder({
          businessId: String(bizA._id),
          items: [{ productId: orphanId, quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9000000203',
        });
        assert.equal(res.status, 400);
        assert.match(res.body.message, /valid business association/i);
      }
      console.log('PASS [5]: Rejected orphan products missing a valid business association');
    }

    // 6. Mixed-business orders (A then B, and B then A)
    {
      const resAB = await postOrder({
        businessId: String(bizA._id),
        items: [
          { productId: String(prodA._id), quantity: 2 },
          { productId: String(prodB._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(resAB.status, 400);
      assert.match(resAB.body.message, /does not belong to the selected business/i);

      const resBA = await postOrder({
        businessId: String(bizB._id),
        items: [
          { productId: String(prodA._id), quantity: 1 },
          { productId: String(prodB._id), quantity: 2 },
        ],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(resBA.status, 400);
      assert.match(resBA.body.message, /does not belong to the selected business/i);

      assert.equal((await Product.findById(prodA._id))?.stock, 8);
      assert.equal((await Product.findById(prodB._id))?.stock, 10);
      console.log('PASS [6]: Rejected mixed-business orders with zero inventory deduction');
    }

    // 7. Inactive / suspended / pending businesses and their products
    {
      const suspRes = await postOrder({
        businessId: String(bizSuspended._id),
        items: [{ productId: String(prodSuspended._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(suspRes.status, 400);
      assert.match(suspRes.body.message, /inactive|unavailable/i);

      const pendRes = await postOrder({
        businessId: String(bizPending._id),
        items: [{ productId: String(prodPending._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(pendRes.status, 400);
      assert.match(pendRes.body.message, /inactive|unavailable/i);

      // Also verify suspended business's product cannot be ordered through an active business
      const crossSuspRes = await postOrder({
        businessId: String(bizA._id),
        items: [{ productId: String(prodSuspended._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000203',
      });
      assert.equal(crossSuspRes.status, 400);
      assert.match(crossSuspRes.body.message, /does not belong to the selected business/i);

      assert.equal((await Product.findById(prodSuspended._id))?.stock, 5);
      assert.equal((await Product.findById(prodPending._id))?.stock, 5);
      console.log('PASS [7]: Rejected suspended and pending business orders and cross-business bypass');
    }

    console.log('\nALL PRODUCT-BUSINESS OWNERSHIP TESTS PASSED SUCCESSFULLY.');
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

runOwnershipTests().catch(err => {
  console.error('OWNERSHIP SUITE FAILED:', err);
  process.exit(1);
});
