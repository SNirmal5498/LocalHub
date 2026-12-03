import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import { Business, User, connectMongo } from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';

async function runAuthSecurityTests() {
  const runId = `test-authsec-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    await User.init(); // ensure unique email index exists

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);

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
      if (path === '/auth/register' && json?.data?.user?._id) {
        createdIds.users.push(String(json.data.user._id));
      }
      if (path === '/businesses' && method === 'POST' && json?.data?._id) {
        createdIds.businesses.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const custEmail = `${runId}-cust@example.com`;
    const custPassword = 'SecurePass123!';

    // 1, 8, 9. Valid customer registration; plaintext password never stored; password hash never returned
    let customerToken = '';
    {
      const res = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Alice Customer',
        email: custEmail,
        phone: '9876543210',
        password: custPassword,
      });
      assert.equal(res.status, 201, `Scenario 1 failed: ${res.body.message}`);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.user.role, 'customer');
      assert.equal('password' in res.body.data.user, false, 'Password hash must NEVER be returned');
      customerToken = res.body.data.token;

      // Verify JWT payload contains no email PII
      const decodedPayload = jwt.decode(customerToken) as Record<string, any>;
      assert.equal(decodedPayload.email, undefined, 'JWT payload should not embed email PII');
      assert.equal(decodedPayload.id, res.body.data.user._id);

      // Verify DB stores bcrypt hash, not plaintext, and ordinary findById excludes password
      const ordinaryDoc = await User.findById(res.body.data.user._id);
      assert.equal((ordinaryDoc as any)?.password, undefined, 'Ordinary User query must exclude password');

      const withHash = await User.findById(res.body.data.user._id).select('+password');
      assert.ok(withHash?.password);
      assert.notEqual(withHash.password, custPassword);
      assert.ok(withHash.password.startsWith('$2'));
      assert.equal(await bcrypt.compare(custPassword, withHash.password), true);
      console.log('PASS [1, 8, 9]: Customer registered; bcrypt hash stored; password excluded from responses/queries');
    }

    // 2. Valid merchant registration through supported onboarding flow
    {
      const merchEmail = `${runId}-merch@example.com`;
      const regRes = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Bob Merchant',
        email: merchEmail,
        phone: '+91 9876543210',
        password: 'MerchantPass123!',
        role: 'business_owner',
      });
      assert.equal(regRes.status, 201, `Merchant registration failed: ${regRes.body.message}`);
      assert.equal(regRes.body.data.user.role, 'business_owner');
      const merchToken = regRes.body.data.token;

      const bizRes = await requestJson('/businesses', 'POST', merchToken, {
        name: `${runId} Bakery`,
        category: 'Food & Bakery',
        phone: '9876543210',
        address: '123 Baker St',
        city: 'Coimbatore',
        latitude: 11.0168,
        longitude: 76.9558,
      });
      assert.equal(bizRes.status, 201, `Business onboarding failed: ${bizRes.body.message}`);
      assert.equal(bizRes.body.data.status, 'pending', 'New merchant store must enter pending approval workflow');
      console.log('PASS [2]: Merchant registration & pending storefront onboarding succeeded');
    }

    // 3 & 4. Duplicate email registration & email with different letter casing
    {
      const dupExact = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Duplicate Alice',
        email: custEmail,
        password: custPassword,
      });
      assert.equal(dupExact.status, 409);

      const dupCased = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Cased Alice',
        email: `  ${custEmail.toUpperCase()}  `,
        password: custPassword,
      });
      assert.equal(dupCased.status, 409);
      console.log('PASS [3 & 4]: Duplicate and differently-cased email registrations rejected (409)');
    }

    // 5. Invalid email
    {
      for (const badEmail of ['not-an-email', 'missing@domain', '@example.com', '', 123]) {
        const res = await requestJson('/auth/register', 'POST', undefined, {
          name: 'Bad Email',
          email: badEmail,
          password: custPassword,
        });
        assert.equal(res.status, 400, `Expected 400 for email=${String(badEmail)}`);
      }
      console.log('PASS [5]: Invalid emails rejected (400)');
    }

    // 6. Missing required fields
    {
      const noName = await requestJson('/auth/register', 'POST', undefined, {
        email: `${runId}-noname@example.com`,
        password: custPassword,
      });
      assert.equal(noName.status, 400);

      const noPass = await requestJson('/auth/register', 'POST', undefined, {
        name: 'No Pass',
        email: `${runId}-nopass@example.com`,
      });
      assert.equal(noPass.status, 400);

      const merchNoPhone = await requestJson('/auth/register', 'POST', undefined, {
        name: 'No Phone Merch',
        email: `${runId}-nophone@example.com`,
        password: custPassword,
        role: 'business_owner',
      });
      assert.equal(merchNoPhone.status, 400);
      console.log('PASS [6]: Missing required registration fields rejected (400)');
    }

    // 7. Weak password
    {
      for (const weak of ['12345', 'short1', 'password', '12345678', 'aaaaaaaa', 'A'.repeat(130)]) {
        const res = await requestJson('/auth/register', 'POST', undefined, {
          name: 'Weak Pass',
          email: `${runId}-weak@example.com`,
          password: weak,
        });
        assert.equal(res.status, 400, `Expected 400 for weak password=${weak.slice(0, 12)}`);
      }
      console.log('PASS [7]: Weak and oversized passwords rejected (400)');
    }

    // 10. Public registration cannot create an admin (or arbitrary role), and profile update cannot escalate role
    {
      const adminEmail = `${runId}-evil-admin@example.com`;
      const adminAttempt = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Evil Admin',
        email: adminEmail,
        password: custPassword,
        role: 'admin',
      });
      assert.equal(adminAttempt.status, 403);
      assert.equal(await User.findOne({ email: adminEmail }), null);

      const ownerAttempt = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Bypass Owner',
        email: `${runId}-evil-owner@example.com`,
        password: custPassword,
        role: 'owner',
      });
      assert.equal(ownerAttempt.status, 403);

      const profileEscalate = await requestJson('/auth/profile', 'PUT', customerToken, {
        role: 'admin',
      });
      assert.equal(profileEscalate.status, 403);
      console.log('PASS [10]: Public admin/owner registration and profile role escalation blocked (403)');
    }

    // 11, 12, 13. Valid login; wrong password vs nonexistent email return identical generic 401
    {
      const okLogin = await requestJson('/auth/login', 'POST', undefined, {
        email: ` ${custEmail.toUpperCase()} `,
        password: custPassword,
      });
      assert.equal(okLogin.status, 200);
      assert.equal('password' in okLogin.body.data.user, false);

      const wrongPass = await requestJson('/auth/login', 'POST', undefined, {
        email: custEmail,
        password: 'WrongPassword999!',
      });
      assert.equal(wrongPass.status, 401);

      const nonExistent = await requestJson('/auth/login', 'POST', undefined, {
        email: `${runId}-nobody@example.com`,
        password: custPassword,
      });
      assert.equal(nonExistent.status, 401);
      assert.equal(
        wrongPass.body.message,
        nonExistent.body.message,
        'Login error messages must be identical to prevent account enumeration'
      );
      console.log('PASS [11, 12, 13]: Valid login (200); wrong password & unknown email return identical 401');
    }

    // 14. Suspended account login & active token revocation check
    {
      const suspEmail = `${runId}-susp@example.com`;
      const suspReg = await requestJson('/auth/register', 'POST', undefined, {
        name: 'Suspended User',
        email: suspEmail,
        password: custPassword,
      });
      assert.equal(suspReg.status, 201);
      const suspToken = suspReg.body.data.token;

      await User.findByIdAndUpdate(suspReg.body.data.user._id, { status: 'suspended' });

      const suspLogin = await requestJson('/auth/login', 'POST', undefined, {
        email: suspEmail,
        password: custPassword,
      });
      assert.equal(suspLogin.status, 403);
      assert.match(suspLogin.body.message, /suspended|disabled/i);

      // Existing JWT for newly suspended user must also be rejected on protected routes
      const meRes = await requestJson('/auth/me', 'GET', suspToken);
      assert.equal(meRes.status, 403);
      console.log('PASS [14]: Suspended account blocked on both login and authenticated routes (403)');
    }

    // 15, 16, 17. Expired, invalid-signature, and malformed JWTs
    {
      const expiredJwt = jwt.sign(
        { id: createdIds.users[0], role: 'customer' },
        getJwtSecret(),
        { expiresIn: -10 }
      );
      const expRes = await requestJson('/auth/me', 'GET', expiredJwt);
      assert.equal(expRes.status, 401);

      const wrongSigJwt = jwt.sign(
        { id: createdIds.users[0], role: 'customer' },
        'completely-wrong-secret-key-12345',
        { expiresIn: '1h' }
      );
      const sigRes = await requestJson('/auth/me', 'GET', wrongSigJwt);
      assert.equal(sigRes.status, 401);

      const malformedRes = await requestJson('/auth/me', 'GET', 'not.a.valid.jwt.token');
      assert.equal(malformedRes.status, 401);
      console.log('PASS [15, 16, 17]: Expired, invalid-signature, and malformed JWTs rejected (401)');
    }

    // 18. Simultaneous registration with the same email
    {
      const raceEmail = `${runId}-race@example.com`;
      const [r1, r2] = await Promise.all([
        requestJson('/auth/register', 'POST', undefined, {
          name: 'Race One',
          email: raceEmail,
          password: custPassword,
        }),
        requestJson('/auth/register', 'POST', undefined, {
          name: 'Race Two',
          email: raceEmail.toUpperCase(),
          password: custPassword,
        }),
      ]);
      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409], `Expected [201, 409], got ${JSON.stringify(statuses)}`);
      const count = await User.countDocuments({ email: raceEmail });
      assert.equal(count, 1, 'Only 1 user record may exist after concurrent registration');
      console.log('PASS [18]: Concurrent duplicate email registration -> [201, 409], single DB record');
    }

    // 19. Existing legacy-style user (without explicit status field, e.g. admin@123) can still log in
    {
      const legacyEmail = `${runId}-legacy@example.com`;
      const legacyId = new mongoose.Types.ObjectId().toString();
      const legacyHash = await bcrypt.hash('admin@123', 10);
      await User.collection.insertOne({
        _id: legacyId as any,
        name: 'Legacy User',
        email: legacyEmail,
        phone: '',
        password: legacyHash,
        role: 'customer',
        favorites: [],
      });
      createdIds.users.push(legacyId);

      const legacyLogin = await requestJson('/auth/login', 'POST', undefined, {
        email: legacyEmail,
        password: 'admin@123',
      });
      assert.equal(legacyLogin.status, 200);
      assert.equal(legacyLogin.body.data.user.email, legacyEmail);
      assert.equal('password' in legacyLogin.body.data.user, false);
      console.log('PASS [19]: Existing legitimate user record without status field logged in cleanly');
    }

    console.log('\nALL 19 AUTHENTICATION SECURITY TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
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

runAuthSecurityTests().catch(err => {
  console.error('AUTH SECURITY SUITE FAILED:', err);
  process.exit(1);
});
