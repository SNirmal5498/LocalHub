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
import { MAX_ITEM_QUANTITY } from '../services/order.service.js';

async function runValidationTests() {
  const runId = `test-validation-${Date.now()}`;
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
      name: 'Validation Test Owner',
      email: `${runId}-owner@example.com`,
      phone: '9000000101',
      password: 'hashed-test-password',
      role: 'owner',
    });
    createdIds.users.push(String(owner._id));

    const customer = await User.create({
      name: 'Validation Test Customer',
      email: `${runId}-cust@example.com`,
      phone: '9000000102',
      password: 'hashed-test-password',
      role: 'customer',
    });
    createdIds.users.push(String(customer._id));

    const token = jwt.sign(
      { id: String(customer._id), email: customer.email, role: customer.role },
      getJwtSecret(),
      { expiresIn: '1h' }
    );

    const business = await Business.create({
      owner: String(owner._id),
      name: `${runId} Store`,
      slug: `${runId}-store`,
      category: 'Food & Bakery',
      phone: '9876543210',
      address: '15 Validation Blvd',
      city: 'Coimbatore',
      status: 'active',
    });
    createdIds.businesses.push(String(business._id));

    const prodMain = await Product.create({
      business: String(business._id),
      name: 'Artisan Bread',
      price: 120,
      discountPrice: 95,
      stock: 10,
      isAvailable: true,
    });
    createdIds.products.push(String(prodMain._id));

    const prodBulk = await Product.create({
      business: String(business._id),
      name: 'Bulk Cookie Pack',
      price: 25,
      stock: 500,
      isAvailable: true,
    });
    createdIds.products.push(String(prodBulk._id));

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

    // 1. Quantity = 1: accepted if stock is available (stock 10 -> 9)
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 201, `Scenario 1 failed: ${res.body.message}`);
      assert.equal(res.body.data.items[0].quantity, 1);
      assert.equal(res.body.data.subtotal, 95);
      assert.equal((await Product.findById(prodMain._id))?.stock, 9);
      console.log('PASS [1]: Quantity = 1 accepted (stock 10 -> 9)');
    }

    // 2. Quantity = 0: rejected
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodMain._id), quantity: 0 }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /invalid quantity/i);
      console.log('PASS [2]: Quantity = 0 rejected (400)');
    }

    // 3. Quantity = -1: rejected
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodMain._id), quantity: -1 }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /invalid quantity/i);
      console.log('PASS [3]: Quantity = -1 rejected (400)');
    }

    // 4. Quantity = 1.5: rejected
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodMain._id), quantity: 1.5 }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /invalid quantity/i);
      console.log('PASS [4]: Quantity = 1.5 rejected (400)');
    }

    // 5. Quantity missing (undefined and null): rejected
    {
      const resMissing = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodMain._id) }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(resMissing.status, 400);
      assert.match(resMissing.body.message, /invalid quantity/i);

      const resNull = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodMain._id), quantity: null }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(resNull.status, 400);
      assert.match(resNull.body.message, /invalid quantity/i);
      console.log('PASS [5]: Missing and null quantities rejected (400)');
    }

    // 6. Quantity = "abc" and stringified "2": rejected (must be a number)
    {
      for (const badVal of ['abc', '2', '', true, {}]) {
        const res = await postOrder({
          businessId: String(business._id),
          items: [{ productId: String(prodMain._id), quantity: badVal }],
          deliveryType: 'pickup',
          phone: '9000000102',
        });
        assert.equal(res.status, 400, `Expected 400 for quantity=${JSON.stringify(badVal)}`);
        assert.match(res.body.message, /invalid quantity/i);
      }
      console.log('PASS [6]: String ("abc", "2") and non-numeric quantities rejected (400)');
    }

    // 7. Duplicate product ID with quantities 2 and 3 (including whitespace normalization): merged to 5 (stock 9 -> 4)
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [
          { productId: String(prodMain._id), quantity: 2, price: 1 },
          { productId: ` ${String(prodMain._id)} `, quantity: 3, price: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 201, `Scenario 7 failed: ${res.body.message}`);
      assert.equal(res.body.data.items.length, 1);
      assert.equal(res.body.data.items[0].quantity, 5);
      assert.equal(res.body.data.items[0].price, 95);
      assert.equal(res.body.data.subtotal, 475);
      assert.equal((await Product.findById(prodMain._id))?.stock, 4);
      console.log('PASS [7]: Duplicate product IDs (2 + 3) merged into single item (qty=5, stock 9 -> 4)');
    }

    // 8. Combined duplicate quantity greater than stock (3 + 2 = 5 > 4): rejected, stock stays 4
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [
          { productId: String(prodMain._id), quantity: 3 },
          { productId: String(prodMain._id), quantity: 2 },
        ],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 400);
      assert.match(res.body.message, /insufficient stock/i);
      assert.equal((await Product.findById(prodMain._id))?.stock, 4);
      console.log('PASS [8]: Combined duplicate quantity (3+2=5 > stock 4) rejected (400)');
    }

    // 9. Invalid product ID: rejected
    {
      for (const badId of ['', '   ', 'non-existent-id-12345', null, 12345]) {
        const res = await postOrder({
          businessId: String(business._id),
          items: [{ productId: badId, quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9000000102',
        });
        assert.equal(res.status, 400, `Expected 400 for productId=${JSON.stringify(badId)}`);
      }
      console.log('PASS [9]: Invalid/empty/non-existent product IDs rejected (400)');
    }

    // 10. Very large quantity (single > MAX_ITEM_QUANTITY and split duplicate > MAX_ITEM_QUANTITY): rejected
    {
      const singleLarge = await postOrder({
        businessId: String(business._id),
        items: [{ productId: String(prodBulk._id), quantity: MAX_ITEM_QUANTITY + 1 }],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(singleLarge.status, 400);
      assert.match(singleLarge.body.message, /maximum allowed/i);

      const splitLarge = await postOrder({
        businessId: String(business._id),
        items: [
          { productId: String(prodBulk._id), quantity: 60 },
          { productId: String(prodBulk._id), quantity: 50 },
        ],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(splitLarge.status, 400);
      assert.match(splitLarge.body.message, /maximum allowed/i);
      assert.equal((await Product.findById(prodBulk._id))?.stock, 500);
      console.log(`PASS [10]: Very large quantities (>${MAX_ITEM_QUANTITY} single and split) rejected (400)`);
    }

    // 11. Invalid request (valid first item + invalid second item): stock remains unchanged
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [
          { productId: String(prodMain._id), quantity: 2 },
          { productId: String(prodBulk._id), quantity: 0 },
        ],
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 400);
      assert.equal((await Product.findById(prodMain._id))?.stock, 4);
      assert.equal((await Product.findById(prodBulk._id))?.stock, 500);
      console.log('PASS [11]: Invalid mixed request left all product stocks unchanged (4, 500)');
    }

    // 12. Valid multi-item order: correct stock deduction and total calculation (ignoring client total/price)
    {
      const res = await postOrder({
        businessId: String(business._id),
        items: [
          { productId: String(prodMain._id), quantity: 2, price: 0.01 },
          { productId: String(prodBulk._id), quantity: 4, price: 0.01 },
        ],
        subtotal: 1,
        totalAmount: 1,
        deliveryType: 'pickup',
        phone: '9000000102',
      });
      assert.equal(res.status, 201, `Scenario 12 failed: ${res.body.message}`);
      // 2 * 95 + 4 * 25 = 190 + 100 = 290
      assert.equal(res.body.data.subtotal, 290);
      assert.equal(res.body.data.totalAmount, 290);
      assert.equal((await Product.findById(prodMain._id))?.stock, 2);
      assert.equal((await Product.findById(prodBulk._id))?.stock, 496);
      console.log('PASS [12]: Valid order recalculated total=290 and deducted stock (4->2, 500->496)');
    }

    console.log('\nALL 12 VALIDATION SCENARIOS PASSED SUCCESSFULLY.');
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

runValidationTests().catch(err => {
  console.error('VALIDATION SUITE FAILED:', err);
  process.exit(1);
});
