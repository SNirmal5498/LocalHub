import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Category,
  InventoryMovement,
  Notification,
  Offer,
  OfferRedemption,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import { createOrderWithInventory } from '../services/order.service.js';

async function runOffersAndDiscountsTests() {
  const runId = `OFFER-${Date.now()}`;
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
      Offer.init(),
      OfferRedemption.init(),
      Order.init(),
    ]);

    // Verify DB-level unique active coupon per business index exists
    const offerIndexes = await Offer.collection.indexes();
    const uniqueCouponIdx = offerIndexes.find(
      (idx: any) => idx.name === 'unique_active_coupon_per_business'
    );
    assert.ok(uniqueCouponIdx && uniqueCouponIdx.unique === true, 'unique_active_coupon_per_business unique index must exist');

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9500000001',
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

    const [merchantA, merchantB, cust1, cust2, cust3, cust4] = await Promise.all([
      makeUser('Offer Merchant A', 'owner'),
      makeUser('Offer Merchant B', 'owner'),
      makeUser('Offer Buyer 1', 'customer'),
      makeUser('Offer Buyer 2', 'customer'),
      makeUser('Offer Buyer 3', 'customer'),
      makeUser('Offer Buyer 4', 'customer'),
    ]);

    const [catBakery, catDairy] = await Promise.all([
      Category.create({ name: `${runId} Bakery`, slug: `${runId.toLowerCase()}-bakery`, isActive: true }),
      Category.create({ name: `${runId} Dairy`, slug: `${runId.toLowerCase()}-dairy`, isActive: true }),
    ]);
    createdIds.categories.push(String(catBakery._id), String(catDairy._id));

    const [bizA, bizB, bizPending] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Sweet Hearth`,
        slug: `${runId.toLowerCase()}-sweet-hearth`,
        category: 'Food & Bakery',
        phone: '9511111111',
        address: '15 Bakers St',
        city: 'Bengaluru',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Spice Mart`,
        slug: `${runId.toLowerCase()}-spice-mart`,
        category: 'Grocery',
        phone: '9522222222',
        address: '25 Market Rd',
        city: 'Bengaluru',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Draft Cafe`,
        slug: `${runId.toLowerCase()}-draft-cafe`,
        category: 'Cafe',
        phone: '9533333333',
        address: '99 Pending Ln',
        city: 'Bengaluru',
        status: 'pending',
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id), String(bizPending._id));

    const [prodBread, prodCheese, prodRival] = await Promise.all([
      Product.create({
        business: String(bizA._id),
        name: `${runId} Artisan Bread`,
        category: catBakery.name,
        categoryId: String(catBakery._id),
        price: 500,
        stock: 50,
        sku: `${runId}-BRD-1`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizA._id),
        name: `${runId} Aged Cheddar`,
        category: catDairy.name,
        categoryId: String(catDairy._id),
        price: 1000,
        stock: 50,
        sku: `${runId}-CHD-1`,
        isAvailable: true,
      }),
      Product.create({
        business: String(bizB._id),
        name: `${runId} Cardamom Pack`,
        category: catBakery.name,
        price: 400,
        stock: 50,
        sku: `${runId}-CRD-1`,
        isAvailable: true,
      }),
    ]);
    createdIds.products.push(String(prodBread._id), String(prodCheese._id), String(prodRival._id));

    const app = express();
    app.use(express.json());
    app.use('/api/offers', offerRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server!.once('listening', () => resolve()));
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (path: string, method = 'GET', token?: string, body?: any) => {
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (path === '/offers' && method === 'POST' && json?.data?._id) {
        createdIds.offers.push(String(json.data._id));
      }
      if (path === '/orders' && method === 'POST' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const futureEnd = new Date(Date.now() + 7 * 86400000).toISOString();
    const pastStart = new Date(Date.now() - 86400000).toISOString();

    // 1. Create Percentage Storewide Offer with Max Cap + Normalized Coupon Code
    const pctRes = await requestJson('/offers', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      title: '20% Off Orders Above ₹999',
      description: 'Maximum savings capped at ₹250',
      discountType: 'percentage',
      discountValue: 20,
      scope: 'storewide',
      couponCode: '  save 20 ',
      minimumOrder: 999,
      maximumDiscount: 250,
      startDate: pastStart,
      endDate: futureEnd,
      usageLimit: 10,
      perCustomerLimit: 1,
    });
    assert.equal(pctRes.status, 201);
    const pctOffer = pctRes.body.data;
    assert.equal(pctOffer.couponCode, 'SAVE20');
    assert.equal(pctOffer.lifecycleStatus, 'active');

    // 2. Create Fixed Amount Product-Specific Offer
    const fixedProdRes = await requestJson('/offers', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      title: 'Flat ₹150 Off Artisan Bread',
      discountType: 'fixed',
      discountValue: 150,
      scope: 'products',
      applicableProducts: [String(prodBread._id)],
      couponCode: 'BREAD150',
      startDate: pastStart,
      endDate: futureEnd,
    });
    assert.equal(fixedProdRes.status, 201);
    const fixedProdOffer = fixedProdRes.body.data;

    // 3. Create Category-Specific Offer + reject foreign product ownership
    const foreignProdOfferAttempt = await requestJson('/offers', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      title: 'Cross Store Trick',
      discountType: 'fixed',
      discountValue: 50,
      scope: 'products',
      applicableProducts: [String(prodRival._id)],
    });
    assert.equal(foreignProdOfferAttempt.status, 400);

    const catAutoRes = await requestJson('/offers', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      title: 'Dairy Lovers 10% Auto Promo',
      discountType: 'percentage',
      discountValue: 10,
      scope: 'categories',
      applicableCategories: [catDairy.name],
      couponCode: '', // automatic campaign
      startDate: pastStart,
      endDate: futureEnd,
      usageLimit: 2, // used for concurrency test #13a
    });
    assert.equal(catAutoRes.status, 201);
    const catAutoOffer = catAutoRes.body.data;

    // 4 & 5. Duplicate active coupon code in same business rejected (400), while other store allowed
    const dupCouponRes = await requestJson('/offers', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      title: 'Duplicate SAVE20',
      discountType: 'fixed',
      discountValue: 50,
      couponCode: 'save20',
      startDate: pastStart,
      endDate: futureEnd,
    });
    assert.equal(dupCouponRes.status, 400);
    assert.match(dupCouponRes.body.message, /already used/i);

    const rivalSameCodeRes = await requestJson('/offers', 'POST', merchantB.token, {
      businessId: String(bizB._id),
      title: 'Rival SAVE20',
      discountType: 'fixed',
      discountValue: 50,
      couponCode: 'SAVE20',
      startDate: pastStart,
      endDate: futureEnd,
    });
    assert.equal(rivalSameCodeRes.status, 201, 'Different merchant should be able to use same code');
    const rivalOffer = rivalSameCodeRes.body.data;

    // Raw DB duplicate index test
    await assert.rejects(
      async () => {
        await Offer.create({
          business: String(bizA._id),
          title: 'Raw DB Dup',
          discountType: 'fixed',
          discountValue: 20,
          couponCode: 'SAVE20',
          isActive: true,
        });
      },
      (err: any) => err?.code === 11000
    );

    // 6. Expired, Scheduled Future, and Paused Offers rejected on validate/checkout and hidden publicly
    const [expiredRes, scheduledRes, pausedRes] = await Promise.all([
      requestJson('/offers', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        title: 'Expired Sale',
        discountType: 'percentage',
        discountValue: 25,
        couponCode: 'OLD25',
        startDate: new Date(Date.now() - 10 * 86400000).toISOString(),
        endDate: new Date(Date.now() - 86400000).toISOString(),
      }),
      requestJson('/offers', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        title: 'Future Launch',
        discountType: 'percentage',
        discountValue: 30,
        couponCode: 'SOON30',
        startDate: new Date(Date.now() + 3 * 86400000).toISOString(),
        endDate: new Date(Date.now() + 10 * 86400000).toISOString(),
      }),
      requestJson('/offers', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        title: 'Paused Deal',
        discountType: 'fixed',
        discountValue: 100,
        couponCode: 'PAUSE100',
        isActive: false,
        startDate: pastStart,
        endDate: futureEnd,
      }),
    ]);
    assert.equal(expiredRes.status, 201);
    assert.equal(scheduledRes.status, 201);
    assert.equal(pausedRes.status, 201);
    assert.equal(expiredRes.body.data.lifecycleStatus, 'expired');
    assert.equal(scheduledRes.body.data.lifecycleStatus, 'scheduled');
    assert.equal(pausedRes.body.data.lifecycleStatus, 'paused');

    const publicBizOffers = await requestJson(`/offers/business/${bizA._id}`);
    assert.equal(publicBizOffers.status, 200);
    const pubIds = publicBizOffers.body.data.map((o: any) => o._id);
    assert.ok(pubIds.includes(pctOffer._id) && pubIds.includes(fixedProdOffer._id) && pubIds.includes(catAutoOffer._id));
    assert.ok(!pubIds.includes(expiredRes.body.data._id));
    assert.ok(!pubIds.includes(scheduledRes.body.data._id));
    assert.ok(!pubIds.includes(pausedRes.body.data._id));

    for (const badCode of ['OLD25', 'SOON30', 'PAUSE100']) {
      const valBad = await requestJson('/offers/validate', 'POST', cust1.token, {
        businessId: String(bizA._id),
        couponCode: badCode,
        subtotal: 2000,
      });
      assert.equal(valBad.status, 400, `Expected 400 validating inactive/expired/scheduled code ${badCode}`);
    }

    // 7, 8 & 11. Minimum order, product eligibility, max discount cap, negative prevention & cross-merchant coupon block
    {
      // Minimum order 999 not met on ₹500 Bread
      const minOrderFail = await requestJson('/offers/validate', 'POST', cust1.token, {
        businessId: String(bizA._id),
        couponCode: 'SAVE20',
        items: [{ productId: String(prodBread._id), quantity: 1 }],
      });
      assert.equal(minOrderFail.status, 400);
      assert.match(minOrderFail.body.message, /minimum requirement/i);

      // BREAD150 does NOT apply to Cheese-only cart
      const wrongProdCoupon = await requestJson('/offers/validate', 'POST', cust1.token, {
        businessId: String(bizA._id),
        couponCode: 'BREAD150',
        items: [{ productId: String(prodCheese._id), quantity: 1 }],
      });
      assert.equal(wrongProdCoupon.status, 400);

      // Rival store coupon rejected on BizA (note B does not have BREAD150)
      const crossStoreCoupon = await requestJson('/offers/validate', 'POST', cust1.token, {
        businessId: String(bizB._id),
        couponCode: 'BREAD150',
        items: [{ productId: String(prodRival._id), quantity: 1 }],
      });
      assert.equal(crossStoreCoupon.status, 404);

      // SAVE20 on ₹2000 (2x Aged Cheddar) => 20% = 400 -> capped at ₹250!
      const capCheck = await requestJson('/offers/validate', 'POST', cust1.token, {
        businessId: String(bizA._id),
        couponCode: 'SAVE20',
        items: [{ productId: String(prodCheese._id), quantity: 2 }],
      });
      assert.equal(capCheck.status, 200);
      assert.equal(capCheck.body.data.discount, 250);
      assert.equal(capCheck.body.data.finalTotal, 1750);
    }

    // 10, 12, 13b, 15. Per-customer limit concurrency race (perCustomerLimit = 1 on SAVE20), tampered client discount ignored, immutable snapshot preserved
    {
      const raceCust1 = await Promise.all(
        [1, 2, 3].map(() =>
          requestJson('/orders', 'POST', cust1.token, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodCheese._id), quantity: 2, price: 1 }], // real subtotal = 2000, cap discount = 250
            deliveryType: 'pickup',
            phone: '9500000001',
            couponCode: 'SAVE20',
            discount: 1999, // frontend tampering attempt (must be ignored / rejected or recalculated strictly)
            totalAmount: 1,
          })
        )
      );
      const wins = raceCust1.filter(r => r.status === 201);
      const losses = raceCust1.filter(r => r.status === 400);
      assert.equal(wins.length, 1, `Expected strictly 1 win under perCustomerLimit=1 race, got ${wins.length}`);
      assert.equal(losses.length, 2);

      const wonOrder = wins[0].body.data;
      assert.equal(wonOrder.subtotal, 2000);
      assert.equal(wonOrder.discount, 250, 'Server cap ₹250 must override any spoofed client discount');
      assert.equal(wonOrder.totalAmount, 1750);
      assert.equal(wonOrder.couponCode, 'SAVE20');
      assert.equal(wonOrder.appliedOfferId, pctOffer._id);
      assert.equal(wonOrder.appliedOfferSnapshot.discountValue, 20);
      assert.equal(wonOrder.appliedOfferSnapshot.maximumDiscount, 250);

      // After editing or deactivating pctOffer, existing order snapshot stays immutable
      await requestJson(`/offers/${pctOffer._id}`, 'PUT', merchantA.token, {
        title: 'Renamed Offer',
        discountValue: 5,
        maximumDiscount: 50,
      });
      const dbOrder = await Order.findById(wonOrder._id).lean();
      assert.equal(dbOrder!.discount, 250);
      assert.equal(dbOrder!.appliedOfferTitle, '20% Off Orders Above ₹999');
      assert.equal(dbOrder!.appliedOfferSnapshot.discountValue, 20);
    }

    // 9 & 13a. Concurrent global usageLimit = 2 test on Category Auto Offer (catAutoOffer on Cheddar ₹1000 -> ₹100 off -> total 900)
    {
      const [r1, r2, r3] = await Promise.all(
        [cust2.token, cust3.token, cust4.token].map(tok =>
          requestJson('/orders', 'POST', tok, {
            businessId: String(bizA._id),
            items: [{ productId: String(prodCheese._id), quantity: 1 }], // matches Dairy auto promo!
            deliveryType: 'pickup',
            phone: '9500000002',
          })
        )
      );
      // Note: automatic non-coupon promos: first 2 buyers get the ₹100 Dairy auto promo, 3rd hits global limit -> auto-skips or orders at full price?
      // Look closely: reserveOfferRedemption throws 400 if exhausted concurrently! Let's check:
      const outcomes = [r1, r2, r3];
      const discountedOrders = outcomes.filter(r => r.status === 201 && r.body.data.discount === 100);
      assert.equal(discountedOrders.length, 2, 'Strictly 2 concurrent customers can redeem usageLimit=2 offer');

      const refreshedAuto = await Offer.findById(catAutoOffer._id).lean();
      assert.equal(refreshedAuto!.usedCount, 2);
      assert.equal(await OfferRedemption.countDocuments({ offer: catAutoOffer._id }), 2);

      // Exhausted offer must disappear from public product offers discovery
      const cheeseOffersAfterLimit = await requestJson(`/offers/product/${prodCheese._id}`);
      assert.equal(
        cheeseOffersAfterLimit.body.data.some((o: any) => o._id === catAutoOffer._id),
        false,
        'Exhausted offer must NOT appear in public product offers'
      );
    }

    // 14. Failed checkout persistence MUST roll back coupon/offer redemption cleanly!
    {
      const beforeUsed = (await Offer.findById(fixedProdOffer._id).lean())!.usedCount;
      await assert.rejects(
        async () => {
          await createOrderWithInventory(
            {
              userId: String(cust2.user._id),
              userName: cust2.user.name,
              businessId: String(bizA._id),
              items: [{ productId: String(prodBread._id), quantity: 1 }],
              deliveryType: 'pickup',
              phone: '9500000002',
              couponCode: 'BREAD150',
            },
            {
              persistOrder: async () => {
                throw new Error('Simulated DB error after offer reservation');
              },
            }
          );
        },
        /Simulated DB error/
      );

      const afterFailedUsed = (await Offer.findById(fixedProdOffer._id).lean())!.usedCount;
      assert.equal(afterFailedUsed, beforeUsed, 'Failed checkout must NOT increment offer usedCount');
      assert.equal(await OfferRedemption.countDocuments({ offer: fixedProdOffer._id }), 0);
    }

    // Negative total prevention & cancellation does not restore coupon usage
    {
      const highFixedRes = await requestJson('/offers', 'POST', merchantB.token, {
        businessId: String(bizB._id),
        title: 'Mega ₹1000 Off',
        discountType: 'fixed',
        discountValue: 1000,
        couponCode: 'MEGA1000',
        startDate: pastStart,
        endDate: futureEnd,
      });
      assert.equal(highFixedRes.status, 201);

      const clampOrderRes = await requestJson('/orders', 'POST', cust2.token, {
        businessId: String(bizB._id),
        items: [{ productId: String(prodRival._id), quantity: 1 }], // 400 INR
        deliveryType: 'pickup',
        phone: '9500000002',
        couponCode: 'MEGA1000',
      });
      assert.equal(clampOrderRes.status, 201);
      assert.equal(clampOrderRes.body.data.discount, 400);
      assert.equal(clampOrderRes.body.data.totalAmount, 0, 'Total must clamp cleanly at ₹0 and never go negative');

      // Cancelling restores product stock cleanly, while coupon usage count stays recorded per policy
      assert.equal((await requestJson(`/orders/${clampOrderRes.body.data._id}/cancel`, 'POST', cust2.token)).status, 200);
      assert.equal((await Offer.findById(highFixedRes.body.data._id).lean())!.usedCount, 1);
    }

    // 16. RBAC, ownership, redemption history & delete-vs-deactivate protection
    {
      // Customer & Rival Merchant blocked from merchant offer actions & redemption logs
      assert.equal((await requestJson(`/offers/${pctOffer._id}/redemptions`, 'GET', cust1.token)).status, 403);
      assert.equal((await requestJson(`/offers/${pctOffer._id}/redemptions`, 'GET', merchantB.token)).status, 403);
      assert.equal((await requestJson(`/offers/${pctOffer._id}/status`, 'PATCH', merchantB.token, { isActive: false })).status, 403);
      assert.equal((await requestJson('/offers', 'POST', cust1.token, { businessId: String(bizA._id), title: 'Cust Hack', discountType: 'fixed', discountValue: 10 })).status, 403);
      assert.equal((await requestJson('/offers', 'POST', merchantA.token, { businessId: String(bizPending._id), title: 'Pending Store', discountType: 'fixed', discountValue: 10 })).status, 403);

      // Owning merchant views itemized redemptions without private emails
      const redemptionsRes = await requestJson(`/offers/${pctOffer._id}/redemptions`, 'GET', merchantA.token);
      assert.equal(redemptionsRes.status, 200);
      assert.equal(redemptionsRes.body.data.redemptions.length, 1);
      assert.equal(redemptionsRes.body.data.redemptions[0].customerName, cust1.user.name);
      assert.equal(redemptionsRes.body.data.redemptions[0].email, undefined);

      // Deleting an already-redeemed offer deactivates safely instead of erasing order history
      const safeDeleteRedeemed = await requestJson(`/offers/${pctOffer._id}`, 'DELETE', merchantA.token);
      assert.equal(safeDeleteRedeemed.status, 200);
      assert.equal(safeDeleteRedeemed.body.deactivated, true);
      assert.equal((await Offer.findById(pctOffer._id).lean())!.isActive, false);

      // Resuming a paused offer that conflicts with existing active coupon in same business is blocked (400)
      await requestJson(`/offers/${fixedProdOffer._id}/status`, 'PATCH', merchantA.token, { isActive: false });
      const activeDupAfterPause = await requestJson('/offers', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        title: 'Replacement BREAD150',
        discountType: 'fixed',
        discountValue: 100,
        couponCode: 'BREAD150',
        startDate: pastStart,
        endDate: futureEnd,
      });
      assert.equal(activeDupAfterPause.status, 201);
      const resumeConflictRes = await requestJson(
        `/offers/${fixedProdOffer._id}/status`,
        'PATCH',
        merchantA.token,
        { isActive: true }
      );
      assert.equal(resumeConflictRes.status, 400);
    }

    console.log('ALL OFFERS & DISCOUNTS MANAGEMENT TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await OfferRedemption.deleteMany({ offer: { $in: createdIds.offers } });
      await InventoryMovement.deleteMany({ product: { $in: createdIds.products } });
      await Notification.deleteMany({
        $or: [
          { user: { $in: createdIds.users } },
          { relatedId: { $in: createdIds.orders } },
        ],
      });
      await Order.deleteMany({ _id: { $in: createdIds.orders } });
      await Offer.deleteMany({ _id: { $in: createdIds.offers } });
      await Product.deleteMany({ _id: { $in: createdIds.products } });
      await Category.deleteMany({ _id: { $in: createdIds.categories } });
      await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      await User.deleteMany({ _id: { $in: createdIds.users } });
      await mongoose.disconnect();
    }
  }
}

runOffersAndDiscountsTests().catch(err => {
  console.error('Offers and Discounts test suite failed:', err);
  process.exit(1);
});
