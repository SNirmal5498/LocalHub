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
import productRoutes from '../routes/product.routes.js';

async function runProductSearchFilterTests() {
  const runId = `test-search-${Date.now()}`;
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

    // Ensure schema indexes sync cleanly
    await Product.init();
    await Business.init();

    const app = express();
    app.use(express.json());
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

    const passHash = await bcrypt.hash('SearchTest123!', 10);

    const merchantA = await User.create({
      name: 'Merchant Alpha',
      email: `${runId}-merch-a@example.com`,
      phone: '+91 9876501001',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    const merchantB = await User.create({
      name: 'Merchant Beta',
      email: `${runId}-merch-b@example.com`,
      phone: '+91 9876501002',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    const merchantPending = await User.create({
      name: 'Merchant Pending',
      email: `${runId}-merch-p@example.com`,
      phone: '+91 9876501003',
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    createdIds.users.push(
      String(merchantA._id),
      String(merchantB._id),
      String(merchantPending._id)
    );

    const catBakery = `${runId} Bakery`;
    const catTech = `${runId} Electronics`;
    const c1 = await Category.create({
      name: catBakery,
      slug: `${runId}-bakery`,
      isActive: true,
    });
    const c2 = await Category.create({
      name: catTech,
      slug: `${runId}-electronics`,
      isActive: true,
    });
    createdIds.categories.push(String(c1._id), String(c2._id));

    // Approved high-rated Store A
    const storeHighRated = await Business.create({
      owner: String(merchantA._id),
      name: `${runId} Artisan Oven Store`,
      slug: `${runId}-artisan-oven`,
      category: catBakery,
      phone: '+91 9876511001',
      email: `${runId}-oven@example.com`,
      address: '10 Baker Lane',
      city: 'Chennai',
      state: 'Tamil Nadu',
      postalCode: '600001',
      rating: 4.8,
      reviewCount: 25,
      status: 'active',
    });

    // Approved unreviewed/lower-rated Store B
    const storeUnrated = await Business.create({
      owner: String(merchantB._id),
      name: `${runId} PixelFix Tech Hub`,
      slug: `${runId}-pixelfix`,
      category: catTech,
      phone: '+91 9876511002',
      email: `${runId}-pixel@example.com`,
      address: '22 Circuit Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      rating: 0,
      reviewCount: 0,
      status: 'active',
    });

    // Unapproved pending & deleted stores (must always be excluded)
    const storePending = await Business.create({
      owner: String(merchantPending._id),
      name: `${runId} Pending Bakery`,
      slug: `${runId}-pending-bakery`,
      category: catBakery,
      phone: '+91 9876511003',
      email: `${runId}-pend@example.com`,
      address: '99 Secret Way',
      city: 'Chennai',
      state: 'Tamil Nadu',
      postalCode: '600002',
      rating: 5.0,
      reviewCount: 50,
      status: 'pending',
    });

    const storeDeleted = await Business.create({
      owner: String(merchantA._id),
      name: `${runId} Deleted Store`,
      slug: `${runId}-deleted-store`,
      category: catTech,
      phone: '+91 9876511004',
      email: `${runId}-del@example.com`,
      address: '404 Gone Ave',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560002',
      rating: 4.9,
      reviewCount: 10,
      status: 'active',
      isDeleted: true,
    });

    createdIds.businesses.push(
      String(storeHighRated._id),
      String(storeUnrated._id),
      String(storePending._id),
      String(storeDeleted._id)
    );

    // Seed diverse products across stores, prices, discounts, stock, SKU, and availability
    const pSourdoughExact = await Product.create({
      business: String(storeHighRated._id),
      name: `${runId} Sourdough`,
      description: 'Slow-fermented country loaf',
      category: catBakery,
      price: 220,
      stock: 14,
      isAvailable: true,
      sku: `${runId}-SKU-BREAD-01`,
      tags: ['artisan', 'fermented'],
    });

    const pSourdoughRoll = await Product.create({
      business: String(storeHighRated._id),
      name: `${runId} Mini Sourdough Cinnamon Roll`,
      description: 'Sweet cardamom glaze roll',
      category: catBakery,
      price: 180,
      discountPrice: 120,
      stock: 10,
      isAvailable: true,
      sku: `${runId}-SKU-ROLL-02`,
      tags: ['sweet', 'pastry'],
    });

    const pChaiTea = await Product.create({
      business: String(storeHighRated._id),
      name: `${runId} Masala Chai Tin`,
      description: 'Contains authentic sourdough-friendly spiced tea blend (test keyword match)',
      category: catBakery,
      price: 450,
      stock: 8,
      isAvailable: true,
      sku: `${runId}-SKU-TEA-03`,
      tags: ['beverage', 'spiced'],
    });

    const pUsbCharger = await Product.create({
      business: String(storeUnrated._id),
      name: `${runId} GaN Fast Charger 65W`,
      description: 'Dual USB-C compact wall adapter',
      category: catTech,
      price: 1899,
      discountPrice: 1499,
      stock: 12,
      isAvailable: true,
      sku: `${runId}-GAN65-SKU`,
      tags: ['charger', 'usb-c'],
    });

    const pLaptopStand = await Product.create({
      business: String(storeUnrated._id),
      name: `${runId} Alloy Laptop Riser`,
      description: 'Foldable aluminum stand for desk setups',
      category: catTech,
      price: 950,
      stock: 7,
      isAvailable: true,
      sku: `${runId}-RISE-88`,
      tags: ['aluminum', 'desk'],
    });

    // Same price tie-breaking check items for stable pagination
    const pCableA = await Product.create({
      business: String(storeUnrated._id),
      name: `${runId} Braided Cable One`,
      description: 'Tie-break item A at ₹300',
      category: catTech,
      price: 300,
      stock: 20,
      isAvailable: true,
      sku: `${runId}-TIE-1`,
    });
    const pCableB = await Product.create({
      business: String(storeUnrated._id),
      name: `${runId} Braided Cable Two`,
      description: 'Tie-break item B at ₹300',
      category: catTech,
      price: 300,
      stock: 20,
      isAvailable: true,
      sku: `${runId}-TIE-2`,
    });

    const pOutOfStockActive = await Product.create({
      business: String(storeUnrated._id),
      name: `${runId} Mechanical Keycap Set`,
      description: 'Temporarily sold out active listing',
      category: catTech,
      price: 750,
      stock: 0,
      isAvailable: true,
      sku: `${runId}-KEY-OOS`,
    });

    const pInactiveHidden = await Product.create({
      business: String(storeHighRated._id),
      name: `${runId} Inactive Secret Sourdough`,
      description: 'Merchant disabled this item',
      category: catBakery,
      price: 100,
      stock: 30,
      isAvailable: false,
      sku: `${runId}-INACTIVE`,
    });

    const pPendingStoreItem = await Product.create({
      business: String(storePending._id),
      name: `${runId} Pending Sourdough Brioche`,
      description: 'Store is pending approval',
      category: catBakery,
      price: 150,
      stock: 25,
      isAvailable: true,
      sku: `${runId}-PEND-1`,
    });

    const pDeletedStoreItem = await Product.create({
      business: String(storeDeleted._id),
      name: `${runId} Deleted Tech Widget`,
      description: 'Store is soft-deleted',
      category: catTech,
      price: 299,
      stock: 10,
      isAvailable: true,
      sku: `${runId}-DEL-1`,
    });

    createdIds.products.push(
      String(pSourdoughExact._id),
      String(pSourdoughRoll._id),
      String(pChaiTea._id),
      String(pUsbCharger._id),
      String(pLaptopStand._id),
      String(pCableA._id),
      String(pCableB._id),
      String(pOutOfStockActive._id),
      String(pInactiveHidden._id),
      String(pPendingStoreItem._id),
      String(pDeletedStoreItem._id)
    );

    // Seed valid offer targeting Laptop Stand specifically + expired offer on CableA
    const now = Date.now();
    const validStandOffer = await Offer.create({
      business: String(storeUnrated._id),
      title: 'Tech Accessory 15% Off',
      discountType: 'percentage',
      discountValue: 15,
      couponCode: 'STAND15',
      applicableProducts: [String(pLaptopStand._id)],
      isActive: true,
      startDate: new Date(now - 3600_000),
      endDate: new Date(now + 86_400_000),
    });

    const expiredOffer = await Offer.create({
      business: String(storeUnrated._id),
      title: 'Old Expired Cable Promo',
      discountType: 'fixed',
      discountValue: 50,
      couponCode: 'OLDCABLE',
      applicableProducts: [String(pCableA._id)],
      isActive: true,
      startDate: new Date(now - 172_800_000),
      endDate: new Date(now - 3600_000),
    });
    createdIds.offers.push(String(validStandOffer._id), String(expiredOffer._id));

    // 1. Full product name, partial name, case-insensitivity & whitespace trimming + security exclusions
    const exactRes = await requestJson(
      `/products?q=${encodeURIComponent(`   ${runId}   SOURDOUGH   `)}`
    );
    assert.equal(exactRes.status, 200);
    const sourdoughIds = (exactRes.body.data as any[]).map(p => p._id);
    assert.ok(sourdoughIds.includes(String(pSourdoughExact._id)), 'Exact case-insensitive trimmed match must succeed');
    assert.ok(sourdoughIds.includes(String(pSourdoughRoll._id)), 'Multi-word partial match should match Mini Sourdough Roll');
    assert.ok(sourdoughIds.includes(String(pChaiTea._id)), 'Description keyword match must include Chai Tin');
    assert.ok(!sourdoughIds.includes(String(pInactiveHidden._id)), 'Inactive product (isAvailable: false) must NEVER appear');
    assert.ok(!sourdoughIds.includes(String(pPendingStoreItem._id)), 'Pending store product must NEVER appear');
    assert.ok(!sourdoughIds.includes(String(pDeletedStoreItem._id)), 'Soft-deleted store product must NEVER appear');
    // Relevance ranking places exact name match BEFORE substring/description match
    assert.equal(exactRes.body.data[0]._id, String(pSourdoughExact._id), 'Relevance sort ranks exact name match first');
    console.log('PASS [1]: Full, partial, multi-word, case-insensitive, whitespace-trimmed search & relevance ranking verified');

    // 2. Partial SKU search & business name search + regex special character safety
    const skuRes = await requestJson(`/products?q=${encodeURIComponent(`${runId}-GAN65`)}`);
    assert.equal(skuRes.status, 200);
    assert.equal(skuRes.body.total, 1);
    assert.equal(skuRes.body.data[0]._id, String(pUsbCharger._id));

    const storeSearchRes = await requestJson(`/products?q=${encodeURIComponent(`${runId} Artisan Oven`)}`);
    assert.equal(storeSearchRes.status, 200);
    assert.equal(storeSearchRes.body.total, 3, 'Searching by store name finds store available in-stock products');

    const safeRegexRes = await requestJson(`/products?q=${encodeURIComponent('(test+regex[0]')}`);
    assert.equal(safeRegexRes.status, 200);
    assert.equal(safeRegexRes.body.total, 0);
    console.log('PASS [2]: SKU search, store-name search, and regex metacharacter safety verified');

    // 3. Price filtering validates inputs & filters against effectivePrice (discountPrice ?? price)
    const badPriceRes = await requestJson('/products?minPrice=-10');
    assert.equal(badPriceRes.status, 400);
    const reversedPriceRes = await requestJson('/products?minPrice=500&maxPrice=100');
    assert.equal(reversedPriceRes.status, 400);
    const nanPriceRes = await requestJson('/products?maxPrice=notanumber');
    assert.equal(nanPriceRes.status, 400);
    const badRatingRes = await requestJson('/products?minRating=6');
    assert.equal(badRatingRes.status, 400);
    const badSortRes = await requestJson('/products?sort=invalid_field');
    assert.equal(badSortRes.status, 400);

    // Note: pUsbCharger has price 1899 & discountPrice 1499; should match minPrice=1000&maxPrice=1600!
    // pSourdoughRoll has price 180 & discountPrice 120; should NOT match minPrice=150!
    const priceRangeRes = await requestJson(
      `/products?q=${encodeURIComponent(runId)}&minPrice=150&maxPrice=1600&includeFacets=true`
    );
    assert.equal(priceRangeRes.status, 200);
    const priceIds = (priceRangeRes.body.data as any[]).map(p => p._id);
    assert.ok(priceIds.includes(String(pUsbCharger._id)), 'Discounted price 1499 must satisfy <= 1600');
    assert.ok(!priceIds.includes(String(pSourdoughRoll._id)), 'Discounted price 120 must be excluded by minPrice=150');
    assert.ok(priceIds.includes(String(pSourdoughExact._id)), 'Price 220 within [150, 1600]');
    assert.ok(Array.isArray(priceRangeRes.body.facets?.categories), 'Facets returned when includeFacets=true');
    assert.equal(priceRangeRes.body.facets?.hasRatings, true);
    console.log('PASS [3]: Price bounds validation (400), effectivePrice filtering, and dynamic facets verified');

    // 4. Category + Store + Rating + On-Sale multi-filter combination
    const multiFilterRes = await requestJson(
      `/products?q=${encodeURIComponent(runId)}&category=${encodeURIComponent(catBakery)}&minPrice=100&maxPrice=200&minRating=4.5&onSale=true`
    );
    assert.equal(multiFilterRes.status, 200);
    assert.equal(multiFilterRes.body.total, 1);
    assert.equal(multiFilterRes.body.data[0]._id, String(pSourdoughRoll._id));
    assert.equal(multiFilterRes.body.data[0].businessRating, 4.8);
    assert.equal(multiFilterRes.body.data[0].businessReviewCount, 25);

    // On-sale filter includes active product-specific Offer (pLaptopStand) and excludes expired Offer (pCableA)
    const offerFilterRes = await requestJson(
      `/products?q=${encodeURIComponent(runId)}&business=${encodeURIComponent(String(storeUnrated._id))}&onSale=true`
    );
    assert.equal(offerFilterRes.status, 200);
    const offerProductIds = (offerFilterRes.body.data as any[]).map(p => p._id);
    assert.ok(offerProductIds.includes(String(pUsbCharger._id)), 'discountPrice item included in onSale');
    assert.ok(offerProductIds.includes(String(pLaptopStand._id)), 'Valid Offer target included in onSale');
    assert.ok(!offerProductIds.includes(String(pCableA._id)), 'Expired Offer target excluded from onSale');
    console.log('PASS [4]: Category, price, store, seller-rating & valid-offer multi-filter combination verified');

    // 5. Availability / In-Stock toggle still blocks inactive & unapproved products
    const defaultInStockRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&limit=48`);
    assert.equal(defaultInStockRes.status, 200);
    const defaultIds = (defaultInStockRes.body.data as any[]).map(p => p._id);
    assert.ok(!defaultIds.includes(String(pOutOfStockActive._id)), 'Out-of-stock excluded by default (inStock=true)');

    const allAvailRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&inStock=all&limit=48`);
    assert.equal(allAvailRes.status, 200);
    const allAvailIds = (allAvailRes.body.data as any[]).map(p => p._id);
    assert.ok(allAvailIds.includes(String(pOutOfStockActive._id)), 'Out-of-stock active item shown when inStock=all');
    assert.ok(!allAvailIds.includes(String(pInactiveHidden._id)), 'Inactive isAvailable:false remains blocked even when inStock=all');
    assert.ok(!allAvailIds.includes(String(pPendingStoreItem._id)), 'Pending store remains blocked even when inStock=all');
    console.log('PASS [5]: In-stock filter toggles cleanly while always enforcing active business & isAvailable');

    // 6. Sorting: price_asc, price_desc, rating, recent, and stable pagination (zero duplicates/skips)
    const sortAscRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=price_asc&limit=48`);
    const ascPrices = (sortAscRes.body.data as any[]).map(p => p.discountPrice ?? p.price);
    for (let i = 1; i < ascPrices.length; i++) {
      assert.ok(ascPrices[i - 1] <= ascPrices[i], 'price_asc must be non-decreasing on effective price');
    }

    const sortDescRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=price_desc&limit=48`);
    const descPrices = (sortDescRes.body.data as any[]).map(p => p.discountPrice ?? p.price);
    for (let i = 1; i < descPrices.length; i++) {
      assert.ok(descPrices[i - 1] >= descPrices[i], 'price_desc must be non-increasing on effective price');
    }

    const sortRatingRes = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=rating&limit=48`);
    assert.equal(sortRatingRes.status, 200);
    assert.equal(sortRatingRes.body.data[0].businessName, storeHighRated.name);

    // Stable pagination across Page 1, 2, 3, 4 (limit=2 over 7 active in-stock products)
    const p1 = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=price_asc&limit=2&page=1`);
    const p2 = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=price_asc&limit=2&page=2`);
    const p3 = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=price_asc&limit=2&page=3`);
    const p4 = await requestJson(`/products?q=${encodeURIComponent(runId)}&sort=price_asc&limit=2&page=4`);
    assert.equal(p1.body.total, 7);
    assert.equal(p1.body.totalPages, 4);
    const pagedAll = [
      ...p1.body.data.map((d: any) => d._id),
      ...p2.body.data.map((d: any) => d._id),
      ...p3.body.data.map((d: any) => d._id),
      ...p4.body.data.map((d: any) => d._id),
    ];
    assert.equal(pagedAll.length, 7, 'All 7 items returned across pages without skipping');
    assert.equal(new Set(pagedAll).size, 7, 'Pagination across pages has zero duplicates');
    console.log('PASS [6]: Sorting (price_asc, price_desc, rating) and stable non-overlapping pagination verified');

    // 7. Suggestions endpoint respects approval & stock boundaries
    const suggestRes = await requestJson(`/products/suggestions?q=${encodeURIComponent(`${runId} Sourdough`)}`);
    assert.equal(suggestRes.status, 200);
    const sugProdIds = (suggestRes.body.data.products as any[]).map(p => p._id);
    assert.ok(sugProdIds.includes(String(pSourdoughExact._id)));
    assert.ok(!sugProdIds.includes(String(pPendingStoreItem._id)), 'Suggestions must exclude pending store items');
    assert.ok(!sugProdIds.includes(String(pInactiveHidden._id)), 'Suggestions must exclude inactive items');

    const catSuggestRes = await requestJson(`/products/suggestions?q=${encodeURIComponent(catBakery)}`);
    assert.equal(catSuggestRes.status, 200);
    assert.ok(
      (catSuggestRes.body.data.categories as string[]).includes(catBakery),
      'Suggestions include matching active categories'
    );
    const bizSuggestRes = await requestJson(`/products/suggestions?q=${encodeURIComponent(`${runId} Artisan`)}`);
    assert.equal(bizSuggestRes.status, 200);
    assert.ok(
      (bizSuggestRes.body.data.businesses as any[]).some(b => b._id === String(storeHighRated._id)),
      'Suggestions include matching approved stores'
    );
    console.log('PASS [7]: Autocomplete suggestions endpoint returns approved in-stock matches safely');

    console.log('\nALL PRODUCT SEARCH & ADVANCED FILTER TESTS PASSED');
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

runProductSearchFilterTests().catch(err => {
  console.error('PRODUCT SEARCH FILTER TESTS FAILED:', err);
  process.exitCode = 1;
});
