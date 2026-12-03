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
  Offer,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import businessRoutes from '../routes/business.routes.js';
import categoryRoutes from '../routes/category.routes.js';
import productRoutes from '../routes/product.routes.js';
import offerRoutes from '../routes/offer.routes.js';

async function runHomepageDiscoveryTests() {
  const runId = `test-home-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    categories: [] as string[],
    businesses: [] as string[],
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

    const app = express();
    app.use(express.json());
    app.use('/api/categories', categoryRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/offers', offerRoutes);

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

    const passHash = await bcrypt.hash('DiscoveryPass123!', 10);

    // Seed merchant and customer accounts
    const ownerActive = await User.create({
      name: 'Active Merchant',
      email: `${runId}-owner-active@example.com`,
      phone: '+91 9876541001',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    const ownerPending = await User.create({
      name: 'Pending Merchant',
      email: `${runId}-owner-pending@example.com`,
      phone: '+91 9876541002',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    const customer = await User.create({
      name: 'Local Shopper',
      email: `${runId}-customer@example.com`,
      phone: '+91 9876541003',
      password: passHash,
      role: 'customer',
      status: 'active',
    });
    createdIds.users.push(String(ownerActive._id), String(ownerPending._id), String(customer._id));

    // Seed distinct categories for isolated counting
    const uniqueCatActive = `${runId} Bakery`;
    const uniqueCatPendingOnly = `${runId} DraftOnly`;
    const cat1 = await Category.create({
      name: uniqueCatActive,
      slug: `${runId}-bakery`,
      description: 'Fresh neighborhood baked goods',
      icon: 'Utensils',
      isActive: true,
    });
    const cat2 = await Category.create({
      name: uniqueCatPendingOnly,
      slug: `${runId}-draftonly`,
      description: 'Should have zero active stores',
      icon: 'Store',
      isActive: true,
    });
    createdIds.categories.push(String(cat1._id), String(cat2._id));

    // Seed active stores at known coordinates near Bengaluru center (12.9716, 77.5946)
    const activeNearBiz = await Business.create({
      owner: String(ownerActive._id),
      name: `${runId} Near Crumb Bakery`,
      slug: `${runId}-near-crumb`,
      category: uniqueCatActive,
      description: 'Sourdough and filter coffee',
      phone: '+91 9876542001',
      email: `${runId}-near@example.com`,
      address: '12 Church Street',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      latitude: 12.975,
      longitude: 77.605,
      rating: 4.5,
      reviewCount: 18,
      status: 'active',
      isOpen: true,
    });

    const activeFarBiz = await Business.create({
      owner: String(ownerActive._id),
      name: `${runId} Far Spice Market`,
      slug: `${runId}-far-spice`,
      category: uniqueCatActive,
      description: 'Hand-roasted whole spices',
      phone: '+91 9876542002',
      email: `${runId}-far@example.com`,
      address: '99 Outer Ring Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560103',
      latitude: 12.925,
      longitude: 77.675,
      rating: 4.9,
      reviewCount: 42,
      status: 'active',
      isOpen: true,
    });

    // Unapproved and soft-deleted stores must NEVER appear in public discovery or category counts
    const pendingBiz = await Business.create({
      owner: String(ownerPending._id),
      name: `${runId} Pending Secret Kitchen`,
      slug: `${runId}-pending-kitchen`,
      category: uniqueCatPendingOnly,
      phone: '+91 9876542003',
      email: `${runId}-pending@example.com`,
      address: '10 Hidden Lane',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560002',
      latitude: 12.9718,
      longitude: 77.5948,
      rating: 5.0,
      status: 'pending',
    });

    const suspendedBiz = await Business.create({
      owner: String(ownerPending._id),
      name: `${runId} Suspended Outlet`,
      slug: `${runId}-suspended-outlet`,
      category: uniqueCatActive,
      phone: '+91 9876542004',
      email: `${runId}-suspended@example.com`,
      address: '20 Closed Ave',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560003',
      status: 'suspended',
    });

    const deletedBiz = await Business.create({
      owner: String(ownerActive._id),
      name: `${runId} SoftDeleted Store`,
      slug: `${runId}-deleted-store`,
      category: uniqueCatActive,
      phone: '+91 9876542005',
      email: `${runId}-deleted@example.com`,
      address: '30 Gone Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560004',
      status: 'active',
      isDeleted: true,
    });

    createdIds.businesses.push(
      String(activeNearBiz._id),
      String(activeFarBiz._id),
      String(pendingBiz._id),
      String(suspendedBiz._id),
      String(deletedBiz._id)
    );

    // Seed products across active, out-of-stock, unavailable, and pending stores
    const prodPopular = await Product.create({
      business: String(activeNearBiz._id),
      name: `${runId} Cardamom Bun`,
      description: 'Warm braided sweet bun with green cardamom',
      category: uniqueCatActive,
      price: 120,
      discountPrice: 99,
      stock: 15,
      isAvailable: true,
      tags: ['bakery', 'cardamom', 'pastry'],
    });

    const prodRegular = await Product.create({
      business: String(activeFarBiz._id),
      name: `${runId} Malabar Peppercorns`,
      description: 'Single-origin sun-dried black pepper',
      category: uniqueCatActive,
      price: 260,
      stock: 25,
      isAvailable: true,
      tags: ['spices', 'organic'],
    });

    const prodOutOfStock = await Product.create({
      business: String(activeNearBiz._id),
      name: `${runId} Sold Out Croissant`,
      category: uniqueCatActive,
      price: 140,
      stock: 0,
      isAvailable: true,
    });

    const prodUnavailable = await Product.create({
      business: String(activeNearBiz._id),
      name: `${runId} Hidden Seasonal Tart`,
      category: uniqueCatActive,
      price: 180,
      stock: 10,
      isAvailable: false,
    });

    const prodPendingStore = await Product.create({
      business: String(pendingBiz._id),
      name: `${runId} Unapproved Secret Dish`,
      category: uniqueCatPendingOnly,
      price: 350,
      stock: 12,
      isAvailable: true,
    });

    createdIds.products.push(
      String(prodPopular._id),
      String(prodRegular._id),
      String(prodOutOfStock._id),
      String(prodUnavailable._id),
      String(prodPendingStore._id)
    );

    // Seed orders so popular sort ranks Cardamom Bun genuinely above Malabar Peppercorns
    // and ignores Cancelled orders
    const completedOrder = await Order.create({
      orderNumber: `${runId}-ORD-1`,
      customer: String(customer._id),
      customerName: customer.name,
      business: String(activeNearBiz._id),
      businessName: activeNearBiz.name,
      items: [
        {
          product: String(prodPopular._id),
          name: prodPopular.name,
          price: 99,
          quantity: 7,
        },
      ],
      subtotal: 693,
      totalAmount: 693,
      orderStatus: 'Completed',
    });

    const cancelledOrder = await Order.create({
      orderNumber: `${runId}-ORD-2`,
      customer: String(customer._id),
      customerName: customer.name,
      business: String(activeFarBiz._id),
      businessName: activeFarBiz.name,
      items: [
        {
          product: String(prodRegular._id),
          name: prodRegular.name,
          price: 260,
          quantity: 50,
        },
      ],
      subtotal: 13000,
      totalAmount: 13000,
      orderStatus: 'Cancelled',
    });

    createdIds.orders.push(String(completedOrder._id), String(cancelledOrder._id));

    // Seed active, expired, inactive, and pending-store offers
    const now = Date.now();
    const activeOffer = await Offer.create({
      business: String(activeNearBiz._id),
      title: `${runId} Morning Bake 15% Off`,
      description: 'Valid on artisan sourdough loaves',
      discountType: 'percentage',
      discountValue: 15,
      couponCode: `${runId.slice(-6).toUpperCase()}15`,
      isActive: true,
      startDate: new Date(now - 3600_000),
      endDate: new Date(now + 86_400_000),
    });

    const expiredOffer = await Offer.create({
      business: String(activeNearBiz._id),
      title: `${runId} Yesterday Flash Sale`,
      discountType: 'fixed',
      discountValue: 50,
      couponCode: 'EXPIRED50',
      isActive: true,
      startDate: new Date(now - 172_800_000),
      endDate: new Date(now - 3600_000),
    });

    const inactiveOffer = await Offer.create({
      business: String(activeFarBiz._id),
      title: `${runId} Disabled Promo`,
      discountType: 'fixed',
      discountValue: 30,
      couponCode: 'OFF30',
      isActive: false,
      startDate: new Date(now - 3600_000),
      endDate: new Date(now + 86_400_000),
    });

    const pendingBizOffer = await Offer.create({
      business: String(pendingBiz._id),
      title: `${runId} Unapproved Store Offer`,
      discountType: 'percentage',
      discountValue: 25,
      couponCode: 'HIDDEN25',
      isActive: true,
      startDate: new Date(now - 3600_000),
      endDate: new Date(now + 86_400_000),
    });

    createdIds.offers.push(
      String(activeOffer._id),
      String(expiredOffer._id),
      String(inactiveOffer._id),
      String(pendingBizOffer._id)
    );

    // 1. Category counts include active stores only (excludes pending, suspended, deleted)
    const catRes = await requestJson('/categories');
    assert.equal(catRes.status, 200);
    const activeCatRecord = (catRes.body.data as any[]).find(c => c._id === String(cat1._id));
    const pendingCatRecord = (catRes.body.data as any[]).find(c => c._id === String(cat2._id));
    assert.ok(activeCatRecord, 'Active category must be returned');
    assert.equal(activeCatRecord.businessCount, 2, 'Should count only the 2 active non-deleted stores');
    assert.ok(pendingCatRecord, 'Empty category still lists in /categories');
    assert.equal(pendingCatRecord.businessCount, 0, 'Pending-only category count must be 0');
    console.log('PASS [1]: Categories API counts only active non-deleted storefronts');

    // 2. Businesses listing returns only active non-deleted stores and supports pagination
    const bizRes = await requestJson(`/businesses?q=${encodeURIComponent(runId)}&sort=rating&limit=1`);
    assert.equal(bizRes.status, 200);
    assert.equal(bizRes.body.total, 2, 'Total matching active businesses must be 2');
    assert.equal(bizRes.body.data.length, 1, 'Pagination limit=1 must return 1 item');
    assert.equal(bizRes.body.data[0]._id, String(activeFarBiz._id), 'Higher rating store ranks first on rating sort');

    const bizAllRes = await requestJson(`/businesses?q=${encodeURIComponent(runId)}`);
    const returnedBizIds = (bizAllRes.body.data as any[]).map(b => b._id);
    assert.ok(!returnedBizIds.includes(String(pendingBiz._id)), 'Pending store must not appear publicly');
    assert.ok(!returnedBizIds.includes(String(suspendedBiz._id)), 'Suspended store must not appear publicly');
    assert.ok(!returnedBizIds.includes(String(deletedBiz._id)), 'Deleted store must not appear publicly');
    console.log('PASS [2]: Businesses API filters out unapproved/deleted stores and paginates accurately');

    // 3. Nearby sort calculates Haversine distanceKm and orders nearest-first
    const nearRes = await requestJson(
      `/businesses?q=${encodeURIComponent(runId)}&sort=distance&lat=12.9716&lng=77.5946&limit=2`
    );
    assert.equal(nearRes.status, 200);
    assert.equal(nearRes.body.data.length, 2);
    assert.equal(nearRes.body.data[0]._id, String(activeNearBiz._id), 'Closer storefront must appear first');
    assert.equal(typeof nearRes.body.data[0].distanceKm, 'number');
    assert.ok(nearRes.body.data[0].distanceKm < nearRes.body.data[1].distanceKm, 'distanceKm must increase monotonically');
    console.log('PASS [3]: Businesses nearby distance sort computes Haversine distanceKm accurately');

    // 4. Marketplace products endpoint returns only available, in-stock, approved-store products + enrichment
    const prodRecentRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=recent`);
    assert.equal(prodRecentRes.status, 200);
    const prodIds = (prodRecentRes.body.data as any[]).map(p => p._id);
    assert.deepEqual(
      new Set(prodIds),
      new Set([String(prodPopular._id), String(prodRegular._id)]),
      'Only available in-stock products from active stores should be listed'
    );
    const enrichedCardamom = (prodRecentRes.body.data as any[]).find(p => p._id === String(prodPopular._id));
    assert.equal(enrichedCardamom.businessName, activeNearBiz.name);
    assert.equal(enrichedCardamom.businessSlug, activeNearBiz.slug);
    assert.equal(enrichedCardamom.businessCity, 'Bengaluru');
    console.log('PASS [4]: Products API excludes out-of-stock, unavailable, and pending-store items');

    // 5. Genuine popular products ranking counts completed/non-cancelled orders only
    const prodPopRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=popular`);
    assert.equal(prodPopRes.status, 200);
    assert.equal(prodPopRes.body.data[0]._id, String(prodPopular._id));
    assert.equal(prodPopRes.body.data[0].soldCount, 7, 'Completed order quantity must populate soldCount');
    const pepperRow = (prodPopRes.body.data as any[]).find(p => p._id === String(prodRegular._id));
    assert.equal(pepperRow, undefined, 'Cancelled-only orders must have soldCount 0 and be excluded from popular sort');
    console.log('PASS [5]: Popular products ranking uses genuine non-cancelled Order quantities');

    // 6. Product detail endpoint enriches active store details and hides unapproved store products
    const detailOkRes = await requestJson(`/products/${prodPopular._id}`);
    assert.equal(detailOkRes.status, 200);
    assert.equal(detailOkRes.body.data.businessInfo?._id, String(activeNearBiz._id));
    assert.equal(detailOkRes.body.data.businessInfo?.slug, activeNearBiz.slug);

    const detailPendingRes = await requestJson(`/products/${prodPendingStore._id}`);
    assert.equal(detailPendingRes.status, 404, 'Product under pending store must return 404 publicly');

    const detailMissingRes = await requestJson('/products/nonexistent-product-id-123');
    assert.equal(detailMissingRes.status, 404);
    console.log('PASS [6]: Product detail endpoint enforces approved-store visibility and 404 handling');

    // 7. Storefront business product endpoint enforces visibility for unapproved stores
    const storeProdsOk = await requestJson(`/products/business/${activeNearBiz._id}`);
    assert.equal(storeProdsOk.status, 200);
    assert.ok((storeProdsOk.body.data as any[]).some(p => p._id === String(prodPopular._id)));

    const storeProdsPending = await requestJson(`/products/business/${pendingBiz._id}`);
    assert.equal(storeProdsPending.status, 404, 'Pending store product list must be hidden from public');
    console.log('PASS [7]: Storefront product list hides unapproved stores from public callers');

    // 8. Active offers endpoint returns only live, non-expired offers from active stores
    const offersRes = await requestJson('/offers?limit=50');
    assert.equal(offersRes.status, 200);
    const offerIds = (offersRes.body.data as any[]).map(o => o._id);
    assert.ok(offerIds.includes(String(activeOffer._id)), 'Active valid offer must be returned');
    assert.ok(!offerIds.includes(String(expiredOffer._id)), 'Expired offer must be filtered out');
    assert.ok(!offerIds.includes(String(inactiveOffer._id)), 'Inactive offer must be filtered out');
    assert.ok(!offerIds.includes(String(pendingBizOffer._id)), 'Pending store offer must be filtered out');

    const matchedActiveOffer = (offersRes.body.data as any[]).find(o => o._id === String(activeOffer._id));
    assert.equal(matchedActiveOffer.businessName, activeNearBiz.name);
    assert.equal(matchedActiveOffer.businessSlug, activeNearBiz.slug);
    console.log('PASS [8]: Active offers API filters expired, inactive, and unapproved-store offers');

    // 9. Search and category discovery + empty query responses
    const catSearchRes = await requestJson(`/products?category=${encodeURIComponent(uniqueCatActive)}`);
    assert.equal(catSearchRes.status, 200);
    assert.equal(catSearchRes.body.data.length, 2);

    const tagSearchRes = await requestJson(`/products?q=${encodeURIComponent('cardamom')}`);
    assert.equal(tagSearchRes.status, 200);
    assert.ok((tagSearchRes.body.data as any[]).some(p => p._id === String(prodPopular._id)));

    const emptySearchRes = await requestJson(`/products?q=${encodeURIComponent(`${runId}-definitely-no-match`)}`);
    assert.equal(emptySearchRes.status, 200);
    assert.equal(emptySearchRes.body.data.length, 0);
    assert.equal(emptySearchRes.body.total, 0);
    console.log('PASS [9]: Category & keyword search and empty discovery responses behave cleanly');

    console.log('\nALL HOMEPAGE & MARKETPLACE DISCOVERY TESTS PASSED');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        createdIds.orders.length ? Order.deleteMany({ _id: { $in: createdIds.orders } }) : Promise.resolve(),
        createdIds.offers.length ? Offer.deleteMany({ _id: { $in: createdIds.offers } }) : Promise.resolve(),
        createdIds.products.length ? Product.deleteMany({ _id: { $in: createdIds.products } }) : Promise.resolve(),
        createdIds.businesses.length ? Business.deleteMany({ _id: { $in: createdIds.businesses } }) : Promise.resolve(),
        createdIds.categories.length ? Category.deleteMany({ _id: { $in: createdIds.categories } }) : Promise.resolve(),
        createdIds.users.length ? User.deleteMany({ _id: { $in: createdIds.users } }) : Promise.resolve(),
      ]);
    }
    await mongoose.disconnect().catch(() => {});
  }
}

runHomepageDiscoveryTests().catch(err => {
  console.error('HOMEPAGE DISCOVERY TESTS FAILED:', err);
  process.exitCode = 1;
});
