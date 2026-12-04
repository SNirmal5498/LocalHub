import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  InventoryMovement,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import inventoryRoutes from '../routes/inventory.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import uploadRoutes from '../routes/upload.routes.js';

const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN9sAAAAASUVORK5CYII=';

async function runSkuVariantTests() {
  const runId = `SKU-VAR-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Product.init();
    await Business.init();
    await Order.init();
    await InventoryMovement.init();

    // Verify DB-level partial unique index on skuKeys exists
    const indexes = await Product.collection.indexes();
    const skuUniqueIdx = indexes.find((idx: any) => idx.name === 'unique_active_sku_keys');
    assert.ok(skuUniqueIdx, 'unique_active_sku_keys index must exist on products collection');
    assert.equal(skuUniqueIdx.unique, true, 'unique_active_sku_keys index must be unique');

    const makeToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );

    const [ownerA, ownerB, pendingOwner, cust1, cust2] = await Promise.all([
      User.create({
        name: 'SKU Merchant A',
        email: `${runId.toLowerCase()}-owner-a@example.com`,
        phone: '9200000001',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'SKU Merchant B',
        email: `${runId.toLowerCase()}-owner-b@example.com`,
        phone: '9200000002',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Pending Store Applicant',
        email: `${runId.toLowerCase()}-pending@example.com`,
        phone: '9200000003',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'SKU Buyer 1',
        email: `${runId.toLowerCase()}-cust1@example.com`,
        phone: '9200000004',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'SKU Buyer 2',
        email: `${runId.toLowerCase()}-cust2@example.com`,
        phone: '9200000005',
        password: 'hashed-password',
        role: 'customer',
      }),
    ]);
    createdIds.users.push(
      String(ownerA._id),
      String(ownerB._id),
      String(pendingOwner._id),
      String(cust1._id),
      String(cust2._id)
    );

    const [bizA, bizB, bizPending] = await Promise.all([
      Business.create({
        name: `${runId} Urban Loom`,
        slug: `${runId.toLowerCase()}-urban-loom`,
        owner: String(ownerA._id),
        category: 'Electronics & Accessories',
        address: '101 Residency Rd',
        city: 'Bengaluru',
        state: 'KA',
        phone: '9200000001',
        status: 'active',
        isActive: true,
        isDeleted: false,
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        name: `${runId} Neighbor Goods`,
        slug: `${runId.toLowerCase()}-neighbor-goods`,
        owner: String(ownerB._id),
        category: 'Grocery',
        address: '202 Church St',
        city: 'Bengaluru',
        state: 'KA',
        phone: '9200000002',
        status: 'active',
        isActive: true,
        isDeleted: false,
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        name: `${runId} Unapproved Shop`,
        slug: `${runId.toLowerCase()}-unapproved`,
        owner: String(pendingOwner._id),
        category: 'Retail',
        address: '303 MG Rd',
        city: 'Bengaluru',
        state: 'KA',
        phone: '9200000003',
        status: 'pending',
        isActive: false,
        isDeleted: false,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id), String(bizPending._id));

    const tokenA = makeToken(ownerA);
    const tokenB = makeToken(ownerB);
    const pendingToken = makeToken(pendingOwner);
    const cust1Token = makeToken(cust1);
    const cust2Token = makeToken(cust2);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/products', productRoutes);
    app.use('/api/inventory', inventoryRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/upload', uploadRoutes);

    server = app.listen(0);
    await new Promise<void>(resolve => server!.once('listening', () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const baseUrl = `http://127.0.0.1:${address.port}/api`;

    const requestJson = async (path: string, method = 'GET', token?: string, body?: any) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const json = await res.json().catch(() => ({}));
      if (path === '/products' && method === 'POST' && json?.data?._id) {
        createdIds.products.push(String(json.data._id));
      }
      if (path === '/orders' && method === 'POST' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // 1. Standalone product with whitespace/lowercase SKU normalized cleanly & unique
    const standaloneRes = await requestJson('/products', 'POST', tokenA, {
      businessId: String(bizA._id),
      name: `${runId} Cotton Tote`,
      category: 'Clothing & Apparel',
      price: 499,
      discountPrice: 399,
      stock: 12,
      sku: `  ${runId.toLowerCase()}  tote 01 `,
    });
    assert.equal(standaloneRes.status, 201);
    const tote = standaloneRes.body.data;
    assert.equal(tote.sku, `${runId}-TOTE-01`);
    assert.equal(tote.skuKeys, undefined, 'Internal skuKeys array must not leak in API responses');

    // Reject invalid SKU characters
    const badCharsRes = await requestJson('/products', 'POST', tokenA, {
      businessId: String(bizA._id),
      name: `${runId} Bad Char Item`,
      price: 199,
      stock: 5,
      sku: `${runId}@BAD#SKU`,
    });
    assert.equal(badCharsRes.status, 400);

    // 2. Reject duplicate SKU across standalone products, variants, case/whitespace variants, and DB level
    const conflictStandaloneRes = await requestJson('/products', 'POST', tokenB, {
      businessId: String(bizB._id),
      name: `${runId} Conflicting Bag`,
      price: 550,
      stock: 4,
      sku: `${runId.toLowerCase()}-tote-01`,
    });
    assert.equal(conflictStandaloneRes.status, 400);
    assert.match(conflictStandaloneRes.body.message, /already assigned/i);

    // Raw DB-level uniqueness check (bypassing app service to test unique_active_sku_keys directly)
    await assert.rejects(
      async () => {
        await Product.create({
          business: String(bizB._id),
          name: `${runId} Direct DB Dup`,
          price: 100,
          stock: 1,
          sku: `${runId}-TOTE-01`,
        });
      },
      (err: any) => err?.code === 11000
    );

    // 3. Create multi-attribute Electronics product (Storage + Colour) with variant SKUs & validated image
    const uploadVarImgRes = await requestJson('/upload/product', 'POST', tokenA, {
      image: VALID_PNG_DATA_URL,
      businessId: String(bizA._id),
    });
    assert.equal(uploadVarImgRes.status, 200);
    const uploadedVariantImgUrl = uploadVarImgRes.body.data.url;
    assert.ok(uploadedVariantImgUrl);

    const phoneRes = await requestJson('/products', 'POST', tokenA, {
      businessId: String(bizA._id),
      name: `${runId} LocalPhone X`,
      category: 'Electronics & Accessories',
      images: ['https://example.com/phone-main.jpg'],
      variants: [
        {
          options: { Storage: '128GB', Colour: 'Midnight' },
          sku: `${runId} phn 128 mid`,
          price: 29999,
          discountPrice: 27999,
          stock: 5,
          images: [uploadedVariantImgUrl, 'https://example.com/phone-midnight.jpg'],
        },
        {
          options: { Storage: '256GB', Colour: 'Silver' },
          sku: `${runId}-PHN-256-SLV`,
          price: 34999,
          stock: 3,
          images: ['https://example.com/phone-silver.jpg'],
        },
      ],
    });
    assert.equal(phoneRes.status, 201);
    const phone = phoneRes.body.data;
    assert.equal(phone.hasVariants, true);
    assert.deepEqual(phone.variantAttributes, ['Storage', 'Colour']);
    assert.equal(phone.stock, 8, 'Product stock must aggregate active variant stocks cleanly (5 + 3)');
    assert.equal(phone.variants[0].sku, `${runId}-PHN-128-MID`);
    assert.equal(phone.variants[0].images.length, 2);

    // Reject variant conflicting with existing standalone product SKU across store boundaries
    const crossConflictVariant = await requestJson(`/products/${phone._id}/variants`, 'POST', tokenB, {
      options: { Weight: '1kg' },
      sku: `${runId}-TOTE-01`,
      price: 200,
      stock: 5,
    });
    assert.equal(crossConflictVariant.status, 403, 'Other merchant blocked by ownership RBAC first');

    const ownCrossConflictVariant = await requestJson(`/products/${phone._id}/variants`, 'POST', tokenA, {
      options: { Storage: '512GB', Colour: 'Gold' },
      sku: ` ${runId.toLowerCase()} tote 01 `,
      price: 39999,
      stock: 2,
    });
    assert.equal(ownCrossConflictVariant.status, 400);
    assert.match(ownCrossConflictVariant.body.message, /already assigned/i);

    // 4. Reject unsafe / secret variant media URLs or > 6 variant images
    const secretVariantImg = await requestJson(`/products/${phone._id}/variants`, 'POST', tokenA, {
      options: { Storage: '512GB', Colour: 'Gold' },
      sku: `${runId}-PHN-512-GLD`,
      price: 39999,
      stock: 2,
      images: ['https://example.com/api/businesses/123/documents/secret-id'],
    });
    assert.equal(secretVariantImg.status, 400);
    assert.match(secretVariantImg.body.message, /Private verification document URLs/i);

    const jsVariantImg = await requestJson(`/products/${phone._id}/variants`, 'POST', tokenA, {
      options: { Storage: '512GB', Colour: 'Gold' },
      sku: `${runId}-PHN-512-GLD`,
      price: 39999,
      stock: 2,
      images: ['javascript:alert(1)'],
    });
    assert.equal(jsVariantImg.status, 400);

    // 5. Generate attribute combinations cleanly (cap + skipExisting preservation)
    const excessiveGen = await requestJson(`/products/${phone._id}/variants/generate`, 'POST', tokenA, {
      attributes: [
        { name: 'Storage', values: ['64', '128', '256', '512', '1TB', '2TB'] },
        { name: 'Colour', values: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I'] },
      ],
      defaultPrice: 30000,
      defaultStock: 5,
    });
    assert.equal(excessiveGen.status, 400);
    assert.match(excessiveGen.body.message, /maximum of 50/i);

    const genRes = await requestJson(`/products/${phone._id}/variants/generate`, 'POST', tokenA, {
      attributes: [
        { name: 'Storage', values: ['128GB', '256GB'] },
        { name: 'Colour', values: ['Midnight', 'Silver'] },
      ],
      defaultPrice: 31999,
      defaultDiscountPrice: 29999,
      defaultStock: 4,
      skuPrefix: `${runId} GEN`,
    });
    assert.equal(genRes.status, 201);
    assert.equal(genRes.body.createdCount, 2, 'Should generate only the 2 missing combinations');
    assert.equal(genRes.body.skippedCount, 2, 'Should preserve the 2 existing combinations cleanly');
    const generatedPhone = genRes.body.data;
    assert.equal(generatedPhone.variants.length, 4);
    assert.equal(generatedPhone.stock, 5 + 3 + 4 + 4);
    // Original SKU on first variant must NEVER be overwritten or regenerated
    const mid128 = generatedPhone.variants.find((v: any) => v.options.Storage === '128GB' && v.options.Colour === 'Midnight');
    assert.equal(mid128.sku, `${runId}-PHN-128-MID`);

    // 6. Safe SKU editing & preservation when updating price/stock without resending SKU
    const slv256 = generatedPhone.variants.find((v: any) => v.options.Storage === '256GB' && v.options.Colour === 'Silver');
    const partialPriceUpdate = await requestJson(
      `/products/${phone._id}/variants/${slv256._id}`,
      'PUT',
      tokenA,
      { price: 33999, discountPrice: 31499 }
    );
    assert.equal(partialPriceUpdate.status, 200);
    assert.equal(
      partialPriceUpdate.body.variant.sku,
      `${runId}-PHN-256-SLV`,
      'Partial variant edit omitting SKU must keep existing SKU intact'
    );

    // Reject clearing an assigned variant SKU or product SKU to empty
    const clearVariantSkuRes = await requestJson(
      `/products/${phone._id}/variants/${slv256._id}`,
      'PUT',
      tokenA,
      { sku: '   ' }
    );
    assert.equal(clearVariantSkuRes.status, 400);

    // Reject updating SKU to a conflicting SKU
    const conflictEditSkuRes = await requestJson(
      `/products/${phone._id}/variants/${slv256._id}`,
      'PUT',
      tokenA,
      { sku: `${runId}-PHN-128-MID` }
    );
    assert.equal(conflictEditSkuRes.status, 400);

    // Valid safe SKU edit succeeds with normalized value
    const renameSkuRes = await requestJson(
      `/products/${phone._id}/variants/${slv256._id}`,
      'PUT',
      tokenA,
      { sku: `${runId} phn 256 slv v2` }
    );
    assert.equal(renameSkuRes.status, 200);
    assert.equal(renameSkuRes.body.variant.sku, `${runId}-PHN-256-SLV-V2`);

    // Old SKU is now free to assign safely without phantom ghost conflict
    const reuseFreedSkuRes = await requestJson(
      `/products/${phone._id}/variants/${slv256._id}`,
      'PUT',
      tokenA,
      { sku: `${runId}-PHN-256-SLV` }
    );
    assert.equal(reuseFreedSkuRes.status, 200);

    // 7. Inventory ledger integration: adjust exact variant stock via Inventory API + verify ledger SKU
    const invAdjRes = await requestJson(`/inventory/${phone._id}/adjust`, 'PATCH', tokenA, {
      variantId: mid128._id,
      action: 'add',
      quantity: 2,
      reason: 'Restocked Midnight batch',
    });
    assert.equal(invAdjRes.status, 200);
    const invHistRes = await requestJson(`/inventory/history?businessId=${bizA._id}&productId=${phone._id}`, 'GET', tokenA);
    assert.equal(invHistRes.status, 200);
    const adjMovement = invHistRes.body.data.find((m: any) => m.reason === 'Restocked Midnight batch');
    assert.ok(adjMovement);
    assert.equal(adjMovement.sku, `${runId}-PHN-128-MID`);
    assert.equal(adjMovement.newStock, 7);

    // 8. Checkout & immutable Order snapshot (standalone SKU + variant SKU, price integrity, variant stock deduction & cancellation restock)
    const orderRes = await requestJson('/orders', 'POST', cust1Token, {
      businessId: String(bizA._id),
      items: [
        { productId: phone._id, variantId: mid128._id, quantity: 2, price: 1 }, // discountPrice = 27999
        { productId: tote._id, quantity: 1, price: 1 }, // discountPrice = 399
      ],
      deliveryType: 'pickup',
      phone: '9200000004',
    });
    assert.equal(orderRes.status, 201);
    const createdOrder = orderRes.body.data;
    assert.equal(createdOrder.totalAmount, 27999 * 2 + 399);

    const orderPhoneItem = createdOrder.items.find((i: any) => i.variantId === mid128._id);
    assert.equal(orderPhoneItem.variantSku, `${runId}-PHN-128-MID`);
    assert.equal(orderPhoneItem.sku, `${runId}-PHN-128-MID`);
    assert.equal(orderPhoneItem.price, 27999);
    assert.equal(orderPhoneItem.image, uploadedVariantImgUrl);

    const orderToteItem = createdOrder.items.find((i: any) => i.product === tote._id);
    assert.equal(orderToteItem.sku, `${runId}-TOTE-01`);
    assert.equal(orderToteItem.variantSku, '');
    assert.equal(orderToteItem.price, 399);

    // Check variant stock decreased from 7 -> 5
    const phoneAfterOrder = await Product.findById(phone._id).lean();
    assert.equal(phoneAfterOrder!.variants.find((v: any) => v._id === mid128._id).stock, 5);

    // Customer cancels order -> exact stock restored cleanly + historical snapshot remains intact
    const cancelRes = await requestJson(`/orders/${createdOrder._id}/cancel`, 'POST', cust1Token, {
      reason: 'Changed mind',
    });
    assert.equal(cancelRes.status, 200);
    const phoneAfterCancel = await Product.findById(phone._id).lean();
    assert.equal(phoneAfterCancel!.variants.find((v: any) => v._id === mid128._id).stock, 7);

    // Deactivate & edit variant price/SKU -> historical order snapshot keeps original SKU, price & options
    const deactivateMid = await requestJson(
      `/products/${phone._id}/variants/${mid128._id}/toggle`,
      'PATCH',
      tokenA,
      { isActive: false }
    );
    assert.equal(deactivateMid.status, 200);

    await requestJson(`/products/${phone._id}/variants/${mid128._id}`, 'PUT', tokenA, {
      price: 39999,
      discountPrice: null,
      sku: `${runId}-PHN-128-MID-ARCH`,
    });

    const histOrder = await Order.findById(createdOrder._id).lean();
    const histPhoneItem = histOrder!.items.find((i: any) => i.variantId === mid128._id);
    assert.equal(histPhoneItem!.variantSku, `${runId}-PHN-128-MID`);
    assert.equal(histPhoneItem!.price, 27999);

    // Deactivated variant cannot be purchased on public PDP or checkout
    const pubPhone = await requestJson(`/products/${phone._id}`);
    assert.equal(
      pubPhone.body.data.variants.some((v: any) => v._id === mid128._id),
      false,
      'Public PDP hides inactive variants'
    );
    const orderInactiveRes = await requestJson('/orders', 'POST', cust2Token, {
      businessId: String(bizA._id),
      items: [{ productId: phone._id, variantId: mid128._id, quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9200000005',
    });
    assert.equal(orderInactiveRes.status, 400);

    // 9. RBAC checks: pending business owner / customer / wrong merchant blocked from modifying SKUs or generating combinations
    const custGen = await requestJson(`/products/${phone._id}/variants/generate`, 'POST', cust1Token, {
      attributes: [{ name: 'Size', values: ['S'] }],
      defaultPrice: 100,
    });
    assert.equal(custGen.status, 403);

    const otherGen = await requestJson(`/products/${phone._id}/variants/generate`, 'POST', tokenB, {
      attributes: [{ name: 'Size', values: ['S'] }],
      defaultPrice: 100,
    });
    assert.equal(otherGen.status, 403);

    const pendingCreate = await requestJson('/products', 'POST', pendingToken, {
      businessId: String(bizPending._id),
      name: `${runId} Pending Blocked`,
      price: 100,
      sku: `${runId}-PEND-BLK`,
    });
    assert.equal(pendingCreate.status, 403);

    // 10. Archived/soft-deleted product SKU can be reclaimed cleanly after archival without violating partial unique index
    const archiveToteRes = await requestJson(`/products/${tote._id}`, 'DELETE', tokenA);
    assert.equal(archiveToteRes.status, 200);
    assert.equal(archiveToteRes.body.softDeleted, true);

    const reclaimSkuRes = await requestJson('/products', 'POST', tokenA, {
      businessId: String(bizA._id),
      name: `${runId} Reborn Tote`,
      price: 549,
      stock: 6,
      sku: `${runId}-TOTE-01`,
    });
    assert.equal(
      reclaimSkuRes.status,
      201,
      'Archived product SKU must not block creating a new non-deleted product under partial unique index'
    );

    console.log('ALL SKU AND PRODUCT VARIANTS TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await InventoryMovement.deleteMany({ product: { $in: createdIds.products } });
    await Notification.deleteMany({
      $or: [
        { user: { $in: createdIds.users } },
        { relatedId: { $in: createdIds.orders } },
      ],
    });
    await Order.deleteMany({ _id: { $in: createdIds.orders } });
    await Product.deleteMany({ _id: { $in: createdIds.products } });
    await Business.deleteMany({ _id: { $in: createdIds.businesses } });
    await User.deleteMany({ _id: { $in: createdIds.users } });
    await mongoose.disconnect();
  }
}

runSkuVariantTests().catch(err => {
  console.error('SKU and Variants test suite failed:', err);
  process.exit(1);
});
