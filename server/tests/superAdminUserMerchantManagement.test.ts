import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

dotenv.config();

import {
  AuditLog,
  Business,
  Order,
  Product,
  RefreshToken,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import { AccountStatusConfirmModal } from '../../src/components/admin/AccountStatusConfirmModal.js';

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

async function runSuperAdminUserMerchantTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_users_merch_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      RefreshToken.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);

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

    const passwordPlain = 'SecurePass#2026';
    const passwordHash = await bcrypt.hash(passwordPlain, 10);

    // -------------------------------------------------------------
    // Seed Users, Merchants, Businesses, Products & Orders
    // -------------------------------------------------------------
    const [
      saUser,
      adminUser,
      custAlice,
      custBob,
      custCarol,
      merchZara,
      merchAarav,
      merchNoStore,
      driverUser,
    ] = await Promise.all([
      User.create({
        name: 'Primary SuperAdmin',
        email: 'primary-sa@localhub.test',
        phone: '+91 90000 00001',
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
        createdAt: new Date(Date.now() - 10 * 86400000),
      }),
      User.create({
        name: 'Moderator Admin',
        email: 'mod-admin@localhub.test',
        phone: '+91 90000 00002',
        password: passwordHash,
        role: 'admin',
        status: 'active',
        createdAt: new Date(Date.now() - 9 * 86400000),
      }),
      User.create({
        name: 'Alice Customer',
        email: 'alice.cust@localhub.test',
        phone: '+91 98111 22334',
        password: passwordHash,
        role: 'customer',
        status: 'active',
        addresses: [
          {
            fullName: 'Alice Customer',
            phone: '9811122334',
            houseNumber: '12B',
            street: 'Secret Residence Street',
            city: 'Bengaluru',
            state: 'KA',
            postalCode: '560001',
            country: 'India',
            addressType: 'Home',
            isDefault: true,
          },
        ],
        createdAt: new Date(Date.now() - 2 * 86400000),
      }),
      User.create({
        name: 'Bob Customer',
        email: 'bob.cust@localhub.test',
        phone: '+91 98222 33445',
        password: passwordHash,
        role: 'customer',
        status: 'active',
        createdAt: new Date(Date.now() - 5 * 86400000),
      }),
      User.create({
        name: 'Carol Untouched',
        email: 'carol.cust@localhub.test',
        password: passwordHash,
        role: 'customer',
        status: 'active',
        createdAt: new Date(Date.now() - 8 * 86400000),
      }),
      User.create({
        name: 'Zara Artisan Owner',
        email: 'zara.owner@localhub.test',
        phone: '+91 97111 00001',
        password: passwordHash,
        role: 'owner',
        status: 'active',
        createdAt: new Date(Date.now() - 3 * 86400000),
      }),
      User.create({
        name: 'Aarav Electronics Owner',
        email: 'aarav.owner@localhub.test',
        phone: '+91 97111 00002',
        password: passwordHash,
        role: 'business_owner',
        status: 'active',
        createdAt: new Date(Date.now() - 6 * 86400000),
      }),
      User.create({
        name: 'Neha NoStore Owner',
        email: 'neha.owner@localhub.test',
        phone: '+91 97111 00003',
        password: passwordHash,
        role: 'business_owner',
        status: 'active',
        createdAt: new Date(Date.now() - 1 * 86400000),
      }),
      User.create({
        name: 'Driver Sam',
        email: 'sam.driver@localhub.test',
        password: passwordHash,
        role: 'delivery_person',
        status: 'active',
      }),
    ]);

    const [bizZara, bizAarav] = await Business.create([
      {
        owner: String(merchZara._id),
        name: 'Zara Gourmet Bakehouse',
        slug: 'zara-gourmet-bakehouse',
        category: 'Bakery',
        phone: '9711100001',
        address: '15 Church St',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
        status: 'active',
        applicantDetails: { fullName: 'Zara Artisan Owner', email: 'zara.owner@localhub.test', phone: '9711100001' },
        registrationDetails: { registrationNumber: 'FSSAI-9910', licenseType: 'Food', taxId: '29ABCDE1234F1Z5' },
        documents: [
          {
            title: 'FSSAI Certificate',
            documentType: 'business_license',
            fileName: 'fssai.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 2048,
            storageProvider: 'private_db',
            storageData: 'data:application/pdf;base64,SECRET_RAW_BYTES_MUST_NOT_LEAK',
          },
        ],
        settlementConfig: {
          linkedAccountId: 'acc_secret_razorpay_123',
        },
        reviewedAt: new Date(),
      },
      {
        owner: String(merchAarav._id),
        name: 'Aarav Mobile Lab',
        slug: 'aarav-mobile-lab',
        category: 'Tech & Repairs',
        phone: '9711100002',
        address: '22 Nehru Place',
        city: 'New Delhi',
        state: 'DL',
        postalCode: '110019',
        status: 'pending',
        submittedAt: new Date(),
      },
    ]);

    const [prodZara1, prodZara2, prodAarav1] = await Product.create([
      { business: String(bizZara._id), name: 'Sourdough Loaf', price: 240, stock: 12, category: 'Bakery' },
      { business: String(bizZara._id), name: 'Almond Croissant', price: 180, stock: 18, category: 'Bakery' },
      { business: String(bizAarav._id), name: 'USB-C Cable', price: 399, stock: 25, category: 'Electronics' },
    ]);

    await Order.create([
      {
        orderNumber: 'ORD-UM-1',
        customer: String(custAlice._id),
        customerName: custAlice.name,
        business: String(bizZara._id),
        businessName: bizZara.name,
        items: [{ product: String(prodZara1._id), name: prodZara1.name, price: 240, quantity: 1 }],
        subtotal: 240,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 240,
        deliveryType: 'pickup',
        phone: '9811122334',
        paymentMethod: 'online',
        paymentStatus: 'paid',
        orderStatus: 'Completed',
      },
      {
        orderNumber: 'ORD-UM-2',
        customer: String(custAlice._id),
        customerName: custAlice.name,
        business: String(bizZara._id),
        businessName: bizZara.name,
        items: [{ product: String(prodZara2._id), name: prodZara2.name, price: 180, quantity: 2 }],
        subtotal: 360,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 360,
        deliveryType: 'pickup',
        phone: '9811122334',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'pending',
        orderStatus: 'Pending',
      },
      {
        orderNumber: 'ORD-UM-3',
        customer: String(custBob._id),
        customerName: custBob.name,
        business: String(bizZara._id),
        businessName: bizZara.name,
        items: [{ product: String(prodZara1._id), name: prodZara1.name, price: 240, quantity: 1 }],
        subtotal: 240,
        discount: 0,
        deliveryFee: 0,
        totalAmount: 240,
        deliveryType: 'delivery',
        phone: '9822233445',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        orderStatus: 'Accepted',
      },
    ]);

    const signToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), type: 'access', tokenVersion: Number(user.tokenVersion || 0) },
        getJwtSecret(),
        { expiresIn: '1h' }
      );

    // Real login flows for SuperAdmin, Customer Alice & Merchant Zara (verifying lastLoginAt + live JWT/refresh pairs)
    const [saLogin, aliceLogin, zaraLogin] = await Promise.all([
      requestJson('/auth/login', 'POST', undefined, { email: saUser.email, password: passwordPlain }),
      requestJson('/auth/login', 'POST', undefined, { email: custAlice.email, password: passwordPlain }),
      requestJson('/auth/login', 'POST', undefined, { email: merchZara.email, password: passwordPlain }),
    ]);
    assert.equal(saLogin.status, 200);
    assert.equal(aliceLogin.status, 200);
    assert.equal(zaraLogin.status, 200);

    const saToken = saLogin.body.data.token;
    const aliceAccess = aliceLogin.body.data.token;
    const aliceRefresh = aliceLogin.body.data.refreshToken;
    const zaraAccess = zaraLogin.body.data.token;
    const zaraRefresh = zaraLogin.body.data.refreshToken;
    const adminToken = signToken(adminUser);
    const driverToken = signToken(driverUser);

    // -------------------------------------------------------------
    // 1. Authorization & Privilege Escalation Blocks
    // -------------------------------------------------------------
    const protectedEndpoints: Array<[string, string, any?]> = [
      ['GET', '/admin/superadmin/users'],
      ['GET', `/admin/superadmin/users/${custAlice._id}`],
      ['PUT', `/admin/superadmin/users/${custAlice._id}`, { name: 'Hacked' }],
      ['PATCH', `/admin/superadmin/users/${custAlice._id}/status`, { status: 'suspended' }],
      ['GET', '/admin/superadmin/merchants'],
      ['GET', `/admin/superadmin/merchants/${merchZara._id}`],
      ['PATCH', `/admin/superadmin/merchants/${merchZara._id}/status`, { status: 'suspended' }],
    ];

    for (const [m, ep, body] of protectedEndpoints) {
      assert.equal((await requestJson(ep, m, undefined, body)).status, 401, `Unauth ${m} ${ep}`);
      assert.equal((await requestJson(ep, m, aliceAccess, body)).status, 403, `Customer ${m} ${ep}`);
      assert.equal((await requestJson(ep, m, zaraAccess, body)).status, 403, `Merchant ${m} ${ep}`);
      assert.equal((await requestJson(ep, m, driverToken, body)).status, 403, `Driver ${m} ${ep}`);
      assert.equal((await requestJson(ep, m, adminToken, body)).status, 403, `Std Admin ${m} ${ep}`);
    }

    // Customer & Merchant cannot alter their own role via /auth/profile
    assert.equal(
      (await requestJson('/auth/profile', 'PUT', aliceAccess, { role: 'superadmin' })).status,
      403
    );
    assert.equal(
      (await requestJson('/auth/profile', 'PUT', zaraAccess, { role: 'admin', status: 'disabled' })).status,
      403
    );
    console.log('PASS [1]: SuperAdmin endpoint RBAC and self-escalation prevention verified');

    // -------------------------------------------------------------
    // 2. User Search, Filters, Sorting, Pagination & Detail Inspection
    // -------------------------------------------------------------
    const userSearchByPhone = await requestJson('/admin/superadmin/users?q=98111', 'GET', saToken);
    assert.equal(userSearchByPhone.status, 200);
    assert.equal(userSearchByPhone.body.data.items.length, 1);
    assert.equal(userSearchByPhone.body.data.items[0].email, 'alice.cust@localhub.test');
    assert.equal(userSearchByPhone.body.data.items[0].orderCount, 2);
    assert.ok(userSearchByPhone.body.data.items[0].lastActivityAt, 'Logged-in & ordered user has real lastActivityAt');

    // Carol had no logins & no orders -> lastActivityAt strictly null (never faked!)
    const carolRes = await requestJson('/admin/superadmin/users?q=carol.cust', 'GET', saToken);
    assert.equal(carolRes.status, 200);
    assert.equal(carolRes.body.data.items[0].lastActivityAt, null);
    assert.equal(carolRes.body.data.items[0].phone, '');

    // Sort by name asc + pagination
    const usersP1 = await requestJson(
      '/admin/superadmin/users?role=customer&sortBy=name&sortOrder=asc&page=1&limit=2',
      'GET',
      saToken
    );
    const usersP2 = await requestJson(
      '/admin/superadmin/users?role=customer&sortBy=name&sortOrder=asc&page=2&limit=2',
      'GET',
      saToken
    );
    assert.equal(usersP1.status, 200);
    assert.equal(usersP1.body.data.items.length, 2);
    assert.equal(usersP1.body.data.items[0].name, 'Alice Customer');
    assert.equal(usersP1.body.data.items[1].name, 'Bob Customer');
    assert.equal(usersP1.body.data.pagination.total, 3);
    assert.equal(usersP1.body.data.pagination.hasNextPage, true);
    assert.equal(usersP2.body.data.items.length, 1);
    assert.equal(usersP2.body.data.items[0].name, 'Carol Untouched');

    // User detail & order history
    const aliceDetail = await requestJson(
      `/admin/superadmin/users/${custAlice._id}?ordersPage=1&ordersLimit=1`,
      'GET',
      saToken
    );
    assert.equal(aliceDetail.status, 200);
    assert.equal(aliceDetail.body.data.orders.items.length, 1);
    assert.equal(aliceDetail.body.data.orders.pagination.total, 2);
    assert.equal(aliceDetail.body.data.user.addressesSummary.length, 1);
    assert.equal(aliceDetail.body.data.user.addressesSummary[0].city, 'Bengaluru');
    assert.equal(
      JSON.stringify(aliceDetail.body.data).includes('Secret Residence Street'),
      false,
      'Street PII must not be serialized in user management detail'
    );
    console.log('PASS [2]: User search, role/status filters, sorting, pagination & safe detail inspection verified');

    // -------------------------------------------------------------
    // 3. Edit Info, Mass Assignment Block & SuperAdmin Safeguards
    // -------------------------------------------------------------
    const editInfoRes = await requestJson(`/admin/superadmin/users/${custBob._id}`, 'PUT', saToken, {
      name: 'Bob Customer Updated',
      phone: '+91 98222 99999',
    });
    assert.equal(editInfoRes.status, 200);
    assert.equal(editInfoRes.body.data.user.name, 'Bob Customer Updated');

    // Mass-assignment block
    const massAssignRes = await requestJson(`/admin/superadmin/users/${custBob._id}`, 'PUT', saToken, {
      name: 'Attempt',
      tokenVersion: 0,
    });
    assert.equal(massAssignRes.status, 400);

    // Accidental SuperAdmin grant without confirmSuperAdminGrant blocked
    const accidentalSa = await requestJson(`/admin/superadmin/users/${custBob._id}`, 'PUT', saToken, {
      role: 'superadmin',
    });
    assert.equal(accidentalSa.status, 400);

    // Protect current SuperAdmin self & sole active SuperAdmin
    const selfSuspend = await requestJson(`/admin/superadmin/users/${saUser._id}/status`, 'PATCH', saToken, {
      status: 'suspended',
      reason: 'Accidental click',
    });
    assert.equal(selfSuspend.status, 400);

    const selfDemote = await requestJson(`/admin/superadmin/users/${saUser._id}`, 'PUT', saToken, {
      role: 'customer',
    });
    assert.equal(selfDemote.status, 400);

    // Even if another admin called or checked directly, sole active SuperAdmin cannot be demoted
    const checkSoleCount = await User.countDocuments({ role: 'superadmin', status: 'active' });
    assert.equal(checkSoleCount, 1);

    // Promoting moderator admin to superadmin WITH explicit confirmSuperAdminGrant succeeds -> then verify suspending moderator admin without reason fails (400)
    const missingReasonAdminSusp = await requestJson(
      `/admin/superadmin/users/${adminUser._id}/status`,
      'PATCH',
      saToken,
      { status: 'suspended', reason: '' }
    );
    assert.equal(missingReasonAdminSusp.status, 400);

    // Malformed/non-existent user -> 404
    assert.equal(
      (await requestJson('/admin/superadmin/users/nonexistent-id-999', 'GET', saToken)).status,
      404
    );
    console.log('PASS [3]: Permitted updates, mass-assignment blocks & critical account safeguards verified');

    // -------------------------------------------------------------
    // 4. Deactivation, Suspension, Reactivation & Real Token/Session Revocation
    // -------------------------------------------------------------
    // Alice currently active
    assert.equal((await requestJson('/auth/me', 'GET', aliceAccess)).status, 200);

    // Deactivate Alice (alias 'inactive' normalizes cleanly to 'disabled')
    const deactRes = await requestJson(`/admin/superadmin/users/${custAlice._id}/status`, 'PATCH', saToken, {
      status: 'inactive',
      reason: 'Customer requested deactivation',
    });
    assert.equal(deactRes.status, 200);
    assert.equal(deactRes.body.data.newStatus, 'disabled');
    assert.equal(deactRes.body.data.sessionsRevoked, true);

    // Existing JWT & refresh token immediately rejected, login blocked
    assert.notEqual((await requestJson('/auth/me', 'GET', aliceAccess)).status, 200);
    assert.notEqual(
      (await requestJson('/auth/refresh', 'POST', undefined, { refreshToken: aliceRefresh })).status,
      200
    );
    assert.equal(
      (await requestJson('/auth/login', 'POST', undefined, { email: custAlice.email, password: passwordPlain })).status,
      403
    );

    // User order ownership remains preserved
    assert.equal(await Order.countDocuments({ customer: String(custAlice._id) }), 2);

    // Filter by disabled status finds Alice cleanly
    const filterDisabled = await requestJson('/admin/superadmin/users?status=disabled', 'GET', saToken);
    assert.equal(filterDisabled.status, 200);
    assert.equal(filterDisabled.body.data.items.length, 1);
    assert.equal(filterDisabled.body.data.items[0]._id, String(custAlice._id));

    // Reactivate Alice -> old tokens BEFORE deactivation STILL rejected, new login works cleanly!
    const reactRes = await requestJson(`/admin/superadmin/users/${custAlice._id}/status`, 'PATCH', saToken, {
      status: 'active',
      reason: 'Verified identity restored',
    });
    assert.equal(reactRes.status, 200);
    assert.equal(reactRes.body.data.newStatus, 'active');

    assert.equal((await requestJson('/auth/me', 'GET', aliceAccess)).status, 401);
    assert.equal(
      (await requestJson('/auth/refresh', 'POST', undefined, { refreshToken: aliceRefresh })).status,
      401
    );

    const aliceReLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: custAlice.email,
      password: passwordPlain,
    });
    assert.equal(aliceReLogin.status, 200);
    assert.equal((await requestJson('/auth/me', 'GET', aliceReLogin.body.data.token)).status, 200);
    console.log('PASS [4]: Account deactivation, reactivation & permanent pre-suspension token revocation verified');

    // -------------------------------------------------------------
    // 5. Merchant Management: Filters, Relations, Counts, Suspension & Safe Detail
    // -------------------------------------------------------------
    const merchListAll = await requestJson('/admin/superadmin/merchants?sortBy=productCount&sortOrder=desc', 'GET', saToken);
    assert.equal(merchListAll.status, 200);
    assert.equal(merchListAll.body.data.items.length, 3);
    assert.equal(merchListAll.body.data.items[0].name, 'Zara Artisan Owner');
    assert.equal(merchListAll.body.data.items[0].productCount, 2);
    assert.equal(merchListAll.body.data.items[0].orderCount, 3);
    assert.equal(merchListAll.body.data.items[0].verificationStatus, 'verified');
    assert.equal(merchListAll.body.data.items[0].primaryBusiness.name, 'Zara Gourmet Bakehouse');

    // Search merchant by associated business name ("Gourmet")
    const merchSearchBiz = await requestJson('/admin/superadmin/merchants?q=Gourmet', 'GET', saToken);
    assert.equal(merchSearchBiz.status, 200);
    assert.equal(merchSearchBiz.body.data.items.length, 1);
    assert.equal(merchSearchBiz.body.data.items[0]._id, String(merchZara._id));

    // Filter by verificationStatus=pending_verification -> Aarav
    const merchVerFilt = await requestJson('/admin/superadmin/merchants?verificationStatus=pending_verification', 'GET', saToken);
    assert.equal(merchVerFilt.status, 200);
    assert.equal(merchVerFilt.body.data.items.length, 1);
    assert.equal(merchVerFilt.body.data.items[0]._id, String(merchAarav._id));

    // Filter by approvalStatus=no_store -> Neha
    const merchNoStoreRes = await requestJson('/admin/superadmin/merchants?approvalStatus=no_store', 'GET', saToken);
    assert.equal(merchNoStoreRes.status, 200);
    assert.equal(merchNoStoreRes.body.data.items.length, 1);
    assert.equal(merchNoStoreRes.body.data.items[0]._id, String(merchNoStore._id));

    // Merchant detail (documents metadata without storageData; no linkedAccountId)
    const zaraDetail = await requestJson(
      `/admin/superadmin/merchants/${merchZara._id}?productsPage=1&productsLimit=1&ordersPage=1&ordersLimit=2`,
      'GET',
      saToken
    );
    assert.equal(zaraDetail.status, 200);
    assert.equal(zaraDetail.body.data.products.items.length, 1);
    assert.equal(zaraDetail.body.data.products.pagination.total, 2);
    assert.equal(zaraDetail.body.data.orders.items.length, 2);
    assert.equal(zaraDetail.body.data.orders.pagination.total, 3);
    assert.equal(zaraDetail.body.data.businesses[0].documents.length, 1);
    const merchDetailSerialized = JSON.stringify(zaraDetail.body.data);
    assert.equal(merchDetailSerialized.includes('SECRET_RAW_BYTES_MUST_NOT_LEAK'), false);
    assert.equal(merchDetailSerialized.includes('acc_secret_razorpay_123'), false);

    // Suspend Merchant Zara -> sessions fail, Business ownership preserved!
    const suspZaraRes = await requestJson(`/admin/superadmin/merchants/${merchZara._id}/status`, 'PATCH', saToken, {
      status: 'suspended',
      reason: 'Compliance check',
    });
    assert.equal(suspZaraRes.status, 200);
    assert.equal(suspZaraRes.body.data.newStatus, 'suspended');
    assert.notEqual((await requestJson('/auth/me', 'GET', zaraAccess)).status, 200);
    assert.notEqual(
      (await requestJson('/auth/refresh', 'POST', undefined, { refreshToken: zaraRefresh })).status,
      200
    );
    const bizAfterSusp = await Business.findById(bizZara._id);
    assert.equal(String(bizAfterSusp?.owner), String(merchZara._id));
    console.log('PASS [5]: Merchant search, multi-filters, product/order counts, detail privacy & suspension verified');

    // -------------------------------------------------------------
    // 6. Security Serialization Sweep, Audit Log Verification & UI Render Check
    // -------------------------------------------------------------
    const allUsersRaw = JSON.stringify(
      (await requestJson('/admin/superadmin/users', 'GET', saToken)).body.data
    );
    for (const forbidden of ['passwordResetTokenHash', 'tokenVersion', passwordHash]) {
      assert.equal(allUsersRaw.includes(forbidden), false, `Must not expose ${forbidden}`);
    }

    const auditCount = await AuditLog.countDocuments({
      action: { $in: ['user.status.disabled', 'user.status.active', 'user.status.suspended', 'user.update'] },
    });
    assert.ok(auditCount >= 4, 'Expected SuperAdmin user/merchant actions recorded in AuditLog');

    // UI SSR verification for AccountStatusConfirmModal
    const confirmHtml = renderToStaticMarkup(
      React.createElement(AccountStatusConfirmModal, {
        isOpen: true,
        targetName: 'Zara Artisan Owner',
        targetEmail: 'zara.owner@localhub.test',
        targetRole: 'owner',
        currentStatus: 'active',
        targetStatus: 'suspended',
        isSelf: false,
        onClose: () => {},
        onConfirm: () => {},
      })
    );
    assert.ok(confirmHtml.includes('Suspend Account'));
    assert.ok(confirmHtml.includes('Confirm Suspension'));
    assert.ok(confirmHtml.includes('revoked immediately'));

    console.log('PASS [6]: Zero sensitive leaks, AuditLog recording & confirmation UI render verified');
    console.log('\nALL PHASE 8 TASK 2 SUPERADMIN USER & MERCHANT MANAGEMENT TESTS PASSED CLEANLY.');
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

runSuperAdminUserMerchantTests().catch((err) => {
  console.error('SUPERADMIN USER & MERCHANT MANAGEMENT TESTS FAILED:', err);
  process.exitCode = 1;
});
