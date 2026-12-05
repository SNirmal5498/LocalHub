import assert from 'node:assert/strict';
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
  Notification,
  Offer,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import cartRoutes from '../routes/cart.routes.js';
import orderRoutes from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';

async function runOneMerchantPerCheckoutTests() {
  const runId = `ONEMERCH-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    offers: [] as string[],
    orders: [] as string[],
  };
  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Cart.init(),
      Order.init(),
      Offer.init(),
      AuditLog.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9911445566',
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

    const [ownerA, ownerB, cust1, custRace, custLegacy] = await Promise.all([
      makeUser('Store Owner A', 'owner'),
      makeUser('Store Owner B', 'owner'),
      makeUser('SingleCart Shopper 1', 'customer'),
      makeUser('Concurrent Cart Shopper', 'customer'),
      makeUser('Legacy Conflict Shopper', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Apparel`,
      slug: `${runId.toLowerCase()}-apparel`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB, bizSuspended] = await Promise.all([
      Business.create({
        owner: String(ownerA.user._id),
        name: `${runId} Alpha Threads`,
        slug: `${runId.toLowerCase()}-alpha-threads`,
        category: cat.name,
        phone: '9800110011',
        address: '101 Alpha Plaza',
        city: 'Coimbatore',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(ownerB.user._id),
        name: `${runId} Beta Roast`,
        slug: `${runId.toLowerCase()}-beta-roast`,
        category: cat.name,
        phone: '9800110022',
        address: '202 Beta Square',
        city: 'Coimbatore',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(ownerB.user._id),
        name: `${runId} Suspended Outlet`,
        slug: `${runId.toLowerCase()}-suspended-outlet`,
        category: cat.name,
        phone: '9800110033',
        address: '303 Closed Blvd',
        city: 'Coimbatore',
        status: 'suspended',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id), String(bizSuspended._id));

    const varRedId = new mongoose.Types.ObjectId().toString();
    const varBlueId = new mongoose.Types.ObjectId().toString();
    const varInactiveId = new mongoose.Types.ObjectId().toString();

    const [prodA1, prodAVariants, prodB1, prodInactive, prodSuspendedStore] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Alpha Tote`,
        category: cat.name,
        price: 300,
        stock: 25,
        sku: `${runId}-A1`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Alpha Tee`,
        category: cat.name,
        price: 500,
        stock: 40,
        hasVariants: true,
        variantAttributes: ['Color'],
        variants: [
          {
            _id: varRedId,
            name: 'Crimson',
            sku: `${runId}-TEE-RED`,
            options: { Color: 'Crimson' },
            optionSignature: 'Color:Crimson',
            price: 500,
            discountPrice: 450,
            stock: 20,
            images: [],
            isActive: true,
          },
          {
            _id: varBlueId,
            name: 'Cobalt',
            sku: `${runId}-TEE-BLU`,
            options: { Color: 'Cobalt' },
            optionSignature: 'Color:Cobalt',
            price: 500,
            stock: 20,
            images: [],
            isActive: true,
          },
          {
            _id: varInactiveId,
            name: 'Paused Neon',
            sku: `${runId}-TEE-NEO`,
            options: { Color: 'Neon' },
            optionSignature: 'Color:Neon',
            price: 500,
            stock: 10,
            images: [],
            isActive: false,
          },
        ],
        isAvailable: true,
      }),
      Product.create({
        business: String(bizB._id),
        name: `${runId} Beta Espresso`,
        category: cat.name,
        price: 220,
        stock: 30,
        sku: `${runId}-B1`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Paused Cap`,
        category: cat.name,
        price: 150,
        stock: 10,
        isAvailable: false,
      }),
      Product.create({
        business: String(bizSuspended._id),
        name: `${runId} Suspended Mug`,
        category: cat.name,
        price: 180,
        stock: 10,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(
      String(prodA1._id),
      String(prodAVariants._id),
      String(prodB1._id),
      String(prodInactive._id),
      String(prodSuspendedStore._id)
    );

    const app = express();
    app.use(express.json());
    app.use('/api/cart', cartRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0);
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const reqJson = async (
      path: string,
      method: string,
      token?: string,
      payload?: Record<string, any>
    ) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      return { status: res.status, body };
    };

    // =========================================================================
    // [1 & 2] Multiple Products & Multiple Variants from Same Merchant Allowed
    // =========================================================================
    {
      // Unauthenticated cart access rejected (401)
      assert.equal((await reqJson('/cart', 'GET')).status, 401);

      // Add Store A simple product (prodA1, qty 1 = 300)
      const add1 = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodA1._id),
        quantity: 1,
      });
      assert.equal(add1.status, 200);
      assert.equal(add1.body.data.businessId, String(bizA._id));
      assert.equal(add1.body.data.itemCount, 1);

      // Add Store A variant Crimson (450)
      const add2 = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodAVariants._id),
        variantId: varRedId,
        quantity: 1,
      });
      assert.equal(add2.status, 200);

      // Add Store A variant Cobalt (500) -> 3 items from Store A total (300 + 450 + 500 = 1250)
      const add3 = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodAVariants._id),
        variantId: varBlueId,
        quantity: 1,
      });
      assert.equal(add3.status, 200);
      assert.equal(add3.body.data.businessId, String(bizA._id));
      assert.equal(add3.body.data.items.length, 3);
      assert.equal(add3.body.data.subtotal, 1250);

      // Unavailable product, inactive variant & suspended merchant rejected
      assert.equal(
        (
          await reqJson('/cart/items', 'POST', cust1.token, {
            productId: String(prodInactive._id),
            quantity: 1,
          })
        ).status,
        400
      );
      assert.equal(
        (
          await reqJson('/cart/items', 'POST', cust1.token, {
            productId: String(prodAVariants._id),
            variantId: varInactiveId,
            quantity: 1,
          })
        ).status,
        400
      );
      assert.equal(
        (
          await reqJson('/cart/items', 'POST', cust1.token, {
            productId: String(prodSuspendedStore._id),
            quantity: 1,
            replaceCart: true,
          })
        ).status,
        400
      );

      console.log('PASS [1-2]: Multiple products & multiple variants from same store added cleanly');
    }

    // =========================================================================
    // [3, 4, 6 & 7] Cross-Merchant Conflict, Keep Current Cart & Spoofed businessId Blocked
    // =========================================================================
    {
      // Attempt adding Store B item while Store A is in cart -> 409 CROSS_MERCHANT_CART_CONFLICT
      const conflictAdd = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodB1._id),
        quantity: 2,
      });
      assert.equal(conflictAdd.status, 409);
      assert.equal(conflictAdd.body.code, 'CROSS_MERCHANT_CART_CONFLICT');
      assert.match(conflictAdd.body.message, /another store/i);
      assert.equal(conflictAdd.body.data.currentBusiness.businessId, String(bizA._id));
      assert.equal(conflictAdd.body.data.requestedBusiness.businessId, String(bizB._id));

      // Attempt bypassing by spoofing Store A's businessId for Store B's product! -> 400 CROSS_MERCHANT_SPOOF
      const spoofAdd = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodB1._id),
        businessId: String(bizA._id),
        quantity: 1,
      });
      assert.equal(spoofAdd.status, 400);
      assert.equal(spoofAdd.body.code, 'CROSS_MERCHANT_SPOOF');

      // Updating cart with a product from another store -> blocked (409)
      const crossUpdate = await reqJson('/cart/items', 'PUT', cust1.token, {
        productId: String(prodB1._id),
        quantity: 2,
      });
      assert.equal(crossUpdate.status, 409);
      assert.equal(crossUpdate.body.code, 'CROSS_MERCHANT_CART_CONFLICT');

      // Confirm Keep Current Cart preserved ALL 3 Store A items intact
      const cartAfter = await reqJson('/cart', 'GET', cust1.token);
      assert.equal(cartAfter.status, 200);
      assert.equal(cartAfter.body.data.businessId, String(bizA._id));
      assert.equal(cartAfter.body.data.items.length, 3);
      console.log('PASS [3,4,6,7]: Cross-merchant conflict, keep-cart preservation & businessId spoof block verified');
    }

    // =========================================================================
    // [5 & 9] Switch Store Confirmation (replaceCart: true) & Reset Merchant on Empty Cart
    // =========================================================================
    {
      // User explicitly confirms "Clear Cart and Switch Store"
      const switchRes = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodB1._id),
        quantity: 2,
        replaceCart: true,
      });
      assert.equal(switchRes.status, 200);
      assert.equal(switchRes.body.switchedStore, true);
      assert.equal(switchRes.body.data.businessId, String(bizB._id));
      assert.equal(switchRes.body.data.items.length, 1);
      assert.equal(switchRes.body.data.items[0].productId, String(prodB1._id));
      assert.equal(switchRes.body.data.subtotal, 440); // 2 * 220

      // Remove final item -> resets businessId & businessName strictly to null!
      const remRes = await reqJson(`/cart/items/${prodB1._id}`, 'DELETE', cust1.token);
      assert.equal(remRes.status, 200);
      assert.equal(remRes.body.data.items.length, 0);
      assert.equal(remRes.body.data.businessId, null);
      assert.equal(remRes.body.data.businessName, null);

      const dbEmptyCart = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(dbEmptyCart!.businessId, null);
      assert.equal(dbEmptyCart!.items.length, 0);

      // Now adding Store A item after empty succeeds cleanly without conflict, and qty=0 update also resets businessId!
      const reAddA = await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodA1._id),
        quantity: 1,
      });
      assert.equal(reAddA.status, 200);
      assert.equal(reAddA.body.data.businessId, String(bizA._id));

      const zeroUpdate = await reqJson('/cart/items', 'PUT', cust1.token, {
        productId: String(prodA1._id),
        quantity: 0,
      });
      assert.equal(zeroUpdate.status, 200);
      assert.equal(zeroUpdate.body.data.businessId, null);
      assert.equal(zeroUpdate.body.data.items.length, 0);

      console.log('PASS [5,9]: Store switch replacement & merchant reset on final item removal verified');
    }

    // =========================================================================
    // [10, 11 & 14] Checkout Validation & Single Merchant Order Creation (Never Splitting)
    // =========================================================================
    {
      // Re-populate Store A cart with 2 products (prodA1 + prodAVariants Crimson)
      await reqJson('/cart/items', 'POST', cust1.token, { productId: String(prodA1._id), quantity: 1 });
      await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodAVariants._id),
        variantId: varRedId,
        quantity: 1,
      });

      // Multi-merchant /orders & /pricing/checkout-quote & /pricing/cart-validate REJECTED
      const multiOrder = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodA1._id), quantity: 1 },
          { productId: String(prodB1._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9911445566',
      });
      assert.equal(multiOrder.status, 400);
      assert.equal(multiOrder.body.code, 'CROSS_MERCHANT_CHECKOUT_REJECTED');

      const multiQuote = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodA1._id), quantity: 1 },
          { productId: String(prodB1._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
      });
      assert.equal(multiQuote.status, 400);
      assert.equal(multiQuote.body.code, 'CROSS_MERCHANT_CHECKOUT_REJECTED');

      // Checkout claiming wrong businessId for valid Store A cart rejected
      const wrongBizFromCart = await reqJson('/orders', 'POST', cust1.token, {
        fromCart: true,
        businessId: String(bizB._id),
        deliveryType: 'pickup',
        phone: '9911445566',
      });
      assert.equal(wrongBizFromCart.status, 400);
      assert.equal(wrongBizFromCart.body.code, 'CROSS_MERCHANT_CHECKOUT_REJECTED');

      // Valid fromCart checkout creates STRICTLY ONE Store A order (total = 300 + 450 = 750) and clears persisted Cart!
      const validFromCart = await reqJson('/orders', 'POST', cust1.token, {
        fromCart: true,
        deliveryType: 'pickup',
        phone: '9911445566',
      });
      assert.equal(validFromCart.status, 201, JSON.stringify(validFromCart.body));
      createdIds.orders.push(String(validFromCart.body.data._id));
      assert.equal(String(validFromCart.body.data.business), String(bizA._id));
      assert.equal(validFromCart.body.data.items.length, 2);
      assert.equal(validFromCart.body.data.totalAmount, 750);

      // Stock deducted accurately
      assert.equal((await Product.findById(prodA1._id).lean())!.stock, 24);

      // Cart cleared cleanly after order
      const afterOrderCart = await reqJson('/cart', 'GET', cust1.token);
      assert.equal(afterOrderCart.body.data.items.length, 0);
      assert.equal(afterOrderCart.body.data.businessId, null);

      console.log('PASS [10,11,14]: Single-merchant checkout, stock deduction & post-order cart reset verified');
    }

    // =========================================================================
    // [8 & 13] Legacy Multi-Merchant Cart Recoverable Handling & Suspended Merchant
    // =========================================================================
    {
      // Directly insert a legacy corrupted DB cart containing BOTH Store A and Store B items
      await Cart.create({
        _id: new mongoose.Types.ObjectId().toString(),
        customer: String(custLegacy.user._id),
        businessId: String(bizA._id),
        businessName: bizA.name,
        items: [
          { productId: String(prodA1._id), variantId: null, quantity: 2, addedAt: new Date() },
          { productId: String(prodB1._id), variantId: null, quantity: 1, addedAt: new Date() },
        ],
      });

      // GET /api/cart NEVER silently deletes items -> surfaces recoverable conflictingStores!
      const legGet = await reqJson('/cart', 'GET', custLegacy.token);
      assert.equal(legGet.status, 200);
      assert.equal(legGet.body.data.hasMultiMerchantConflict, true);
      assert.equal(legGet.body.data.conflictingStores.length, 2);
      assert.equal(legGet.body.data.items.length, 2);

      // Attempting checkout from legacy multi-merchant cart rejected 409 (never auto-splits!)
      const legOrder = await reqJson('/orders', 'POST', custLegacy.token, {
        fromCart: true,
        deliveryType: 'pickup',
        phone: '9911445566',
      });
      assert.equal(legOrder.status, 409);
      assert.equal(legOrder.body.code, 'LEGACY_MULTI_MERCHANT_CART');

      // Resolving conflict keeping only bizA recovers cleanly without errors
      const resConf = await reqJson('/cart/resolve-conflict', 'POST', custLegacy.token, {
        keepBusinessId: String(bizA._id),
      });
      assert.equal(resConf.status, 200);
      assert.equal(resConf.body.data.hasMultiMerchantConflict, false);
      assert.equal(resConf.body.data.businessId, String(bizA._id));
      assert.equal(resConf.body.data.items.length, 1);
      assert.equal(resConf.body.data.items[0].productId, String(prodA1._id));

      // Verify suspended merchant edge case: suspend bizA -> GET /cart reports hasSuspendedMerchant: true cleanly
      await Business.findByIdAndUpdate(bizA._id, { status: 'suspended' });
      const suspCart = await reqJson('/cart', 'GET', custLegacy.token);
      assert.equal(suspCart.status, 200);
      assert.equal(suspCart.body.data.hasSuspendedMerchant, true);
      assert.equal(suspCart.body.data.businessActive, false);
      await Business.findByIdAndUpdate(bizA._id, { status: 'active' });

      // Guest cart multi-merchant merge check refused cleanly with 409
      const badMerge = await reqJson('/cart/sync-guest', 'POST', custLegacy.token, {
        items: [
          { productId: String(prodA1._id), quantity: 1 },
          { productId: String(prodB1._id), quantity: 1 },
        ],
      });
      assert.equal(badMerge.status, 409);
      assert.equal(badMerge.body.code, 'LEGACY_MULTI_MERCHANT_CART');

      console.log('PASS [8,13]: Legacy multi-merchant recovery & suspended store handling verified');
    }

    // =========================================================================
    // [8 Concurrent Edge Case] Simultaneous Multi-Merchant Cart Requests
    // =========================================================================
    {
      // Race Store A vs Store B on custRace's initially empty cart at the exact same instant
      const [rA, rB] = await Promise.all([
        reqJson('/cart/items', 'POST', custRace.token, {
          productId: String(prodA1._id),
          quantity: 1,
        }),
        reqJson('/cart/items', 'POST', custRace.token, {
          productId: String(prodB1._id),
          quantity: 1,
        }),
      ]);

      const successes = [rA, rB].filter(r => r.status === 200);
      const conflicts = [rA, rB].filter(r => r.status === 409);
      assert.equal(successes.length, 1, `Expected strictly 1 winner in concurrent cross-store cart race, got ${successes.length}`);
      assert.equal(conflicts.length, 1, 'Losing store in concurrent race must get 409 conflict');

      const finalRaceCart = await Cart.findOne({ customer: String(custRace.user._id) }).lean();
      assert.ok(finalRaceCart);
      assert.equal(finalRaceCart!.items.length, 1);

      console.log('PASS [Concurrency]: Concurrent Store A vs Store B race resulted strictly in 1 store (1 winner, 1 409)');
    }

    console.log('\nALL ONE MERCHANT PER CHECKOUT TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.users.length > 0) {
        await Cart.deleteMany({ customer: { $in: createdIds.users } });
        await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
      }
      if (createdIds.offers.length > 0) await Offer.deleteMany({ _id: { $in: createdIds.offers } });
      if (createdIds.products.length > 0) await Product.deleteMany({ _id: { $in: createdIds.products } });
      if (createdIds.businesses.length > 0) await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      if (createdIds.categories.length > 0) await Category.deleteMany({ _id: { $in: createdIds.categories } });
      if (createdIds.users.length > 0) await User.deleteMany({ _id: { $in: createdIds.users } });
      await mongoose.disconnect();
    }
  }
}

runOneMerchantPerCheckoutTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('One-merchant-per-checkout test failed:', err);
    process.exit(1);
  });
