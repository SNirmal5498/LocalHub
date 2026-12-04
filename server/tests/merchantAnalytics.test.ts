import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AnalyticsEvent,
  Business,
  Category,
  InventoryMovement,
  Notification,
  Offer,
  OfferRedemption,
  Order,
  Product,
  Review,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runMerchantAnalyticsTests() {
  const runId = `ANALYT-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    offers: [] as string[],
    orders: [] as string[],
    reviews: [] as string[],
    movements: [] as string[],
    events: [] as string[],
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
      Review.init(),
      InventoryMovement.init(),
      AnalyticsEvent.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9911000001',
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

    const [merchantA, merchantB, pendingOwner, buyer1, buyer2, formulaBuyer] = await Promise.all([
      makeUser('Analytics Merchant A', 'owner'),
      makeUser('Analytics Merchant B', 'owner'),
      makeUser('Analytics Pending Owner', 'owner'),
      makeUser('Repeat Buyer Alice', 'customer'),
      makeUser('New Buyer Bob', 'customer'),
      makeUser('=CMD|"/C calc"!A0', 'customer'),
    ]);

    const catPantry = await Category.create({
      name: `${runId} Pantry`,
      slug: `${runId.toLowerCase()}-pantry`,
      isActive: true,
    });
    const catTea = await Category.create({
      name: `${runId} Tea`,
      slug: `${runId.toLowerCase()}-tea`,
      isActive: true,
    });
    createdIds.categories.push(String(catPantry._id), String(catTea._id));

    const [bizA, bizB, bizPending, bizNyTz] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Gourmet Hub`,
        slug: `${runId.toLowerCase()}-gourmet-hub`,
        category: catPantry.name,
        phone: '9800112201',
        address: '101 Market Street',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Rival Shop`,
        slug: `${runId.toLowerCase()}-rival-shop`,
        category: catPantry.name,
        phone: '9800112202',
        address: '202 Crosscut Rd',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641012',
        timezone: 'Asia/Kolkata',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
      Business.create({
        owner: String(pendingOwner.user._id),
        name: `${runId} Pending Shop`,
        slug: `${runId.toLowerCase()}-pending-shop`,
        category: catPantry.name,
        phone: '9800112203',
        address: '303 Avinashi Rd',
        city: 'Coimbatore',
        status: 'pending',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} NY Timezone Branch`,
        slug: `${runId.toLowerCase()}-ny-branch`,
        category: catPantry.name,
        phone: '9800112204',
        address: '10 Broadway',
        city: 'New York',
        country: 'United States',
        timezone: 'America/New_York',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
    ]);
    createdIds.businesses.push(
      String(bizA._id),
      String(bizB._id),
      String(bizPending._id),
      String(bizNyTz._id)
    );

    const app = express();
    app.use(express.json());
    app.use('/api/analytics', analyticsRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server!.once('listening', resolve));
    const { port } = server.address() as any;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (path: string, method = 'GET', token?: string | null, body?: any) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { status: res.status, body: json, text, headers: res.headers };
    };

    // 1, 2 & 13. Security, Cross-Merchant Isolation, Invalid Filters & Empty State
    {
      const endpoints = [
        `/analytics/merchant/${bizA._id}/overview`,
        `/analytics/merchant/${bizA._id}/revenue-trends`,
        `/analytics/merchant/${bizA._id}/products`,
        `/analytics/merchant/${bizA._id}/orders`,
        `/analytics/merchant/${bizA._id}/customers`,
        `/analytics/merchant/${bizA._id}/inventory`,
        `/analytics/merchant/${bizA._id}/offers`,
        `/analytics/merchant/${bizA._id}/export?type=sales`,
      ];

      for (const ep of endpoints) {
        assert.equal((await requestJson(ep, 'GET')).status, 401, `Unauth must fail on ${ep}`);
        assert.equal((await requestJson(ep, 'GET', buyer1.token)).status, 403, `Customer blocked on ${ep}`);
        assert.equal((await requestJson(ep, 'GET', merchantB.token)).status, 403, `Cross-merchant blocked on ${ep}`);
      }

      assert.equal(
        (await requestJson(`/analytics/merchant/${bizPending._id}/overview`, 'GET', pendingOwner.token)).status,
        403
      );

      // Invalid custom date range / preset rejected (400)
      assert.equal(
        (await requestJson(`/analytics/merchant/${bizA._id}/overview?range=bad_range`, 'GET', merchantA.token)).status,
        400
      );
      assert.equal(
        (
          await requestJson(
            `/analytics/merchant/${bizA._id}/overview?range=custom&startDate=2026-12-10&endDate=2026-12-01`,
            'GET',
            merchantA.token
          )
        ).status,
        400
      );

      // Empty baseline
      const emptyOv = await requestJson(`/analytics/merchant/${bizA._id}/overview?range=30d`, 'GET', merchantA.token);
      assert.equal(emptyOv.status, 200);
      assert.equal(emptyOv.body.data.overview.totalOrders, 0);
      assert.equal(emptyOv.body.data.overview.grossSales, 0);
      assert.equal(emptyOv.body.data.overview.netRevenue, 0);
      assert.equal(emptyOv.body.data.overview.averageProductRating, null);

      console.log('PASS [1-2, 13]: Analytics RBAC, cross-merchant isolation, filter validation & empty state verified');
    }

    // Create Products (standalone + variant product with deliberate stale scalar stock + slow-moving)
    const prodHoney = await Product.create({
      business: String(bizA._id),
      name: 'Wildflower Honey',
      sku: 'HNY-MAIN',
      category: catPantry.name,
      categoryId: String(catPantry._id),
      price: 300,
      stock: 99, // intentionally mismatched from active variants sum to test variant single-source-of-truth!
      lowStockThreshold: 5,
      isAvailable: true,
      hasVariants: true,
      variantAttributes: ['Jar Size'],
      variants: [
        {
          name: '250g Jar',
          sku: 'HNY-250',
          options: { 'Jar Size': '250g' },
          optionSignature: 'Jar Size=250g',
          price: 300,
          stock: 4, // low stock! (sum active = 14)
          images: [],
          isActive: true,
        },
        {
          name: '1kg Jar',
          sku: 'HNY-1KG',
          options: { 'Jar Size': '1kg' },
          optionSignature: 'Jar Size=1kg',
          price: 900,
          stock: 10,
          images: [],
          isActive: true,
        },
      ],
    });

    const prodTea = await Product.create({
      business: String(bizA._id),
      name: 'Nilgiri Orthodox Tea',
      sku: 'TEA-001',
      category: catTea.name,
      categoryId: String(catTea._id),
      price: 200,
      stock: 20,
      lowStockThreshold: 5,
      isAvailable: true,
      hasVariants: false,
    });

    const prodSlow = await Product.create({
      business: String(bizA._id),
      name: 'Cardamom Infused Salt',
      sku: 'SLT-001',
      category: catPantry.name,
      categoryId: String(catPantry._id),
      price: 150,
      stock: 15,
      lowStockThreshold: 5,
      isAvailable: true,
      hasVariants: false,
    });

    const prodDeletedSnapshot = await Product.create({
      business: String(bizA._id),
      name: 'Limited Winter Spice Old Name',
      sku: 'WSP-01',
      category: catPantry.name,
      price: 100,
      stock: 0,
      isAvailable: false,
      isDeleted: true,
    });

    createdIds.products.push(
      String(prodHoney._id),
      String(prodTea._id),
      String(prodSlow._id),
      String(prodDeletedSnapshot._id)
    );

    const promoOffer = await Offer.create({
      business: String(bizA._id),
      title: 'Festive Rs 100 Off',
      couponCode: `FEST100${Date.now().toString().slice(-3)}`,
      discountType: 'fixed',
      discountValue: 100,
      scope: 'storewide',
      minimumOrder: 500,
      isActive: true,
    });
    createdIds.offers.push(String(promoOffer._id));

    // Seed Inventory Movements & AnalyticsEvents (product_view ONLY for prodHoney!)
    const mv = await InventoryMovement.create({
      business: String(bizA._id),
      product: String(prodTea._id),
      productName: prodTea.name,
      movementType: 'manual_addition',
      quantityDelta: 20,
      previousStock: 0,
      newStock: 20,
      actor: String(merchantA.user._id),
      actorRole: 'owner',
    });
    createdIds.movements.push(String(mv._id));

    const viewDocs = await AnalyticsEvent.insertMany([
      { business: String(bizA._id), eventType: 'product_view', metadata: { productId: String(prodHoney._id) } },
      { business: String(bizA._id), eventType: 'product_view', metadata: { productId: String(prodHoney._id) } },
      { business: String(bizA._id), eventType: 'product_view', metadata: { productId: String(prodHoney._id) } },
      { business: String(bizA._id), eventType: 'product_view', metadata: { productId: String(prodHoney._id) } },
      { business: String(bizA._id), eventType: 'storefront_view' },
    ]);
    createdIds.events.push(...viewDocs.map(d => String(d._id)));

    const now = new Date();
    const tenDaysAgo = new Date(now.getTime() - 10 * 86400000);
    const v250Id = String(prodHoney.variants![0]._id);
    const v1kgId = String(prodHoney.variants![1]._id);

    // Seed diverse real orders for Store A:
    // Order 1 (10 days ago, Alice, Paid, Completed, Multi-item + Variant + Delivery Fee 40 + Offer Discount 100):
    //   Items: 2x Honey 250g (600) + 1x Tea (200) -> subtotal=800, discount=100, deliveryFee=40, totalAmount=740
    // Order 2 (Today, Alice = RETURNING customer, Paid, Completed, Pickup):
    //   Items: 1x Honey 1kg (900) + 1x Archived Historical Snapshot (100) -> subtotal=1000, discount=0, deliveryFee=0, totalAmount=1000
    // Order 3 (Today, Bob = NEW customer, Completed BUT paymentStatus='pending' UNPAID -> EXCLUDED from Net Revenue!):
    //   Items: 2x Tea (400) -> subtotal=400, totalAmount=400, orderStatus='Completed', paymentStatus='pending'
    // Order 4 (Today, Paid then REFUNDED + Coupon applied):
    //   Items: 1x Honey 250g (300) + 1x Tea (200) -> subtotal=500, discount=100, deliveryFee=0, totalAmount=400, paymentStatus='refunded'
    // Order 5 (Today, CANCELLED + Coupon attempted -> MUST NOT count in offer redemptions or revenue!):
    //   Items: 1x Honey 1kg (900) -> subtotal=900, discount=100, totalAmount=800, orderStatus='Cancelled'
    // Order 6 (Today, FAILED Payment -> Excluded):
    //   Items: 1x Tea (200) -> totalAmount=200, paymentStatus='failed'
    // Order 7 (Today, formulaBuyer with formula injection name, Paid, Completed):
    //   Items: 1x Tea (200) -> subtotal=200, discount=0, deliveryFee=0, totalAmount=200
    const createdOrders = await Order.insertMany([
      {
        orderNumber: `${runId}-O1`,
        customer: String(buyer1.user._id),
        customerName: buyer1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [
          {
            product: String(prodHoney._id),
            variantId: v250Id,
            variantName: '250g Jar',
            variantSku: 'HNY-250',
            name: 'Wildflower Honey',
            price: 300,
            quantity: 2,
          },
          {
            product: String(prodTea._id),
            sku: 'TEA-001',
            name: 'Nilgiri Orthodox Tea',
            price: 200,
            quantity: 1,
          },
        ],
        subtotal: 800,
        discount: 100,
        deliveryFee: 40,
        couponCode: promoOffer.couponCode,
        appliedOfferId: String(promoOffer._id),
        appliedOfferTitle: promoOffer.title,
        totalAmount: 740,
        deliveryType: 'delivery',
        deliveryAddress: { street: '45 Race Course', city: 'Coimbatore', state: 'TN', postalCode: '641018' },
        phone: '9911000001',
        paymentMethod: 'cod',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        createdAt: tenDaysAgo,
        updatedAt: tenDaysAgo,
      },
      {
        orderNumber: `${runId}-O2`,
        customer: String(buyer1.user._id),
        customerName: buyer1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [
          {
            product: String(prodHoney._id),
            variantId: v1kgId,
            variantName: '1kg Jar',
            variantSku: 'HNY-1KG',
            name: 'Wildflower Honey',
            price: 900,
            quantity: 1,
          },
          {
            product: String(prodDeletedSnapshot._id),
            sku: 'WSP-01',
            name: 'Seasonal Historical Blend',
            price: 100,
            quantity: 1,
          },
        ],
        subtotal: 1000,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 1000,
        deliveryType: 'pickup',
        phone: '9911000001',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        createdAt: now,
        updatedAt: now,
      },
      {
        orderNumber: `${runId}-O3-UNPAID`,
        customer: String(buyer2.user._id),
        customerName: buyer2.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [{ product: String(prodTea._id), name: 'Nilgiri Orthodox Tea', price: 200, quantity: 2 }],
        subtotal: 400,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 400,
        deliveryType: 'pickup',
        phone: '9911000002',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'pending',
        orderStatus: 'Completed',
        createdAt: now,
        updatedAt: now,
      },
      {
        orderNumber: `${runId}-O4-REFUND`,
        customer: String(buyer2.user._id),
        customerName: buyer2.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [
          { product: String(prodHoney._id), variantId: v250Id, variantName: '250g Jar', name: 'Wildflower Honey', price: 300, quantity: 1 },
          { product: String(prodTea._id), name: 'Nilgiri Orthodox Tea', price: 200, quantity: 1 },
        ],
        subtotal: 500,
        discount: 100,
        deliveryFee: 0,
        couponCode: promoOffer.couponCode,
        appliedOfferId: String(promoOffer._id),
        appliedOfferTitle: promoOffer.title,
        totalAmount: 400,
        deliveryType: 'pickup',
        phone: '9911000002',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'refunded',
        orderStatus: 'Completed',
        createdAt: now,
        updatedAt: now,
      },
      {
        orderNumber: `${runId}-O5-CANCELLED`,
        customer: String(buyer2.user._id),
        customerName: buyer2.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [{ product: String(prodHoney._id), variantId: v1kgId, name: 'Wildflower Honey', price: 900, quantity: 1 }],
        subtotal: 900,
        discount: 100,
        deliveryFee: 0,
        couponCode: promoOffer.couponCode,
        appliedOfferId: String(promoOffer._id),
        totalAmount: 800,
        deliveryType: 'delivery',
        deliveryAddress: { street: '11 Cancel Rd', city: 'Coimbatore', postalCode: '641001' },
        phone: '9911000002',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        orderStatus: 'Cancelled',
        createdAt: now,
        updatedAt: now,
      },
      {
        orderNumber: `${runId}-O6-FAILED`,
        customer: String(buyer2.user._id),
        customerName: buyer2.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [{ product: String(prodTea._id), name: 'Nilgiri Orthodox Tea', price: 200, quantity: 1 }],
        subtotal: 200,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 200,
        deliveryType: 'pickup',
        phone: '9911000002',
        paymentMethod: 'cod',
        paymentStatus: 'failed',
        orderStatus: 'Completed',
        createdAt: now,
        updatedAt: now,
      },
      {
        orderNumber: `${runId}-O7-CSV`,
        customer: String(formulaBuyer.user._id),
        customerName: formulaBuyer.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [{ product: String(prodTea._id), name: 'Nilgiri Orthodox Tea', price: 200, quantity: 1 }],
        subtotal: 200,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 200,
        deliveryType: 'pickup',
        phone: '9911000003',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        createdAt: now,
        updatedAt: now,
      },
    ]);
    createdIds.orders.push(...createdOrders.map(o => String(o._id)));

    // Store B order to double-check zero leakage
    const bizBOrder = await Order.create({
      orderNumber: `${runId}-B1`,
      customer: String(buyer1.user._id),
      customerName: buyer1.user.name,
      business: String(bizB._id),
      businessName: bizB.name,
      items: [{ product: 'p-b', name: 'Secret Rival Product', price: 9999, quantity: 1 }],
      subtotal: 9999,
      discount: 0,
      deliveryFee: 0,
      totalAmount: 9999,
      deliveryType: 'pickup',
      phone: '9911000009',
      paymentMethod: 'pay_at_store',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
    });
    createdIds.orders.push(String(bizBOrder._id));

    // 3, 4 & 5. Overview Calculations, Multi-item No Double-Counting, Unpaid Exclusion & Refund Reconciliation
    {
      const ov30 = await requestJson(`/analytics/merchant/${bizA._id}/overview?range=30d`, 'GET', merchantA.token);
      assert.equal(ov30.status, 200);
      const o = ov30.body.data.overview;

      assert.equal(o.totalOrders, 7, 'Each order counted strictly once regardless of multiple items');
      assert.equal(o.paidOrdersCount, 3, 'Only O1 (740), O2 (1000), O7 (200) are paid non-cancelled non-refunded');
      assert.equal(o.unpaidCompletedOrdersCount, 1, 'Completed-but-pending O3 must be flagged as unpaid');
      assert.equal(o.unpaidCompletedAmount, 400);
      assert.equal(o.refundedOrdersCount, 1);
      assert.equal(o.refundedAmount, 400);
      assert.equal(o.failedPaymentsCount, 1);
      assert.equal(o.cancelledOrdersCount, 1);

      // Gross Sales = (800 + 40) [O1] + 1000 [O2] + 500 [O4 refunded] + 200 [O7] = 2540
      assert.equal(o.grossSales, 2540);
      // Discounts on O1 (100) + O4 (100) = 200
      assert.equal(o.discountsApplied, 200);
      // Net Revenue = 740 + 1000 + 200 = 1940 == Gross 2540 - Discounts 200 - Refunds 400!
      assert.equal(o.netRevenue, 1940);
      assert.equal(o.grossSales - o.discountsApplied - o.refundedAmount, o.netRevenue);
      assert.equal(o.deliveryFeesCollected, 40);
      assert.equal(o.avgOrderValue, Number((1940 / 3).toFixed(2)));

      console.log('PASS [3-5]: Overview Gross vs Net Revenue reconciliation, unpaid exclusion, refund & multi-item counts verified');
    }

    // 6. Date Filters (Today excludes 10-day-old O1 -> netRevenue = O2(1000) + O7(200) = 1200) & Revenue Trends
    {
      const ovToday = await requestJson(`/analytics/merchant/${bizA._id}/overview?range=today`, 'GET', merchantA.token);
      assert.equal(ovToday.status, 200);
      assert.equal(ovToday.body.data.overview.netRevenue, 1200);
      assert.equal(ovToday.body.data.overview.paidOrdersCount, 2);

      const trendsRes = await requestJson(
        `/analytics/merchant/${bizA._id}/revenue-trends?range=30d&granularity=weekly`,
        'GET',
        merchantA.token
      );
      assert.equal(trendsRes.status, 200);
      assert.ok(Array.isArray(trendsRes.body.data.dailySeries) && trendsRes.body.data.dailySeries.length === 30);
      assert.ok(Array.isArray(trendsRes.body.data.weeklySeries) && trendsRes.body.data.weeklySeries.length >= 4);
      assert.ok(Array.isArray(trendsRes.body.data.monthlySeries) && trendsRes.body.data.monthlySeries.length >= 1);

      console.log('PASS [6]: Date range presets & daily/weekly/monthly trend aggregations verified');
    }

    // 7. Business Timezone Boundaries (America/New_York UTC-5 vs Asia/Kolkata UTC+5:30)
    {
      // Boundary timestamp: 2026-12-04T02:00:00.000Z
      // In Asia/Kolkata (UTC+5:30): 2026-12-04 07:30 -> Dec 04
      // In America/New_York (UTC-5): 2026-12-03 21:00 -> Dec 03!
      const boundaryTs = new Date('2026-12-04T02:00:00.000Z');
      const tzOrder = await Order.create({
        orderNumber: `${runId}-TZ1`,
        customer: String(buyer1.user._id),
        customerName: buyer1.user.name,
        business: String(bizNyTz._id),
        businessName: bizNyTz.name,
        items: [{ product: 'p-tz', name: 'NY Espresso', price: 350, quantity: 1 }],
        subtotal: 350,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 350,
        deliveryType: 'pickup',
        phone: '9911000010',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        createdAt: boundaryTs,
        updatedAt: boundaryTs,
      });
      createdIds.orders.push(String(tzOrder._id));

      const nyDec3 = await requestJson(
        `/analytics/merchant/${bizNyTz._id}/overview?range=custom&startDate=2026-12-03&endDate=2026-12-03`,
        'GET',
        merchantA.token
      );
      const nyDec4 = await requestJson(
        `/analytics/merchant/${bizNyTz._id}/overview?range=custom&startDate=2026-12-04&endDate=2026-12-04`,
        'GET',
        merchantA.token
      );
      assert.equal(nyDec3.body.data.timezone, 'America/New_York');
      assert.equal(nyDec3.body.data.overview.netRevenue, 350, '02:00Z belongs to Dec 03 in New York');
      assert.equal(nyDec4.body.data.overview.netRevenue, 0, '02:00Z must NOT appear on Dec 04 in New York');

      console.log('PASS [7]: IANA business timezone midnight boundary classification verified');
    }

    // 8 & 9. Product & Variant Performance, Historical Snapshot, Real Conversion Tracking, Filtering & Sorting
    {
      const prodRes = await requestJson(
        `/analytics/merchant/${bizA._id}/products?range=30d&sortBy=unitsSold&sortOrder=desc`,
        'GET',
        merchantA.token
      );
      assert.equal(prodRes.status, 200);
      const items = prodRes.body.data.items;

      const honeyRow = items.find((i: any) => i.productId === String(prodHoney._id));
      assert.ok(honeyRow);
      // Honey sold across O1 (2x 250g = 600 gross * 700/800 net = 525) + O2 (1x 1kg = 900 net) -> 3 unitsSold, 2 orders, 4 trackedViews => conversion 50%
      assert.equal(honeyRow.unitsSold, 3);
      assert.equal(honeyRow.ordersCount, 2);
      assert.equal(honeyRow.trackedViews, 4);
      assert.equal(honeyRow.conversionRate, 50);
      assert.equal(honeyRow.variants.length, 2);
      assert.equal(honeyRow.variants[0].unitsSold + honeyRow.variants[1].unitsSold, 3);

      const teaRow = items.find((i: any) => i.productId === String(prodTea._id));
      assert.ok(teaRow);
      assert.equal(teaRow.trackedViews, 0);
      assert.equal(teaRow.conversionRate, null, 'Conversion must stay null when no views tracked');

      // Deleted product preserved via Order.items historical snapshot
      const deletedRow = items.find((i: any) => i.productId === String(prodDeletedSnapshot._id));
      assert.ok(deletedRow);
      assert.equal(deletedRow.name, 'Seasonal Historical Blend');
      assert.equal(deletedRow.unitsSold, 1);
      assert.equal(deletedRow.netRevenue, 100);

      // Search & category filter works
      const teaFilterRes = await requestJson(
        `/analytics/merchant/${bizA._id}/products?range=30d&category=${encodeURIComponent(catTea.name)}&q=Nilgiri`,
        'GET',
        merchantA.token
      );
      assert.equal(teaFilterRes.status, 200);
      assert.equal(teaFilterRes.body.data.items.length, 1);

      console.log('PASS [8-9]: Historical product snapshots, variant breakdown, conversion nulls & filtering verified');
    }

    // 10. Order & Customer Analytics (Unique Customers, New vs Returning, Repeat Rate, Privacy)
    {
      const ordAnalytics = await requestJson(`/analytics/merchant/${bizA._id}/orders?range=30d`, 'GET', merchantA.token);
      assert.equal(ordAnalytics.status, 200);
      assert.equal(ordAnalytics.body.data.summary.totalOrders, 7);
      const pickupEntry = ordAnalytics.body.data.fulfillmentDistribution.find((f: any) => f.type === 'pickup');
      const delivEntry = ordAnalytics.body.data.fulfillmentDistribution.find((f: any) => f.type === 'delivery');
      assert.equal(pickupEntry.count, 5);
      assert.equal(delivEntry.count, 2);

      // Customer analytics over `today` window: Alice ordered 10 days ago + today => RETURNING; Bob & FormulaBuyer => NEW
      const custToday = await requestJson(`/analytics/merchant/${bizA._id}/customers?range=today`, 'GET', merchantA.token);
      assert.equal(custToday.status, 200);
      assert.equal(custToday.body.data.summary.totalUniqueCustomers, 3);
      assert.equal(custToday.body.data.summary.returningCustomers, 1);
      assert.equal(custToday.body.data.summary.newCustomers, 2);

      // Verify zero PII (no email, phone, password, home address leaked on topCustomers)
      const firstCust = custToday.body.data.topCustomers[0];
      assert.equal(firstCust.email, undefined);
      assert.equal(firstCust.phone, undefined);
      assert.equal(firstCust.password, undefined);

      console.log('PASS [10]: Order distribution, customer new/returning cohorts & privacy protection verified');
    }

    // 11. Inventory Analytics (Single Source of Truth: Variant Sum = 14 instead of stale scalar 99!)
    {
      const invRes = await requestJson(`/analytics/merchant/${bizA._id}/inventory?range=30d`, 'GET', merchantA.token);
      assert.equal(invRes.status, 200);
      const inv = invRes.body.data;
      // Active products stock units: Honey active variants (4 + 10 = 14, NOT 99!) + Tea (20) + Slow Salt (15) = 49
      assert.equal(inv.summary.totalStockUnits, 49, 'Must strictly sum active variants instead of double counting scalar stock');
      assert.equal(inv.summary.lowStockProducts, 1); // Honey has 250g at stock=4
      assert.ok(inv.movementSummary.some((m: any) => m.movementType === 'manual_addition' && m.totalQuantityDelta === 20));
      assert.ok(inv.slowMovingProducts.some((s: any) => s.productId === String(prodSlow._id) && s.unitsSold === 0));

      console.log('PASS [11]: Inventory analytics single source of truth & movement velocity verified');
    }

    // 12. Offer Analytics (Excludes Refunded & Cancelled/Failed Redemptions!)
    {
      const offRes = await requestJson(`/analytics/merchant/${bizA._id}/offers?range=30d`, 'GET', merchantA.token);
      assert.equal(offRes.status, 200);
      const offSum = offRes.body.data.summary;
      // Only O1 succeeded (paid, non-cancelled, non-refunded); O4 (refunded) & O5 (cancelled) MUST be excluded!
      assert.equal(offSum.successfulRedemptions, 1);
      assert.equal(offSum.totalDiscountApplied, 100);
      assert.equal(offSum.promotionalSales, 740);
      assert.equal(offSum.totalStoreNetRevenue, 1940);

      console.log('PASS [12]: Offer analytics count strictly paid non-cancelled checkouts');
    }

    // 14 & 15. CSV Export Security (Formula Injection Neutralization + PII Exclusion) & Bulk Query Efficiency
    {
      const salesCsv = await requestJson(`/analytics/merchant/${bizA._id}/export?type=sales&range=30d`, 'GET', merchantA.token);
      assert.equal(salesCsv.status, 200);
      assert.match(salesCsv.headers.get('content-type') || '', /text\/csv/i);
      assert.ok(salesCsv.text.includes('Gross Sales (INR)'));

      const ordersCsv = await requestJson(`/analytics/merchant/${bizA._id}/export?type=orders&range=30d`, 'GET', merchantA.token);
      assert.equal(ordersCsv.status, 200);
      // Formula injection prefix '=CMD...' MUST be escaped as "'=CMD..." (never raw '=CMD')
      assert.ok(ordersCsv.text.includes("'=CMD|"), 'CSV export must neutralize formula injection');
      assert.ok(!ordersCsv.text.includes('45 Race Course'), 'Orders CSV must exclude street address PII');
      assert.ok(!ordersCsv.text.includes('Secret Rival Product'), 'CSV export must exclude Merchant B data');

      // Bulk performance test (50 extra orders aggregated cleanly within 2000ms)
      const bulkDocs = Array.from({ length: 50 }).map((_, idx) => ({
        orderNumber: `${runId}-BULK-${idx}`,
        customer: String(buyer1.user._id),
        customerName: buyer1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [{ product: String(prodTea._id), name: 'Nilgiri Orthodox Tea', price: 200, quantity: 1 }],
        subtotal: 200,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 200,
        deliveryType: 'pickup',
        phone: '9911000001',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
        createdAt: new Date(Date.now() - (idx % 25) * 86400000),
      }));
      const insertedBulk = await Order.insertMany(bulkDocs);
      createdIds.orders.push(...insertedBulk.map(b => String(b._id)));

      const t0 = Date.now();
      const [perfOv, perfTr] = await Promise.all([
        requestJson(`/analytics/merchant/${bizA._id}/overview?range=30d`, 'GET', merchantA.token),
        requestJson(`/analytics/merchant/${bizA._id}/revenue-trends?range=30d`, 'GET', merchantA.token),
      ]);
      const elapsed = Date.now() - t0;
      assert.equal(perfOv.status, 200);
      assert.equal(perfTr.status, 200);
      assert.equal(perfOv.body.data.overview.netRevenue, 1940 + 50 * 200);
      assert.ok(elapsed < 3000, `Expected fast indexed aggregation (<3000ms), took ${elapsed}ms`);

      console.log(`PASS [14-15]: CSV formula safety, PII omission & indexed aggregation speed (${elapsed}ms) verified`);
    }

    console.log('\nALL MERCHANT ANALYTICS TESTS PASSED SUCCESSFULLY.');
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
      if (createdIds.reviews.length > 0) await Review.deleteMany({ _id: { $in: createdIds.reviews } });
      if (createdIds.movements.length > 0) await InventoryMovement.deleteMany({ _id: { $in: createdIds.movements } });
      if (createdIds.events.length > 0) await AnalyticsEvent.deleteMany({ _id: { $in: createdIds.events } });
      if (createdIds.offers.length > 0) await Offer.deleteMany({ _id: { $in: createdIds.offers } });
      if (createdIds.products.length > 0) await Product.deleteMany({ _id: { $in: createdIds.products } });
      if (createdIds.businesses.length > 0) await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      if (createdIds.categories.length > 0) await Category.deleteMany({ _id: { $in: createdIds.categories } });
      if (createdIds.users.length > 0) await User.deleteMany({ _id: { $in: createdIds.users } });
      await mongoose.disconnect();
    }
  }
}

runMerchantAnalyticsTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Merchant analytics test failed:', err);
    process.exit(1);
  });
