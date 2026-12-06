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
  Notification,
  Order,
  Product,
  Review,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import notificationRoutes from '../routes/notification.routes.js';
import orderRoutes from '../routes/order.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runMerchantDashboardTests() {
  const runId = `test-merch-dash-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    reviews: [] as string[],
    notifications: [] as string[],
    events: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9000000900',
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

    const merchantA = await makeUser('Dash Merchant A', 'owner');
    const merchantB = await makeUser('Dash Merchant B', 'owner');
    const customer = await makeUser('Dash Customer', 'customer');
    const admin = await makeUser('Dash Admin', 'admin');

    const createBiz = async (
      ownerId: string,
      label: string,
      status: 'active' | 'pending' | 'rejected' | 'suspended' = 'active'
    ) => {
      const biz = await Business.create({
        owner: ownerId,
        name: `${runId} ${label}`,
        slug: `${runId}-${label.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 5)}`,
        category: 'Grocery & Fresh',
        phone: '9876543900',
        address: '42 Market Road',
        city: 'Coimbatore',
        status,
        pickupAvailable: true,
        deliveryAvailable: true,
      });
      createdIds.businesses.push(String(biz._id));
      return biz;
    };

    const bizActiveA = await createBiz(String(merchantA.user._id), 'Active Store A', 'active');
    const bizPendingA = await createBiz(String(merchantA.user._id), 'Pending Store A', 'pending');
    const bizRejectedA = await createBiz(String(merchantA.user._id), 'Rejected Store A', 'rejected');
    const bizSuspendedA = await createBiz(String(merchantA.user._id), 'Suspended Store A', 'suspended');
    const bizActiveB = await createBiz(String(merchantB.user._id), 'Active Store B', 'active');

    const app = express();
    app.use(express.json());
    app.use('/api/analytics', analyticsRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/notifications', notificationRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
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
      if (method === 'POST' && path === '/orders' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // 1. Access control: unauthenticated, customer, cross-merchant, pending/rejected/suspended blocked (401/403)
    {
      assert.equal((await requestJson(`/analytics/business/${bizActiveA._id}`, 'GET')).status, 401);
      assert.equal((await requestJson(`/analytics/business/${bizActiveA._id}`, 'GET', customer.token)).status, 403);
      assert.equal((await requestJson(`/orders/business/${bizActiveA._id}`, 'GET', customer.token)).status, 403);

      // Cross-merchant isolation
      assert.equal((await requestJson(`/analytics/business/${bizActiveB._id}`, 'GET', merchantA.token)).status, 403);
      assert.equal((await requestJson(`/orders/business/${bizActiveB._id}`, 'GET', merchantA.token)).status, 403);

      // Non-active storefronts cannot access operational analytics or orders for merchants
      for (const nonActiveBiz of [bizPendingA, bizRejectedA, bizSuspendedA]) {
        assert.equal((await requestJson(`/analytics/business/${nonActiveBiz._id}`, 'GET', merchantA.token)).status, 403);
        assert.equal((await requestJson(`/orders/business/${nonActiveBiz._id}`, 'GET', merchantA.token)).status, 403);
      }

      // Invalid range query returns 400
      assert.equal((await requestJson(`/analytics/business/${bizActiveA._id}?range=invalid`, 'GET', merchantA.token)).status, 400);

      // Initial empty dashboard state has zero totals and null product rating (never fabricated)
      const initDash = await requestJson(`/analytics/business/${bizActiveA._id}?range=7d`, 'GET', merchantA.token);
      assert.equal(initDash.status, 200);
      assert.equal(initDash.body.data.summary.totalRevenue, 0);
      assert.equal(initDash.body.data.summary.totalOrders, 0);
      assert.equal(initDash.body.data.summary.averageProductRating, null);
      assert.equal(initDash.body.data.dailyTrends.length, 7);

      // Admin can inspect pending/active business analytics legitimately
      const adminDash = await requestJson(`/analytics/business/${bizActiveA._id}`, 'GET', admin.token);
      assert.equal(adminDash.status, 200);

      console.log('PASS [1-4]: Merchant dashboard RBAC, status gating, range validation, and empty baseline passed');
    }

    // 2. Products & Variants inventory health + low-stock trigger via order
    const prodHealthy = await Product.create({
      business: String(bizActiveA._id),
      name: 'Artisan Olive Oil',
      sku: 'OIL-001',
      category: 'Pantry',
      price: 200,
      stock: 8, // placing qty 4 drops this to 4 -> triggers low-stock alert!
      isAvailable: true,
    });
    const prodLowScalar = await Product.create({
      business: String(bizActiveA._id),
      name: 'Himalayan Pink Salt',
      sku: 'SALT-LOW',
      category: 'Pantry',
      price: 150,
      stock: 4,
      isAvailable: true,
    });
    const prodVariantLow = await Product.create({
      business: String(bizActiveA._id),
      name: 'Organic Honey Jar',
      category: 'Pantry',
      price: 250,
      stock: 12,
      isAvailable: true,
      hasVariants: true,
      variantAttributes: ['Size'],
      variants: [
        {
          name: '250g',
          sku: 'HONEY-250',
          options: { Size: '250g' },
          optionSignature: 'Size=250g',
          price: 250,
          stock: 2, // low stock variant
          images: [],
          isActive: true,
        },
        {
          name: '1kg',
          sku: 'HONEY-1KG',
          options: { Size: '1kg' },
          optionSignature: 'Size=1kg',
          price: 800,
          stock: 10,
          images: [],
          isActive: true,
        },
      ],
    });
    const prodOutOfStock = await Product.create({
      business: String(bizActiveA._id),
      name: 'Sold Out Tea Pack',
      sku: 'TEA-000',
      category: 'Beverages',
      price: 120,
      stock: 0,
      isAvailable: true,
      hasVariants: true,
      variantAttributes: ['Pack'],
      variants: [
        {
          name: '100g',
          sku: 'TEA-100',
          options: { Pack: '100g' },
          optionSignature: 'Pack=100g',
          price: 120,
          stock: 0,
          images: [],
          isActive: true,
        },
      ],
    });
    createdIds.products.push(
      String(prodHealthy._id),
      String(prodLowScalar._id),
      String(prodVariantLow._id),
      String(prodOutOfStock._id)
    );

    // 3. Orders across statuses & payment outcomes + low-stock trigger
    const advanceAndComplete = async (orderId: string, deliveryType: 'delivery' | 'pickup') => {
      let lastPickupOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) lastPickupOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      const steps =
        deliveryType === 'delivery'
          ? ['Accepted', 'Preparing', 'Ready', 'Out for Delivery', 'Completed']
          : ['Accepted', 'Preparing', 'Ready', 'Completed'];
      for (const s of steps) {
        const res = await requestJson(
          `/orders/${orderId}/status`,
          'PUT',
          merchantA.token,
          deliveryType === 'pickup' && s === 'Completed' ? { status: s, otp: lastPickupOtp } : { status: s }
        );
        assert.equal(res.status, 200, `Failed moving order ${orderId} to ${s}: ${res.body.message}`);
      }
    };

    // Order 1: qty 4 of prodHealthy (price 200 -> 800) -> drops stock to 4 (low stock alert!) -> Completed COD
    const o1 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodHealthy._id), quantity: 4 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '11 Privacy St', city: 'Coimbatore' },
        phone: '9888877777',
        paymentMethod: 'cod',
      })
    ).body.data;
    await advanceAndComplete(String(o1._id), 'delivery');

    // Order 2: qty 2 of prodLowScalar (price 150 -> 300) -> Completed + confirmed paid (Pay at Store)
    const o2 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodLowScalar._id), quantity: 2 }],
        deliveryType: 'pickup',
        phone: '9888877777',
        paymentMethod: 'pay_at_store',
      })
    ).body.data;
    await advanceAndComplete(String(o2._id), 'pickup');
    const confirmO2 = await requestJson(`/orders/${o2._id}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: 'POS-TEST-01',
    });
    assert.equal(confirmO2.status, 200);

    // Order 3: Pending unpaid order (500) -> MUST NOT count in totalRevenue
    const o3 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodVariantLow._id), variantId: String(prodVariantLow.variants![1]._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      })
    ).body.data;
    assert.ok(o3._id);

    // Order 4: Cancelled order (250) -> MUST NOT count in totalRevenue or popularProducts
    const o4 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodVariantLow._id), variantId: String(prodVariantLow.variants![0]._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      })
    ).body.data;
    assert.equal((await requestJson(`/orders/${o4._id}/cancel`, 'POST', customer.token)).status, 200);

    // Order 5: Rejected order (200) -> MUST NOT count in totalRevenue
    const o5 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodHealthy._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      })
    ).body.data;
    assert.equal(
      (
        await requestJson(`/orders/${o5._id}/status`, 'PUT', merchantA.token, {
          status: 'Rejected',
          reason: 'Out of stock for test fixture',
        })
      ).status,
      200
    );

    // Order 6: Completed but payment failed -> MUST NOT count in totalRevenue
    const o6 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodHealthy._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      })
    ).body.data;
    await advanceAndComplete(String(o6._id), 'pickup');
    assert.equal(
      (await requestJson(`/orders/${o6._id}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'failed',
        reason: 'Customer could not pay upon pickup',
      })).status,
      200
    );

    // Order 7: Completed but refunded -> MUST NOT count in totalRevenue
    const o7 = (
      await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: String(prodHealthy._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      })
    ).body.data;
    await advanceAndComplete(String(o7._id), 'pickup');
    assert.equal(
      (await requestJson(`/orders/${o7._id}/payment`, 'PUT', merchantA.token, { paymentStatus: 'paid', confirmed: true })).status,
      200
    );
    assert.equal(
      (await requestJson(`/orders/${o7._id}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'refunded',
        reason: 'Bottle seal damaged on handoff',
      })).status,
      200
    );

    // Older completed orders directly inserted with backdated timestamps to test 7d vs 30d vs 12m ranges
    const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
    const sixtyDaysAgo = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

    const o20d = await Order.create({
      orderNumber: `LH-${Date.now()}-20D`,
      customer: String(customer.user._id),
      customerName: customer.user.name,
      business: String(bizActiveA._id),
      businessName: bizActiveA.name,
      items: [{ product: String(prodHealthy._id), name: prodHealthy.name, price: 200, quantity: 1 }],
      subtotal: 200,
      discount: 0,
      totalAmount: 200,
      deliveryType: 'pickup',
      phone: '9888877777',
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
      createdAt: twentyDaysAgo,
      updatedAt: twentyDaysAgo,
    });
    const o60d = await Order.create({
      orderNumber: `LH-${Date.now()}-60D`,
      customer: String(customer.user._id),
      customerName: customer.user.name,
      business: String(bizActiveA._id),
      businessName: bizActiveA.name,
      items: [{ product: String(prodLowScalar._id), name: prodLowScalar.name, price: 150, quantity: 1 }],
      subtotal: 150,
      discount: 0,
      totalAmount: 150,
      deliveryType: 'pickup',
      phone: '9888877777',
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
      createdAt: sixtyDaysAgo,
      updatedAt: sixtyDaysAgo,
    });
    createdIds.orders.push(String(o20d._id), String(o60d._id));

    // Genuine vs hidden reviews & store view telemetry
    const revStorePub = await Review.create({
      reviewType: 'business',
      customer: String(customer.user._id),
      customerName: customer.user.name,
      business: String(bizActiveA._id),
      rating: 4,
      comment: 'Friendly local shop!',
      status: 'published',
    });
    const revStoreHidden = await Review.create({
      reviewType: 'business',
      customer: String(admin.user._id),
      customerName: admin.user.name,
      business: String(bizActiveA._id),
      rating: 1,
      comment: 'Spam hidden review',
      status: 'hidden',
    });
    const revProdPub = await Review.create({
      reviewType: 'product',
      customer: String(customer.user._id),
      customerName: customer.user.name,
      business: String(bizActiveA._id),
      product: String(prodHealthy._id),
      order: String(o1._id),
      rating: 5,
      comment: 'Pure olive oil!',
      status: 'published',
    });
    createdIds.reviews.push(String(revStorePub._id), String(revStoreHidden._id), String(revProdPub._id));

    const viewEvt = await AnalyticsEvent.create({
      business: String(bizActiveA._id),
      eventType: 'storefront_view',
    });
    createdIds.events.push(String(viewEvt._id));

    // Verify 7d vs 30d vs 12m analytics calculations
    const dash7d = await requestJson(`/analytics/business/${bizActiveA._id}?range=7d`, 'GET', merchantA.token);
    assert.equal(dash7d.status, 200);
    const s7 = dash7d.body.data.summary;

    // Lifetime Completed Sales: o1 (800) + o2 (300) + o20d (200) + o60d (150) = 1450 (o3 pending, o4 cancelled, o5 rejected, o6 failed, o7 refunded excluded!)
    assert.equal(s7.totalRevenue, 1450);
    // Confirmed Paid excluding cancelled/rejected/refunded: o2 (300) + o20d (200) + o60d (150) = 650
    assert.equal(s7.confirmedPaidRevenue, 650);
    assert.equal(s7.refundedAmount, 200);
    assert.equal(s7.totalOrders, 9);
    assert.equal(s7.pendingOrdersCount, 1);
    assert.equal(s7.completedOrdersCount, 6); // o1, o2, o6, o7, o20d, o60d
    assert.equal(s7.cancelledOrdersCount, 1);
    assert.equal(s7.rejectedOrdersCount, 1);
    assert.equal(s7.refundedOrdersCount, 1);
    assert.equal(s7.failedPaymentsCount, 1);

    // 7d periodRevenue = o1 (800) + o2 (300) = 1100
    assert.equal(s7.periodRevenue, 1100);
    assert.equal(dash7d.body.data.dailyTrends.length, 7);

    // Inventory & variants accuracy
    assert.equal(s7.totalProducts, 4);
    assert.equal(s7.activeProducts, 3); // prodHealthy(stock 1), prodLowScalar(stock 2), prodVariantLow(stock 12)
    assert.equal(s7.outOfStockProducts, 1); // prodOutOfStock
    assert.equal(s7.lowStockProducts, 3); // prodHealthy(now 1), prodLowScalar(now 2), prodVariantLow(250g has 2 left!)

    // Reviews & store views accuracy
    assert.equal(s7.rating, 4);
    assert.equal(s7.reviewCount, 1);
    assert.equal(s7.averageProductRating, 5);
    assert.equal(s7.productRatingCount, 1);
    assert.equal(s7.storeViews, 1);

    // 30d adds o20d (+200 => 1300) and has 30 buckets
    const dash30d = await requestJson(`/analytics/business/${bizActiveA._id}?range=30d`, 'GET', merchantA.token);
    assert.equal(dash30d.status, 200);
    assert.equal(dash30d.body.data.dailyTrends.length, 30);
    assert.equal(dash30d.body.data.summary.periodRevenue, 1300);

    // 12m adds o60d (+150 => 1450) and has 12 monthly buckets
    const dash12m = await requestJson(`/analytics/business/${bizActiveA._id}?range=12m`, 'GET', merchantA.token);
    assert.equal(dash12m.status, 200);
    assert.equal(dash12m.body.data.dailyTrends.length, 12);
    assert.equal(dash12m.body.data.summary.periodRevenue, 1450);

    // Top selling products should rank prodHealthy first and NOT include cancelled/rejected/failed/refunded units
    assert.equal(dash7d.body.data.popularProducts[0].name, 'Artisan Olive Oil');
    assert.equal(dash7d.body.data.popularProducts[0].quantity, 4);
    console.log('PASS [5-11]: Revenue exclusion, inventory/variant health, 7d/30d/12m trends, and review separation verified');

    // 4. Paginated privacy-safe dashboard recent orders endpoint
    const page1 = await requestJson(
      `/orders/business/${bizActiveA._id}?page=1&limit=4&summary=true`,
      'GET',
      merchantA.token
    );
    assert.equal(page1.status, 200);
    assert.equal(page1.body.data.length, 4);
    assert.equal(page1.body.pagination.total, 9);
    assert.equal(page1.body.pagination.totalPages, 3);
    assert.equal(page1.body.pagination.hasNextPage, true);
    assert.equal(page1.body.pagination.hasPrevPage, false);

    const firstRow = page1.body.data[0];
    assert.ok(firstRow.orderNumber);
    assert.ok(firstRow.customerName);
    assert.equal(firstRow.phone, undefined, 'Summary order rows must not leak raw customer phone PII');
    assert.equal(firstRow.deliveryAddress, undefined, 'Summary order rows must not leak raw deliveryAddress');
    assert.equal(firstRow.customer, undefined, 'Summary order rows must not expose customer ID');

    const page3 = await requestJson(
      `/orders/business/${bizActiveA._id}?page=3&limit=4&summary=true`,
      'GET',
      merchantA.token
    );
    assert.equal(page3.status, 200);
    assert.equal(page3.body.data.length, 1);
    assert.equal(page3.body.pagination.hasNextPage, false);
    assert.equal(page3.body.pagination.hasPrevPage, true);

    // 5. Notifications include new order, low-stock alert, and merchant can mark notification read
    const notifRes = await requestJson('/notifications', 'GET', merchantA.token);
    assert.equal(notifRes.status, 200);
    const lowStockNotif = notifRes.body.data.find((n: any) => n.type === 'inventory');
    assert.ok(lowStockNotif, 'Low-stock inventory notification should be created for merchant A');
    assert.ok(notifRes.body.data.some((n: any) => n.type === 'order'), 'Order notifications should exist for merchant A');

    // Merchant B cannot read/modify Merchant A notifications
    const crossRead = await requestJson(`/notifications/${lowStockNotif._id}/read`, 'PUT', merchantB.token);
    assert.equal(crossRead.status, 403);

    const markReadRes = await requestJson(`/notifications/${lowStockNotif._id}/read`, 'PUT', merchantA.token);
    assert.equal(markReadRes.status, 200);
    assert.equal(markReadRes.body.data.isRead, true);

    console.log('PASS [12-14]: Paginated privacy-safe recent orders and low-stock/order notifications passed');
    console.log('\nALL MERCHANT DASHBOARD & ANALYTICS TESTS PASSED SUCCESSFULLY.');
  } finally {
    setEmailTransportForTesting(null);
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.products.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.products } });
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.reviews.length > 0) {
        await Review.deleteMany({ _id: { $in: createdIds.reviews } });
      }
      if (createdIds.events.length > 0) {
        await AnalyticsEvent.deleteMany({ _id: { $in: createdIds.events } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.users.length > 0) {
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runMerchantDashboardTests().catch(err => {
  console.error('MERCHANT DASHBOARD TEST FAILED:', err);
  process.exit(1);
});
