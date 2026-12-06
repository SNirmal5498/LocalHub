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
  InventoryMovement,
  Notification,
  Order,
  OrderIdempotency,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import businessRoutes from '../routes/business.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import orderRoutes from '../routes/order.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runPickupFulfillmentTests() {
  const runId = `PICKUP-${Date.now()}`;
  const origCooldown = process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS;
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

    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      OrderIdempotency.init(),
      InventoryMovement.init(),
      AuditLog.init(),
      Notification.init(),
    ]);

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876500111',
        password: 'hashed_password_placeholder',
        role,
        status: 'active',
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const merchant1 = await makeUser('Merchant One', 'owner');
    const merchant2 = await makeUser('Merchant Two', 'owner');
    const customer1 = await makeUser('Customer One', 'customer');
    const customer2 = await makeUser('Customer Two', 'customer');

    const biz1 = await Business.create({
      owner: String(merchant1.user._id),
      name: `${runId} Bakery & Roastery`,
      slug: `${runId.toLowerCase()}-bakery`,
      category: 'Food & Bakery',
      phone: '9876543210',
      address: '42 MG Road',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641001',
      country: 'India',
      status: 'active',
      pickupAvailable: false,
      deliveryAvailable: true,
      pickupInstructions: '',
      deliveryConfig: {
        enforceZones: false,
        defaultDeliveryFee: 40,
        freeDeliveryThreshold: null,
        estimatedTimeMin: 25,
        estimatedTimeMax: 40,
      },
      openingHours: {
        monday: { open: '08:00', close: '20:00', isClosed: false },
        tuesday: { open: '08:00', close: '20:00', isClosed: false },
        wednesday: { open: '08:00', close: '20:00', isClosed: false },
        thursday: { open: '08:00', close: '20:00', isClosed: false },
        friday: { open: '08:00', close: '21:00', isClosed: false },
        saturday: { open: '09:00', close: '21:00', isClosed: false },
        sunday: { open: '10:00', close: '18:00', isClosed: false },
      },
    });
    const biz2 = await Business.create({
      owner: String(merchant2.user._id),
      name: `${runId} Other Mart`,
      slug: `${runId.toLowerCase()}-other-mart`,
      category: 'Groceries',
      phone: '9876543999',
      address: '99 Cross Cut Rd',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641012',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });
    createdIds.businesses.push(String(biz1._id), String(biz2._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'Artisan Sourdough',
      price: 220,
      stock: 20,
      trackInventory: true,
      isAvailable: true,
    });
    const prod2 = await Product.create({
      business: String(biz2._id),
      name: 'Tea Tin',
      price: 150,
      stock: 15,
      trackInventory: true,
      isAvailable: true,
    });
    createdIds.products.push(String(prod1._id), String(prod2._id));

    const app = express();
    app.use(express.json());
    app.use('/api/businesses', businessRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (path: string, method: string, token?: string | null, body?: any) => {
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json();
      return { status: res.status, json };
    };

    // =========================================================================
    // [3] Unauthorized Merchant / Customer Cannot Modify Another Business's Pickup Settings
    // =========================================================================
    {
      const merch2Tamper = await requestJson(`/businesses/${biz1._id}`, 'PUT', merchant2.token, {
        pickupAvailable: true,
        pickupInstructions: 'Fake instruction',
      });
      assert.equal(merch2Tamper.status, 403, 'Other merchant must be blocked from updating pickup settings');

      const custTamper = await requestJson(`/businesses/${biz1._id}`, 'PUT', customer1.token, {
        pickupAvailable: true,
      });
      assert.equal(custTamper.status, 403, 'Customer must be blocked from updating business pickup settings');
      console.log('PASS [3]: Other merchant and customer blocked (403) from updating pickup settings');
    }

    // =========================================================================
    // [4] When Pickup Disabled, Customer Sees Unavailable & Checkout Blocked
    // =========================================================================
    {
      const eligDisabled = await requestJson(`/delivery-zones/business/${biz1._id}`, 'GET', customer1.token);
      assert.equal(eligDisabled.status, 200);
      assert.equal(eligDisabled.json.data.pickupAvailable, false);

      const checkDisabled = await requestJson('/delivery-zones/check', 'POST', customer1.token, {
        businessId: String(biz1._id),
        deliveryType: 'pickup',
      });
      assert.equal(checkDisabled.status, 200);
      assert.equal(checkDisabled.json.data.deliverable, false);
      assert.equal(checkDisabled.json.data.reasonCode, 'PICKUP_DISABLED');

      const orderBlocked = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876500111',
      });
      assert.equal(orderBlocked.status, 400, 'Order placement must fail when pickup is disabled');
      console.log('PASS [4]: Pickup hidden when disabled and blocked on checkout');
    }

    // =========================================================================
    // [1] Merchant Enables Pickup & Saves Instructions (+ Blank Address Rejected)
    // =========================================================================
    {
      const blankAddrReject = await requestJson(`/businesses/${biz1._id}`, 'PUT', merchant1.token, {
        pickupAvailable: true,
        address: '   ',
      });
      assert.equal(blankAddrReject.status, 400, 'Enabling pickup requires non-empty street address');

      const enableRes = await requestJson(`/businesses/${biz1._id}`, 'PUT', merchant1.token, {
        pickupAvailable: true,
        pickupInstructions: 'Collect at Desk B beside the Espresso Bar with your Order ID.',
      });
      assert.equal(enableRes.status, 200);
      assert.equal(enableRes.json.data.pickupAvailable, true);
      assert.equal(
        enableRes.json.data.pickupInstructions,
        'Collect at Desk B beside the Espresso Bar with your Order ID.'
      );

      const eligEnabled = await requestJson(`/delivery-zones/business/${biz1._id}`, 'GET', customer1.token);
      assert.equal(eligEnabled.status, 200);
      assert.equal(eligEnabled.json.data.pickupAvailable, true);
      console.log('PASS [1]: Merchant enables pickup and configures instructions');
    }

    // =========================================================================
    // [5, 6, 7, 8] Pickup Checkout (No Address, ₹0 Fee, Trusted DB Snapshot, Instructions Visible)
    // =========================================================================
    let pickupOrderId = '';
    {
      // Spoofed client pickupSnapshot/pickupAddress/pickupInstructions must be rejected
      const tamperPickup = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 2 }],
        deliveryType: 'pickup',
        pickupSnapshot: { address: 'Hacker Alley' },
        paymentMethod: 'pay_at_store',
        phone: '9876500111',
      });
      assert.equal(tamperPickup.status, 400, 'Client-supplied pickupSnapshot must be rejected');

      // Valid pickup checkout without deliveryAddress or deliveryAddressId
      const placePickup = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 2 }],
        deliveryType: 'pickup',
        deliveryAddress: null,
        deliveryAddressId: null,
        paymentMethod: 'pay_at_store',
        phone: '9876500111',
        notes: 'Please warm slightly if fresh',
      });
      assert.equal(placePickup.status, 201, `Expected 201, got ${JSON.stringify(placePickup.json)}`);
      const placed = placePickup.json.data;
      pickupOrderId = String(placed._id);
      createdIds.orders.push(pickupOrderId);

      assert.equal(placed.deliveryType, 'pickup');
      assert.equal(placed.deliveryAddress, null, 'Pickup orders must not store delivery address');
      assert.equal(placed.deliveryFee, 0, 'Pickup orders must always have zero delivery charge');
      assert.equal(placed.totalAmount, 440);
      assert.equal(placed.orderStatus, 'Pending');
      assert.equal(placed.paymentStatus, 'pending');
      assert.ok(placed.pickupSnapshot, 'Pickup order must persist DB pickupSnapshot');
      assert.equal(placed.pickupSnapshot.address, '42 MG Road');
      assert.equal(placed.pickupSnapshot.city, 'Coimbatore');
      assert.equal(placed.pickupSnapshot.postalCode, '641001');
      assert.equal(
        placed.pickupSnapshot.pickupInstructions,
        'Collect at Desk B beside the Espresso Bar with your Order ID.'
      );
      assert.equal(placed.pickupSnapshot.openingHours.monday.open, '08:00');

      // Verify merchant later editing instructions preserves customer order snapshot immutably
      await requestJson(`/businesses/${biz1._id}`, 'PUT', merchant1.token, {
        pickupInstructions: 'Updated future instructions.',
      });

      const custDetail = await requestJson(`/orders/${pickupOrderId}`, 'GET', customer1.token);
      assert.equal(custDetail.status, 200);
      assert.equal(
        custDetail.json.data.pickupSnapshot.pickupInstructions,
        'Collect at Desk B beside the Espresso Bar with your Order ID.',
        'Historical order pickup instructions snapshot must remain immutable'
      );

      // Cross-customer blocked
      const cust2View = await requestJson(`/orders/${pickupOrderId}`, 'GET', customer2.token);
      assert.equal(cust2View.status, 403);
      console.log('PASS [5, 6, 7, 8]: Zero delivery fee, no delivery address, immutable DB pickupSnapshot & instructions verified');
    }

    // =========================================================================
    // [9] Merchant Isolation on Pickup Orders Listing
    // =========================================================================
    let otherBizPickupOrderId = '';
    {
      const p2 = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz2._id),
        items: [{ productId: String(prod2._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876500111',
      });
      assert.equal(p2.status, 201);
      otherBizPickupOrderId = String(p2.json.data._id);
      createdIds.orders.push(otherBizPickupOrderId);

      const m1Orders = await requestJson('/orders/merchant?deliveryType=pickup', 'GET', merchant1.token);
      assert.equal(m1Orders.status, 200);
      assert.ok(m1Orders.json.data.some((o: any) => o._id === pickupOrderId));
      assert.ok(!m1Orders.json.data.some((o: any) => o._id === otherBizPickupOrderId));

      const m2BlockedView = await requestJson(`/orders/${pickupOrderId}`, 'GET', merchant2.token);
      assert.equal(m2BlockedView.status, 403);
      console.log('PASS [9]: Merchant sees only own pickup orders');
    }

    // =========================================================================
    // [10, 11, 12, 13, 17] Confirm -> Preparing -> Ready for Pickup (Timestamp + Notification) & Invalid Transitions
    // =========================================================================
    {
      // Cannot complete pickup handover before Ready
      const earlyHandover = await requestJson(
        `/orders/${pickupOrderId}/pickup-handover`,
        'POST',
        merchant1.token,
        {}
      );
      assert.equal(earlyHandover.status, 400);
      assert.equal(earlyHandover.json.code, 'INVALID_PICKUP_STATE');

      // Customer blocked from updating status
      const custConfirm = await requestJson(`/orders/${pickupOrderId}/accept`, 'POST', customer1.token, {});
      assert.equal(custConfirm.status, 403);

      // Confirm (Pending -> Accepted)
      const acceptRes = await requestJson(`/orders/${pickupOrderId}/accept`, 'POST', merchant1.token, {});
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.json.data.orderStatus, 'Accepted');

      // Invalid skip Accepted -> Ready rejected
      const skipReady = await requestJson(`/orders/${pickupOrderId}/status`, 'PUT', merchant1.token, {
        status: 'Ready',
      });
      assert.equal(skipReady.status, 400);

      // Accepted -> Preparing
      const prepRes = await requestJson(`/orders/${pickupOrderId}/status`, 'PUT', merchant1.token, {
        status: 'Preparing',
      });
      assert.equal(prepRes.status, 200);
      assert.equal(prepRes.json.data.orderStatus, 'Preparing');

      // Preparing -> Ready (Ready for Pickup)
      const readyRes = await requestJson(`/orders/${pickupOrderId}/status`, 'PUT', merchant1.token, {
        status: 'Ready',
      });
      assert.equal(readyRes.status, 200);
      assert.equal(readyRes.json.data.orderStatus, 'Ready');
      assert.ok(readyRes.json.data.readyForPickupAt, 'readyForPickupAt timestamp must be recorded');

      // Customer sees Ready status, timestamp, and notification (honest, no SMS/WhatsApp claim)
      const custViewReady = await requestJson(`/orders/${pickupOrderId}`, 'GET', customer1.token);
      assert.equal(custViewReady.status, 200);
      assert.equal(custViewReady.json.data.orderStatus, 'Ready');
      assert.ok(custViewReady.json.data.readyForPickupAt);

      const readyNotif = await Notification.findOne({
        relatedId: pickupOrderId,
        user: String(customer1.user._id),
        title: { $regex: /Ready for Pickup/i },
      }).lean();
      assert.ok(readyNotif, 'Customer Ready for Pickup notification must be recorded');
      assert.ok(
        String(readyNotif!.message).includes('42 MG Road'),
        'Ready notification should mention verified pickup location'
      );
      assert.ok(
        !/sms|whatsapp|email/i.test(readyNotif!.message),
        'Notification must not fabricate unverified external channel sends'
      );

      // Pickup order cannot transition to Out for Delivery
      const badOutForDelivery = await requestJson(
        `/orders/${pickupOrderId}/status`,
        'PUT',
        merchant1.token,
        { status: 'Out for Delivery' }
      );
      assert.equal(badOutForDelivery.status, 400);
      console.log('PASS [10, 11, 12, 13, 17]: Confirm -> Preparing -> Ready for Pickup timestamps, notification, & transition guards verified');
    }

    // =========================================================================
    // [14, 15, 18, 19] Secure Pickup Handover, Timestamps, Duplicate Protection & Payment Separation
    // =========================================================================
    {
      // Resend OTP with real test email capture to obtain the 6-digit handover OTP cleanly
      process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS = '0';
      let capturedPickupOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) capturedPickupOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      const resendRes = await requestJson(`/orders/${pickupOrderId}/pickup-otp/resend`, 'POST', customer1.token, {});
      assert.equal(resendRes.status, 200);
      assert.match(capturedPickupOtp, /^\d{6}$/);

      // Customer blocked from completing handover
      const custHandover = await requestJson(
        `/orders/${pickupOrderId}/pickup-handover`,
        'POST',
        customer1.token,
        { otp: capturedPickupOtp }
      );
      assert.equal(custHandover.status, 403);

      // Other merchant blocked from completing handover
      const m2Handover = await requestJson(
        `/orders/${pickupOrderId}/pickup-handover`,
        'POST',
        merchant2.token,
        { otp: capturedPickupOtp }
      );
      assert.equal(m2Handover.status, 403);

      // Concurrent duplicate handover test: only 1 succeeds (200), duplicate fails (409)
      const [h1, h2] = await Promise.all([
        requestJson(`/orders/${pickupOrderId}/pickup-handover`, 'POST', merchant1.token, {
          otp: capturedPickupOtp,
          note: 'Checked Order ID at Desk B',
        }),
        requestJson(`/orders/${pickupOrderId}/pickup-handover`, 'POST', merchant1.token, {
          otp: capturedPickupOtp,
          note: 'Concurrent retry',
        }),
      ]);
      const statuses = [h1.status, h2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [200, 409], `Expected [200, 409] on concurrent pickup handover, got ${statuses}`);
      const winner = h1.status === 200 ? h1.json.data : h2.json.data;

      assert.equal(winner.orderStatus, 'Completed');
      assert.ok(winner.pickedUpAt, 'pickedUpAt timestamp must be persisted');
      assert.ok(winner.pickupHandover?.completedAt, 'pickupHandover.completedAt must be persisted');
      assert.equal(winner.pickupHandover.completedBy, String(merchant1.user._id));
      assert.equal(winner.pickupHandover.verificationMethod, 'otp');
      assert.equal(winner.pickupHandover.otpVerified, true);
      assert.equal(winner.paymentStatus, 'pending', 'Pickup completion MUST NOT mark pay_at_store paid automatically');

      // Subsequent duplicate handover attempt also rejected cleanly 409
      const dupHandover = await requestJson(
        `/orders/${pickupOrderId}/pickup-handover`,
        'POST',
        merchant1.token,
        { otp: capturedPickupOtp }
      );
      assert.equal(dupHandover.status, 409);
      assert.equal(dupHandover.json.code, 'PICKUP_ALREADY_COMPLETED');

      const handoverAudit = await AuditLog.findOne({
        targetId: pickupOrderId,
        action: 'order.pickup_otp_verified',
      }).lean();
      assert.ok(handoverAudit, 'AuditLog entry for verified pickup handover must exist');
      console.log('PASS [14, 15, 18, 19]: Pickup handover recorded timestamps, actor audit, duplicate rejection, and kept paymentStatus separate');
    }

    // =========================================================================
    // [2, 16, 20] Disable Pickup, Delivery Order Rejection on Pickup Action & Existing Delivery/Cancellation Preservation
    // =========================================================================
    {
      // Create a valid delivery order and verify delivery still works + pickup-handover fails 400
      const deliveryRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: {
          street: '88 Race Course Rd',
          city: 'Coimbatore',
          state: 'Tamil Nadu',
          postalCode: '641018',
        },
        paymentMethod: 'cod',
        phone: '9876500111',
      });
      assert.equal(deliveryRes.status, 201, `Delivery order failed: ${JSON.stringify(deliveryRes.json)}`);
      const deliveryOrderId = String(deliveryRes.json.data._id);
      createdIds.orders.push(deliveryOrderId);

      assert.equal(deliveryRes.json.data.deliveryFee, 40);
      assert.equal(deliveryRes.json.data.pickupSnapshot, null);

      for (const s of ['Accepted', 'Preparing', 'Ready']) {
        const up = await requestJson(`/orders/${deliveryOrderId}/status`, 'PUT', merchant1.token, { status: s });
        assert.equal(up.status, 200);
      }

      const deliveryHandoverBlocked = await requestJson(
        `/orders/${deliveryOrderId}/pickup-handover`,
        'POST',
        merchant1.token,
        {}
      );
      assert.equal(deliveryHandoverBlocked.status, 400);
      assert.equal(deliveryHandoverBlocked.json.code, 'PICKUP_ONLY_ACTION');

      // Inventory stock deduction & Pending order cancellation restock still work
      const stockAfterOrders = await Product.findById(prod1._id).lean();
      assert.equal(stockAfterOrders!.stock, 17, 'Stock should reflect 2 + 1 ordered units deducted (20 -> 17)');

      const cancelPickupOrder = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876500111',
      });
      assert.equal(cancelPickupOrder.status, 201);
      createdIds.orders.push(String(cancelPickupOrder.json.data._id));

      const cancelRes = await requestJson(
        `/orders/${cancelPickupOrder.json.data._id}/cancel`,
        'POST',
        customer1.token,
        { reason: 'Testing inventory restock' }
      );
      assert.equal(cancelRes.status, 200);
      const stockAfterCancel = await Product.findById(prod1._id).lean();
      assert.equal(stockAfterCancel!.stock, 17, 'Cancelled pickup order should restore stock 16 -> 17');

      // [2] Merchant disables pickup -> checkout immediately blocks new pickup orders
      const disableRes = await requestJson(`/businesses/${biz1._id}`, 'PUT', merchant1.token, {
        pickupAvailable: false,
      });
      assert.equal(disableRes.status, 200);
      assert.equal(disableRes.json.data.pickupAvailable, false);

      const postDisablePickup = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876500111',
      });
      assert.equal(postDisablePickup.status, 400);
      console.log('PASS [2, 16, 20]: Disabling pickup, blocking pickup handover on delivery, & preserving delivery/cancel/inventory verified');
    }

    console.log('ALL 20 PICKUP FULFILMENT TESTS PASSED');
  } finally {
    if (origCooldown === undefined) delete process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS;
    else process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS = origCooldown;
    setEmailTransportForTesting(null);
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (createdIds.orders.length > 0) {
      await InventoryMovement.deleteMany({ orderId: { $in: createdIds.orders } });
      await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } });
      await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
      await OrderIdempotency.deleteMany({ orderId: { $in: createdIds.orders } });
      await Order.deleteMany({ _id: { $in: createdIds.orders } });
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
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

runPickupFulfillmentTests().catch(err => {
  console.error('PICKUP FULFILMENT TEST FAILED:', err);
  process.exit(1);
});
