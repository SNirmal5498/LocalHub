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
import { createOrderWithConfirmationResult } from '../services/order.service.js';
import cartRoutes from '../routes/cart.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';

async function runOrderConfirmationTests() {
  const runId = `ORDCONF-${Date.now()}`;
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
        phone: '9876501234',
        password: 'hashed_password_placeholder',
        role,
        status: 'active',
        addresses:
          role === 'customer'
            ? [
                {
                  _id: new mongoose.Types.ObjectId().toString(),
                  fullName: name,
                  phone: '9876501234',
                  addressType: 'Home',
                  label: 'Home',
                  houseNumber: '42B',
                  street: 'Race Course Road',
                  area: 'Gopalapuram',
                  landmark: 'Near Clock Tower',
                  city: 'Coimbatore',
                  state: 'Tamil Nadu',
                  postalCode: '641001',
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

    const [merchantA, merchantB, cust1, cust2] = await Promise.all([
      makeUser('Conf Merchant A', 'owner'),
      makeUser('Conf Merchant B', 'owner'),
      makeUser('Conf Customer 1', 'customer'),
      makeUser('Conf Customer 2', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Roasters`,
      slug: `${runId.toLowerCase()}-roasters`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Artisan Roasters`,
        slug: `${runId.toLowerCase()}-artisan-roasters`,
        category: cat.name,
        phone: '9811199001',
        address: '10 Roastery Ln',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 200,
        minOrderAmountPaise: 20000,
        deliveryConfig: {
          enforceZones: true,
          defaultDeliveryFee: 40,
          freeDeliveryThreshold: 1000,
          estimatedTimeMin: 25,
          estimatedTimeMax: 40,
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Spice Mart`,
        slug: `${runId.toLowerCase()}-spice-mart`,
        category: cat.name,
        phone: '9822299002',
        address: '20 Spice St',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 0,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id));

    const zoneA = await DeliveryZone.create({
      business: String(bizA._id),
      name: 'Central Coimbatore',
      zoneType: 'pincode',
      postalCodes: ['641001'],
      pricingType: 'fixed',
      deliveryFee: 40,
      minOrderAmount: 0,
      estimatedTimeMin: 20,
      estimatedTimeMax: 35,
      isActive: true,
    });
    createdIds.zones.push(String(zoneA._id));

    const variantId1 = new mongoose.Types.ObjectId().toString();
    const [prodMain, prodVariant, prodUnavailable, prodLowStock, prodOtherBiz, prodExtra] =
      await Promise.all([
        Product.create({
          business: String(bizA._id),
          name: `${runId} Estate Roast`,
          description: 'Single origin beans',
          category: cat.name,
          categoryId: String(cat._id),
          price: 300,
          discountPrice: 250,
          sku: `${runId}-ROAST-250`,
          stock: 20,
          isAvailable: true,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Grind Blend`,
          description: 'Multi-variant coffee',
          category: cat.name,
          categoryId: String(cat._id),
          price: 220,
          sku: `${runId}-BLEND-BASE`,
          stock: 10,
          hasVariants: true,
          variantAttributes: ['Size', 'Grind'],
          variants: [
            {
              _id: variantId1,
              name: '500g Espresso Grind',
              sku: `${runId}-BLEND-500-ESP`,
              optionSignature: 'Grind=Espresso|Size=500g',
              price: 450,
              discountPrice: 400,
              stock: 10,
              isActive: true,
              options: { Size: '500g', Grind: 'Espresso' },
            },
          ],
          isAvailable: true,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Paused Blend`,
          description: 'Currently unavailable',
          category: cat.name,
          categoryId: String(cat._id),
          price: 300,
          stock: 5,
          isAvailable: false,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Scarce Reserve`,
          description: 'Limited last pack',
          category: cat.name,
          categoryId: String(cat._id),
          price: 350,
          stock: 1,
          isAvailable: true,
        }),
        Product.create({
          business: String(bizB._id),
          name: `${runId} Peppercorns`,
          description: 'Different merchant',
          category: cat.name,
          categoryId: String(cat._id),
          price: 250,
          stock: 10,
          isAvailable: true,
        }),
        Product.create({
          business: String(bizA._id),
          name: `${runId} Caramel Syrup`,
          description: 'Side item kept when unpurchased',
          category: cat.name,
          categoryId: String(cat._id),
          price: 220,
          stock: 15,
          isAvailable: true,
        }),
      ]);
    createdIds.products.push(
      String(prodMain._id),
      String(prodVariant._id),
      String(prodUnavailable._id),
      String(prodLowStock._id),
      String(prodOtherBiz._id),
      String(prodExtra._id)
    );

    const now = Date.now();
    const [validCoupon, expiredCoupon, rollbackCoupon] = await Promise.all([
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Flat ₹50 Off',
        discountType: 'fixed',
        discountValue: 50,
        scope: 'storewide',
        couponCode: 'CONF50',
        startDate: new Date(now - 86400000),
        endDate: new Date(now + 7 * 86400000),
        minimumOrder: 200,
        isActive: true,
      }),
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Expired Promo',
        discountType: 'fixed',
        discountValue: 50,
        scope: 'storewide',
        couponCode: 'EXPIRED50',
        startDate: new Date(now - 10 * 86400000),
        endDate: new Date(now - 86400000),
        isActive: true,
      }),
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Rollback Test Promo',
        discountType: 'fixed',
        discountValue: 30,
        scope: 'storewide',
        couponCode: 'ROLLBACK30',
        startDate: new Date(now - 86400000),
        endDate: new Date(now + 7 * 86400000),
        minimumOrder: 200,
        usageLimit: 5,
        isActive: true,
      }),
    ]);
    createdIds.offers.push(
      String(validCoupon._id),
      String(expiredCoupon._id),
      String(rollbackCoupon._id)
    );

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

    // 1, 18 & 19. Successful pickup order: unique reference, pending order/payment statuses, snapshot fidelity
    {
      const pickupRes = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          businessId: String(bizA._id),
          items: [
            { productId: String(prodMain._id), quantity: 1 }, // ₹250
            { productId: String(prodVariant._id), variantId: variantId1, quantity: 1 }, // ₹400
          ],
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          couponCode: 'CONF50',
          phone: '9876501234',
        },
        { 'Idempotency-Key': `${runId}-pickup-001` }
      );
      assert.equal(pickupRes.status, 201, JSON.stringify(pickupRes.body));
      assert.equal(pickupRes.body.idempotentReplay, false);
      const order = pickupRes.body.data;
      createdIds.orders.push(String(order._id));

      assert.match(order.orderNumber, /^LH-/);
      assert.equal(order.businessName, bizA.name);
      assert.equal(order.subtotal, 650);
      assert.equal(order.discount, 50);
      assert.equal(order.deliveryFee, 0);
      assert.equal(order.totalAmount, 600);
      assert.equal(order.deliveryType, 'pickup');
      assert.equal(order.paymentMethod, 'pay_at_store');
      assert.equal(order.orderStatus, 'Pending');
      assert.equal(order.paymentStatus, 'pending');
      assert.equal(order.items[1].variantName, '500g Espresso Grind');
      assert.equal(order.items[1].lineSubtotal, 400);

      // Fetch via GET /api/orders/:id (simulating OrderConfirmationPage backend fetch)
      const fetched = await reqJson(`/orders/${order._id}`, 'GET', cust1.token);
      assert.equal(fetched.status, 200);
      assert.equal(fetched.body.data.orderNumber, order.orderNumber);
      assert.equal(fetched.body.data.paymentStatus, 'pending');
      assert.equal(fetched.body.data.orderStatus, 'Pending');

      // Protected payment/order/customer overrides must fail (400)
      for (const spoof of [
        { paymentStatus: 'paid' },
        { orderStatus: 'Completed' },
        { customer: String(cust2.user._id) },
      ]) {
        const spoofRes = await reqJson('/orders', 'POST', cust1.token, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodMain._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9876501234',
          ...spoof,
        });
        assert.equal(spoofRes.status, 400);
      }
      console.log('PASS [1, 18, 19]: Pickup confirmation, separate Pending/pending statuses & snapshot verified');
    }

    // 2. Successful delivery order with valid saved address & ledger reservation
    {
      const delivRes = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          businessId: String(bizA._id),
          items: [{ productId: String(prodMain._id), quantity: 1 }], // 250 >= 200
          deliveryType: 'delivery',
          deliveryAddressId: cust1AddrId,
          paymentMethod: 'cod',
          phone: '9876501234',
        },
        { 'Idempotency-Key': `${runId}-deliv-001` }
      );
      assert.equal(delivRes.status, 201, JSON.stringify(delivRes.body));
      const order = delivRes.body.data;
      createdIds.orders.push(String(order._id));

      assert.equal(order.deliveryType, 'delivery');
      assert.equal(order.deliveryFee, 40);
      assert.equal(order.totalAmount, 290);
      assert.equal(order.paymentStatus, 'pending');
      assert.equal(order.orderStatus, 'Pending');
      assert.equal(order.deliveryAddress.houseNumber, '42B');
      assert.equal(order.deliveryAddress.postalCode, '641001');
      assert.equal(order.deliverySnapshot.estimatedDeliveryTime, '20-35 mins');

      const ledger = await InventoryMovement.find({ orderId: String(order._id) }).lean();
      assert.equal(ledger.length, 1);
      assert.equal(ledger[0].movementType, 'order_reservation');
      assert.equal(ledger[0].quantityDelta, -1);
      console.log('PASS [2]: Delivery confirmation with saved address, fee & inventory ledger verified');
    }

    // 10. Duplicate submission with same Idempotency-Key (sequential retry + concurrent race + payload conflict + cross-user + empty fromCart retry)
    {
      const keySame = `${runId}-idem-race-001`;
      const payload = {
        businessId: String(bizA._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876501234',
      };

      const stockBefore = (await Product.findById(prodMain._id))!.stock;
      const [r1, r2] = await Promise.all([
        reqJson('/orders', 'POST', cust1.token, payload, { 'Idempotency-Key': keySame }),
        reqJson('/orders', 'POST', cust1.token, payload, { 'Idempotency-Key': keySame }),
      ]);

      const statuses = [r1.status, r2.status].sort();
      assert.deepEqual(statuses, [200, 201], `Expected 200+201, got ${statuses}`);
      assert.equal(String(r1.body.data._id), String(r2.body.data._id));
      assert.equal(r1.body.data.orderNumber, r2.body.data.orderNumber);
      createdIds.orders.push(String(r1.body.data._id));

      // Stock deducted strictly ONCE for both concurrent requests
      assert.equal((await Product.findById(prodMain._id))!.stock, stockBefore - 1);

      // Reusing same key with modified quantity rejected (409)
      const conflictRes = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          ...payload,
          items: [{ productId: String(prodMain._id), quantity: 2 }],
        },
        { 'Idempotency-Key': keySame }
      );
      assert.equal(conflictRes.status, 409);
      assert.equal(conflictRes.body.code, 'IDEMPOTENCY_KEY_REUSE_CONFLICT');

      // Different customer CAN use the exact same key string without colliding
      const cust2Res = await reqJson('/orders', 'POST', cust2.token, payload, {
        'Idempotency-Key': keySame,
      });
      assert.equal(cust2Res.status, 201);
      assert.notEqual(String(cust2Res.body.data._id), String(r1.body.data._id));
      createdIds.orders.push(String(cust2Res.body.data._id));
      console.log('PASS [10]: Concurrent & sequential idempotency deduplication, conflict guard & customer scoping verified');
    }

    // 16 & 17. Selective Cart Clearing on Success, Intact on Failure, Safe on Replay & Concurrent Cart Edits
    {
      // Add prodMain qty 3 and prodExtra qty 1 to cust1 cart
      await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodMain._id),
        quantity: 3,
      });
      await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodExtra._id),
        quantity: 1,
      });

      // Failed order creation (unmet minimum / missing delivery address) leaves cart untouched!
      const failedOrder = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodMain._id), quantity: 2 }],
        deliveryType: 'delivery',
        clearPurchasedFromCart: true,
        phone: '9876501234',
      });
      assert.equal(failedOrder.status, 400);
      const cartAfterFail = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(cartAfterFail?.items.length, 2, 'Cart untouched on failed checkout');

      // Partial purchase of prodMain qty 2 ONLY subtracts qty 2 -> leaves prodMain qty 1 + prodExtra qty 1!
      const partialKey = `${runId}-cart-partial-001`;
      const partialOrder = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          businessId: String(bizA._id),
          items: [{ productId: String(prodMain._id), quantity: 2 }], // 500 >= 200
          deliveryType: 'pickup',
          clearPurchasedFromCart: true,
          phone: '9876501234',
        },
        { 'Idempotency-Key': partialKey }
      );
      assert.equal(partialOrder.status, 201, JSON.stringify(partialOrder.body));
      createdIds.orders.push(String(partialOrder.body.data._id));

      const cartAfterPartial = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(cartAfterPartial?.items.length, 2);
      const remMain = cartAfterPartial!.items.find((i: any) => String(i.productId) === String(prodMain._id));
      const remExtra = cartAfterPartial!.items.find((i: any) => String(i.productId) === String(prodExtra._id));
      assert.equal(remMain?.quantity, 1, 'Remaining quantity preserved cleanly');
      assert.equal(remExtra?.quantity, 1, 'Unpurchased item preserved in cart');

      // Idempotent replay of partialOrder does NOT subtract qty 2 a second time!
      const replayPartial = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          businessId: String(bizA._id),
          items: [{ productId: String(prodMain._id), quantity: 2 }],
          deliveryType: 'pickup',
          clearPurchasedFromCart: true,
          phone: '9876501234',
        },
        { 'Idempotency-Key': partialKey }
      );
      assert.equal(replayPartial.status, 200);
      assert.equal(replayPartial.body.idempotentReplay, true);
      const cartAfterReplay = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(
        cartAfterReplay!.items.find((i: any) => String(i.productId) === String(prodMain._id))?.quantity,
        1,
        'Replay did not double-clear cart'
      );

      // Now checkout remaining fromCart=true -> cart empties; retrying same fromCart idempotency key STILL replays order cleanly!
      const fromCartKey = `${runId}-fromcart-001`;
      const fromCartOrder = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          fromCart: true,
          deliveryType: 'pickup',
          phone: '9876501234',
        },
        { 'Idempotency-Key': fromCartKey }
      );
      assert.equal(fromCartOrder.status, 201, JSON.stringify(fromCartOrder.body));
      createdIds.orders.push(String(fromCartOrder.body.data._id));
      const clearedCart = await Cart.findOne({ customer: String(cust1.user._id) }).lean();
      assert.equal(clearedCart?.items.length, 0);

      const fromCartReplay = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          fromCart: true,
          deliveryType: 'pickup',
          phone: '9876501234',
        },
        { 'Idempotency-Key': fromCartKey }
      );
      assert.equal(fromCartReplay.status, 200);
      assert.equal(String(fromCartReplay.body.data._id), String(fromCartOrder.body.data._id));
      console.log('PASS [16 & 17]: Selective cart clear, fail preservation, and replay cart safety verified');
    }

    // 3, 4, 5, 6, 7, 8 & 9. All validation failure scenarios
    {
      // 3. Delivery without address
      const noAddr = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'delivery',
        phone: '9876501234',
      });
      assert.equal(noAddr.status, 400);

      // 4. Unavailable product
      const unavail = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodUnavailable._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876501234',
      });
      assert.equal(unavail.status, 400);

      // 5. Invalid quantity & insufficient stock
      const badQty = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodLowStock._id), quantity: 0 }],
        deliveryType: 'pickup',
        phone: '9876501234',
      });
      assert.equal(badQty.status, 400);

      const overStock = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodLowStock._id), quantity: 5 }],
        deliveryType: 'pickup',
        phone: '9876501234',
      });
      assert.equal(overStock.status, 400);

      // 6. Product price changed after review
      const stalePrice = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876501234',
        expectedPricing: {
          subtotal: 200,
          discount: 0,
          deliveryFee: 0,
          taxAmount: 0,
          totalAmount: 200,
        },
      });
      assert.equal(stalePrice.status, 409);
      assert.equal(stalePrice.body.code, 'PRICE_CHANGE_CONFIRMATION_REQUIRED');

      // 7. Expired / invalid coupon
      const expCoupon = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'pickup',
        couponCode: 'EXPIRED50',
        phone: '9876501234',
      });
      assert.equal(expCoupon.status, 400);

      // 8. Minimum order unmet (cart ₹250 with ₹50+ wait: set temporary price or use item < 200; prodExtra is 220 -> set 150)
      await Product.findByIdAndUpdate(prodExtra._id, { price: 150 });
      const lowMin = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodExtra._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876501234',
      });
      assert.equal(lowMin.status, 400);
      assert.equal(lowMin.body.code, 'MINIMUM_ORDER_NOT_MET');
      await Product.findByIdAndUpdate(prodExtra._id, { price: 220 });

      // 9. Multi-merchant cart checkout rejected
      const crossBiz = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodMain._id), quantity: 1 },
          { productId: String(prodOtherBiz._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9876501234',
      });
      assert.equal(crossBiz.status, 400);
      console.log('PASS [3,4,5,6,7,8,9]: All validation failure guards verified');
    }

    // 11. Simultaneous order attempts for last 1 unit of limited stock
    {
      const [c1Race, c2Race] = await Promise.all([
        reqJson('/orders', 'POST', cust1.token, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodLowStock._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9876501234',
        }),
        reqJson('/orders', 'POST', cust2.token, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodLowStock._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9876509999',
        }),
      ]);
      const raceStatuses = [c1Race.status, c2Race.status].sort();
      assert.deepEqual(raceStatuses, [201, 400]);
      const won = c1Race.status === 201 ? c1Race.body.data : c2Race.body.data;
      createdIds.orders.push(String(won._id));
      assert.equal((await Product.findById(prodLowStock._id))!.stock, 0);
      console.log('PASS [11]: Simultaneous limited-stock race prevented overselling (1 won, 1 rejected, stock=0)');
    }

    // 12 & 13. Simulated DB write failure rolls back stock & offer redemption AND releases idempotency lock for safe retry
    {
      const retryKey = `${runId}-dbfail-retry-001`;
      await reqJson('/cart/items', 'POST', cust1.token, {
        productId: String(prodMain._id),
        quantity: 1,
      });
      const stockBefore = (await Product.findById(prodMain._id))!.stock;

      await assert.rejects(
        () =>
          createOrderWithConfirmationResult(
            {
              userId: String(cust1.user._id),
              userName: cust1.user.name,
              businessId: String(bizA._id),
              items: [{ productId: String(prodMain._id), quantity: 1 }],
              deliveryType: 'pickup',
              couponCode: 'ROLLBACK30',
              phone: '9876501234',
              clearPurchasedFromCart: true,
              idempotencyKey: retryKey,
            },
            {
              persistOrder: async () => {
                throw new Error('Simulated DB persistence failure');
              },
            }
          ),
        /Simulated DB persistence failure/
      );

      // Stock & offer redemption & cart & idempotency claim MUST all be cleanly restored!
      assert.equal((await Product.findById(prodMain._id))!.stock, stockBefore, 'Stock rolled back');
      assert.equal((await Offer.findById(rollbackCoupon._id))!.usedCount, 0, 'Offer usedCount rolled back');
      assert.equal(await OfferRedemption.countDocuments({ offer: String(rollbackCoupon._id) }), 0);
      assert.equal(
        await OrderIdempotency.countDocuments({ customer: String(cust1.user._id), key: retryKey }),
        0,
        'In-progress idempotency claim released cleanly after failure'
      );
      assert.equal(
        (await Cart.findOne({ customer: String(cust1.user._id) }))?.items.length,
        1,
        'Cart preserved cleanly on DB failure'
      );

      // Safe retry using the exact SAME idempotency key succeeds once DB recovers!
      const retrySuccess = await reqJson(
        '/orders',
        'POST',
        cust1.token,
        {
          businessId: String(bizA._id),
          items: [{ productId: String(prodMain._id), quantity: 1 }],
          deliveryType: 'pickup',
          couponCode: 'ROLLBACK30',
          phone: '9876501234',
          clearPurchasedFromCart: true,
        },
        { 'Idempotency-Key': retryKey }
      );
      assert.equal(retrySuccess.status, 201, JSON.stringify(retrySuccess.body));
      createdIds.orders.push(String(retrySuccess.body.data._id));
      assert.equal((await Product.findById(prodMain._id))!.stock, stockBefore - 1);
      assert.equal((await Offer.findById(rollbackCoupon._id))!.usedCount, 1);
      assert.equal((await Cart.findOne({ customer: String(cust1.user._id) }))?.items.length, 0);
      console.log('PASS [12 & 13]: DB failure rolled back stock/coupon/cart & allowed clean idempotent retry');
    }

    // 14 & 15. Cross-customer and cross-merchant order access blocked (403); invalid/missing IDs handled cleanly
    {
      const targetOrderId = createdIds.orders[0];
      assert.equal((await reqJson(`/orders/${targetOrderId}`, 'GET', cust2.token)).status, 403);
      assert.equal((await reqJson(`/orders/${targetOrderId}`, 'GET', merchantB.token)).status, 403);
      assert.equal((await reqJson(`/orders/${targetOrderId}`, 'GET', merchantA.token)).status, 200);
      assert.equal((await reqJson(`/orders/${targetOrderId}`, 'GET', cust1.token)).status, 200);
      assert.equal((await reqJson('/orders/invalid$id!', 'GET', cust1.token)).status, 400);
      assert.equal(
        (await reqJson(`/orders/${new mongoose.Types.ObjectId().toString()}`, 'GET', cust1.token)).status,
        404
      );
      console.log('PASS [14 & 15]: Cross-customer (403), cross-merchant (403), malformed (400) & missing (404) IDs verified');
    }

    console.log('ALL 20 ORDER CONFIRMATION & IDEMPOTENCY TESTS PASSED!');
  } finally {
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

runOrderConfirmationTests().catch(err => {
  console.error('orderConfirmation.test.ts failed:', err);
  process.exit(1);
});
