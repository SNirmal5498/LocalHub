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
import productRoutes from '../routes/product.routes.js';
import orderRoutes from '../routes/order.routes.js';
import { createOrderWithInventory } from '../services/order.service.js';

async function runProductVariantTests() {
  const runId = `test-variants-${Date.now()}`;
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

    await Product.init();
    await Business.init();
    await Order.init();

    const makeToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );

    const [owner, otherOwner, pendingOwner, cust1, cust2, cust3] = await Promise.all([
      User.create({
        name: 'Variant Merchant',
        email: `${runId}-owner@example.com`,
        phone: '9100000001',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Other Merchant',
        email: `${runId}-other@example.com`,
        phone: '9100000002',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Pending Merchant',
        email: `${runId}-pending@example.com`,
        phone: '9100000003',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Variant Customer 1',
        email: `${runId}-c1@example.com`,
        phone: '9100000011',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'Variant Customer 2',
        email: `${runId}-c2@example.com`,
        phone: '9100000012',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'Variant Customer 3',
        email: `${runId}-c3@example.com`,
        phone: '9100000013',
        password: 'hashed-password',
        role: 'customer',
      }),
    ]);

    createdIds.users.push(
      ...[owner, otherOwner, pendingOwner, cust1, cust2, cust3].map(u => String(u._id))
    );

    const ownerToken = makeToken(owner);
    const otherOwnerToken = makeToken(otherOwner);
    const pendingOwnerToken = makeToken(pendingOwner);
    const cust1Token = makeToken(cust1);
    const cust2Token = makeToken(cust2);
    const cust3Token = makeToken(cust3);

    const [activeBusiness, otherBusiness, pendingBusiness] = await Promise.all([
      Business.create({
        owner: String(owner._id),
        name: `${runId} Apparel Store`,
        slug: `${runId}-apparel`,
        category: 'Clothing & Apparel',
        phone: '9876543210',
        address: '101 Fashion St',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(otherOwner._id),
        name: `${runId} Rival Store`,
        slug: `${runId}-rival`,
        category: 'Electronics',
        phone: '9876543211',
        address: '102 Rival St',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(pendingOwner._id),
        name: `${runId} Pending Store`,
        slug: `${runId}-pending`,
        category: 'Grocery',
        phone: '9876543212',
        address: '103 Pending St',
        city: 'Coimbatore',
        state: 'TN',
        status: 'pending',
        pickupAvailable: true,
        deliveryAvailable: false,
      }),
    ]);

    createdIds.businesses.push(
      ...[activeBusiness, otherBusiness, pendingBusiness].map(b => String(b._id))
    );

    const pendingBizProduct = await Product.create({
      business: String(pendingBusiness._id),
      name: 'Pending Biz Coffee',
      price: 200,
      stock: 10,
      isAvailable: true,
    });
    createdIds.products.push(String(pendingBizProduct._id));

    const app = express();
    app.use(express.json());
    app.use('/api/products', productRoutes);
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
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
      const json = await res.json();
      if (path === '/products' && method === 'POST' && json?.data?._id) {
        createdIds.products.push(String(json.data._id));
      }
      if (path === '/orders' && method === 'POST' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // 1. Standard non-variant product remains fully compatible
    const simpleRes = await requestJson('/products', 'POST', ownerToken, {
      businessId: String(activeBusiness._id),
      name: `${runId} Classic Tote Bag`,
      description: 'Simple canvas bag with no variants',
      price: 250,
      discountPrice: 199,
      category: 'Clothing & Apparel',
      stock: 8,
      sku: `${runId}-BAG-01`,
    });
    assert.equal(simpleRes.status, 201);
    assert.equal(simpleRes.body.data.hasVariants, false);
    const simpleProductId = simpleRes.body.data._id;

    // 2. Create multi-variant product + validation checks
    const variantProdRes = await requestJson('/products', 'POST', ownerToken, {
      businessId: String(activeBusiness._id),
      name: `${runId} Linen Kurta`,
      description: 'Breathable handloom kurta',
      category: 'Clothing & Apparel',
      variants: [
        {
          options: { Size: 'M', Colour: 'Olive' },
          price: 999,
          discountPrice: 799,
          stock: 4,
          sku: `${runId}-KURTA-M-OLV`,
          images: ['https://example.com/kurta-olive.jpg'],
        },
        {
          options: { Size: 'L', Colour: 'Ivory' },
          price: 1299,
          discountPrice: null,
          stock: 3,
          sku: `${runId}-KURTA-L-IVR`,
          images: ['https://example.com/kurta-ivory.jpg'],
        },
      ],
    });
    assert.equal(variantProdRes.status, 201);
    const kurta = variantProdRes.body.data;
    assert.equal(kurta.hasVariants, true);
    assert.deepEqual(kurta.variantAttributes, ['Size', 'Colour']);
    assert.equal(kurta.variants.length, 2);
    assert.equal(kurta.stock, 7);
    assert.equal(kurta.minVariantPrice, 799);
    assert.equal(kurta.maxVariantPrice, 1299);
    const kurtaId = kurta._id;
    const varMId = kurta.variants[0]._id;
    const varLId = kurta.variants[1]._id;

    // 3. Reject duplicate combination (case-insensitive & reordered attributes)
    const dupComboRes = await requestJson(`/products/${kurtaId}/variants`, 'POST', ownerToken, {
      options: { colour: 'olive', size: 'm' },
      price: 950,
      stock: 5,
      sku: `${runId}-DUP-COMBO`,
    });
    assert.equal(dupComboRes.status, 400);
    assert.match(dupComboRes.body.message, /Duplicate variant combination/i);

    // 4. Reject duplicate SKU within product
    const dupSkuRes = await requestJson(`/products/${kurtaId}/variants`, 'POST', ownerToken, {
      options: { Size: 'XL', Colour: 'Navy' },
      price: 1099,
      stock: 5,
      sku: `${runId}-kurta-m-olv`,
    });
    assert.equal(dupSkuRes.status, 400);
    assert.match(dupSkuRes.body.message, /Duplicate variant SKU/i);

    // 5. Reject invalid discount, negative price/stock, fractional stock
    const badDiscount = await requestJson(`/products/${kurtaId}/variants`, 'POST', ownerToken, {
      options: { Size: 'XL', Colour: 'Navy' },
      price: 800,
      discountPrice: 900,
      stock: 2,
    });
    assert.equal(badDiscount.status, 400);

    const negStock = await requestJson(`/products/${kurtaId}/variants`, 'POST', ownerToken, {
      options: { Size: 'XL', Colour: 'Navy' },
      price: 800,
      stock: -2,
    });
    assert.equal(negStock.status, 400);

    const floatStock = await requestJson(`/products/${kurtaId}/variants`, 'POST', ownerToken, {
      options: { Size: 'XL', Colour: 'Navy' },
      price: 800,
      stock: 2.5,
    });
    assert.equal(floatStock.status, 400);

    // 6. RBAC & ownership enforcement
    const unauthorizedVariantAdd = await requestJson(
      `/products/${kurtaId}/variants`,
      'POST',
      otherOwnerToken,
      {
        options: { Size: 'XL', Colour: 'Navy' },
        price: 1199,
        stock: 5,
      }
    );
    assert.equal(unauthorizedVariantAdd.status, 403);

    const customerVariantAdd = await requestJson(
      `/products/${kurtaId}/variants`,
      'POST',
      cust1Token,
      {
        options: { Size: 'XL', Colour: 'Navy' },
        price: 1199,
        stock: 5,
      }
    );
    assert.equal(customerVariantAdd.status, 403);

    const pendingBizVariantAdd = await requestJson(
      `/products/${pendingBizProduct._id}/variants`,
      'POST',
      pendingOwnerToken,
      {
        options: { Weight: '500g' },
        price: 250,
        stock: 4,
      }
    );
    assert.equal(pendingBizVariantAdd.status, 403);

    // 7. Add third inactive variant -> public endpoint hides inactive variant, owner sees it
    const addHiddenRes = await requestJson(`/products/${kurtaId}/variants`, 'POST', ownerToken, {
      options: { Size: 'S', Colour: 'Black' },
      price: 699,
      stock: 5,
      sku: `${runId}-KURTA-S-BLK`,
      isActive: false,
    });
    assert.equal(addHiddenRes.status, 201);
    const varHiddenId = addHiddenRes.body.variant._id;
    // Active stock stays 7 because S/Black is inactive
    assert.equal(addHiddenRes.body.data.stock, 7);

    const publicProdRes = await requestJson(`/products/${kurtaId}`);
    assert.equal(publicProdRes.status, 200);
    assert.equal(publicProdRes.body.data.variants.length, 2);

    const merchantProdList = await requestJson(`/products/business/${activeBusiness._id}`, 'GET', ownerToken);
    assert.equal(merchantProdList.status, 200);
    const ownerKurta = merchantProdList.body.data.find((p: any) => p._id === kurtaId);
    assert.equal(ownerKurta.variants.length, 3);

    // Search by variant SKU + price range filter across variants
    const searchSkuRes = await requestJson(
      `/products?q=${encodeURIComponent(`${runId}-KURTA-L-IVR`)}&minPrice=1200&maxPrice=1350`
    );
    assert.equal(searchSkuRes.status, 200);
    assert.equal(searchSkuRes.body.data.length, 1);
    assert.equal(searchSkuRes.body.data[0]._id, kurtaId);

    // 8. Order validation: missing variantId rejected, spoofed variantId on simple product rejected, inactive variant rejected
    const missingVariantOrder = await requestJson('/orders', 'POST', cust1Token, {
      businessId: String(activeBusiness._id),
      items: [{ productId: kurtaId, quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9999988888',
    });
    assert.equal(missingVariantOrder.status, 400);
    assert.match(missingVariantOrder.body.message, /select a valid variant/i);

    const spoofedSimpleVariantOrder = await requestJson('/orders', 'POST', cust1Token, {
      businessId: String(activeBusiness._id),
      items: [{ productId: simpleProductId, variantId: varMId, quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9999988888',
    });
    assert.equal(spoofedSimpleVariantOrder.status, 400);

    const inactiveVariantOrder = await requestJson('/orders', 'POST', cust1Token, {
      businessId: String(activeBusiness._id),
      items: [{ productId: kurtaId, variantId: varHiddenId, quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9999988888',
    });
    assert.equal(inactiveVariantOrder.status, 400);
    assert.match(inactiveVariantOrder.body.message, /unavailable/i);

    // 9. Multi-variant order + non-variant item combined, server recalculates variant price strictly (ignores spoofed price)
    const multiOrderRes = await requestJson('/orders', 'POST', cust1Token, {
      businessId: String(activeBusiness._id),
      items: [
        { productId: kurtaId, variantId: varMId, quantity: 1, price: 1 }, // discountPrice=799
        { productId: kurtaId, variantId: varLId, quantity: 2, price: 1 }, // price=1299
        { productId: simpleProductId, quantity: 1, price: 1 }, // discountPrice=199
      ],
      deliveryType: 'pickup',
      phone: '9999988888',
    });
    assert.equal(multiOrderRes.status, 201);
    const multiOrder = multiOrderRes.body.data;
    assert.equal(multiOrder.items.length, 3);
    assert.equal(multiOrder.totalAmount, 799 + 1299 * 2 + 199);

    const orderedM = multiOrder.items.find((i: any) => i.variantId === varMId);
    assert.equal(orderedM.variantName, 'M / Olive');
    assert.deepEqual(orderedM.variantOptions, { Size: 'M', Colour: 'Olive' });
    assert.equal(orderedM.variantSku, `${runId.toUpperCase()}-KURTA-M-OLV`);
    assert.equal(orderedM.price, 799);

    // Verify exact stock deduction per variant
    const afterOrderKurta = await Product.findById(kurtaId).lean();
    assert.equal(afterOrderKurta!.variants.find((v: any) => v._id === varMId).stock, 3); // 4 - 1
    assert.equal(afterOrderKurta!.variants.find((v: any) => v._id === varLId).stock, 1); // 3 - 2
    assert.equal(afterOrderKurta!.stock, 4); // 3 + 1

    // 10. Deleting a variant referenced by an active Pending order is blocked
    const blockedDeleteRes = await requestJson(
      `/products/${kurtaId}/variants/${varLId}`,
      'DELETE',
      ownerToken
    );
    assert.equal(blockedDeleteRes.status, 409);

    // Deleting an unused variant (varHiddenId) succeeds cleanly
    const safeDeleteRes = await requestJson(
      `/products/${kurtaId}/variants/${varHiddenId}`,
      'DELETE',
      ownerToken
    );
    assert.equal(safeDeleteRes.status, 200);
    assert.equal(safeDeleteRes.body.data.variants.length, 2);

    // Cancel pending order -> restores exact stock to varMId, varLId, and simpleProductId
    const cancelRes = await requestJson(`/orders/${multiOrder._id}/cancel`, 'POST', cust1Token, {
      reason: 'Ordered wrong size',
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.data.orderStatus, 'Cancelled');

    const afterCancelKurta = await Product.findById(kurtaId).lean();
    assert.equal(afterCancelKurta!.variants.find((v: any) => v._id === varMId).stock, 4);
    assert.equal(afterCancelKurta!.variants.find((v: any) => v._id === varLId).stock, 3);
    assert.equal(afterCancelKurta!.stock, 7);

    const afterCancelSimple = await Product.findById(simpleProductId).lean();
    assert.equal(afterCancelSimple!.stock, 8);

    // Even after a variant is modified later, cancelled/completed order retains its historical snapshot
    await requestJson(`/products/${kurtaId}/variants/${varMId}`, 'PUT', ownerToken, {
      options: { Size: 'M', Colour: 'Sage Green' },
      price: 1500,
      stock: 3, // Set exact stock = 3 for concurrency test below!
      sku: `${runId}-KURTA-M-SAGE`,
    });
    const historicalOrder = await Order.findById(multiOrder._id).lean();
    const histItemM = historicalOrder!.items.find((i: any) => i.variantId === varMId);
    assert.equal(histItemM.variantName, 'M / Olive');
    assert.equal(histItemM.variantSku, `${runId.toUpperCase()}-KURTA-M-OLV`);
    assert.equal(histItemM.price, 799);

    // 11. Out-of-stock active variants disappear from inStock=true search
    await requestJson(`/products/${kurtaId}/variants/${varMId}`, 'PUT', ownerToken, { stock: 0 });
    await requestJson(`/products/${kurtaId}/variants/${varLId}`, 'PUT', ownerToken, { stock: 0 });
    const inStockEmptyRes = await requestJson(
      `/products?q=${encodeURIComponent(runId + ' Linen Kurta')}&inStock=true`
    );
    assert.equal(inStockEmptyRes.status, 200);
    assert.equal(inStockEmptyRes.body.data.length, 0);

    // Restore stock = 3 on varMId for concurrency oversell test
    await requestJson(`/products/${kurtaId}/variants/${varMId}`, 'PUT', ownerToken, { stock: 3 });

    // 12. Concurrent oversell protection on exact variant (3 parallel buyers requesting 2 each from stock 3)
    const concurrentResults = await Promise.all(
      [cust1Token, cust2Token, cust3Token].map(tok =>
        requestJson('/orders', 'POST', tok, {
          businessId: String(activeBusiness._id),
          items: [{ productId: kurtaId, variantId: varMId, quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9999988888',
        })
      )
    );
    const successes = concurrentResults.filter(r => r.status === 201);
    const failures = concurrentResults.filter(r => r.status === 400);
    assert.equal(successes.length, 1, 'Exactly one concurrent buyer should succeed');
    assert.equal(failures.length, 2, 'Two concurrent buyers must fail cleanly without overselling');

    const postRaceKurta = await Product.findById(kurtaId).lean();
    assert.equal(postRaceKurta!.variants.find((v: any) => v._id === varMId).stock, 1);

    // 13. Simulated persistence failure rollback restores variant stock atomically
    await assert.rejects(
      async () => {
        await createOrderWithInventory(
          {
            userId: String(cust2._id),
            userName: cust2.name,
            businessId: String(activeBusiness._id),
            items: [{ productId: kurtaId, variantId: varMId, quantity: 1 }],
            deliveryType: 'pickup',
            phone: '9999988888',
          },
          {
            persistOrder: async () => {
              throw new Error('Simulated DB write failure after variant reservation');
            },
          }
        );
      },
      /Simulated DB write failure/
    );

    const postRollbackKurta = await Product.findById(kurtaId).lean();
    assert.equal(
      postRollbackKurta!.variants.find((v: any) => v._id === varMId).stock,
      1,
      'Variant stock must roll back cleanly if order write fails'
    );

    // 14. Merchant Reject restores variant stock cleanly
    const orderToRejectRes = await requestJson('/orders', 'POST', cust3Token, {
      businessId: String(activeBusiness._id),
      items: [{ productId: kurtaId, variantId: varMId, quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9999988888',
    });
    assert.equal(orderToRejectRes.status, 201);
    const afterPlaceZero = await Product.findById(kurtaId).lean();
    assert.equal(afterPlaceZero!.variants.find((v: any) => v._id === varMId).stock, 0);

    const rejectRes = await requestJson(
      `/orders/${orderToRejectRes.body.data._id}/status`,
      'PUT',
      ownerToken,
      { status: 'Rejected', reason: 'Damaged batch' }
    );
    assert.equal(rejectRes.status, 200);
    const afterRejectRestored = await Product.findById(kurtaId).lean();
    assert.equal(afterRejectRestored!.variants.find((v: any) => v._id === varMId).stock, 1);

    console.log('ALL PRODUCT VARIANT TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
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

runProductVariantTests().catch(err => {
  console.error('Product variants test suite failed:', err);
  process.exit(1);
});
