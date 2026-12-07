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
  Category,
  DeliveryZone,
  Notification,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import deliveryProviderRoutes from '../routes/deliveryProvider.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import orderRoutes from '../routes/order.routes.js';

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

async function runSuperAdminDeliverySettingsTests() {
  const runId = Date.now();
  const prevDeliveryProviderMode = process.env.DELIVERY_PROVIDER_MODE;
  process.env.DELIVERY_PROVIDER_MODE = 'disabled';

  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_delivery_test_${runId}`);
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
      DeliveryZone.init(),
      Order.init(),
      PlatformSetting.init(),
      AuditLog.init(),
      Notification.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/admin', adminRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);
    app.use('/api/delivery-provider', deliveryProviderRoutes);
    app.use('/api/orders', orderRoutes);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server!.address() as any;
    const baseUrl = `http://127.0.0.1:${address.port}/api`;

    const hash = await bcrypt.hash('TestPass123!', 10);
    const [superAdmin, stdAdmin, merchantA, merchantB, customer] = await User.insertMany([
      {
        _id: `u_sa_${runId}`,
        name: 'Delivery SuperAdmin',
        email: `sa_del_${runId}@localhub.test`,
        password: hash,
        role: 'superadmin',
        status: 'active',
      },
      {
        _id: `u_adm_${runId}`,
        name: 'Regular Admin',
        email: `adm_del_${runId}@localhub.test`,
        password: hash,
        role: 'admin',
        status: 'active',
      },
      {
        _id: `u_ma_${runId}`,
        name: 'Merchant Alpha',
        email: `ma_del_${runId}@localhub.test`,
        password: hash,
        role: 'owner',
        status: 'active',
      },
      {
        _id: `u_mb_${runId}`,
        name: 'Merchant Beta',
        email: `mb_del_${runId}@localhub.test`,
        password: hash,
        role: 'owner',
        status: 'active',
      },
      {
        _id: `u_cust_${runId}`,
        name: 'Kiran Buyer',
        email: `cust_del_${runId}@localhub.test`,
        password: hash,
        role: 'customer',
        status: 'active',
      },
    ]);

    const sign = (u: any) =>
      jwt.sign(
        { id: String(u._id), role: u.role, email: u.email, tokenVersion: u.tokenVersion ?? 0 },
        getJwtSecret(),
        { expiresIn: '2h' }
      );

    const saToken = sign(superAdmin);
    const admToken = sign(stdAdmin);
    const merchToken = sign(merchantA);
    const custToken = sign(customer);

    const request = async (method: string, path: string, token: string | null, body?: any) => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    };

    await Category.create({
      _id: `cat_del_${runId}`,
      name: 'Fresh Produce',
      slug: `fresh-produce-${runId}`,
      isActive: true,
    });

    // bizCustom: Custom merchant fee (₹25 storewide + business zone for 560001 at ₹20)
    // bizPlatform: Delegates to platform defaults (usePlatformDefaults: true)
    const [bizCustom, bizPlatform] = await Business.insertMany([
      {
        _id: `biz_custom_${runId}`,
        owner: String(merchantA._id),
        name: 'Custom Zone Grocer',
        slug: `custom-grocer-${runId}`,
        category: 'Fresh Produce',
        description: 'Merchant with custom zones',
        address: '10 MG Road, Bengaluru',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        latitude: 12.9716,
        longitude: 77.5946,
        phone: '+919800011111',
        email: `custom.${runId}@localhub.test`,
        status: 'active',
        isVerified: true,
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderAmount: 0,
        deliveryConfig: {
          enforceZones: true,
          usePlatformDefaults: false,
          defaultDeliveryFee: 25,
          freeDeliveryThreshold: null,
          thirdPartyDeliveryEnabled: true,
        },
        paymentSettings: {
          codEnabled: true,
          payAtStoreEnabled: true,
        },
      },
      {
        _id: `biz_plat_${runId}`,
        owner: String(merchantB._id),
        name: 'Platform Standard Store',
        slug: `platform-store-${runId}`,
        category: 'Fresh Produce',
        description: 'Merchant inheriting platform delivery defaults',
        address: '22 Brigade Road, Bengaluru',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        latitude: 12.9718,
        longitude: 77.607,
        phone: '+919800022222',
        email: `platform.${runId}@localhub.test`,
        status: 'active',
        isVerified: true,
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderAmount: 0,
        deliveryConfig: {
          enforceZones: false,
          usePlatformDefaults: true,
          defaultDeliveryFee: 0,
          freeDeliveryThreshold: null,
          thirdPartyDeliveryEnabled: false,
        },
        paymentSettings: {
          codEnabled: true,
          payAtStoreEnabled: true,
        },
      },
    ]);

    const [prodCustom, prodPlatform] = await Product.insertMany([
      {
        _id: `prod_c_${runId}`,
        business: String(bizCustom._id),
        name: 'Organic Honey',
        category: 'Fresh Produce',
        price: 200,
        stock: 50,
        trackInventory: true,
        isAvailable: true,
        sku: `HON-${runId}`,
      },
      {
        _id: `prod_p_${runId}`,
        business: String(bizPlatform._id),
        name: 'Cold Pressed Oil',
        category: 'Fresh Produce',
        price: 200,
        stock: 50,
        trackInventory: true,
        isAvailable: true,
        sku: `OIL-${runId}`,
      },
    ]);

    const bizCustomZone = await DeliveryZone.create({
      _id: `bz_custom_${runId}`,
      scope: 'business',
      business: String(bizCustom._id),
      name: 'Merchant Central Zone',
      description: 'Store specific PIN 560001 pricing',
      zoneType: 'pincode',
      postalCodes: ['560001'],
      pricingType: 'fixed',
      deliveryFee: 20,
      minOrderAmount: 50,
      freeDeliveryThreshold: 1000,
      estimatedTimeMin: 20,
      estimatedTimeMax: 35,
      isActive: true,
    });

    // -------------------------------------------------------------
    // 1. Authorization Checks & Third-Party Unconfigured State
    // -------------------------------------------------------------
    assert.equal((await request('GET', '/admin/superadmin/delivery/settings', admToken)).status, 403);
    assert.equal((await request('GET', '/admin/superadmin/delivery/settings', merchToken)).status, 403);
    assert.equal((await request('PUT', '/admin/superadmin/delivery/settings', merchToken, { defaultDeliveryCharge: 10 })).status, 403);

    const initOverview = await request('GET', '/admin/superadmin/delivery/settings', saToken);
    assert.equal(initOverview.status, 200);
    assert.equal(initOverview.json.data.deliveryConfig.currency, 'INR');
    assert.equal(initOverview.json.data.thirdPartyProvider.configured, false);
    assert.equal(initOverview.json.data.thirdPartyProvider.mode, 'disabled');

    // -------------------------------------------------------------
    // 2. Global Validation Rejects Negative / Invalid Values
    // -------------------------------------------------------------
    assert.equal(
      (await request('PUT', '/admin/superadmin/delivery/settings', saToken, { defaultDeliveryCharge: -15 })).status,
      400
    );
    assert.equal(
      (await request('PUT', '/admin/superadmin/delivery/settings', saToken, { minOrderAmountForDelivery: -5 })).status,
      400
    );
    assert.equal(
      (await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
        defaultEstimatedTimeMin: 60,
        defaultEstimatedTimeMax: 30,
      })).status,
      400
    );
    assert.equal(
      (await request('PUT', '/admin/superadmin/delivery/settings', saToken, { maxDeliveryDistanceKm: 0 })).status,
      400
    );
    // Cannot enforce global service areas before active platform zone exists
    assert.equal(
      (await request('PUT', '/admin/superadmin/delivery/settings', saToken, { enforceGlobalServiceAreas: true })).status,
      400
    );

    const updateGlobalRes = await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
      defaultDeliveryCharge: 45,
      minOrderAmountForDelivery: 150,
      freeDeliveryThreshold: 600,
      defaultEstimatedTimeMin: 30,
      defaultEstimatedTimeMax: 45,
      maxDeliveryDistanceKm: 15,
      reason: 'Configure baseline INR delivery policy',
    });
    assert.equal(updateGlobalRes.status, 200);
    assert.equal(updateGlobalRes.json.data.deliveryConfig.defaultDeliveryCharge, 45);
    assert.equal(updateGlobalRes.json.data.deliveryConfig.minOrderAmountForDelivery, 150);

    // Confirm merchant-specific custom config was NOT overwritten
    const bizCustomReloaded = await Business.findById(bizCustom._id).lean();
    assert.equal(bizCustomReloaded?.deliveryConfig?.defaultDeliveryFee, 25);

    // -------------------------------------------------------------
    // 3. Platform Delivery Zone Creation, Validation & Conflict Guards
    // -------------------------------------------------------------
    assert.equal(
      (
        await request('POST', '/admin/superadmin/delivery/zones', saToken, {
          scope: 'platform',
          name: 'Bad PIN Zone',
          zoneType: 'pincode',
          postalCodes: ['!@#'],
          deliveryFee: 20,
        })
      ).status,
      400
    );

    const platZoneRes = await request('POST', '/admin/superadmin/delivery/zones', saToken, {
      scope: 'platform',
      name: 'Bengaluru Metro Core',
      description: 'Core platform delivery service PINs',
      zoneType: 'pincode',
      postalCodes: ['560001', '560002'],
      pricingType: 'fixed',
      deliveryFee: 30,
      minOrderAmount: 100,
      freeDeliveryThreshold: 500,
      estimatedTimeMin: 25,
      estimatedTimeMax: 40,
      isActive: true,
    });
    assert.equal(platZoneRes.status, 201);
    const platZoneId = platZoneRes.json.data._id;

    // Duplicate name rejected
    assert.equal(
      (
        await request('POST', '/admin/superadmin/delivery/zones', saToken, {
          scope: 'platform',
          name: 'Bengaluru Metro Core',
          zoneType: 'pincode',
          postalCodes: ['560009'],
          deliveryFee: 30,
        })
      ).status,
      400
    );

    // Conflicting active PIN code rejected
    assert.equal(
      (
        await request('POST', '/admin/superadmin/delivery/zones', saToken, {
          scope: 'platform',
          name: 'Conflicting Zone',
          zoneType: 'pincode',
          postalCodes: ['560001'],
          deliveryFee: 35,
        })
      ).status,
      400
    );

    // -------------------------------------------------------------
    // 4. Checkout Precedence & Backend Manipulation Protection
    // -------------------------------------------------------------
    // A) Custom Business Zone (PIN 560001 on bizCustom): charge must be ₹20 even if client spoofs 0
    const customOrderRes = await request('POST', '/orders', custToken, {
      businessId: String(bizCustom._id),
      items: [{ productId: String(prodCustom._id), quantity: 1 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      deliveryAddress: {
        street: '10 Church St',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
      },
      phone: '9988776655',
      deliveryFee: 0,
      deliveryCharge: 0,
    });
    assert.equal(customOrderRes.status, 201);
    assert.equal(customOrderRes.json.data.deliveryFee, 20, 'Business zone fee (₹20) must beat platform zone (₹30) & global default (₹45)');
    assert.equal(customOrderRes.json.data.totalAmount, 220);

    // B) Platform Zone Precedence (bizPlatform in PIN 560001, subtotal 200 >= min 150): charge must be ₹30
    const platZoneOrderRes = await request('POST', '/orders', custToken, {
      businessId: String(bizPlatform._id),
      items: [{ productId: String(prodPlatform._id), quantity: 1 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      deliveryAddress: {
        street: '15 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
      },
      phone: '9988776655',
      deliveryFee: -50,
    });
    assert.equal(platZoneOrderRes.status, 201);
    const platZoneOrderId = platZoneOrderRes.json.data._id;
    assert.equal(platZoneOrderRes.json.data.deliveryFee, 30, 'Platform zone fee (₹30) must apply');
    assert.equal(platZoneOrderRes.json.data.totalAmount, 230);

    // C) Free threshold valid (bizPlatform PIN 560001, subtotal 3 * 200 = 600 >= 500): fee ₹0
    const freePlatOrderRes = await request('POST', '/orders', custToken, {
      businessId: String(bizPlatform._id),
      items: [{ productId: String(prodPlatform._id), quantity: 3 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      deliveryAddress: {
        street: '18 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
      },
      phone: '9988776655',
    });
    assert.equal(freePlatOrderRes.status, 201);
    assert.equal(freePlatOrderRes.json.data.deliveryFee, 0);

    // D) Global default fallback (bizPlatform outside platform PINs while enforceGlobalServiceAreas: false) -> ₹45
    const fallbackOrderRes = await request('POST', '/orders', custToken, {
      businessId: String(bizPlatform._id),
      items: [{ productId: String(prodPlatform._id), quantity: 1 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      deliveryAddress: {
        street: '20 Whitefield Rd',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560066',
      },
      phone: '9988776655',
    });
    assert.equal(fallbackOrderRes.status, 201);
    assert.equal(fallbackOrderRes.json.data.deliveryFee, 45, 'Global default charge (₹45) applies outside platform zones when boundary enforcement is off');

    // E) Exceeds global max distance (15 km) -> rejected at checkout
    const tooFarCheck = await request('POST', '/delivery-zones/check', custToken, {
      businessId: String(bizPlatform._id),
      deliveryType: 'delivery',
      address: {
        street: 'Far Outskirts',
        city: 'Bengaluru',
        postalCode: '560001',
        latitude: 13.25,
        longitude: 77.9,
      },
      subtotal: 400,
    });
    assert.equal(tooFarCheck.status, 200);
    assert.equal(tooFarCheck.json.data.deliverable, false);
    assert.equal(tooFarCheck.json.data.reasonCode, 'EXCEEDS_PLATFORM_MAX_DISTANCE');

    // -------------------------------------------------------------
    // 5. Enforce Global Service Area + Deactivated Zone + Immutable Orders
    // -------------------------------------------------------------
    const enforceRes = await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
      enforceGlobalServiceAreas: true,
      reason: 'Restrict delivery strictly to approved PIN service areas',
    });
    assert.equal(enforceRes.status, 200);

    // Outside platform PIN -> blocked for new delivery checkout
    const outsideBoundaryOrder = await request('POST', '/orders', custToken, {
      businessId: String(bizPlatform._id),
      items: [{ productId: String(prodPlatform._id), quantity: 1 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      deliveryAddress: {
        street: 'Whitefield Main',
        city: 'Bengaluru',
        postalCode: '560099',
      },
      phone: '9988776655',
    });
    assert.equal(outsideBoundaryOrder.status, 400);
    assert.equal(outsideBoundaryOrder.json.code, 'OUTSIDE_PLATFORM_SERVICE_AREA');

    // Deactivate platform zone -> checkout blocks PIN 560001 with PLATFORM_ZONE_INACTIVE
    const toggleOffRes = await request(
      'PATCH',
      `/admin/superadmin/delivery/zones/${platZoneId}/toggle`,
      saToken,
      { isActive: false, reason: 'Temporary weather pause' }
    );
    assert.equal(toggleOffRes.status, 200);
    assert.equal(toggleOffRes.json.data.isActive, false);

    const pausedCheck = await request('POST', '/delivery-zones/check', custToken, {
      businessId: String(bizPlatform._id),
      deliveryType: 'delivery',
      address: { street: 'MG Road', city: 'Bengaluru', postalCode: '560001' },
      subtotal: 300,
    });
    assert.equal(pausedCheck.status, 200);
    assert.equal(pausedCheck.json.data.deliverable, false);
    assert.equal(pausedCheck.json.data.reasonCode, 'PLATFORM_ZONE_INACTIVE');

    // Historical order snapshot & fee MUST remain intact!
    const historicalOrd = await Order.findById(platZoneOrderId).lean();
    assert.equal(historicalOrd?.deliveryFee, 30);
    assert.equal(historicalOrd?.deliverySnapshot?.finalDeliveryFee, 30);

    // Cannot hard-delete zone referenced by historical orders -> 409
    assert.equal(
      (await request('DELETE', `/admin/superadmin/delivery/zones/${platZoneId}`, saToken)).status,
      409
    );

    // Cannot tamper with historical order delivery snapshot -> 403
    assert.equal(
      (
        await request(
          'PATCH',
          `/admin/superadmin/delivery/orders/${platZoneOrderId}`,
          saToken,
          { deliveryFee: 0 }
        )
      ).status,
      403
    );

    // -------------------------------------------------------------
    // 6. Fulfilment Method Toggles & Merchant Override Audit
    // -------------------------------------------------------------
    // Pickup still works even while delivery service areas are enforced/paused
    const pickupOk = await request('POST', '/orders', custToken, {
      businessId: String(bizCustom._id),
      items: [{ productId: String(prodCustom._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '9988776655',
    });
    assert.equal(pickupOk.status, 201);
    assert.equal(pickupOk.json.data.deliveryFee, 0);

    // Merchant delivery override requires mandatory reason (>= 5 chars)
    assert.equal(
      (
        await request('PUT', `/admin/superadmin/delivery/merchants/${bizPlatform._id}`, saToken, {
          pickupAvailable: false,
          reason: 'no',
        })
      ).status,
      400
    );

    const merchOverrideRes = await request(
      'PUT',
      `/admin/superadmin/delivery/merchants/${bizPlatform._id}`,
      saToken,
      {
        pickupAvailable: false,
        reason: 'Temporarily suspending counter pickup for store renovation.',
      }
    );
    assert.equal(merchOverrideRes.status, 200);
    assert.equal(merchOverrideRes.json.data.pickupAvailable, false);
    assert.equal(merchOverrideRes.json.data.deliveryAvailable, true);

    const merchPickupBlocked = await request('POST', '/orders', custToken, {
      businessId: String(bizPlatform._id),
      items: [{ productId: String(prodPlatform._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '9988776655',
    });
    assert.equal(merchPickupBlocked.status, 400);

    // Global pickup switch blocks pickup across all stores
    await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
      pickupEnabled: false,
      enforceGlobalServiceAreas: false,
      reason: 'Platform-wide pickup maintenance',
    });
    const globalPickupBlocked = await request('POST', '/orders', custToken, {
      businessId: String(bizCustom._id),
      items: [{ productId: String(prodCustom._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '9988776655',
    });
    assert.equal(globalPickupBlocked.status, 400);
    assert.equal(globalPickupBlocked.json.code, 'PLATFORM_PICKUP_DISABLED');

    // Global delivery & merchant-managed delivery switches
    await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
      pickupEnabled: true,
      merchantDeliveryEnabled: false,
      reason: 'Testing merchant-managed delivery pause',
    });
    const merchDelPausedCheck = await request('POST', '/delivery-zones/check', custToken, {
      businessId: String(bizCustom._id),
      deliveryType: 'delivery',
      address: { street: '10 Church St', city: 'Bengaluru', postalCode: '560001' },
      subtotal: 200,
    });
    assert.equal(merchDelPausedCheck.status, 200);
    assert.equal(merchDelPausedCheck.json.data.deliverable, false);
    assert.equal(merchDelPausedCheck.json.data.reasonCode, 'MERCHANT_DELIVERY_DISABLED');

    // Re-enable merchantDelivery, disable master platformDeliveryEnabled -> checkout rejects, pickup still works
    await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
      merchantDeliveryEnabled: true,
      platformDeliveryEnabled: false,
      reason: 'Testing master platform delivery off switch',
    });
    const masterOffOrder = await request('POST', '/orders', custToken, {
      businessId: String(bizCustom._id),
      items: [{ productId: String(prodCustom._id), quantity: 1 }],
      deliveryType: 'delivery',
      paymentMethod: 'cod',
      deliveryAddress: { street: '10 Church St', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001' },
      phone: '9988776655',
    });
    assert.equal(masterOffOrder.status, 400);
    assert.equal(masterOffOrder.json.code, 'PLATFORM_DELIVERY_DISABLED');

    const pickupWhileDelOff = await request('POST', '/orders', custToken, {
      businessId: String(bizCustom._id),
      items: [{ productId: String(prodCustom._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '9988776655',
    });
    assert.equal(pickupWhileDelOff.status, 201);

    // Third-party delivery test when provider is active in mock mode but platform toggle disables it
    process.env.DELIVERY_PROVIDER_MODE = 'mock';
    await request('PUT', '/admin/superadmin/delivery/settings', saToken, {
      platformDeliveryEnabled: true,
      thirdPartyDeliveryEnabled: false,
      reason: 'Disable 3PL fulfillment platform-wide',
    });
    const tpDisabledOrder = await request('POST', '/orders', custToken, {
      businessId: String(bizCustom._id),
      items: [{ productId: String(prodCustom._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'third_party',
      paymentMethod: 'cod',
      deliveryAddress: { street: '10 Church St', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001' },
      phone: '9988776655',
    });
    assert.equal(tpDisabledOrder.status, 400);
    assert.equal(tpDisabledOrder.json.code, 'PLATFORM_THIRD_PARTY_DISABLED');

    // Audit trail recorded all actions
    const logs = await AuditLog.find({
      targetType: { $in: ['platform_setting', 'delivery_zone', 'business'] },
    }).lean();
    assert.ok(logs.length >= 6, 'Expected delivery audit logs for settings, zones, and merchant override');

    // Notification sent to merchant owner
    const merchNotifs = await Notification.find({ user: String(merchantB._id) }).lean();
    assert.ok(merchNotifs.length >= 1);

    console.log('ALL_SUPERADMIN_DELIVERY_SETTINGS_TESTS_PASSED');
  } finally {
    if (prevDeliveryProviderMode === undefined) {
      delete process.env.DELIVERY_PROVIDER_MODE;
    } else {
      process.env.DELIVERY_PROVIDER_MODE = prevDeliveryProviderMode;
    }
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

runSuperAdminDeliverySettingsTests().catch((err) => {
  console.error('SUPERADMIN_DELIVERY_SETTINGS_TEST_FAILED:', err);
  process.exit(1);
});
