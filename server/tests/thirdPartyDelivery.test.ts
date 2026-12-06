import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
import pricingRoutes from '../routes/pricing.routes.js';
import orderRoutes from '../routes/order.routes.js';
import deliveryZoneRoutes from '../routes/deliveryZone.routes.js';
import deliveryProviderRoutes from '../routes/deliveryProvider.routes.js';

function signWebhookBody(rawBody: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function runThirdPartyDeliveryTests() {
  const runId = `test-tp-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  const prevEnv = {
    DELIVERY_PROVIDER_MODE: process.env.DELIVERY_PROVIDER_MODE,
    DELIVERY_PROVIDER_ENV: process.env.DELIVERY_PROVIDER_ENV,
    DELIVERY_PROVIDER_NAME: process.env.DELIVERY_PROVIDER_NAME,
    DELIVERY_PROVIDER_LABEL: process.env.DELIVERY_PROVIDER_LABEL,
    DELIVERY_PROVIDER_BASE_URL: process.env.DELIVERY_PROVIDER_BASE_URL,
    DELIVERY_PROVIDER_API_KEY: process.env.DELIVERY_PROVIDER_API_KEY,
    DELIVERY_PROVIDER_WEBHOOK_SECRET: process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET,
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(
      express.json({
        limit: '10mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/delivery-zones', deliveryZoneRoutes);
    app.use('/api/delivery-providers', deliveryProviderRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method: string,
      token?: string,
      body?: Record<string, any> | string,
      extraHeaders: Record<string, string> = {}
    ) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...extraHeaders,
      };
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${apiBase}${path}`, {
        method,
        headers,
        body:
          body === undefined
            ? undefined
            : typeof body === 'string'
              ? body
              : JSON.stringify(body),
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

    const passwordHash = await bcrypt.hash('ThirdPartyPass123!', 10);
    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'delivery_person' | 'admin',
      extra: Record<string, any> = {}
    ) => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9876543210',
        password: passwordHash,
        role,
        status: 'active',
        addresses: [
          {
            _id: `${runId}-${name.replace(/[^a-z0-9]/gi, '')}-addr-1`,
            label: 'Home',
            addressType: 'Home',
            fullName: name,
            phone: '9876543210',
            houseNumber: '42',
            street: 'Indiranagar 100ft Rd',
            area: 'Indiranagar',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560038',
            country: 'India',
            latitude: 12.9784,
            longitude: 77.6408,
            isDefault: true,
          },
          {
            _id: `${runId}-${name.replace(/[^a-z0-9]/gi, '')}-addr-2`,
            label: 'Remote Pin',
            addressType: 'Other',
            fullName: name,
            phone: '9876543210',
            houseNumber: '10',
            street: 'Outskirts Rd',
            area: 'Remote',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '000000',
            country: 'India',
            isDefault: false,
          },
        ],
        ...extra,
      });
      createdIds.users.push(String(user._id));
      return { user, token: signToken(user) };
    };

    const merchantA = await makeUser('Merchant A', 'owner');
    const merchantB = await makeUser('Merchant B', 'owner');
    const customer1 = await makeUser('Customer One', 'customer');

    const bizA = await Business.create({
      name: `Fresh Store ${runId}`,
      slug: `${runId}-fresh-store`,
      category: 'Grocery',
      description: 'Fresh grocery store for third-party delivery tests',
      address: '12 MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      latitude: 12.9716,
      longitude: 77.5946,
      phone: '9876500001',
      email: `${runId}-fresh@example.com`,
      owner: String(merchantA.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
      deliveryConfig: {
        enforceZones: false,
        thirdPartyDeliveryEnabled: false,
        defaultDeliveryFee: 25,
        freeDeliveryThreshold: null,
      },
    });
    createdIds.businesses.push(String(bizA._id));

    const driverA = await makeUser('Driver A', 'delivery_person', {
      assignedBusiness: String(bizA._id),
    });

    const prodA = await Product.create({
      business: String(bizA._id),
      name: `Organic Rice ${runId}`,
      description: 'Test product',
      price: 240,
      category: 'Grains',
      stock: 50,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    createdIds.products.push(String(prodA._id));

    const validAddrId = String(customer1.user.addresses[0]._id);
    const badPinAddrId = String(customer1.user.addresses[1]._id);

    // =========================================================================
    // [1] DISABLED / UNCONFIGURED PROVIDER & OPT-IN VALIDATION
    // =========================================================================
    {
      delete process.env.DELIVERY_PROVIDER_MODE;
      delete process.env.DELIVERY_PROVIDER_BASE_URL;
      delete process.env.DELIVERY_PROVIDER_API_KEY;
      delete process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET;

      const cfgDisabled = await requestJson('/delivery-providers/config-status', 'GET');
      assert.equal(cfgDisabled.status, 200);
      assert.equal(cfgDisabled.body.data.configured, false);
      assert.equal(cfgDisabled.body.data.setupRequired, true);
      assert.equal(cfgDisabled.body.data.mode, 'disabled');

      // Enabling external mode without credentials must also fail closed cleanly (503 / unconfigured)
      process.env.DELIVERY_PROVIDER_MODE = 'external';
      const cfgExternalMissing = await requestJson('/delivery-providers/config-status', 'GET');
      assert.equal(cfgExternalMissing.status, 200);
      assert.equal(cfgExternalMissing.body.data.configured, false);
      assert.equal(cfgExternalMissing.body.data.mode, 'external');

      // Webhook fails closed with 503 when unconfigured
      const webhookUnconfigured = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        { eventId: 'evt-unconf', status: 'PICKED_UP' },
        { 'x-delivery-signature': 'fake' }
      );
      assert.equal(webhookUnconfigured.status, 503);

      // Turn provider mode back to disabled & merchant has opt-in false
      process.env.DELIVERY_PROVIDER_MODE = 'disabled';

      // Opt-in validation: cannot enable thirdPartyDeliveryEnabled when deliveryAvailable is false
      const toggleFail = await requestJson(
        `/businesses/${bizA._id}`,
        'PUT',
        merchantA.token,
        {
          deliveryAvailable: false,
          deliveryConfig: { thirdPartyDeliveryEnabled: true },
        }
      );
      assert.equal(toggleFail.status, 400);

      // Quote with merchant opt-in false returns disabled message cleanly
      const quoteDisabled = await requestJson('/delivery-providers/quote', 'POST', customer1.token, {
        businessId: String(bizA._id),
        addressId: validAddrId,
        subtotal: 240,
      });
      assert.equal(quoteDisabled.status, 200);
      assert.equal(quoteDisabled.body.data.available, false);
      assert.equal(quoteDisabled.body.data.reasonCode, 'THIRD_PARTY_DISABLED_FOR_STORE');

      // Customer cannot force third_party checkout when merchant disabled it
      const quoteBlocked = await requestJson('/pricing/checkout-quote', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddressId: validAddrId,
      });
      assert.equal(quoteBlocked.status, 400);

      // Merchant turns ON opt-in cleanly while provider still disabled -> quote tells truth (unconfigured)
      const toggleOn = await requestJson(
        `/businesses/${bizA._id}`,
        'PUT',
        merchantA.token,
        {
          deliveryAvailable: true,
          deliveryConfig: { thirdPartyDeliveryEnabled: true },
        }
      );
      assert.equal(toggleOn.status, 200);
      assert.equal(toggleOn.body.data.deliveryConfig.thirdPartyDeliveryEnabled, true);

      const quoteUnconfigured = await requestJson('/delivery-providers/quote', 'POST', customer1.token, {
        businessId: String(bizA._id),
        addressId: validAddrId,
        subtotal: 240,
      });
      assert.equal(quoteUnconfigured.status, 200);
      assert.equal(quoteUnconfigured.body.data.available, false);
      assert.equal(quoteUnconfigured.body.data.reasonCode, 'PROVIDER_NOT_CONFIGURED');

      // Booking on unconfigured provider returns 503 (create a confirmed delivery order first)
      const regularOrder = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'merchant',
        deliveryAddressId: validAddrId,
        phone: '9876543210',
        paymentMethod: 'cod',
      });
      assert.equal(regularOrder.status, 201);
      createdIds.orders.push(String(regularOrder.body.data._id));

      await requestJson(`/orders/${regularOrder.body.data._id}/accept`, 'POST', merchantA.token);
      const bookUnconf = await requestJson(
        `/delivery-providers/orders/${regularOrder.body.data._id}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(bookUnconf.status, 503);
      assert.equal(bookUnconf.body.code, 'PROVIDER_NOT_CONFIGURED');

      console.log('PASS [1]: Unconfigured/disabled provider fails closed (503) and merchant opt-in validation enforced');
    }

    // =========================================================================
    // [2] MOCK ADAPTER ACTIVE: SERVICEABILITY, CHECKOUT QUOTE & ORDER CREATION
    // =========================================================================
    const WEBHOOK_SECRET = 'test-webhook-secret-localhub-9988';
    process.env.DELIVERY_PROVIDER_MODE = 'mock';
    process.env.DELIVERY_PROVIDER_NAME = 'mock_courier';
    process.env.DELIVERY_PROVIDER_LABEL = 'Mock Express Partner';
    process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET = WEBHOOK_SECRET;

    let tpOrderId = '';
    {
      const cfgMock = await requestJson('/delivery-providers/config-status', 'GET');
      assert.equal(cfgMock.status, 200);
      assert.equal(cfgMock.body.data.configured, true);
      assert.equal(cfgMock.body.data.isMockAdapter, true);
      assert.equal(cfgMock.body.data.mode, 'mock');

      // Unserviceable PIN returns serviceable: false
      const badQuote = await requestJson('/delivery-providers/quote', 'POST', customer1.token, {
        businessId: String(bizA._id),
        addressId: badPinAddrId,
        subtotal: 240,
      });
      assert.equal(badQuote.status, 200);
      assert.equal(badQuote.body.data.available, true);
      assert.equal(badQuote.body.data.serviceable, false);
      assert.equal(badQuote.body.data.reasonCode, 'UNSERVICEABLE_PIN');

      // Serviceable address returns real quote from mock adapter
      const okQuote = await requestJson('/delivery-providers/quote', 'POST', customer1.token, {
        businessId: String(bizA._id),
        addressId: validAddrId,
        subtotal: 240,
      });
      assert.equal(okQuote.status, 200);
      assert.equal(okQuote.body.data.available, true);
      assert.equal(okQuote.body.data.serviceable, true);
      assert.ok(okQuote.body.data.quoteId.startsWith('MOCKQT-'));
      assert.ok(okQuote.body.data.deliveryCharge >= 35);

      // Checkout pricing quote computes third-party charge authoritatively
      const checkoutQuote = await requestJson('/pricing/checkout-quote', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddressId: validAddrId,
      });
      assert.equal(checkoutQuote.status, 200);
      assert.equal(checkoutQuote.body.data.deliveryFulfillmentMode, 'third_party');
      assert.equal(
        checkoutQuote.body.data.deliveryFee,
        checkoutQuote.body.data.thirdPartyQuote.deliveryCharge
      );
      assert.equal(checkoutQuote.body.data.delivery.pricingMode, 'third_party_quote');

      // Reject client injecting protected thirdPartyDelivery object during order creation
      const spoofedCreate = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddressId: validAddrId,
        phone: '9876543210',
        paymentMethod: 'cod',
        thirdPartyDelivery: { status: 'delivered', trackingReference: 'FAKE-TRK' },
      });
      assert.equal(spoofedCreate.status, 400);

      // Valid third-party checkout ignores tampered deliveryFee and stores initial quote_fetched state
      const tpOrderRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 2 }],
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddressId: validAddrId,
        deliveryFee: 0, // tamper attempt must be ignored
        phone: '9876543210',
        paymentMethod: 'cod',
      });
      assert.equal(tpOrderRes.status, 201);
      tpOrderId = String(tpOrderRes.body.data._id);
      createdIds.orders.push(tpOrderId);

      assert.equal(tpOrderRes.body.data.deliveryFulfillmentMode, 'third_party');
      assert.equal(tpOrderRes.body.data.orderStatus, 'Pending');
      assert.equal(tpOrderRes.body.data.thirdPartyDelivery.status, 'quote_fetched');
      assert.equal(
        tpOrderRes.body.data.deliveryFee,
        checkoutQuote.body.data.deliveryFee
      );
      assert.equal(tpOrderRes.body.data.totalAmount, 480 + tpOrderRes.body.data.deliveryFee);

      console.log('PASS [2]: Serviceability check, authoritative third-party checkout pricing, and spoof rejection verified');
    }

    // =========================================================================
    // [3] BOOKING PRECONDITIONS, ACCESS CONTROL & FAILURE RECOVERY
    // =========================================================================
    {
      // Pending order cannot be booked yet
      const pendingBook = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(pendingBook.status, 400);
      assert.equal(pendingBook.body.code, 'ORDER_NOT_CONFIRMED');

      // Customer & unrelated Merchant B rejected
      const custBook = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/book`,
        'POST',
        customer1.token
      );
      assert.equal(custBook.status, 403);

      const otherMerchantBook = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/book`,
        'POST',
        merchantB.token
      );
      assert.equal(otherMerchantBook.status, 403);

      // Pickup order cannot book third-party delivery
      const pickupOrderRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(bizA._id),
        items: [{ productId: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        phone: '9876543210',
        paymentMethod: 'pay_at_store',
      });
      assert.equal(pickupOrderRes.status, 201);
      createdIds.orders.push(String(pickupOrderRes.body.data._id));
      await requestJson(`/orders/${pickupOrderRes.body.data._id}/accept`, 'POST', merchantA.token);
      const pickupBook = await requestJson(
        `/delivery-providers/orders/${pickupOrderRes.body.data._id}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(pickupBook.status, 400);
      assert.equal(pickupBook.body.code, 'PICKUP_ORDER_INELIGIBLE');

      // Payment gating: unpaid non-COD / failed payment cannot book
      const failedOrder = await Order.create({
        orderNumber: `LH-FAIL-${Date.now()}`,
        customer: String(customer1.user._id),
        customerName: customer1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [
          {
            product: String(prodA._id),
            name: prodA.name,
            price: 240,
            quantity: 1,
          },
        ],
        subtotal: 240,
        discount: 0,
        deliveryFee: 45,
        totalAmount: 285,
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddress: customer1.user.addresses[0],
        phone: '9876543210',
        paymentMethod: 'cod',
        paymentStatus: 'failed',
        orderStatus: 'Accepted',
      });
      createdIds.orders.push(String(failedOrder._id));

      const failedPayBook = await requestJson(
        `/delivery-providers/orders/${failedOrder._id}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(failedPayBook.status, 400);
      assert.equal(failedPayBook.body.code, 'INVALID_PAYMENT_STATUS');

      const unpaidNonCodOrder = await Order.create({
        orderNumber: `LH-UNPAID-${Date.now()}`,
        customer: String(customer1.user._id),
        customerName: customer1.user.name,
        business: String(bizA._id),
        businessName: bizA.name,
        items: [
          {
            product: String(prodA._id),
            name: prodA.name,
            price: 240,
            quantity: 1,
          },
        ],
        subtotal: 240,
        discount: 0,
        deliveryFee: 45,
        totalAmount: 285,
        deliveryType: 'delivery',
        deliveryFulfillmentMode: 'third_party',
        deliveryAddress: customer1.user.addresses[0],
        phone: '9876543210',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'pending',
        orderStatus: 'Accepted',
      });
      createdIds.orders.push(String(unpaidNonCodOrder._id));

      const unpaidNonCodBook = await requestJson(
        `/delivery-providers/orders/${unpaidNonCodOrder._id}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(unpaidNonCodBook.status, 400);
      assert.equal(unpaidNonCodBook.body.code, 'PAYMENT_REQUIRED_BEFORE_BOOKING');

      const paidOk = await requestJson(
        `/orders/${unpaidNonCodOrder._id}/payment`,
        'PUT',
        merchantA.token,
        { paymentStatus: 'paid', confirmed: true, reference: 'PREPAID-OK-1' }
      );
      assert.equal(paidOk.status, 200);
      const paidQuoteOk = await requestJson(
        `/delivery-providers/orders/${unpaidNonCodOrder._id}/quote`,
        'POST',
        merchantA.token
      );
      assert.equal(paidQuoteOk.status, 200);

      // Confirm tpOrder -> Accepted
      const acceptRes = await requestJson(`/orders/${tpOrderId}/accept`, 'POST', merchantA.token);
      assert.equal(acceptRes.status, 200);
      assert.equal(acceptRes.body.data.orderStatus, 'Accepted');

      // Fetch / refresh order quote succeeds cleanly
      const orderQuoteRes = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/quote`,
        'POST',
        merchantA.token
      );
      assert.equal(orderQuoteRes.status, 200);
      assert.equal(orderQuoteRes.body.data.order.thirdPartyDelivery.status, 'quote_fetched');

      // Simulated booking failure sets status='failed' WITHOUT falsely marking Out for Delivery
      const failBook = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/book`,
        'POST',
        merchantA.token,
        { note: '[MOCK_FAIL_BOOKING]' }
      );
      assert.equal(failBook.status, 502);
      const afterFail = await Order.findById(tpOrderId).lean();
      assert.equal(afterFail?.orderStatus, 'Accepted');
      assert.equal(afterFail?.thirdPartyDelivery?.status, 'failed');
      assert.ok(afterFail?.thirdPartyDelivery?.lastError?.includes('Simulated'));

      console.log('PASS [3]: Booking preconditions, RBAC, and failure state preservation verified');
    }

    // =========================================================================
    // [4] CONCURRENT IDEMPOTENT BOOKING, RETRY RECOVERY & PRE-PICKUP CANCELLATION
    // =========================================================================
    let bookingId = '';
    {
      // Retry concurrently after failure -> no duplicate bookings
      const [book1, book2] = await Promise.all([
        requestJson(`/delivery-providers/orders/${tpOrderId}/book`, 'POST', merchantA.token),
        requestJson(`/delivery-providers/orders/${tpOrderId}/book`, 'POST', merchantA.token),
      ]);

      const statuses = [book1.status, book2.status].sort();
      const succeeded = [book1, book2].filter(r => r.status === 200);
      assert.ok(succeeded.length >= 1, `Expected at least one 200 booking response, got ${statuses.join(',')}`);
      assert.ok(
        statuses.every(s => s === 200 || s === 409),
        `Concurrent duplicate booking must return 200/200-replay or 200/409, got ${statuses.join(',')}`
      );

      const postBookOrder = await Order.findById(tpOrderId).lean();
      assert.equal(postBookOrder?.thirdPartyDelivery?.status, 'booked');
      assert.ok(postBookOrder?.thirdPartyDelivery?.bookingId?.startsWith('MOCKBK-'));
      assert.ok(postBookOrder?.thirdPartyDelivery?.trackingReference?.startsWith('TRK-'));
      assert.equal(postBookOrder?.thirdPartyDelivery?.trackingUrl, null); // Mock never invents fake tracking URLs
      bookingId = postBookOrder!.thirdPartyDelivery!.bookingId!;

      // Sequential duplicate booking returns idempotent replay with exact same bookingId
      const replayBook = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(replayBook.status, 200);
      assert.equal(replayBook.body.idempotentReplay, true);
      assert.equal(replayBook.body.data.thirdPartyDelivery.bookingId, bookingId);

      // Internal driver assignment is blocked while active partner booking exists
      const driverBlocked = await requestJson(
        `/orders/${tpOrderId}/delivery-assign`,
        'POST',
        merchantA.token,
        { deliveryPersonId: String(driverA.user._id) }
      );
      assert.equal(driverBlocked.status, 409);

      // Cancel pre-pickup works and allows re-booking cleanly
      const cancelPre = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/cancel`,
        'POST',
        merchantA.token,
        { reason: 'Packaging needs repack' }
      );
      assert.equal(cancelPre.status, 200);
      assert.equal(cancelPre.body.data.thirdPartyDelivery.status, 'cancelled');

      // Re-book for webhook progression test
      const rebook = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/book`,
        'POST',
        merchantA.token
      );
      assert.equal(rebook.status, 200);
      assert.equal(rebook.body.data.thirdPartyDelivery.status, 'booked');
      bookingId = rebook.body.data.thirdPartyDelivery.bookingId;

      // Refresh status endpoint succeeds cleanly
      const pollRes = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/refresh-status`,
        'POST',
        merchantA.token
      );
      assert.equal(pollRes.status, 200);

      console.log('PASS [4]: Concurrent idempotency, retry recovery, driver exclusion, and pre-pickup cancellation verified');
    }

    // =========================================================================
    // [5] SPOOFING BLOCKS, HMAC WEBHOOKS, DEDUP, OUT-OF-ORDER & COD SEPARATION
    // =========================================================================
    {
      // Merchant cannot manually force active third-party order to Out for Delivery or Completed
      const manualReady = await requestJson(`/orders/${tpOrderId}/status`, 'PUT', merchantA.token, {
        status: 'Preparing',
      });
      assert.equal(manualReady.status, 200);
      const manualReady2 = await requestJson(`/orders/${tpOrderId}/status`, 'PUT', merchantA.token, {
        status: 'Ready',
      });
      assert.equal(manualReady2.status, 200);

      const spoofDispatch = await requestJson(`/orders/${tpOrderId}/status`, 'PUT', merchantA.token, {
        status: 'Out for Delivery',
      });
      assert.equal(spoofDispatch.status, 403);
      assert.equal(spoofDispatch.body.code, 'THIRD_PARTY_STATUS_PROTECTED');

      const spoofMeta = await requestJson(`/orders/${tpOrderId}/status`, 'PUT', merchantA.token, {
        status: 'Cancelled',
        source: 'delivery_provider',
      });
      assert.equal(spoofMeta.status, 400);

      const spoofHandover = await requestJson(
        `/orders/${tpOrderId}/delivery-complete`,
        'POST',
        merchantA.token,
        { note: 'Pretend courier delivered' }
      );
      assert.equal(spoofHandover.status, 403);

      // Invalid / missing webhook signature rejected with 401
      const badSigRes = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        JSON.stringify({ eventId: 'evt-bad', bookingId, status: 'PICKED_UP' }),
        { 'x-delivery-signature': '0000invalid' }
      );
      assert.equal(badSigRes.status, 401);

      // Valid signed webhook: PICKUP_ASSIGNED (seq 1)
      const rawEv1 = JSON.stringify({
        eventId: `${runId}-ev1`,
        bookingId,
        status: 'PICKUP_ASSIGNED',
        sequenceNumber: 1,
        note: 'Courier Ramesh en route to store',
      });
      const ev1 = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        rawEv1,
        { 'x-delivery-signature': signWebhookBody(rawEv1, WEBHOOK_SECRET) }
      );
      assert.equal(ev1.status, 200);
      assert.equal(ev1.body.duplicate, false);

      // Valid signed webhook: PICKED_UP (seq 2) -> Out for Delivery with source delivery_provider
      const rawEv2 = JSON.stringify({
        eventId: `${runId}-ev2`,
        bookingId,
        status: 'PICKED_UP',
        sequenceNumber: 2,
        trackingUrl: 'https://partner.example.test/track/123',
        note: 'Parcel picked up from merchant',
      });
      const ev2 = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        rawEv2,
        { 'x-delivery-signature': signWebhookBody(rawEv2, WEBHOOK_SECRET) }
      );
      assert.equal(ev2.status, 200);

      const afterPickup = await Order.findById(tpOrderId).lean();
      assert.equal(afterPickup?.orderStatus, 'Out for Delivery');
      assert.equal(afterPickup?.thirdPartyDelivery?.status, 'picked_up');
      assert.equal(
        afterPickup?.thirdPartyDelivery?.trackingUrl,
        'https://partner.example.test/track/123'
      );
      assert.equal(
        afterPickup?.statusHistory?.[afterPickup.statusHistory.length - 1]?.source,
        'delivery_provider'
      );

      // Post-pickup cancellation must be blocked!
      const cancelPostPickup = await requestJson(
        `/delivery-providers/orders/${tpOrderId}/cancel`,
        'POST',
        merchantA.token
      );
      assert.equal(cancelPostPickup.status, 400);
      assert.equal(cancelPostPickup.body.code, 'BOOKING_NOT_CANCELLABLE');

      // Duplicate webhook event is idempotent and does not duplicate history
      const dupEv2 = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        rawEv2,
        { 'x-delivery-signature': signWebhookBody(rawEv2, WEBHOOK_SECRET) }
      );
      assert.equal(dupEv2.status, 200);
      assert.equal(dupEv2.body.duplicate, true);

      // Out-of-order delayed event (seq 1 / BOOKED) is ignored cleanly
      const rawStale = JSON.stringify({
        eventId: `${runId}-ev-stale`,
        bookingId,
        status: 'BOOKED',
        sequenceNumber: 1,
        note: 'Delayed stale event',
      });
      const staleRes = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        rawStale,
        { 'x-delivery-signature': signWebhookBody(rawStale, WEBHOOK_SECRET) }
      );
      assert.equal(staleRes.status, 200);
      assert.equal(staleRes.body.ignoredOutOfOrder, true);
      const stillPickedUp = await Order.findById(tpOrderId).lean();
      assert.equal(stillPickedUp?.thirdPartyDelivery?.status, 'picked_up');
      assert.equal(stillPickedUp?.orderStatus, 'Out for Delivery');

      // Valid signed webhook: DELIVERED -> Completed while COD paymentStatus stays pending!
      const rawDelivered = JSON.stringify({
        eventId: `${runId}-ev3`,
        bookingId,
        status: 'DELIVERED',
        sequenceNumber: 4,
        note: 'Handed to recipient at gate',
      });
      const ev3 = await requestJson(
        '/delivery-providers/webhook',
        'POST',
        undefined,
        rawDelivered,
        { 'x-delivery-signature': signWebhookBody(rawDelivered, WEBHOOK_SECRET) }
      );
      assert.equal(ev3.status, 200);

      const finalOrder = await Order.findById(tpOrderId).lean();
      assert.equal(finalOrder?.orderStatus, 'Completed');
      assert.equal(finalOrder?.paymentStatus, 'pending'); // COD must remain unpaid until confirmed separately
      assert.equal(finalOrder?.thirdPartyDelivery?.status, 'delivered');
      assert.ok(finalOrder?.deliveredAt);

      // Customer serialization exposes safe tracking info and hides internal merchant/provider secrets
      const custView = await requestJson(`/orders/${tpOrderId}`, 'GET', customer1.token);
      assert.equal(custView.status, 200);
      assert.equal(custView.body.data.thirdPartyDelivery.status, 'delivered');
      assert.ok(custView.body.data.thirdPartyDelivery.trackingReference);
      assert.equal(custView.body.data.thirdPartyDelivery.bookingId, undefined);
      assert.equal(custView.body.data.thirdPartyDelivery.lastError, undefined);

      // Customer order tracking timeline & source attribution integration check
      const trackRes = await requestJson(`/orders/${tpOrderId}/tracking`, 'GET', customer1.token);
      assert.equal(trackRes.status, 200);
      assert.equal(trackRes.body.data.isTerminal, true);
      assert.equal(trackRes.body.data.liveLocationSupported, false);
      assert.equal(trackRes.body.data.thirdPartyDelivery.trackingUrl, 'https://partner.example.test/track/123');
      const outStage = trackRes.body.data.timeline.find((s: any) => s.key === 'Out for Delivery');
      const doneStage = trackRes.body.data.timeline.find((s: any) => s.key === 'Completed');
      assert.equal(outStage?.source, 'delivery_provider');
      assert.equal(doneStage?.source, 'delivery_provider');
      assert.ok(outStage?.timestamp);
      assert.ok(doneStage?.timestamp);

      // Ensure config-status and errors never leak webhook secrets
      const cfgCheck = await requestJson('/delivery-providers/config-status', 'GET');
      assert.equal(JSON.stringify(cfgCheck.body).includes(WEBHOOK_SECRET), false);
      assert.equal(JSON.stringify(badSigRes.body).includes(WEBHOOK_SECRET), false);

      console.log('PASS [5]: Webhook HMAC auth, dedup, out-of-order rejection, tracking timeline integration & secret isolation verified');
    }

    console.log('\nAll Third-Party Delivery Partner integration tests passed!');
  } finally {
    process.env.DELIVERY_PROVIDER_MODE = prevEnv.DELIVERY_PROVIDER_MODE;
    process.env.DELIVERY_PROVIDER_ENV = prevEnv.DELIVERY_PROVIDER_ENV;
    process.env.DELIVERY_PROVIDER_NAME = prevEnv.DELIVERY_PROVIDER_NAME;
    process.env.DELIVERY_PROVIDER_LABEL = prevEnv.DELIVERY_PROVIDER_LABEL;
    process.env.DELIVERY_PROVIDER_BASE_URL = prevEnv.DELIVERY_PROVIDER_BASE_URL;
    process.env.DELIVERY_PROVIDER_API_KEY = prevEnv.DELIVERY_PROVIDER_API_KEY;
    process.env.DELIVERY_PROVIDER_WEBHOOK_SECRET = prevEnv.DELIVERY_PROVIDER_WEBHOOK_SECRET;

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
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.disconnect();
    }
  }
}

runThirdPartyDeliveryTests().catch(err => {
  console.error('Third-party delivery integration tests failed:', err);
  process.exit(1);
});
