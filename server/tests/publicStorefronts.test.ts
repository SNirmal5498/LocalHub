import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Category,
  Offer,
  Product,
  Review,
  Service,
  User,
  connectMongo,
} from '../db/db.js';
import businessRoutes from '../routes/business.routes.js';
import productRoutes from '../routes/product.routes.js';
import serviceRoutes from '../routes/service.routes.js';
import reviewRoutes from '../routes/review.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import { getJwtSecret } from '../middleware/auth.js';

async function runPublicStorefrontTests() {
  const runId = `test-store-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    categories: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    services: [] as string[],
    offers: [] as string[],
    reviews: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Business.init();
    await Product.init();
    await Review.init();

    const app = express();
    app.use(express.json());
    app.use('/api/businesses', businessRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/services', serviceRoutes);
    app.use('/api/reviews', reviewRoutes);
    app.use('/api/offers', offerRoutes);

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
      if (path === '/businesses' && method === 'POST' && json?.data?._id) {
        createdIds.businesses.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const jwtSecret = getJwtSecret();
    const signToken = (user: any) =>
      jwt.sign(
        {
          id: String(user._id),
          type: 'access',
          tokenVersion: Number(user.tokenVersion || 0),
        },
        jwtSecret,
        { expiresIn: '1h', algorithm: 'HS256' }
      );

    const passHash = await bcrypt.hash('StorePass123!', 10);

    const ownerA = await User.create({
      name: 'Owner Alpha',
      email: `${runId}-owner-a@example.com`,
      phone: '+91 9876545001',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    const ownerDup1 = await User.create({
      name: 'Dup One',
      email: `${runId}-dup1@example.com`,
      phone: '+91 9876545002',
      password: passHash,
      role: 'customer',
      status: 'active',
    });
    const ownerDup2 = await User.create({
      name: 'Dup Two',
      email: `${runId}-dup2@example.com`,
      phone: '+91 9876545003',
      password: passHash,
      role: 'customer',
      status: 'active',
    });
    const customer = await User.create({
      name: 'Store Shopper',
      email: `${runId}-customer@example.com`,
      phone: '+91 9876545004',
      password: passHash,
      role: 'customer',
      status: 'active',
    });
    createdIds.users.push(
      String(ownerA._id),
      String(ownerDup1._id),
      String(ownerDup2._id),
      String(customer._id)
    );

    const ownerAToken = signToken(ownerA);
    const dup1Token = signToken(ownerDup1);
    const dup2Token = signToken(ownerDup2);

    // 1. Unique slug generation and duplicate name disambiguation (slug vs slug-2)
    const dupBizName = `${runId} Sunrise Bakes`;
    const firstCreate = await requestJson('/businesses', 'POST', dup1Token, {
      name: dupBizName,
      category: 'Food & Bakery',
      phone: '+91 9876545011',
      address: '10 Bakery St',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      latitude: 12.9716,
      longitude: 77.5946,
    });
    assert.equal(firstCreate.status, 201);
    const firstSlug = firstCreate.body.data.slug;
    assert.equal(firstSlug, `${runId}-sunrise-bakes`);

    const secondCreate = await requestJson('/businesses', 'POST', dup2Token, {
      name: dupBizName,
      category: 'Food & Bakery',
      phone: '+91 9876545012',
      address: '12 Market Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      latitude: 12.972,
      longitude: 77.595,
    });
    assert.equal(secondCreate.status, 201);
    assert.equal(
      secondCreate.body.data.slug,
      `${runId}-sunrise-bakes-2`,
      'Duplicate store names receive clean -2 disambiguated unique slug'
    );
    console.log('PASS [1]: Unique storefront slug generation & duplicate disambiguation (-2) verified');

    // Categories
    const catBread = `${runId} Breads`;
    const catDrinks = `${runId} Beverages`;
    const catInactive = `${runId} HiddenCategory`;
    const c1 = await Category.create({ name: catBread, slug: `${runId}-breads`, isActive: true });
    const c2 = await Category.create({ name: catDrinks, slug: `${runId}-beverages`, isActive: true });
    const c3 = await Category.create({ name: catInactive, slug: `${runId}-hidden-cat`, isActive: false });
    createdIds.categories.push(String(c1._id), String(c2._id), String(c3._id));

    // Seed approved Store A (with private registration/applicant/document fields) + Store B (other store) + suspended store + pending store
    const storeA = await Business.create({
      owner: String(ownerA._id),
      name: `${runId} Heritage Oven`,
      slug: `${runId}-heritage-oven`,
      tagline: 'Wood-fired loaves and estate coffee',
      description: 'Independent neighbourhood bakery operating since 2021.',
      category: 'Food & Bakery',
      phone: '+91 9876511100',
      email: `${runId}-public@heritage.example.com`,
      website: 'https://heritage-oven.example.com',
      address: '24 Indiranagar 100ft Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
      latitude: 12.9784,
      longitude: 77.6408,
      rating: 4.5,
      reviewCount: 2,
      deliveryAvailable: true,
      pickupAvailable: true,
      minOrderAmount: 150,
      applicantDetails: {
        fullName: 'Secret Private KYC Name',
        email: 'kyc-private@example.com',
        phone: '+91 9000000000',
      },
      registrationDetails: {
        registrationNumber: 'SECRET-REG-9999',
        licenseType: 'FSSAI',
        taxId: 'SECRET-GSTIN-1234',
      },
      documents: [
        {
          title: 'Private Trade License',
          documentType: 'business_license',
          fileName: 'license.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 128,
          storageData: 'data:application/pdf;base64,JVBERi0xLjQ=',
        },
      ],
      statusReason: 'Internal admin approval note',
      statusAudit: [{ status: 'active', reason: 'Internal audit log', changedBy: 'admin@localhub.test' }],
      policies: {
        returnPolicy: 'Perishable goods replaced same day if damaged in transit.',
        cancellationPolicy: 'Cancel before baking begins.',
        deliveryInfo: 'Delivered within 4 km.',
      },
      status: 'active',
    });

    const storeOther = await Business.create({
      owner: String(ownerA._id),
      name: `${runId} Sister Coffee Bar`,
      slug: `${runId}-sister-coffee`,
      category: 'Food & Bakery',
      phone: '+91 9876511199',
      address: '88 Koramangala',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560034',
      status: 'active',
    });

    const storeSuspended = await Business.create({
      owner: String(ownerA._id),
      name: `${runId} Suspended Shop`,
      slug: `${runId}-suspended-shop`,
      category: 'Food & Bakery',
      phone: '+91 9876511188',
      address: '5 Closed Street',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      status: 'suspended',
    });

    const storePending = await Business.create({
      owner: String(ownerA._id),
      name: `${runId} Pending Application`,
      slug: `${runId}-pending-app`,
      category: 'Food & Bakery',
      phone: '+91 9876511177',
      address: '7 Review Street',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      status: 'pending',
    });

    createdIds.businesses.push(
      String(storeA._id),
      String(storeOther._id),
      String(storeSuspended._id),
      String(storePending._id)
    );

    // Seed Store A products across categories + Store A inactive/inactive-category + StoreOther product + Suspended product
    const prodBread1 = await Product.create({
      business: String(storeA._id),
      name: `${runId} Country Rye Loaf`,
      category: catBread,
      price: 240,
      discountPrice: 199,
      stock: 10,
      isAvailable: true,
    });
    const prodBread2 = await Product.create({
      business: String(storeA._id),
      name: `${runId} Garlic Focaccia`,
      category: catBread,
      price: 320,
      stock: 6,
      isAvailable: true,
    });
    const prodDrink = await Product.create({
      business: String(storeA._id),
      name: `${runId} Cold Brew Bottle`,
      category: catDrinks,
      price: 150,
      stock: 15,
      isAvailable: true,
    });
    const prodInactive = await Product.create({
      business: String(storeA._id),
      name: `${runId} Unavailable Tart`,
      category: catBread,
      price: 180,
      stock: 5,
      isAvailable: false,
    });
    const prodInactiveCat = await Product.create({
      business: String(storeA._id),
      name: `${runId} Hidden Cat Cookie`,
      category: catInactive,
      price: 90,
      stock: 8,
      isAvailable: true,
    });
    const prodOtherStore = await Product.create({
      business: String(storeOther._id),
      name: `${runId} Sister Store Croissant`,
      category: catBread,
      price: 210,
      stock: 12,
      isAvailable: true,
    });
    const prodSuspendedStore = await Product.create({
      business: String(storeSuspended._id),
      name: `${runId} Suspended Store Cake`,
      category: catBread,
      price: 500,
      stock: 10,
      isAvailable: true,
    });

    createdIds.products.push(
      String(prodBread1._id),
      String(prodBread2._id),
      String(prodDrink._id),
      String(prodInactive._id),
      String(prodInactiveCat._id),
      String(prodOtherStore._id),
      String(prodSuspendedStore._id)
    );

    // Seed Services, Offers, and Reviews across Store A & StoreOther
    const svcActive = await Service.create({
      business: String(storeA._id),
      name: 'Custom Tier Cake Tasting',
      price: 499,
      duration: '45 mins',
      isAvailable: true,
    });
    const svcHidden = await Service.create({
      business: String(storeA._id),
      name: 'Inactive Baking Class',
      price: 999,
      duration: '2 hrs',
      isAvailable: false,
    });
    const svcSuspended = await Service.create({
      business: String(storeSuspended._id),
      name: 'Suspended Consultation',
      price: 200,
      duration: '30 mins',
      isAvailable: true,
    });
    createdIds.services.push(String(svcActive._id), String(svcHidden._id), String(svcSuspended._id));

    const now = Date.now();
    const offerValid = await Offer.create({
      business: String(storeA._id),
      title: 'Weekend Loaf 10% Off',
      discountType: 'percentage',
      discountValue: 10,
      couponCode: 'LOAF10',
      isActive: true,
      startDate: new Date(now - 3600_000),
      endDate: new Date(now + 86_400_000),
    });
    const offerExpired = await Offer.create({
      business: String(storeA._id),
      title: 'Old Expired Offer',
      discountType: 'fixed',
      discountValue: 40,
      couponCode: 'OLD40',
      isActive: true,
      startDate: new Date(now - 172_800_000),
      endDate: new Date(now - 3600_000),
    });
    const offerSuspended = await Offer.create({
      business: String(storeSuspended._id),
      title: 'Suspended Offer',
      discountType: 'fixed',
      discountValue: 100,
      couponCode: 'SUSP100',
      isActive: true,
    });
    createdIds.offers.push(String(offerValid._id), String(offerExpired._id), String(offerSuspended._id));

    const revPub1 = await Review.create({
      customer: String(customer._id),
      customerName: customer.name,
      business: String(storeA._id),
      rating: 5,
      comment: 'Crusty sourdough and warm staff.',
      status: 'published',
    });
    const revPub2 = await Review.create({
      customer: new mongoose.Types.ObjectId().toString(),
      customerName: 'Pat',
      business: String(storeA._id),
      rating: 4,
      comment: 'Great cold brew bottle.',
      status: 'published',
    });
    const revHidden = await Review.create({
      customer: new mongoose.Types.ObjectId().toString(),
      customerName: 'Moderated',
      business: String(storeA._id),
      rating: 1,
      comment: 'Hidden spam review.',
      status: 'hidden',
    });
    const revOtherStore = await Review.create({
      customer: String(customer._id),
      customerName: 'Other Store Reviewer',
      business: String(storeOther._id),
      rating: 5,
      comment: 'Review belonging strictly to Sister Store.',
      status: 'published',
    });
    createdIds.reviews.push(
      String(revPub1._id),
      String(revPub2._id),
      String(revHidden._id),
      String(revOtherStore._id)
    );

    // 2. Public visibility restrictions & privacy field stripping
    const storeAGet = await requestJson(`/businesses/slug/${storeA.slug}`);
    assert.equal(storeAGet.status, 200);
    assert.equal(storeAGet.body.data.name, storeA.name);
    assert.equal(storeAGet.body.data.owner, undefined, 'Internal owner ID must NOT be exposed publicly');
    assert.equal(storeAGet.body.data.documents, undefined, 'Private documents must be stripped');
    assert.equal(storeAGet.body.data.applicantDetails, undefined, 'Private KYC applicantDetails must be stripped');
    assert.equal(storeAGet.body.data.registrationDetails, undefined, 'Private tax/registrationDetails must be stripped');
    assert.equal(storeAGet.body.data.statusAudit, undefined, 'Internal statusAudit must be stripped');
    assert.equal(storeAGet.body.data.statusReason, undefined, 'Internal statusReason must be stripped');
    assert.equal(storeAGet.body.data.policies?.returnPolicy, 'Perishable goods replaced same day if damaged in transit.');

    // Unapproved / suspended / malformed storefront endpoints return 404 / 400
    assert.equal((await requestJson(`/businesses/slug/${storeSuspended.slug}`)).status, 404);
    assert.equal((await requestJson(`/businesses/slug/${storePending.slug}`)).status, 404);
    assert.equal((await requestJson(`/businesses/${storeSuspended._id}`)).status, 404);
    assert.equal((await requestJson(`/businesses/${storePending._id}`)).status, 404);
    assert.equal((await requestJson('/businesses/slug/not!valid$slug')).status, 400);
    assert.equal((await requestJson(`/businesses/slug/${runId}-unknown-store`)).status, 404);
    console.log('PASS [2]: Approved store accessible via slug; unapproved/suspended/private fields protected');

    // 3. Storefront catalog isolation, category filter, sorting & pagination
    const storeProdsAll = await requestJson(`/businesses/slug/${storeA.slug}/products?sort=price_asc`);
    assert.equal(storeProdsAll.status, 200);
    assert.equal(storeProdsAll.body.total, 3, 'Strictly 3 active available items under Store A');
    assert.deepEqual(
      storeProdsAll.body.data.map((p: any) => p._id),
      [String(prodDrink._id), String(prodBread1._id), String(prodBread2._id)],
      'Sorted by effectivePrice ascending (150 < 199 < 320), excluding other stores, inactive items, and inactive category items'
    );
    assert.deepEqual(storeProdsAll.body.facets.categories.sort(), [catBread, catDrinks].sort());

    const storeCatFiltered = await requestJson(
      `/businesses/slug/${storeA.slug}/products?category=${encodeURIComponent(catDrinks)}`
    );
    assert.equal(storeCatFiltered.status, 200);
    assert.equal(storeCatFiltered.body.total, 1);
    assert.equal(storeCatFiltered.body.data[0]._id, String(prodDrink._id));

    // Store pagination check (limit=2 -> Page 1 has 2, Page 2 has 1, zero overlap)
    const sp1 = await requestJson(`/businesses/slug/${storeA.slug}/products?sort=price_asc&limit=2&page=1`);
    const sp2 = await requestJson(`/businesses/slug/${storeA.slug}/products?sort=price_asc&limit=2&page=2`);
    const pagedIds = [...sp1.body.data.map((d: any) => d._id), ...sp2.body.data.map((d: any) => d._id)];
    assert.equal(new Set(pagedIds).size, 3);

    // Legacy /api/products/business/:id also hides inactive products for unauthenticated callers & blocks suspended stores
    const legacyProdsPublic = await requestJson(`/products/business/${storeA._id}`);
    assert.equal(legacyProdsPublic.status, 200);
    const legacyPubIds = legacyProdsPublic.body.data.map((p: any) => p._id);
    assert.ok(!legacyPubIds.includes(String(prodInactive._id)));
    assert.ok(!legacyPubIds.includes(String(prodInactiveCat._id)));
    assert.equal((await requestJson(`/products/business/${storeSuspended._id}`)).status, 404);
    assert.equal((await requestJson(`/businesses/slug/${storeSuspended.slug}/products`)).status, 404);
    console.log('PASS [3]: Storefront catalog strictly isolated to active store items with category filter, sort, and pagination');

    // 4. Genuine Reviews, Offers & Services isolation + suspended blocking
    const revRes = await requestJson(`/reviews/business/${storeA._id}?limit=10&page=1`);
    assert.equal(revRes.status, 200);
    assert.equal(revRes.body.total, 2, 'Hidden review & other store reviews excluded');
    const revIds = revRes.body.data.map((r: any) => r._id);
    assert.ok(revIds.includes(String(revPub1._id)));
    assert.ok(revIds.includes(String(revPub2._id)));
    assert.ok(!revIds.includes(String(revHidden._id)));
    assert.ok(!revIds.includes(String(revOtherStore._id)));
    assert.equal((await requestJson(`/reviews/business/${storeSuspended._id}`)).status, 404);

    const offRes = await requestJson(`/offers/business/${storeA._id}`);
    assert.equal(offRes.status, 200);
    assert.equal(offRes.body.data.length, 1);
    assert.equal(offRes.body.data[0]._id, String(offerValid._id));
    assert.equal((await requestJson(`/offers/business/${storeSuspended._id}`)).status, 404);

    const svcRes = await requestJson(`/services/business/${storeA._id}`);
    assert.equal(svcRes.status, 200);
    assert.equal(svcRes.body.data.length, 1, 'Inactive service excluded publicly');
    assert.equal(svcRes.body.data[0]._id, String(svcActive._id));
    assert.equal((await requestJson(`/services/business/${storeSuspended._id}`)).status, 404);
    console.log('PASS [4]: Storefront reviews, active offers, and available services isolated and suspended stores blocked');

    // 5. Contact visibility settings strip phone, email, and exact address/coordinates publicly when hidden
    const hideContactRes = await requestJson(`/businesses/${storeA._id}`, 'PUT', ownerAToken, {
      contactVisibility: {
        showPhone: false,
        showEmail: false,
        showAddress: false,
      },
    });
    assert.equal(hideContactRes.status, 200);

    const hiddenStoreGet = await requestJson(`/businesses/slug/${storeA.slug}`);
    assert.equal(hiddenStoreGet.status, 200);
    assert.equal(hiddenStoreGet.body.data.phone, '', 'Hidden phone stripped from public storefront');
    assert.equal(hiddenStoreGet.body.data.email, '', 'Hidden email stripped from public storefront');
    assert.equal(hiddenStoreGet.body.data.address, '', 'Hidden street address stripped publicly');
    assert.equal(hiddenStoreGet.body.data.latitude, null, 'Exact latitude cleared when address hidden');
    assert.equal(hiddenStoreGet.body.data.longitude, null, 'Exact longitude cleared when address hidden');
    assert.equal(hiddenStoreGet.body.data.city, 'Bengaluru', 'City remains visible cleanly');
    console.log('PASS [5]: Merchant contactVisibility privacy settings respected in public storefront responses');

    console.log('\nALL PUBLIC BUSINESS STOREFRONT TESTS PASSED');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        createdIds.reviews.length ? Review.deleteMany({ _id: { $in: createdIds.reviews } }) : Promise.resolve(),
        createdIds.offers.length ? Offer.deleteMany({ _id: { $in: createdIds.offers } }) : Promise.resolve(),
        createdIds.services.length ? Service.deleteMany({ _id: { $in: createdIds.services } }) : Promise.resolve(),
        createdIds.products.length ? Product.deleteMany({ _id: { $in: createdIds.products } }) : Promise.resolve(),
        createdIds.businesses.length ? Business.deleteMany({ _id: { $in: createdIds.businesses } }) : Promise.resolve(),
        createdIds.categories.length ? Category.deleteMany({ _id: { $in: createdIds.categories } }) : Promise.resolve(),
        createdIds.users.length ? User.deleteMany({ _id: { $in: createdIds.users } }) : Promise.resolve(),
      ]);
    }
    await mongoose.disconnect().catch(() => {});
  }
}

runPublicStorefrontTests().catch(err => {
  console.error('PUBLIC STOREFRONT TESTS FAILED:', err);
  process.exitCode = 1;
});
