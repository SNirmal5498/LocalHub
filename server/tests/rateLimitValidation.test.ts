import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import express from 'express';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/localhub_test_rate_limit_val';
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = TEST_DB_URI;
process.env.JWT_SECRET = 'test_jwt_secret_rate_limit_validation_123456';

import { Business, Category, Product, RateLimitBucket, User } from '../db/db.js';
import { connectMongo } from '../db/mongo.js';
import { getJwtSecret } from '../middleware/auth.js';
import { validateRuntimeEnvironment } from '../config/env.js';
import {
  clearAllRateLimitsForTesting,
  createRateLimiter,
  RATE_LIMIT_POLICIES,
  setRateLimitPolicyOverrideForTesting,
  setRateLimitStoreForTesting,
} from '../middleware/rateLimit.js';
import { noSqlInjectionGuard } from '../middleware/requestSecurity.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import productRoutes from '../routes/product.routes.js';
import inventoryRoutes from '../routes/inventory.routes.js';
import offerRoutes from '../routes/offer.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import messageRoutes from '../routes/message.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import { attachFinalErrorHandler } from '../../server.js';

let server: http.Server;
let baseUrl = '';

function signToken(user: { _id: string; email: string; role: string }) {
  return jwt.sign(
    { id: String(user._id), email: user.email, role: user.role, type: 'access', tokenVersion: 0 },
    getJwtSecret(),
    { expiresIn: '1h', algorithm: 'HS256' }
  );
}

