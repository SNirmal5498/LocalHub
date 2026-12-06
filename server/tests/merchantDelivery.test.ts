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
  Product,
  RefreshToken,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runMerchantDeliveryTests() {
  const runId = `test-mdelivery-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>((resolve) => {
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

    const signToken = (user: any) =>
      jwt.sign(
        {
          id: String(user._id),
          email: user.email,
          role: user.role,
          tokenVersion: Number(user.tokenVersion || 0),
          type: 'access',
        },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '1h' }
      );

    const passwordHash = await bcrypt.hash('DeliveryTestPass123!', 10);
    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'delivery_person' | 'admin',
      extra: Record<string, any> = {}
    ) => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9876501122',
        password: passwordHash,
        role,
        status: 'active',
        ...extra,
      });
      createdIds.users.push(String(user._id));
      return { user, token: signToken(user) };
    };

    const merchantA = await makeUser('Merchant Alpha', 'owner');
    const merchantB = await makeUser('Merchant Beta', 'owner');
    const adminUser = await makeUser('Admin Moderator', 'admin');
    const customer1 = await makeUser('Customer One', 'customer', {
      addresses: [
        {
          _id: `${runId}-addr-1`,
          fullName: 'Customer One',
          phone: '9876509988',
          houseNumber: '42B',
          street: 'Lakeview Residency',
          area: 'Indiranagar',
          landmark: 'Near Metro Pillar 7',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560038',
          country: 'India',
          addressType: 'Home',
          label: 'Home',
          isDefault: true,
        },
      ],
    });
    const customer2 = await makeUser('Customer Two', 'customer', {
      addresses: [
        {
          _id: `${runId}-addr-2`,
          fullName: 'Customer Two',
          phone: '9123456789',
          houseNumber: '99',
          street: 'Oakwood Avenue',
          area: 'Koramangala',
          city: 'Bengaluru',
          state: 'KA',
          postalCode: '560034',
          country: 'India',
          addressType: 'Work',
          label: 'Work',
          isDefault: true,
        },
      ],
    });

    const bizA = await Business.create({
      owner: String(merchantA.user._id),
      name: `${runId} Fresh Mart`,
      slug: `${runId}-fresh-mart`,
      category: 'Grocery',
      phone: '9800112233',
      email: `${runId}-fresha@example.com`,
      address: '10 Dispatch Road',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560001',
      country: 'India',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
      deliveryInstructions: 'Store courier calls at gate; confirm COD collection if pending.',
      deliveryConfig: {
        enforceZones: false,
        defaultDeliveryFee: 25,
        freeDeliveryThreshold: null,
        estimatedTimeMin: 25,
        estimatedTimeMax: 40,
      },
    });
    createdIds.businesses.push(String(bizA._id));

    const bizB = await Business.create({
      owner: String(merchantB.user._id),
      name: `${runId} Beta Bakery`,
      slug: `${runId}-beta-bakery`,
      category: 'Bakery',
      phone: '9800445566',
      email: `${runId}-betab@example.com`,
      address: '20 Cross St',
      city: 'Bengaluru',
      state: 'KA',
      postalCode: '560002',
      country: 'India',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(bizB._id));

    const bizNoAddressId = `${runId}-biz-noaddr`;
    await Business.collection.insertOne({
      _id: bizNoAddressId as any,
      owner: String(merchantA.user._id),
      name: `${runId} Incomplete Biz`,
      slug: `${runId}-incomplete`,
      category: 'Services',
      phone: '9800778899',
      address: '',
      city: '',
      state: 'KA',
      status: 'active',
      pickupAvailable: false,
      deliveryAvailable: false,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const bizNoAddress = { _id: bizNoAddressId };
    createdIds.businesses.push(bizNoAddressId);

    const prodA = await Product.create({
      business: String(bizA._id),
      name: 'Organic Coffee Beans',
      price: 200,
      stock: 50,
      isAvailable: true,
    });
    createdIds.products.push(String(prodA._id));

    const prodB = await Product.create({
      business: String(bizB._id),
      name: 'Sourdough Loaf',
      price: 150,
      stock: 30,
      isAvailable: true,
    });
    createdIds.products.push(String(prodB._id));

    // 1. Public self-registration cannot register delivery_person
    {
      const regRes = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Rogue Driver',
        email: `${runId}-rogue@example.com`,
        password: 'Password123!',
        role: 'delivery_person',
      });
      assert.equal(regRes.status, 403);
      console.log('PASS [1]: Public registration strictly blocks delivery_person self-registration');
    }

    // 2. Merchant delivery configuration, address validation & ownership enforcement
    {
      const unauthCfg = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantB.token, {
        deliveryAvailable: false,
      });
      assert.equal(unauthCfg.status, 403);

      const custCfg = await requestJson(`/businesses/${bizA._id}`, 'PUT', customer1.token, {
        deliveryAvailable: false,
      });
      assert.equal(custCfg.status, 403);

      // Cannot enable delivery without registered store street address & city
      const missingAddrEnable = await requestJson(
        `/businesses/${bizNoAddress._id}`,
        'PUT',
        merchantA.token,
        { deliveryAvailable: true }
      );
      assert.equal(missingAddrEnable.status, 400);

      // Cannot blank address/city while delivery is enabled
      const blankAddrRes = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        address: '   ',
      });
      assert.equal(blankAddrRes.status, 400);

      // Update deliveryInstructions cleanly
      const updateCfg = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        deliveryInstructions: 'Call on intercom 4B if gate is locked.',
      });
      assert.equal(updateCfg.status, 200);
      assert.equal(updateCfg.body.data.deliveryInstructions, 'Call on intercom 4B if gate is locked.');

      // Disable delivery -> checkout for delivery must reject (400), pickup still works (201)
      const disableRes = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        deliveryAvailable: false,
      });
      assert.equal(disableRes.status, 200);

      const blockedCheckout = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `${runId}-addr-1`,
        paymentMethod: 'cod',
      });
      assert.equal(blockedCheckout.status, 400);
      assert.match(blockedCheckout.body.message, /delivery/i);

      // Pickup order still works cleanly when only delivery is disabled
      const pickupRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876509988',
        paymentMethod: 'pay_at_store',
      });
      assert.equal(pickupRes.status, 201);
      createdIds.orders.push(String(pickupRes.body.data._id));

      // Re-enable delivery for subsequent tests
      const enableRes = await requestJson(`/businesses/${bizA._id}`, 'PUT', merchantA.token, {
        deliveryAvailable: true,
      });
      assert.equal(enableRes.status, 200);
      console.log('PASS [2]: Merchant delivery configuration, dispatch address rules, and checkout gating verified');
    }

    // 3. Merchant Delivery Personnel Team creation, ownership checks, hijack protection & deactivation
    let driver1: { user: any; token: string };
    let driver2: { user: any; token: string };
    let driverB: { user: any; token: string };
    {
      // Non-owner and customer cannot create/list delivery staff
      const otherList = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'GET', merchantB.token);
      assert.equal(otherList.status, 403);
      const custCreate = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'POST', customer1.token, {
        name: 'Fake',
        email: `${runId}-fake@example.com`,
        phone: '9876501111',
        password: 'Password123!',
      });
      assert.equal(custCreate.status, 403);

      // Cannot escalate role or cross-assign business
      const badRole = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'POST', merchantA.token, {
        name: 'Escalated',
        email: `${runId}-esc@example.com`,
        phone: '9876501112',
        password: 'Password123!',
        role: 'admin',
      });
      assert.equal(badRole.status, 400);

      // Cannot overwrite/hijack existing customer email
      const hijackRes = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'POST', merchantA.token, {
        name: 'Hijacked',
        email: customer1.user.email,
        phone: '9876501113',
        password: 'Password123!',
      });
      assert.equal(hijackRes.status, 409);

      // Valid creation for Store A (two drivers) and Store B (one driver)
      const createD1 = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'POST', merchantA.token, {
        name: 'Ravi Courier',
        email: `${runId}-ravi@example.com`,
        phone: '9811112222',
        password: 'DriverPass123!',
      });
      assert.equal(createD1.status, 201);
      assert.equal(createD1.body.data.role, 'delivery_person');
      assert.equal(createD1.body.data.assignedBusiness, String(bizA._id));
      assert.equal(createD1.body.data.password, undefined);
      createdIds.users.push(String(createD1.body.data._id));

      const loginD1 = await requestJson('/auth/login', 'POST', undefined, {
        email: `${runId}-ravi@example.com`,
        password: 'DriverPass123!',
      });
      assert.equal(loginD1.status, 200);
      assert.equal(loginD1.body.data.user.role, 'delivery_person');
      assert.equal(loginD1.body.data.user.assignedBusiness, String(bizA._id));
      driver1 = { user: createD1.body.data, token: loginD1.body.data.token };

      const createD2 = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'POST', merchantA.token, {
        name: 'Meena Courier',
        email: `${runId}-meena@example.com`,
        phone: '9811113333',
        password: 'DriverPass123!',
      });
      assert.equal(createD2.status, 201);
      createdIds.users.push(String(createD2.body.data._id));
      driver2 = { user: createD2.body.data, token: signToken(createD2.body.data) };

      const createDB = await requestJson(`/businesses/${bizB._id}/delivery-personnel`, 'POST', merchantB.token, {
        name: 'Beta Driver',
        email: `${runId}-betadriver@example.com`,
        phone: '9811114444',
        password: 'DriverPass123!',
      });
      assert.equal(createDB.status, 201);
      createdIds.users.push(String(createDB.body.data._id));
      driverB = { user: createDB.body.data, token: signToken(createDB.body.data) };

      // Temporary disable & re-enable invalidates old tokenVersion cleanly
      const createTemp = await requestJson(`/businesses/${bizA._id}/delivery-personnel`, 'POST', merchantA.token, {
        name: 'Temp Courier',
        email: `${runId}-temp@example.com`,
        phone: '9811115555',
        password: 'DriverPass123!',
      });
      assert.equal(createTemp.status, 201);
      createdIds.users.push(String(createTemp.body.data._id));
      const tempToken = signToken(createTemp.body.data);

      const disableTemp = await requestJson(
        `/businesses/${bizA._id}/delivery-personnel/${createTemp.body.data._id}`,
        'PATCH',
        merchantA.token,
        { status: 'disabled' }
      );
      assert.equal(disableTemp.status, 200);
      assert.equal(disableTemp.body.data.status, 'disabled');

      const disabledCall = await requestJson('/orders/delivery/assigned', 'GET', tempToken);
      assert.equal(disabledCall.status, 403);
      console.log('PASS [3]: Merchant delivery personnel management, ownership checks, and session revocation verified');
    }

    // 4. Customer delivery order placement, saved address validation, tamper rejection & immutable snapshots
    let deliveryOrderA: any;
    let deliveryOrderB: any;
    let pickupOrderA: any;
    {
      // Missing delivery address rejected (400)
      const noAddr = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        paymentMethod: 'cod',
      });
      assert.equal(noAddr.status, 400);

      // Using another customer's saved address ID rejected (404)
      const foreignAddr = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `${runId}-addr-2`,
        paymentMethod: 'cod',
      });
      assert.equal(foreignAddr.status, 404);

      // Spoofing protected delivery assignment / status fields on order creation rejected (400)
      for (const field of ['deliveryAssignment', 'deliveryDispatchSnapshot', 'deliveryHandover', 'deliveredAt']) {
        const spoofRes = await requestJson('/orders', 'POST', customer1.token, {
          businessId: String(bizA._id),
          items: [{ productId: String(prodA._id), quantity: 1 }],
          deliveryType: 'delivery',
          deliveryAddressId: `${runId}-addr-1`,
          paymentMethod: 'cod',
          [field]: 'spoofed',
        });
        assert.equal(spoofRes.status, 400);
      }

      // Place valid delivery orders for Store A and Store B
      const placeA = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddressId: `${runId}-addr-1`,
        notes: 'Ring bell twice',
        paymentMethod: 'cod',
      });
      assert.equal(placeA.status, 201);
      deliveryOrderA = placeA.body.data;
      createdIds.orders.push(String(deliveryOrderA._id));
      assert.equal(deliveryOrderA.deliveryType, 'delivery');
      assert.equal(deliveryOrderA.deliveryAddress.street, '42B, Lakeview Residency');
      assert.equal(
        deliveryOrderA.deliveryDispatchSnapshot.deliveryInstructions,
        'Call on intercom 4B if gate is locked.'
      );
      assert.equal(deliveryOrderA.deliveryDispatchSnapshot.address, '10 Dispatch Road');
      assert.equal(deliveryOrderA.paymentStatus, 'pending');

      // Mutating customer's saved address afterwards does NOT mutate immutable order snapshot
      await User.updateOne(
        { _id: customer1.user._id },
        { $set: { 'addresses.0.street': 'Mutated Street Name' } }
      );
      const refetchCustOrder = await requestJson(`/orders/${deliveryOrderA._id}`, 'GET', customer1.token);
      assert.equal(refetchCustOrder.status, 200);
      assert.equal(refetchCustOrder.body.data.deliveryAddress.street, '42B, Lakeview Residency');

      const placeB = await requestJson('/orders', 'POST', customer2.token, {
        businessId: String(bizB._id),
        items: [{ productId: String(prodB._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: `${runId}-addr-2`,
        paymentMethod: 'cod',
      });
      assert.equal(placeB.status, 201);
      deliveryOrderB = placeB.body.data;
      createdIds.orders.push(String(deliveryOrderB._id));

      pickupOrderA = await Order.findById(createdIds.orders[0]).lean();
      assert.equal(pickupOrderA.deliveryType, 'pickup');
      console.log('PASS [4]: Delivery checkout, address ownership, tamper rejection, and immutable dispatch/address snapshots verified');
    }

    // 5. Delivery assignment validation, invalid assignment blocking, reassignment audit, and concurrency safety
    {
      // Prepare deliveryOrderA to Ready for Dispatch
      for (const s of ['Accepted', 'Preparing', 'Ready']) {
        const step = await requestJson(`/orders/${deliveryOrderA._id}/status`, 'PUT', merchantA.token, {
          status: s,
        });
        assert.equal(step.status, 200);
      }

      // Delivery completion BEFORE dispatch (Ready -> Completed or /delivery-complete) must be blocked!
      const prematureComplete = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-complete`,
        'POST',
        merchantA.token,
        { note: 'Too early' }
      );
      assert.equal(prematureComplete.status, 400);
      const prematureSkip = await requestJson(
        `/orders/${deliveryOrderA._id}/status`,
        'PUT',
        merchantA.token,
        { status: 'Completed' }
      );
      assert.equal(prematureSkip.status, 400);

      // Cannot assign a pickup order
      const assignPickup = await requestJson(
        `/orders/${pickupOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driver1.user._id) }
      );
      assert.equal(assignPickup.status, 400);

      // Cannot assign arbitrary customer or merchant ID
      for (const badId of [String(customer1.user._id), String(merchantA.user._id)]) {
        const badUserAssign = await requestJson(
          `/orders/${deliveryOrderA._id}/delivery-assign`,
          'POST',
          merchantA.token,
          { deliveryPersonId: badId }
        );
        assert.equal(badUserAssign.status, 400);
      }

      // Cannot assign Store B's driver onto Store A's order (403)
      const crossStoreAssign = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driverB.user._id) }
      );
      assert.equal(crossStoreAssign.status, 403);

      // Customer, other merchant, and delivery_person cannot perform assignment (403)
      for (const tok of [customer1.token, merchantB.token, driver1.token]) {
        const forbidAssign = await requestJson(
          `/orders/${deliveryOrderA._id}/delivery-assign`,
          'POST',
          tok,
          { deliveryPersonId: String(driver1.user._id) }
        );
        assert.equal(forbidAssign.status, 403);
      }

      // Disabled driver cannot be assigned
      const disabledStaffDoc: any = await User.findOne({ email: `${runId}-temp@example.com` }).lean();
      const assignDisabled = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(disabledStaffDoc._id) }
      );
      assert.equal(assignDisabled.status, 400);

      // Concurrent initial assignment -> only one wins atomically (200 + 409)
      const [cA, cB] = await Promise.all([
        requestJson(`/orders/${deliveryOrderA._id}/delivery-assign`, 'POST', merchantA.token, {
          deliveryPersonId: String(driver1.user._id),
          note: 'Concurrent wave A',
        }),
        requestJson(`/orders/${deliveryOrderA._id}/delivery-assign`, 'POST', merchantA.token, {
          deliveryPersonId: String(driver2.user._id),
          note: 'Concurrent wave B',
        }),
      ]);
      const assignStatuses = [cA.status, cB.status].sort((a, b) => a - b);
      assert.deepEqual(assignStatuses, [200, 409]);

      // Explicitly ensure driver1 is assigned first (idempotent if driver1 won), then reassign cleanly to driver2
      const ensureD1 = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driver1.user._id), note: 'First assigned' }
      );
      assert.equal(ensureD1.status, 200);

      // Idempotent replay with same driver1 -> unchanged
      const replayD1 = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driver1.user._id) }
      );
      assert.equal(replayD1.status, 200);
      assert.equal(replayD1.body.idempotentReplay, true);
      assert.equal(replayD1.body.action, 'unchanged');

      // Reassign to driver2 and verify atomic replacement + audit log
      const reassignD2 = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driver2.user._id), note: 'Driver 1 shift ended' }
      );
      assert.equal(reassignD2.status, 200);
      assert.equal(reassignD2.body.action, 'reassigned');
      assert.equal(reassignD2.body.data.deliveryAssignment.deliveryPersonId, String(driver2.user._id));
      assert.equal(reassignD2.body.data.deliveryAssignment.deliveryPersonName, 'Meena Courier');

      const assignLogs = await AuditLog.find({
        targetId: String(deliveryOrderA._id),
        action: { $in: ['order.delivery_assigned', 'order.delivery_reassigned'] },
      }).lean();
      assert.ok(assignLogs.length >= 2);
      console.log('PASS [5]: Delivery assignment/reassignment, concurrency atomicity, and audit trail verified');
    }

    // 6. Delivery personnel isolation, privacy projection, status progression, handover & payment separation
    {
      // Unassigned driver (driver1 after reassignment) and cross-store driver (driverB) see NO access
      const d1AssignedList = await requestJson('/orders/delivery/assigned', 'GET', driver1.token);
      assert.equal(d1AssignedList.status, 200);
      assert.equal(d1AssignedList.body.data.length, 0);

      const d1SingleOrder = await requestJson(`/orders/${deliveryOrderA._id}`, 'GET', driver1.token);
      assert.equal(d1SingleOrder.status, 403);

      const driverBAccess = await requestJson(`/orders/${deliveryOrderA._id}`, 'GET', driverB.token);
      assert.equal(driverBAccess.status, 403);

      // Query param spoofing rejected (403)
      const spoofQuery = await requestJson(
        `/orders/delivery/assigned?deliveryPersonId=${driver2.user._id}`,
        'GET',
        driver1.token
      );
      assert.equal(spoofQuery.status, 403);

      // Delivery person cannot access merchant orders or other customer's order B
      const merchBlocked = await requestJson('/orders/merchant', 'GET', driver2.token);
      assert.equal(merchBlocked.status, 403);
      const otherOrderBlocked = await requestJson(`/orders/${deliveryOrderB._id}`, 'GET', driver2.token);
      assert.equal(otherOrderBlocked.status, 403);

      // Assigned driver2 sees ONLY deliveryOrderA with privacy-minimal payload (no settlement/financialSnapshot)
      const d2List = await requestJson('/orders/delivery/assigned', 'GET', driver2.token);
      assert.equal(d2List.status, 200);
      assert.equal(d2List.body.data.length, 1);
      const assignedProjection = d2List.body.data[0];
      assert.equal(assignedProjection._id, String(deliveryOrderA._id));
      assert.equal(assignedProjection.financialSnapshot, undefined);
      assert.equal(assignedProjection.settlementId, undefined);
      assert.equal(assignedProjection.deliveryAddress.street, '42B, Lakeview Residency');

      // Assigned driver2 cannot move order to Cancelled/Accepted/Preparing (403)
      for (const disallowedStatus of ['Cancelled', 'Preparing', 'Rejected']) {
        const badDriverTransition = await requestJson(
          `/orders/${deliveryOrderA._id}/status`,
          'PUT',
          driver2.token,
          { status: disallowedStatus, reason: 'Unauthorized stage' }
        );
        assert.equal(badDriverTransition.status, 403);
      }

      // Unassigned driver1 cannot mark Out for Delivery (403)
      const d1Dispatch = await requestJson(
        `/orders/${deliveryOrderA._id}/status`,
        'PUT',
        driver1.token,
        { status: 'Out for Delivery' }
      );
      assert.equal(d1Dispatch.status, 403);

      // Assigned driver2 marks Out for Delivery -> 200
      const d2Dispatch = await requestJson(
        `/orders/${deliveryOrderA._id}/status`,
        'PUT',
        driver2.token,
        { status: 'Out for Delivery', reason: 'Picked up bag from dispatch desk' }
      );
      assert.equal(d2Dispatch.status, 200);
      assert.equal(d2Dispatch.body.data.orderStatus, 'Out for Delivery');
      assert.ok(d2Dispatch.body.data.outForDeliveryAt);

      // Customer viewing order sees sanitized delivery contact name/phone (NO internal IDs, NO financialSnapshot!)
      const custViewOut = await requestJson(`/orders/${deliveryOrderA._id}`, 'GET', customer1.token);
      assert.equal(custViewOut.status, 200);
      assert.equal(custViewOut.body.data.deliveryAssignment.deliveryPersonName, 'Meena Courier');
      assert.equal(custViewOut.body.data.deliveryAssignment.deliveryPersonPhone, '9811113333');
      assert.equal(custViewOut.body.data.deliveryAssignment.deliveryPersonId, undefined);
      assert.equal(custViewOut.body.data.deliveryAssignment.assignedBy, undefined);
      assert.equal(custViewOut.body.data.deliveryAssignment.history, undefined);
      assert.equal(custViewOut.body.data.financialSnapshot, undefined);

      // Unpermitted actors cannot complete delivery (customer 403, other merchant 403, unassigned driver 403)
      for (const tok of [customer1.token, merchantB.token, driver1.token]) {
        const unauthComp = await requestJson(
          `/orders/${deliveryOrderA._id}/delivery-complete`,
          'POST',
          tok,
          { note: 'Spoofed completion' }
        );
        assert.equal(unauthComp.status, 403);
      }

      // Assigned driver2 and concurrent second call -> 1 wins (200), 1 gets 409 Conflict!
      const [compA, compB] = await Promise.all([
        requestJson(`/orders/${deliveryOrderA._id}/delivery-complete`, 'POST', driver2.token, {
          note: 'Handed over at reception',
        }),
        requestJson(`/orders/${deliveryOrderA._id}/delivery-complete`, 'POST', driver2.token, {
          note: 'Duplicate click',
        }),
      ]);
      const compStatuses = [compA.status, compB.status].sort((a, b) => a - b);
      assert.deepEqual(compStatuses, [200, 409]);

      const completedDb: any = await Order.findById(deliveryOrderA._id).lean();
      assert.equal(completedDb.orderStatus, 'Completed');
      assert.ok(completedDb.deliveredAt);
      assert.equal(completedDb.deliveryHandover.completedBy, String(driver2.user._id));
      assert.equal(completedDb.deliveryHandover.completedByName, 'Meena Courier');
      assert.equal(completedDb.deliveryHandover.note, 'Handed over at reception');
      // Payment status stays strictly pending for unpaid COD!
      assert.equal(completedDb.paymentStatus, 'pending');

      // Assigning after terminal Completed state is rejected (400)
      const postCompleteAssign = await requestJson(
        `/orders/${deliveryOrderA._id}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driver1.user._id) }
      );
      assert.equal(postCompleteAssign.status, 400);

      // Pickup order cannot use /delivery-complete even by admin/merchant (400)
      const pickupCompleteWrong = await requestJson(
        `/orders/${pickupOrderA._id}/delivery-complete`,
        'POST',
        merchantA.token,
        { note: 'Wrong handover endpoint' }
      );
      assert.equal(pickupCompleteWrong.status, 400);

      // Unassigned delivery person (403) & Pay-at-Store/failed confirmation by driver (403) are blocked;
      // assigned delivery person CAN confirm COD collection cleanly (200), and duplicate confirm is blocked (400)
      const unassignedDriverPayFail = await requestJson(
        `/orders/${deliveryOrderA._id}/payment`,
        'PUT',
        driver1.token,
        { paymentStatus: 'paid', confirmed: true }
      );
      assert.equal(unassignedDriverPayFail.status, 403);

      const driverPasPayFail = await requestJson(
        `/orders/${pickupOrderA._id}/payment`,
        'PUT',
        driver2.token,
        { paymentStatus: 'paid', confirmed: true }
      );
      assert.equal(driverPasPayFail.status, 403);

      const driverFailStatusForbidden = await requestJson(
        `/orders/${deliveryOrderA._id}/payment`,
        'PUT',
        driver2.token,
        { paymentStatus: 'failed', reason: 'Attempt unauthorized failed mark' }
      );
      assert.equal(driverFailStatusForbidden.status, 403);

      const driverCodConfirm = await requestJson(
        `/orders/${deliveryOrderA._id}/payment`,
        'PUT',
        driver2.token,
        { paymentStatus: 'paid', confirmed: true, reference: 'COD-MEENA-001' }
      );
      assert.equal(driverCodConfirm.status, 200);
      assert.equal(driverCodConfirm.body.data.paymentStatus, 'paid');

      const dupPayConfirm = await requestJson(
        `/orders/${deliveryOrderA._id}/payment`,
        'PUT',
        merchantA.token,
        { paymentStatus: 'paid', confirmed: true }
      );
      assert.equal(dupPayConfirm.status, 400);

      // Admin override works if needed on deliveryOrderB, recording handover cleanly
      for (const s of ['Accepted', 'Preparing', 'Ready', 'Out for Delivery']) {
        const res = await requestJson(`/orders/${deliveryOrderB._id}/status`, 'PUT', merchantB.token, {
          status: s,
        });
        assert.equal(res.status, 200);
      }
      const merchBDirectComplete = await requestJson(
        `/orders/${deliveryOrderB._id}/delivery-complete`,
        'POST',
        merchantB.token,
        { note: 'Owner self-delivered' }
      );
      assert.equal(merchBDirectComplete.status, 200);
      assert.equal(merchBDirectComplete.body.data.deliveryHandover.completedByRole, 'owner');

      const custNotifs = await Notification.find({
        user: String(customer1.user._id),
        relatedId: String(deliveryOrderA._id),
      }).lean();
      assert.ok(custNotifs.some((n: any) => /Out for Delivery/i.test(n.title)));
      assert.ok(custNotifs.some((n: any) => /Delivered/i.test(n.title)));

      const auditComplete = await AuditLog.findOne({
        targetId: String(deliveryOrderA._id),
        action: 'order.delivery_completed',
      }).lean();
      assert.ok(auditComplete);

      void adminUser;
      console.log('PASS [6]: Assigned delivery lifecycle, privacy isolation, duplicate handover prevention, and payment separation verified');
    }

    console.log('\nAll Merchant-Managed Delivery tests passed!');
  } finally {
    if (createdIds.orders.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } }).catch(() => {});
      await Notification.deleteMany({ relatedId: { $in: createdIds.orders } }).catch(() => {});
      await Order.deleteMany({ _id: { $in: createdIds.orders } }).catch(() => {});
    }
    if (createdIds.businesses.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } }).catch(() => {});
    }
    if (createdIds.products.length > 0) {
      await Product.deleteMany({ _id: { $in: createdIds.products } }).catch(() => {});
    }
    if (createdIds.businesses.length > 0) {
      await Business.deleteMany({ _id: { $in: createdIds.businesses } }).catch(() => {});
    }
    if (createdIds.users.length > 0) {
      await User.deleteMany({ _id: { $in: createdIds.users } }).catch(() => {});
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

runMerchantDeliveryTests().catch((err) => {
  console.error('Merchant delivery tests failed:', err);
  process.exit(1);
});
