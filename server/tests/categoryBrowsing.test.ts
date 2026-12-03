import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Category,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import categoryRoutes from '../routes/category.routes.js';
import productRoutes from '../routes/product.routes.js';

async function runCategoryBrowsingTests() {
  const runId = `test-cat-${Date.now()}`;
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

    await Category.init();
    await Business.init();
    await Product.init();

    const app = express();
    app.use(express.json());
    app.use('/api/categories', categoryRoutes);
    app.use('/api/products', productRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (path: string) => {
      const res = await fetch(`${apiBase}${path}`);
      const body = await res.json();
      return { status: res.status, body };
    };

    const passHash = await bcrypt.hash('CatBrowse123!', 10);

    const activeOwner = await User.create({
      name: 'Category Active Owner',
      email: `${runId}-owner@example.com`,
      phone: '+91 9876548001',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    const pendingOwner = await User.create({
      name: 'Category Pending Owner',
      email: `${runId}-pending@example.com`,
      phone: '+91 9876548002',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    createdIds.users.push(String(activeOwner._id), String(pendingOwner._id));

    // 3 Categories: active with products, active empty, and inactive
    const catNameActive = `${runId} Handcrafts`;
    const catSlugActive = `${runId}-handcrafts`;
    const catActive = await Category.create({
      name: catNameActive,
      slug: catSlugActive,
      description: 'Handcrafted local ceramics and woodwork',
      icon: 'Store',
      isActive: true,
    });

    const catEmpty = await Category.create({
      name: `${runId} Empty Category`,
      slug: `${runId}-empty-cat`,
      description: 'Currently has zero products',
      icon: 'Tag',
      isActive: true,
    });

    const catInactiveName = `${runId} Hidden Seasonal`;
    const catInactiveSlug = `${runId}-hidden-seasonal`;
    const catInactive = await Category.create({
      name: catInactiveName,
      slug: catInactiveSlug,
      description: 'Admin deactivated category',
      icon: 'Tag',
      isActive: false,
    });

    createdIds.categories.push(
      String(catActive._id),
      String(catEmpty._id),
      String(catInactive._id)
    );

    // Businesses: 1 approved active store + 1 suspended + 1 pending store
    const activeStore = await Business.create({
      owner: String(activeOwner._id),
      name: `${runId} Clay & Loom Studio`,
      slug: `${runId}-clay-loom`,
      category: catNameActive,
      phone: '+91 9876549001',
      email: `${runId}-clay@example.com`,
      address: '18 Artisan Lane',
      city: 'Jaipur',
      state: 'Rajasthan',
      postalCode: '302001',
      rating: 4.7,
      reviewCount: 15,
      status: 'active',
    });

    const suspendedStore = await Business.create({
      owner: String(pendingOwner._id),
      name: `${runId} Suspended Studio`,
      slug: `${runId}-suspended-studio`,
      category: catNameActive,
      phone: '+91 9876549002',
      email: `${runId}-susp@example.com`,
      address: '20 Closed Rd',
      city: 'Jaipur',
      state: 'Rajasthan',
      postalCode: '302001',
      status: 'suspended',
    });

    createdIds.businesses.push(String(activeStore._id), String(suspendedStore._id));

    // Seed products across valid/invalid states
    const p1 = await Product.create({
      business: String(activeStore._id),
      name: `${runId} Blue Pottery Vase`,
      description: 'Hand-painted stoneware vase',
      category: catNameActive,
      price: 850,
      discountPrice: 699,
      stock: 10,
      isAvailable: true,
      sku: `${runId}-POT-01`,
    });
    const p2 = await Product.create({
      business: String(activeStore._id),
      name: `${runId} Carved Teak Bowl`,
      description: 'Polished salad bowl',
      category: catNameActive,
      price: 1200,
      stock: 6,
      isAvailable: true,
      sku: `${runId}-BOWL-02`,
    });
    const p3 = await Product.create({
      business: String(activeStore._id),
      name: `${runId} Woven Bamboo Basket`,
      description: 'Natural home organizer',
      category: catNameActive,
      price: 450,
      stock: 12,
      isAvailable: true,
      sku: `${runId}-BASK-03`,
    });
    const pUnavailable = await Product.create({
      business: String(activeStore._id),
      name: `${runId} Unavailable Sculpture`,
      category: catNameActive,
      price: 900,
      stock: 5,
      isAvailable: false,
    });
    const pOutOfStock = await Product.create({
      business: String(activeStore._id),
      name: `${runId} Sold Out Mug`,
      category: catNameActive,
      price: 300,
      stock: 0,
      isAvailable: true,
    });
    const pSuspendedStore = await Product.create({
      business: String(suspendedStore._id),
      name: `${runId} Suspended Potter Dish`,
      category: catNameActive,
      price: 500,
      stock: 8,
      isAvailable: true,
    });
    const pInactiveCategory = await Product.create({
      business: String(activeStore._id),
      name: `${runId} Inactive Category Lantern`,
      description: 'Should never be exposed publicly while category is inactive',
      category: catInactiveName,
      price: 600,
      stock: 9,
      isAvailable: true,
    });

    createdIds.products.push(
      String(p1._id),
      String(p2._id),
      String(p3._id),
      String(pUnavailable._id),
      String(pOutOfStock._id),
      String(pSuspendedStore._id),
      String(pInactiveCategory._id)
    );

    // 1. Active categories endpoint includes productCount & businessCount and hides inactive categories
    const listRes = await requestJson('/categories');
    assert.equal(listRes.status, 200);
    const listData = listRes.body.data as any[];
    const activeCatItem = listData.find(c => c._id === String(catActive._id));
    const emptyCatItem = listData.find(c => c._id === String(catEmpty._id));
    const inactiveCatItem = listData.find(c => c._id === String(catInactive._id));

    assert.ok(activeCatItem, 'Active category must appear in /categories');
    assert.equal(activeCatItem.businessCount, 1, 'Suspended store excluded from businessCount');
    assert.equal(activeCatItem.productCount, 3, 'Only 3 available in-stock active products counted');
    assert.ok(emptyCatItem, 'Empty active category still appears unless ?hasProducts=true');
    assert.equal(emptyCatItem.productCount, 0);
    assert.equal(inactiveCatItem, undefined, 'Inactive category must not appear in public /categories');

    const withProdRes = await requestJson('/categories?hasProducts=true');
    assert.equal(withProdRes.status, 200);
    const withProdIds = (withProdRes.body.data as any[]).map(c => c._id);
    assert.ok(withProdIds.includes(String(catActive._id)));
    assert.ok(!withProdIds.includes(String(catEmpty._id)), 'hasProducts=true filters out 0-product categories');
    console.log('PASS [1]: Active categories include real productCount & businessCount and exclude inactive categories');

    // 2. Single category detail endpoint validates slugs/IDs and hides inactive categories
    const bySlugRes = await requestJson(`/categories/${encodeURIComponent(catSlugActive)}`);
    assert.equal(bySlugRes.status, 200);
    assert.equal(bySlugRes.body.data.name, catNameActive);
    assert.equal(bySlugRes.body.data.productCount, 3);
    assert.equal(bySlugRes.body.data.businessCount, 1);

    const byIdRes = await requestJson(`/categories/${encodeURIComponent(String(catActive._id))}`);
    assert.equal(byIdRes.status, 200);
    assert.equal(byIdRes.body.data.slug, catSlugActive);

    const inactiveDetailRes = await requestJson(`/categories/${encodeURIComponent(catInactiveSlug)}`);
    assert.equal(inactiveDetailRes.status, 404, 'Inactive category slug must return 404');

    const invalidSlugRes = await requestJson(`/categories/${encodeURIComponent('bad!slug$name')}`);
    assert.equal(invalidSlugRes.status, 400, 'Malformed slug/identifier rejected with 400');

    const missingSlugRes = await requestJson(`/categories/${encodeURIComponent(`${runId}-does-not-exist`)}`);
    assert.equal(missingSlugRes.status, 404);
    console.log('PASS [2]: Category slug/ID lookup, count consistency, 400 validation, and 404 inactive handling verified');

    // 3. Category products endpoint enforces active status, exclusions, combined filters, sorting & pagination
    const catProdInactiveRes = await requestJson(`/categories/${encodeURIComponent(catInactiveSlug)}/products`);
    assert.equal(catProdInactiveRes.status, 404, 'Direct /categories/:inactiveSlug/products must return 404');

    const catProdsRes = await requestJson(`/categories/${encodeURIComponent(catSlugActive)}/products?sort=price_asc`);
    assert.equal(catProdsRes.status, 200);
    assert.equal(catProdsRes.body.total, 3);
    const orderedIds = (catProdsRes.body.data as any[]).map(p => p._id);
    assert.deepEqual(
      orderedIds,
      [String(p3._id), String(p1._id), String(p2._id)],
      'price_asc sorts using effective price (450 < 699 < 1200) and excludes unavailable/OOS/suspended/inactive-category items'
    );

    // Combined filter inside category: keyword + maxPrice
    const filteredCatRes = await requestJson(
      `/categories/${encodeURIComponent(catSlugActive)}/products?q=vase&maxPrice=750`
    );
    assert.equal(filteredCatRes.status, 200);
    assert.equal(filteredCatRes.body.total, 1);
    assert.equal(filteredCatRes.body.data[0]._id, String(p1._id));

    // Pagination inside category (limit=2 -> Page 1 has 2, Page 2 has 1, zero overlap)
    const cp1 = await requestJson(`/categories/${encodeURIComponent(catSlugActive)}/products?sort=price_asc&limit=2&page=1`);
    const cp2 = await requestJson(`/categories/${encodeURIComponent(catSlugActive)}/products?sort=price_asc&limit=2&page=2`);
    assert.equal(cp1.body.data.length, 2);
    assert.equal(cp2.body.data.length, 1);
    assert.equal(cp1.body.totalPages, 2);
    const pagedSet = new Set([
      ...cp1.body.data.map((d: any) => d._id),
      ...cp2.body.data.map((d: any) => d._id),
    ]);
    assert.equal(pagedSet.size, 3);
    console.log('PASS [3]: Category products endpoint supports search, filters, sorting, and non-overlapping pagination');

    // 4. Direct /api/products & /api/products/:id & suggestions do not expose inactive-category items
    const directInactiveQuery = await requestJson(`/products?category=${encodeURIComponent(catInactiveName)}`);
    assert.equal(directInactiveQuery.status, 200);
    assert.equal(directInactiveQuery.body.total, 0, 'Direct /products?category=inactive returns 0 items');

    const generalQuery = await requestJson(`/products?q=${encodeURIComponent(runId)}&limit=48`);
    assert.equal(generalQuery.status, 200);
    const generalIds = (generalQuery.body.data as any[]).map(p => p._id);
    assert.ok(!generalIds.includes(String(pInactiveCategory._id)), 'Unfiltered product search excludes inactive-category products');

    const directProdById = await requestJson(`/products/${pInactiveCategory._id}`);
    assert.equal(directProdById.status, 404, 'Direct /products/:id hides products under inactive categories from public callers');

    const suggestInactiveRes = await requestJson(`/products/suggestions?q=${encodeURIComponent(`${runId} Inactive Category Lantern`)}`);
    assert.equal(suggestInactiveRes.status, 200);
    assert.equal(suggestInactiveRes.body.data.products.length, 0, 'Suggestions exclude inactive-category products');
    console.log('PASS [4]: Inactive categories prevented from exposing products via direct product endpoints & search');

    console.log('\nALL CATEGORY BROWSING TESTS PASSED');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        createdIds.products.length ? Product.deleteMany({ _id: { $in: createdIds.products } }) : Promise.resolve(),
        createdIds.businesses.length ? Business.deleteMany({ _id: { $in: createdIds.businesses } }) : Promise.resolve(),
        createdIds.categories.length ? Category.deleteMany({ _id: { $in: createdIds.categories } }) : Promise.resolve(),
        createdIds.users.length ? User.deleteMany({ _id: { $in: createdIds.users } }) : Promise.resolve(),
      ]);
    }
    await mongoose.disconnect().catch(() => {});
  }
}

runCategoryBrowsingTests().catch(err => {
  console.error('CATEGORY BROWSING TESTS FAILED:', err);
  process.exitCode = 1;
});
