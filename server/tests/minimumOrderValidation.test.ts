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
import businessRoutes from '../routes/business.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';

async function runMinimumOrderValidationTests() {
  const runId = `MINORDER-${Date.now()}`;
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
      AuditLog.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876543210',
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

    const [merchantA, merchantB, cust1] = await Promise.all([
      makeUser('MinOrder Merchant A', 'owner'),
      makeUser('MinOrder Merchant B', 'owner'),
      makeUser('MinOrder Customer 1', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Bakery`,
      slug: `${runId.toLowerCase()}-bakery`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizA, bizZero, bizLegacy] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} MinOrder Store`,
        slug: `${runId.toLowerCase()}-minorder-store`,
        category: cat.name,
        phone: '9811110001',
        address: '10 Bakery St',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 0,
        deliveryConfig: {
          enforceZones: true,
          defaultDeliveryFee: 50,
          freeDeliveryThreshold: null,
          estimatedTimeMin: 30,
          estimatedTimeMax: 45,
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} ZeroMin Store`,
        slug: `${runId.toLowerCase()}-zeromin-store`,
        category: cat.name,
        phone: '9822220002',
        address: '20 Zero St',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
        minOrderAmount: 0,
        deliveryConfig: {
          enforceZones: false,
          defaultDeliveryFee: 30,
          freeDeliveryThreshold: null,
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Legacy Store`,
        slug: `${runId.toLowerCase()}-legacy-store`,
        category: cat.name,
        phone: '9833330003',
        address: '30 Legacy Ave',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizZero._id), String(bizLegacy._id));

    // Simulate legacy database document lacking minOrderAmount and minOrderAmountPaise fields
    await Business.collection.updateOne(
      { _id: bizLegacy._id },
      { $unset: { minOrderAmount: '', minOrderAmountPaise: '' } }
    );

    const [zoneStd, zoneHigh] = await Promise.all([
      DeliveryZone.create({
        business: String(bizA._id),
        name: 'Central Zone',
        zoneType: 'pincode',
        postalCodes: ['641001'],
        pricingType: 'fixed',
        deliveryFee: 50,
        minOrderAmount: 0,
        isActive: true,
      }),
      DeliveryZone.create({
        business: String(bizA._id),
        name: 'Outer Premium Zone',
        zoneType: 'pincode',
        postalCodes: ['641099'],
        pricingType: 'fixed',
        deliveryFee: 60,
        minOrderAmount: 500,
        isActive: true,
      }),
    ]);
    createdIds.zones.push(String(zoneStd._id), String(zoneHigh._id));

    const [prod190, prod200, prod210, prodZeroBiz, prodLegacyBiz] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Loaf 190`,
        description: 'Half box loaf',
        category: cat.name,
        categoryId: String(cat._id),
        price: 190,
        stock: 20,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Loaf 200`,
        description: 'Standard box',
        category: cat.name,
        categoryId: String(cat._id),
        price: 200,
        stock: 20,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Cake 210`,
        description: 'Artisan cake slice',
        category: cat.name,
        categoryId: String(cat._id),
        price: 210,
        stock: 20,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizZero._id),
        name: `${runId} Small Bun`,
        description: 'Zero min store item',
        category: cat.name,
        categoryId: String(cat._id),
        price: 55,
        stock: 15,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizLegacy._id),
        name: `${runId} Legacy Muffin`,
        description: 'Legacy business item',
        category: cat.name,
        categoryId: String(cat._id),
        price: 80,
        stock: 15,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(
      String(prod190._id),
      String(prod200._id),
      String(prod210._id),
      String(prodZeroBiz._id),
      String(prodLegacyBiz._id)
    );

    const now = Date.now();
    const flat50Coupon = await Offer.create({
      business: String(bizA._id),
      createdBy: String(merchantA.user._id),
      title: '₹50 Off Coupon',
      discountType: 'fixed',
      discountValue: 50,
      scope: 'storewide',
      couponCode: 'SAVE50',
      startDate: new Date(now - 86400000),
      endDate: new Date(now + 7 * 86400000),
      minimumOrder: 0,
      isActive: true,
    });
    createdIds.offers.push(String(flat50Coupon._id));

    const app = express();
    app.use(express.json());
    app.use('/api/businesses', businessRoutes);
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
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const json: any = await res.json().catch(() => ({}));
      return { status: res.status, body: json };
    };

    // 1 & 2. Merchant configures & updates minimum order amount with integer paise precision
    {
      const setDecimal = await reqJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        minOrderAmount: 350.75,
      });
      assert.equal(setDecimal.status, 200);
      assert.equal(setDecimal.body.data.minOrderAmount, 350.75);
      assert.equal(setDecimal.body.data.minOrderAmountPaise, 35075);

      const clearToZero = await reqJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        minOrderAmount: 0,
      });
      assert.equal(clearToZero.status, 200);
      assert.equal(clearToZero.body.data.minOrderAmount, 0);
      assert.equal(clearToZero.body.data.minOrderAmountPaise, 0);

      const set400 = await reqJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        minOrderAmount: 400,
      });
      assert.equal(set400.status, 200);
      assert.equal(set400.body.data.minOrderAmount, 400);
      assert.equal(set400.body.data.minOrderAmountPaise, 40000);
      console.log('PASS [1 & 2]: Merchant set, updated, and stored minOrderAmount in integer paise');
    }

    // 3. Invalid negative / non-numeric / mismatched values rejected cleanly (400)
    {
      for (const badVal of [-1, -250.5, 'abc', '', null, true, 1e9]) {
        const res = await reqJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
          minOrderAmount: badVal,
        });
        assert.equal(res.status, 400, `Expected 400 for minOrderAmount=${String(badVal)}`);
      }
      const mismatchRes = await reqJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        minOrderAmount: 400,
        minOrderAmountPaise: 30000,
      });
      assert.equal(mismatchRes.status, 400);

      // Verify stored value remained 400 / 40000
      const stored = await Business.findById(bizA._id).lean();
      assert.equal(stored?.minOrderAmount, 400);
      assert.equal(stored?.minOrderAmountPaise, 40000);
      console.log('PASS [3]: Invalid, negative, non-numeric & mismatched minimum order inputs rejected (400)');
    }

    // 4. Unauthorized & cross-merchant configuration changes blocked (401 / 403)
    {
      const unauth = await reqJson(`/businesses/${bizA._id}`, 'PUT', undefined, {
        minOrderAmount: 10,
      });
      assert.equal(unauth.status, 401);

      const custAttempt = await reqJson(`/businesses/${bizA._id}`, 'PUT', cust1.token, {
        minOrderAmount: 0,
      });
      assert.equal(custAttempt.status, 403);

      const otherMerchantAttempt = await reqJson(
        `/businesses/${bizA._id}`,
        'PUT',
        merchantB.token,
        { minOrderAmount: 0 }
      );
      assert.equal(otherMerchantAttempt.status, 403);
      assert.equal((await Business.findById(bizA._id))?.minOrderAmount, 400);
      console.log('PASS [4]: Unauthenticated (401), customer (403) & cross-merchant (403) updates blocked');
    }

    // 5 & 6. Zero minimum order & legacy business without explicit setting proceed without error
    {
      const zeroOrder = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizZero._id),
        items: [{ productId: String(prodZeroBiz._id), quantity: 1 }], // ₹55
        deliveryType: 'pickup',
        phone: '9876543210',
      });
      assert.equal(zeroOrder.status, 201);
      createdIds.orders.push(String(zeroOrder.body.data._id));

      const legacyOrder = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizLegacy._id),
        items: [{ productId: String(prodLegacyBiz._id), quantity: 1 }], // ₹80
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '30 Legacy Ave',
          city: 'Coimbatore',
          postalCode: '641001',
        },
        phone: '9876543210',
      });
      assert.equal(legacyOrder.status, 201);
      createdIds.orders.push(String(legacyOrder.body.data._id));
      console.log('PASS [5 & 6]: Zero minimum order & legacy business without explicit minOrderAmount allowed');
    }

    // 7, 11, 12 & 15. Unrelated cancelled order ignored, delivery charges excluded, below-min rejected, spoofed subtotal rejected
    {
      // Create a cancelled historic order on bizA to confirm cancelled orders do NOT count toward threshold
      const cancelledHist = await Order.create({
        orderNumber: `CAN-${Date.now()}`,
        customer: String(cust1.user._id),
        customerName: cust1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        phone: '9876543210',
        items: [
          {
            product: String(prod200._id),
            name: prod200.name,
            price: 200,
            originalPrice: 200,
            lineSubtotal: 1000,
            quantity: 5,
            image: '',
          },
        ],
        subtotal: 1000,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 1000,
        deliveryType: 'pickup',
        status: 'cancelled',
      });
      createdIds.orders.push(String(cancelledHist._id));

      // 2 * 190 = ₹380 subtotal + ₹50 delivery fee = ₹430 payable (>= ₹400), MUST still fail minOrder ₹400 because delivery is excluded!
      const quoteExcluded = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod190._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '10 Bakery St',
          city: 'Coimbatore',
          postalCode: '641001',
        },
      });
      assert.equal(quoteExcluded.status, 200, JSON.stringify(quoteExcluded.body));
      assert.equal(quoteExcluded.body.data.subtotal, 380);
      assert.equal(quoteExcluded.body.data.deliveryFee, 50);
      assert.equal(quoteExcluded.body.data.totalAmount, 430);
      assert.equal(quoteExcluded.body.data.minimumOrder.meetsMinOrder, false);
      assert.equal(quoteExcluded.body.data.minimumOrder.eligibleMerchandiseSubtotal, 380);
      assert.equal(quoteExcluded.body.data.minimumOrder.deliveryChargeExcluded, 50);
      assert.equal(quoteExcluded.body.data.minimumOrder.shortfallAmount, 20);

      // Delivery check route reports consistent status
      const delivCheck = await reqJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: { street: '10 Bakery St', city: 'Coimbatore', postalCode: '641001' },
        items: [{ productId: String(prod190._id), quantity: 2 }],
      });
      assert.equal(delivCheck.status, 200);
      assert.equal(delivCheck.body.data.meetsMinOrder, false);
      assert.equal(delivCheck.body.data.shortfallForMinOrder, 20);

      // Actual checkout rejected (400 MINIMUM_ORDER_NOT_MET) even with spoofed client totals!
      const rejectedDelivery = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod190._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '10 Bakery St',
          city: 'Coimbatore',
          postalCode: '641001',
        },
        subtotal: 9999,
        totalAmount: 9999,
        minOrderAmount: 0,
        meetsMinOrder: true,
        phone: '9876543210',
      });
      assert.equal(rejectedDelivery.status, 400);
      assert.equal(rejectedDelivery.body.code, 'MINIMUM_ORDER_NOT_MET');
      assert.equal((await Product.findById(prod190._id))?.stock, 20, 'Stock untouched on rejection');

      // Pickup below minimum also rejected
      const rejectedPickup = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod190._id), quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9876543210',
      });
      assert.equal(rejectedPickup.status, 400);
      assert.equal(rejectedPickup.body.code, 'MINIMUM_ORDER_NOT_MET');
      console.log('PASS [7,11,12,15]: Below minimum blocked (pickup & delivery), delivery excluded, cancelled ignored, spoofed subtotal rejected');
    }

    // 10 & 13. Discount pushing discounted subtotal below minimum rejected, removing discount or increasing qty refreshes & passes
    {
      // 2 * 210 = ₹420 merchandise subtotal; SAVE50 makes discounted subtotal ₹370 < ₹400!
      const discountedBelowQuote = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod210._id), quantity: 2 }],
        deliveryType: 'pickup',
        couponCode: 'SAVE50',
      });
      assert.equal(discountedBelowQuote.status, 200);
      assert.equal(discountedBelowQuote.body.data.subtotal, 420);
      assert.equal(discountedBelowQuote.body.data.discount, 50);
      assert.equal(discountedBelowQuote.body.data.minimumOrder.eligibleMerchandiseSubtotal, 370);
      assert.equal(discountedBelowQuote.body.data.minimumOrder.meetsMinOrder, false);
      assert.equal(discountedBelowQuote.body.data.minimumOrder.shortfallAmount, 30);

      const zoneDiscountCheck = await reqJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: { street: '10 Bakery St', city: 'Coimbatore', postalCode: '641001' },
        items: [{ productId: String(prod210._id), quantity: 2 }],
        couponCode: 'SAVE50',
      });
      assert.equal(zoneDiscountCheck.status, 200);
      assert.equal(zoneDiscountCheck.body.data.meetsMinOrder, false);
      assert.equal(zoneDiscountCheck.body.data.shortfallForMinOrder, 30);

      const rejectedWithCoupon = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod210._id), quantity: 2 }],
        deliveryType: 'pickup',
        couponCode: 'SAVE50',
        phone: '9876543210',
      });
      assert.equal(rejectedWithCoupon.status, 400);
      assert.equal(rejectedWithCoupon.body.code, 'MINIMUM_ORDER_NOT_MET');
      assert.equal(await OfferRedemption.countDocuments({ offer: String(flat50Coupon._id) }), 0);
      assert.equal((await Product.findById(prod210._id))?.stock, 20);

      // Removing coupon brings subtotal to ₹420 >= ₹400 -> passes!
      const noCouponQuote = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod210._id), quantity: 2 }],
        deliveryType: 'pickup',
      });
      assert.equal(noCouponQuote.status, 200);
      assert.equal(noCouponQuote.body.data.minimumOrder.meetsMinOrder, true);
      assert.equal(noCouponQuote.body.data.minimumOrder.shortfallAmount, 0);

      // Or increasing qty with coupon (3 * 210 = 630 - 50 = 580 >= 400) -> passes!
      const increasedWithCoupon = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod210._id), quantity: 3 }],
        deliveryType: 'pickup',
        couponCode: 'SAVE50',
        phone: '9876543210',
      });
      assert.equal(increasedWithCoupon.status, 201);
      createdIds.orders.push(String(increasedWithCoupon.body.data._id));
      assert.equal(increasedWithCoupon.body.data.totalAmount, 580);
      assert.equal((await Product.findById(prod210._id))?.stock, 17);
      console.log('PASS [10 & 13]: Discounted subtotal comparison & live refresh after qty/coupon changes verified');
    }

    // 8, 9 & 14. Exact equality passes, higher zone minimum enforced for delivery while store minimum enforced for pickup
    {
      // Exact equality: 2 * 200 = ₹400 == ₹400 -> pickup & Central Zone (min 0) both succeed!
      const exactQuote = await reqJson('/pricing/checkout-quote', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod200._id), quantity: 2 }],
        deliveryType: 'pickup',
      });
      assert.equal(exactQuote.status, 200);
      assert.equal(exactQuote.body.data.minimumOrder.meetsMinOrder, true);
      assert.equal(exactQuote.body.data.minimumOrder.shortfallAmount, 0);

      const exactOrder = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod200._id), quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9876543210',
      });
      assert.equal(exactOrder.status, 201);
      createdIds.orders.push(String(exactOrder.body.data._id));

      // Higher zone minimum (Outer Premium Zone min 500 > business min 400) blocks ₹400 delivery!
      const outerZoneLow = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod200._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: 'Outer Ring Rd',
          city: 'Coimbatore',
          postalCode: '641099',
        },
        phone: '9876543210',
      });
      assert.equal(outerZoneLow.status, 400);
      assert.equal(outerZoneLow.body.code, 'MINIMUM_ORDER_NOT_MET');
      assert.match(outerZoneLow.body.message, /Outer Premium Zone/i);

      // Above zone minimum (3 * 200 = ₹600 >= ₹500) succeeds with ₹60 delivery fee!
      const outerZonePass = await reqJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prod200._id), quantity: 3 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: 'Outer Ring Rd',
          city: 'Coimbatore',
          postalCode: '641099',
        },
        phone: '9876543210',
      });
      assert.equal(outerZonePass.status, 201);
      createdIds.orders.push(String(outerZonePass.body.data._id));
      assert.equal(outerZonePass.body.data.subtotal, 600);
      assert.equal(outerZonePass.body.data.deliveryFee, 60);
      assert.equal(outerZonePass.body.data.totalAmount, 660);
      console.log('PASS [8, 9 & 14]: Exact equality passes, pickup vs delivery zone minimums verified');
    }

    console.log('ALL MINIMUM ORDER VALIDATION TESTS PASSED!');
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

runMinimumOrderValidationTests().catch(err => {
  console.error('minimumOrderValidation.test.ts failed:', err);
  process.exit(1);
});
