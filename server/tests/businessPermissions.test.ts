import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Notification,
  Offer,
  Order,
  Product,
  Service,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runBusinessPermissionsTests() {
  const runId = `test-biz-perm-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    services: [] as string[],
    offers: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9000000600',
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

    const merchantA = await makeUser('Merchant A', 'owner');
    const merchantB = await makeUser('Merchant B', 'owner');
    const customer = await makeUser('Customer User', 'customer');
    const admin = await makeUser('Admin User', 'admin');

    const bizA = await Business.create({
      owner: String(merchantA.user._id),
      name: `${runId} Store A`,
      slug: `${runId}-store-a`,
      category: 'Food & Bakery',
      phone: '9876543601',
      address: '10 Alpha Way',
      city: 'Coimbatore',
      latitude: 11.0168,
      longitude: 76.9558,
      status: 'pending',
    });
    const bizB = await Business.create({
      owner: String(merchantB.user._id),
      name: `${runId} Store B`,
      slug: `${runId}-store-b`,
      category: 'Tech & Repairs',
      phone: '9876543602',
      address: '20 Beta Way',
      city: 'Coimbatore',
      latitude: 11.0168,
      longitude: 76.9558,
      status: 'active',
    });
    createdIds.businesses.push(String(bizA._id), String(bizB._id));

    const prodA = await Product.create({
      business: String(bizA._id),
      name: 'Store A Cake',
      price: 200,
      stock: 10,
      isAvailable: true,
    });
    const serviceA = await Service.create({
      business: String(bizA._id),
      name: 'Custom Baking',
      price: 500,
      duration: '1 hr',
      category: 'Custom',
      isAvailable: true,
    });
    const offerA = await Offer.create({
      business: String(bizA._id),
      title: 'Launch Offer',
      discountType: 'fixed',
      discountValue: 20,
      couponCode: 'CAKE20',
      isActive: true,
    });
    createdIds.products.push(String(prodA._id));
    createdIds.services.push(String(serviceA._id));
    createdIds.offers.push(String(offerA._id));

    const app = express();
    app.use(express.json());
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/admin', adminRoutes);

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
      if (method === 'POST' && path === '/orders' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // 1 & 12. Merchant A updates their own business profile, images, hours, and settings
    {
      const profileUpdate = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        name: `${runId} Store A Updated`,
        tagline: 'Fresh sourdough daily',
        description: 'Neighborhood artisan bakery',
        category: 'Food & Bakery',
        phone: '9876543699',
        email: 'bakery@example.com',
        address: '10 Alpha Way',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        country: 'India',
        latitude: 11.0168,
        longitude: 76.9558,
        isOpen: true,
        logo: 'https://example.com/logo.png',
        coverImage: 'https://example.com/cover.png',
        openingHours: {
          monday: { open: '08:00', close: '20:00', isClosed: false },
        },
      });
      assert.equal(profileUpdate.status, 200, `Profile update failed: ${profileUpdate.body.message}`);
      assert.equal(profileUpdate.body.data.tagline, 'Fresh sourdough daily');
      assert.equal(profileUpdate.body.data.logo, 'https://example.com/logo.png');

      const settingsUpdate = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        minOrderAmount: 100,
        deliveryAvailable: true,
        pickupAvailable: false,
        isOpen: true,
      });
      assert.equal(settingsUpdate.status, 200, `Settings update failed: ${settingsUpdate.body.message}`);
      assert.equal(settingsUpdate.body.data.minOrderAmount, 100);
      assert.equal(settingsUpdate.body.data.pickupAvailable, false);
      console.log('PASS [1 & 12]: Merchant A updated own business profile, images, hours, and settings');
    }

    // 2 & 11. Merchant A cannot update Merchant B's business (including spoofed owner/id in body)
    {
      const res = await requestJson(`/businesses/${bizB._id}`, 'PUT', merchantA.token, {
        name: 'Hijacked Store B',
        owner: String(merchantA.user._id),
        _id: String(bizA._id),
      });
      assert.equal(res.status, 403);
      assert.equal((await Business.findById(bizB._id))?.name, `${runId} Store B`);

      const missingRes = await requestJson(
        `/businesses/${new mongoose.Types.ObjectId().toString()}`,
        'PUT',
        merchantA.token,
        { name: 'Ghost Store' }
      );
      assert.equal(missingRes.status, 404);
      console.log('PASS [2 & 11]: Merchant A blocked (403) from updating Merchant B even with spoofed fields');
    }

    // 3. Merchant A cannot delete Merchant B's business
    {
      const res = await requestJson(`/businesses/${bizB._id}`, 'DELETE', merchantA.token);
      assert.equal(res.status, 403);
      const dbBizB = await Business.findById(bizB._id);
      assert.ok(dbBizB && !dbBizB.isDeleted);
      console.log('PASS [3]: Merchant A blocked (403) from deleting Merchant B business');
    }

    // 4. Customer cannot update or delete a business
    {
      const custPut = await requestJson(`/businesses/${bizB._id}`, 'PUT', customer.token, {
        tagline: 'Customer Hack',
      });
      assert.equal(custPut.status, 403);

      const custDel = await requestJson(`/businesses/${bizB._id}`, 'DELETE', customer.token);
      assert.equal(custDel.status, 403);
      console.log('PASS [4]: Customer blocked (403) from updating or deleting businesses');
    }

    // 5. Unauthenticated user cannot modify or delete a business
    {
      const unauthPut = await requestJson(`/businesses/${bizA._id}`, 'PUT', undefined, {
        tagline: 'Anon Hack',
      });
      assert.equal(unauthPut.status, 401);

      const unauthDel = await requestJson(`/businesses/${bizA._id}`, 'DELETE');
      assert.equal(unauthDel.status, 401);
      console.log('PASS [5]: Unauthenticated update and delete rejected with 401');
    }

    // 6. Merchant cannot change their owner ID
    {
      const ownerTamper = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        owner: String(merchantB.user._id),
      });
      assert.equal(ownerTamper.status, 403);
      assert.match(ownerTamper.body.message, /protected business field "owner"/i);
      assert.equal(String((await Business.findById(bizA._id))?.owner), String(merchantA.user._id));
      console.log('PASS [6]: Merchant blocked (403) from modifying business owner ID');
    }

    // 7. Merchant cannot approve their own pending business
    {
      const selfApprove = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        status: 'active',
      });
      assert.equal(selfApprove.status, 403);
      assert.match(selfApprove.body.message, /protected business field "status"/i);
      assert.equal((await Business.findById(bizA._id))?.status, 'pending');
      console.log('PASS [7]: Merchant blocked (403) from self-approving pending business');
    }

    // 8. Merchant cannot suspend or reactivate a business through unauthorized endpoints
    {
      const merchSuspendPut = await requestJson(`/businesses/${bizB._id}`, 'PUT', merchantB.token, {
        status: 'suspended',
      });
      assert.equal(merchSuspendPut.status, 403);

      const merchAdminSuspend = await requestJson(
        `/admin/businesses/${bizB._id}/status`,
        'PUT',
        merchantB.token,
        { status: 'suspended', reason: 'Trying admin route' }
      );
      assert.equal(merchAdminSuspend.status, 403);
      assert.equal((await Business.findById(bizB._id))?.status, 'active');
      console.log('PASS [8]: Merchant blocked (403) from suspending/reactivating via business or admin routes');
    }

    // 9. Admin can perform authorized business management actions (approve, suspend, reactivate)
    {
      const approveRes = await requestJson(
        `/admin/businesses/${bizA._id}/status`,
        'PUT',
        admin.token,
        { status: 'active', reason: 'Verified documents' }
      );
      assert.equal(approveRes.status, 200);
      assert.equal(approveRes.body.data.status, 'active');

      const suspendRes = await requestJson(
        `/admin/businesses/${bizA._id}/status`,
        'PUT',
        admin.token,
        { status: 'suspended', reason: 'Temporary audit review' }
      );
      assert.equal(suspendRes.status, 200);
      assert.equal(suspendRes.body.data.status, 'suspended');

      const reactivateRes = await requestJson(
        `/admin/businesses/${bizA._id}/status`,
        'PUT',
        admin.token,
        { status: 'active', reason: 'Audit cleared' }
      );
      assert.equal(reactivateRes.status, 200);
      assert.equal(reactivateRes.body.data.status, 'active');
      console.log('PASS [9]: Admin approved, suspended, and reactivated Store A via admin endpoint');
    }

    // 10. Business deletion preserves historical order information
    {
      // Place a genuine order on bizA first (delivery is enabled, minOrderAmount=100, price=200)
      const orderRes = await requestJson('/orders', 'POST', customer.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '77 History St', city: 'Coimbatore' },
        phone: '9000000600',
      });
      assert.equal(orderRes.status, 201, `Order creation failed: ${orderRes.body.message}`);
      const historicalOrderId = String(orderRes.body.data._id);

      // Now Merchant A deletes Store A
      const delRes = await requestJson(`/businesses/${bizA._id}`, 'DELETE', merchantA.token);
      assert.equal(delRes.status, 200);
      assert.equal(delRes.body.data.isDeleted, true);
      assert.equal(delRes.body.data.preservedOrdersCount, 1);

      // Historical order must still exist intact in DB and be readable by customer & admin
      const dbOrder = await Order.findById(historicalOrderId);
      assert.ok(dbOrder, 'Historical order must NOT be deleted');
      assert.equal(dbOrder.totalAmount, 200);
      assert.equal(String(dbOrder.business), String(bizA._id));

      const custOrderGet = await requestJson(`/orders/${historicalOrderId}`, 'GET', customer.token);
      assert.equal(custOrderGet.status, 200);

      // Deleted business is hidden from public/lookup APIs and products/offers are deactivated
      const getBizA = await requestJson(`/businesses/${bizA._id}`, 'GET');
      assert.equal(getBizA.status, 404);
      assert.equal((await Product.findById(prodA._id))?.isAvailable, false);
      assert.equal((await Service.findById(serviceA._id))?.isAvailable, false);
      assert.equal((await Offer.findById(offerA._id))?.isActive, false);

      // Subsequent edits to deleted business return 404
      const editDeleted = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        tagline: 'Should fail',
      });
      assert.equal(editDeleted.status, 404);
      console.log('PASS [10]: Soft-deleted business deactivated catalog and preserved historical order intact');
    }

    console.log('\nALL 12 BUSINESS UPDATE & DELETION PERMISSION TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.businesses.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.businesses } });
      }
      if (createdIds.offers.length > 0) {
        await Offer.deleteMany({ _id: { $in: createdIds.offers } });
      }
      if (createdIds.services.length > 0) {
        await Service.deleteMany({ _id: { $in: createdIds.services } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.users.length > 0) {
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runBusinessPermissionsTests().catch(err => {
  console.error('BUSINESS PERMISSIONS SUITE FAILED:', err);
  process.exit(1);
});
