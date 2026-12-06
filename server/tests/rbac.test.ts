import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  BusinessMessage,
  Category,
  Notification,
  Offer,
  Order,
  Product,
  RefreshToken,
  Review,
  Service,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import { hasPermission, hasRole, verifyBusinessOwnership } from '../middleware/rbac.js';
import authRoutes from '../routes/auth.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import serviceRoutes from '../routes/service.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import messageRoutes from '../routes/message.routes.js';
import reviewRoutes from '../routes/review.routes.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import categoryRoutes from '../routes/category.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runRbacTests() {
  const runId = `test-rbac-${Date.now()}`;
  const createdUserIds: string[] = [];
  const createdBusinessIds: string[] = [];
  const createdProductIds: string[] = [];
  const createdServiceIds: string[] = [];
  const createdOfferIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdMessageIds: string[] = [];
  const createdReviewIds: string[] = [];
  const createdCategoryIds: string[] = [];

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/services', serviceRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/messages', messageRoutes);
    app.use('/api/reviews', reviewRoutes);
    app.use('/api/analytics', analyticsRoutes);
    app.use('/api/categories', categoryRoutes);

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

    const passwordHash = await bcrypt.hash('RbacTestPass123!', 10);
    const makeUser = async (suffix: string, role: string, status: 'active' | 'suspended' = 'active') => {
      const user = await User.create({
        name: `RBAC ${suffix}`,
        email: `${runId}-${suffix}@example.com`,
        phone: '+91 9876543210',
        password: passwordHash,
        role,
        status,
      });
      createdUserIds.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), role: user.role, type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '1h' }
      );
      return { user, token };
    };

    const customerA = await makeUser('custA', 'customer');
    const customerB = await makeUser('custB', 'customer');
    const merchantA = await makeUser('merchA', 'owner');
    const merchantB = await makeUser('merchB', 'business_owner');
    const adminUser = await makeUser('admin', 'admin');
    const superAdminUser = await makeUser('superadmin', 'superadmin');
    const suspendedUser = await makeUser('suspended', 'customer', 'suspended');

    const bizA = await Business.create({
      owner: String(merchantA.user._id),
      name: `${runId} Shop A`,
      slug: `${runId}-shop-a`,
      category: 'Retail',
      phone: '+91 9000000001',
      email: `${runId}-shopa@example.com`,
      address: '100 First St',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560001',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdBusinessIds.push(String(bizA._id));

    const bizB = await Business.create({
      owner: String(merchantB.user._id),
      name: `${runId} Shop B`,
      slug: `${runId}-shop-b`,
      category: 'Retail',
      phone: '+91 9000000002',
      email: `${runId}-shopb@example.com`,
      address: '200 Second St',
      city: 'Bengaluru',
      state: 'KA',
      pincode: '560002',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdBusinessIds.push(String(bizB._id));

    const prodA = await Product.create({
      business: String(bizA._id),
      name: `${runId} Prod A`,
      price: 100,
      stock: 10,
      isAvailable: true,
      category: 'General',
    });
    createdProductIds.push(String(prodA._id));

    const prodB = await Product.create({
      business: String(bizB._id),
      name: `${runId} Prod B`,
      price: 200,
      stock: 10,
      isAvailable: true,
      category: 'General',
    });
    createdProductIds.push(String(prodB._id));

    const svcA = await Service.create({
      business: String(bizA._id),
      name: `${runId} Service A`,
      price: 150,
    });
    createdServiceIds.push(String(svcA._id));

    const svcB = await Service.create({
      business: String(bizB._id),
      name: `${runId} Service B`,
      price: 250,
    });
    createdServiceIds.push(String(svcB._id));

    const offerB = await Offer.create({
      business: String(bizB._id),
      title: `${runId} Offer B`,
      discountType: 'percentage',
      discountValue: 10,
    });
    createdOfferIds.push(String(offerB._id));

    const msgA = await BusinessMessage.create({
      business: String(bizA._id),
      name: 'Customer',
      email: 'c@example.com',
      subject: 'Question A',
      message: 'Hello shop A',
    });
    createdMessageIds.push(String(msgA._id));

    const msgB = await BusinessMessage.create({
      business: String(bizB._id),
      name: 'Customer',
      email: 'c@example.com',
      subject: 'Question B',
      message: 'Hello shop B',
    });
    createdMessageIds.push(String(msgB._id));

    const platformMsg = await BusinessMessage.create({
      business: 'platform',
      name: 'User',
      email: 'u@example.com',
      subject: 'Support',
      message: 'Platform help',
      type: 'platform_support',
    });
    createdMessageIds.push(String(platformMsg._id));

    // 1. Customer can access customer-permitted endpoints
    {
      const me = await requestJson('/auth/me', 'GET', customerA.token);
      assert.equal(me.status, 200);
      assert.equal(me.body.data.role, 'customer');

      const orderRes = await requestJson('/orders', 'POST', customerA.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), name: prodA.name, price: 100, quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '+91 9876543210',
      });
      assert.equal(orderRes.status, 201, `Order failed: ${JSON.stringify(orderRes.body)}`);
      createdOrderIds.push(String(orderRes.body.data._id));

      const myOrders = await requestJson('/orders/my-orders', 'GET', customerA.token);
      assert.equal(myOrders.status, 200);
      assert.equal(myOrders.body.data.length, 1);

      const revRes = await requestJson('/reviews', 'POST', customerA.token, {
        businessId: String(bizA._id),
        rating: 5,
        comment: 'Great shop!',
        orderId: String(orderRes.body.data._id),
      });
      assert.equal(revRes.status, 201);
      createdReviewIds.push(String(revRes.body.data._id));

      console.log('PASS: 1. Customer access to permitted endpoints succeeds');
    }

    const orderAId = createdOrderIds[0];
    const reviewAId = createdReviewIds[0];

    // 2. Customer cannot access merchant-only endpoints
    {
      const checks = await Promise.all([
        requestJson('/businesses/owner/my-business', 'GET', customerA.token),
        requestJson('/orders/merchant', 'GET', customerA.token),
        requestJson('/products', 'POST', customerA.token, { business: String(bizA._id), name: 'Hack', price: 1 }),
        requestJson('/services', 'POST', customerA.token, { business: String(bizA._id), name: 'Hack', price: 1 }),
        requestJson('/offers', 'POST', customerA.token, { business: String(bizA._id), title: 'Hack' }),
        requestJson(`/analytics/business/${bizA._id}`, 'GET', customerA.token),
        requestJson(`/messages/${msgA._id}/read`, 'PUT', customerA.token),
        requestJson(`/reviews/${reviewAId}/respond`, 'POST', customerA.token, { response: 'Fake' }),
      ]);
      for (const res of checks) {
        assert.equal(res.status, 403);
      }
      console.log('PASS: 2. Customer blocked (403) on all merchant-only endpoints');
    }

    // 3 & 7. Customer & Merchant cannot access admin endpoints
    {
      for (const tok of [customerA.token, merchantA.token, merchantB.token]) {
        const u = await requestJson('/admin/users', 'GET', tok);
        const a = await requestJson('/admin/analytics', 'GET', tok);
        const c = await requestJson('/categories', 'POST', tok, { name: `${runId}-Cat`, icon: 'Tag' });
        assert.equal(u.status, 403);
        assert.equal(a.status, 403);
        assert.equal(c.status, 403);
      }
      console.log('PASS: 3 & 7. Unauthorized roles (customer/owner/business_owner) blocked on admin routes');
    }

    // 4. Merchant (both owner & business_owner) accesses own business resources
    {
      const myBizA = await requestJson('/businesses/owner/my-business', 'GET', merchantA.token);
      assert.equal(myBizA.status, 200);
      assert.equal(String(myBizA.body.data._id), String(bizA._id));

      const myBizB = await requestJson('/businesses/owner/my-business', 'GET', merchantB.token);
      assert.equal(myBizB.status, 200);
      assert.equal(String(myBizB.body.data._id), String(bizB._id));

      const readMsgA = await requestJson(`/messages/${msgA._id}/read`, 'PUT', merchantA.token);
      assert.equal(readMsgA.status, 200);

      const merchOrders = await requestJson('/orders/merchant', 'GET', merchantA.token);
      assert.equal(merchOrders.status, 200);

      const respondRev = await requestJson(`/reviews/${reviewAId}/respond`, 'POST', merchantA.token, {
        response: 'Thanks for ordering!',
      });
      assert.equal(respondRev.status, 200);

      const analyticsA = await requestJson(`/analytics/business/${bizA._id}`, 'GET', merchantA.token);
      assert.equal(analyticsA.status, 200);

      console.log('PASS: 4. Merchant (owner & business_owner) manages own resources');
    }

    // 5. Merchant cannot access/modify another merchant's resources or platform messages
    {
      const revB = await Review.create({
        customer: String(customerB.user._id),
        customerName: customerB.user.name,
        business: String(bizB._id),
        rating: 4,
        comment: 'Nice',
      });
      createdReviewIds.push(String(revB._id));

      const crossMerchantChecks = await Promise.all([
        requestJson(`/businesses/${bizB._id}`, 'PUT', merchantA.token, { name: 'Hijacked' }),
        requestJson(`/businesses/${bizB._id}`, 'DELETE', merchantA.token),
        requestJson(`/orders/business/${bizB._id}`, 'GET', merchantA.token),
        requestJson(`/products/${prodB._id}`, 'PUT', merchantA.token, { name: 'Hijacked' }),
        requestJson(`/products/${prodB._id}`, 'DELETE', merchantA.token),
        requestJson(`/products/${prodA._id}`, 'PUT', merchantA.token, { business: String(bizB._id) }),
        requestJson(`/services/${svcB._id}`, 'PUT', merchantA.token, { name: 'Hijacked' }),
        requestJson(`/services/${svcA._id}`, 'PUT', merchantA.token, { business: String(bizB._id) }),
        requestJson(`/offers/${offerB._id}`, 'PUT', merchantA.token, { title: 'Hijacked' }),
        requestJson(`/messages/business/${bizB._id}`, 'GET', merchantA.token),
        requestJson(`/messages/${msgB._id}/read`, 'PUT', merchantA.token),
        requestJson(`/messages/${platformMsg._id}/read`, 'PUT', merchantA.token),
        requestJson(`/reviews/${revB._id}/respond`, 'POST', merchantA.token, { response: 'Hijacked' }),
        requestJson(`/analytics/business/${bizB._id}`, 'GET', merchantA.token),
        requestJson('/reviews', 'POST', merchantA.token, {
          businessId: String(bizA._id),
          rating: 5,
          comment: 'Self-review boost',
        }),
      ]);

      for (const res of crossMerchantChecks) {
        assert.equal(res.status, 403, `Expected 403, got ${res.status}: ${JSON.stringify(res.body)}`);
      }
      console.log('PASS: 5. Cross-merchant isolation, platform message guard & self-review guard enforced');
    }

    // 6. Admin performs authorized platform operations
    {
      const usersRes = await requestJson('/admin/users', 'GET', adminUser.token);
      assert.equal(usersRes.status, 200);

      const analyticsRes = await requestJson('/admin/analytics', 'GET', adminUser.token);
      assert.equal(analyticsRes.status, 200);

      const catRes = await requestJson('/categories', 'POST', adminUser.token, {
        name: `${runId} Bakery`,
        icon: 'Utensils',
      });
      assert.equal(catRes.status, 201);
      createdCategoryIds.push(String(catRes.body.data._id));

      const createCustByAdmin = await requestJson('/admin/users', 'POST', adminUser.token, {
        name: 'Admin Created Customer',
        email: `${runId}-adm-cust@example.com`,
        role: 'customer',
        password: 'Password123!',
      });
      assert.equal(createCustByAdmin.status, 201);
      createdUserIds.push(String(createCustByAdmin.body.data._id));

      console.log('PASS: 6. Admin performs authorized platform operations');
    }

    // 8. SuperAdmin separation & exclusive privileged user-management permissions
    {
      // Admin cannot create admin/superadmin
      const adminCreateAdmin = await requestJson('/admin/users', 'POST', adminUser.token, {
        name: 'Esc Admin',
        email: `${runId}-esc1@example.com`,
        role: 'admin',
        password: 'Password123!',
      });
      assert.equal(adminCreateAdmin.status, 403);

      const adminCreateSuper = await requestJson('/admin/users', 'POST', adminUser.token, {
        name: 'Esc Super',
        email: `${runId}-esc2@example.com`,
        role: 'superadmin',
        password: 'Password123!',
      });
      assert.equal(adminCreateSuper.status, 403);

      // Admin cannot promote a customer to admin or modify/delete an admin
      const adminPromote = await requestJson(`/admin/users/${customerB.user._id}`, 'PUT', adminUser.token, {
        role: 'admin',
      });
      assert.equal(adminPromote.status, 403);

      const adminDeleteSuper = await requestJson(`/admin/users/${superAdminUser.user._id}`, 'DELETE', adminUser.token);
      assert.equal(adminDeleteSuper.status, 403);

      // SuperAdmin inherits admin endpoints AND can create/modify/delete admin accounts
      const saAnalytics = await requestJson('/admin/analytics', 'GET', superAdminUser.token);
      assert.equal(saAnalytics.status, 200);

      const saCreateAdmin = await requestJson('/admin/users', 'POST', superAdminUser.token, {
        name: 'SA Created Admin',
        email: `${runId}-sa-adm@example.com`,
        role: 'admin',
        password: 'Password123!',
      });
      assert.equal(saCreateAdmin.status, 201);
      const tempAdminId = String(saCreateAdmin.body.data._id);
      createdUserIds.push(tempAdminId);

      const saDemoteAdmin = await requestJson(`/admin/users/${tempAdminId}`, 'PUT', superAdminUser.token, {
        role: 'customer',
      });
      assert.equal(saDemoteAdmin.status, 200);
      assert.equal(saDemoteAdmin.body.data.role, 'customer');

      const saRePromote = await requestJson(`/admin/users/${tempAdminId}`, 'PUT', superAdminUser.token, {
        role: 'admin',
      });
      assert.equal(saRePromote.status, 200);

      const saDeleteAdmin = await requestJson(`/admin/users/${tempAdminId}`, 'DELETE', superAdminUser.token);
      assert.equal(saDeleteAdmin.status, 200);

      console.log('PASS: 8. SuperAdmin privileges & separation from standard Admin verified');
    }

    // 9. Privilege escalation via public registration rejected
    {
      for (const forbiddenRole of ['admin', 'superadmin', 'owner']) {
        const regRes = await requestJson('/auth/register', 'POST', undefined, {
          name: 'Evil User',
          email: `${runId}-evil-${forbiddenRole}@example.com`,
          password: 'Password123!',
          role: forbiddenRole,
        });
        assert.equal(regRes.status, 403);
      }
      console.log('PASS: 9. Public registration privilege escalation rejected (403)');
    }

    // 10. Privilege escalation via profile update rejected
    {
      for (const payload of [
        { role: 'admin' },
        { role: 'superadmin' },
        { role: 'owner' },
        { status: 'suspended' },
      ]) {
        const profRes = await requestJson('/auth/profile', 'PUT', customerA.token, payload);
        assert.equal(profRes.status, 403);
      }
      const persisted = await User.findById(customerA.user._id);
      assert.equal(persisted?.role, 'customer');
      console.log('PASS: 10. Profile update role/status tampering rejected (403)');
    }

    // 11. Manipulated order/review IDs and adminOverride flags rejected
    {
      const custOrderStatus = await requestJson(`/orders/${orderAId}/status`, 'PUT', customerA.token, {
        status: 'Completed',
      });
      assert.equal(custOrderStatus.status, 403);

      const merchAdminOverride = await requestJson(`/orders/${orderAId}/status`, 'PUT', merchantA.token, {
        status: 'Completed',
        adminOverride: true,
      });
      assert.equal(merchAdminOverride.status, 403);

      const reviewWrongOrderOwner = await requestJson('/reviews', 'POST', customerB.token, {
        businessId: String(bizA._id),
        rating: 1,
        comment: 'Using someone else order',
        orderId: orderAId,
      });
      assert.equal(reviewWrongOrderOwner.status, 403);

      console.log('PASS: 11. Manipulated adminOverride and cross-user orderId payloads rejected');
    }

    // 12. Centralized RBAC module permission matrix & role alias verification
    {
      assert.equal(hasRole('business_owner', ['owner']), true);
      assert.equal(hasRole('superadmin', ['admin']), true);
      assert.equal(hasRole('admin', ['superadmin']), false);
      assert.equal(hasRole('customer', ['owner', 'admin']), false);

      assert.equal(hasPermission('customer', 'orders:create'), true);
      assert.equal(hasPermission('customer', 'orders:update_merchant'), false);
      assert.equal(hasPermission('business_owner', 'products:manage_own'), true);
      assert.equal(hasPermission('admin', 'admin:users_manage_standard'), true);
      assert.equal(hasPermission('admin', 'superadmin:users_manage_privileged'), false);
      assert.equal(hasPermission('superadmin', 'superadmin:users_manage_privileged'), true);

      const ownCheck = await verifyBusinessOwnership(String(bizB._id), {
        _id: String(merchantA.user._id),
        role: 'owner',
      });
      assert.equal(ownCheck.ok, false);
      assert.equal(ownCheck.status, 403);

      const platCheck = await verifyBusinessOwnership('platform', {
        _id: String(merchantA.user._id),
        role: 'owner',
      });
      assert.equal(platCheck.ok, false);
      assert.equal(platCheck.status, 403);

      console.log('PASS: 12. Centralized RBAC permission matrix & ownership helper verified');
    }

    // 13. Expired, invalid, missing, and suspended JWTs blocked
    {
      const noToken = await requestJson('/auth/me', 'GET');
      assert.equal(noToken.status, 401);

      const expiredToken = jwt.sign(
        { id: String(customerA.user._id), role: 'customer', type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '-10s' }
      );
      const expiredRes = await requestJson('/auth/me', 'GET', expiredToken);
      assert.equal(expiredRes.status, 401);

      const tamperedRes = await requestJson('/admin/users', 'GET', `${adminUser.token}tampered`);
      assert.equal(tamperedRes.status, 401);

      const suspendedRes = await requestJson('/auth/me', 'GET', suspendedUser.token);
      assert.equal(suspendedRes.status, 403);

      console.log('PASS: 13. Missing/expired/tampered JWTs (401) & suspended user (403) blocked');
    }

    // 14. Existing core order & payment workflow unbroken for authorized roles
    {
      let capturedOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) capturedOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      for (const nextStatus of ['Accepted', 'Preparing', 'Ready', 'Completed']) {
        const res = await requestJson(
          `/orders/${orderAId}/status`,
          'PUT',
          merchantA.token,
          nextStatus === 'Completed' ? { status: nextStatus, otp: capturedOtp } : { status: nextStatus }
        );
        assert.equal(res.status, 200, `Status transition to ${nextStatus} failed: ${JSON.stringify(res.body)}`);
      }
      const payRes = await requestJson(`/orders/${orderAId}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'paid',
        confirmed: true,
      });
      assert.equal(payRes.status, 200, `Payment confirm failed: ${JSON.stringify(payRes.body)}`);
      assert.equal(payRes.body.data.paymentStatus, 'paid');

      console.log('PASS: 14. Core merchant order lifecycle & offline payment confirmation unbroken');
    }

    console.log('\nALL 14 RBAC SECURITY TESTS PASSED');
  } finally {
    setEmailTransportForTesting(null);
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdOrderIds.length ? Order.deleteMany({ _id: { $in: createdOrderIds } }) : Promise.resolve(),
      createdProductIds.length ? Product.deleteMany({ _id: { $in: createdProductIds } }) : Promise.resolve(),
      createdServiceIds.length ? Service.deleteMany({ _id: { $in: createdServiceIds } }) : Promise.resolve(),
      createdOfferIds.length ? Offer.deleteMany({ _id: { $in: createdOfferIds } }) : Promise.resolve(),
      createdMessageIds.length ? BusinessMessage.deleteMany({ _id: { $in: createdMessageIds } }) : Promise.resolve(),
      createdReviewIds.length ? Review.deleteMany({ _id: { $in: createdReviewIds } }) : Promise.resolve(),
      createdCategoryIds.length ? Category.deleteMany({ _id: { $in: createdCategoryIds } }) : Promise.resolve(),
      createdBusinessIds.length ? Business.deleteMany({ _id: { $in: createdBusinessIds } }) : Promise.resolve(),
      createdUserIds.length ? Notification.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? RefreshToken.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? User.deleteMany({ _id: { $in: createdUserIds } }) : Promise.resolve(),
    ]);
    await mongoose.disconnect().catch(() => {});
  }
}

runRbacTests()
  .catch(err => {
    console.error('RBAC TEST FAILED:', err);
    process.exitCode = 1;
  });
