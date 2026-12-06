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
  DeliveryZone,
  InventoryMovement,
  Notification,
  Offer,
  OfferRedemption,
  Order,
  OrderIdempotency,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import cartRoutes from '../routes/cart.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes, { clearOrderReorderRateLimitsForTesting } from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';

async function runOrderHistoryReorderTests() {
  const runId = `ORDHIST-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    categories: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    zones: [] as string[],
    offers: [] as string[],
    orders: [] as string[],
  };
  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    clearOrderReorderRateLimitsForTesting();

    await Promise.all([
      User.init(),
      Category.init(),
      Business.init(),
      Product.init(),
      DeliveryZone.init(),
      Offer.init(),
      OfferRedemption.init(),
      Order.init(),
      OrderIdempotency.init(),
      Cart.init(),
      InventoryMovement.init(),
      AuditLog.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876540001',
        password: 'hashed_password_placeholder',
        role,
        status: 'active',
        addresses:
          role === 'customer'
            ? [
                {
                  _id: new mongoose.Types.ObjectId().toString(),
                  fullName: name,
                  phone: '9876540001',
                  addressType: 'Home',
                  label: 'Original Snapshot Home',
                  houseNumber: '11A',
                  street: 'First Street',
                  area: 'RS Puram',
                  landmark: 'Near Park',
                  city: 'Coimbatore',
                  state: 'Tamil Nadu',
                  postalCode: '641002',
                  country: 'India',
                  isDefault: true,
                },
              ]
            : [],
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [merchantA, merchantB, cust1, cust2, custEmpty] = await Promise.all([
      makeUser('Hist Merchant A', 'owner'),
      makeUser('Hist Merchant B', 'owner'),
      makeUser('Hist Customer 1', 'customer'),
      makeUser('Hist Customer 2', 'customer'),
      makeUser('Hist Empty Customer', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Specialty Foods`,
      slug: `${runId.toLowerCase()}-specialty`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Fresh Pantry`,
        slug: `${runId.toLowerCase()}-fresh-pantry`,
        category: cat.name,
        phone: '9811188001',
        address: '10 Pantry Rd',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641002',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 0,
        deliveryConfig: {
          enforceZones: false,
          defaultDeliveryFee: 45,
          freeDeliveryThreshold: null,
          estimatedTimeMin: 20,
          estimatedTimeMax: 35,
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Other Bakery`,
        slug: `${runId.toLowerCase()}-other-bakery`,
        category: cat.name,
        phone: '9822288002',
        address: '20 Bakery Ln',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641002',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 0,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id));

    const varActiveId = new mongoose.Types.ObjectId().toString();
    const varDisabledId = new mongoose.Types.ObjectId().toString();

    const [prodAvail, prodLimited, prodToDelete, prodToPause, prodVar, prodBizB] =
      await Promise.all([
        Product.create({
          business: String(bizA._id),
          name: `${runId} Organic Honey`,
          description: 'Raw forest honey',
          category: cat.name,
          categoryId: String(cat._id),
          price: 200,
          sku: `${runId}-HONEY`,
          stock: 25,
          isAvailable: true,
          images: ['https://example.com/honey.jpg'],
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Almond Butter`,
          description: 'Stone ground butter',
          category: cat.name,
          categoryId: String(cat._id),
          price: 300,
          sku: `${runId}-ALMOND`,
          stock: 15,
          isAvailable: true,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Seasonal Fig Jam`,
          description: 'Will be soft deleted',
          category: cat.name,
          categoryId: String(cat._id),
          price: 180,
          sku: `${runId}-FIG`,
          stock: 10,
          isAvailable: true,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Brioche Loaf`,
          description: 'Will be paused later',
          category: cat.name,
          categoryId: String(cat._id),
          price: 120,
          sku: `${runId}-BRIOCHE`,
          stock: 10,
          isAvailable: true,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Espresso Pack`,
          description: 'Multi-variant coffee',
          category: cat.name,
          categoryId: String(cat._id),
          price: 250,
          sku: `${runId}-ESP-BASE`,
          stock: 14,
          hasVariants: true,
          variantAttributes: ['Size'],
          variants: [
            {
              _id: varActiveId,
              name: '250g Whole',
              sku: `${runId}-ESP-250`,
              optionSignature: 'Size=250g Whole',
              price: 250,
              stock: 8,
              isActive: true,
              options: { Size: '250g Whole' },
            },
            {
              _id: varDisabledId,
              name: '500g Ground',
              sku: `${runId}-ESP-500`,
              optionSignature: 'Size=500g Ground',
              price: 450,
              stock: 6,
              isActive: true,
              options: { Size: '500g Ground' },
            },
          ],
          isAvailable: true,
        }),
        Product.create({
          business: String(bizB._id),
          name: `${runId} Sourdough Boule`,
          description: 'Bakery item',
          category: cat.name,
          categoryId: String(cat._id),
          price: 160,
          sku: `${runId}-BREAD-B`,
          stock: 10,
          isAvailable: true,
        }),
      ]);
    createdIds.products.push(
      String(prodAvail._id),
      String(prodLimited._id),
      String(prodToDelete._id),
      String(prodToPause._id),
      String(prodVar._id),
      String(prodBizB._id)
    );

    const now = Date.now();
    const coupon50 = await Offer.create({
      business: String(bizA._id),
      createdBy: String(merchantA.user._id),
      title: 'Hist ₹50 Off',
      discountType: 'fixed',
      discountValue: 50,
      scope: 'storewide',
      couponCode: 'HIST50',
      startDate: new Date(now - 86400000),
      endDate: new Date(now + 7 * 86400000),
      minimumOrder: 100,
      isActive: true,
    });
    createdIds.offers.push(String(coupon50._id));

    const app = express();
    app.use(express.json());
    app.use('/api/cart', cartRoutes);
    app.use('/api/offers', offerRoutes);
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
      body?: Record<string, any>,
      extraHeaders?: Record<string, string>
    ) => {
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(extraHeaders || {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const json: any = await res.json().catch(() => ({}));
      return { status: res.status, body: json };
    };

    const cust1AddrId = String((cust1.user.addresses as any)[0]._id);

    // Create 3 orders for cust1 with distinct timestamps & statuses, and 1 for cust2
    const o1Res = await reqJson('/orders', 'POST', cust1.token, {
      businessId: String(bizA._id),
      items: [
        { productId: String(prodAvail._id), quantity: 1 }, // 200
        { productId: String(prodLimited._id), quantity: 5 }, // 1500
      ],
      deliveryType: 'delivery',
      deliveryAddressId: cust1AddrId,
      couponCode: 'HIST50',
      phone: '9876540001',
    });
    assert.equal(o1Res.status, 201, JSON.stringify(o1Res.body));
    const order1 = o1Res.body.data;
    createdIds.orders.push(String(order1._id));

    const o2Res = await reqJson('/orders', 'POST', cust1.token, {
      businessId: String(bizA._id),
      items: [
        { productId: String(prodAvail._id), quantity: 1 },
        { productId: String(prodToDelete._id), quantity: 1 },
        { productId: String(prodToPause._id), quantity: 1 },
        { productId: String(prodVar._id), variantId: varDisabledId, quantity: 1 },
      ],
      deliveryType: 'pickup',
      phone: '9876540001',
    });
    assert.equal(o2Res.status, 201, JSON.stringify(o2Res.body));
    const order2 = o2Res.body.data;
    createdIds.orders.push(String(order2._id));

    const o3Res = await reqJson('/orders', 'POST', cust1.token, {
      businessId: String(bizA._id),
      items: [{ productId: String(prodVar._id), variantId: varActiveId, quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9876540001',
    });
    assert.equal(o3Res.status, 201, JSON.stringify(o3Res.body));
    const order3 = o3Res.body.data;
    createdIds.orders.push(String(order3._id));

    // Set deterministic descending timestamps & varied order statuses for filter/sort testing
    const tBase = Date.now() - 300_000;
    await Promise.all([
      Order.updateOne({ _id: order1._id }, { $set: { createdAt: new Date(tBase + 10_000), orderStatus: 'Completed' } }),
      Order.updateOne({ _id: order2._id }, { $set: { createdAt: new Date(tBase + 20_000), orderStatus: 'Preparing' } }),
      Order.updateOne({ _id: order3._id }, { $set: { createdAt: new Date(tBase + 30_000), orderStatus: 'Pending' } }),
    ]);

    const otherCustOrderRes = await reqJson('/orders', 'POST', cust2.token, {
      businessId: String(bizB._id),
      items: [{ productId: String(prodBizB._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9876549999',
    });
    assert.equal(otherCustOrderRes.status, 201);
    const otherCustOrder = otherCustOrderRes.body.data;
    createdIds.orders.push(String(otherCustOrder._id));

    // 1, 2, 3 & 4. Order history isolation, newest-first sorting, pagination, filters & empty state
    {
      // Unauthenticated blocked
      assert.equal((await reqJson('/orders/my-orders', 'GET')).status, 401);

      // Spoofed customerId param blocked (403)
      const spoofCust = await reqJson(
        `/orders/my-orders?customerId=${cust2.user._id}`,
        'GET',
        cust1.token
      );
      assert.equal(spoofCust.status, 403);

      // Newest-first + summary sanitization
      const histAll = await reqJson('/orders/my-orders', 'GET', cust1.token);
      assert.equal(histAll.status, 200);
      assert.equal(histAll.body.data.length, 3);
      assert.equal(histAll.body.data[0]._id, String(order3._id));
      assert.equal(histAll.body.data[1]._id, String(order2._id));
      assert.equal(histAll.body.data[2]._id, String(order1._id));
      assert.equal(histAll.body.data[0].financialSnapshot, undefined);
      assert.equal(histAll.body.data[0].paymentHistory, undefined);
      assert.equal(histAll.body.data[2].previewImage, 'https://example.com/honey.jpg');

      // Pagination page 1 & page 2 with limit=2
      const p1 = await reqJson('/orders/my-orders?page=1&limit=2', 'GET', cust1.token);
      assert.equal(p1.status, 200);
      assert.equal(p1.body.data.length, 2);
      assert.equal(p1.body.pagination.total, 3);
      assert.equal(p1.body.pagination.totalPages, 2);
      assert.equal(p1.body.pagination.hasNextPage, true);
      assert.equal(p1.body.pagination.hasPrevPage, false);

      const p2 = await reqJson('/orders/my-orders?page=2&limit=2', 'GET', cust1.token);
      assert.equal(p2.status, 200);
      assert.equal(p2.body.data.length, 1);
      assert.equal(p2.body.data[0]._id, String(order1._id));
      assert.equal(p2.body.pagination.hasNextPage, false);
      assert.equal(p2.body.pagination.hasPrevPage, true);

      // Status & fulfilment filters + invalid validation
      const filteredDeliv = await reqJson(
        '/orders/my-orders?status=Delivered&deliveryType=delivery',
        'GET',
        cust1.token
      );
      assert.equal(filteredDeliv.status, 200);
      assert.equal(filteredDeliv.body.data.length, 1);
      assert.equal(filteredDeliv.body.data[0]._id, String(order1._id));

      assert.equal((await reqJson('/orders/my-orders?page=0', 'GET', cust1.token)).status, 400);
      assert.equal((await reqJson('/orders/my-orders?status=Rocket', 'GET', cust1.token)).status, 400);

      // Empty state customer
      const emptyRes = await reqJson('/orders/my-orders', 'GET', custEmpty.token);
      assert.equal(emptyRes.status, 200);
      assert.equal(emptyRes.body.data.length, 0);
      assert.equal(emptyRes.body.pagination.total, 0);
      console.log('PASS [1,2,3,4]: Order history isolation, newest-first order, pagination, filters & empty state verified');
    }

    // 5, 6, 7 & 8. Order details ownership + immutable historical item prices & saved delivery address snapshot
    {
      // Mutate product price AND mutate/delete customer's saved address after order1 was placed
      await Product.findByIdAndUpdate(prodAvail._id, { price: 275 });
      await User.findByIdAndUpdate(cust1.user._id, {
        $set: {
          'addresses.0.street': 'Edited Future Street 999',
          'addresses.0.postalCode': '641099',
        },
      });

      const det1 = await reqJson(`/orders/${order1._id}`, 'GET', cust1.token);
      assert.equal(det1.status, 200);
      assert.equal(det1.body.data.items[0].price, 200, 'Historical purchase price unchanged');
      assert.equal(det1.body.data.deliveryAddress.street, '11A, First Street', 'Historical address unchanged');
      assert.equal(det1.body.data.deliveryAddress.postalCode, '641002');
      assert.equal(det1.body.data.discount, 50);
      assert.equal(det1.body.data.deliveryFee, 45);
      assert.equal(det1.body.data.financialSnapshot, undefined, 'Merchant commission hidden from customer');

      // Other customer blocked (403)
      assert.equal((await reqJson(`/orders/${order1._id}`, 'GET', cust2.token)).status, 403);
      assert.equal((await reqJson(`/orders/${order1._id}/reorder`, 'POST', cust2.token)).status, 403);
      console.log('PASS [5,6,7,8]: Order details ownership, immutable prices & immutable address snapshot verified');
    }

    // 9, 10, 12 & 16. Reorder uses LIVE prices, caps insufficient stock cleanly, and NEVER copies historical discounts or delivery fees
    {
      // prodAvail is now ₹275 (was ₹200); reduce prodLimited stock from 10 to 2 (order1 requested 5)
      await Product.findByIdAndUpdate(prodLimited._id, { stock: 2 });

      const re1 = await reqJson(
        `/orders/${order1._id}/reorder`,
        'POST',
        cust1.token,
        {},
        { 'Idempotency-Key': `${runId}-re-001` }
      );
      assert.equal(re1.status, 200, JSON.stringify(re1.body));
      assert.equal(re1.body.data.partialSuccess, true);

      const honeyAdded = re1.body.data.addedItems.find(
        (a: any) => a.productId === String(prodAvail._id)
      );
      const almondAdded = re1.body.data.addedItems.find(
        (a: any) => a.productId === String(prodLimited._id)
      );
      assert.equal(honeyAdded.addedQuantity, 1);
      assert.equal(honeyAdded.unitPrice, 275, 'Uses live price 275, not historical 200');
      assert.equal(honeyAdded.previousOrderPrice, 200);
      assert.equal(honeyAdded.priceChanged, true);

      assert.equal(almondAdded.addedQuantity, 2, 'Capped cleanly at available stock 2');
      assert.equal(re1.body.data.adjustedItems.length, 1);

      const cartAfter = re1.body.data.cart;
      assert.equal(cartAfter.couponCode, null, 'Historical HIST50 coupon NOT copied');
      assert.equal(cartAfter.discount, 0, 'Historical discount NOT copied');
      assert.equal(cartAfter.deliveryFee, undefined, 'Historical deliveryFee NOT in cart');
      assert.equal(cartAfter.subtotal, 275 + 2 * 300, 'Cart subtotal recalculated at live prices (875)');
      console.log('PASS [9,10,12,16]: Live price reorder, insufficient stock clamp, and zero copied discount/delivery verified');
    }

    // 17. Repeated reorder with identical Idempotency-Key does NOT double-add cart items; rate limit enforced (429)
    {
      const replayRe = await reqJson(
        `/orders/${order1._id}/reorder`,
        'POST',
        cust1.token,
        {},
        { 'Idempotency-Key': `${runId}-re-001` }
      );
      assert.equal(replayRe.status, 200);
      assert.equal(replayRe.body.idempotentReplay, true);
      const dbCart = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(
        dbCart!.items.find((i: any) => String(i.productId) === String(prodAvail._id))?.quantity,
        1,
        'Idempotent reorder replay did not double-increment cart quantity'
      );
      console.log('PASS [17]: Repeated reorder with Idempotency-Key deduplicated safely');
    }

    // 11, 13 & 14. Reorder mixed availability: deleted product, paused product, inactive variant skipped; available item added!
    {
      // Clear cust1 cart first cleanly
      await reqJson('/cart', 'DELETE', cust1.token);

      await Product.findByIdAndUpdate(prodToDelete._id, { isDeleted: true });
      await Product.findByIdAndUpdate(prodToPause._id, { isAvailable: false });
      await Product.updateOne(
        { _id: prodVar._id, 'variants._id': varDisabledId },
        { $set: { 'variants.$.isActive': false } }
      );

      const mixedRe = await reqJson(`/orders/${order2._id}/reorder`, 'POST', cust1.token, {});
      assert.equal(mixedRe.status, 200, JSON.stringify(mixedRe.body));
      assert.equal(mixedRe.body.data.partialSuccess, true);
      assert.equal(mixedRe.body.data.addedItems.length, 1);
      assert.equal(mixedRe.body.data.addedItems[0].productId, String(prodAvail._id));

      const reasons = new Map(
        mixedRe.body.data.unavailableItems.map((u: any) => [u.productId, u.reason])
      );
      assert.equal(reasons.get(String(prodToDelete._id)), 'deleted');
      assert.equal(reasons.get(String(prodToPause._id)), 'product_unavailable');
      assert.equal(reasons.get(String(prodVar._id)), 'variant_unavailable');

      // Pause prodAvail too so order2 has ZERO available items -> returns 400 NO_REORDERABLE_ITEMS without altering cart!
      await Product.findByIdAndUpdate(prodAvail._id, { isAvailable: false });
      const allUnavail = await reqJson(`/orders/${order2._id}/reorder`, 'POST', cust1.token, {});
      assert.equal(allUnavail.status, 400);
      assert.equal(allUnavail.body.code, 'NO_REORDERABLE_ITEMS');
      assert.equal(allUnavail.body.data.unavailableItems.length, 4);
      const preservedCart = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(preservedCart?.items.length, 1, 'Existing cart left untouched when 0 items reorderable');
      await Product.findByIdAndUpdate(prodAvail._id, { isAvailable: true });
      console.log('PASS [11,13,14]: Deleted products, inactive products & inactive variants handled transparently');
    }

    // 15. Cross-merchant cart conflict during reorder + legacy multi-merchant historical order check
    {
      // cust2 has an active item from bizB (or add bizB item to cust2 cart) and tries to reorder or cust1 switches stores
      await reqJson('/cart/items', 'POST', cust2.token, {
        productId: String(prodBizB._id),
        quantity: 1,
      });
      // Give cust2 an order at bizA cleanly first, or have cust1 hold prodBizB in cart then reorder order3 (bizA)
      await reqJson('/cart', 'DELETE', cust1.token);
      await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodBizB._id),
        quantity: 1,
      });

      const conflictRe = await reqJson(`/orders/${order3._id}/reorder`, 'POST', cust1.token, {});
      assert.equal(conflictRe.status, 409);
      assert.equal(conflictRe.body.code, 'CROSS_MERCHANT_CART_CONFLICT');
      assert.equal(conflictRe.body.data.currentBusiness.businessId, String(bizB._id));
      assert.equal(conflictRe.body.data.requestedBusiness.businessId, String(bizA._id));
      assert.equal(
        (await Cart.findOne({ customer: String(cust1.user._id) }))?.items[0].productId,
        String(prodBizB._id),
        'Different merchant cart NOT overwritten without confirmation'
      );

      // Confirm replaceCart: true clears old store and adds bizA variant item
      const replaceRe = await reqJson(`/orders/${order3._id}/reorder`, 'POST', cust1.token, {
        replaceCart: true,
      });
      assert.equal(replaceRe.status, 200, JSON.stringify(replaceRe.body));
      assert.equal(replaceRe.body.data.cart.businessId, String(bizA._id));
      assert.equal(replaceRe.body.data.cart.items[0].variantId, varActiveId);

      // Legacy multi-merchant historical order safety check
      const legacyMultiOrder = await Order.create({
        orderNumber: `LEG-${Date.now()}`,
        customer: String(cust1.user._id),
        customerName: cust1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        phone: '9876540001',
        items: [
          {
            product: String(prodAvail._id),
            name: prodAvail.name,
            price: 200,
            lineSubtotal: 200,
            quantity: 1,
          },
          {
            product: String(prodBizB._id),
            name: prodBizB.name,
            price: 160,
            lineSubtotal: 160,
            quantity: 1,
          },
        ],
        subtotal: 360,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 360,
        deliveryType: 'pickup',
        orderStatus: 'Completed',
        paymentStatus: 'paid',
      });
      createdIds.orders.push(String(legacyMultiOrder._id));

      const legacyMultiRe = await reqJson(
        `/orders/${legacyMultiOrder._id}/reorder`,
        'POST',
        cust1.token,
        {}
      );
      assert.equal(legacyMultiRe.status, 409);
      assert.equal(legacyMultiRe.body.code, 'LEGACY_MULTI_MERCHANT_ORDER_REORDER');
      console.log('PASS [15]: Cross-merchant conflict & legacy multi-merchant order safety verified');
    }

    // 18 & Rate-limit check. Checkout from reordered cart works cleanly + reorder rate limiter enforces 429
    {
      const checkoutReordered = await reqJson('/orders', 'POST', cust1.token, {
        fromCart: true,
        deliveryType: 'pickup',
        phone: '9876540001',
      });
      assert.equal(checkoutReordered.status, 201, JSON.stringify(checkoutReordered.body));
      createdIds.orders.push(String(checkoutReordered.body.data._id));
      assert.equal(checkoutReordered.body.data.paymentStatus, 'pending');
      assert.equal(checkoutReordered.body.data.orderStatus, 'Pending');

      clearOrderReorderRateLimitsForTesting();
      for (let i = 0; i < 20; i++) {
        const r = await reqJson(`/orders/${order3._id}/reorder`, 'POST', cust1.token, {
          idempotencyKey: `${runId}-rl-${i}`,
        });
        assert.notEqual(r.status, 429);
      }
      const blocked429 = await reqJson(`/orders/${order3._id}/reorder`, 'POST', cust1.token, {});
      assert.equal(blocked429.status, 429);
      clearOrderReorderRateLimitsForTesting();
      console.log('PASS [18]: Checkout from reordered cart & reorder rate limiting (429) verified');
    }

    console.log('ALL 18 ORDER HISTORY & REORDER TESTS PASSED!');
  } finally {
    clearOrderReorderRateLimitsForTesting();
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdIds.orders.length
        ? InventoryMovement.deleteMany({ orderId: { $in: createdIds.orders } })
        : Promise.resolve(),
      createdIds.orders.length
        ? OfferRedemption.deleteMany({ order: { $in: createdIds.orders } })
        : Promise.resolve(),
      createdIds.orders.length
        ? Order.deleteMany({ _id: { $in: createdIds.orders } })
        : Promise.resolve(),
      createdIds.users.length
        ? OrderIdempotency.deleteMany({ customer: { $in: createdIds.users } })
        : Promise.resolve(),
      createdIds.users.length
        ? Cart.deleteMany({ customer: { $in: createdIds.users } })
        : Promise.resolve(),
      createdIds.offers.length
        ? Offer.deleteMany({ _id: { $in: createdIds.offers } })
        : Promise.resolve(),
      createdIds.zones.length
        ? DeliveryZone.deleteMany({ _id: { $in: createdIds.zones } })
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
        ? Notification.deleteMany({ relatedId: { $in: createdIds.orders } })
        : Promise.resolve(),
    ]);
    await mongoose.disconnect();
  }
}

runOrderHistoryReorderTests().catch(err => {
  console.error('orderHistoryReorder.test.ts failed:', err);
  process.exit(1);
});
