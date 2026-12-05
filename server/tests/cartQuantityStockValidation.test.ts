import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Cart,
  Category,
  InventoryMovement,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import cartRoutes from '../routes/cart.routes.js';
import orderRoutes from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import { createOrderWithInventory } from '../services/order.service.js';
import { handleOnlinePaymentWebhook } from '../services/payment.service.js';
import { restockOrderInventoryOnce } from '../services/inventory.service.js';

async function runCartQuantityStockValidationTests() {
  const runId = `QTYSTOCK-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    categories: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };
  let server: http.Server | null = null;
  const origGatewayKey = process.env.PAYMENT_GATEWAY_KEY;
  const origWebhookSecret = process.env.PAYMENT_WEBHOOK_SECRET;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Category.init(),
      Business.init(),
      Product.init(),
      Cart.init(),
      Order.init(),
      InventoryMovement.init(),
      AuditLog.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876501234',
        password: 'hashed_password_placeholder',
        role,
        status: 'active',
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [merchant1, merchant2, cust1, cust2] = await Promise.all([
      makeUser('Qty Merchant 1', 'owner'),
      makeUser('Qty Merchant 2', 'owner'),
      makeUser('Qty Customer 1', 'customer'),
      makeUser('Qty Customer 2', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Essentials`,
      slug: `${runId.toLowerCase()}-essentials`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [biz1, biz2] = await Promise.all([
      Business.create({
        owner: String(merchant1.user._id),
        name: `${runId} Daily Store`,
        slug: `${runId.toLowerCase()}-daily-store`,
        category: cat.name,
        phone: '9800001111',
        address: '10 Market Rd',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchant2.user._id),
        name: `${runId} Second Store`,
        slug: `${runId.toLowerCase()}-second-store`,
        category: cat.name,
        phone: '9800002222',
        address: '20 Market Rd',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(biz1._id), String(biz2._id));

    const varSmallId = new mongoose.Types.ObjectId().toString();
    const varLargeId = new mongoose.Types.ObjectId().toString();
    const varInactiveId = new mongoose.Types.ObjectId().toString();

    const [
      prodSimple,
      prodBulkCap,
      prodOOS,
      prodUnavailable,
      prodUntracked,
      prodVariants,
      prodOtherBiz,
    ] = await Promise.all([
      Product.create({
        business: String(biz1._id),
        name: `${runId} Filter Coffee`,
        category: cat.name,
        price: 150,
        discountPrice: 120,
        stock: 8,
        lowStockThreshold: 5,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        variants: [],
        sku: `${runId}-COFFEE`,
      }),
      Product.create({
        business: String(biz1._id),
        name: `${runId} Sugar Pack`,
        category: cat.name,
        price: 50,
        stock: 500,
        lowStockThreshold: 10,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        variants: [],
        sku: `${runId}-SUGAR`,
      }),
      Product.create({
        business: String(biz1._id),
        name: `${runId} Sold Out Tea`,
        category: cat.name,
        price: 100,
        stock: 0,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        variants: [],
        sku: `${runId}-OOS`,
      }),
      Product.create({
        business: String(biz1._id),
        name: `${runId} Paused Item`,
        category: cat.name,
        price: 80,
        stock: 10,
        trackInventory: true,
        isAvailable: false,
        hasVariants: false,
        variants: [],
        sku: `${runId}-PAUSED`,
      }),
      Product.create({
        business: String(biz1._id),
        name: `${runId} Digital Voucher`,
        category: cat.name,
        price: 99,
        stock: 0,
        trackInventory: false,
        isAvailable: true,
        hasVariants: false,
        variants: [],
        sku: `${runId}-DIGITAL`,
      }),
      Product.create({
        business: String(biz1._id),
        name: `${runId} Running Tee`,
        category: cat.name,
        price: 400,
        stock: 14, // Parent sum = 2 + 10 + 2
        lowStockThreshold: 3,
        trackInventory: true,
        isAvailable: true,
        hasVariants: true,
        variantAttributes: ['Size'],
        variants: [
          {
            _id: varSmallId,
            name: 'Size: Small',
            sku: `${runId}-TEE-S`,
            options: { Size: 'Small' },
            optionSignature: 'size:small',
            price: 400,
            discountPrice: null,
            stock: 2,
            images: [],
            isActive: true,
          },
          {
            _id: varLargeId,
            name: 'Size: Large',
            sku: `${runId}-TEE-L`,
            options: { Size: 'Large' },
            optionSignature: 'size:large',
            price: 450,
            discountPrice: 420,
            stock: 10,
            images: [],
            isActive: true,
          },
          {
            _id: varInactiveId,
            name: 'Size: Archived',
            sku: `${runId}-TEE-ARC`,
            options: { Size: 'Archived' },
            optionSignature: 'size:archived',
            price: 400,
            stock: 2,
            images: [],
            isActive: false,
          },
        ],
      }),
      Product.create({
        business: String(biz2._id),
        name: `${runId} Biz2 Bread`,
        category: cat.name,
        price: 60,
        stock: 20,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        variants: [],
        sku: `${runId}-BREAD`,
      }),
    ]);
    createdIds.products.push(
      String(prodSimple._id),
      String(prodBulkCap._id),
      String(prodOOS._id),
      String(prodUnavailable._id),
      String(prodUntracked._id),
      String(prodVariants._id),
      String(prodOtherBiz._id)
    );

    const app = express();
    app.use(express.json());
    app.use('/api/cart', cartRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const reqJson = async (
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
      if (path === '/orders' && res.status === 201 && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // Security check: unauthenticated cart access rejected
    assert.equal((await reqJson('/cart', 'GET')).status, 401);
    assert.equal((await reqJson('/cart/items', 'POST', undefined, { productId: String(prodSimple._id), quantity: 1 })).status, 401);

    // 1. Adding valid quantity succeeds & does NOT deduct DB stock yet
    const add1 = await reqJson('/cart/items', 'POST', cust1.token, {
      productId: String(prodSimple._id),
      quantity: 3,
    });
    assert.equal(add1.status, 200, `Expected 200, got ${add1.status}: ${add1.body?.message}`);
    assert.equal(add1.body.data.items.length, 1);
    assert.equal(add1.body.data.items[0].quantity, 3);
    assert.equal(add1.body.data.items[0].availableStock, 8);
    assert.equal(add1.body.data.items[0].availabilityStatus, 'in_stock');
    assert.equal(add1.body.data.subtotal, 360);
    assert.equal((await Product.findById(prodSimple._id).lean())!.stock, 8);
    console.log('PASS [1]: Adding valid quantity succeeds with server stock check & intact DB stock');

    // 2, 3, 4, 5. Reject 0, negative, fractional, malformed, and excessively large quantities (400, never 500!)
    for (const badQty of [0, -1, -5, 1.5, 2.75, '2', 'abc', null, 101, 99999]) {
      const badAdd = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodBulkCap._id),
        quantity: badQty as any,
      });
      assert.equal(
        badAdd.status,
        400,
        `POST /cart/items with quantity=${String(badQty)} returned ${badAdd.status}: ${badAdd.body?.message}`
      );
    }
    for (const badUpd of [-2, 1.5, '0', 'abc', null, 101]) {
      const updRes = await reqJson('/cart/items', 'PUT', cust1.token, {
        productId: String(prodSimple._id),
        quantity: badUpd as any,
      });
      assert.equal(
        updRes.status,
        400,
        `PUT /cart/items with quantity=${String(badUpd)} returned ${updRes.status}: ${updRes.body?.message}`
      );
    }
    // Check platform max limit (60 + 50 > 100 even when stock is 500)
    assert.equal(
      (
        await reqJson('/cart/items', 'POST', cust1.token, {
          productId: String(prodBulkCap._id),
          quantity: 60,
        })
      ).status,
      200
    );
    const overCap = await reqJson('/cart/items', 'POST', cust1.token, {
      productId: String(prodBulkCap._id),
      quantity: 50,
    });
    assert.equal(overCap.status, 400);
    assert.equal(overCap.body.code, 'MAX_QUANTITY_EXCEEDED');
    console.log('PASS [2-5]: Zero, negative, fractional, malformed, and >100 quantities rejected (400)');

    // 6. Quantity above available stock rejected (both normal add & replaceCart: true)
    const overStockAdd = await reqJson('/cart/items', 'POST', cust1.token, {
      productId: String(prodSimple._id),
      quantity: 6, // 3 in cart + 6 = 9 > 8 available!
    });
    assert.equal(overStockAdd.status, 400);
    assert.equal(overStockAdd.body.code, 'INSUFFICIENT_STOCK');
    assert.match(overStockAdd.body.message, /Only 8 unit\(s\) available/i);
    assert.match(overStockAdd.body.message, /already have 3/i);

    const replaceOverStock = await reqJson('/cart/items', 'POST', cust2.token, {
      productId: String(prodSimple._id),
      quantity: 20,
      replaceCart: true,
    });
    assert.equal(replaceOverStock.status, 400, 'replaceCart: true must not bypass stock limit');
    console.log('PASS [6]: Quantity above available stock rejected cleanly including replaceCart');

    // 7. Updating existing cart item validates against stock, prevents duplicates & recalculates full cart totals
    const updValid = await reqJson('/cart/items', 'PUT', cust1.token, {
      productId: String(prodSimple._id),
      quantity: 5,
    });
    assert.equal(updValid.status, 200);
    // Subtotal should be 5*120 (prodSimple) + 60*50 (prodBulkCap) = 600 + 3000 = 3600
    assert.equal(updValid.body.data.subtotal, 3600);
    // Ensure single consolidated row for prodSimple
    assert.equal(
      updValid.body.data.items.filter((i: any) => i.productId === String(prodSimple._id)).length,
      1
    );
    const updOver = await reqJson('/cart/items', 'PUT', cust1.token, {
      productId: String(prodSimple._id),
      quantity: 9,
    });
    assert.equal(updOver.status, 400);
    assert.equal(updOver.body.code, 'INSUFFICIENT_STOCK');
    console.log('PASS [7]: Updating cart quantity validates stock, avoids duplicates & recalculates cart total');

    // 8 & 9 & 11. Variant-level stock strictly isolates per-variant inventory & untracked non-variant product works
    const addVarSmall = await reqJson('/cart/items', 'POST', cust1.token, {
      productId: String(prodVariants._id),
      variantId: varSmallId,
      quantity: 2,
    });
    assert.equal(addVarSmall.status, 200);
    assert.equal(addVarSmall.body.data.items.find((i: any) => i.variantId === varSmallId).availabilityStatus, 'limited_stock');

    // Trying to add 1 more Small fails even though parent product stock is 14!
    const overVarSmall = await reqJson('/cart/items', 'POST', cust1.token, {
      productId: String(prodVariants._id),
      variantId: varSmallId,
      quantity: 1,
    });
    assert.equal(overVarSmall.status, 400);
    assert.match(overVarSmall.body.message, /Only 2 unit\(s\) available/i);

    // Ordering inactive variant or missing variant rejected
    assert.equal(
      (
        await reqJson('/cart/items', 'POST', cust1.token, {
          productId: String(prodVariants._id),
          variantId: varInactiveId,
          quantity: 1,
        })
      ).status,
      400
    );
    assert.equal(
      (
        await reqJson('/cart/items', 'POST', cust1.token, {
          productId: String(prodVariants._id),
          quantity: 1,
        })
      ).status,
      400
    );

    // Untracked non-variant product with stock=0 succeeds
    const addUntracked = await reqJson('/cart/items', 'POST', cust1.token, {
      productId: String(prodUntracked._id),
      quantity: 5,
    });
    assert.equal(addUntracked.status, 200);
    console.log('PASS [8,9,11]: Variant-level stock, untracked product stock & unavailable variant checks verified');

    // 10. Out-of-stock & unavailable products cannot be added or purchased
    assert.equal(
      (
        await reqJson('/cart/items', 'POST', cust1.token, {
          productId: String(prodOOS._id),
          quantity: 1,
        })
      ).status,
      400
    );
    assert.equal(
      (
        await reqJson('/cart/items', 'POST', cust1.token, {
          productId: String(prodUnavailable._id),
          quantity: 1,
        })
      ).status,
      400
    );
    console.log('PASS [10]: Out-of-stock and unavailable products rejected');

    // Cross-merchant item rejected on cart
    assert.equal(
      (
        await reqJson('/cart/items', 'POST', cust1.token, {
          productId: String(prodOtherBiz._id),
          quantity: 1,
        })
      ).status,
      409
    );

    // 12. Stock reduction & unavailability AFTER adding to cart are detected on GET /api/cart (without silently reducing qty!)
    await Product.findByIdAndUpdate(prodSimple._id, { stock: 2 });
    const cartAfterDrop = await reqJson('/cart', 'GET', cust1.token);
    assert.equal(cartAfterDrop.status, 200);
    assert.equal(cartAfterDrop.body.data.hasUnavailableItems, true);
    const simpleRow = cartAfterDrop.body.data.items.find(
      (i: any) => i.productId === String(prodSimple._id)
    );
    assert.ok(simpleRow, 'Affected cart item must stay in cart response');
    assert.equal(simpleRow.quantity, 5, 'Cart quantity must NOT be silently reduced');
    assert.equal(simpleRow.availableStock, 2);
    assert.equal(simpleRow.stockInsufficient, true);
    assert.equal(simpleRow.availabilityStatus, 'exceeds_stock');

    // Checkout using fromCart while exceeds_stock exists MUST fail (400) without touching any product stock
    const failStaleCheckout = await reqJson('/orders', 'POST', cust1.token, {
      fromCart: true,
      businessId: String(biz1._id),
      deliveryType: 'pickup',
      phone: '9876501234',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(failStaleCheckout.status, 400);
    assert.match(failStaleCheckout.body.message, /Only 2 remaining/i);

    // Update qty down toward 3 still fails because stock=2; updating to 2 succeeds!
    assert.equal(
      (
        await reqJson('/cart/items', 'PUT', cust1.token, {
          productId: String(prodSimple._id),
          quantity: 3,
        })
      ).status,
      400
    );
    assert.equal(
      (
        await reqJson('/cart/items', 'PUT', cust1.token, {
          productId: String(prodSimple._id),
          quantity: 2,
        })
      ).status,
      200
    );

    // Deactivate prodUntracked after adding to cart -> preserved in cart with product_unavailable & hasUnavailableItems: true
    await Product.findByIdAndUpdate(prodUntracked._id, { isAvailable: false });
    const cartPausedCheck = await reqJson('/cart', 'GET', cust1.token);
    assert.equal(cartPausedCheck.status, 200);
    assert.equal(cartPausedCheck.body.data.hasUnavailableItems, true);
    const pausedRow = cartPausedCheck.body.data.items.find(
      (i: any) => i.productId === String(prodUntracked._id)
    );
    assert.ok(pausedRow, 'Unavailable product remains visible in cart items list for customer cleanup');
    assert.equal(pausedRow.availabilityStatus, 'product_unavailable');
    assert.equal(pausedRow.isPurchasable, false);

    // Clean up paused item and bulk item before checkout race
    await reqJson(`/cart/items/${prodUntracked._id}`, 'DELETE', cust1.token);
    await reqJson(`/cart/items/${prodBulkCap._id}`, 'DELETE', cust1.token);

    // Restore prodSimple stock to 8 cleanly
    await Product.findByIdAndUpdate(prodSimple._id, { stock: 8 });
    console.log('PASS [12]: Stock drops & post-add unavailability detected on cart fetch cleanly');

    // 13 & 17. Guest cart merge rejects bad quantities cleanly and Checkout revalidates unit price/quantities
    const badGuestMerge = await reqJson('/cart/sync-guest', 'POST', cust2.token, {
      items: [{ productId: String(prodSimple._id), quantity: -3 }],
    });
    assert.equal(badGuestMerge.status, 400);

    const priceTamperOrder = await reqJson('/orders', 'POST', cust2.token, {
      businessId: String(biz1._id),
      items: [{ productId: String(prodSimple._id), quantity: 1, unitPrice: 1 }],
      deliveryType: 'pickup',
      phone: '9876501234',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(priceTamperOrder.status, 400);
    console.log('PASS [13,17]: Checkout revalidation & guest cart integer validation enforced');

    // 14. Concurrent purchases cannot oversell final remaining unit (variant Small stock = 2, let's test 2 concurrent orders of qty 2!)
    const [raceA, raceB] = await Promise.all([
      reqJson('/orders', 'POST', cust1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prodVariants._id), variantId: varSmallId, quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9876501234',
        paymentMethod: 'pay_at_store',
      }),
      reqJson('/orders', 'POST', cust2.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prodVariants._id), variantId: varSmallId, quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9876501234',
        paymentMethod: 'pay_at_store',
      }),
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [201, 400], `Expected [201, 400], got ${raceStatuses}`);
    const winnerOrder = raceA.status === 201 ? raceA.body.data : raceB.body.data;
    const postRaceProd = await Product.findById(prodVariants._id).lean();
    const postRaceSmall = (postRaceProd!.variants || []).find(
      (v: any) => String(v._id) === varSmallId
    );
    assert.equal(postRaceSmall!.stock, 0, 'Final stock must be 0, never negative');
    assert.equal(postRaceProd!.stock, 12, 'Parent stock decremented accurately from 14 -> 12');
    console.log('PASS [14]: Concurrent checkout prevented overselling on variant stock');

    // 15. Failed order creation does not corrupt or deduct stock
    const beforeFailStock = (await Product.findById(prodSimple._id).lean())!.stock;
    await assert.rejects(
      () =>
        createOrderWithInventory(
          {
            userId: String(cust1.user._id),
            userName: cust1.user.name,
            businessId: String(biz1._id),
            items: [{ productId: String(prodSimple._id), quantity: 3 }],
            deliveryType: 'pickup',
            phone: '9876501234',
            paymentMethod: 'pay_at_store',
          },
          {
            persistOrder: async () => {
              throw new Error('Simulated DB write failure');
            },
          }
        ),
      /Simulated DB write failure/
    );
    const afterFailStock = (await Product.findById(prodSimple._id).lean())!.stock;
    assert.equal(afterFailStock, beforeFailStock, 'Failed order creation must roll back stock to exact prior count');
    console.log('PASS [15]: Failed order creation leaves DB stock completely intact');

    // 16. Eligible cancellation restores variant stock strictly ONCE; payment paid webhook never restocks
    const cancelRes = await reqJson(`/orders/${winnerOrder._id}/cancel`, 'POST', winnerOrder.customer === String(cust1.user._id) ? cust1.token : cust2.token, {
      reason: 'Ordered wrong size',
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.body.data.inventoryRestored, true);
    const afterCancelProd = await Product.findById(prodVariants._id).lean();
    const afterCancelSmall = (afterCancelProd!.variants || []).find(
      (v: any) => String(v._id) === varSmallId
    );
    assert.equal(afterCancelSmall!.stock, 2, 'Variant stock restored back to 2 on cancel');

    // Attempt second restock via restockOrderInventoryOnce -> must return false and NOT add another +2!
    const duplicateRestock = await restockOrderInventoryOnce({
      orderId: String(winnerOrder._id),
      movementType: 'order_cancellation',
      reason: 'Duplicate retry',
      actorId: String(cust1.user._id),
      actorRole: 'customer',
    });
    assert.equal(duplicateRestock, false);
    const afterDupProd = await Product.findById(prodVariants._id).lean();
    const afterDupSmall = (afterDupProd!.variants || []).find(
      (v: any) => String(v._id) === varSmallId
    );
    assert.equal(afterDupSmall!.stock, 2, 'Duplicate cancellation restock must NOT increment stock twice');

    // Verify paid payment webhook does NOT restock reserved order inventory!
    process.env.PAYMENT_GATEWAY_KEY = 'test-gateway-key';
    process.env.PAYMENT_WEBHOOK_SECRET = 'test-webhook-secret-123';

    const paidTestOrder = await reqJson('/orders', 'POST', cust2.token, {
      businessId: String(biz1._id),
      items: [{ productId: String(prodSimple._id), quantity: 2 }],
      deliveryType: 'pickup',
      phone: '9876501234',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(paidTestOrder.status, 201);
    const stockAfterOrder = (await Product.findById(prodSimple._id).lean())!.stock; // 8 - 2 = 6
    assert.equal(stockAfterOrder, 6);

    const paidEvent = {
      eventId: `EVT-${runId}-PAID`,
      orderId: String(paidTestOrder.body.data._id),
      status: 'paid',
      amount: paidTestOrder.body.data.totalAmount,
      currency: 'INR',
      transactionId: `TXN-${runId}`,
    };
    const paidRaw = JSON.stringify(paidEvent);
    const paidSig = crypto
      .createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update(paidRaw)
      .digest('hex');

    const paidWebhook = await handleOnlinePaymentWebhook({
      rawBody: paidRaw,
      signatureHeader: paidSig,
      event: paidEvent,
    });
    assert.equal(paidWebhook.order?.paymentStatus, 'paid');
    assert.equal(
      (await Product.findById(prodSimple._id).lean())!.stock,
      6,
      'Gateway PAID webhook must NEVER restock committed order inventory'
    );

    // Verify failed payment webhook DOES restock pending order strictly once!
    const failedTestOrder = await reqJson('/orders', 'POST', cust2.token, {
      businessId: String(biz1._id),
      items: [{ productId: String(prodSimple._id), quantity: 2 }],
      deliveryType: 'pickup',
      phone: '9876501234',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(failedTestOrder.status, 201);
    assert.equal((await Product.findById(prodSimple._id).lean())!.stock, 4);

    const failEvent = {
      eventId: `EVT-${runId}-FAIL`,
      orderId: String(failedTestOrder.body.data._id),
      status: 'failed',
      amount: failedTestOrder.body.data.totalAmount,
      currency: 'INR',
      transactionId: `TXN-${runId}-FAIL`,
    };
    const failRaw = JSON.stringify(failEvent);
    const failSig = crypto
      .createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update(failRaw)
      .digest('hex');

    const failedWebhook = await handleOnlinePaymentWebhook({
      rawBody: failRaw,
      signatureHeader: failSig,
      event: failEvent,
    });
    assert.equal(failedWebhook.order?.paymentStatus, 'failed');
    assert.equal(
      (await Product.findById(prodSimple._id).lean())!.stock,
      6,
      'Gateway FAILED webhook must restore reserved inventory back to 6'
    );
    console.log('PASS [16]: Eligible cancellation restores stock once; paid webhook keeps deduction; failed webhook restores once');

    console.log('ALL 17 CART QUANTITY & STOCK VALIDATION TESTS PASSED!');
  } finally {
    if (origGatewayKey === undefined) delete process.env.PAYMENT_GATEWAY_KEY;
    else process.env.PAYMENT_GATEWAY_KEY = origGatewayKey;
    if (origWebhookSecret === undefined) delete process.env.PAYMENT_WEBHOOK_SECRET;
    else process.env.PAYMENT_WEBHOOK_SECRET = origWebhookSecret;
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdIds.orders.length
        ? Order.deleteMany({ _id: { $in: createdIds.orders } })
        : Promise.resolve(),
      createdIds.users.length
        ? Cart.deleteMany({ customer: { $in: createdIds.users } })
        : Promise.resolve(),
      createdIds.products.length
        ? InventoryMovement.deleteMany({ product: { $in: createdIds.products } })
        : Promise.resolve(),
      createdIds.products.length
        ? Product.deleteMany({ _id: { $in: createdIds.products } })
        : Promise.resolve(),
      createdIds.businesses.length
        ? Business.deleteMany({ _id: { $in: createdIds.businesses } })
        : Promise.resolve(),
      createdIds.categories.length
        ? Category.deleteMany({ _id: { $in: createdIds.categories } })
        : Promise.resolve(),
      createdIds.users.length
        ? User.deleteMany({ _id: { $in: createdIds.users } })
        : Promise.resolve(),
      createdIds.businesses.length
        ? AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } })
        : Promise.resolve(),
      createdIds.orders.length
        ? Notification.deleteMany({ relatedOrder: { $in: createdIds.orders } })
        : Promise.resolve(),
    ]);
    await mongoose.disconnect();
  }
}

runCartQuantityStockValidationTests().catch(err => {
  console.error('cartQuantityStockValidation.test.ts failed:', err);
  process.exit(1);
});
