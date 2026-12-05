import assert from 'node:assert/strict';
import http from 'node:http';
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
  DeliveryZone,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import cartRoutes from '../routes/cart.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import orderRoutes from '../routes/order.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';

async function runCustomerAddressSelectionTests() {
  const runId = `ADDRSEL-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    categories: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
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
      Category.init(),
      Business.init(),
      Product.init(),
      DeliveryZone.init(),
      Cart.init(),
      Order.init(),
      AuditLog.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876543200',
        password: 'hashed_password_placeholder',
        role,
        status: 'active',
        addresses: [],
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [merchant, custA, custB] = await Promise.all([
      makeUser('Address Test Merchant', 'owner'),
      makeUser('Address Customer A', 'customer'),
      makeUser('Address Customer B', 'customer'),
    ]);

    const cat = await Category.create({
      name: `${runId} Groceries`,
      slug: `${runId.toLowerCase()}-groceries`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const biz = await Business.create({
      owner: String(merchant.user._id),
      name: `${runId} Fresh Mart`,
      slug: `${runId.toLowerCase()}-fresh-mart`,
      category: cat.name,
      phone: '9800112233',
      address: '100 Cross Cut Road',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641001',
      status: 'active',
      deliveryAvailable: true,
      pickupAvailable: true,
      enforceDeliveryZones: false,
      defaultDeliveryFee: 25,
      freeDeliveryThreshold: null,
      minOrderAmount: 0,
    });
    createdIds.businesses.push(String(biz._id));

    const prod = await Product.create({
      business: String(biz._id),
      name: `${runId} Organic Honey`,
      category: cat.name,
      price: 200,
      discountPrice: null,
      stock: 50,
      trackInventory: true,
      isAvailable: true,
      hasVariants: false,
      variants: [],
      sku: `SKU-${runId}-1`,
    });
    createdIds.products.push(String(prod._id));

    const localityZone = await DeliveryZone.create({
      business: String(biz._id),
      name: 'RS Puram Zone',
      zoneType: 'locality',
      localities: ['RS Puram'],
      deliveryFee: 15,
      freeDeliveryThreshold: null,
      minOrderAmount: 0,
      isActive: true,
    });
    createdIds.zones.push(String(localityZone._id));

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/cart', cartRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);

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
      if (path === '/orders' && res.status === 201 && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // Scenario 1: Customer can add a valid address (including area/locality & coordinates)
    const add1 = await requestJson('/auth/addresses', 'POST', custA.token, {
      fullName: 'Aarav Sharma',
      phone: '+91 9876543210',
      addressType: 'Home',
      houseNumber: 'Flat 4B',
      street: '100ft Ring Road',
      area: 'RS Puram',
      landmark: 'Near Clock Tower',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641 002',
      country: 'India',
      latitude: 11.0168,
      longitude: 76.9558,
      isDefault: false,
    });
    assert.equal(add1.status, 201, `Scenario 1 failed: ${add1.body?.message}`);
    assert.equal(add1.body.data.area, 'RS Puram');
    assert.equal(add1.body.data.postalCode, '641002');
    assert.equal(add1.body.data.isDefault, true, 'First address must auto-promote to default');
    const addr1Id = String(add1.body.data._id);
    console.log('PASS [1]: Customer can add a valid address with area & normalized PIN');

    // Scenario 2: Invalid address fields & duplicate/spoofed owner rejected cleanly
    assert.equal(
      (
        await requestJson('/auth/addresses', 'POST', custA.token, {
          fullName: 'A',
          phone: '12345',
          houseNumber: ' ',
          street: '',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          postalCode: '012345',
          country: 'India',
        })
      ).status,
      400
    );
    assert.equal(
      (
        await requestJson('/auth/addresses', 'POST', custA.token, {
          fullName: 'Aarav Sharma',
          phone: '0000000000',
          houseNumber: '12',
          street: 'Main Street',
          area: 'RS Puram',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          postalCode: '641001',
          country: 'India',
        })
      ).status,
      400
    );
    assert.equal(
      (
        await requestJson('/auth/addresses', 'POST', custA.token, {
          fullName: 'Aarav Sharma',
          phone: '+91 9876543210',
          houseNumber: '12',
          street: 'Main Street',
          area: 'X',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          postalCode: '641001',
          country: 'India',
        })
      ).status,
      400
    );
    assert.equal(
      (
        await requestJson('/auth/addresses', 'POST', custA.token, {
          fullName: 'Aarav Sharma',
          phone: '+91 9876543210',
          houseNumber: '12',
          street: 'Main Street',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          postalCode: '641001',
          country: 'India',
          latitude: 11.01,
        })
      ).status,
      400
    );
    assert.equal(
      (
        await requestJson('/auth/addresses', 'POST', custA.token, {
          userId: String(custB.user._id),
          fullName: 'Spoof User',
          phone: '9876543210',
          houseNumber: '10',
          street: 'Spoof St',
          city: 'Coimbatore',
          state: 'TN',
          postalCode: '641001',
          country: 'India',
        })
      ).status,
      403
    );
    const dupRes = await requestJson('/auth/addresses', 'POST', custA.token, {
      fullName: 'Aarav Sharma',
      phone: '+91 9876543210',
      addressType: 'Home',
      houseNumber: 'Flat 4B',
      street: '100ft Ring Road',
      area: 'RS Puram',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641002',
      country: 'India',
    });
    assert.equal(dupRes.status, 409, 'Exact duplicate address should be handled cleanly with 409');
    console.log('PASS [2]: Invalid fields, incomplete coordinates, spoofed owner, and duplicates rejected');

    // Add second and third addresses for Customer A
    const add2 = await requestJson('/auth/addresses', 'POST', custA.token, {
      fullName: 'Aarav Work',
      phone: '9876500011',
      addressType: 'Work',
      houseNumber: 'Floor 3, Tech Park',
      street: 'Avinashi Road',
      area: 'Peelamedu',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641004',
      country: 'India',
      isDefault: false,
    });
    assert.equal(add2.status, 201);
    const addr2Id = String(add2.body.data._id);

    const add3 = await requestJson('/auth/addresses', 'POST', custA.token, {
      fullName: 'Aarav Parents',
      phone: '9876500022',
      addressType: 'Other',
      label: 'Parents House',
      houseNumber: '15',
      street: 'Brookefields Main',
      area: 'Race Course',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641018',
      country: 'India',
      isDefault: false,
    });
    assert.equal(add3.status, 201);
    const addr3Id = String(add3.body.data._id);

    const addB = await requestJson('/auth/addresses', 'POST', custB.token, {
      fullName: 'Customer B',
      phone: '9988776611',
      addressType: 'Home',
      houseNumber: '77',
      street: 'Private Blvd',
      area: 'Gandhipuram',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641012',
      country: 'India',
    });
    assert.equal(addB.status, 201);
    const addrBId = String(addB.body.data._id);

    // Scenario 3: Customer retrieves only their own saved addresses
    const getA = await requestJson('/auth/addresses', 'GET', custA.token);
    const getB = await requestJson('/auth/addresses', 'GET', custB.token);
    assert.equal(getA.status, 200);
    assert.equal(getA.body.data.length, 3);
    assert.ok(getA.body.data.every((a: any) => String(a._id) !== addrBId));
    assert.equal(getB.status, 200);
    assert.equal(getB.body.data.length, 1);
    assert.equal(String(getB.body.data[0]._id), addrBId);
    console.log('PASS [3]: Customers retrieve only their own saved addresses');

    // Scenario 4: Edit existing saved address safely (preserving existing isDefault when omitted)
    const edit1 = await requestJson(`/auth/addresses/${addr1Id}`, 'PUT', custA.token, {
      fullName: 'Aarav Sharma',
      phone: '+91 9876543210',
      addressType: 'Home',
      houseNumber: 'Flat 4B',
      street: '100ft Ring Road',
      area: 'RS Puram West',
      landmark: 'Opposite Library',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641002',
      country: 'India',
      latitude: 11.0168,
      longitude: 76.9558,
    });
    assert.equal(edit1.status, 200);
    assert.equal(edit1.body.data.area, 'RS Puram West');
    assert.equal(edit1.body.data.isDefault, true, 'Editing default address must keep default status');
    console.log('PASS [4]: Customer can edit existing saved address without losing default status');

    // Scenario 5: Customer cannot edit another customer's address
    const crossEdit = await requestJson(`/auth/addresses/${addrBId}`, 'PUT', custA.token, {
      fullName: 'Hijacked',
      phone: '9876543210',
      houseNumber: '1',
      street: 'Hijack St',
      area: 'Hijack Area',
      city: 'Coimbatore',
      state: 'TN',
      postalCode: '641001',
      country: 'India',
    });
    assert.equal(crossEdit.status, 404);
    console.log('PASS [5]: Cross-customer address edit rejected (404)');

    // Scenario 8 & 9: Set default address & concurrent default updates leave strictly one default
    const setDef2 = await requestJson(`/auth/addresses/${addr2Id}/default`, 'PATCH', custA.token);
    assert.equal(setDef2.status, 200);
    assert.equal(setDef2.body.addresses.filter((a: any) => a.isDefault).length, 1);
    assert.equal(
      setDef2.body.addresses.find((a: any) => a.isDefault)._id,
      addr2Id
    );
    console.log('PASS [8]: Set default address enforces single default');

    const concurrentResults = await Promise.all([
      requestJson(`/auth/addresses/${addr1Id}/default`, 'PATCH', custA.token),
      requestJson(`/auth/addresses/${addr2Id}/default`, 'PATCH', custA.token),
      requestJson(`/auth/addresses/${addr3Id}/default`, 'PATCH', custA.token),
      requestJson(`/auth/addresses/${addr1Id}/default`, 'PATCH', custA.token),
    ]);
    assert.ok(concurrentResults.every(r => r.status === 200), 'Concurrent CAS retries should succeed');
    const refreshedAfterRace = await User.findById(custA.user._id).lean();
    const defaultsAfterRace = (refreshedAfterRace?.addresses || []).filter((a: any) => a.isDefault);
    assert.equal(defaultsAfterRace.length, 1, 'Strictly one default address allowed after concurrent race');
    console.log('PASS [9]: Concurrent default updates leave strictly one default address');

    // Re-set addr1 back as non-default and addr2 as default, then verify delete of default promotes next
    await requestJson(`/auth/addresses/${addr3Id}/default`, 'PATCH', custA.token);

    // Scenario 7: Customer cannot delete another customer's address
    const crossDel = await requestJson(`/auth/addresses/${addrBId}`, 'DELETE', custA.token);
    assert.equal(crossDel.status, 404);
    const custBAfterCrossDel = await User.findById(custB.user._id).lean();
    assert.equal(custBAfterCrossDel?.addresses?.length, 1);
    console.log('PASS [7]: Cross-customer address delete rejected (404)');

    // Scenario 6: Deleting default address (addr3) removes it and promotes remaining address to default
    const del3 = await requestJson(`/auth/addresses/${addr3Id}`, 'DELETE', custA.token);
    assert.equal(del3.status, 200);
    assert.equal(del3.body.addresses.length, 2);
    assert.equal(del3.body.addresses.filter((a: any) => a.isDefault).length, 1);
    console.log('PASS [6]: Deleting default address promotes next remaining address to default');

    // Scenario 10: Customer selects a saved address during delivery checkout + ignores spoofed inline override
    // Ensure addr1 has original snapshot values we expect on historical order
    const order1Res = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      items: [{ productId: String(prod._id), quantity: 2 }],
      deliveryType: 'delivery',
      deliveryAddressId: addr1Id,
      deliveryAddress: {
        street: 'SPOOFED OVERRIDE STREET',
        area: 'SPOOFED AREA',
        city: 'Fake City',
        postalCode: '999999',
      },
      paymentMethod: 'cod',
    });
    assert.equal(order1Res.status, 201, `Scenario 10 failed: ${order1Res.body?.message}`);
    const order1 = order1Res.body.data;
    assert.equal(order1.deliveryAddress.addressId, addr1Id);
    assert.equal(order1.deliveryAddress.area, 'RS Puram West');
    assert.equal(order1.deliveryAddress.street, 'Flat 4B, 100ft Ring Road');
    assert.equal(order1.deliveryAddress.postalCode, '641002');
    assert.equal(order1.deliveryAddress.fullName, 'Aarav Sharma');
    assert.equal(order1.deliveryAddress.phone, '+91 9876543210');
    assert.equal(order1.phone, '+91 9876543210', 'Contact phone can resolve cleanly from saved address');
    assert.equal(order1.deliveryZoneName, 'RS Puram Zone', 'Saved area/locality matched merchant zone');
    console.log('PASS [10]: Saved address selected for delivery checkout (inline spoof override ignored)');

    // Also confirm /delivery-zones/check never lets inline address override saved addressId
    const zoneCheckSpoof = await requestJson('/delivery-zones/check', 'POST', custA.token, {
      businessId: String(biz._id),
      deliveryType: 'delivery',
      addressId: addr1Id,
      address: { street: 'Fake', area: 'Unknown Area', postalCode: '999999' },
      subtotal: 400,
    });
    assert.equal(zoneCheckSpoof.status, 200);
    assert.equal(zoneCheckSpoof.body.data.matchedZone?.name, 'RS Puram Zone');

    // Scenario 11: Delivery checkout without valid address is blocked
    const noAddrOrder = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      items: [{ productId: String(prod._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryAddressId: null,
      deliveryAddress: null,
      phone: '9876543210',
      paymentMethod: 'cod',
    });
    assert.equal(noAddrOrder.status, 400);
    assert.match(noAddrOrder.body.message, /delivery address is required/i);
    console.log('PASS [11]: Delivery checkout without delivery address blocked (400)');

    // Scenario 12: Pickup checkout succeeds without delivery address
    const pickupOrder = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      items: [{ productId: String(prod._id), quantity: 1 }],
      deliveryType: 'pickup',
      deliveryAddressId: null,
      deliveryAddress: null,
      phone: '9876543210',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(pickupOrder.status, 201, `Scenario 12 failed: ${pickupOrder.body?.message}`);
    assert.equal(pickupOrder.body.data.deliveryAddress, null);
    console.log('PASS [12]: Pickup checkout succeeds without delivery address');

    // Scenario 13: Adding a new address during checkout preserves cart items & allows immediate checkout
    const addCartRes = await requestJson('/cart/items', 'POST', custA.token, {
      productId: String(prod._id),
      quantity: 2,
    });
    assert.equal(addCartRes.status, 200);
    assert.equal(addCartRes.body.data.items.length, 1);

    const midCheckoutAddr = await requestJson('/auth/addresses', 'POST', custA.token, {
      fullName: 'Aarav Studio',
      phone: '9876540099',
      addressType: 'Other',
      label: 'Design Studio',
      houseNumber: 'Plot 9',
      street: 'Lawley Road',
      area: 'RS Puram',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641003',
      country: 'India',
      isDefault: false,
    });
    assert.equal(midCheckoutAddr.status, 201);
    const midAddrId = String(midCheckoutAddr.body.data._id);

    const cartAfterAddr = await requestJson('/cart', 'GET', custA.token);
    assert.equal(cartAfterAddr.status, 200);
    assert.equal(cartAfterAddr.body.data.items.length, 1, 'Cart items must stay intact after adding address');
    assert.equal(cartAfterAddr.body.data.items[0].quantity, 2);

    const checkoutWithNewAddr = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      fromCart: true,
      items: [{ productId: String(prod._id), quantity: 2 }],
      deliveryType: 'delivery',
      deliveryAddressId: midAddrId,
      paymentMethod: 'cod',
    });
    assert.equal(checkoutWithNewAddr.status, 201, `Scenario 13 failed: ${checkoutWithNewAddr.body?.message}`);
    assert.equal(checkoutWithNewAddr.body.data.deliveryAddress.addressId, midAddrId);
    console.log('PASS [13]: Adding new address during checkout keeps cart intact and allows immediate checkout');

    // Scenario 14: Deleted address ID rejected on checkout
    const delMid = await requestJson(`/auth/addresses/${midAddrId}`, 'DELETE', custA.token);
    assert.equal(delMid.status, 200);
    const deletedAddrOrder = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      items: [{ productId: String(prod._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryAddressId: midAddrId,
      phone: '9876543210',
      paymentMethod: 'cod',
    });
    assert.equal(deletedAddrOrder.status, 404);
    console.log('PASS [14]: Deleted deliveryAddressId rejected at checkout (404)');

    // Scenario 15: Invalid & another user's address ID rejected on checkout & delivery check
    const foreignOrder = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      items: [{ productId: String(prod._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryAddressId: addrBId,
      phone: '9876543210',
      paymentMethod: 'cod',
    });
    assert.equal(foreignOrder.status, 404);

    const malformedOrder = await requestJson('/orders', 'POST', custA.token, {
      businessId: String(biz._id),
      items: [{ productId: String(prod._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryAddressId: { $ne: null } as any,
      phone: '9876543210',
      paymentMethod: 'cod',
    });
    assert.equal(malformedOrder.status, 400);

    const foreignZoneCheck = await requestJson('/delivery-zones/check', 'POST', custA.token, {
      businessId: String(biz._id),
      deliveryType: 'delivery',
      addressId: addrBId,
      subtotal: 200,
    });
    assert.equal(foreignZoneCheck.status, 404);
    console.log('PASS [15]: Invalid/malformed and cross-user address IDs rejected on checkout & delivery check');

    // Scenario 16: Editing or deleting saved address later does NOT alter historical order snapshot
    const editLater = await requestJson(`/auth/addresses/${addr1Id}`, 'PUT', custA.token, {
      fullName: 'Completely Different Name',
      phone: '9111111111',
      addressType: 'Work',
      houseNumber: 'Suite 900',
      street: 'Totally Changed Boulevard',
      area: 'New Area',
      city: 'Chennai',
      state: 'Tamil Nadu',
      postalCode: '600001',
      country: 'India',
    });
    assert.equal(editLater.status, 200);

    const historicalOrder = await Order.findById(order1._id).lean();
    assert.ok(historicalOrder);
    assert.equal(historicalOrder.deliveryAddress?.street, 'Flat 4B, 100ft Ring Road');
    assert.equal(historicalOrder.deliveryAddress?.area, 'RS Puram West');
    assert.equal(historicalOrder.deliveryAddress?.city, 'Coimbatore');
    assert.equal(historicalOrder.deliveryAddress?.postalCode, '641002');
    assert.equal(historicalOrder.deliveryAddress?.fullName, 'Aarav Sharma');
    assert.equal(historicalOrder.phone, '+91 9876543210');
    console.log('PASS [16]: Historical order preserves original immutable address snapshot after address update');

    console.log('ALL 16 CUSTOMER ADDRESS SELECTION TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdIds.orders.length
        ? Order.deleteMany({ _id: { $in: createdIds.orders } })
        : Promise.resolve(),
      createdIds.users.length
        ? Cart.deleteMany({ userId: { $in: createdIds.users } })
        : Promise.resolve(),
      createdIds.zones.length
        ? DeliveryZone.deleteMany({ _id: { $in: createdIds.zones } })
        : Promise.resolve(),
      createdIds.products.length
        ? Product.deleteMany({ _id: { $in: createdIds.products } })
        : Promise.resolve(),
      createdIds.businesses.length
        ? Business.deleteMany({ _id: { $in: createdIds.businesses } })
        : Promise.resolve(),
      createdIds.categories.length
        ? Category.deleteMany({ _id: { $in: createdIds.categories } })
        : Promise.resolve(),
      createdIds.users.length
        ? User.deleteMany({ _id: { $in: createdIds.users } })
        : Promise.resolve(),
      createdIds.businesses.length
        ? AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } })
        : Promise.resolve(),
      createdIds.orders.length
        ? Notification.deleteMany({ relatedOrder: { $in: createdIds.orders } })
        : Promise.resolve(),
    ]);
    await mongoose.disconnect();
  }
}

runCustomerAddressSelectionTests().catch(err => {
  console.error('customerAddressSelection.test.ts failed:', err);
  process.exit(1);
});
