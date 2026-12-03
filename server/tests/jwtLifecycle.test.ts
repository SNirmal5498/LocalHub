import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import { RefreshToken, User, connectMongo } from '../db/db.js';
import { getJwtSecret, getRefreshTokenSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';

async function runJwtLifecycleTests() {
  const runId = `test-jwt-${Date.now()}`;
  const createdUserIds: string[] = [];
  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);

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
        createdUserIds.push(String(json.data.user._id));
      }
      return { status: res.status, body: json };
    };

    const email = `${runId}-user@example.com`;
    const password = 'JwtUserPass123!';

    const reg = await requestJson('/auth/register', 'POST', undefined, {
      name: 'JWT Test User',
      email,
      password,
    });
    assert.equal(reg.status, 201);
    const userId = String(reg.body.data.user._id);
    const validAccessToken: string = reg.body.data.token;
    const initialRefreshToken: string = reg.body.data.refreshToken;
    assert.ok(validAccessToken && initialRefreshToken);

    // 1. Valid access token
    {
      const me = await requestJson('/auth/me', 'GET', validAccessToken);
      assert.equal(me.status, 200);
      assert.equal(me.body.data._id, userId);
      console.log('PASS [1]: Valid access token grants access to /api/auth/me');
    }

    // 2. Expired access token
    {
      const expired = jwt.sign(
        { id: userId, type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: -5 }
      );
      const res = await requestJson('/auth/me', 'GET', expired);
      assert.equal(res.status, 401);
      console.log('PASS [2]: Expired access token rejected (401)');
    }

    // 3. Invalid token signature
    {
      const badSig = jwt.sign(
        { id: userId, type: 'access' },
        'wrong-secret-key-for-test-123456',
        { algorithm: 'HS256', expiresIn: '15m' }
      );
      const res = await requestJson('/auth/me', 'GET', badSig);
      assert.equal(res.status, 401);
      console.log('PASS [3]: Invalid signature rejected (401)');
    }

    // 4. Malformed token
    {
      const res = await requestJson('/auth/me', 'GET', 'malformed.jwt.value');
      assert.equal(res.status, 401);
      console.log('PASS [4]: Malformed token rejected (401)');
    }

    // 5. Missing token
    {
      const res = await requestJson('/auth/me', 'GET');
      assert.equal(res.status, 401);
      console.log('PASS [5]: Missing token rejected (401)');
    }

    // 6. Unsupported token algorithms (HS384, HS512, alg=none) and wrong token type (refresh token used as access token)
    {
      const hs384 = jwt.sign(
        { id: userId, type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS384', expiresIn: '15m' }
      );
      const hs512 = jwt.sign(
        { id: userId, type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS512', expiresIn: '15m' }
      );
      const algNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const algNonePayload = Buffer.from(
        JSON.stringify({ id: userId, type: 'access', exp: Math.floor(Date.now() / 1000) + 600 })
      ).toString('base64url');
      const algNone = `${algNoneHeader}.${algNonePayload}.`;

      for (const badTok of [hs384, hs512, algNone, initialRefreshToken]) {
        const res = await requestJson('/auth/me', 'GET', badTok);
        assert.equal(res.status, 401, 'Unsupported algorithm or refresh token as bearer must be rejected (401)');
      }
      console.log('PASS [6]: Unsupported algorithms (HS384/HS512/none) and refresh token rejected as access token (401)');
    }

    // 7. Suspended user with an otherwise valid token
    {
      await User.findByIdAndUpdate(userId, { status: 'suspended' });
      const res = await requestJson('/auth/me', 'GET', validAccessToken);
      assert.equal(res.status, 403);
      await User.findByIdAndUpdate(userId, { status: 'active' });
      console.log('PASS [7]: Suspended user rejected (403) even with valid access token');
    }

    // 8. Disabled or deleted user with an otherwise valid token
    {
      await User.findByIdAndUpdate(userId, { status: 'disabled' });
      const disabledRes = await requestJson('/auth/me', 'GET', validAccessToken);
      assert.equal(disabledRes.status, 403);
      await User.findByIdAndUpdate(userId, { status: 'active' });

      // Deleted user token
      const tempUser = await User.create({
        name: 'Temp Deleted',
        email: `${runId}-deleted@example.com`,
        password: 'hashed-password',
        role: 'customer',
      });
      const tempToken = jwt.sign(
        { id: String(tempUser._id), type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '15m' }
      );
      await User.findByIdAndDelete(tempUser._id);
      const deletedRes = await requestJson('/auth/me', 'GET', tempToken);
      assert.equal(deletedRes.status, 401);
      console.log('PASS [8]: Disabled (403) and deleted (401) users rejected with valid token');
    }

    // 9. User role changed after token creation (DB role takes precedence immediately)
    {
      // Token created while customer -> now promote user in DB to admin
      await User.findByIdAndUpdate(userId, { role: 'admin' });
      const adminCheck = await requestJson('/admin/users', 'GET', validAccessToken);
      assert.equal(adminCheck.status, 200, 'DB-promoted admin should immediately gain admin access');

      // Now demote back to customer -> existing token must immediately lose admin access
      await User.findByIdAndUpdate(userId, { role: 'customer' });
      const demotedCheck = await requestJson('/admin/users', 'GET', validAccessToken);
      assert.equal(demotedCheck.status, 403, 'DB-demoted customer must immediately lose admin access');
      console.log('PASS [9]: DB role changes take effect immediately without relying on stale JWT role claims');
    }

    // 10, 11, 12. Refresh token storage (hashed), rotation, reuse detection, expiration, and logout revocation
    {
      // Verify raw token is NOT stored in DB, only SHA-256 hash
      const rawHash = crypto.createHash('sha256').update(initialRefreshToken).digest('hex');
      const storedRecord = await RefreshToken.findOne({ tokenHash: rawHash });
      assert.ok(storedRecord, 'Hashed refresh token record must exist in DB');
      assert.equal(await RefreshToken.findOne({ tokenHash: initialRefreshToken }), null);

      // Rotate R1 -> R2
      const rotRes = await requestJson('/auth/refresh', 'POST', undefined, {
        refreshToken: initialRefreshToken,
      });
      assert.equal(rotRes.status, 200);
      const rotatedAccess = rotRes.body.data.token;
      const rotatedRefresh = rotRes.body.data.refreshToken;
      assert.notEqual(rotatedRefresh, initialRefreshToken);

      // 12. Replay R1 (reuse detection) -> rejects with 401 AND revokes R2's family
      const reuseRes = await requestJson('/auth/refresh', 'POST', undefined, {
        refreshToken: initialRefreshToken,
      });
      assert.equal(reuseRes.status, 401);
      assert.match(reuseRes.body.message, /reuse detected/i);

      // R2 must now also be revoked because the family was invalidated
      const r2AfterReuse = await requestJson('/auth/refresh', 'POST', undefined, {
        refreshToken: rotatedRefresh,
      });
      assert.equal(r2AfterReuse.status, 401);
      console.log('PASS [12]: Refresh token rotation & reuse detection revoked compromised session family');

      // 10. New login + logout revokes refresh token
      const login2 = await requestJson('/auth/login', 'POST', undefined, { email, password });
      assert.equal(login2.status, 200);
      const refresh2 = login2.body.data.refreshToken;

      const logoutRes = await requestJson('/auth/logout', 'POST', login2.body.data.token, {
        refreshToken: refresh2,
      });
      assert.equal(logoutRes.status, 200);

      const postLogoutRefresh = await requestJson('/auth/refresh', 'POST', undefined, {
        refreshToken: refresh2,
      });
      assert.equal(postLogoutRefresh.status, 401);
      console.log('PASS [10]: Logout revoked refresh session (subsequent refresh rejected 401)');

      // 11. Expired refresh token
      const expiredRefresh = jwt.sign(
        { id: userId, jti: crypto.randomUUID(), familyId: crypto.randomUUID(), type: 'refresh' },
        getRefreshTokenSecret(),
        { algorithm: 'HS256', expiresIn: -10 }
      );
      const expRefreshRes = await requestJson('/auth/refresh', 'POST', undefined, {
        refreshToken: expiredRefresh,
      });
      assert.equal(expRefreshRes.status, 401);
      console.log('PASS [11]: Expired refresh token rejected (401)');

      // Verify rotated access token works on protected endpoint before expiry
      const okMe = await requestJson('/auth/me', 'GET', rotatedAccess);
      assert.equal(okMe.status, 200);
    }

    // 13. Frontend apiRequest expired token handling (proactive single-flight refresh + cleanup on expired session)
    {
      const login3 = await requestJson('/auth/login', 'POST', undefined, { email, password });
      assert.equal(login3.status, 200);

      // Mock browser globals for src/services/api.ts
      const storage = new Map<string, string>();
      const eventsDispatched: string[] = [];
      const expiredFrontAccess = jwt.sign(
        { id: userId, type: 'access' },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: -30 }
      );
      storage.set('localhub_token', expiredFrontAccess);
      storage.set('localhub_refresh_token', login3.body.data.refreshToken);

      (globalThis as any).localStorage = {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v),
        removeItem: (k: string) => storage.delete(k),
      };
      (globalThis as any).window = {
        dispatchEvent: (ev: { type: string }) => {
          eventsDispatched.push(ev.type);
        },
      };
      (globalThis as any).CustomEvent = class {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      };

      const originalFetch = globalThis.fetch;
      const requestedUrls: string[] = [];
      (globalThis as any).fetch = (url: string, init?: RequestInit) => {
        requestedUrls.push(String(url));
        const target = String(url).startsWith('/api') ? `http://127.0.0.1:${port}${url}` : String(url);
        return originalFetch(target, init);
      };

      try {
        const { apiRequest } = await import('../../src/services/api.js');

        // Concurrent calls with expired access token must perform ONLY ONE /api/auth/refresh and succeed
        const [meA, meB] = await Promise.all([apiRequest('/auth/me'), apiRequest('/auth/me')]);
        assert.equal(meA.success, true);
        assert.equal(meB.success, true);
        const refreshCalls = requestedUrls.filter(u => u.endsWith('/auth/refresh'));
        assert.equal(refreshCalls.length, 1, 'Concurrent expired-token calls must share single refresh request');
        assert.ok(eventsDispatched.includes('localhub:token-refreshed'));

        // Now force expired access + invalid refresh -> must clear tokens, emit auth-expired, and avoid sending /auth/me
        requestedUrls.length = 0;
        eventsDispatched.length = 0;
        storage.set('localhub_token', expiredFrontAccess);
        storage.set('localhub_refresh_token', 'invalid.refresh.token');

        const failedCall = await apiRequest('/auth/me');
        assert.equal(failedCall.success, false);
        assert.equal(storage.get('localhub_token'), undefined, 'Expired token must be cleared');
        assert.equal(storage.get('localhub_refresh_token'), undefined, 'Refresh token must be cleared');
        assert.ok(eventsDispatched.includes('localhub:auth-expired'));
        assert.equal(
          requestedUrls.filter(u => u.endsWith('/auth/me')).length,
          0,
          'Must not fire /auth/me with an expired access token when refresh fails'
        );
        console.log('PASS [13]: Frontend apiRequest handles expired tokens via single-flight refresh and clears state on expiry');
      } finally {
        globalThis.fetch = originalFetch;
        delete (globalThis as any).localStorage;
        delete (globalThis as any).window;
        delete (globalThis as any).CustomEvent;
      }
    }

    // 14. Existing legitimate login & protected route still works
    {
      const login4 = await requestJson('/auth/login', 'POST', undefined, { email, password });
      assert.equal(login4.status, 200);
      const me4 = await requestJson('/auth/me', 'GET', login4.body.data.token);
      assert.equal(me4.status, 200);
      console.log('PASS [14]: Legitimate login and protected route work end-to-end');
    }

    console.log('\nALL 14 JWT EXPIRATION, ROTATION & LIFECYCLE TESTS PASSED SUCCESSFULLY.');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdUserIds.length > 0) {
        await RefreshToken.deleteMany({ user: { $in: createdUserIds } });
        await User.deleteMany({ _id: { $in: createdUserIds } });
      }
      await mongoose.disconnect();
    }
  }
}

runJwtLifecycleTests().catch(err => {
  console.error('JWT LIFECYCLE SUITE FAILED:', err);
  process.exit(1);
});
