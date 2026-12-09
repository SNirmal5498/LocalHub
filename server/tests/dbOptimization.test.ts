import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import express from 'express';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/localhub_test_db_opt';
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = TEST_DB_URI;
process.env.JWT_SECRET = 'test_jwt_secret_db_optimization_987654';

import {
  Business,
  Cart,
  Category,
  connectMongo,
  disconnectMongo,
  ensureDatabaseIndexes,
  Notification,
  Offer,
  Order,
  OrderConversation,
  PlatformSetting,
  Product,
  Service,
  Settlement,
  SupportTicket,
  User,
} from '../db/db.js';
import { getMongoPoolConfig, validateRuntimeEnvironment } from '../config/env.js';
import { getJwtSecret } from '../middleware/auth.js';
import { attachFinalErrorHandler } from '../../server.js';
import businessRoutes from '../routes/business.routes.js';
import productRoutes from '../routes/product.routes.js';
import orderRoutes from '../routes/order.routes.js';
import notificationRoutes from '../routes/notification.routes.js';
import { getAdminMerchantPayableBalances } from '../services/earnings.service.js';
import {
  getUnreadOrderMessageCount,
  listConversationsForParticipant,
} from '../services/orderMessaging.service.js';
import { computeSuperAdminPaymentsSummary } from '../services/superAdminPayments.service.js';

let server: http.Server;
let baseUrl = '';

function signToken(user: { _id: string; email: string; role: string }) {
  return jwt.sign(
    { id: String(user._id), email: user.email, role: user.role, type: 'access', tokenVersion: 0 },
    getJwtSecret(),
    { expiresIn: '1h', algorithm: 'HS256' }
  );
}

function flattenPlanStages(node: any): string[] {
  if (!node || typeof node !== 'object') return [];
  const res: string[] = [];
  if (node.stage) res.push(String(node.stage));
  if (node.indexName) res.push(`IDX:${node.indexName}`);
  if (node.inputStage) res.push(...flattenPlanStages(node.inputStage));
  if (Array.isArray(node.inputStages)) {
    for (const s of node.inputStages) res.push(...flattenPlanStages(s));
  }
  return res;
}

async function reqJson(path: string, token?: string): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, { headers });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