async function reqRaw(
  path: string,
  method: string,
  options: {
    token?: string;
    rawBody?: string;
    jsonBody?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; json: any; headers: Headers }> {
  const headers: Record<string, string> = { ...(options.headers || {}) };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    body = options.rawBody;
  } else if (options.jsonBody !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.jsonBody);
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

async function runTests() {
  try {
    await connectMongo();
    await mongoose.connection.dropDatabase();
    await RateLimitBucket.init();

    const app = express();
    app.set('trust proxy', false);
    app.use(express.json({ limit: '512kb' }));
    app.use('/api', noSqlInjectionGuard);

    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/inventory', inventoryRoutes);
    app.use('/api/offers', offerRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/messages', messageRoutes);
    app.use('/api/admin', adminRoutes);

    // Two independent simulated server instances sharing the active store for multi-instance verification
    const instanceLimiterA = createRateLimiter(RATE_LIMIT_POLICIES.supportAndReturnsCreate);
    const instanceLimiterB = createRateLimiter(RATE_LIMIT_POLICIES.supportAndReturnsCreate);
    app.get('/api/test-shared-a', instanceLimiterA, (_req, res) => res.json({ success: true, instance: 'A' }));
    app.get('/api/test-shared-b', instanceLimiterB, (_req, res) => res.json({ success: true, instance: 'B' }));

    app.get('/api/test-boom', () => {
      throw new Error('SECRET_DB_STACK_INTERNAL_FAILURE');
    });

    attachFinalErrorHandler(app);

    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const passwordPlain = 'StrongPass123!';
    const passwordHash = await bcrypt.hash(passwordPlain, 10);
    const [customer, coworkerSameNat, merchant, superAdmin] = await User.create([
      {
        name: 'Alice Customer',
        email: 'alice.rl@example.com',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Bob Coworker',
        email: 'bob.coworker@example.com',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Mike Merchant',
        email: 'mike.rl@example.com',
        password: passwordHash,
        role: 'owner',
        status: 'active',
      },
      {
        name: 'Sarah SuperAdmin',
        email: 'admin.rl@example.com',
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
      },
    ]);

    const aliceToken = signToken(customer);
    const merchantToken = signToken(merchant);
    const adminToken = signToken(superAdmin);

    await Category.create({ name: 'Bakery', slug: 'bakery', isActive: true });
    const store = await Business.create({
      owner: String(merchant._id),
      name: 'Mike Bakery',
      slug: 'mike-bakery-rl',
      category: 'Bakery',
      phone: '9876543210',
      address: '10 Bakery St',
      city: 'Bengaluru',
      status: 'active',
    });
    const prod = await Product.create({
      business: String(store._id),
      name: 'Sourdough Loaf',
      category: 'Bakery',
      price: 250,
      stock: 20,
      isAvailable: true,
    });

    await clearAllRateLimitsForTesting();

    // -------------------------------------------------------------------------
    // 1. Login Brute-Force Protection + Shared NAT Tolerance + Spoofed X-Forwarded-For Defense
    // -------------------------------------------------------------------------
    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.authLogin.id, 3);
    for (let i = 0; i < 3; i++) {
      const failLogin = await reqRaw('/auth/login', 'POST', {
        jsonBody: { email: customer.email, password: 'WrongPassword1!' },
        headers: { 'X-Forwarded-For': `198.51.100.${i + 1}` }, // attacker spoofing IP header
      });
      assert.equal(failLogin.status, 401);
      assert.equal(failLogin.headers.get('ratelimit-limit'), '3');
    }

    // 4th attempt for alice blocked cleanly even with another fake X-Forwarded-For header!
    const blockedLogin = await reqRaw('/auth/login', 'POST', {
      jsonBody: { email: customer.email, password: passwordPlain },
      headers: { 'X-Forwarded-For': '203.0.113.99' },
    });
    assert.equal(blockedLogin.status, 429);
    assert.equal(blockedLogin.json.code, 'LOGIN_RATE_LIMITED');
    assert.ok(Number(blockedLogin.headers.get('retry-after')) >= 1);

    // Registration rate limit enforced cleanly
    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.authRegister.id, 2);
    for (let i = 0; i < 2; i++) {
      const regProbe = await reqRaw('/auth/register', 'POST', {
        jsonBody: {
          name: 'Probe Reg',
          email: 'probe.rl@example.com',
          password: 'short',
        },
      });
      assert.equal(regProbe.status, 400);
    }
    const blockedReg = await reqRaw('/auth/register', 'POST', {
      jsonBody: {
        name: 'Probe Reg',
        email: 'probe.rl@example.com',
        password: 'StrongPassword123!',
      },
    });
    assert.equal(blockedReg.status, 429);
    assert.equal(blockedReg.json.code, 'REGISTER_RATE_LIMITED');

    // Legitimate coworker on the same shared IP logging into their OWN email succeeds cleanly!
    const coworkerOk = await reqRaw('/auth/login', 'POST', {
      jsonBody: { email: coworkerSameNat.email, password: passwordPlain },
    });
    assert.equal(coworkerOk.status, 200);

    // Forgot-password and reset-password rate limits are enforced independently
    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.authForgotPassword.id, 2);
    for (let i = 0; i < 2; i++) {
      const forgotOk = await reqRaw('/auth/forgot-password', 'POST', {
        jsonBody: { email: 'forgot.rl@example.com' },
      });
      assert.equal(forgotOk.status, 200);
    }
    const forgotBlocked = await reqRaw('/auth/forgot-password', 'POST', {
      jsonBody: { email: 'forgot.rl@example.com' },
    });
    assert.equal(forgotBlocked.status, 429);
    assert.equal(forgotBlocked.json.code, 'FORGOT_PASSWORD_RATE_LIMITED');

    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.authPasswordReset.id, 2);
    for (let i = 0; i < 2; i++) {
      const resetAttempt = await reqRaw('/auth/reset-password', 'POST', {
        jsonBody: { token: 'invalid-token-value', password: 'StrongPassword123!' },
      });
      assert.equal(resetAttempt.status, 400);
    }
    const resetBlocked = await reqRaw('/auth/reset-password', 'POST', {
      jsonBody: { token: 'invalid-token-value', password: 'StrongPassword123!' },
    });
    assert.equal(resetBlocked.status, 429);
    assert.equal(resetBlocked.json.code, 'PASSWORD_RESET_RATE_LIMITED');

    await clearAllRateLimitsForTesting();
    console.log('PASS [1]: Auth brute-force limits, X-Forwarded-For anti-spoofing, and shared-NAT fairness verified');

    // -------------------------------------------------------------------------
    // 2. Distributed Shared MongoDB Store Across Separate Limiter Instances
    // -------------------------------------------------------------------------
    setRateLimitStoreForTesting('mongo');
    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.supportAndReturnsCreate.id, 2);

    const instA1 = await reqRaw('/test-shared-a', 'GET');
    assert.equal(instA1.status, 200);
    const instB2 = await reqRaw('/test-shared-b', 'GET');
    assert.equal(instB2.status, 200);
    assert.equal(instB2.headers.get('ratelimit-remaining'), '0');

    const instB3 = await reqRaw('/test-shared-b', 'GET');
    assert.equal(instB3.status, 429);
    assert.ok((await RateLimitBucket.countDocuments({})) >= 1);
    await clearAllRateLimitsForTesting();
    console.log('PASS [2]: Distributed MongoRateLimitStore coordinated shared counters across separate instances');

    // -------------------------------------------------------------------------
    // 3. Domain Rate Limits Across Endpoints (Register, Search, Checkout, Payment, Inventory, Admin)
    // -------------------------------------------------------------------------
    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.publicSearch.id, 3);
    for (let i = 0; i < 3; i++) {
      assert.equal((await reqRaw('/products?limit=2&page=1', 'GET')).status, 200);
    }
    assert.equal((await reqRaw('/products?limit=2&page=1', 'GET')).status, 429);

    setRateLimitPolicyOverrideForTesting(RATE_LIMIT_POLICIES.adminSensitive.id, 2);
    for (let i = 0; i < 2; i++) {
      const okMod = await reqRaw(`/admin/superadmin/businesses/${store._id}/review-state`, 'POST', {
        token: adminToken,
        jsonBody: { action: 'reopen' },
      });
      assert.notEqual(okMod.status, 429);
    }
    const adminBlocked = await reqRaw(`/admin/superadmin/businesses/${store._id}/review-state`, 'POST', {
      token: adminToken,
      jsonBody: { action: 'reopen' },
    });
    assert.equal(adminBlocked.status, 429);
    assert.equal(adminBlocked.json.code, 'ADMIN_RATE_LIMITED');

    // Rate limiting never bypasses RBAC: customer calling admin endpoint STILL gets 403
    await clearAllRateLimitsForTesting();
    const unauthAdmin = await reqRaw(`/admin/superadmin/users/${customer._id}/status`, 'PATCH', {
      token: aliceToken,
      jsonBody: { status: 'suspended' },
    });
    assert.equal(unauthAdmin.status, 403);
    console.log('PASS [3]: Public search, admin mutation rate limits, and RBAC independence verified');

    // -------------------------------------------------------------------------
    // 4. Request Validation, Mass-Assignment, Pagination Bounds & ReDoS Protection
    // -------------------------------------------------------------------------
    // Unexpected fields rejected (mass assignment on strict schemas)
    const loginExtra = await reqRaw('/auth/login', 'POST', {
      jsonBody: { email: customer.email, password: passwordPlain, role: 'superadmin' },
    });
    assert.equal(loginExtra.status, 400);
    assert.equal(loginExtra.json.code, 'UNEXPECTED_FIELD');

    const regExtra = await reqRaw('/auth/register', 'POST', {
      jsonBody: {
        name: 'Test Reg',
        email: 'reg.extra@example.com',
        password: 'StrongPassword1!',
        isVerified: true,
      },
    });
    assert.equal(regExtra.status, 400);
    assert.equal(regExtra.json.code, 'UNEXPECTED_FIELD');
    assert.ok(Array.isArray(regExtra.json.errors) && regExtra.json.errors.length >= 1);

    // Invalid email / reset password / empty required fields return 400 with field errors
    const badReset = await reqRaw('/auth/reset-password', 'POST', {
      jsonBody: { token: '', password: '' },
    });
    assert.equal(badReset.status, 400);
    assert.equal(badReset.json.code, 'REQUIRED');
    assert.ok(Array.isArray(badReset.json.errors) && badReset.json.errors.length >= 2);

    // Excessive/negative/malformed pagination rejected cleanly on products and businesses
    assert.equal((await reqRaw('/products?limit=500', 'GET')).status, 400);
    assert.equal((await reqRaw('/products?page=0', 'GET')).status, 400);
    assert.equal((await reqRaw('/products?page=abc', 'GET')).status, 400);
    assert.equal((await reqRaw('/businesses?limit=5000', 'GET')).status, 400);
    assert.equal((await reqRaw('/businesses?minRating=9', 'GET')).status, 400);

    // ReDoS regex pattern in search safely escaped and handled cleanly (200)
    const redosRes = await reqRaw(`/businesses?q=${encodeURIComponent('(a+)+$')}`, 'GET');
    assert.equal(redosRes.status, 200);

    // Inventory & Payment strict validation
    const badInvAction = await reqRaw(`/inventory/${prod._id}/adjust`, 'PATCH', {
      token: merchantToken,
      jsonBody: { action: 'destroy_all', quantity: -5 },
    });
    assert.equal(badInvAction.status, 400);
    assert.ok(Array.isArray(badInvAction.json.errors));

    const badPayVerify = await reqRaw('/payments/orders/invalid$id/verify', 'POST', {
      token: aliceToken,
      jsonBody: { signature: 'abc', hackedStatus: 'paid' },
    });
    assert.equal(badPayVerify.status, 400);

    // Checkout price tampering blocked
    const tamperedCheckout = await reqRaw('/orders/checkout', 'POST', {
      token: aliceToken,
      jsonBody: {
        businessId: String(store._id),
        items: [{ product: String(prod._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        totalAmount: 1,
        paymentStatus: 'paid',
      },
    });
    assert.equal(tamperedCheckout.status, 400);
    console.log('PASS [4]: Strict schemas, mass-assignment rejection, pagination bounds, ReDoS & checkout validation verified');

    // -------------------------------------------------------------------------
    // 5. NoSQL Injection, Prototype Pollution, Malformed JSON & Oversized Body Handling
    // -------------------------------------------------------------------------
    // Operator injection in JSON login body
    const nosqlLogin = await reqRaw('/auth/login', 'POST', {
      jsonBody: { email: { $ne: null }, password: { $gt: '' } },
    });
    assert.equal(nosqlLogin.status, 400);
    assert.equal(nosqlLogin.json.code, 'NOSQL_INJECTION_BLOCKED');

    // Operator injection in URL query string (?q[$ne]=test)
    const nosqlQuery = await reqRaw('/products?q[$ne]=bakery', 'GET');
    assert.equal(nosqlQuery.status, 400);
    assert.equal(nosqlQuery.json.code, 'NOSQL_INJECTION_BLOCKED');

    // Prototype pollution JSON payload
    const protoAttempt = await reqRaw('/auth/login', 'POST', {
      rawBody: '{"email":"alice.rl@example.com","password":"x","__proto__":{"isAdmin":true}}',
    });
    assert.equal(protoAttempt.status, 400);
    assert.equal(protoAttempt.json.code, 'NOSQL_INJECTION_BLOCKED');

    // Malformed JSON request body returns structured 400 INVALID_JSON cleanly
    const badJson = await reqRaw('/auth/login', 'POST', {
      rawBody: '{ "email": "alice", brokenJson ',
    });
    assert.equal(badJson.status, 400);
    assert.equal(badJson.json.code, 'INVALID_JSON');

    // Oversized body (> 512kb app test limit) returns clean 413 PAYLOAD_TOO_LARGE
    const hugeBody = await reqRaw('/messages/support', 'POST', {
      jsonBody: {
        name: 'Huge Name',
        email: 'huge@example.com',
        subject: 'Huge Payload Test',
        message: 'A'.repeat(600 * 1024),
      },
    });
    assert.equal(hugeBody.status, 413);
    assert.equal(hugeBody.json.code, 'PAYLOAD_TOO_LARGE');

    // Production env error hiding verification + rate-limit env guard verification
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb+srv://test-user:FAKE_TEST_PASSWORD@example.invalid/localhub',
          JWT_SECRET: '0123456789abcdef0123456789abcdef',
          APP_BASE_URL: 'https://localhub.example.com',
          CLIENT_URL: 'https://localhub.example.com',
          CORS_ORIGINS: 'https://localhub.example.com',
          RATE_LIMIT_ENABLED: 'false',
        }),
      /RATE_LIMIT_ENABLED/
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          NODE_ENV: 'production',
          MONGO_URI: 'mongodb+srv://test-user:FAKE_TEST_PASSWORD@example.invalid/localhub',
          JWT_SECRET: '0123456789abcdef0123456789abcdef',
          APP_BASE_URL: 'https://localhub.example.com',
          CLIENT_URL: 'https://localhub.example.com',
          CORS_ORIGINS: 'https://localhub.example.com',
          RATE_LIMIT_STORE: 'unknown_store',
        }),
      /RATE_LIMIT_STORE/
    );

    const prodErrApp = express();
    process.env.NODE_ENV = 'production';
    prodErrApp.get('/boom', () => {
      throw new Error('SECRET_INTERNAL_DATABASE_DETAILS');
    });
    attachFinalErrorHandler(prodErrApp);
    const prodSrv = await new Promise<http.Server>(resolve => {
      const s = prodErrApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const prodPort = (prodSrv.address() as { port: number }).port;
    const boomRes = await fetch(`http://127.0.0.1:${prodPort}/boom`);
    const boomJson: any = await boomRes.json();
    process.env.NODE_ENV = 'test';
    await new Promise<void>(resolve => prodSrv.close(() => resolve()));
    assert.equal(boomRes.status, 500);
    assert.equal(boomJson.success, false);
    assert.equal(
      String(boomJson.message).includes('SECRET_INTERNAL_DATABASE_DETAILS'),
      false,
      'Production 500 error must never expose internal exception messages'
    );
    console.log('PASS [5]: NoSQL injection, prototype pollution, malformed JSON, oversized body & prod error hiding verified');

    console.log('\nALL RATE LIMITING & REQUEST VALIDATION TESTS PASSED!');
  } finally {
    await clearAllRateLimitsForTesting();
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

runTests().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
