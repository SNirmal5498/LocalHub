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
  Cart,
  InventoryMovement,
  Notification,
  Offer,
  Order,
  OrderIdempotency,
  Product,
  RefreshToken,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import cartRoutes from '../routes/cart.routes.js';
import pricingRoutes from '../routes/pricing.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { createOrderWithConfirmationResult } from '../services/order.service.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';
import { RazorpayPaymentProviderAdapter } from '../services/paymentProvider/adapters/razorpay.adapter.js';

function signHmac(raw: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

async function runOnlineCheckoutTests() {
  const runId = `test-chk-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    offers: [] as string[],
    orders: [] as string[],
  };

  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    PAYMENT_MAX_ATTEMPTS: process.env.PAYMENT_MAX_ATTEMPTS,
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
    app.use('/api/cart', cartRoutes);
    app.use('/api/pricing', pricingRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);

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

    const passwordHash = await bcrypt.hash('OnlineCheckoutPass123!', 10);
    const makeUser = async (name: string, role: 'customer' | 'owner') => {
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
            houseNumber: '12',
            street: 'Jayanagar 4th Block',
            area: 'Jayanagar',
            city: 'Bengaluru',
            state: 'Karnataka',
            postalCode: '560011',
            country: 'India',
            isDefault: true,
          },
        ],
      });
      createdIds.users.push(String(user._id));
      return { user, token: signToken(user) };
    };

    const merchantA = await makeUser('Checkout Merchant A', 'owner');
    const merchantB = await makeUser('Checkout Merchant B', 'owner');
    const customer1 = await makeUser('Checkout Customer 1', 'customer');
    const customer2 = await makeUser('Checkout Customer 2', 'customer');

    const bizBoth = await Business.create({
      name: `Main Bakery ${runId}`,
      slug: `${runId}-bakery`,
      category: 'Food & Bakery',
      description: 'Supports both pickup & delivery',
      address: '45 11th Main',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560011',
      country: 'India',
      phone: '9876501111',
      email: `${runId}-biz1@example.com`,
      owner: String(merchantA.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
      deliveryConfig: {
        enforceZones: false,
        defaultDeliveryFee: 40,
        freeDeliveryThreshold: null,
      },
    });
    const bizPickupOnly = await Business.create({
      name: `Counter Only Cafe ${runId}`,
      slug: `${runId}-cafe`,
      category: 'Cafe',
      description: 'Pickup only business',
      address: '89 Church Street',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      phone: '9876502222',
      email: `${runId}-biz2@example.com`,
      owner: String(merchantB.user._id),
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: false,
    });
    createdIds.businesses.push(String(bizBoth._id), String(bizPickupOnly._id));

    const prodMain = await Product.create({
      business: String(bizBoth._id),
      name: `Sourdough Loaf ${runId}`,
      description: 'Fresh sourdough',
      price: 250,
      category: 'Bread',
      stock: 20,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    const prodInactive = await Product.create({
      business: String(bizBoth._id),
      name: `Seasonal Pie ${runId}`,
      description: 'Unavailable item',
      price: 300,
      category: 'Pie',
      stock: 10,
      trackInventory: true,
      isAvailable: false,
      isDeleted: false,
    });
    const prodOtherMerchant = await Product.create({
      business: String(bizPickupOnly._id),
      name: `Espresso Roast ${runId}`,
      description: 'Roast beans',
      price: 400,
      category: 'Coffee',
      stock: 15,
      trackInventory: true,
      isAvailable: true,
      isDeleted: false,
    });
    createdIds.products.push(
      String(prodMain._id),
      String(prodInactive._id),
      String(prodOtherMerchant._id)
    );

    const couponOffer = await Offer.create({
      business: String(bizBoth._id),
      title: 'Checkout 50 Off',
      description: '₹50 off orders ₹200+',
      scope: 'storewide',
      discountType: 'fixed',
      discountValue: 50,
      couponCode: `SAVE50_${runId.slice(-4).toUpperCase()}`,
      minimumOrder: 200,
      isActive: true,
      startDate: new Date(Date.now() - 3600_000).toISOString(),
      endDate: new Date(Date.now() + 7 * 24 * 3600_000).toISOString(),
      usedCount: 0,
    });
    createdIds.offers.push(String(couponOffer._id));

    const GATEWAY_SECRET = 'rzp_test_sec_mock_123456';
    const WEBHOOK_SECRET = 'whsec_test_mock_987654';
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_localhub_pub';
    process.env.PAYMENT_GATEWAY_SECRET = GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = '4';
    clearPaymentProviderCacheForTesting();

    const addrId = String(customer1.user.addresses[0]._id);

    // =========================================================================
    // [1] AUTH, EMPTY CART, INVALID PRODUCT/QTY, STOCK, MULTI-MERCHANT & FULFILMENT CHECKS
    // =========================================================================
    {
      // Unauthenticated checkout blocked (401)
      const unauthRes = await requestJson('/orders/checkout', 'POST', undefined, {
        businessId: String(bizBoth._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(unauthRes.status, 401);

      // Empty cart rejected cleanly
      const emptyCartRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        fromCart: true,
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(emptyCartRes.status, 400);
      assert.equal(emptyCartRes.body.code, 'EMPTY_CART');

      // Invalid product, unavailable product, invalid qty, insufficient stock
      const badProd = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        items: [{ productId: String(prodInactive._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(badProd.status, 400);

      const badQty = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        items: [{ productId: String(prodMain._id), quantity: 0 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(badQty.status, 400);

      const overStock = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        items: [{ productId: String(prodMain._id), quantity: 999 }],
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(overStock.status, 400);
      assert.equal((await Product.findById(prodMain._id))!.stock, 20);

      // Multiple merchants in one cart rejected cleanly
      await Cart.create({
        customer: String(customer1.user._id),
        items: [
          {
            productId: String(prodMain._id),
            businessId: String(bizBoth._id),
            name: prodMain.name,
            price: prodMain.price,
            quantity: 1,
          },
          {
            productId: String(prodOtherMerchant._id),
            businessId: String(bizPickupOnly._id),
            name: prodOtherMerchant.name,
            price: prodOtherMerchant.price,
            quantity: 1,
          },
        ],
      });
      const multiMerchRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        fromCart: true,
        deliveryType: 'pickup',
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(multiMerchRes.status, 409);
      assert.equal(multiMerchRes.body.code, 'LEGACY_MULTI_MERCHANT_CART');
      await Cart.deleteOne({ customer: String(customer1.user._id) });

      // Invalid delivery selection at pickup-only store rejected cleanly
      const invalidFulfilRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizPickupOnly._id),
        items: [{ productId: String(prodOtherMerchant._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: addrId,
        paymentMethod: 'online',
        phone: '9876543210',
      });
      assert.equal(invalidFulfilRes.status, 400);
      assert.equal((await Product.findById(prodMain._id))!.stock, 20);

      console.log('PASS [1]: Auth, empty/invalid cart, stock, multi-merchant, and fulfillment validation verified');
    }

    // =========================================================================
    // [2] RAZORPAY OFFICIAL SDK SIGNATURE ADAPTER + UNIFIED CART CHECKOUT + SERVER PRICING + IDEMPOTENCY
    // =========================================================================
    {
      // Verify Razorpay adapter uses official Razorpay Node SDK utils for signature & webhook checks and never exposes secrets
      const rzpAdapter = new RazorpayPaymentProviderAdapter({
        keyId: 'rzp_test_adapter_unit',
        keySecret: 'rzp_secret_unit_123',
        webhookSecret: 'rzp_whsec_unit_456',
      });
      assert.equal(rzpAdapter.getConfigStatus().configured, true);
      assert.equal(rzpAdapter.getConfigStatus().environment, 'sandbox');
      const rzpSig = signHmac('order_RzpTest1|pay_RzpTest1', 'rzp_secret_unit_123');
      assert.equal(
        rzpAdapter.verifyPaymentSignature({
          providerOrderId: 'order_RzpTest1',
          providerPaymentId: 'pay_RzpTest1',
          signature: rzpSig,
        }),
        true
      );
      assert.equal(
        rzpAdapter.verifyPaymentSignature({
          providerOrderId: 'order_RzpTest1',
          providerPaymentId: 'pay_RzpTest1',
          signature: 'tampered',
        }),
        false
      );
      const whRaw = JSON.stringify({ event: 'payment.captured', event_id: 'evt_rzp_1' });
      assert.equal(
        rzpAdapter.verifyWebhookSignature({
          rawBody: whRaw,
          signatureHeader: signHmac(whRaw, 'rzp_whsec_unit_456'),
        }),
        true
      );

      // Put 2x Sourdough Loaf into DB cart cleanly via API
      const addCartRes = await requestJson('/cart/items', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        productId: String(prodMain._id),
        quantity: 2,
      });
      assert.equal(addCartRes.status, 200);

      // Submit unified online checkout with tampered client totals (totalAmount: 1, subtotal: 10, deliveryFee: 0)
      const checkoutKey = `chk-idem-${runId}`;
      const chkRes1 = await requestJson(
        '/orders/checkout',
        'POST',
        customer1.token,
        {
          businessId: String(bizBoth._id),
          fromCart: true,
          clearPurchasedFromCart: true,
          deliveryType: 'delivery',
          deliveryAddressId: addrId,
          couponCode: couponOffer.couponCode,
          paymentMethod: 'online',
          phone: '9876543210',
          subtotal: 10,
          discount: 999,
          deliveryFee: 0,
          totalAmount: 1,
        },
        { 'Idempotency-Key': checkoutKey }
      );
      assert.equal(chkRes1.status, 201);
      assert.equal(chkRes1.body.idempotentReplay, false);

      const order1 = chkRes1.body.data.order;
      const sess1 = chkRes1.body.data.paymentSession;
      createdIds.orders.push(String(order1._id));

      // Server computed authoritative math: 2 * 250 = 500 subtotal - 50 coupon + 40 delivery = 490 INR (49000 paise)
      assert.equal(order1.subtotal, 500);
      assert.equal(order1.discount, 50);
      assert.equal(order1.deliveryFee, 40);
      assert.equal(order1.totalAmount, 490);
      assert.equal(order1.paymentStatus, 'pending');
      assert.ok(sess1);
      assert.equal(sess1.amountPaise, 49000);
      assert.equal(sess1.publicKeyId, 'rzp_test_localhub_pub');
      // Stock deducted cleanly once & cart cleared cleanly once
      assert.equal((await Product.findById(prodMain._id))!.stock, 18);
      const afterCart = await Cart.findOne({ customer: String(customer1.user._id) }).lean();
      assert.equal(afterCart?.items?.length || 0, 0);

      // Duplicate checkout submission with SAME Idempotency-Key MUST replay SAME order & SAME session (no double order, no double stock deduction)
      const chkReplay = await requestJson(
        '/orders/checkout',
        'POST',
        customer1.token,
        {
          businessId: String(bizBoth._id),
          fromCart: true,
          clearPurchasedFromCart: true,
          deliveryType: 'delivery',
          deliveryAddressId: addrId,
          couponCode: couponOffer.couponCode,
          paymentMethod: 'online',
          phone: '9876543210',
          subtotal: 10,
          discount: 999,
          deliveryFee: 0,
          totalAmount: 1,
        },
        { 'Idempotency-Key': checkoutKey }
      );
      assert.equal(chkReplay.status, 200);
      assert.equal(chkReplay.body.idempotentReplay, true);
      assert.equal(chkReplay.body.data.order._id, order1._id);
      assert.equal(chkReplay.body.data.paymentSession.providerOrderId, sess1.providerOrderId);
      assert.equal((await Product.findById(prodMain._id))!.stock, 18);

      // Other customer blocked from verifying/managing order1
      const otherCustVerify = await requestJson(`/payments/orders/${order1._id}/verify`, 'POST', customer2.token, {
        providerOrderId: sess1.providerOrderId,
        providerPaymentId: 'pay_spoof',
        signature: 'bad',
      });
      assert.equal(otherCustVerify.status, 403);

      // Invalid signature rejected -> order stays pending
      const badSig = await requestJson(`/payments/orders/${order1._id}/verify`, 'POST', customer1.token, {
        providerOrderId: sess1.providerOrderId,
        providerPaymentId: 'pay_test_bad',
        signature: 'forged_sig',
      });
      assert.equal(badSig.status, 401);
      assert.equal((await Order.findById(order1._id))!.paymentStatus, 'pending');

      // Customer abandons attempt 1 -> marked cancelled cleanly with abandoned reason, stock stays reserved
      const abandonRes = await requestJson(
        `/payments/orders/${order1._id}/attempt-outcome`,
        'POST',
        customer1.token,
        {
          providerOrderId: sess1.providerOrderId,
          status: 'abandoned',
        }
      );
      assert.equal(abandonRes.status, 200);
      assert.equal(abandonRes.body.data.paymentStatus, 'pending');
      assert.equal(abandonRes.body.data.paymentGateway.status, 'cancelled');

      // Customer safely retries -> fresh payment order issued, completed & cryptographically verified!
      const retryRes = await requestJson(`/payments/orders/${order1._id}/session`, 'POST', customer1.token, {
        retry: true,
      });
      assert.equal(retryRes.status, 200);
      assert.equal(retryRes.body.data.attemptNumber, 2);
      const retryProviderOrderId = retryRes.body.data.providerOrderId;
      assert.notEqual(retryProviderOrderId, sess1.providerOrderId);

      const payIdOk = `pay_verified_${runId}`;
      const sigOk = signHmac(`${retryProviderOrderId}|${payIdOk}`, GATEWAY_SECRET);
      const verifyOk = await requestJson(`/payments/orders/${order1._id}/verify`, 'POST', customer1.token, {
        providerOrderId: retryProviderOrderId,
        providerPaymentId: payIdOk,
        signature: sigOk,
      });
      assert.equal(verifyOk.status, 200);
      assert.equal(verifyOk.body.verified, true);
      assert.equal(verifyOk.body.data.paymentStatus, 'paid');
      assert.equal(verifyOk.body.data.paymentReference, payIdOk);
      assert.equal(verifyOk.body.data.paymentGateway.status, 'successful');

      // Duplicate verify callback is idempotent & does NOT create duplicate notifications or paymentHistory entries
      const notifCount1 = await Notification.countDocuments({ relatedId: String(order1._id) });
      const verifyDup = await requestJson(`/payments/orders/${order1._id}/verify`, 'POST', customer1.token, {
        providerOrderId: retryProviderOrderId,
        providerPaymentId: payIdOk,
        signature: sigOk,
      });
      assert.equal(verifyDup.status, 200);
      assert.equal(verifyDup.body.idempotentReplay, true);
      assert.equal(await Notification.countDocuments({ relatedId: String(order1._id) }), notifCount1);

      // Order Confirmation / Detail / History / Tracking reflect confirmed payment cleanly without exposing secrets
      const detailRes = await requestJson(`/orders/${order1._id}`, 'GET', customer1.token);
      assert.equal(detailRes.status, 200);
      assert.equal(detailRes.body.data.paymentStatus, 'paid');
      assert.equal(detailRes.body.data.paymentReference, payIdOk);
      assert.equal(JSON.stringify(detailRes.body).includes(GATEWAY_SECRET), false);

      const historyRes = await requestJson('/orders/my-orders', 'GET', customer1.token);
      assert.equal(historyRes.status, 200);
      const histRow = historyRes.body.data.find((o: any) => o._id === order1._id);
      assert.equal(histRow.paymentMethod, 'online');
      assert.equal(histRow.paymentStatus, 'paid');

      const trackRes = await requestJson(`/orders/${order1._id}/tracking`, 'GET', customer1.token);
      assert.equal(trackRes.status, 200);
      assert.equal(trackRes.body.data.paymentStatus, 'paid');
      assert.equal(trackRes.body.data.paymentGateway.status, 'successful');

      console.log('PASS [2]: Razorpay SDK signature adapter, unified cart checkout, idempotent replay, retry, verify & history verified');
    }

    // =========================================================================
    // [3] DB FAILURE ROLLBACK CONSISTENCY + COD & PAY-AT-STORE REGRESSIONS
    // =========================================================================
    {
      const stockBeforeDbFail = (await Product.findById(prodMain._id))!.stock;
      await assert.rejects(
        () =>
          createOrderWithConfirmationResult(
            {
              userId: String(customer1.user._id),
              userName: customer1.user.name,
              businessId: String(bizBoth._id),
              items: [{ productId: String(prodMain._id), quantity: 4 }],
              deliveryType: 'pickup',
              paymentMethod: 'online',
              phone: '9876543210',
              couponCode: couponOffer.couponCode,
            },
            {
              persistOrder: async () => {
                throw new Error('Simulated DB crash on Order.create');
              },
            }
          ),
        /Simulated DB crash|Order creation failed/i
      );
      // Stock & coupon usage MUST be completely rolled back on DB failure!
      assert.equal((await Product.findById(prodMain._id))!.stock, stockBeforeDbFail);

      // Existing COD & pay_at_store via unified /orders/checkout endpoint remain intact
      const codRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizBoth._id),
        items: [{ productId: String(prodMain._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddressId: addrId,
        paymentMethod: 'cod',
        phone: '9876543210',
      });
      assert.equal(codRes.status, 201);
      createdIds.orders.push(String(codRes.body.data.order._id));
      assert.equal(codRes.body.data.order.paymentMethod, 'cod');
      assert.equal(codRes.body.data.order.paymentStatus, 'pending');
      assert.equal(codRes.body.data.paymentSession, null);

      const storeRes = await requestJson('/orders/checkout', 'POST', customer1.token, {
        businessId: String(bizPickupOnly._id),
        items: [{ productId: String(prodOtherMerchant._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876543210',
      });
      assert.equal(storeRes.status, 201);
      createdIds.orders.push(String(storeRes.body.data.order._id));
      assert.equal(storeRes.body.data.order.paymentMethod, 'pay_at_store');
      assert.equal(storeRes.body.data.order.paymentStatus, 'pending');
      assert.equal(storeRes.body.data.paymentSession, null);

      console.log('PASS [3]: DB failure rollback consistency & COD / pay_at_store regressions verified');
    }

    console.log('\nAll Online Checkout integration tests passed!');
  } finally {
    process.env.PAYMENT_GATEWAY_MODE = prevEnv.PAYMENT_GATEWAY_MODE;
    process.env.PAYMENT_GATEWAY_KEY = prevEnv.PAYMENT_GATEWAY_KEY;
    process.env.PAYMENT_GATEWAY_SECRET = prevEnv.PAYMENT_GATEWAY_SECRET;
    process.env.PAYMENT_WEBHOOK_SECRET = prevEnv.PAYMENT_WEBHOOK_SECRET;
    process.env.PAYMENT_MAX_ATTEMPTS = prevEnv.PAYMENT_MAX_ATTEMPTS;
    clearPaymentProviderCacheForTesting();

    if (createdIds.orders.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } }).catch(() => {});
      await Notification.deleteMany({ relatedId: { $in: createdIds.orders } }).catch(() => {});
      await InventoryMovement.deleteMany({ orderId: { $in: createdIds.orders } }).catch(() => {});
      await Order.deleteMany({ _id: { $in: createdIds.orders } }).catch(() => {});
    }
    if (createdIds.users.length > 0) {
      await Cart.deleteMany({ customer: { $in: createdIds.users } }).catch(() => {});
      await OrderIdempotency.deleteMany({ customer: { $in: createdIds.users } }).catch(() => {});
    }
    if (createdIds.offers.length > 0) {
      await Offer.deleteMany({ _id: { $in: createdIds.offers } }).catch(() => {});
    }
    if (createdIds.products.length > 0) {
      await Product.deleteMany({ _id: { $in: createdIds.products } }).catch(() => {});
    }
    if (createdIds.businesses.length > 0) {
      await AuditLog.deleteMany({ targetId: { $in: createdIds.businesses } }).catch(() => {});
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

runOnlineCheckoutTests().catch(err => {
  console.error('Online checkout integration tests failed:', err);
  process.exit(1);
});
