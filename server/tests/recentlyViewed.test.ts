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
  Product,
  RecentlyViewed,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import productRoutes from '../routes/product.routes.js';
import recentlyViewedRoutes, { MAX_RECENTLY_VIEWED } from '../routes/recentlyViewed.routes.js';

async function runRecentlyViewedTests() {
  const runId = `test-recent-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    categories: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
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
      RecentlyViewed.init(),
    ]);

    const makeToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), type: 'access', tokenVersion: Number(user.tokenVersion || 0) },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '1h' }
      );

    const [owner, custA, custB] = await Promise.all([
      User.create({
        name: 'Recent Merchant',
        email: `${runId}-owner@example.com`,
        phone: '9400000001',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Recent Buyer A',
        email: `${runId}-a@example.com`,
        phone: '9400000002',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'Recent Buyer B',
        email: `${runId}-b@example.com`,
        phone: '9400000003',
        password: 'hashed-password',
        role: 'customer',
      }),
    ]);
    createdIds.users.push(...[owner, custA, custB].map(u => String(u._id)));

    const tokenA = makeToken(custA);
    const tokenB = makeToken(custB);

    const [activeCat, inactiveCat] = await Promise.all([
      Category.create({ name: `${runId} Apparel`, slug: `${runId}-apparel`, isActive: true }),
      Category.create({ name: `${runId} Blocked`, slug: `${runId}-blocked`, isActive: false }),
    ]);
    createdIds.categories.push(String(activeCat._id), String(inactiveCat._id));

    const [activeBiz, suspendedBiz] = await Promise.all([
      Business.create({
        owner: String(owner._id),
        name: `${runId} Active Store`,
        slug: `${runId}-active`,
        category: activeCat.name,
        phone: '9899900001',
        address: '1 Main Rd',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        rating: 4.6,
        reviewCount: 8,
      }),
      Business.create({
        owner: String(owner._id),
        name: `${runId} Suspended Store`,
        slug: `${runId}-suspended`,
        category: activeCat.name,
        phone: '9899900002',
        address: '2 Main Rd',
        city: 'Coimbatore',
        state: 'TN',
        status: 'suspended',
      }),
    ]);
    createdIds.businesses.push(String(activeBiz._id), String(suspendedBiz._id));

    // Create 33 active products for cap testing + unavailable/suspended products
    const activeProdDocs = await Promise.all(
      Array.from({ length: 33 }).map((_, idx) =>
        Product.create({
          business: String(activeBiz._id),
          name: `${runId} Item ${idx + 1}`,
          price: 100 + idx * 10,
          category: activeCat.name,
          stock: 10,
          isAvailable: true,
          rating: idx === 0 ? 4.5 : 0,
          reviewCount: idx === 0 ? 3 : 0,
        })
      )
    );

    const [prodDisabled, prodInactiveCat, prodSuspendedBiz, prodToDisableLater, prodToDeleteLater] =
      await Promise.all([
        Product.create({
          business: String(activeBiz._id),
          name: `${runId} Disabled Product`,
          price: 200,
          category: activeCat.name,
          stock: 5,
          isAvailable: false,
        }),
        Product.create({
          business: String(activeBiz._id),
          name: `${runId} Inactive Cat Item`,
          price: 200,
          category: inactiveCat.name,
          stock: 5,
          isAvailable: true,
        }),
        Product.create({
          business: String(suspendedBiz._id),
          name: `${runId} Suspended Biz Item`,
          price: 200,
          category: activeCat.name,
          stock: 5,
          isAvailable: true,
        }),
        Product.create({
          business: String(activeBiz._id),
          name: `${runId} Turn Off Later`,
          price: 399,
          category: activeCat.name,
          stock: 4,
          isAvailable: true,
        }),
        Product.create({
          business: String(activeBiz._id),
          name: `${runId} Delete Later`,
          price: 499,
          category: activeCat.name,
          stock: 4,
          isAvailable: true,
        }),
      ]);

    createdIds.products.push(
      ...[
        ...activeProdDocs,
        prodDisabled,
        prodInactiveCat,
        prodSuspendedBiz,
        prodToDisableLater,
        prodToDeleteLater,
      ].map(p => String(p._id))
    );

    const app = express();
    app.use(express.json());
    app.use('/api/products', productRoutes);
    app.use('/api/recently-viewed', recentlyViewedRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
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
      return { status: res.status, body: json };
    };

    // 1. Guests blocked from private history endpoints (401), while stateless /products/lookup returns ONLY active items
    assert.equal((await requestJson('/recently-viewed', 'GET')).status, 401);
    assert.equal((await requestJson(`/recently-viewed/${activeProdDocs[0]._id}`, 'POST')).status, 401);
    assert.equal((await requestJson('/recently-viewed/merge', 'POST', undefined, { items: [] })).status, 401);
    assert.equal((await requestJson('/recently-viewed', 'DELETE')).status, 401);

    const lookupRes = await requestJson(
      `/products/lookup?ids=${encodeURIComponent(
        [
          String(activeProdDocs[0]._id),
          String(prodDisabled._id),
          String(prodSuspendedBiz._id),
          'nonexistent-id',
        ].join(',')
      )}`
    );
    assert.equal(lookupRes.status, 200);
    assert.equal(lookupRes.body.data.length, 1);
    assert.equal(lookupRes.body.data[0]._id, String(activeProdDocs[0]._id));

    // 2. Reject invalid / nonexistent / inaccessible product views
    assert.equal(
      (await requestJson('/recently-viewed', 'POST', tokenA, { productId: '   ' })).status,
      400
    );
    assert.equal(
      (await requestJson('/recently-viewed/nonexistent-prod-123', 'POST', tokenA)).status,
      404
    );
    assert.equal(
      (await requestJson(`/recently-viewed/${prodDisabled._id}`, 'POST', tokenA)).status,
      404
    );
    assert.equal(
      (await requestJson(`/recently-viewed/${prodInactiveCat._id}`, 'POST', tokenA)).status,
      404
    );
    assert.equal(
      (await requestJson(`/recently-viewed/${prodSuspendedBiz._id}`, 'POST', tokenA)).status,
      404
    );

    // 3. Record views & deduplicate sequential + concurrent duplicate views while bumping timestamp to newest first
    const p1Id = String(activeProdDocs[0]._id);
    const p2Id = String(activeProdDocs[1]._id);

    const rec1 = await requestJson(`/recently-viewed/${p1Id}`, 'POST', tokenA);
    assert.equal(rec1.status, 200);
    await new Promise(r => setTimeout(r, 20));
    const rec2 = await requestJson(`/recently-viewed/${p2Id}`, 'POST', tokenA);
    assert.equal(rec2.status, 200);
    await new Promise(r => setTimeout(r, 20));

    // View p1 again concurrently (must update viewedAt and put p1 back first, with strictly 1 DB doc)
    const [reView1, reView2] = await Promise.all([
      requestJson(`/recently-viewed/${p1Id}`, 'POST', tokenA),
      requestJson(`/recently-viewed/${p1Id}`, 'POST', tokenA),
    ]);
    assert.equal(reView1.status, 200);
    assert.equal(reView2.status, 200);

    const dupDbCount = await RecentlyViewed.countDocuments({ user: String(custA._id), product: p1Id });
    assert.equal(dupDbCount, 1, 'Unique index must keep strictly 1 record per user+product');

    const getRes1 = await requestJson('/recently-viewed', 'GET', tokenA);
    assert.equal(getRes1.status, 200);
    assert.equal(getRes1.body.data.totalCount, 2);
    assert.equal(getRes1.body.data.items[0].productId, p1Id, 'Re-viewed item must move to top');
    assert.equal(getRes1.body.data.items[1].productId, p2Id);
    assert.equal(getRes1.body.data.items[0].product.rating, 4.5);
    assert.equal(getRes1.body.data.items[1].product.rating, 0, 'Unreviewed product must report 0');

    // 4. Cross-user privacy & isolation
    assert.equal((await requestJson(`/recently-viewed?userId=${custA._id}`, 'GET', tokenB)).status, 403);
    assert.equal(
      (await requestJson(`/recently-viewed/${p1Id}`, 'POST', tokenB, { userId: String(custA._id) })).status,
      403
    );
    assert.equal(
      (await requestJson(`/recently-viewed?userId=${custA._id}`, 'DELETE', tokenB)).status,
      403
    );

    const getB = await requestJson('/recently-viewed', 'GET', tokenB);
    assert.equal(getB.status, 200);
    assert.equal(getB.body.data.totalCount, 0, 'Customer B must never see Customer A history');

    // Verify no sensitive user info leaked
    const serialized = JSON.stringify(getRes1.body);
    assert.ok(!serialized.includes('hashed-password'));
    assert.ok(!serialized.includes('tokenVersion'));

    // 5. Inactive / disabled / deleted products are hidden dynamically without exposing unavailable items
    await requestJson(`/recently-viewed/${prodToDisableLater._id}`, 'POST', tokenA);
    await requestJson(`/recently-viewed/${prodToDeleteLater._id}`, 'POST', tokenA);

    await Product.findByIdAndUpdate(prodToDisableLater._id, { isAvailable: false });
    await Product.findByIdAndDelete(prodToDeleteLater._id);

    // Live price update reflects immediately on hydrated retrieval
    await Product.findByIdAndUpdate(p1Id, { price: 777, discountPrice: 555 });
    const afterCleanupGet = await requestJson('/recently-viewed', 'GET', tokenA);
    assert.equal(afterCleanupGet.status, 200);
    assert.equal(afterCleanupGet.body.data.totalCount, 2);
    const reloadedP1 = afterCleanupGet.body.data.items.find((i: any) => i.productId === p1Id);
    assert.equal(reloadedP1.product.price, 777);
    assert.equal(reloadedP1.product.discountPrice, 555);

    // 6. Guest-to-User merge preserves newer timestamps cleanly without duplicating or erasing auth history
    const olderGuestTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const newerGuestTime = new Date(Date.now() - 500).toISOString();
    const p3Id = String(activeProdDocs[2]._id);

    // Record p1 right now on Customer A so authenticated p1 timestamp is newer than olderGuestTime
    await new Promise(r => setTimeout(r, 20));
    await requestJson(`/recently-viewed/${p1Id}`, 'POST', tokenA);
    const preMergeDoc = await RecentlyViewed.findOne({ user: String(custA._id), product: p1Id }).lean();
    const preMergeMs = new Date(preMergeDoc!.viewedAt).getTime();

    const mergeRes = await requestJson('/recently-viewed/merge', 'POST', tokenA, {
      items: [
        { productId: p1Id, viewedAt: olderGuestTime }, // Older guest view must NOT overwrite newer auth view
        { productId: p3Id, viewedAt: newerGuestTime }, // New guest item must merge in cleanly
        { productId: String(prodDisabled._id), viewedAt: newerGuestTime }, // Inactive skipped safely
      ],
    });
    assert.equal(mergeRes.status, 200);
    assert.equal(mergeRes.body.data.items[0].productId, p1Id, 'Newer authenticated p1 must stay ahead of older p3');
    assert.ok(mergeRes.body.data.items.some((i: any) => i.productId === p3Id));

    const postMergeDoc = await RecentlyViewed.findOne({ user: String(custA._id), product: p1Id }).lean();
    assert.equal(new Date(postMergeDoc!.viewedAt).getTime(), preMergeMs);

    // 7. Enforce MAX_RECENTLY_VIEWED = 30 cap when adding 33 products sequentially
    await requestJson('/recently-viewed', 'DELETE', tokenA);
    for (const p of activeProdDocs) {
      const r = await requestJson(`/recently-viewed/${p._id}`, 'POST', tokenA);
      assert.equal(r.status, 200);
    }
    const dbCountAtCap = await RecentlyViewed.countDocuments({ user: String(custA._id) });
    assert.equal(dbCountAtCap, MAX_RECENTLY_VIEWED, 'DB records must cap cleanly at 30');

    // Fresh token session persistence check ("logout & login")
    const freshTokenA = makeToken(custA);
    const getAfterCap = await requestJson('/recently-viewed', 'GET', freshTokenA);
    assert.equal(getAfterCap.status, 200);
    assert.equal(getAfterCap.body.data.totalCount, MAX_RECENTLY_VIEWED);
    assert.equal(
      getAfterCap.body.data.items[0].productId,
      String(activeProdDocs[32]._id),
      '33rd (newest) item must be first'
    );
    assert.ok(
      !getAfterCap.body.data.items.some((i: any) => i.productId === String(activeProdDocs[0]._id)),
      'Oldest trimmed items beyond 30 must be evicted'
    );

    // 8. Individual remove and clear-all isolation (Customer B untouched)
    await requestJson(`/recently-viewed/${p1Id}`, 'POST', tokenB);

    const removeSingle = await requestJson(
      `/recently-viewed/${activeProdDocs[32]._id}`,
      'DELETE',
      freshTokenA
    );
    assert.equal(removeSingle.status, 200);
    assert.equal(removeSingle.body.removed, true);

    const afterSingleRemove = await requestJson('/recently-viewed', 'GET', freshTokenA);
    assert.equal(afterSingleRemove.body.data.totalCount, MAX_RECENTLY_VIEWED - 1);

    const clearA = await requestJson('/recently-viewed', 'DELETE', freshTokenA);
    assert.equal(clearA.status, 200);
    assert.equal((await requestJson('/recently-viewed', 'GET', freshTokenA)).body.data.totalCount, 0);

    // Verify Customer B still intact after Customer A cleared all
    const verifyB = await requestJson('/recently-viewed', 'GET', tokenB);
    assert.equal(verifyB.body.data.totalCount, 1);
    assert.equal(verifyB.body.data.items[0].productId, p1Id);

    console.log('ALL RECENTLY VIEWED PRODUCTS TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await RecentlyViewed.deleteMany({ user: { $in: createdIds.users } });
      await Product.deleteMany({ _id: { $in: createdIds.products } });
      await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      await Category.deleteMany({ _id: { $in: createdIds.categories } });
      await User.deleteMany({ _id: { $in: createdIds.users } });
    }
    await mongoose.disconnect();
  }
}

runRecentlyViewedTests().catch(err => {
  console.error('Recently viewed test suite failed:', err);
  process.exit(1);
});
