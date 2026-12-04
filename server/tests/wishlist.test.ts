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
  User,
  Wishlist,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import wishlistRoutes from '../routes/wishlist.routes.js';
import favoriteRoutes from '../routes/favorite.routes.js';
import authRoutes from '../routes/auth.routes.js';

async function runWishlistTests() {
  const runId = `test-wishlist-${Date.now()}`;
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

    await Wishlist.init();
    await Product.init();
    await Business.init();
    await User.init();

    const makeToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), type: 'access', tokenVersion: Number(user.tokenVersion || 0) },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '1h' }
      );

    const [owner, custA, custB] = await Promise.all([
      User.create({
        name: 'Wishlist Merchant',
        email: `${runId}-owner@example.com`,
        phone: '9200000001',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Customer Alpha',
        email: `${runId}-a@example.com`,
        phone: '9200000002',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'Customer Beta',
        email: `${runId}-b@example.com`,
        phone: '9200000003',
        password: 'hashed-password',
        role: 'customer',
      }),
    ]);
    createdIds.users.push(...[owner, custA, custB].map(u => String(u._id)));

    const tokenA = makeToken(custA);
    const tokenB = makeToken(custB);

    const [activeCat, inactiveCat] = await Promise.all([
      Category.create({
        name: `${runId} Handcrafts`,
        slug: `${runId}-handcrafts`,
        isActive: true,
      }),
      Category.create({
        name: `${runId} Hidden Cat`,
        slug: `${runId}-hidden-cat`,
        isActive: false,
      }),
    ]);
    createdIds.categories.push(String(activeCat._id), String(inactiveCat._id));

    const [activeBizRated, unratedBiz, suspendedBiz] = await Promise.all([
      Business.create({
        owner: String(owner._id),
        name: `${runId} Rated Studio`,
        slug: `${runId}-rated-studio`,
        category: activeCat.name,
        phone: '9876500001',
        address: '10 Artisans Lane',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        rating: 4.7,
        reviewCount: 12,
      }),
      Business.create({
        owner: String(owner._id),
        name: `${runId} Fresh Farm`,
        slug: `${runId}-fresh-farm`,
        category: activeCat.name,
        phone: '9876500002',
        address: '12 Organic Way',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        rating: 0,
        reviewCount: 0,
      }),
      Business.create({
        owner: String(owner._id),
        name: `${runId} Suspended Shop`,
        slug: `${runId}-suspended-shop`,
        category: activeCat.name,
        phone: '9876500003',
        address: '99 Locked Rd',
        city: 'Coimbatore',
        state: 'TN',
        status: 'suspended',
      }),
    ]);
    createdIds.businesses.push(...[activeBizRated, unratedBiz, suspendedBiz].map(b => String(b._id)));

    const [prodActive, prodVariant, prodUnavailable, prodInactiveCat, prodSuspendedBiz, prodToDelete] =
      await Promise.all([
        Product.create({
          business: String(activeBizRated._id),
          name: `${runId} Ceramic Vase`,
          price: 850,
          discountPrice: 699,
          category: activeCat.name,
          stock: 5,
          isAvailable: true,
          images: ['https://example.com/vase.jpg'],
        }),
        Product.create({
          business: String(unratedBiz._id),
          name: `${runId} Organic Honey`,
          price: 350,
          category: activeCat.name,
          stock: 6,
          isAvailable: true,
          hasVariants: true,
          variantAttributes: ['Weight'],
          variants: [
            {
              name: '250g',
              options: { Weight: '250g' },
              optionSignature: 'weight=250g',
              price: 350,
              discountPrice: null,
              stock: 3,
              images: [],
              isActive: true,
            },
            {
              name: '500g',
              options: { Weight: '500g' },
              optionSignature: 'weight=500g',
              price: 650,
              discountPrice: 599,
              stock: 3,
              images: [],
              isActive: true,
            },
          ],
        }),
        Product.create({
          business: String(activeBizRated._id),
          name: `${runId} Draft Scarf`,
          price: 499,
          category: activeCat.name,
          stock: 10,
          isAvailable: false,
        }),
        Product.create({
          business: String(activeBizRated._id),
          name: `${runId} Disabled Cat Bowl`,
          price: 299,
          category: inactiveCat.name,
          stock: 10,
          isAvailable: true,
        }),
        Product.create({
          business: String(suspendedBiz._id),
          name: `${runId} Suspended Biz Tea`,
          price: 250,
          category: activeCat.name,
          stock: 8,
          isAvailable: true,
        }),
        Product.create({
          business: String(activeBizRated._id),
          name: `${runId} Ephemeral Mug`,
          price: 199,
          category: activeCat.name,
          stock: 2,
          isAvailable: true,
        }),
      ]);

    createdIds.products.push(
      ...[prodActive, prodVariant, prodUnavailable, prodInactiveCat, prodSuspendedBiz, prodToDelete].map(
        p => String(p._id)
      )
    );

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/wishlist', wishlistRoutes);
    app.use('/api/favorites', favoriteRoutes);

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

    // 1. Guest access strictly blocked (401)
    const guestGet = await requestJson('/wishlist', 'GET');
    assert.equal(guestGet.status, 401);
    const guestAdd = await requestJson(`/wishlist/${prodActive._id}`, 'POST');
    assert.equal(guestAdd.status, 401);
    const guestDel = await requestJson(`/wishlist/${prodActive._id}`, 'DELETE');
    assert.equal(guestDel.status, 401);

    // 2. Reject invalid / non-existent product and unavailable/inactive products
    const badIdAdd = await requestJson('/wishlist', 'POST', tokenA, { productId: '   ' });
    assert.equal(badIdAdd.status, 400);

    const missingProdAdd = await requestJson('/wishlist/nonexistent-prod-id-123', 'POST', tokenA);
    assert.equal(missingProdAdd.status, 404);

    const unavailAdd = await requestJson(`/wishlist/${prodUnavailable._id}`, 'POST', tokenA);
    assert.equal(unavailAdd.status, 400);

    const inactiveCatAdd = await requestJson(`/wishlist/${prodInactiveCat._id}`, 'POST', tokenA);
    assert.equal(inactiveCatAdd.status, 400);

    const suspendedBizAdd = await requestJson(`/wishlist/${prodSuspendedBiz._id}`, 'POST', tokenA);
    assert.equal(suspendedBizAdd.status, 400);

    // 3. Ownership isolation: Customer A cannot read or mutate Customer B's wishlist
    const crossGet = await requestJson(`/wishlist?userId=${custB._id}`, 'GET', tokenA);
    assert.equal(crossGet.status, 403);
    const crossAdd = await requestJson(`/wishlist/${prodActive._id}`, 'POST', tokenA, {
      userId: String(custB._id),
    });
    assert.equal(crossAdd.status, 403);
    const crossDel = await requestJson(`/wishlist/${prodActive._id}`, 'DELETE', tokenA, {
      user: String(custB._id),
    });
    assert.equal(crossDel.status, 403);

    // 4. Customer A adds active products & prevents duplicates (sequential + concurrent race)
    const addRes1 = await requestJson(`/wishlist/${prodActive._id}`, 'POST', tokenA);
    assert.equal(addRes1.status, 201);
    assert.equal(addRes1.body.data.count, 1);
    assert.deepEqual(addRes1.body.data.productIds, [String(prodActive._id)]);

    // Duplicate sequential add returns 200 idempotently with count still 1
    const dupRes = await requestJson(`/wishlist/${prodActive._id}`, 'POST', tokenA);
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.body.alreadyInWishlist, true);
    assert.equal(dupRes.body.data.count, 1);

    // Concurrent duplicate race on variant product still inserts strictly 1 document
    const [race1, race2, race3] = await Promise.all([
      requestJson(`/wishlist/${prodVariant._id}`, 'POST', tokenA),
      requestJson(`/wishlist/${prodVariant._id}`, 'POST', tokenA),
      requestJson('/wishlist', 'POST', tokenA, { productId: String(prodVariant._id) }),
    ]);
    assert.ok([200, 201].includes(race1.status));
    assert.ok([200, 201].includes(race2.status));
    assert.ok([200, 201].includes(race3.status));
    const dbCountVariantA = await Wishlist.countDocuments({
      user: String(custA._id),
      product: String(prodVariant._id),
    });
    assert.equal(dbCountVariantA, 1, 'Unique index and duplicate guard must keep strictly 1 row');

    // Add ephemeral product to test deletion tombstone later
    const addDeleteTarget = await requestJson(`/wishlist/${prodToDelete._id}`, 'POST', tokenA);
    assert.equal(addDeleteTarget.status, 201);
    assert.equal(addDeleteTarget.body.data.count, 3);

    // Customer B has completely separate empty wishlist, adds 1 item
    const getBEmpty = await requestJson('/wishlist', 'GET', tokenB);
    assert.equal(getBEmpty.status, 200);
    assert.equal(getBEmpty.body.data.count, 0);

    const addB = await requestJson(`/wishlist/${prodActive._id}`, 'POST', tokenB);
    assert.equal(addB.status, 201);
    assert.equal(addB.body.data.count, 1);

    // Verify genuine ratings & variant price range in Customer A's wishlist GET
    const getA = await requestJson('/wishlist', 'GET', tokenA);
    assert.equal(getA.status, 200);
    assert.equal(getA.body.data.count, 3);
    const vaseEntry = getA.body.data.items.find((i: any) => i.productId === String(prodActive._id));
    assert.equal(vaseEntry.isPurchasable, true);
    assert.equal(vaseEntry.availabilityStatus, 'in_stock');
    assert.equal(vaseEntry.product.discountPrice, 699);
    assert.equal(vaseEntry.product.businessRating, 4.7);
    assert.equal(vaseEntry.product.businessReviewCount, 12);

    const honeyEntry = getA.body.data.items.find((i: any) => i.productId === String(prodVariant._id));
    assert.equal(honeyEntry.isPurchasable, true);
    assert.equal(honeyEntry.product.minVariantPrice, 350);
    assert.equal(honeyEntry.product.maxVariantPrice, 599);
    assert.equal(honeyEntry.product.businessRating, 0, 'Unreviewed business must report 0 rating');
    assert.equal(honeyEntry.product.businessReviewCount, 0);

    // Verify no sensitive user info leaked
    const serialized = JSON.stringify(getA.body);
    assert.ok(!serialized.includes('hashed-password'));
    assert.ok(!serialized.includes('tokenVersion'));

    // 5. Persistence after new session/token ("logout and login")
    const freshTokenA = makeToken(custA);
    const getAAfterRelogin = await requestJson('/wishlist', 'GET', freshTokenA);
    assert.equal(getAAfterRelogin.status, 200);
    assert.equal(getAAfterRelogin.body.data.count, 3);

    // 6. Live updates reflected immediately on wishlist GET:
    //    (a) price update
    //    (b) stock -> 0 (out_of_stock)
    //    (c) isAvailable -> false (unavailable)
    //    (d) business suspended (store_unavailable)
    //    (e) hard-deleted product (deleted)
    await Product.findByIdAndUpdate(prodActive._id, { price: 950, discountPrice: 750, stock: 0 });
    const afterOutOfStock = await requestJson('/wishlist', 'GET', freshTokenA);
    const updatedVase = afterOutOfStock.body.data.items.find(
      (i: any) => i.productId === String(prodActive._id)
    );
    assert.equal(updatedVase.product.price, 950);
    assert.equal(updatedVase.product.discountPrice, 750);
    assert.equal(updatedVase.isPurchasable, false);
    assert.equal(updatedVase.availabilityStatus, 'out_of_stock');

    await Product.findByIdAndUpdate(prodActive._id, { stock: 4, isAvailable: false });
    const afterDisabled = await requestJson('/wishlist', 'GET', freshTokenA);
    const disabledVase = afterDisabled.body.data.items.find(
      (i: any) => i.productId === String(prodActive._id)
    );
    assert.equal(disabledVase.isPurchasable, false);
    assert.equal(disabledVase.availabilityStatus, 'unavailable');

    await Product.findByIdAndUpdate(prodActive._id, { isAvailable: true });
    await Business.findByIdAndUpdate(activeBizRated._id, { status: 'suspended' });
    const afterBizSuspend = await requestJson('/wishlist', 'GET', freshTokenA);
    const suspendedStoreVase = afterBizSuspend.body.data.items.find(
      (i: any) => i.productId === String(prodActive._id)
    );
    assert.equal(suspendedStoreVase.isPurchasable, false);
    assert.equal(suspendedStoreVase.availabilityStatus, 'store_unavailable');
    assert.equal(suspendedStoreVase.product.businessSlug, '');

    await Product.findByIdAndDelete(prodToDelete._id);
    const afterDeleteProd = await requestJson('/wishlist', 'GET', freshTokenA);
    const deletedEntry = afterDeleteProd.body.data.items.find(
      (i: any) => i.productId === String(prodToDelete._id)
    );
    assert.equal(deletedEntry.exists, false);
    assert.equal(deletedEntry.isPurchasable, false);
    assert.equal(deletedEntry.availabilityStatus, 'deleted');

    // 7. Customer A removes items cleanly without touching Customer B's wishlist
    const removeVaseA = await requestJson(`/wishlist/${prodActive._id}`, 'DELETE', freshTokenA);
    assert.equal(removeVaseA.status, 200);
    assert.equal(removeVaseA.body.removed, true);
    assert.equal(removeVaseA.body.data.count, 2);

    const removeDeletedA = await requestJson(`/wishlist/${prodToDelete._id}`, 'DELETE', freshTokenA);
    assert.equal(removeDeletedA.status, 200);
    assert.equal(removeDeletedA.body.data.count, 1);

    const verifyBIntact = await requestJson('/wishlist', 'GET', tokenB);
    assert.equal(verifyBIntact.status, 200);
    assert.equal(verifyBIntact.body.data.count, 1);
    assert.equal(verifyBIntact.body.data.productIds[0], String(prodActive._id));

    // 8. Verify existing store favorites (/api/favorites) still works seamlessly alongside wishlist
    const addStoreFav = await requestJson(`/favorites/${unratedBiz._id}`, 'POST', tokenA);
    assert.equal(addStoreFav.status, 200);
    const getStoreFavs = await requestJson('/favorites', 'GET', tokenA);
    assert.equal(getStoreFavs.status, 200);
    assert.equal(getStoreFavs.body.data.length, 1);
    assert.equal(getStoreFavs.body.data[0]._id, String(unratedBiz._id));

    console.log('ALL WISHLIST TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await Wishlist.deleteMany({ user: { $in: createdIds.users } });
      await Product.deleteMany({ _id: { $in: createdIds.products } });
      await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      await Category.deleteMany({ _id: { $in: createdIds.categories } });
      await User.deleteMany({ _id: { $in: createdIds.users } });
    }
    await mongoose.disconnect();
  }
}

runWishlistTests().catch(err => {
  console.error('Wishlist test suite failed:', err);
  process.exit(1);
});