async function runTests() {
  try {
    // -------------------------------------------------------------------------
    // 1. Pool & Env Validation + Connection Lifecycle Recovery
    // -------------------------------------------------------------------------
    const prodPool = getMongoPoolConfig({ NODE_ENV: 'production' });
    assert.equal(prodPool.autoIndex, false);
    assert.equal(prodPool.maxPoolSize, 25);
    assert.equal(prodPool.minPoolSize, 2);

    const devPool = getMongoPoolConfig({ NODE_ENV: 'development' });
    assert.equal(devPool.autoIndex, true);
    assert.equal(devPool.maxPoolSize, 10);

    assert.throws(
      () =>
        validateRuntimeEnvironment({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb+srv://test-user:FAKE_TEST_PASSWORD@example.invalid/localhub',
          JWT_SECRET: '0123456789abcdef0123456789abcdef',
          APP_BASE_URL: 'https://localhub.example.com',
          CLIENT_URL: 'https://localhub.example.com',
          CORS_ORIGINS: 'https://localhub.example.com',
          MONGO_MAX_POOL_SIZE: '10',
          MONGO_MIN_POOL_SIZE: '15',
        }),
      /MONGO_MIN_POOL_SIZE/
    );

    await connectMongo();
    await mongoose.connection.dropDatabase();
    await disconnectMongo();
    assert.equal(mongoose.connection.readyState, 0);

    // Recover cleanly on reconnect
    await connectMongo();
    assert.equal(mongoose.connection.readyState, 1);
    const idxResult = await ensureDatabaseIndexes();
    assert.ok(idxResult.modelsProcessed >= 35);
    assert.equal(idxResult.errors.length, 0, `Unexpected index errors: ${JSON.stringify(idxResult.errors)}`);
    console.log('PASS [1]: Pool config validation, graceful disconnect/reconnect recovery & ensureDatabaseIndexes verified');

    // Sync indexes across test collections cleanly
    await Promise.all([
      User.syncIndexes(),
      Business.syncIndexes(),
      Category.syncIndexes(),
      Product.syncIndexes(),
      Service.syncIndexes(),
      Order.syncIndexes(),
      Cart.syncIndexes(),
      Offer.syncIndexes(),
      Notification.syncIndexes(),
      OrderConversation.syncIndexes(),
      SupportTicket.syncIndexes(),
      Settlement.syncIndexes(),
    ]);

    const app = express();
    app.use(express.json());
    app.use('/api/businesses', businessRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/notifications', notificationRoutes);
    attachFinalErrorHandler(app);

    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    // Seed realistic multi-store, multi-category dataset
    const pwHash = await bcrypt.hash('Pass1234!', 10);
    const [cust1, owner1, owner2, sa1] = await User.create([
      { name: 'Cust One', email: 'cust1.opt@example.com', password: pwHash, role: 'customer', status: 'active' },
      { name: 'Owner One', email: 'owner1.opt@example.com', password: pwHash, role: 'owner', status: 'active' },
      { name: 'Owner Two', email: 'owner2.opt@example.com', password: pwHash, role: 'owner', status: 'active' },
      { name: 'Admin One', email: 'admin.opt@example.com', password: pwHash, role: 'superadmin', status: 'active' },
    ]);
    const custToken = signToken(cust1);
    const ownerToken = signToken(owner1);

    await PlatformSetting.create({
      key: 'global',
      commissionEnabled: true,
      defaultCommissionRate: 10,
      commissionBasis: 'order_total',
    });

    await Category.findOneAndUpdate(
      { slug: 'food-bakery' },
      { $set: { name: 'Food & Bakery', slug: 'food-bakery', isActive: true, commissionRate: 8 } },
      { upsert: true }
    );
    await Category.findOneAndUpdate(
      { slug: 'tech-repairs' },
      { $set: { name: 'Tech & Repairs', slug: 'tech-repairs', isActive: true }, $unset: { commissionRate: 1 } },
      { upsert: true }
    );

    const [biz1, biz2] = await Business.create([
      {
        owner: String(owner1._id),
        name: 'Bengaluru Artisan Loaf',
        slug: 'bengaluru-artisan-loaf',
        category: 'Food & Bakery',
        phone: '9876543210',
        address: '1 MG Rd',
        city: 'Bengaluru',
        latitude: 12.9716,
        longitude: 77.5946,
        status: 'active',
        rating: 4.8,
        reviewCount: 20,
        isDeleted: false,
      },
      {
        owner: String(owner2._id),
        name: 'Quick Fix Gadgets',
        slug: 'quick-fix-gadgets',
        category: 'Tech & Repairs',
        phone: '9876543211',
        address: '2 Residency Rd',
        city: 'Bengaluru',
        latitude: 12.9716,
        longitude: 77.5946,
        status: 'active',
        rating: 4.1,
        reviewCount: 5,
        commissionRate: 15,
        isDeleted: false,
      },
    ]);

    await Service.create({
      business: String(biz2._id),
      name: 'Screen Replacement Express',
      description: 'Same-day phone screen replacement',
      price: 1999,
    });

    const prodsPayload: any[] = [];
    for (let i = 0; i < 40; i++) {
      const targetBiz = i % 2 === 0 ? biz1 : biz2;
      prodsPayload.push({
        business: String(targetBiz._id),
        name: i === 0 ? 'Matcha Croissant Special' : `Item ${i}`,
        price: 100 + i * 25,
        discountPrice: i % 5 === 0 ? 90 + i * 20 : null,
        category: targetBiz.category,
        stock: 20,
        isAvailable: true,
        moderationStatus: 'approved',
        isDeleted: false,
        sku: `OPT-SKU-${i}`,
        createdAt: new Date(Date.now() - i * 60_000),
      });
    }
    const prods = await Product.insertMany(prodsPayload);

    const ordersPayload: any[] = [];
    for (let i = 0; i < 24; i++) {
      const targetBiz = i % 2 === 0 ? biz1 : biz2;
      ordersPayload.push({
        orderNumber: `LH-OPT-${1000 + i}`,
        customer: String(cust1._id),
        customerName: cust1.name,
        business: String(targetBiz._id),
        businessName: targetBiz.name,
        items: [{ product: String(prods[i]._id), name: prods[i].name, price: 1000, quantity: 1 }],
        subtotal: 1000,
        totalAmount: 1000,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        orderStatus: i < 18 ? 'Completed' : 'Pending',
        deliveryType: 'pickup',
        phone: '9876543210',
        createdAt: new Date(Date.now() - i * 120_000),
      });
    }
    const createdOrders = await Order.insertMany(ordersPayload);

    await Settlement.create([
      {
        settlementNumber: 'STL-OPT-1',
        business: String(biz1._id),
        businessName: biz1.name,
        grossEligibleSales: 2000,
        platformCommission: 160,
        netSettlementAmount: 1840,
        initiatedBy: String(sa1._id),
        status: 'completed',
        orderIds: [String(createdOrders[0]._id)],
      },
      {
        settlementNumber: 'STL-OPT-2',
        business: String(biz2._id),
        businessName: biz2.name,
        grossEligibleSales: 1000,
        platformCommission: 150,
        netSettlementAmount: 850,
        initiatedBy: String(sa1._id),
        status: 'pending',
        orderIds: [String(createdOrders[1]._id)],
      },
    ]);

    await Notification.insertMany([
      { user: String(cust1._id), title: 'Ord 1', message: 'Confirmed', type: 'order', isRead: false },
      { user: String(cust1._id), title: 'Ord 2', message: 'Shipped', type: 'order', isRead: true },
      { user: String(cust1._id), title: 'Promo', message: 'Welcome', type: 'general', isRead: false },
    ]);

    await OrderConversation.create([
      {
        order: String(createdOrders[0]._id),
        orderNumber: createdOrders[0].orderNumber,
        business: String(biz1._id),
        businessName: biz1.name,
        customer: String(cust1._id),
        customerDisplayName: cust1.name,
        merchant: String(owner1._id),
        merchantDisplayName: owner1.name,
        lastMessageAt: new Date(),
        customerUnreadCount: 2,
        merchantUnreadCount: 3,
      },
      {
        order: String(createdOrders[2]._id),
        orderNumber: createdOrders[2].orderNumber,
        business: String(biz1._id),
        businessName: biz1.name,
        customer: String(cust1._id),
        customerDisplayName: cust1.name,
        merchant: String(owner1._id),
        merchantDisplayName: owner1.name,
        lastMessageAt: new Date(Date.now() - 10_000),
        customerUnreadCount: 1,
        merchantUnreadCount: 4,
      },
    ]);

    await SupportTicket.create({
      ticketRef: 'TKT-OPT-1',
      subject: 'Invoice question',
      description: 'Checking order receipt',
      category: 'order_issue',
      status: 'Open',
      createdBy: String(cust1._id),
      createdByRole: 'customer',
      creatorDisplayName: cust1.name,
    });

    // -------------------------------------------------------------------------
    // 2. Verify Explain Plans Use Expected Indexes Without Blocking SORT Stages
    // -------------------------------------------------------------------------
    const custOrderExp: any = await Order.collection
      .find({ customer: String(cust1._id) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(10)
      .explain('executionStats');
    const custOrderStages = flattenPlanStages(custOrderExp.queryPlanner.winningPlan);
    assert.equal(custOrderStages.includes('SORT'), false, `Customer order query had SORT: ${custOrderStages}`);
    assert.ok(custOrderStages.some(s => s.startsWith('IDX:customer_1_createdAt_-1')));

    const prodExp: any = await Product.collection
      .find({ isDeleted: { $ne: true }, isAvailable: true, moderationStatus: { $ne: 'hidden' } })
      .sort({ createdAt: -1, _id: -1 })
      .limit(12)
      .explain('executionStats');
    const prodStages = flattenPlanStages(prodExp.queryPlanner.winningPlan);
    assert.equal(prodStages.includes('SORT'), false, `Product discovery had SORT: ${prodStages}`);
    assert.ok(prodStages.some(s => s.startsWith('IDX:isAvailable_1_createdAt_-1')));

    const bizExp: any = await Business.collection
      .find({ status: 'active', city: 'Bengaluru', isDeleted: { $ne: true } })
      .sort({ rating: -1 })
      .limit(12)
      .explain('executionStats');
    const bizStages = flattenPlanStages(bizExp.queryPlanner.winningPlan);
    assert.equal(bizStages.includes('SORT'), false, `Business discovery had SORT: ${bizStages}`);

    const notifExp: any = await Notification.collection
      .find({ user: String(cust1._id), type: 'order' })
      .sort({ createdAt: -1 })
      .limit(20)
      .explain('executionStats');
    const notifStages = flattenPlanStages(notifExp.queryPlanner.winningPlan);
    assert.equal(notifStages.includes('SORT'), false);
    assert.ok(notifStages.includes('IDX:user_1_type_1_createdAt_-1'));

    const convExp: any = await OrderConversation.collection
      .find({ merchant: String(owner1._id) })
      .sort({ lastMessageAt: -1, updatedAt: -1 })
      .limit(20)
      .explain('executionStats');
    const convStages = flattenPlanStages(convExp.queryPlanner.winningPlan);
    assert.equal(convStages.includes('SORT'), false);

    const ticketExp: any = await SupportTicket.collection
      .find({ status: 'Open' })
      .sort({ lastActivityAt: -1, createdAt: -1 })
      .limit(20)
      .explain('executionStats');
    assert.equal(flattenPlanStages(ticketExp.queryPlanner.winningPlan).includes('SORT'), false);
    console.log('PASS [2]: Explain plans verified IXSCAN + LIMIT without blocking SORT across core queries');

    // -------------------------------------------------------------------------
    // 3. Optimized Endpoints, Pagination, Aggregates & Financial Accuracy Parity
    // -------------------------------------------------------------------------
    const prodRecent = await reqJson('/products?sort=recent&page=1&limit=5');
    assert.equal(prodRecent.status, 200);
    assert.equal(prodRecent.json.total, 40);
    assert.equal(prodRecent.json.data.length, 5);
    assert.equal(typeof prodRecent.json.data[0].effectivePrice, 'number');

    const prodRating = await reqJson('/products?sort=rating&page=1&limit=5');
    assert.equal(prodRating.status, 200);
    assert.equal(prodRating.json.data[0].businessName, 'Bengaluru Artisan Loaf');

    // Business discovery direct DB pagination & distinct product/service keyword lookup
    const bizPaged = await reqJson('/businesses?page=1&limit=1&sort=rating');
    assert.equal(bizPaged.status, 200);
    assert.equal(bizPaged.json.total, 2);
    assert.equal(bizPaged.json.data.length, 1);
    assert.equal(bizPaged.json.data[0].slug, 'bengaluru-artisan-loaf');

    const bizServiceSearch = await reqJson('/businesses?q=Screen+Replacement');
    assert.equal(bizServiceSearch.status, 200);
    assert.equal(bizServiceSearch.json.data.length, 1);
    assert.equal(bizServiceSearch.json.data[0].slug, 'quick-fix-gadgets');

    const custOrdersRes = await reqJson('/orders/my-orders?page=1&limit=6', custToken);
    assert.equal(custOrdersRes.status, 200);
    assert.equal(custOrdersRes.json.data.length, 6);
    assert.equal(custOrdersRes.json.pagination.total, 24);

    const merchOrdersRes = await reqJson('/orders/merchant?summary=true&page=1&limit=5', ownerToken);
    assert.equal(merchOrdersRes.status, 200);
    assert.equal(merchOrdersRes.json.data.length, 5);
    assert.equal(merchOrdersRes.json.pagination.total, 12);

    const unreadNotifRes = await reqJson('/notifications?filter=unread', custToken);
    assert.equal(unreadNotifRes.status, 200);
    assert.equal(unreadNotifRes.json.unreadCount, 2);
    assert.equal(unreadNotifRes.json.pagination.total, 2);

    const [inboxRes, unreadMsgCount] = await Promise.all([
      listConversationsForParticipant({ actorId: String(owner1._id), actorRole: 'owner', scope: 'merchant' }),
      getUnreadOrderMessageCount({ actorId: String(owner1._id), actorRole: 'owner', scope: 'merchant' }),
    ]);
    assert.equal(inboxRes.totalUnreadCount, 7);
    assert.equal(unreadMsgCount.unreadCount, 7);

    // Batched payable balances + summary financial accuracy:
    // biz1: 12 paid orders * ₹1000 = ₹12000 gross, category commission 8% = ₹960, net = ₹11040, STL-OPT-1 completed ₹1840
    // biz2: 12 paid orders * ₹1000 = ₹12000 gross, override commission 15% = ₹1800, net = ₹10200, STL-OPT-2 pending ₹850
    const [balances, paySummary] = await Promise.all([
      getAdminMerchantPayableBalances(),
      computeSuperAdminPaymentsSummary(),
    ]);
    const b1Row = balances.find((r: any) => r.businessId === String(biz1._id));
    const b2Row = balances.find((r: any) => r.businessId === String(biz2._id));
    assert.ok(b1Row);
    assert.ok(b2Row);
    assert.equal(b1Row.platformCommission, 960);
    assert.equal(b2Row.platformCommission, 1800);
    assert.equal(paySummary.totalCollectedPayments, 24000);
    assert.equal(paySummary.totalPlatformCommission, 2760);
    assert.equal(paySummary.totalMerchantEarnings, 21240);
    assert.equal(paySummary.totalSettlementsCompleted, 1840);
    assert.equal(paySummary.settlementsAwaitingProcessing, 850);
    console.log('PASS [3]: Optimized product, business, order, notification, messaging & payment summary queries verified');

    // -------------------------------------------------------------------------
    // 4. Unique Index Constraints Integrity
    // -------------------------------------------------------------------------
    await assert.rejects(
      () =>
        Order.create({
          orderNumber: 'LH-OPT-1000',
          customer: String(cust1._id),
          customerName: 'Dup',
          business: String(biz1._id),
          businessName: biz1.name,
          items: [{ product: String(prods[0]._id), name: 'X', price: 100, quantity: 1 }],
          subtotal: 100,
          totalAmount: 100,
          deliveryType: 'pickup',
          paymentMethod: 'cod',
          phone: '9876543210',
        }),
      (err: any) => err?.code === 11000
    );

    await Cart.create({ customer: String(cust1._id), items: [] });
    await assert.rejects(
      () => Cart.create({ customer: String(cust1._id), items: [] }),
      (err: any) => err?.code === 11000
    );
    console.log('PASS [4]: Unique index constraints enforced cleanly without blocking valid workflows');

    console.log('\nALL DATABASE INDEXING & PERFORMANCE OPTIMIZATION TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await disconnectMongo();
    }
  }
}

runTests().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
