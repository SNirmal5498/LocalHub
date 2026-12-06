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
import adminRoutes from '../routes/admin.routes.js';
import orderRoutes, { clearPickupOtpRateLimitsForTesting } from '../routes/order.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import { generateSixDigitOtp } from '../services/pickupOtp.service.js';

function extractSixDigitCodeFromEmail(text: string): string {
  const m = text.match(/\b(\d{6})\b/);
  return m ? m[1] : '';
}

async function runPickupOtpTests() {
  const runId = `PICKUP-OTP-${Date.now()}`;
  const origCooldown = process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS;
  const origMaxAttempts = process.env.PICKUP_OTP_MAX_ATTEMPTS;
  const origMaxResends = process.env.PICKUP_OTP_MAX_RESENDS;

  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;
  const sentEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    clearPickupOtpRateLimitsForTesting();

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

    // Capture application console logs/errors to verify plaintext OTPs are never logged
    const loggedLines: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origErr = console.error;
    const captureArgs = (args: any[]) => {
      loggedLines.push(args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    };

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random()
          .toString(36)
          .slice(2, 6)}@example.com`,
        phone: '9876541111',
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
    const admin1 = await makeUser('Platform Admin', 'admin');

    const biz1 = await Business.create({
      owner: String(merchant1.user._id),
      name: `${runId} Pickup Roasters`,
      slug: `${runId.toLowerCase()}-pickup-roasters`,
      category: 'Food & Bakery',
      phone: '9876542222',
      address: '10 Counter Arcade',
      city: 'Coimbatore',
      state: 'Tamil Nadu',
      postalCode: '641001',
      country: 'India',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
      pickupInstructions: 'Ask at Pick-Up Desk #1',
    });
    createdIds.businesses.push(String(biz1._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'Filter Roast Coffee',
      price: 180,
      stock: 50,
      trackInventory: true,
      isAvailable: true,
    });
    createdIds.products.push(String(prod1._id));

    const app = express();
    app.use(express.json());
    app.use('/api/orders', orderRoutes);
    app.use('/api/admin', adminRoutes);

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

    const placePickupOrder = async () => {
      const res = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '9876541111',
      });
      assert.equal(res.status, 201, `Order placement failed: ${JSON.stringify(res.json)}`);
      const id = String(res.json.data._id);
      createdIds.orders.push(id);
      return id;
    };

    const advanceToPreparing = async (orderId: string) => {
      assert.equal((await requestJson(`/orders/${orderId}/accept`, 'POST', merchant1.token, {})).status, 200);
      assert.equal(
        (await requestJson(`/orders/${orderId}/status`, 'PUT', merchant1.token, { status: 'Preparing' })).status,
        200
      );
    };

    // [2, 3] CSPRNG 6-digit format & variation check
    {
      const samples = new Set<string>();
      for (let i = 0; i < 15; i++) {
        const code = generateSixDigitOtp();
        assert.match(code, /^\d{6}$/, 'OTP must be strictly 6 numeric digits');
        samples.add(code);
      }
      assert.ok(samples.size > 1, 'Cryptographic OTP generator must produce varying random codes');
      console.log('PASS [2, 3]: Cryptographic 6-digit OTP generation verified');
    }

    // [1, 4, 5, 19] Ready generation with email provider capture + zero DB plaintext + zero API hash/OTP leak + bypass block
    let capturedOtp1 = '';
    const order1 = await placePickupOrder();
    await advanceToPreparing(order1);

    // Ensure no OTP exists before Ready
    const preReadyCust = await requestJson(`/orders/${order1}`, 'GET', customer1.token);
    assert.equal(preReadyCust.status, 200);
    assert.equal(preReadyCust.json.data.pickupOtp ?? null, null, 'OTP must not exist before Ready for Pickup');

    // Hook email transport & capture console output during OTP generation/verification
    setEmailTransportForTesting(async payload => {
      sentEmails.push(payload);
      return { sent: true, configured: true, provider: 'custom' };
    });

    console.log = (...args) => captureArgs(args);
    console.warn = (...args) => captureArgs(args);
    console.error = (...args) => captureArgs(args);

    try {
      const readyRes = await requestJson(`/orders/${order1}/status`, 'PUT', merchant1.token, {
        status: 'Ready',
      });
      assert.equal(readyRes.status, 200);
      assert.equal(readyRes.json.data.orderStatus, 'Ready');
      assert.equal(readyRes.json.data.pickupOtp.status, 'active');
      assert.equal(readyRes.json.data.pickupOtp.otpHash, undefined, 'otpHash must never be in Ready response');
      assert.equal(readyRes.json.data.pickupOtp.salt, undefined, 'salt must never be in Ready response');

      assert.equal(sentEmails.length, 1, 'Expected 1 pickup OTP email on Ready transition');
      assert.equal(sentEmails[0].to, customer1.user.email);
      capturedOtp1 = extractSixDigitCodeFromEmail(sentEmails[0].text);
      assert.match(capturedOtp1, /^\d{6}$/, 'Email must contain valid 6-digit OTP');

      // [4] Verify MongoDB NEVER stores plaintext OTP (Order, Notification, AuditLog)
      const dbOrderRaw = await Order.findById(order1).lean();
      assert.ok(dbOrderRaw?.pickupOtp?.otpHash, 'DB must store hashed OTP');
      assert.match(String(dbOrderRaw!.pickupOtp!.otpHash), /^[a-f0-9]{64}$/, 'otpHash must be SHA-256 HMAC hex');
      assert.notEqual(dbOrderRaw!.pickupOtp!.otpHash, capturedOtp1);
      assert.ok(!JSON.stringify(dbOrderRaw).includes(capturedOtp1), 'Plaintext OTP MUST NOT appear in Order document');

      const dbNotifs = await Notification.find({ relatedId: order1 }).lean();
      assert.ok(!JSON.stringify(dbNotifs).includes(capturedOtp1), 'Plaintext OTP MUST NOT appear in Notification collection');

      const dbAuditsPre = await AuditLog.find({ targetId: order1 }).lean();
      assert.ok(!JSON.stringify(dbAuditsPre).includes(capturedOtp1), 'Plaintext OTP MUST NOT appear in AuditLog');

      // [5] Verify OTP & hash never exposed on customer, merchant, admin, or unauthorized endpoints
      for (const caller of [
        await requestJson(`/orders/${order1}`, 'GET', customer1.token),
        await requestJson(`/orders/${order1}`, 'GET', merchant1.token),
        await requestJson('/orders/my-orders', 'GET', customer1.token),
        await requestJson('/orders/merchant', 'GET', merchant1.token),
        await requestJson('/admin/orders', 'GET', admin1.token),
      ]) {
        assert.equal(caller.status, 200);
        const rawStr = JSON.stringify(caller.json);
        assert.ok(!rawStr.includes(capturedOtp1), 'Plaintext OTP must never leak in order API responses');
        assert.ok(!rawStr.includes(String(dbOrderRaw!.pickupOtp!.otpHash)), 'otpHash must never leak in API responses');
      }

      const unauthOrderView = await requestJson(`/orders/${order1}`, 'GET', customer2.token);
      assert.equal(unauthOrderView.status, 403);
      const unauthMercView = await requestJson(`/orders/${order1}`, 'GET', merchant2.token);
      assert.equal(unauthMercView.status, 403);

      // Cannot bypass OTP via status=Completed or pickup-handover without OTP!
      const bypassStatus = await requestJson(`/orders/${order1}/status`, 'PUT', merchant1.token, {
        status: 'Completed',
      });
      assert.equal(bypassStatus.status, 400);
      assert.equal(bypassStatus.json.code, 'PICKUP_OTP_REQUIRED');

      const bypassHandover = await requestJson(`/orders/${order1}/pickup-handover`, 'POST', merchant1.token, {});
      assert.equal(bypassHandover.status, 400);
      assert.equal(bypassHandover.json.code, 'PICKUP_OTP_REQUIRED');

      console.log('PASS [1, 4, 5]: Ready OTP generation, hashed-only storage, zero API exposure, & bypass prevention verified');

      // [7, 13, 14, 15] Incorrect OTP, format guard, cross-actor isolation, delivery order guard
      const badFormat = await requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: '12AB',
      });
      assert.equal(badFormat.status, 400);
      assert.equal(badFormat.json.code, 'INVALID_OTP_FORMAT');

      const wrongOtpCode = capturedOtp1 === '999999' ? '111111' : '999999';
      const wrongOtpRes = await requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: wrongOtpCode,
      });
      assert.equal(wrongOtpRes.status, 400);
      assert.equal(wrongOtpRes.json.code, 'INVALID_PICKUP_OTP');
      assert.ok(!JSON.stringify(wrongOtpRes.json).includes(capturedOtp1));

      // Unauthorized merchant/customer verification rejected 403
      assert.equal(
        (await requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', merchant2.token, { otp: capturedOtp1 })).status,
        403
      );
      assert.equal(
        (await requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', customer1.token, { otp: capturedOtp1 })).status,
        403
      );
      // Unauthorized customer resend rejected 403
      assert.equal(
        (await requestJson(`/orders/${order1}/pickup-otp/resend`, 'POST', customer2.token, {})).status,
        403
      );

      // Delivery order cannot use pickup OTP endpoints
      const deliveryRes = await requestJson('/orders', 'POST', customer1.token, {
        businessId: String(biz1._id),
        items: [{ productId: String(prod1._id), quantity: 1 }],
        deliveryType: 'delivery',
        deliveryAddress: { street: '55 Main St', city: 'Coimbatore', postalCode: '641001' },
        paymentMethod: 'cod',
        phone: '9876541111',
      });
      assert.equal(deliveryRes.status, 201);
      const deliveryOrderId = String(deliveryRes.json.data._id);
      createdIds.orders.push(deliveryOrderId);
      assert.equal(
        (await requestJson(`/orders/${deliveryOrderId}/pickup-otp/verify`, 'POST', merchant1.token, { otp: '123456' })).status,
        400
      );
      assert.equal(
        (await requestJson(`/orders/${deliveryOrderId}/pickup-otp/resend`, 'POST', customer1.token, {})).status,
        400
      );
      console.log('PASS [7, 13, 14, 15]: Incorrect OTP, unauthorized merchant/customer, & delivery order guards verified');

      // [6, 9, 16, 17, 18] Concurrent correct OTP verification -> [200, 409], timestamps, merchant actor, paymentStatus pending, reuse blocked
      const [v1, v2] = await Promise.all([
        requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', merchant1.token, {
          otp: capturedOtp1,
          note: 'Counter 1 handed over',
        }),
        requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', merchant1.token, {
          otp: capturedOtp1,
        }),
      ]);
      assert.deepEqual([v1.status, v2.status].sort((a, b) => a - b), [200, 409]);
      const completedPayload = v1.status === 200 ? v1.json.data : v2.json.data;
      assert.equal(completedPayload.orderStatus, 'Completed');
      assert.equal(completedPayload.paymentStatus, 'pending', 'Completion must NOT auto-mark pay_at_store paid');
      assert.ok(completedPayload.pickedUpAt);
      assert.equal(completedPayload.pickupHandover.otpVerified, true);
      assert.equal(completedPayload.pickupHandover.verificationMethod, 'otp');
      assert.equal(completedPayload.pickupHandover.completedBy, String(merchant1.user._id));
      assert.equal(completedPayload.pickupOtp.status, 'verified');
      assert.equal(completedPayload.pickupOtp.verifiedBy, String(merchant1.user._id));
      assert.ok(completedPayload.pickupOtp.verifiedAt);

      // Reusing same verified OTP fails cleanly
      const reuseRes = await requestJson(`/orders/${order1}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: capturedOtp1,
      });
      assert.equal(reuseRes.status, 409);
      assert.equal(reuseRes.json.code, 'PICKUP_ALREADY_COMPLETED');

      // Resending after handover blocked
      const postHandoverResend = await requestJson(`/orders/${order1}/pickup-otp/resend`, 'POST', customer1.token, {});
      assert.equal(postHandoverResend.status, 400);
      console.log('PASS [6, 9, 16, 17, 18]: Concurrent verification [200, 409], reuse prevention, timestamps, merchant actor, & separate paymentStatus verified');

      // [8] Expired OTP rejected cleanly
      const orderExpired = await placePickupOrder();
      await advanceToPreparing(orderExpired);
      await requestJson(`/orders/${orderExpired}/status`, 'PUT', merchant1.token, { status: 'Ready' });
      const otpExpiredCode = extractSixDigitCodeFromEmail(sentEmails[sentEmails.length - 1].text);
      await Order.findByIdAndUpdate(orderExpired, {
        $set: { 'pickupOtp.expiresAt': new Date(Date.now() - 60 * 1000) },
      });
      const expRes = await requestJson(`/orders/${orderExpired}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: otpExpiredCode,
      });
      assert.equal(expRes.status, 400);
      assert.equal(expRes.json.code, 'PICKUP_OTP_EXPIRED');
      console.log('PASS [8]: Expired OTP rejected cleanly');

      // [11, 12] Resend cooldown, max resends, & previous OTP invalidation + [unconfigured email honesty]
      const orderResend = await placePickupOrder();
      await advanceToPreparing(orderResend);
      process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS = '60';
      await requestJson(`/orders/${orderResend}/status`, 'PUT', merchant1.token, { status: 'Ready' });
      const oldOtpResend = extractSixDigitCodeFromEmail(sentEmails[sentEmails.length - 1].text);

      // Cooldown active blocks immediate resend
      const cooldownRes = await requestJson(`/orders/${orderResend}/pickup-otp/resend`, 'POST', customer1.token, {});
      assert.equal(cooldownRes.status, 429);
      assert.equal(cooldownRes.json.code, 'OTP_RESEND_COOLDOWN');

      // Relax cooldown for testing max resends and OTP regeneration
      process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS = '0';
      process.env.PICKUP_OTP_MAX_RESENDS = '2';
      // Refresh maxResends on doc for clean limit check
      await Order.findByIdAndUpdate(orderResend, { $set: { 'pickupOtp.maxResends': 2 } });

      const resend1 = await requestJson(`/orders/${orderResend}/pickup-otp/resend`, 'POST', customer1.token, {});
      assert.equal(resend1.status, 200);
      assert.ok(!JSON.stringify(resend1.json).includes('otpHash'));
      const newOtpResend = extractSixDigitCodeFromEmail(sentEmails[sentEmails.length - 1].text);
      assert.ok(!JSON.stringify(resend1.json).includes(newOtpResend), 'Resend API response must never reveal plaintext OTP');

      // Previous OTP must be invalid immediately after resend!
      const oldOtpTry = await requestJson(`/orders/${orderResend}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: oldOtpResend === newOtpResend ? '000001' : oldOtpResend,
      });
      assert.equal(oldOtpTry.status, 400);
      assert.equal(oldOtpTry.json.code, 'INVALID_PICKUP_OTP');

      // Second resend succeeds; 3rd resend hits limit cleanly
      assert.equal((await requestJson(`/orders/${orderResend}/pickup-otp/resend`, 'POST', customer1.token, {})).status, 200);
      const otpFinalResend = extractSixDigitCodeFromEmail(sentEmails[sentEmails.length - 1].text);
      const limitRes = await requestJson(`/orders/${orderResend}/pickup-otp/resend`, 'POST', customer1.token, {});
      assert.equal(limitRes.status, 400);
      assert.equal(limitRes.json.code, 'OTP_RESEND_LIMIT_REACHED');

      // Final regenerated OTP works!
      const finalVerify = await requestJson(`/orders/${orderResend}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: otpFinalResend,
      });
      assert.equal(finalVerify.status, 200);
      assert.equal(finalVerify.json.data.orderStatus, 'Completed');
      console.log('PASS [11, 12]: Resend cooldown, limit, previous OTP invalidation, & non-exposure verified');

      // [10] Attempt threshold lockout enforcement (default 5 attempts -> locked)
      const orderLock = await placePickupOrder();
      await advanceToPreparing(orderLock);
      await requestJson(`/orders/${orderLock}/status`, 'PUT', merchant1.token, { status: 'Ready' });
      const lockRightOtp = extractSixDigitCodeFromEmail(sentEmails[sentEmails.length - 1].text);
      const wrongGuess = lockRightOtp === '000000' ? '123456' : '000000';

      for (let attempt = 1; attempt <= 4; attempt++) {
        const failRes = await requestJson(`/orders/${orderLock}/pickup-otp/verify`, 'POST', merchant1.token, {
          otp: wrongGuess,
        });
        assert.equal(failRes.status, 400, `Attempt ${attempt} expected 400`);
        assert.equal(failRes.json.data.remainingAttempts, 5 - attempt);
      }
      const fifthFail = await requestJson(`/orders/${orderLock}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: wrongGuess,
      });
      assert.equal(fifthFail.status, 429, '5th failed attempt must lock OTP');
      assert.equal(fifthFail.json.code, 'OTP_ATTEMPTS_EXCEEDED');

      // Even the right OTP is blocked while locked!
      const lockedRightTry = await requestJson(`/orders/${orderLock}/pickup-otp/verify`, 'POST', merchant1.token, {
        otp: lockRightOtp,
      });
      assert.equal(lockedRightTry.status, 429);
      assert.equal(lockedRightTry.json.code, 'OTP_LOCKED');
      console.log('PASS [10]: Verification attempt threshold & temporary lockout verified');

      // [20] Unconfigured delivery provider honest reporting + cancellation/order history intact
      setEmailTransportForTesting(null);
      const origResendKey = process.env.RESEND_API_KEY;
      const origSmtpHost = process.env.SMTP_HOST;
      delete process.env.RESEND_API_KEY;
      delete process.env.SMTP_HOST;
      try {
        const orderNoProvider = await placePickupOrder();
        await advanceToPreparing(orderNoProvider);
        const readyNoProv = await requestJson(`/orders/${orderNoProvider}/status`, 'PUT', merchant1.token, {
          status: 'Ready',
        });
        assert.equal(readyNoProv.status, 200);
        assert.equal(readyNoProv.json.data.pickupOtp.delivery.status, 'not_configured');

        // Pending pickup order cancellation still operational
        const cancelOrder = await placePickupOrder();
        const cancelRes = await requestJson(`/orders/${cancelOrder}/cancel`, 'POST', customer1.token, {
          reason: 'Order cancelled cleanly',
        });
        assert.equal(cancelRes.status, 200);
        assert.equal(cancelRes.json.data.orderStatus, 'Cancelled');
      } finally {
        if (origResendKey !== undefined) process.env.RESEND_API_KEY = origResendKey;
        if (origSmtpHost !== undefined) process.env.SMTP_HOST = origSmtpHost;
      }

      // [19] Assert NONE of captured console logs contain any generated OTP plaintext!
      const allLoggedText = loggedLines.join('\n');
      for (const emailObj of sentEmails) {
        const code = extractSixDigitCodeFromEmail(emailObj.text);
        if (code) {
          assert.ok(!allLoggedText.includes(code), 'Application logs must NEVER print plaintext OTP');
        }
      }
      console.log('PASS [19, 20]: Zero plaintext OTP logging, honest delivery status, & cancellation/history compatibility verified');
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origErr;
    }

    console.log('ALL 20 PICKUP OTP VERIFICATION TESTS PASSED');
  } finally {
    setEmailTransportForTesting(null);
    clearPickupOtpRateLimitsForTesting();

    if (origCooldown === undefined) delete process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS;
    else process.env.PICKUP_OTP_RESEND_COOLDOWN_SECONDS = origCooldown;

    if (origMaxAttempts === undefined) delete process.env.PICKUP_OTP_MAX_ATTEMPTS;
    else process.env.PICKUP_OTP_MAX_ATTEMPTS = origMaxAttempts;

    if (origMaxResends === undefined) delete process.env.PICKUP_OTP_MAX_RESENDS;
    else process.env.PICKUP_OTP_MAX_RESENDS = origMaxResends;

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

runPickupOtpTests().catch(err => {
  console.error('PICKUP OTP TEST FAILED:', err);
  process.exit(1);
});
