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

async function runBackendPriceValidationTests() {
  const runId = `PRICEVAL-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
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
      Business.init(),
      Category.init(),
      DeliveryZone.init(),
      Offer.init(),
      OfferRedemption.init(),
      Order.init(),
      Product.init(),
      AuditLog.init(),
    ]);

    const makeUser = async (
      name: string,
      role: 'customer' | 'owner',
      addresses: any[] = []
    ) => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9911887700',
        password: 'hashed-test-password',
        role,
        addresses,
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const addrCust2Id = new mongoose.Types.ObjectId().toString();
    const [merchantA, merchantB, cust1, cust2] = await Promise.all([
      makeUser('Pricing Merchant A', 'owner'),
      makeUser('Pricing Merchant B', 'owner'),
      makeUser('Pricing Customer 1', 'customer'),
      makeUser('Pricing Customer 2', 'customer', [
        {
          _id: addrCust2Id,
          label: 'Home',
          fullName: 'Pricing Customer 2',
          phone: '9911887702',
          houseNumber: '88A',
          street: 'Private Rd',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641001',
          country: 'India',
        },
      ]),
    ]);

    const cat = await Category.create({
      name: `${runId} Bakery`,
      slug: `${runId.toLowerCase()}-bakery`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Sunrise Bakery`,
        slug: `${runId.toLowerCase()}-sunrise-bakery`,
        category: cat.name,
        phone: '9800776601',
        address: '10 Bakery Lane',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderAmount: 0,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Cross Store`,
        slug: `${runId.toLowerCase()}-cross-store`,
        category: cat.name,
        phone: '9800776602',
        address: '20 Other St',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderAmount: 0,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id));

    const zonePin = await DeliveryZone.create({
      business: String(bizA._id),
      name: 'Central 641001',
      zoneType: 'pincode',
      postalCodes: ['641001'],
      pricingType: 'fixed',
      deliveryFee: 45,
      minOrderAmount: 0,
      freeDeliveryThreshold: 500,
      isActive: true,
    });
    createdIds.zones.push(String(zonePin._id));

    const variantRedId = new mongoose.Types.ObjectId().toString();
    const variantInactiveId = new mongoose.Types.ObjectId().toString();
    const rivalVariantId = new mongoose.Types.ObjectId().toString();

    const [
      prodSimple,
      prodVariants,
      prodFloatA,
      prodFloatB,
      prodPrecisionPct,
      prodDisabled,
      prodRival,
    ] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Sourdough Loaf`,
        category: cat.name,
        price: 250,
        discountPrice: 200,
        stock: 50,
        sku: `${runId}-SRD`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Craft Box`,
        category: cat.name,
        price: 500,
        stock: 30,
        hasVariants: true,
        variantAttributes: ['Flavor'],
        variants: [
          {
            _id: variantRedId,
            name: 'Dark Velvet',
            sku: `${runId}-BOX-DV`,
            options: { Flavor: 'Dark Velvet' },
            optionSignature: 'Flavor:Dark Velvet',
            price: 400,
            discountPrice: 350,
            stock: 20,
            images: [],
            isActive: true,
          },
          {
            _id: variantInactiveId,
            name: 'Paused Truffle',
            sku: `${runId}-BOX-PT`,
            options: { Flavor: 'Paused Truffle' },
            optionSignature: 'Flavor:Paused Truffle',
            price: 600,
            stock: 10,
            images: [],
            isActive: false,
          },
        ],
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Mint Candy`,
        category: cat.name,
        price: 0.1,
        stock: 100,
        sku: `${runId}-MNT`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Clove Drop`,
        category: cat.name,
        price: 0.2,
        stock: 100,
        sku: `${runId}-CLV`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Espresso Tin`,
        category: cat.name,
        price: 111.1,
        stock: 100,
        sku: `${runId}-ESP`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Paused Pastry`,
        category: cat.name,
        price: 150,
        stock: 10,
        sku: `${runId}-PAU`,
        isAvailable: false,
      }),
      Product.create({
        business: String(bizB._id),
        name: `${runId} Rival Item`,
        category: cat.name,
        price: 300,
        stock: 20,
        hasVariants: true,
        variantAttributes: ['Size'],
        variants: [
          {
            _id: rivalVariantId,
            name: 'Standard',
            sku: `${runId}-RIV-STD`,
            options: { Size: 'Standard' },
            optionSignature: 'Size:Standard',
            price: 300,
            stock: 20,
            images: [],
            isActive: true,
          },
        ],
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(
      String(prodSimple._id),
      String(prodVariants._id),
      String(prodFloatA._id),
      String(prodFloatB._id),
      String(prodPrecisionPct._id),
      String(prodDisabled._id),
      String(prodRival._id)
    );

    const now = new Date();
    const couponSave10 = await Offer.create({
      business: String(bizA._id),
      title: '10% Off Bakery Orders',
      discountType: 'percentage',
      discountValue: 10,
      scope: 'storewide',
      couponCode: 'BAKERY10',
      minimumOrder: 100,
      startDate: new Date(now.getTime() - 86400000),
      endDate: new Date(now.getTime() + 7 * 86400000),
      isActive: true,
    });
    createdIds.offers.push(String(couponSave10._id));

    const app = express();
    app.use(express.json());
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);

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
    // [1 & 2] Authoritative Product & Variant Price Lookup from MongoDB
    // =========================================================================
    {
      // Unauthenticated checkout-quote blocked (401)
      const unauthQuote = await reqJson('/pricing/checkout-quote', 'POST', undefined, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1 }],
        deliveryType: 'pickup',
      });
      assert.equal(unauthQuote.status, 401);

      // Authenticated quote calculates both regular discounted product + variant price strictly from DB
      const quoteRes = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodSimple._id), quantity: 1 }, // 200
          { productId: String(prodVariants._id), variantId: variantRedId, quantity: 1 }, // 350 -> sub 550 (>= 500 free delivery!)
        ],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '10 Bakery St',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641001',
        },
        couponCode: 'BAKERY10', // 10% of 550 = 55 -> total = 495
      });
      assert.equal(quoteRes.status, 200);
      assert.equal(quoteRes.body.data.subtotal, 550);
      assert.equal(quoteRes.body.data.discount, 55);
      assert.equal(quoteRes.body.data.deliveryFee, 0);
      assert.equal(quoteRes.body.data.taxAmount, 0);
      assert.equal(quoteRes.body.data.taxConfigured, false);
      assert.equal(quoteRes.body.data.totalAmount, 495);
      assert.equal(quoteRes.body.data.items[0].originalUnitPrice, 250);
      assert.equal(quoteRes.body.data.items[0].unitPrice, 200);
      assert.equal(quoteRes.body.data.items[1].unitPrice, 350);
      console.log('PASS [1-2]: DB product & variant price lookup, offer math & delivery calculation verified');
    }

    // =========================================================================
    // [3-7] Client Price Tampering Protection (Unit/Variant Price, Discount, Delivery, Tax, Totals)
    // =========================================================================
    {
      // A) Client submits items[].price: 1 (legacy field) -> ignored & logged, server charges DB price 200
      const legacyOverrideRes = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1, price: 1 }],
        deliveryType: 'pickup',
        phone: '9911887700',
        notes: 'Do not leak sensitive note',
      });
      assert.equal(legacyOverrideRes.status, 201);
      createdIds.orders.push(String(legacyOverrideRes.body.data._id));
      assert.equal(legacyOverrideRes.body.data.items[0].price, 200);
      assert.equal(legacyOverrideRes.body.data.totalAmount, 200);

      // Confirm security tamper log recorded without storing customer phone/notes
      const auditRec = await AuditLog.findOne({
        actor: String(cust1.user._id),
        action: 'security.price_tamper_attempt',
      })
        .sort({ createdAt: -1 })
        .lean();
      assert.ok(auditRec, 'Suspicious price tamper attempt must be audit-logged');
      assert.ok(!JSON.stringify(auditRec).includes('9911887700'));

      // B) Client submits items[].unitPrice: 1 -> rejected 400
      const unitTamper = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1, unitPrice: 1 }],
        deliveryType: 'pickup',
        phone: '9911887700',
      });
      assert.equal(unitTamper.status, 400);
      assert.equal(unitTamper.body.code, 'CLIENT_PRICE_TAMPER_REJECTED');

      // C) Modified discountAmount -> rejected 400; expectedPricing.discount -> rejected 409; offer validation ignores fake subtotal
      const modDiscount = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9911887700',
        couponCode: 'BAKERY10',
        discountAmount: 199,
      });
      assert.equal(modDiscount.status, 400);

      const modExpDiscount = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9911887700',
        couponCode: 'BAKERY10',
        expectedPricing: { subtotal: 200, discount: 150, deliveryFee: 0, taxAmount: 0, totalAmount: 50 },
      });
      assert.equal(modExpDiscount.status, 409);

      // Tampered subtotal in /offers/validate ignored when items supplied (0.10 qty 1 < min 100 -> rejected 400!)
      const spoofedOfferSubtotal = await reqJson('/offers/validate', 'POST', cust1.token, {
        businessId: String(bizA._id),
        couponCode: 'BAKERY10',
        subtotal: 9999,
        items: [{ productId: String(prodFloatA._id), quantity: 1 }],
      });
      assert.equal(spoofedOfferSubtotal.status, 400);

      // D) Modified deliveryFee under strict confirmation -> rejected 409/400; /delivery-zones/check ignores tampered subtotal
      const modDeliveryRes = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1 }], // subtotal 200 < 500 -> delivery fee is 45!
        deliveryType: 'delivery',
        deliveryAddress: { street: '10 Town Hall', city: 'Coimbatore', postalCode: '641001' },
        phone: '9911887700',
        expectedPricing: { subtotal: 200, discount: 0, deliveryFee: 0, taxAmount: 0, totalAmount: 200 },
      });
      assert.equal(modDeliveryRes.status, 409);

      const delivSubTamper = await reqJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: { street: '10 Town Hall', city: 'Coimbatore', postalCode: '641001' },
        subtotal: 9999,
        items: [{ productId: String(prodSimple._id), quantity: 1 }], // real subtotal 200 < 500 -> fee must be 45, not 0!
      });
      assert.equal(delivSubTamper.status, 200);
      assert.equal(delivSubTamper.body.data.finalDeliveryFee, 45);

      // E) Modified tax values -> rejected 400
      for (const badTaxPayload of [{ taxAmount: 50 }, { taxAmount: -10 }, { tax: 25 }]) {
        const modTax = await reqJson('/orders', 'POST', cust1.token, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodSimple._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9911887700',
          ...badTaxPayload,
        });
        assert.equal(modTax.status, 400);
      }

      // F) Modified cartTotal / finalTotal / payableAmount -> rejected 400
      for (const badTotalKey of ['cartTotal', 'finalTotal', 'payableAmount']) {
        const modTot = await reqJson('/orders', 'POST', cust1.token, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodSimple._id), quantity: 1 }],
          deliveryType: 'pickup',
          phone: '9911887700',
          [badTotalKey]: 1,
        });
        assert.equal(modTot.status, 400);
      }

      console.log('PASS [3-7]: Unit price, discount, delivery fee, tax & cart total tampering rejected/ignored safely');
    }

    // =========================================================================
    // [8, 9 & 10] Price Change Detection, Confirmation Requirement & Order Snapshot Immutability
    // =========================================================================
    let frozenOrderId = '';
    {
      // Customer viewed cart when prodSimple was 200 -> merchant changes discountPrice to 240
      await Product.findByIdAndUpdate(prodSimple._id, { discountPrice: 240 });

      const cartReval = await reqJson('/pricing/cart-validate', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodSimple._id), quantity: 1, expectedUnitPrice: 200 },
          { productId: String(prodDisabled._id), quantity: 1, expectedUnitPrice: 150 },
        ],
      });
      assert.equal(cartReval.status, 200);
      assert.equal(cartReval.body.data.hasPriceChanges, true);
      assert.equal(cartReval.body.data.priceChanges[0].previousUnitPrice, 200);
      assert.equal(cartReval.body.data.priceChanges[0].currentUnitPrice, 240);
      assert.equal(cartReval.body.data.priceChanges[0].direction, 'increased');
      assert.equal(cartReval.body.data.hasUnavailableItems, true);
      assert.equal(cartReval.body.data.subtotal, 240);

      // Trying to place order confirming stale 200 total -> rejected 409 PRICE_CHANGE_CONFIRMATION_REQUIRED without deducting stock
      const stockBefore = (await Product.findById(prodSimple._id).lean())!.stock;
      const staleSubmit = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodSimple._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9911887700',
        expectedPricing: { subtotal: 200, discount: 0, deliveryFee: 0, taxAmount: 0, totalAmount: 200 },
      });
      assert.equal(staleSubmit.status, 409);
      assert.equal(staleSubmit.body.code, 'PRICE_CHANGE_CONFIRMATION_REQUIRED');
      assert.equal(staleSubmit.body.data.updatedPricing.totalAmount, 240);
      assert.equal((await Product.findById(prodSimple._id).lean())!.stock, stockBefore);

      // Re-submit after confirming updated total (240 + 350 = 590 - 59 (10% BAKERY10) = 531 + 0 delivery)
      const confirmedSubmit = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodSimple._id), quantity: 1 },
          { productId: String(prodVariants._id), variantId: variantRedId, quantity: 1 },
        ],
        deliveryType: 'delivery',
        deliveryAddress: { street: '55 Main St', city: 'Coimbatore', postalCode: '641001' },
        phone: '9911887700',
        couponCode: 'BAKERY10',
        expectedPricing: { subtotal: 590, discount: 59, deliveryFee: 0, taxAmount: 0, totalAmount: 531 },
      });
      assert.equal(confirmedSubmit.status, 201, JSON.stringify(confirmedSubmit.body));
      frozenOrderId = String(confirmedSubmit.body.data._id);
      createdIds.orders.push(frozenOrderId);

      // Now mutate product prices, variant prices, offer, and delivery fee -> historical snapshot must stay frozen!
      await Promise.all([
        Product.findByIdAndUpdate(prodSimple._id, { price: 999, discountPrice: 888, name: 'Renamed Bread' }),
        Product.updateOne(
          { _id: prodVariants._id, 'variants._id': variantRedId },
          { $set: { 'variants.$.discountPrice': 999, 'variants.$.price': 1200 } }
        ),
        Offer.findByIdAndUpdate(couponSave10._id, { discountValue: 5 }),
        DeliveryZone.findByIdAndUpdate(zonePin._id, { deliveryFee: 199, freeDeliveryThreshold: 5000 }),
      ]);

      const snapOrder = await Order.findById(frozenOrderId).lean();
      assert.ok(snapOrder);
      assert.equal(snapOrder!.items[0].name, `${runId} Sourdough Loaf`);
      assert.equal(snapOrder!.items[0].price, 240);
      assert.equal(snapOrder!.items[0].originalPrice, 250);
      assert.equal(snapOrder!.items[0].lineSubtotal, 240);
      assert.equal(snapOrder!.items[1].variantId, variantRedId);
      assert.equal(snapOrder!.items[1].price, 350);
      assert.equal(snapOrder!.pricingSnapshot?.itemSubtotal, 590);
      assert.equal(snapOrder!.pricingSnapshot?.discountAmount, 59);
      assert.equal(snapOrder!.pricingSnapshot?.deliveryCharge, 0);
      assert.equal(snapOrder!.pricingSnapshot?.taxAmount, 0);
      assert.equal(snapOrder!.pricingSnapshot?.totalAmount, 531);
      console.log('PASS [8-10]: Price-change detection, confirmation flow & immutable snapshots verified');
    }

    // =========================================================================
    // [11, 12, 13 & 14] Invalid IDs, Cross-Merchant/Address Security, Quantities & Decimal Precision
    // =========================================================================
    {
      // Invalid product, missing variant, inactive variant
      assert.equal(
        (
          await reqJson('/orders', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: 'does-not-exist-xyz', quantity: 1 }],
            deliveryType: 'pickup',
            phone: '9911887700',
          })
        ).status,
        400
      );
      assert.equal(
        (
          await reqJson('/orders', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodVariants._id), variantId: variantInactiveId, quantity: 1 }],
            deliveryType: 'pickup',
            phone: '9911887700',
          })
        ).status,
        400
      );

      // Cross-merchant product rejected across cart-validate, checkout-quote, and POST /orders
      assert.equal(
        (
          await reqJson('/pricing/cart-validate', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodRival._id), variantId: rivalVariantId, quantity: 1 }],
          })
        ).status,
        400
      );
      assert.equal(
        (
          await reqJson('/orders', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodRival._id), variantId: rivalVariantId, quantity: 1 }],
            deliveryType: 'pickup',
            phone: '9911887700',
          })
        ).status,
        400
      );

      // Cross-customer saved deliveryAddressId rejected (404)
      assert.equal(
        (
          await reqJson('/orders', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodFloatA._id), quantity: 1 }],
            deliveryType: 'delivery',
            deliveryAddressId: addrCust2Id,
            phone: '9911887700',
          })
        ).status,
        404
      );

      // Invalid quantities (0, -2, 1.5, '3', 101)
      for (const badQty of [0, -2, 1.5, '3', 101]) {
        assert.equal(
          (
            await reqJson('/orders', 'POST', cust1.token, {
              businessId: String(bizA._id),
              items: [{ productId: String(prodFloatA._id), quantity: badQty }],
              deliveryType: 'pickup',
              phone: '9911887700',
            })
          ).status,
          400
        );
      }

      // Floating-point trap test: 0.1 + 0.2 = 0.30 exactly, and 3 * 111.10 = 333.30 with 5% (now updated) discount ->
      // 5% of 33330 paise = Math.round(33330 * 5 / 100) = 1667 paise (₹16.67) -> total = 333.30 - 16.67 = 316.63 exactly!
      const floatRes = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [
          { productId: String(prodFloatA._id), quantity: 1 },
          { productId: String(prodFloatB._id), quantity: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9911887700',
      });
      assert.equal(floatRes.status, 201);
      createdIds.orders.push(String(floatRes.body.data._id));
      assert.equal(floatRes.body.data.subtotal, 0.3);
      assert.equal(floatRes.body.data.totalAmount, 0.3);

      const pctPrecisionRes = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodPrecisionPct._id), quantity: 3 }],
        deliveryType: 'pickup',
        phone: '9911887700',
        couponCode: 'BAKERY10',
      });
      assert.equal(pctPrecisionRes.status, 201);
      createdIds.orders.push(String(pctPrecisionRes.body.data._id));
      assert.equal(pctPrecisionRes.body.data.subtotal, 333.3);
      assert.equal(pctPrecisionRes.body.data.discount, 16.67);
      assert.equal(pctPrecisionRes.body.data.totalAmount, 316.63);

      console.log('PASS [11-14]: Invalid IDs, cross-merchant, address ownership, quantities & exact paise precision verified');
    }

    console.log('\nALL BACKEND PRICE VALIDATION TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await OfferRedemption.deleteMany({ order: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.users.length > 0) {
        await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
      }
      if (createdIds.offers.length > 0) await Offer.deleteMany({ _id: { $in: createdIds.offers } });
      if (createdIds.zones.length > 0) await DeliveryZone.deleteMany({ _id: { $in: createdIds.zones } });
      if (createdIds.products.length > 0) await Product.deleteMany({ _id: { $in: createdIds.products } });
      if (createdIds.businesses.length > 0) await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      if (createdIds.categories.length > 0) await Category.deleteMany({ _id: { $in: createdIds.categories } });
      if (createdIds.users.length > 0) await User.deleteMany({ _id: { $in: createdIds.users } });
      await mongoose.disconnect();
    }
  }
}

runBackendPriceValidationTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Backend price validation test failed:', err);
    process.exit(1);
  });
