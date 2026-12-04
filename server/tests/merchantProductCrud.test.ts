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
  Notification,
  Order,
  Product,
  User,
  Wishlist,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import { getMerchantDashboardAnalytics } from '../services/merchantDashboard.service.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import uploadRoutes from '../routes/upload.routes.js';
import wishlistRoutes from '../routes/wishlist.routes.js';

// Minimal valid 1x1 PNG binary header + IHDR + IDAT + IEND for testing magic bytes validation
const VALID_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function runMerchantProductCrudTests() {
  const runId = `test-prod-crud-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9000000800',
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

    const merchantA = await makeUser('Prod Merchant A', 'owner');
    const merchantB = await makeUser('Prod Merchant B', 'owner');
    const customer = await makeUser('Prod Customer', 'customer');

    const [catActive, catInactive] = await Promise.all([
      Category.create({
        name: `${runId} Artisanal Food`,
        slug: `${runId}-artisanal-food`,
        isActive: true,
      }),
      Category.create({
        name: `${runId} Disabled Cat`,
        slug: `${runId}-disabled-cat`,
        isActive: false,
      }),
    ]);
    createdIds.categories.push(String(catActive._id), String(catInactive._id));

    const [bizActiveA, bizPendingA, bizActiveB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Store A`,
        slug: `${runId}-store-a`,
        category: catActive.name,
        phone: '9876543801',
        address: '10 Bakery Lane',
        city: 'Coimbatore',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Pending Store`,
        slug: `${runId}-pending-store`,
        category: catActive.name,
        phone: '9876543802',
        address: '11 Bakery Lane',
        city: 'Coimbatore',
        status: 'pending',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Rival Store B`,
        slug: `${runId}-rival-b`,
        category: catActive.name,
        phone: '9876543803',
        address: '20 Rival Road',
        city: 'Coimbatore',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizActiveA._id), String(bizPendingA._id), String(bizActiveB._id));

    const app = express();
    app.use(express.json({ limit: '8mb' }));
    app.use('/api/products', productRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/upload', uploadRoutes);
    app.use('/api/wishlist', wishlistRoutes);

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
      if (path === '/products' && method === 'POST' && json?.data?._id) {
        createdIds.products.push(String(json.data._id));
      }
      if (path === '/orders' && method === 'POST' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // 1. Secure Product Image Upload checks
    {
      // Customer blocked (403)
      assert.equal(
        (await requestJson('/upload/product', 'POST', customer.token, { image: VALID_PNG_BASE64 })).status,
        403
      );
      // Pending store blocked (403)
      assert.equal(
        (
          await requestJson('/upload/product', 'POST', merchantA.token, {
            businessId: String(bizPendingA._id),
            image: VALID_PNG_BASE64,
          })
        ).status,
        403
      );
      // Other merchant store blocked (403)
      assert.equal(
        (
          await requestJson('/upload/product', 'POST', merchantA.token, {
            businessId: String(bizActiveB._id),
            image: VALID_PNG_BASE64,
          })
        ).status,
        403
      );
      // Spoofed/invalid mime or private verification doc URL rejected (400)
      assert.equal(
        (
          await requestJson('/upload/product', 'POST', merchantA.token, {
            businessId: String(bizActiveA._id),
            image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
          })
        ).status,
        400
      );
      assert.equal(
        (
          await requestJson('/upload/product', 'POST', merchantA.token, {
            businessId: String(bizActiveA._id),
            image: `https://example.com/api/businesses/${bizActiveA._id}/documents/secret-doc-123`,
          })
        ).status,
        400
      );
      // Valid PNG upload succeeds
      const goodUpload = await requestJson('/upload/product', 'POST', merchantA.token, {
        businessId: String(bizActiveA._id),
        image: VALID_PNG_BASE64,
      });
      assert.equal(goodUpload.status, 200);
      assert.ok(goodUpload.body.data.url);
      console.log('PASS [6]: Secure product image upload ownership and binary/URL validation passed');
    }

    // 2. Validation, RBAC & Approved Merchant Create
    {
      // Customer blocked (403)
      assert.equal(
        (
          await requestJson('/products', 'POST', customer.token, {
            businessId: String(bizActiveA._id),
            name: 'Hack Item',
            price: 100,
          })
        ).status,
        403
      );

      // Pending store blocked (403)
      assert.equal(
        (
          await requestJson('/products', 'POST', merchantA.token, {
            businessId: String(bizPendingA._id),
            name: 'Pending Item',
            price: 100,
          })
        ).status,
        403
      );

      // Required field & invalid categoryId & invalid prices/stock rejected (400)
      const invalidCases = await Promise.all([
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: '', price: 100 }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'No Price' }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'Neg Price', price: -10 }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'High Sale', price: 100, discountPrice: 120 }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'Neg Stock', price: 100, stock: -2 }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'Float Stock', price: 100, stock: 2.5 }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'Bad Cat', price: 100, categoryId: 'non-existent-id' }),
        requestJson('/products', 'POST', merchantA.token, { businessId: String(bizActiveA._id), name: 'Inactive Cat', price: 100, categoryId: String(catInactive._id) }),
      ]);
      for (const res of invalidCases) {
        assert.equal(res.status, 400, `Expected 400, got ${res.status}: ${JSON.stringify(res.body)}`);
      }
      console.log('PASS [2, 4, 5]: RBAC and strict price/stock/category validation passed');
    }

    // Create full featured product (with deduplicated multi-image, attributes, metadata)
    const createFull = await requestJson('/products', 'POST', merchantA.token, {
      businessId: String(bizActiveA._id),
      name: `${runId} Single Estate Filter Coffee`,
      shortDescription: 'Medium dark roast Chicmagalur peaberry',
      description: 'Freshly roasted weekly in small batches.',
      brand: 'Western Ghats Coffee Co',
      sku: `${runId}-COF-500`,
      categoryId: String(catActive._id),
      price: 450,
      discountPrice: 390,
      stock: 15,
      lowStockThreshold: 4,
      trackInventory: true,
      weight: '500g',
      dimensions: '18 x 9 x 6 cm',
      tags: ['coffee', 'fresh roast', 'Coffee'], // tests case-insensitive dedupe
      attributes: { Roast: 'Medium Dark', Grind: 'Filter' },
      images: [VALID_PNG_BASE64, VALID_PNG_BASE64, 'https://example.com/coffee-bag.jpg'],
    });
    assert.equal(createFull.status, 201);
    const fullProd = createFull.body.data;
    assert.equal(fullProd.brand, 'Western Ghats Coffee Co');
    assert.equal(fullProd.shortDescription, 'Medium dark roast Chicmagalur peaberry');
    assert.equal(fullProd.categoryId, String(catActive._id));
    assert.equal(fullProd.images.length, 2, 'Duplicate product images must be deduplicated');
    assert.equal(fullProd.tags.length, 2, 'Duplicate tags must be deduplicated');
    assert.equal(fullProd.attributes.Roast, 'Medium Dark');
    assert.equal(fullProd.lowStockThreshold, 4);

    // Create variant product inline on creation + untracked made-to-order item + low stock item
    const createVariant = await requestJson('/products', 'POST', merchantA.token, {
      businessId: String(bizActiveA._id),
      name: `${runId} Artisanal Jar`,
      categoryId: String(catActive._id),
      variants: [
        { options: { Size: '250g' }, price: 220, discountPrice: 190, stock: 5, sku: `${runId}-JAR-250` },
        { options: { Size: '500g' }, price: 400, stock: 8, sku: `${runId}-JAR-500` },
      ],
    });
    assert.equal(createVariant.status, 201);
    assert.equal(createVariant.body.data.hasVariants, true);
    assert.equal(createVariant.body.data.variants.length, 2);

    const createUntracked = await requestJson('/products', 'POST', merchantA.token, {
      businessId: String(bizActiveA._id),
      name: `${runId} Custom Hampers`,
      categoryId: String(catActive._id),
      price: 1200,
      stock: 0,
      trackInventory: false,
      sku: `${runId}-HMP-MTO`,
    });
    assert.equal(createUntracked.status, 201);

    const createDisposable = await requestJson('/products', 'POST', merchantA.token, {
      businessId: String(bizActiveA._id),
      name: `${runId} Sample Sachet`,
      categoryId: String(catActive._id),
      price: 50,
      stock: 2,
      lowStockThreshold: 5,
      sku: `${runId}-SMP-01`,
    });
    assert.equal(createDisposable.status, 201);
    const disposableId = String(createDisposable.body.data._id);
    console.log('PASS [1, 11]: Full product creation, deduplication, and inline variants creation passed');

    // 3. Edit product preserves omitted fields + cross-merchant protection
    {
      // Cross-merchant edit/status/delete blocked (403)
      assert.equal((await requestJson(`/products/${fullProd._id}`, 'PUT', merchantB.token, { price: 1 })).status, 403);
      assert.equal(
        (await requestJson(`/products/${fullProd._id}/status`, 'PATCH', merchantB.token, { isAvailable: false })).status,
        403
      );
      assert.equal((await requestJson(`/products/${fullProd._id}`, 'DELETE', merchantB.token)).status, 403);
      // Cannot reassign business field
      assert.equal(
        (await requestJson(`/products/${fullProd._id}`, 'PUT', merchantA.token, { businessId: String(bizActiveB._id) })).status,
        403
      );
      // Reject setting regular price lower than existing discountPrice
      assert.equal(
        (await requestJson(`/products/${fullProd._id}`, 'PUT', merchantA.token, { price: 300 })).status,
        400
      );

      // Update only price -> preserves brand, shortDescription, description, attributes, tags, weight, images
      const partialUpdate = await requestJson(`/products/${fullProd._id}`, 'PUT', merchantA.token, {
        price: 499,
      });
      assert.equal(partialUpdate.status, 200);
      assert.equal(partialUpdate.body.data.price, 499);
      assert.equal(partialUpdate.body.data.brand, 'Western Ghats Coffee Co');
      assert.equal(partialUpdate.body.data.shortDescription, 'Medium dark roast Chicmagalur peaberry');
      assert.equal(partialUpdate.body.data.attributes.Roast, 'Medium Dark');
      assert.equal(partialUpdate.body.data.images.length, 2);
      assert.equal(partialUpdate.body.data.variants.length || 0, 0);

      // Variant product preserves variants during metadata edit
      const varMetaUpdate = await requestJson(`/products/${createVariant.body.data._id}`, 'PUT', merchantA.token, {
        brand: 'Local Jar Co',
      });
      assert.equal(varMetaUpdate.status, 200);
      assert.equal(varMetaUpdate.body.data.hasVariants, true);
      assert.equal(varMetaUpdate.body.data.variants.length, 2);

      console.log('PASS [3, 8]: Partial editing preserved unchanged fields and blocked cross-merchant writes');
    }

    // 4. Listing, Search, Filter, Sort, Pagination & Storefront Sync
    {
      const manageAll = await requestJson(
        `/products/merchant?businessId=${bizActiveA._id}&limit=2&page=1&sort=price_asc`,
        'GET',
        merchantA.token
      );
      assert.equal(manageAll.status, 200);
      assert.equal(manageAll.body.data.length, 2);
      assert.equal(manageAll.body.pagination.total, 4);
      assert.equal(manageAll.body.pagination.totalPages, 2);
      assert.equal(manageAll.body.counts.total, 4);
      assert.equal(manageAll.body.counts.lowStock, 1);

      const searchBySku = await requestJson(
        `/products/merchant?businessId=${bizActiveA._id}&q=${encodeURIComponent(`${runId}-COF-500`)}`,
        'GET',
        merchantA.token
      );
      assert.equal(searchBySku.status, 200);
      assert.equal(searchBySku.body.data.length, 1);
      assert.equal(searchBySku.body.data[0]._id, fullProd._id);

      const lowStockOnly = await requestJson(
        `/products/merchant?businessId=${bizActiveA._id}&status=low_stock`,
        'GET',
        merchantA.token
      );
      assert.equal(lowStockOnly.status, 200);
      assert.equal(lowStockOnly.body.data.length, 1);
      assert.equal(lowStockOnly.body.data[0]._id, disposableId);

      // Reflects accurately in public search & storefront (including updated price 499 & brand)
      const publicSearch = await requestJson(
        `/products?q=${encodeURIComponent('Western Ghats Coffee Co')}`
      );
      assert.equal(publicSearch.status, 200);
      assert.ok(publicSearch.body.data.some((p: any) => String(p._id) === String(fullProd._id) && p.price === 499));

      const storefrontList = await requestJson(`/businesses/slug/${bizActiveA.slug}/products`);
      assert.equal(storefrontList.status, 200);
      assert.ok(storefrontList.body.data.some((p: any) => String(p._id) === String(createUntracked.body.data._id)));

      console.log('PASS [7, 12]: Merchant listing, search/filters/pagination & public storefront integration passed');
    }

    // 5. Deactivate vs Republish + Cart/Checkout/Wishlist Integrity + Untracked Inventory Checkout
    {
      // Save fullProd and disposableId to customer's wishlist
      assert.equal((await requestJson(`/wishlist/${fullProd._id}`, 'POST', customer.token)).status, 201);
      assert.equal((await requestJson(`/wishlist/${disposableId}`, 'POST', customer.token)).status, 201);

      // Deactivate fullProd -> excluded from public search and cannot be ordered
      const deact = await requestJson(`/products/${fullProd._id}/status`, 'PATCH', merchantA.token, {
        isAvailable: false,
      });
      assert.equal(deact.status, 200);
      assert.equal(deact.body.data.isAvailable, false);

      const blockedSearch = await requestJson(`/products?q=${encodeURIComponent(`${runId}-COF-500`)}`);
      assert.equal(blockedSearch.body.data.length, 0, 'Deactivated product must not appear in public search');

      const blockedOrder = await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: fullProd._id, quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      });
      assert.equal(blockedOrder.status, 400);

      const wishWhileInactive = await requestJson('/wishlist', 'GET', customer.token);
      const inactiveEntry = wishWhileInactive.body.data.items.find((i: any) => i.productId === fullProd._id);
      assert.equal(inactiveEntry.isPurchasable, false);
      assert.equal(inactiveEntry.availabilityStatus, 'unavailable');

      // Republish & place order on fullProd (plus untracked item!)
      assert.equal(
        (await requestJson(`/products/${fullProd._id}/status`, 'PATCH', merchantA.token, { isAvailable: true })).status,
        200
      );

      const orderRes = await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [
          { productId: fullProd._id, quantity: 2 },
          { productId: createUntracked.body.data._id, quantity: 1 },
        ],
        deliveryType: 'pickup',
        phone: '9888877777',
      });
      assert.equal(orderRes.status, 201, `Expected 201 ordering active & untracked items: ${JSON.stringify(orderRes.body)}`);
      const placedOrderId = String(orderRes.body.data._id);

      console.log('PASS [9, 13]: Deactivation blocks checkout/search, republish + untracked inventory checkout succeeded');

      // 6. Safe Delete: permanent deletion for unreferenced item vs soft archive for order-referenced item
      const permDeleteUnused = await requestJson(`/products/${disposableId}`, 'DELETE', merchantA.token);
      assert.equal(permDeleteUnused.status, 200);
      assert.equal(permDeleteUnused.body.softDeleted, false);
      assert.equal(permDeleteUnused.body.deleted, true);
      assert.equal(await Product.findById(disposableId), null);

      // Permanent deletion on order-referenced product rejected with 409; standard DELETE archives safely
      const blockedPermDel = await requestJson(`/products/${fullProd._id}?permanent=true`, 'DELETE', merchantA.token);
      assert.equal(blockedPermDel.status, 409);

      const safeArchive = await requestJson(`/products/${fullProd._id}`, 'DELETE', merchantA.token);
      assert.equal(safeArchive.status, 200);
      assert.equal(safeArchive.body.softDeleted, true);
      assert.equal(safeArchive.body.preservedOrdersCount, 1);

      // Public GET /:id and checkout must block soft-deleted product
      assert.equal((await requestJson(`/products/${fullProd._id}`)).status, 404);
      const archivedSearch = await requestJson(`/products?q=${encodeURIComponent(`${runId}-COF-500`)}`);
      assert.equal(archivedSearch.body.data.length, 0);

      const archivedOrderAttempt = await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizActiveA._id),
        items: [{ productId: fullProd._id, quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9888877777',
      });
      assert.equal(archivedOrderAttempt.status, 400);

      // Wishlist reports both permanently deleted & archived products cleanly as deleted
      const wishAfterDelete = await requestJson('/wishlist', 'GET', customer.token);
      const archivedWish = wishAfterDelete.body.data.items.find((i: any) => i.productId === fullProd._id);
      const deletedWish = wishAfterDelete.body.data.items.find((i: any) => i.productId === disposableId);
      assert.equal(archivedWish.availabilityStatus, 'deleted');
      assert.equal(deletedWish.availabilityStatus, 'deleted');

      // Historical order retains intact item snapshot (name, price, quantity)
      const histOrder = await requestJson(`/orders/${placedOrderId}`, 'GET', customer.token);
      assert.equal(histOrder.status, 200);
      const snapItem = histOrder.body.data.items.find((i: any) => String(i.product) === fullProd._id);
      assert.equal(snapItem.name, `${runId} Single Estate Filter Coffee`);
      assert.equal(snapItem.price, 390);
      assert.equal(snapItem.quantity, 2);

      // Merchant Dashboard excludes both deleted and archived products from totalProducts (only Variant + Untracked = 2 remain!)
      const dashMetrics = await getMerchantDashboardAnalytics({
        businessId: String(bizActiveA._id),
        actorId: String(merchantA.user._id),
        actorRole: merchantA.user.role,
        range: '7d',
      });
      assert.equal(dashMetrics.summary.totalProducts, 2);

      console.log('PASS [10]: Order-safe archival, permanent delete, wishlist/checkout safety, and dashboard counts verified');
    }

    console.log('\nALL MERCHANT PRODUCT CRUD & INTEGRATION TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.products.length > 0) {
        await Wishlist.deleteMany({ product: { $in: createdIds.products } });
        await Notification.deleteMany({ relatedId: { $in: createdIds.products } });
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.categories.length > 0) {
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.users.length > 0) {
        await Wishlist.deleteMany({ user: { $in: createdIds.users } });
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runMerchantProductCrudTests().catch(err => {
  console.error('MERCHANT PRODUCT CRUD TEST FAILED:', err);
  process.exit(1);
});
