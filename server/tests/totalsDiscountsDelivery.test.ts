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
  Notification,
  Offer,
  OfferRedemption,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';

async function runTotalsDiscountsDeliveryTests() {
  const runId = `TOTALS-${Date.now()}`;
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
      Cart.init(),
      AuditLog.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876543000',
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

    const [merchantA, merchantB, cust1, cust2] = await Promise.all([
      makeUser('Totals Merchant A', 'owner'),
      makeUser('Totals Merchant B', 'owner'),
      makeUser('Totals Customer 1', 'customer'),
      makeUser('Totals Customer 2', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Gourmet`,
      slug: `${runId.toLowerCase()}-gourmet`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB, bizNoDeliveryCfg] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Artisanal Hub`,
        slug: `${runId.toLowerCase()}-artisanal-hub`,
        category: cat.name,
        phone: '9811112222',
        address: '10 Artisanal St',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 0,
        deliveryConfig: {
          enforceZones: false,
          defaultDeliveryFee: 45,
          freeDeliveryThreshold: 1000,
          estimatedTimeMin: 25,
          estimatedTimeMax: 40,
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Competitor Store`,
        slug: `${runId.toLowerCase()}-competitor-store`,
        category: cat.name,
        phone: '9822223333',
        address: '20 Other St',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Unconfigured Delivery Store`,
        slug: `${runId.toLowerCase()}-unconfigured-delivery`,
        category: cat.name,
        phone: '9833334444',
        address: '30 Unconfigured Ln',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id), String(bizNoDeliveryCfg._id));

    // Explicitly null out deliveryConfig on bizNoDeliveryCfg to simulate missing delivery fee config in DB
    await Business.updateOne({ _id: bizNoDeliveryCfg._id }, { $unset: { deliveryConfig: 1 } });

    const [prodDecimalA, prodFixedB, prodBizB, prodNoCfg] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Honey Jar`,
        category: cat.name,
        price: 199.99,
        discountPrice: null,
        stock: 50,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        sku: `${runId}-HONEY`,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Roasted Nuts`,
        category: cat.name,
        price: 120.5,
        discountPrice: 100.25,
        stock: 50,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        sku: `${runId}-NUTS`,
      }),
      Product.create({
        business: String(bizB._id),
        name: `${runId} BizB Cookie`,
        category: cat.name,
        price: 80,
        stock: 30,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        sku: `${runId}-COOKIE`,
      }),
      Product.create({
        business: String(bizNoDeliveryCfg._id),
        name: `${runId} Uncfg Tea`,
        category: cat.name,
        price: 150,
        stock: 30,
        trackInventory: true,
        isAvailable: true,
        hasVariants: false,
        sku: `${runId}-TEA`,
      }),
    ]);
    createdIds.products.push(
      String(prodDecimalA._id),
      String(prodFixedB._id),
      String(prodBizB._id),
      String(prodNoCfg._id)
    );

    const now = Date.now();
    const past = new Date(now - 7 * 86400000);
    const future = new Date(now + 7 * 86400000);
    const expiredEnd = new Date(now - 86400000);

    const [
      offPctProdA,
      offFixedCap,
      offAutoSmall,
      offExpired,
      offInactive,
      offOtherBiz,
      offExcessFixed,
    ] = await Promise.all([
      // 15% off prodDecimalA only, min order ₹300, max cap ₹80
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: '15% Off Honey (Max ₹80)',
        discountType: 'percentage',
        discountValue: 15,
        scope: 'products',
        applicableProducts: [String(prodDecimalA._id)],
        couponCode: 'HONEY15',
        startDate: past,
        endDate: future,
        minimumOrder: 300,
        maximumDiscount: 80,
        perCustomerLimit: 2,
        isActive: true,
      }),
      // ₹100 fixed coupon storewide on bizA
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Flat ₹100 Off',
        discountType: 'fixed',
        discountValue: 100,
        scope: 'storewide',
        couponCode: 'FLAT100',
        startDate: past,
        endDate: future,
        minimumOrder: 200,
        maximumDiscount: null,
        isActive: true,
      }),
      // Auto offer (₹10 off storewide) — tests no stacking with coupon!
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Auto ₹10 Store Bonus',
        discountType: 'fixed',
        discountValue: 10,
        scope: 'storewide',
        couponCode: '',
        startDate: past,
        endDate: future,
        minimumOrder: 0,
        isActive: true,
      }),
      // Expired coupon
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Expired Promo',
        discountType: 'percentage',
        discountValue: 20,
        scope: 'storewide',
        couponCode: 'OLD20',
        startDate: new Date(now - 10 * 86400000),
        endDate: expiredEnd,
        isActive: true,
      }),
      // Paused / inactive coupon
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Paused Promo',
        discountType: 'fixed',
        discountValue: 50,
        scope: 'storewide',
        couponCode: 'PAUSED50',
        startDate: past,
        endDate: future,
        isActive: false,
      }),
      // Business B coupon — must not apply to bizA
      Offer.create({
        business: String(bizB._id),
        createdBy: String(merchantB.user._id),
        title: 'BizB Exclusive 25%',
        discountType: 'percentage',
        discountValue: 25,
        scope: 'storewide',
        couponCode: 'BIZB25',
        startDate: past,
        endDate: future,
        isActive: true,
      }),
      // Fixed coupon larger than merchandise subtotal to verify clamping >= 0
      Offer.create({
        business: String(bizA._id),
        createdBy: String(merchantA.user._id),
        title: 'Mega ₹500 Off',
        discountType: 'fixed',
        discountValue: 500,
        scope: 'storewide',
        couponCode: 'MEGA500',
        startDate: past,
        endDate: future,
        minimumOrder: 0,
        isActive: true,
      }),
    ]);
    createdIds.offers.push(
      String(offPctProdA._id),
      String(offFixedCap._id),
      String(offAutoSmall._id),
      String(offExpired._id),
      String(offInactive._id),
      String(offOtherBiz._id),
      String(offExcessFixed._id)
    );

    const app = express();
    app.use(express.json());
    app.use('/api/delivery-zones', deliveryZoneRoutes);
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

    // Auth check on checkout-quote
    assert.equal(
      (
        await reqJson('/pricing/checkout-quote', 'POST', undefined, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodDecimalA._id), quantity: 1 }],
          deliveryType: 'pickup',
        })
      ).status,
      401
    );

    // 1, 2, 3, 15. One product, multiple cart items, different quantities & pickup ₹0 delivery fee (with auto-offer ₹10)
    {
      const qSingle = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: 1 }],
        deliveryType: 'pickup',
      });
      assert.equal(qSingle.status, 200);
      assert.equal(qSingle.body.data.subtotal, 199.99);
      assert.equal(qSingle.body.data.discount, 10); // Auto ₹10 offer
      assert.equal(qSingle.body.data.deliveryFee, 0);
      assert.equal(qSingle.body.data.totalAmount, 189.99);
      assert.equal(qSingle.body.data.breakdown.finalPayableAmount, 189.99);

      // Multi-item precision check: 2 * 199.99 (399.98) + 3 * 100.25 (300.75) = 700.73 exact!
      const qMulti = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodDecimalA._id), quantity: 2 },
          { productId: String(prodFixedB._id), quantity: 3 },
        ],
        deliveryType: 'pickup',
      });
      assert.equal(qMulti.status, 200);
      assert.equal(qMulti.body.data.items[0].lineSubtotal, 399.98);
      assert.equal(qMulti.body.data.items[1].lineSubtotal, 300.75);
      assert.equal(qMulti.body.data.subtotal, 700.73);
      assert.equal(qMulti.body.data.discount, 10);
      assert.equal(qMulti.body.data.deliveryFee, 0);
      assert.equal(qMulti.body.data.totalAmount, 690.73);
      console.log('PASS [1,2,3,15]: Single item, multi-item paise math, quantities & pickup ₹0 verified');
    }

    // 4. Reject invalid quantities
    for (const badQty of [0, -1, 1.5, '2', 105]) {
      const r = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: badQty as any }],
        deliveryType: 'pickup',
      });
      assert.equal(r.status, 400);
    }
    console.log('PASS [4]: Invalid quantities rejected (400)');

    // 6, 7, 8, 9, 10, 11, 12, 13. Discount types, scopes, eligibility, expiry, caps & non-stacking
    {
      // 6, 8, 12 & 13: HONEY15 (15% on prodDecimalA ONLY, min ₹300, cap ₹80, NEVER stacks with Auto ₹10!)
      // Cart: 2 * 199.99 (399.98 eligible) + 1 * 100.25 (not eligible) = 500.23
      // 15% of 399.98 = 60.00 (5999.7 paise -> 6000 paise -> 60), <= cap ₹80; NOT 60 + 10 = 70!
      const qPctProd = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodDecimalA._id), quantity: 2 },
          { productId: String(prodFixedB._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
        couponCode: 'HONEY15',
      });
      assert.equal(qPctProd.status, 200);
      assert.equal(qPctProd.body.data.subtotal, 500.23);
      assert.equal(qPctProd.body.data.discount, 60, 'Applies 15% ONLY to prodDecimalA without stacking Auto ₹10');
      assert.equal(qPctProd.body.data.appliedCoupon, 'HONEY15');
      assert.equal(qPctProd.body.data.totalAmount, 440.23);

      // Capped test: 4 * 199.99 = 799.96 -> 15% is ~119.99 -> clamped strictly to max cap ₹80!
      const qCapped = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: 4 }],
        deliveryType: 'pickup',
        couponCode: 'HONEY15',
      });
      assert.equal(qCapped.status, 200);
      assert.equal(qCapped.body.data.discount, 80, 'Maximum discount cap of ₹80 enforced');

      // Product-specific ineligibility when ONLY prodFixedB is in cart
      const qWrongProd = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 4 }],
        deliveryType: 'pickup',
        couponCode: 'HONEY15',
      });
      assert.equal(qWrongProd.status, 400);

      // Minimum spend not met: 1 * 199.99 = 199.99 < 300
      const qLowMin = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: 1 }],
        deliveryType: 'pickup',
        couponCode: 'HONEY15',
      });
      assert.equal(qLowMin.status, 400);
      assert.match(qLowMin.body.message, /minimum/i);

      // 7 & 13: Fixed coupon FLAT100 replaces auto offer without stacking
      const qFixed = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 3 }], // 300.75
        deliveryType: 'pickup',
        couponCode: 'FLAT100',
      });
      assert.equal(qFixed.status, 200);
      assert.equal(qFixed.body.data.discount, 100);
      assert.equal(qFixed.body.data.totalAmount, 200.75);

      // 9, 10, 11: Cross-business coupon, expired coupon, paused coupon, invalid coupon, dual coupon rejected
      assert.equal(
        (
          await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodDecimalA._id), quantity: 2 }],
            deliveryType: 'pickup',
            couponCode: 'BIZB25',
          })
        ).status,
        404
      );
      const rExpired = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: 2 }],
        deliveryType: 'pickup',
        couponCode: 'OLD20',
      });
      assert.equal(rExpired.status, 400);
      assert.match(rExpired.body.message, /expired/i);

      const rPaused = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: 2 }],
        deliveryType: 'pickup',
        couponCode: 'PAUSED50',
      });
      assert.equal(rPaused.status, 400);
      assert.match(rPaused.body.message, /paused|inactive/i);

      assert.equal(
        (
          await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodDecimalA._id), quantity: 2 }],
            deliveryType: 'pickup',
            couponCode: 'DOESNOTEXIST',
          })
        ).status,
        404
      );
      assert.equal(
        (
          await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodDecimalA._id), quantity: 2 }],
            deliveryType: 'pickup',
            couponCode: 'FLAT100,HONEY15',
          })
        ).status,
        400
      );

      // Verify checkout-quote did NOT consume usage or create orders!
      assert.equal((await Offer.findById(offPctProdA._id).lean())!.usedCount, 0);
      assert.equal(await OfferRedemption.countDocuments({ offer: offPctProdA._id }), 0);
      console.log('PASS [6-13]: Percentage/fixed/product/business discounts, expiry, caps & non-stacking verified');
    }

    // 14. Prevention of negative payable totals (MEGA500 on ₹100.25 item with ₹45 delivery fee)
    {
      const qMega = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 1 }], // 100.25
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Artisanal St', city: 'Coimbatore', postalCode: '641001' },
        couponCode: 'MEGA500',
      });
      assert.equal(qMega.status, 200);
      assert.equal(qMega.body.data.subtotal, 100.25);
      assert.equal(qMega.body.data.discount, 100.25, 'Discount clamped to merchandise subtotal');
      assert.equal(qMega.body.data.deliveryFee, 45, 'Discount never reduces delivery charge below 0');
      assert.equal(qMega.body.data.totalAmount, 45);
      console.log('PASS [14]: Discount capped at subtotal & total never negative');
    }

    // 16 & 17. Delivery charge calculation (fixed fee & free threshold unlock) vs missing delivery configuration
    {
      // Below threshold ₹1000 -> ₹45 delivery charge + ₹10 auto offer
      const qDelivPaid = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 2 }], // 200.50
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Artisanal St', city: 'Coimbatore', postalCode: '641001' },
      });
      assert.equal(qDelivPaid.status, 200);
      assert.equal(qDelivPaid.body.data.subtotal, 200.5);
      assert.equal(qDelivPaid.body.data.discount, 10);
      assert.equal(qDelivPaid.body.data.deliveryFee, 45);
      assert.equal(qDelivPaid.body.data.totalAmount, 235.5);

      // Above threshold ₹1000 -> ₹0 delivery charge unlocked
      const qDelivFree = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodDecimalA._id), quantity: 6 }], // 1199.94 >= 1000
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Artisanal St', city: 'Coimbatore', postalCode: '641001' },
      });
      assert.equal(qDelivFree.status, 200);
      assert.equal(qDelivFree.body.data.deliveryFee, 0);
      assert.equal(qDelivFree.body.data.totalAmount, 1189.94);

      // Missing delivery config on bizNoDeliveryCfg -> delivery rejected cleanly (400), pickup ₹0 allowed!
      const qNoCfgDeliv = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizNoDeliveryCfg._id),
        items: [{ productId: String(prodNoCfg._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '30 Uncfg Ln', city: 'Coimbatore', postalCode: '641001' },
      });
      assert.equal(qNoCfgDeliv.status, 400);
      assert.equal(qNoCfgDeliv.body.code, 'DELIVERY_FEE_UNCONFIGURED');

      const qNoCfgPickup = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizNoDeliveryCfg._id),
        items: [{ productId: String(prodNoCfg._id), quantity: 1 }],
        deliveryType: 'pickup',
      });
      assert.equal(qNoCfgPickup.status, 200);
      assert.equal(qNoCfgPickup.body.data.deliveryFee, 0);
      assert.equal(qNoCfgPickup.body.data.totalAmount, 150);
      console.log('PASS [16,17]: Configured delivery charges, free threshold & missing delivery config verified');
    }

    // 5, 18, 19, 20. Reject tampered client prices/totals, recalculate at order creation & preserve immutable historical snapshot
    {
      const tamperOrder = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 2, unitPrice: 1 }],
        discountAmount: 200,
        payableAmount: 1,
        deliveryType: 'pickup',
        phone: '9876543000',
      });
      assert.equal(tamperOrder.status, 400);
      assert.equal(tamperOrder.body.code, 'CLIENT_PRICE_TAMPER_REJECTED');

      // Quote -> admin/merchant changes price -> stale total rejected 409 PRICE_CHANGE_CONFIRMATION_REQUIRED
      const beforeChangeQuote = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Artisanal St', city: 'Coimbatore', postalCode: '641001' },
        couponCode: 'FLAT100',
      });
      assert.equal(beforeChangeQuote.status, 200); // 2*100.25 = 200.50 - 100 + 45 = 145.50
      assert.equal(beforeChangeQuote.body.data.totalAmount, 145.5);

      await Product.findByIdAndUpdate(prodFixedB._id, { discountPrice: 110 });
      const staleOrderRes = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Artisanal St', city: 'Coimbatore', postalCode: '641001' },
        couponCode: 'FLAT100',
        phone: '9876543000',
        expectedPricing: {
          subtotal: 200.5,
          discount: 100,
          deliveryFee: 45,
          taxAmount: 0,
          totalAmount: 145.5,
        },
      });
      assert.equal(staleOrderRes.status, 409);
      assert.equal(staleOrderRes.body.code, 'PRICE_CHANGE_CONFIRMATION_REQUIRED');
      // 2*110 = 220 - 100 + 45 = 165
      assert.equal(staleOrderRes.body.data.updatedPricing.totalAmount, 165);

      // Re-submit with updated quote (plus ignore spoofed deliveryFee: 0!) -> succeeds with server recalculated total 165!
      const validOrderRes = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodFixedB._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Artisanal St', city: 'Coimbatore', postalCode: '641001' },
        couponCode: 'FLAT100',
        phone: '9876543000',
        deliveryFee: 0,
        expectedPricing: {
          subtotal: 220,
          discount: 100,
          deliveryFee: 45,
          taxAmount: 0,
          totalAmount: 165,
        },
      });
      assert.equal(validOrderRes.status, 201, `Order creation failed: ${validOrderRes.body?.message}`);
      const placed = validOrderRes.body.data;
      assert.equal(placed.subtotal, 220);
      assert.equal(placed.discount, 100);
      assert.equal(placed.deliveryFee, 45);
      assert.equal(placed.totalAmount, 165);
      assert.equal(placed.paymentStatus, 'pending', 'Order must remain pending payment');

      // Scenario 20: Later price, offer & deliveryConfig mutations NEVER change historical order totals!
      await Promise.all([
        Product.findByIdAndUpdate(prodFixedB._id, { discountPrice: 999, price: 999 }),
        Offer.findByIdAndUpdate(offFixedCap._id, { discountValue: 5 }),
        Business.findByIdAndUpdate(bizA._id, { 'deliveryConfig.defaultDeliveryFee': 199 }),
      ]);
      const historicOrder = await Order.findById(placed._id).lean();
      assert.ok(historicOrder);
      assert.equal(historicOrder.subtotal, 220);
      assert.equal(historicOrder.discount, 100);
      assert.equal(historicOrder.deliveryFee, 45);
      assert.equal(historicOrder.totalAmount, 165);
      assert.equal(historicOrder.pricingSnapshot?.totalAmount, 165);
      assert.equal(historicOrder.appliedOfferSnapshot?.discountValue, 100);
      console.log('PASS [5,18,19,20]: Price change detection, tamper rejection, backend order recalculation & immutable snapshot verified');
    }

    console.log('ALL 20 TOTALS, DISCOUNTS & DELIVERY CHARGE TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdIds.orders.length
        ? OfferRedemption.deleteMany({ order: { $in: createdIds.orders } })
        : Promise.resolve(),
      createdIds.orders.length
        ? Order.deleteMany({ _id: { $in: createdIds.orders } })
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
        ? Notification.deleteMany({ relatedOrder: { $in: createdIds.orders } })
        : Promise.resolve(),
    ]);
    await mongoose.disconnect();
  }
}

runTotalsDiscountsDeliveryTests().catch(err => {
  console.error('totalsDiscountsDelivery.test.ts failed:', err);
  process.exit(1);
});
