import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Cart,
  Category,
  Notification,
  Order,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import cartRoutes from '../routes/cart.routes.js';
import categoryRoutes from '../routes/category.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import uploadRoutes from '../routes/upload.routes.js';

function resolveIsolatedTestMongoUri(dbName: string): string {
  const baseUri = process.env.MONGO_URI?.trim() || 'mongodb://127.0.0.1:27017/localhub';
  if (baseUri.startsWith('mongodb+srv://')) {
    return `mongodb://127.0.0.1:27017/${dbName}`;
  }
  try {
    const u = new URL(baseUri);
    u.pathname = `/${dbName}`;
    return u.toString();
  } catch {
    return `mongodb://127.0.0.1:27017/${dbName}`;
  }
}

// Valid 1x1 PNG binary data URL (passes magic-byte PNG signature validation)
const VALID_1X1_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function runSuperAdminCatalogTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_catalog_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Cart.init(),
      Order.init(),
      Notification.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/categories', categoryRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/cart', cartRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/upload', uploadRoutes);

    server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
      token?: string,
      payload?: any
    ) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const body = await res.json().catch(() => ({}));
      return { status: res.status, body };
    };

    const passwordHash = await bcrypt.hash('TestPass#2026!', 10);
    const signToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion ?? 0 },
        getJwtSecret(),
        { expiresIn: '2h' }
      );

    const [superAdmin, standardAdmin, customer, merchantOne, merchantTwo] = await User.create([
      {
        name: 'Catalog SuperAdmin',
        email: `superadmin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
      },
      {
        name: 'Standard Admin',
        email: `admin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'admin',
        status: 'active',
      },
      {
        name: 'Buyer Ananya',
        email: `ananya.${runId}@localhub.test`,
        phone: '9876501111',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Artisan Merchant One',
        email: `merchant1.${runId}@localhub.test`,
        phone: '9876502222',
        password: passwordHash,
        role: 'owner',
        status: 'active',
      },
      {
        name: 'Bakery Merchant Two',
        email: `merchant2.${runId}@localhub.test`,
        phone: '9876503333',
        password: passwordHash,
        role: 'owner',
        status: 'active',
      },
    ]);

    const saToken = signToken(superAdmin);
    const adminToken = signToken(standardAdmin);
    const customerToken = signToken(customer);
    const merch1Token = signToken(merchantOne);
    const merch2Token = signToken(merchantTwo);

    const [catSpices, catBakery, catReplacement] = await Category.create([
      {
        name: `Spices ${runId}`,
        slug: `spices-${runId}`,
        description: 'Whole organic spices and masalas',
        icon: 'Sparkles',
        isActive: true,
      },
      {
        name: `Bakery ${runId}`,
        slug: `bakery-${runId}`,
        description: 'Artisanal sourdough and pastries',
        icon: 'Cake',
        isActive: true,
      },
      {
        name: `Gourmet Staples ${runId}`,
        slug: `gourmet-staples-${runId}`,
        description: 'Active replacement pantry category',
        icon: 'Store',
        isActive: true,
      },
    ]);

    const [biz1, biz2] = await Business.create([
      {
        owner: String(merchantOne._id),
        name: `Nilgiri Spice Emporium ${runId}`,
        slug: `nilgiri-spices-${runId}`,
        category: catSpices.name,
        phone: '9800001111',
        address: '12 Hill Road',
        city: 'Kochi',
        state: 'Kerala',
        postalCode: '682001',
        country: 'India',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
      },
      {
        owner: String(merchantTwo._id),
        name: `Crumb Craft Bakery ${runId}`,
        slug: `crumb-bakery-${runId}`,
        category: catBakery.name,
        phone: '9800002222',
        address: '45 Rose Lane',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
      },
    ]);

    const [prodPepper, prodCardamom, prodBread, prodTemporary] = await Product.create([
      {
        business: String(biz1._id),
        name: `Malabar Black Pepper ${runId}`,
        sku: `PEP-${runId}`,
        category: catSpices.name,
        categoryId: String(catSpices._id),
        price: 420,
        discountPrice: 380,
        stock: 25,
        lowStockThreshold: 5,
        trackInventory: true,
        isAvailable: true,
      },
      {
        business: String(biz1._id),
        name: `Green Cardamom Pods ${runId}`,
        sku: `CAR-${runId}`,
        category: catSpices.name,
        categoryId: String(catSpices._id),
        price: 950,
        stock: 3,
        lowStockThreshold: 5,
        trackInventory: true,
        isAvailable: true,
      },
      {
        business: String(biz2._id),
        name: `Sourdough Country Loaf ${runId}`,
        sku: `LOAF-${runId}`,
        category: catBakery.name,
        categoryId: String(catBakery._id),
        price: 280,
        stock: 0,
        lowStockThreshold: 5,
        trackInventory: true,
        isAvailable: true,
      },
      {
        business: String(biz2._id),
        name: `Unpurchased Promo Cookie ${runId}`,
        sku: `COOK-${runId}`,
        category: catBakery.name,
        categoryId: String(catBakery._id),
        price: 150,
        stock: 15,
        lowStockThreshold: 5,
        trackInventory: true,
        isAvailable: true,
      },
    ]);

    // Historical Order referencing prodPepper (used for archival + historical preservation checks)
    const histOrder = await Order.create({
      orderNumber: `ORD-HIST-${runId}`,
      customer: String(customer._id),
      customerName: customer.name,
      customerEmail: customer.email,
      business: String(biz1._id),
      businessName: biz1.name,
      items: [
        {
          product: String(prodPepper._id),
          name: prodPepper.name,
          price: 380,
          quantity: 2,
        },
      ],
      subtotal: 760,
      deliveryFee: 0,
      totalAmount: 760,
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
    });

    // -------------------------------------------------------------
    // 1. Unauthorized Admin API Access
    // -------------------------------------------------------------
    assert.equal((await requestJson('/admin/superadmin/products')).status, 401);
    assert.equal((await requestJson('/admin/superadmin/categories')).status, 401);
    assert.equal(
      (await requestJson('/admin/superadmin/categories/upload-image', 'POST', undefined, { image: VALID_1X1_PNG_BASE64 })).status,
      401
    );

    for (const nonSaToken of [adminToken, customerToken, merch1Token]) {
      assert.equal((await requestJson('/admin/superadmin/products', 'GET', nonSaToken)).status, 403);
      assert.equal((await requestJson('/admin/superadmin/categories', 'GET', nonSaToken)).status, 403);
      assert.equal(
        (await requestJson(`/admin/superadmin/products/${prodPepper._id}/moderate`, 'POST', nonSaToken, { action: 'hide', reason: 'Bad' })).status,
        403
      );
      assert.equal(
        (await requestJson('/admin/superadmin/categories', 'POST', nonSaToken, { name: 'Forbidden Cat' })).status,
        403
      );
    }
    console.log('PASS [1]: Unauthorized SuperAdmin product/category/upload requests blocked cleanly');

    // -------------------------------------------------------------
    // 2. Product Listing, Search, Filters, Sorting & Pagination
    // -------------------------------------------------------------
    const listPage1 = await requestJson(
      '/admin/superadmin/products?limit=2&page=1&sortBy=price&sortOrder=desc',
      'GET',
      saToken
    );
    assert.equal(listPage1.status, 200);
    assert.equal(listPage1.body.data.products.length, 2);
    assert.equal(listPage1.body.data.pagination.total, 4);
    assert.equal(listPage1.body.data.pagination.totalPages, 2);
    assert.equal(listPage1.body.data.summary.lowStock, 1);
    assert.equal(listPage1.body.data.summary.outOfStock, 1);
    assert.equal(String(listPage1.body.data.products[0]._id), String(prodCardamom._id));
    assert.equal(JSON.stringify(listPage1.body).includes('skuKeys'), false);

    const searchByMerchant = await requestJson(
      `/admin/superadmin/products?q=${encodeURIComponent('Crumb Craft')}`,
      'GET',
      saToken
    );
    assert.equal(searchByMerchant.status, 200);
    assert.equal(searchByMerchant.body.data.products.length, 2);

    const filterLowStock = await requestJson(
      '/admin/superadmin/products?stockStatus=low_stock',
      'GET',
      saToken
    );
    assert.equal(filterLowStock.status, 200);
    assert.equal(filterLowStock.body.data.products.length, 1);
    assert.equal(String(filterLowStock.body.data.products[0]._id), String(prodCardamom._id));
    console.log('PASS [2]: Product search, filters, sorting, pagination & safe serialization verified');

    // -------------------------------------------------------------
    // 3. Product Editing, Validation, Mass-Assignment & Ownership Protection
    // -------------------------------------------------------------
    const ownershipTamper = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}`,
      'PATCH',
      saToken,
      { businessId: String(biz2._id), name: 'Hijacked Item' }
    );
    assert.equal(ownershipTamper.status, 403);

    const modFieldTamper = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}`,
      'PATCH',
      saToken,
      { moderationStatus: 'hidden' }
    );
    assert.equal(modFieldTamper.status, 403);

    const invalidPriceEdit = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}`,
      'PATCH',
      saToken,
      { price: -50 }
    );
    assert.equal(invalidPriceEdit.status, 400);

    const validEdit = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}`,
      'PATCH',
      saToken,
      {
        price: 899,
        discountPrice: 799,
        stock: 18,
        editReason: 'Verified harvest weight pricing',
      }
    );
    assert.equal(validEdit.status, 200);
    assert.equal(validEdit.body.data.price, 899);
    assert.equal(validEdit.body.data.discountPrice, 799);
    assert.equal(validEdit.body.data.stock, 18);
    assert.equal(validEdit.body.data.business._id, String(biz1._id));

    // Stale expectedUpdatedAt rejected with 409
    const staleEdit = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}`,
      'PATCH',
      saToken,
      { price: 850, expectedUpdatedAt: new Date(Date.now() - 86400000).toISOString() }
    );
    assert.equal(staleEdit.status, 409);
    console.log('PASS [3]: Protected ownership checks, field validation & optimistic concurrency verified');

    // -------------------------------------------------------------
    // 4. Product Moderation, Merchant Bypass Prevention & Visibility/Cart Checks
    // -------------------------------------------------------------
    // Hiding requires reason
    assert.equal(
      (await requestJson(`/admin/superadmin/products/${prodCardamom._id}/moderate`, 'POST', saToken, { action: 'hide', reason: 'no' })).status,
      400
    );

    const hideRes = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}/moderate`,
      'POST',
      saToken,
      { action: 'hide', reason: 'Misleading organic claim pending certification' }
    );
    assert.equal(hideRes.status, 200);
    assert.equal(hideRes.body.data.moderationStatus, 'hidden');
    assert.equal(hideRes.body.data.isAvailable, false);
    assert.equal(hideRes.body.data.lifecycleStatus, 'hidden');

    // Duplicate hide rejected with 409
    assert.equal(
      (await requestJson(`/admin/superadmin/products/${prodCardamom._id}/moderate`, 'POST', saToken, { action: 'hide', reason: 'Duplicate hide' })).status,
      409
    );

    // Hidden product invisible across customer endpoints
    const publicSearchHidden = await requestJson('/products?inStock=all');
    assert.equal(
      publicSearchHidden.body.data.some((p: any) => String(p._id) === String(prodCardamom._id)),
      false
    );
    assert.equal((await requestJson(`/products/${prodCardamom._id}`)).status, 404);
    const bizProductsPub = await requestJson(`/products/business/${biz1._id}`);
    assert.equal(
      bizProductsPub.body.data.some((p: any) => String(p._id) === String(prodCardamom._id)),
      false
    );

    // Cart & checkout reject hidden product
    const cartHiddenAdd = await requestJson('/cart/items', 'POST', customerToken, {
      productId: String(prodCardamom._id),
      quantity: 1,
    });
    assert.equal(cartHiddenAdd.status, 400);

    // Merchant CANNOT bypass moderation via PATCH /:id/status or PUT /:id
    const bypassToggle = await requestJson(
      `/products/${prodCardamom._id}/status`,
      'PATCH',
      merch1Token,
      { isAvailable: true }
    );
    assert.equal(bypassToggle.status, 403);
    assert.equal(bypassToggle.body.code, 'PRODUCT_MODERATED_BY_ADMIN');

    const bypassPut = await requestJson(
      `/products/${prodCardamom._id}`,
      'PUT',
      merch1Token,
      { isAvailable: true }
    );
    assert.equal(bypassPut.status, 403);
    assert.equal(bypassPut.body.code, 'PRODUCT_MODERATED_BY_ADMIN');

    // Merchant API reflects clear moderation status & reason
    const merchList = await requestJson('/products/merchant', 'GET', merch1Token);
    assert.equal(merchList.status, 200);
    const hiddenRowForMerch = merchList.body.data.find(
      (p: any) => String(p._id) === String(prodCardamom._id)
    );
    assert.equal(hiddenRowForMerch.moderationStatus, 'hidden');
    assert.equal(
      hiddenRowForMerch.moderationReason,
      'Misleading organic claim pending certification'
    );

    // SuperAdmin restores product with reason
    const restoreRes = await requestJson(
      `/admin/superadmin/products/${prodCardamom._id}/moderate`,
      'POST',
      saToken,
      { action: 'restore', reason: 'Organic certificate submitted and verified' }
    );
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.body.data.moderationStatus, 'approved');
    assert.equal(restoreRes.body.data.isAvailable, true);
    assert.equal((await requestJson(`/products/${prodCardamom._id}`)).status, 200);
    console.log('PASS [4]: Product moderation, merchant bypass blocks, visibility & restoration verified');

    // -------------------------------------------------------------
    // 5. Safe Archival / Deletion & Historical Order Preservation
    // -------------------------------------------------------------
    // Product with historical order cannot be permanently deleted (409)
    const permOrderBlocked = await requestJson(
      `/admin/superadmin/products/${prodPepper._id}?mode=permanent`,
      'DELETE',
      saToken,
      { mode: 'permanent' }
    );
    assert.equal(permOrderBlocked.status, 409);

    // Safe archival preserves historical order item details completely intact
    const archivePepper = await requestJson(
      `/admin/superadmin/products/${prodPepper._id}`,
      'DELETE',
      saToken,
      { mode: 'archive', reason: 'Discontinued batch removed safely' }
    );
    assert.equal(archivePepper.status, 200);
    assert.equal(archivePepper.body.data.archived, true);
    assert.equal(archivePepper.body.data.preservedOrdersCount, 1);

    const preservedHistOrder = await Order.findById(histOrder._id);
    assert.ok(preservedHistOrder);
    assert.equal(preservedHistOrder?.totalAmount, 760);
    assert.equal(preservedHistOrder?.items[0].name, prodPepper.name);
    assert.equal(preservedHistOrder?.items[0].price, 380);
    assert.equal((await requestJson(`/products/${prodPepper._id}`)).status, 404);

    // Merchant cannot restore admin-archived moderated product either
    const merchRestoreArchived = await requestJson(
      `/products/${prodPepper._id}/status`,
      'PATCH',
      merch1Token,
      { restore: true }
    );
    assert.equal(merchRestoreArchived.status, 403);

    // Unreferenced product CAN be permanently deleted when requested
    const permDeleteUnreferenced = await requestJson(
      `/admin/superadmin/products/${prodTemporary._id}?mode=permanent`,
      'DELETE',
      saToken,
      { mode: 'permanent', reason: 'Duplicate test listing' }
    );
    assert.equal(permDeleteUnreferenced.status, 200);
    assert.equal(permDeleteUnreferenced.body.data.deleted, true);
    assert.equal(await Product.findById(prodTemporary._id), null);
    console.log('PASS [5]: Order-referenced product protected & historical orders preserved');

    // -------------------------------------------------------------
    // 6. Category Management, Image Uploads, Normalized Duplicates & Deactivation Behavior
    // -------------------------------------------------------------
    // Invalid forged PNG binary rejected
    const badUpload = await requestJson(
      '/admin/superadmin/categories/upload-image',
      'POST',
      saToken,
      { image: 'data:image/png;base64,Tm90QVBOZ0hlYWRlcg==' }
    );
    assert.equal(badUpload.status, 400);

    // Valid PNG magic-bytes upload accepted
    const goodUpload = await requestJson(
      '/admin/superadmin/categories/upload-image',
      'POST',
      saToken,
      { image: VALID_1X1_PNG_BASE64 }
    );
    assert.equal(goodUpload.status, 200);
    const uploadedUrl = String(goodUpload.body.data.url || '');
    assert.ok(
      uploadedUrl.startsWith('data:image/png;base64,') || uploadedUrl.startsWith('https://'),
      `Expected valid data URL or HTTPS image URL, got ${uploadedUrl}`
    );

    // Create new category with uploaded image
    const createCatRes = await requestJson(
      '/admin/superadmin/categories',
      'POST',
      saToken,
      {
        name: `Herbal Teas ${runId}`,
        description: 'Infusions & wellness leaves',
        icon: 'Sparkles',
        image: goodUpload.body.data.url,
      }
    );
    assert.equal(createCatRes.status, 201);
    const createdCatId = String(createCatRes.body.data._id);

    // Normalized duplicate prevented (extra spaces & casing)
    const dupCatRes = await requestJson(
      '/admin/superadmin/categories',
      'POST',
      saToken,
      { name: `  herbal   teas   ${runId} ` }
    );
    assert.equal(dupCatRes.status, 409);

    // Rename category -> propagates cleanly across products & stores
    const renameCatRes = await requestJson(
      `/admin/superadmin/categories/${catSpices._id}`,
      'PATCH',
      saToken,
      { name: `Organic Spices ${runId}` }
    );
    assert.equal(renameCatRes.status, 200);
    const reloadedCardamom = await Product.findById(prodCardamom._id);
    assert.equal(reloadedCardamom?.category, `Organic Spices ${runId}`);

    // Associated products visible in SuperAdmin Category detail
    const catDetail = await requestJson(
      `/admin/superadmin/categories/${catSpices._id}`,
      'GET',
      saToken
    );
    assert.equal(catDetail.status, 200);
    assert.ok(catDetail.body.data.products.items.some((p: any) => String(p._id) === String(prodCardamom._id)));

    // Deactivate category -> hides products from customer catalog & blocks new product creation & purchases!
    const deactCat = await requestJson(
      `/admin/superadmin/categories/${catSpices._id}/toggle`,
      'POST',
      saToken,
      { isActive: false, reason: 'Seasonal taxonomy hold' }
    );
    assert.equal(deactCat.status, 200);
    assert.equal(deactCat.body.data.category.isActive, false);

    // Customer discovery, detail, cart, and checkout reject products in inactive category
    assert.equal((await requestJson(`/products/${prodCardamom._id}`)).status, 404);
    const catProductsEndpoint = await requestJson(`/categories/${catSpices.slug}/products`);
    assert.equal(catProductsEndpoint.status, 404);

    const addInactiveCatCart = await requestJson('/cart/items', 'POST', customerToken, {
      productId: String(prodCardamom._id),
      quantity: 1,
    });
    assert.equal(addInactiveCatCart.status, 400);
    assert.equal(addInactiveCatCart.body.code, 'CATEGORY_INACTIVE');

    const checkoutInactiveCat = await requestJson('/orders', 'POST', customerToken, {
      businessId: String(biz1._id),
      items: [{ productId: String(prodCardamom._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(checkoutInactiveCat.status, 400);

    // Inactive category cannot be selected when merchant creates a new product
    const merchCreateInactiveCat = await requestJson('/products', 'POST', merch1Token, {
      businessId: String(biz1._id),
      name: `Cinnamon Bark ${runId}`,
      sku: `CINN-${runId}`,
      price: 220,
      stock: 10,
      categoryId: String(catSpices._id),
    });
    assert.equal(merchCreateInactiveCat.status, 400);

    // Merchant product list displays categoryIsInactive: true cleanly
    const merchListInact = await requestJson('/products/merchant', 'GET', merch1Token);
    const cardamomMerchRow = merchListInact.body.data.find(
      (p: any) => String(p._id) === String(prodCardamom._id)
    );
    assert.equal(cardamomMerchRow.categoryIsInactive, true);

    // Reactivate category restores customer visibility & checkout eligibility!
    const reactCat = await requestJson(
      `/admin/superadmin/categories/${catSpices._id}/toggle`,
      'POST',
      saToken,
      { isActive: true }
    );
    assert.equal(reactCat.status, 200);
    assert.equal((await requestJson(`/products/${prodCardamom._id}`)).status, 200);
    console.log('PASS [6]: Category image upload, normalized duplicate blocks & inactive category rules verified');

    // -------------------------------------------------------------
    // 7. Category Deletion Protection & Safe Reassignment + Audit Log Check
    // -------------------------------------------------------------
    // Cannot delete category referenced by products/stores without reassignment
    const blockedCatDelete = await requestJson(
      `/admin/superadmin/categories/${catSpices._id}`,
      'DELETE',
      saToken
    );
    assert.equal(blockedCatDelete.status, 400);
    assert.equal(blockedCatDelete.body.code, 'CATEGORY_IN_USE');

    // Also cannot delete legacy endpoint /categories/:id while products exist!
    const legacyBlockedDelete = await requestJson(`/categories/${catSpices._id}`, 'DELETE', adminToken);
    assert.equal(legacyBlockedDelete.status, 400);

    // Safe deletion WITH active reassignment target migrates products & stores atomically!
    const safeReassignDelete = await requestJson(
      `/admin/superadmin/categories/${catSpices._id}?reassignToCategoryId=${catReplacement._id}`,
      'DELETE',
      saToken,
      { reassignToCategoryId: String(catReplacement._id) }
    );
    assert.equal(safeReassignDelete.status, 200);
    assert.equal(safeReassignDelete.body.data.reassignedProductsCount, 2); // prodCardamom + archived prodPepper

    const cardamomAfterReassign = await Product.findById(prodCardamom._id);
    assert.equal(String(cardamomAfterReassign?.categoryId), String(catReplacement._id));
    assert.equal(cardamomAfterReassign?.category, catReplacement.name);

    const biz1AfterReassign = await Business.findById(biz1._id);
    assert.equal(biz1AfterReassign?.category, catReplacement.name);

    // Unreferenced category can be deleted directly
    const cleanCatDelete = await requestJson(
      `/admin/superadmin/categories/${createdCatId}`,
      'DELETE',
      saToken
    );
    assert.equal(cleanCatDelete.status, 200);

    // AuditLog verification
    const auditActions = await AuditLog.distinct('action', {
      targetType: { $in: ['product', 'category'] },
    });
    for (const expectedAction of [
      'superadmin.product.update',
      'superadmin.product.hide',
      'superadmin.product.restore',
      'superadmin.product.archive',
      'superadmin.category.create',
      'superadmin.category.update',
      'superadmin.category.toggle',
      'superadmin.category.delete_with_reassignment',
    ]) {
      assert.ok(auditActions.includes(expectedAction), `Missing AuditLog action ${expectedAction}`);
    }

    console.log('PASS [7]: Category deletion protection, safe reassignment & AuditLog recording verified');
    console.log('\nALL PHASE 8 TASK 4 SUPERADMIN PRODUCTS & CATEGORIES TESTS PASSED CLEANLY.');
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
  }
}

runSuperAdminCatalogTests().catch((err) => {
  console.error('SUPERADMIN PRODUCTS & CATEGORIES TESTS FAILED:', err);
  process.exitCode = 1;
});
