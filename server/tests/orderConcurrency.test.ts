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
  Offer,
  Order,
  Product,
  User,
  connectMongo,
  supportsMongoTransactions,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import orderRoutes from '../routes/order.routes.js';
import { createOrderWithInventory } from '../services/order.service.js';

async function runConcurrencySuite() {
  const runId = `test-concurrency-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    offers: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    const txSupported = await supportsMongoTransactions();
    console.log(`[Setup] MongoDB connected. Transaction support: ${txSupported}`);

    const owner = await User.create({
      name: 'Concurrency Test Owner',
      email: `${runId}-owner@example.com`,
      phone: '9000000001',
      password: 'hashed-test-password',
      role: 'owner',
    });
    createdIds.users.push(String(owner._id));

    const customerTokens: string[] = [];
    for (let i = 1; i <= 3; i++) {
      const cust = await User.create({
        name: `Concurrency Customer ${i}`,
        email: `${runId}-cust-${i}@example.com`,
        phone: `900000001${i}`,
        password: 'hashed-test-password',
        role: 'customer',
      });
      createdIds.users.push(String(cust._id));
      customerTokens.push(
        jwt.sign(
          { id: String(cust._id), email: cust.email, role: cust.role },
          getJwtSecret(),
          { expiresIn: '1h' }
        )
      );
    }

    const business = await Business.create({
      owner: String(owner._id),
      name: `${runId} Store`,
      slug: `${runId}-store`,
      category: 'Food & Bakery',
      phone: '9876543210',
      address: '42 Concurrency Ave',
      city: 'Coimbatore',
      status: 'active',
    });
    createdIds.businesses.push(String(business._id));

    const offer = await Offer.create({
      business: String(business._id),
      title: '10% Off',
      discountType: 'percentage',
      discountValue: 10,
      couponCode: 'SAVE10',
      minimumOrder: 50,
      isActive: true,
    });
    createdIds.offers.push(String(offer._id));

    const createTestProduct = async (name: string, stock: number, price = 100) => {
      const prod = await Product.create({
        business: String(business._id),
        name,
        price,
        stock,
        isAvailable: true,
      });
      createdIds.products.push(String(prod._id));
      return prod;
    };

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/api/orders`;

    const postOrder = async (token: string, body: Record<string, any>) => {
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

    // Example A: stock = 1, Customer A & B simultaneously request 1 each -> only 1 succeeds, stock = 0
    {
      const prod = await createTestProduct('Example A Item', 1, 100);
      const [resA, resB] = await Promise.all([
        postOrder(customerTokens[0], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9000000011',
        }),
        postOrder(customerTokens[1], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9000000012',
        }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 400], `Example A expected [201, 400], got ${JSON.stringify(statuses)}`);

      const dbProd = await Product.findById(prod._id);
      assert.equal(dbProd?.stock, 0, 'Example A final stock must be 0');
      const orderCount = await Order.countDocuments({ 'items.product': String(prod._id) });
      assert.equal(orderCount, 1, 'Example A must create exactly 1 order');
      console.log('PASS [Example A]: stock=1, 2 simultaneous x1 -> 1 succeeded, 1 rejected, DB stock=0');
    }

    // Example B: stock = 5, Customer A & B simultaneously request 3 each -> only 1 succeeds, stock = 2
    {
      const prod = await createTestProduct('Example B Item', 5, 100);
      const [resA, resB] = await Promise.all([
        postOrder(customerTokens[0], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 3 }],
          deliveryType: 'pickup',
          phone: '9000000011',
        }),
        postOrder(customerTokens[1], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 3 }],
          deliveryType: 'pickup',
          phone: '9000000012',
        }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 400], `Example B expected [201, 400], got ${JSON.stringify(statuses)}`);

      const dbProd = await Product.findById(prod._id);
      assert.equal(dbProd?.stock, 2, 'Example B final stock must be 2');
      const orderCount = await Order.countDocuments({ 'items.product': String(prod._id) });
      assert.equal(orderCount, 1, 'Example B must create exactly 1 order');
      console.log('PASS [Example B]: stock=5, 2 simultaneous x3 -> 1 succeeded, 1 rejected, DB stock=2');
    }

    // Example C: stock = 10, 3 customers simultaneously request 2 each -> all 3 succeed, stock = 4
    {
      const prod = await createTestProduct('Example C Item', 10, 100);
      const results = await Promise.all([
        postOrder(customerTokens[0], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9000000011',
        }),
        postOrder(customerTokens[1], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9000000012',
        }),
        postOrder(customerTokens[2], {
          businessId: String(business._id),
          items: [{ productId: String(prod._id), quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9000000013',
        }),
      ]);

      assert.deepEqual(
        results.map(r => r.status),
        [201, 201, 201],
        'Example C expected all 3 requests to return 201'
      );

      const dbProd = await Product.findById(prod._id);
      assert.equal(dbProd?.stock, 4, 'Example C final stock must be 4');
      const orderCount = await Order.countDocuments({ 'items.product': String(prod._id) });
      assert.equal(orderCount, 3, 'Example C must create 3 orders');
      console.log('PASS [Example C]: stock=10, 3 simultaneous x2 -> all 3 succeeded, DB stock=4');
    }

    // Example D: stock = 5, Customer requests 6 -> rejected, stock = 5
    {
      const prod = await createTestProduct('Example D Item', 5, 100);
      const res = await postOrder(customerTokens[0], {
        businessId: String(business._id),
        items: [{ productId: String(prod._id), quantity: 6 }],
        deliveryType: 'pickup',
        phone: '9000000011',
      });

      assert.equal(res.status, 400);
      assert.equal(res.body.success, false);
      assert.match(res.body.message, /insufficient stock/i);

      const dbProd = await Product.findById(prod._id);
      assert.equal(dbProd?.stock, 5, 'Example D final stock must remain 5');
      console.log('PASS [Example D]: stock=5, request x6 -> rejected (400), DB stock=5');
    }

    // Multi-product simultaneous contention & partial deduction prevention
    {
      const prodX = await createTestProduct('Multi X', 5, 100);
      const prodY = await createTestProduct('Multi Y', 1, 100);

      // Simultaneous orders in opposite item orderings competing for last unit of prodY
      const [r1, r2] = await Promise.all([
        postOrder(customerTokens[0], {
          businessId: String(business._id),
          items: [
            { productId: String(prodX._id), quantity: 2 },
            { productId: String(prodY._id), quantity: 1 },
          ],
          deliveryType: 'pickup',
          phone: '9000000011',
        }),
        postOrder(customerTokens[1], {
          businessId: String(business._id),
          items: [
            { productId: String(prodY._id), quantity: 1 },
            { productId: String(prodX._id), quantity: 2 },
          ],
          deliveryType: 'pickup',
          phone: '9000000012',
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 400], `Multi-product contention expected [201, 400], got ${JSON.stringify(statuses)}`);
      assert.equal((await Product.findById(prodX._id))?.stock, 3, 'prodX stock must be 3 (no partial deduction from failed order)');
      assert.equal((await Product.findById(prodY._id))?.stock, 0, 'prodY stock must be 0');
      console.log('PASS [Multi-product Contention]: Opposite-ordered carts -> 1 succeeded, 1 rolled back cleanly (X=3, Y=0)');
    }

    // Duplicate product IDs in concurrent orders
    {
      const prodDup = await createTestProduct('Duplicate Contention Item', 4, 50);
      const [r1, r2] = await Promise.all([
        postOrder(customerTokens[0], {
          businessId: String(business._id),
          items: [
            { productId: String(prodDup._id), quantity: 1 },
            { productId: String(prodDup._id), quantity: 2 },
          ],
          deliveryType: 'pickup',
          phone: '9000000011',
        }),
        postOrder(customerTokens[1], {
          businessId: String(business._id),
          items: [
            { productId: String(prodDup._id), quantity: 2 },
            { productId: String(prodDup._id), quantity: 1 },
          ],
          deliveryType: 'pickup',
          phone: '9000000012',
        }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 400], `Duplicate concurrent expected [201, 400], got ${JSON.stringify(statuses)}`);
      assert.equal((await Product.findById(prodDup._id))?.stock, 1, 'Duplicate concurrent final stock must be 1');
      console.log('PASS [Concurrent Duplicate IDs]: stock=4, 2 simultaneous (1+2=3) -> 1 succeeded, 1 rejected, DB stock=1');
    }

    // Rollback when order creation fails after stock reservation
    {
      const prodRb = await createTestProduct('Rollback Item', 4, 120);
      const countBefore = await Order.countDocuments({ business: String(business._id) });

      await assert.rejects(
        () =>
          createOrderWithInventory(
            {
              userId: createdIds.users[1],
              userName: 'Concurrency Customer 1',
              businessId: String(business._id),
              items: [{ productId: String(prodRb._id), quantity: 3 }],
              deliveryType: 'pickup',
              phone: '9000000011',
            },
            {
              persistOrder: async () => {
                throw new Error('Simulated persistence failure');
              },
            }
          ),
        /Simulated persistence failure/
      );

      assert.equal((await Product.findById(prodRb._id))?.stock, 4, 'Stock must be fully restored after persistence failure');
      const countAfter = await Order.countDocuments({ business: String(business._id) });
      assert.equal(countAfter, countBefore, 'No order should be persisted on failure');
      console.log('PASS [Rollback]: Simulated Order.create failure restored stock to 4');
    }

    // Existing checkout features: delivery + coupon + GET /my-orders & GET /:id
    {
      const prodCheckout = await createTestProduct('Coupon Delivery Item', 5, 100);
      const res = await postOrder(customerTokens[0], {
        businessId: String(business._id),
        items: [{ productId: String(prodCheckout._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '100 Main St',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641001',
        },
        phone: '9000000011',
        paymentMethod: 'cod',
        couponCode: 'save10',
      });

      assert.equal(res.status, 201);
      assert.equal(res.body.data.subtotal, 200);
      assert.equal(res.body.data.discount, 20);
      assert.equal(res.body.data.totalAmount, 180);
      assert.equal(res.body.data.couponCode, 'SAVE10');
      assert.equal((await Product.findById(prodCheckout._id))?.stock, 3);

      const detailRes = await fetch(`${baseUrl}/${res.body.data._id}`, {
        headers: { Authorization: `Bearer ${customerTokens[0]}` },
      });
      assert.equal(detailRes.status, 200);
      console.log('PASS [Existing Workflow]: Delivery + coupon SAVE10 + GET /api/orders/:id verified');
    }

    // Confirm zero negative stock values across all test products
    {
      const negativeProducts = await Product.find({
        _id: { $in: createdIds.products },
        stock: { $lt: 0 },
      });
      assert.equal(negativeProducts.length, 0, 'No test product may have negative stock');
      console.log('PASS [Invariant]: Verified zero negative stock values in MongoDB');
    }

    console.log('\nALL CONCURRENCY TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.offers.length > 0) {
        await Offer.deleteMany({ _id: { $in: createdIds.offers } });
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

runConcurrencySuite().catch(err => {
  console.error('CONCURRENCY SUITE FAILED:', err);
  process.exit(1);
});
