import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Notification,
  Order,
  PlatformSetting,
  Product,
  RefreshToken,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import serviceRoutes from '../routes/service.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import {
  canUserAccessPath,
  resolveDefaultHomeForUser,
  resolveSafePostLoginRedirect,
} from '../../src/utils/roleRouting.js';

async function runRoleAccessTests() {
  const runId = `test-access-${Date.now()}`;
  const createdUserIds: string[] = [];
  const createdBusinessIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdAuditIds: string[] = [];

  let server: http.Server | null = null;
  let hadSettingsBefore = true;

  try {
    await connectMongo();
    await RefreshToken.init();
    hadSettingsBefore = Boolean(await PlatformSetting.findOne({ key: 'global' }));

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/services', serviceRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/analytics', analyticsRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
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

    const password = 'AccessTestPass123!';
    const passwordHash = await bcrypt.hash(password, 10);

    const makeUser = async (suffix: string, role: string) => {
      const user = await User.create({
        name: `Access ${suffix}`,
        email: `${runId}-${suffix}@example.com`,
        phone: '+91 9876500000',
        password: passwordHash,
        role,
        status: 'active',
      });
      createdUserIds.push(String(user._id));
      return user;
    };

    const customerUser = await makeUser('customer', 'customer');
    const approvedMerchantUser = await makeUser('merch-approved', 'owner');
    const pendingMerchantUser = await makeUser('merch-pending', 'business_owner');
    const suspendedMerchantUser = await makeUser('merch-suspended', 'owner');
    const noStoreMerchantUser = await makeUser('merch-nostore', 'owner');
    const adminUser = await makeUser('admin', 'admin');
    const superAdminUser = await makeUser('superadmin', 'superadmin');

    const bizActive = await Business.create({
      owner: String(approvedMerchantUser._id),
      name: `${runId} Active Store`,
      slug: `${runId}-active-store`,
      category: 'Grocery',
      phone: '+91 9000010001',
      email: `${runId}-active@example.com`,
      address: '10 Main Rd',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdBusinessIds.push(String(bizActive._id));

    const bizSecondPending = await Business.create({
      owner: String(approvedMerchantUser._id),
      name: `${runId} Second Pending Branch`,
      slug: `${runId}-second-branch`,
      category: 'Grocery',
      phone: '+91 9000010002',
      email: `${runId}-second@example.com`,
      address: '20 Branch Rd',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
      status: 'pending',
    });
    createdBusinessIds.push(String(bizSecondPending._id));

    const bizPending = await Business.create({
      owner: String(pendingMerchantUser._id),
      name: `${runId} Pending Store`,
      slug: `${runId}-pending-store`,
      category: 'Bakery',
      phone: '+91 9000010003',
      email: `${runId}-pending@example.com`,
      address: '30 Bakers Ln',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560003',
      status: 'pending',
    });
    createdBusinessIds.push(String(bizPending._id));

    const bizSuspended = await Business.create({
      owner: String(suspendedMerchantUser._id),
      name: `${runId} Suspended Store`,
      slug: `${runId}-suspended-store`,
      category: 'Electronics',
      phone: '+91 9000010004',
      email: `${runId}-suspended@example.com`,
      address: '40 Market St',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560004',
      status: 'suspended',
      statusReason: 'Compliance verification required',
    });
    createdBusinessIds.push(String(bizSuspended._id));

    const activeProd = await Product.create({
      business: String(bizActive._id),
      name: `${runId} Item`,
      price: 50,
      stock: 5,
      isAvailable: true,
      category: 'General',
    });
    createdProductIds.push(String(activeProd._id));

    // 1. Customer login, dashboard redirect & address management
    const custLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: customerUser.email,
      password,
    });
    assert.equal(custLogin.status, 200);
    assert.equal(resolveDefaultHomeForUser(custLogin.body.data.user), '/customer/orders');

    const custToken = custLogin.body.data.token;
    const custRefresh = custLogin.body.data.refreshToken;
    const addrRes = await requestJson('/auth/profile', 'PUT', custToken, {
      addresses: [
        {
          fullName: 'Access Customer',
          phone: '+91 9876500000',
          houseNumber: '42',
          street: 'Indiranagar 100ft Rd',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560038',
          country: 'India',
          landmark: 'Near Metro',
          addressType: 'Home',
          isDefault: true,
        },
      ],
    });
    assert.equal(addrRes.status, 200);
    assert.equal(addrRes.body.data.addresses.length, 1);
    assert.equal(addrRes.body.data.addresses[0].addressType, 'Home');
    console.log('PASS [1]: Customer login redirect & saved address management work');

    // 2. Approved Merchant login, redirect & multi-business switching
    const merchLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: approvedMerchantUser.email,
      password,
    });
    assert.equal(merchLogin.status, 200);
    assert.equal(merchLogin.body.data.user.ownedBusinessesSummary.count, 2);
    assert.equal(merchLogin.body.data.user.ownedBusinessesSummary.primaryStatus, 'active');
    assert.equal(resolveDefaultHomeForUser(merchLogin.body.data.user), '/business/dashboard');

    const merchToken = merchLogin.body.data.token;
    const myBusinesses = await requestJson('/businesses/owner/my-businesses', 'GET', merchToken);
    assert.equal(myBusinesses.status, 200);
    assert.equal(myBusinesses.body.data.length, 2);

    const switchSecond = await requestJson(
      `/businesses/owner/my-business?businessId=${bizSecondPending._id}`,
      'GET',
      merchToken
    );
    assert.equal(switchSecond.status, 200);
    assert.equal(String(switchSecond.body.data._id), String(bizSecondPending._id));
    console.log('PASS [2]: Approved merchant redirect & secure multi-business switching work');

    // 3. Pending merchant login & status redirect (plus no-store onboarding redirect)
    const pendLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: pendingMerchantUser.email,
      password,
    });
    assert.equal(pendLogin.status, 200);
    assert.equal(pendLogin.body.data.user.ownedBusinessesSummary.primaryStatus, 'pending');
    assert.equal(resolveDefaultHomeForUser(pendLogin.body.data.user), '/business/status');

    const noStoreLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: noStoreMerchantUser.email,
      password,
    });
    assert.equal(noStoreLogin.status, 200);
    assert.equal(resolveDefaultHomeForUser(noStoreLogin.body.data.user), '/business/new');
    console.log('PASS [3]: Pending merchant redirects to /business/status and no-store merchant to /business/new');

    // 4. Suspended merchant login redirect & backend operational blocks
    const suspLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: suspendedMerchantUser.email,
      password,
    });
    assert.equal(suspLogin.status, 200);
    assert.equal(suspLogin.body.data.user.ownedBusinessesSummary.primaryStatus, 'suspended');
    assert.equal(resolveDefaultHomeForUser(suspLogin.body.data.user), '/business/status');

    const suspProdAttempt = await requestJson('/products', 'POST', suspLogin.body.data.token, {
      businessId: String(bizSuspended._id),
      name: 'Blocked Product',
      price: 100,
    });
    assert.equal(suspProdAttempt.status, 403);
    console.log('PASS [4]: Suspended merchant redirects to /business/status & catalog mutations blocked (403)');

    // 5. Admin login, dashboard redirect & read-only restriction on sensitive platform settings
    const adminLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: adminUser.email,
      password,
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(resolveDefaultHomeForUser(adminLogin.body.data.user), '/admin/dashboard');

    const adminToken = adminLogin.body.data.token;
    const adminGetSettings = await requestJson('/admin/settings', 'GET', adminToken);
    assert.equal(adminGetSettings.status, 200);

    const adminWriteSettings = await requestJson('/admin/settings', 'PUT', adminToken, {
      maintenanceMode: true,
    });
    assert.equal(adminWriteSettings.status, 403);

    const adminLogs = await requestJson('/admin/audit-logs', 'GET', adminToken);
    assert.equal(adminLogs.status, 403);

    // Admin business status update writes audit entry
    const approvePending = await requestJson(`/admin/businesses/${bizPending._id}/status`, 'PUT', adminToken, {
      status: 'active',
      reason: 'Verified documents',
    });
    assert.equal(approvePending.status, 200);
    console.log('PASS [5]: Admin redirects cleanly, moderates stores, and cannot mutate sensitive platform settings');

    // 6. SuperAdmin login redirect, sensitive platform settings write & audit log inspection
    const saLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: superAdminUser.email,
      password,
    });
    assert.equal(saLogin.status, 200);
    assert.equal(resolveDefaultHomeForUser(saLogin.body.data.user), '/admin/dashboard');

    const saToken = saLogin.body.data.token;
    const saWriteSettings = await requestJson('/admin/settings', 'PUT', saToken, {
      supportEmail: 'security@localhub.platform',
      maintenanceMode: false,
    });
    assert.equal(saWriteSettings.status, 200);
    assert.equal(saWriteSettings.body.data.supportEmail, 'security@localhub.platform');

    const saLogs = await requestJson('/admin/audit-logs', 'GET', saToken);
    assert.equal(saLogs.status, 200);
    const matchingLogs = saLogs.body.data.filter(
      (l: any) =>
        (l.action === 'platform_setting.update' || l.action === 'business.status.active') &&
        (String(l.actor) === String(superAdminUser._id) || String(l.actor) === String(adminUser._id))
    );
    assert.ok(matchingLogs.length >= 2, 'Expected audit log entries for business moderation and settings update');
    for (const l of matchingLogs) createdAuditIds.push(String(l._id));
    console.log('PASS [6]: SuperAdmin manages sensitive platform settings & views audit logs');

    // 7, 8, 9, 10, 11. Route, URL, cross-merchant & API access protections
    assert.equal(canUserAccessPath('/business/dashboard', custLogin.body.data.user), false);
    assert.equal(canUserAccessPath('/admin/dashboard', custLogin.body.data.user), false);
    assert.equal(canUserAccessPath('/admin/dashboard', merchLogin.body.data.user), false);
    assert.equal(canUserAccessPath('/business/artisan-bakehouse', custLogin.body.data.user), true);
    assert.equal(resolveSafePostLoginRedirect('//evil.com', custLogin.body.data.user), '/customer/orders');
    assert.equal(resolveSafePostLoginRedirect('https://evil.com', custLogin.body.data.user), '/customer/orders');
    assert.equal(resolveSafePostLoginRedirect('/admin/users', custLogin.body.data.user), '/customer/orders');
    assert.equal(resolveSafePostLoginRedirect('/login', custLogin.body.data.user), '/customer/orders');
    assert.equal(resolveDefaultHomeForUser({ ...custLogin.body.data.user, role: 'unknown_role' as any }), '/');

    assert.equal((await requestJson('/businesses/owner/my-businesses', 'GET', custToken)).status, 403);
    assert.equal((await requestJson('/admin/analytics', 'GET', merchToken)).status, 403);
    assert.equal(
      (await requestJson(`/businesses/owner/my-business?businessId=${bizPending._id}`, 'GET', merchToken)).status,
      403
    );
    assert.equal(
      (await requestJson(`/analytics/business/${bizPending._id}`, 'GET', merchToken)).status,
      403
    );
    console.log('PASS [7-11]: Direct route guards, open-redirect blocks, cross-merchant blocks & role API isolation passed');

    // 12. Logout & expired-session handling
    const expiredJwt = jwt.sign(
      { id: String(customerUser._id), type: 'access' },
      getJwtSecret(),
      { algorithm: 'HS256', expiresIn: '-5s' }
    );
    assert.equal((await requestJson('/auth/me', 'GET', expiredJwt)).status, 401);

    const logoutRes = await requestJson('/auth/logout', 'POST', undefined, { refreshToken: custRefresh });
    assert.equal(logoutRes.status, 200);
    const refreshAfterLogout = await requestJson('/auth/refresh', 'POST', undefined, {
      refreshToken: custRefresh,
    });
    assert.equal(refreshAfterLogout.status, 401);
    console.log('PASS [12]: Logout revokes refresh family & expired JWT rejected (401)');

    // 13. Existing legitimate customer order & public storefront discovery workflows
    const publicList = await requestJson('/businesses', 'GET');
    assert.equal(publicList.status, 200);
    const orderCreate = await requestJson('/orders', 'POST', custToken, {
      businessId: String(bizActive._id),
      items: [{ productId: String(activeProd._id), name: activeProd.name, price: 50, quantity: 1 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      phone: '+91 9876500000',
      deliveryAddress: {
        street: '42 Indiranagar 100ft Rd',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      },
    });
    assert.equal(orderCreate.status, 201);
    createdOrderIds.push(String(orderCreate.body.data._id));
    console.log('PASS [13]: Legitimate discovery and customer order flow unbroken');

    console.log('\nALL 13 ROLE ACCESS & REDIRECTION TESTS PASSED');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdOrderIds.length ? Order.deleteMany({ _id: { $in: createdOrderIds } }) : Promise.resolve(),
      createdProductIds.length ? Product.deleteMany({ _id: { $in: createdProductIds } }) : Promise.resolve(),
      createdBusinessIds.length ? Business.deleteMany({ _id: { $in: createdBusinessIds } }) : Promise.resolve(),
      createdUserIds.length ? Notification.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? RefreshToken.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? User.deleteMany({ _id: { $in: createdUserIds } }) : Promise.resolve(),
      createdAuditIds.length ? AuditLog.deleteMany({ _id: { $in: createdAuditIds } }) : Promise.resolve(),
      !hadSettingsBefore ? PlatformSetting.deleteMany({ key: 'global' }) : Promise.resolve(),
    ]);
    await mongoose.disconnect().catch(() => {});
  }
}

runRoleAccessTests().catch(err => {
  console.error('ROLE ACCESS TEST FAILED:', err);
  process.exitCode = 1;
});
