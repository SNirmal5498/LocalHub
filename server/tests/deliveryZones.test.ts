import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Category,
  DeliveryZone,
  Notification,
  Offer,
  OfferRedemption,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import businessRoutes from '../routes/business.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runDeliveryZonesTests() {
  const runId = `DELIV-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    offers: [] as string[],
    zones: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Offer.init(),
      OfferRedemption.init(),
      DeliveryZone.init(),
      Order.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner', addresses: any[] = []) => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9800000001',
        password: 'hashed-test-password',
        role,
        addresses,
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [merchantA, merchantB, pendingMerchant, cust1, cust2] = await Promise.all([
      makeUser('Delivery Merchant A', 'owner'),
      makeUser('Delivery Merchant B', 'owner'),
      makeUser('Pending Delivery Owner', 'owner'),
      makeUser('Delivery Buyer 1', 'customer', [
        {
          fullName: 'Delivery Buyer 1',
          phone: '9876543210',
          houseNumber: '12A',
          street: 'West Sambandam Road, RS Puram',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          postalCode: '641002',
          country: 'India',
          addressType: 'Home',
          latitude: 11.011,
          longitude: 76.95,
          isDefault: true,
        },
      ]),
      makeUser('Delivery Buyer 2', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Groceries`,
      slug: `${runId.toLowerCase()}-groceries`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    // Store A coordinates: Coimbatore center [11.0168, 76.9558]
    const [bizA, bizB, bizPending] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Fresh Market`,
        slug: `${runId.toLowerCase()}-fresh-market`,
        category: cat.name,
        phone: '9800000101',
        address: '100 Town Hall Road',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641001',
        latitude: 11.0168,
        longitude: 76.9558,
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderAmount: 100,
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Other Kitchen`,
        slug: `${runId.toLowerCase()}-other-kitchen`,
        category: cat.name,
        phone: '9800000102',
        address: '20 Cross Cut Road',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641012',
        latitude: 11.022,
        longitude: 76.968,
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        minOrderAmount: 0,
      }),
      Business.create({
        owner: String(pendingMerchant.user._id),
        name: `${runId} Pending Store`,
        slug: `${runId.toLowerCase()}-pending-store`,
        category: cat.name,
        phone: '9800000103',
        address: '30 Avinashi Road',
        city: 'Coimbatore',
        state: 'Tamil Nadu',
        postalCode: '641018',
        latitude: 11.03,
        longitude: 76.99,
        status: 'pending',
        deliveryAvailable: true,
        pickupAvailable: true,
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizB._id), String(bizPending._id));

    const prodA = await Product.create({
      business: String(bizA._id),
      name: 'Organic Honey Jar',
      category: cat.name,
      categoryId: String(cat._id),
      price: 250,
      stock: 50,
      isAvailable: true,
    });
    createdIds.products.push(String(prodA._id));

    const offerA = await Offer.create({
      business: String(bizA._id),
      title: 'Save Rs 50 Coupon',
      description: 'Flat Rs 50 off storewide',
      couponCode: `SAVE50${Date.now().toString().slice(-4)}`,
      discountType: 'fixed',
      discountValue: 50,
      scope: 'storewide',
      minimumOrder: 200,
      isActive: true,
    });
    createdIds.offers.push(String(offerA._id));

    const app = express();
    app.use(express.json());
    app.use('/api/businesses', businessRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0);
    await new Promise<void>(resolve => server!.once('listening', resolve));
    const { port } = server.address() as any;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string | null,
      body?: any
    ) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = (await res.json().catch(() => null)) as any;
      return { status: res.status, body: json };
    };

    // 1 & 2. Ownership / Role Security & Validation Checks
    let pinZoneId = '';
    let localityZoneId = '';
    let innerRadiusZoneId = '';
    let distanceZoneId = '';
    let unusedZoneId = '';

    {
      // Pending merchant rejected (403)
      const pendingAttempt = await requestJson('/delivery-zones', 'POST', pendingMerchant.token, {
        businessId: String(bizPending._id),
        name: 'Pending Area',
        zoneType: 'pincode',
        postalCodes: ['641018'],
        pricingType: 'fixed',
        deliveryFee: 20,
      });
      assert.equal(pendingAttempt.status, 403);

      // Cross-merchant create rejected (403)
      const crossCreate = await requestJson('/delivery-zones', 'POST', merchantB.token, {
        businessId: String(bizA._id),
        name: 'Hijack Zone',
        zoneType: 'pincode',
        postalCodes: ['641001'],
        pricingType: 'fixed',
        deliveryFee: 10,
      });
      assert.equal(crossCreate.status, 403);

      // Customer create rejected (403)
      const custCreate = await requestJson('/delivery-zones', 'POST', cust1.token, {
        businessId: String(bizA._id),
        name: 'Customer Zone',
        zoneType: 'pincode',
        postalCodes: ['641001'],
        pricingType: 'fixed',
        deliveryFee: 0,
      });
      assert.equal(custCreate.status, 403);

      // Create valid PIN zone (641001) - Fixed ₹35 + ₹5 surcharge = ₹40, Free >= ₹600, minOrder ₹150
      const pinRes = await requestJson('/delivery-zones', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        name: 'Central Town Hall PINs',
        zoneType: 'pincode',
        postalCodes: '641001, 641011',
        pricingType: 'fixed',
        deliveryFee: 35,
        additionalFee: 5,
        minOrderAmount: 150,
        freeDeliveryThreshold: 600,
        estimatedTimeMin: 25,
        estimatedTimeMax: 40,
      });
      assert.equal(pinRes.status, 201, JSON.stringify(pinRes.body));
      pinZoneId = String(pinRes.body.data._id);
      createdIds.zones.push(pinZoneId);

      // Duplicate PIN conflict in another active zone rejected (400)
      const dupPinRes = await requestJson('/delivery-zones', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        name: 'Overlap PIN Zone',
        zoneType: 'pincode',
        postalCodes: ['641001'],
        pricingType: 'fixed',
        deliveryFee: 25,
      });
      assert.equal(dupPinRes.status, 400);
      assert.match(dupPinRes.body.message, /already covered/i);

      // Create Locality zone (RS Puram) - Fixed ₹25, Free >= ₹500
      const locRes = await requestJson('/delivery-zones', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        name: 'RS Puram Local Zone',
        zoneType: 'locality',
        localities: ['RS Puram', 'Race Course'],
        pricingType: 'fixed',
        deliveryFee: 25,
        minOrderAmount: 100,
        freeDeliveryThreshold: 500,
        estimatedTimeMin: 20,
        estimatedTimeMax: 35,
      });
      assert.equal(locRes.status, 201);
      localityZoneId = String(locRes.body.data._id);
      createdIds.zones.push(localityZoneId);

      // Create Concentric Inner Radius zone (0 - 3 km) - Fixed ₹20
      const innerRadRes = await requestJson('/delivery-zones', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        name: 'Express 3km Ring',
        zoneType: 'radius',
        minRadiusKm: 0,
        radiusKm: 3,
        pricingType: 'fixed',
        deliveryFee: 20,
        minOrderAmount: 100,
        freeDeliveryThreshold: 400,
        estimatedTimeMin: 15,
        estimatedTimeMax: 25,
      });
      assert.equal(innerRadRes.status, 201);
      innerRadiusZoneId = String(innerRadRes.body.data._id);
      createdIds.zones.push(innerRadiusZoneId);

      // Create Distance-Based Outer Radius zone (3 - 10 km): ₹20 base up to 2 km + ₹8/km
      const distRadRes = await requestJson('/delivery-zones', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        name: 'Extended 10km Distance Zone',
        zoneType: 'radius',
        minRadiusKm: 3,
        radiusKm: 10,
        pricingType: 'distance_based',
        baseFee: 20,
        baseDistanceKm: 2,
        perKmFee: 8,
        minOrderAmount: 200,
        freeDeliveryThreshold: 1200,
        estimatedTimeMin: 40,
        estimatedTimeMax: 60,
      });
      assert.equal(distRadRes.status, 201);
      distanceZoneId = String(distRadRes.body.data._id);
      createdIds.zones.push(distanceZoneId);

      // Unused zone for safe-delete test later
      const unusedRes = await requestJson('/delivery-zones', 'POST', merchantA.token, {
        businessId: String(bizA._id),
        name: 'Peelamedu Pilot',
        zoneType: 'locality',
        localities: ['Peelamedu'],
        pricingType: 'fixed',
        deliveryFee: 45,
        estimatedTimeMin: 35,
        estimatedTimeMax: 50,
      });
      assert.equal(unusedRes.status, 201);
      unusedZoneId = String(unusedRes.body.data._id);
      createdIds.zones.push(unusedZoneId);

      // Cross-merchant edit/toggle/delete rejected (403)
      const crossEdit = await requestJson(`/delivery-zones/${pinZoneId}`, 'PUT', merchantB.token, {
        deliveryFee: 99,
      });
      assert.equal(crossEdit.status, 403);
      const crossToggle = await requestJson(`/delivery-zones/${pinZoneId}/toggle`, 'PATCH', merchantB.token, {
        isActive: false,
      });
      assert.equal(crossToggle.status, 403);
      const crossDel = await requestJson(`/delivery-zones/${unusedZoneId}`, 'DELETE', merchantB.token);
      assert.equal(crossDel.status, 403);

      console.log('PASS [1-2]: Zone CRUD, duplicate conflicts, and cross-merchant/pending RBAC enforced');
    }

    // 3, 4, 5 & 9. Matching Accuracy & Deterministic Precedence + Distance Calculation
    {
      // Saved address in RS Puram (641002 + coords ~0.9 km from store) -> Locality (priority 200) beats Radius (100)!
      const savedId = String((cust1.user as any).addresses[0]._id);
      const locCheck = await requestJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        addressId: savedId,
        subtotal: 250,
      });
      assert.equal(locCheck.status, 200);
      assert.equal(locCheck.body.data.deliverable, true);
      assert.equal(locCheck.body.data.matchedZone._id, localityZoneId, 'Locality zone must beat lower-priority radius');
      assert.equal(locCheck.body.data.finalDeliveryFee, 25);

      // IDOR check: cust2 using cust1's saved addressId rejected (404)
      const idorCheck = await requestJson('/delivery-zones/check', 'POST', cust2.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        addressId: savedId,
        subtotal: 250,
      });
      assert.equal(idorCheck.status, 404);

      // PIN 641001 + RS Puram text + close coords -> PIN (priority 300) wins deterministically! Fee = 35 + 5 = 40
      const pinPrecedence = await requestJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: {
          street: '10 Main St, RS Puram',
          city: 'Coimbatore',
          postalCode: '641 001',
          latitude: 11.017,
          longitude: 76.956,
        },
        subtotal: 250,
      });
      assert.equal(pinPrecedence.status, 200);
      assert.equal(pinPrecedence.body.data.matchedZone._id, pinZoneId);
      assert.equal(pinPrecedence.body.data.finalDeliveryFee, 40);
      assert.equal(pinPrecedence.body.data.estimatedDeliveryTime, '25-40 mins');

      // Radius 0-3 km check at ~1.4 km away (unlisted PIN 641099 & unlisted locality)
      const innerRadCheck = await requestJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: {
          street: '50 Gandhi Park Rd',
          city: 'Coimbatore',
          postalCode: '641099',
          latitude: 11.028,
          longitude: 76.9558,
        },
        subtotal: 250,
      });
      assert.equal(innerRadCheck.status, 200);
      assert.equal(innerRadCheck.body.data.matchedZone._id, innerRadiusZoneId);
      assert.equal(innerRadCheck.body.data.finalDeliveryFee, 20);

      // Outer Radius 3-10 km with distance-based fee (~5.0 km north)
      // 0.045 deg lat ~= 5.0 km -> extra km beyond 2 km ~= 3.0 -> fee = 20 + 3 * 8 ~= 44
      const distCheck = await requestJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: {
          street: 'Farther Suburb Road',
          city: 'Coimbatore',
          postalCode: '641098',
          latitude: 11.0618,
          longitude: 76.9558,
        },
        subtotal: 300,
      });
      assert.equal(distCheck.status, 200);
      assert.equal(distCheck.body.data.deliverable, true);
      assert.equal(distCheck.body.data.matchedZone._id, distanceZoneId);
      assert.equal(distCheck.body.data.distanceKm, 5);
      assert.equal(distCheck.body.data.finalDeliveryFee, 44);

      console.log('PASS [3-5, 9]: PIN, locality, concentric radius & Haversine distance pricing verified');
    }

    // 6 & 11. Uncovered Address & Below Min Order Rejected (Stock Unchanged!)
    {
      const uncoveredCheck = await requestJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: {
          street: 'Far Out Highway',
          city: 'Pollachi',
          postalCode: '642001',
          latitude: 10.66,
          longitude: 77.01,
        },
        subtotal: 500,
      });
      assert.equal(uncoveredCheck.status, 200);
      assert.equal(uncoveredCheck.body.data.deliverable, false);
      assert.equal(uncoveredCheck.body.data.reasonCode, 'DELIVERY_OUTSIDE_COVERAGE');

      const uncoveredOrder = await requestJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: 'Far Out Highway',
          city: 'Pollachi',
          state: 'TN',
          postalCode: '642001',
          latitude: 10.66,
          longitude: 77.01,
        },
        phone: '9876543210',
      });
      assert.equal(uncoveredOrder.status, 400);
      assert.match(uncoveredOrder.body.message, /outside/i);

      // Min order enforcement (distanceZone minOrderAmount = 200 vs subtotal 150)
      await Product.findByIdAndUpdate(prodA._id, { price: 150 });
      const lowMinOrder = await requestJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: 'Farther Suburb Road',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641098',
          latitude: 11.0618,
          longitude: 76.9558,
        },
        phone: '9876543210',
      });
      assert.equal(lowMinOrder.status, 400);
      assert.match(lowMinOrder.body.message, /minimum order/i);
      await Product.findByIdAndUpdate(prodA._id, { price: 250 });

      assert.equal((await Product.findById(prodA._id))!.stock, 50);
      console.log('PASS [6, 11]: Uncovered address and sub-minimum-order rejected without deducting stock');
    }

    // 7 & 8. Inactive Zone & Disabled Store Delivery Rejected
    {
      // Deactivate unused Peelamedu zone and test checkout there
      await requestJson(`/delivery-zones/${unusedZoneId}/toggle`, 'PATCH', merchantA.token, {
        isActive: false,
      });

      const pausedOrder = await requestJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: 'Avinashi Rd, Peelamedu',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641004',
        },
        phone: '9876543210',
      });
      assert.equal(pausedOrder.status, 400);
      assert.match(pausedOrder.body.message, /paused|outside/i);

      // Re-activate Peelamedu zone and confirm it covers again
      await requestJson(`/delivery-zones/${unusedZoneId}/toggle`, 'PATCH', merchantA.token, {
        isActive: true,
      });

      // Store delivery disabled even with active zones -> rejected
      await Business.findByIdAndUpdate(bizA._id, { deliveryAvailable: false });
      const disabledCheck = await requestJson('/delivery-zones/check', 'POST', cust1.token, {
        businessId: String(bizA._id),
        deliveryType: 'delivery',
        address: { street: 'Town Hall', city: 'Coimbatore', postalCode: '641001' },
        subtotal: 500,
      });
      assert.equal(disabledCheck.body.data.deliverable, false);
      assert.equal(disabledCheck.body.data.reasonCode, 'DELIVERY_DISABLED');
      await Business.findByIdAndUpdate(bizA._id, { deliveryAvailable: true });

      console.log('PASS [7-8]: Inactive zone & disabled delivery rules enforced cleanly');
    }

    // 10, 12, 13, 14, 15, 16. Order Total, Coupon Interaction, Free Threshold, Pickup Free, Manipulated Fee Ignored, Immutable Snapshot & Safe Delete
    let historicalPinOrderId = '';
    {
      // A) PIN 641001 order below threshold (2 * 250 = 500 < 600) WITH ₹50 coupon + spoofed deliveryFee: -999
      // Expected: subtotal=500, discount=50, deliveryFee=40 (ignored -999!), totalAmount = 500 - 50 + 40 = 490
      const orderPaidDelivRes = await requestJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '90 Town Hall Rd',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641001',
        },
        phone: '9876543210',
        couponCode: offerA.couponCode,
        deliveryFee: -999,
        deliveryCharge: 0,
        deliveryZoneId: 'fake-zone',
      });
      assert.equal(orderPaidDelivRes.status, 201, JSON.stringify(orderPaidDelivRes.body));
      const ord1 = orderPaidDelivRes.body.data;
      historicalPinOrderId = String(ord1._id);
      createdIds.orders.push(historicalPinOrderId);

      assert.equal(ord1.subtotal, 500);
      assert.equal(ord1.discount, 50);
      assert.equal(ord1.deliveryFee, 40);
      assert.equal(ord1.deliveryZoneId, pinZoneId);
      assert.equal(ord1.deliveryZoneName, 'Central Town Hall PINs');
      assert.equal(ord1.totalAmount, 490);
      assert.equal(ord1.deliverySnapshot.finalDeliveryFee, 40);
      assert.equal(ord1.deliverySnapshot.freeDeliveryApplied, false);

      // B) Order at/above free threshold (3 * 250 = 750 >= 600) -> free delivery!
      const freeOrderRes = await requestJson('/orders', 'POST', cust2.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 3 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '95 Town Hall Rd',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641001',
        },
        phone: '9876500002',
      });
      assert.equal(freeOrderRes.status, 201);
      createdIds.orders.push(String(freeOrderRes.body.data._id));
      assert.equal(freeOrderRes.body.data.deliveryFee, 0);
      assert.equal(freeOrderRes.body.data.totalAmount, 750);
      assert.equal(freeOrderRes.body.data.deliverySnapshot.freeDeliveryApplied, true);

      // C) Pickup order ALWAYS charges 0 delivery fee even when delivery zones charge fees
      const pickupRes = await requestJson('/orders', 'POST', cust1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
      });
      assert.equal(pickupRes.status, 201);
      createdIds.orders.push(String(pickupRes.body.data._id));
      assert.equal(pickupRes.body.data.deliveryFee, 0);
      assert.equal(pickupRes.body.data.totalAmount, 250);
      assert.equal(pickupRes.body.data.deliverySnapshot.fulfillmentMethod, 'pickup');

      // D) Edit & deactivate PIN zone AFTER order placed -> historical Order snapshot MUST remain immutable!
      await requestJson(`/delivery-zones/${pinZoneId}`, 'PUT', merchantA.token, {
        name: 'Renamed Central Zone',
        deliveryFee: 199,
        additionalFee: 50,
        estimatedTimeMin: 90,
        estimatedTimeMax: 120,
      });
      await requestJson(`/delivery-zones/${pinZoneId}/toggle`, 'PATCH', merchantA.token, {
        isActive: false,
      });

      const fetchedHistorical = await Order.findById(historicalPinOrderId).lean();
      assert.equal(fetchedHistorical!.deliveryFee, 40);
      assert.equal(fetchedHistorical!.deliveryZoneName, 'Central Town Hall PINs');
      assert.equal(fetchedHistorical!.totalAmount, 490);
      assert.equal(fetchedHistorical!.deliverySnapshot.finalDeliveryFee, 40);
      assert.equal(fetchedHistorical!.deliverySnapshot.estimatedDeliveryTime, '25-40 mins');
      assert.equal(fetchedHistorical!.deliverySnapshot.estimateAvailable, true);

      // E) Safe Delete Protection: deleting zone referenced by orders -> 409; deleting unused zone -> 200
      const deleteInUse = await requestJson(`/delivery-zones/${pinZoneId}`, 'DELETE', merchantA.token);
      assert.equal(deleteInUse.status, 409);
      assert.match(deleteInUse.body.message, /historical order/i);

      const zoneOrdersRes = await requestJson(`/delivery-zones/${pinZoneId}/orders`, 'GET', merchantA.token);
      assert.equal(zoneOrdersRes.status, 200);
      assert.equal(zoneOrdersRes.body.data.orders.length, 2);

      const crossZoneOrders = await requestJson(`/delivery-zones/${pinZoneId}/orders`, 'GET', merchantB.token);
      assert.equal(crossZoneOrders.status, 403);

      const deleteUnused = await requestJson(`/delivery-zones/${unusedZoneId}`, 'DELETE', merchantA.token);
      assert.equal(deleteUnused.status, 200);

      console.log('PASS [10, 12-16]: Pricing + offer math, pickup 0 fee, immutable snapshots, safe delete & spoof rejection verified');
    }

    // 17. Estimate calculation: approximate phrasing, unconfigured zone safety (never invents 30-45), invalid bounds, and operating hours awareness
    {
      // Reject unrealistic / invalid estimates (< 5, > 1440, min > max, negative, or half-specified)
      for (const badEst of [
        { estimatedTimeMin: -10, estimatedTimeMax: 20 },
        { estimatedTimeMin: 2, estimatedTimeMax: 15 },
        { estimatedTimeMin: 60, estimatedTimeMax: 30 },
        { estimatedTimeMin: 30, estimatedTimeMax: 2000 },
        { estimatedTimeMin: 25 },
      ]) {
        const badZoneRes = await requestJson('/delivery-zones', 'POST', merchantB.token, {
          businessId: String(bizB._id),
          name: `Bad Est ${Math.random().toString(36).slice(2, 6)}`,
          zoneType: 'pincode',
          postalCodes: ['641099'],
          pricingType: 'fixed',
          deliveryFee: 20,
          ...badEst,
        });
        assert.equal(badZoneRes.status, 400);
      }

      // Reject invalid PIN formats and invalid radius bounds
      const badPinRes = await requestJson('/delivery-zones', 'POST', merchantB.token, {
        businessId: String(bizB._id),
        name: 'Bad PIN Zone',
        zoneType: 'pincode',
        postalCodes: ['@@'],
        pricingType: 'fixed',
        deliveryFee: 20,
      });
      assert.equal(badPinRes.status, 400);

      const badRadiusRes = await requestJson('/delivery-zones', 'POST', merchantB.token, {
        businessId: String(bizB._id),
        name: 'Bad Radius Zone',
        zoneType: 'radius',
        minRadiusKm: 6,
        radiusKm: 4,
        pricingType: 'fixed',
        deliveryFee: 20,
      });
      assert.equal(badRadiusRes.status, 400);

      // Zone without configured estimates stores null cleanly & NEVER invents 30-45 mins
      const unconfiguredZoneRes = await requestJson('/delivery-zones', 'POST', merchantB.token, {
        businessId: String(bizB._id),
        name: 'No Estimate PIN Zone',
        zoneType: 'pincode',
        postalCodes: ['641012'],
        pricingType: 'fixed',
        deliveryFee: 30,
      });
      assert.equal(unconfiguredZoneRes.status, 201);
      const uncfgZoneId = String(unconfiguredZoneRes.body.data._id);
      createdIds.zones.push(uncfgZoneId);
      assert.equal(unconfiguredZoneRes.body.data.estimatedTimeMin, null);
      assert.equal(unconfiguredZoneRes.body.data.estimatedTimeMax, null);

      const uncfgEstCheck = await requestJson('/delivery-zones/estimate', 'POST', cust1.token, {
        businessId: String(bizB._id),
        deliveryType: 'delivery',
        address: { street: '20 Cross Cut Road', city: 'Coimbatore', postalCode: '641012' },
        subtotal: 200,
      });
      assert.equal(uncfgEstCheck.status, 200);
      assert.equal(uncfgEstCheck.body.data.deliverable, true);
      assert.equal(uncfgEstCheck.body.data.estimateAvailable, false);
      assert.equal(uncfgEstCheck.body.data.estimateStatus, 'unconfigured');
      assert.equal(uncfgEstCheck.body.data.estimatedTimeMin, null);
      assert.equal(uncfgEstCheck.body.data.estimatedTimeMax, null);
      assert.equal(uncfgEstCheck.body.data.estimatedDeliveryTime, '');
      assert.match(uncfgEstCheck.body.data.estimateDisplay, /not configured/i);

      // Configured estimate identifies approximate range & reflects store closed operating hours
      const closedHours = {
        monday: { open: '09:00', close: '21:00', isClosed: true },
        tuesday: { open: '09:00', close: '21:00', isClosed: true },
        wednesday: { open: '09:00', close: '21:00', isClosed: true },
        thursday: { open: '09:00', close: '21:00', isClosed: true },
        friday: { open: '09:00', close: '21:00', isClosed: true },
        saturday: { open: '09:00', close: '21:00', isClosed: true },
        sunday: { open: '09:00', close: '21:00', isClosed: true },
      };
      await requestJson(`/delivery-zones/${uncfgZoneId}`, 'PUT', merchantB.token, {
        estimatedTimeMin: 35,
        estimatedTimeMax: 50,
      });
      await Business.findByIdAndUpdate(bizB._id, { openingHours: closedHours });

      const closedEstRes = await requestJson(
        `/delivery-zones/business/${bizB._id}/estimate?postalCode=641012`,
        'GET',
        cust1.token
      );
      assert.equal(closedEstRes.status, 200);
      assert.equal(closedEstRes.body.data.isStoreOpenNow, false);
      assert.equal(closedEstRes.body.data.estimateAvailable, true);
      assert.equal(closedEstRes.body.data.estimateStatus, 'outside_operating_hours');
      assert.equal(closedEstRes.body.data.estimatedDeliveryTime, '35-50 mins');
      assert.match(closedEstRes.body.data.estimateDisplay, /approximate/i);
      assert.match(closedEstRes.body.data.estimateDisclaimer, /outside operating hours/i);

      // Re-open one full 24h day (every day 00:00-23:59) and confirm status becomes 'configured'
      const alwaysOpenDay = { open: '00:00', close: '23:59', isClosed: false };
      await Business.findByIdAndUpdate(bizB._id, {
        openingHours: {
          monday: alwaysOpenDay,
          tuesday: alwaysOpenDay,
          wednesday: alwaysOpenDay,
          thursday: alwaysOpenDay,
          friday: alwaysOpenDay,
          saturday: alwaysOpenDay,
          sunday: alwaysOpenDay,
        },
      });
      const openEstRes = await requestJson('/delivery-zones/estimate', 'POST', cust1.token, {
        businessId: String(bizB._id),
        deliveryType: 'delivery',
        address: { street: '20 Cross Cut Road', city: 'Coimbatore', postalCode: '641012' },
        subtotal: 200,
      });
      assert.equal(openEstRes.status, 200);
      assert.equal(openEstRes.body.data.isStoreOpenNow, true);
      assert.equal(openEstRes.body.data.estimateStatus, 'configured');
      assert.match(openEstRes.body.data.estimateDisplay, /35–50 minutes \(approximate\)/i);

      // Address outside coverage still allows Pickup (when supported)
      const pickupWithUncoveredAddr = await requestJson('/delivery-zones/estimate', 'POST', cust1.token, {
        businessId: String(bizB._id),
        deliveryType: 'pickup',
        address: { street: 'Far away', city: 'Unknown', postalCode: '999999' },
      });
      assert.equal(pickupWithUncoveredAddr.status, 200);
      assert.equal(pickupWithUncoveredAddr.body.data.deliverable, true);
      assert.equal(pickupWithUncoveredAddr.body.data.finalDeliveryFee, 0);

      console.log('PASS [17]: Unconfigured/approximate estimates, invalid bounds rejection & operating hours verified');
    }

    console.log('\nALL DELIVERY ZONES & CHARGES SCENARIOS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await OfferRedemption.deleteMany({ order: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.zones.length > 0) {
        await DeliveryZone.deleteMany({ _id: { $in: createdIds.zones } });
      }
      if (createdIds.offers.length > 0) {
        await Offer.deleteMany({ _id: { $in: createdIds.offers } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.categories.length > 0) {
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
      if (createdIds.users.length > 0) {
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runDeliveryZonesTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Delivery zones test failed:', err);
    process.exit(1);
  });
