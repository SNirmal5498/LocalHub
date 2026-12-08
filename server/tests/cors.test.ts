import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import { User } from '../db/db.js';
import {
  getAllowedCorsOrigins,
  getCorsAllowCredentials,
  getCorsMaxAgeSeconds,
  validateRuntimeEnvironment,
} from '../config/env.js';
import { getJwtSecret } from '../middleware/auth.js';
import { clearCorsLogThrottleForTesting } from '../middleware/cors.js';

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

async function runCorsTests() {
  const runId = Date.now();
  const prevEnv = { ...process.env };
  let server: http.Server | null = null;
  let connected = false;

  try {
    // 1. Validate origin policies across environments & wildcard blocking
    const strongJwt = 'synthetic_cors_test_jwt_secret_at_least_32_characters_01';
    const baseProdEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      PORT: '4000',
      MONGO_URI: 'mongodb://127.0.0.1:27017/localhub_cors_unit',
      JWT_SECRET: strongJwt,
      CLIENT_URL: 'https://shop.example.com',
      CORS_ORIGINS: 'https://app.example.com, https://admin.example.com',
    };

    validateRuntimeEnvironment(baseProdEnv);
    const prodOrigins = getAllowedCorsOrigins(baseProdEnv);
    assert.deepEqual(prodOrigins, [
      'https://shop.example.com',
      'https://app.example.com',
      'https://admin.example.com',
    ]);

    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...baseProdEnv,
          CORS_ORIGINS: '*',
        }),
      /prohibited/i
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...baseProdEnv,
          CORS_ORIGINS: 'https://*.example.com',
        }),
      /prohibited/i
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...baseProdEnv,
          CORS_ORIGINS: 'not-a-valid-url',
        }),
      /Invalid origin/i
    );

    const devOrigins = getAllowedCorsOrigins({ NODE_ENV: 'development', PORT: '3000' });
    assert.equal(devOrigins.includes('http://localhost:3000'), true);
    assert.equal(devOrigins.includes('http://localhost:5173'), true);
    assert.equal(devOrigins.includes('*'), false);

    // 2. Connect isolated DB and boot real Express server app
    const testMongoUri = resolveIsolatedTestMongoUri(`localhub_cors_test_${runId}`);
    process.env.MONGO_URI = testMongoUri;
    process.env.JWT_SECRET = strongJwt;
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;
    await User.init();

    const { createServerApp, attachFinalErrorHandler } = await import('../../server.js');

    // First test DEVELOPMENT mode strictness (allows local origin, blocks untrusted internet origin)
    process.env.NODE_ENV = 'development';
    process.env.PORT = '3000';
    process.env.CLIENT_URL = '';
    process.env.APP_BASE_URL = '';
    process.env.CORS_ORIGINS = '';
    delete process.env.CORS_ALLOW_CREDENTIALS;
    clearCorsLogThrottleForTesting();

    const devApp = createServerApp();
    attachFinalErrorHandler(devApp);
    await new Promise<void>((resolve) => {
      server = devApp.listen(0, '127.0.0.1', () => resolve());
    });
    let port = (server!.address() as { port: number }).port;

    const devAllowed = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Origin: 'http://localhost:5173' },
    });
    assert.equal(devAllowed.status, 200);
    assert.equal(devAllowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');

    const devUntrusted = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { Origin: 'https://untrusted-external.example.net' },
    });
    assert.equal(devUntrusted.status, 403);
    assert.equal(devUntrusted.headers.get('access-control-allow-origin'), null);

    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;

    // 3. Switch to PRODUCTION mode and run comprehensive cross-origin matrix
    process.env.NODE_ENV = 'production';
    process.env.CLIENT_URL = 'https://shop.example.com';
    process.env.APP_BASE_URL = 'https://api.example.com';
    process.env.CORS_ORIGINS = 'https://app.example.com,https://admin.example.com';
    process.env.CORS_ALLOW_CREDENTIALS = 'true';
    process.env.CORS_MAX_AGE_SECONDS = '600';
    clearCorsLogThrottleForTesting();

    assert.equal(getCorsAllowCredentials(), true);
    assert.equal(getCorsMaxAgeSeconds(), 600);

    const passHash = await bcrypt.hash('Test@12345', 8);
    const cust = await User.create({
      name: 'Cors Customer',
      email: `cors_cust_${runId}@test.local`,
      phone: '9800003001',
      password: passHash,
      role: 'customer',
      status: 'active',
    });
    const custToken = jwt.sign(
      { id: String(cust._id), role: 'customer', type: 'access', tokenVersion: 0 },
      getJwtSecret(),
      { expiresIn: '1h' }
    );

    const prodApp = createServerApp();
    // Lightweight test routes exercising all HTTP methods without requiring seeded business inventory
    for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
      (prodApp as any)[method]('/api/cors-method-probe', (_req: any, res: any) => {
        res.setHeader('Content-Disposition', 'attachment; filename="probe.csv"');
        res.setHeader('X-Document-Number', 'LH-INV-001');
        res.json({ success: true, method: method.toUpperCase() });
      });
    }
    attachFinalErrorHandler(prodApp);

    await new Promise<void>((resolve) => {
      server = prodApp.listen(0, '127.0.0.1', () => resolve());
    });
    port = (server!.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    // 3a. Allowed origins succeed + never emit wildcard `*` + expose expected download/trace headers
    for (const allowedOrigin of ['https://shop.example.com', 'https://app.example.com', 'https://admin.example.com']) {
      const res = await fetch(`${baseUrl}/cors-method-probe`, {
        method: 'GET',
        headers: {
          Origin: allowedOrigin,
          Authorization: `Bearer ${custToken}`,
        },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), allowedOrigin);
      assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
      assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
      assert.match(String(res.headers.get('vary') || ''), /Origin/i);
      const exposed = String(res.headers.get('access-control-expose-headers') || '');
      assert.match(exposed, /Content-Disposition/i);
      assert.match(exposed, /X-Document-Number/i);
      assert.match(exposed, /X-Correlation-Id/i);
    }

    // 3b. All HTTP verbs (GET, POST, PUT, PATCH, DELETE) work cleanly across allowed origin
    for (const verb of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const mRes = await fetch(`${baseUrl}/cors-method-probe`, {
        method: verb,
        headers: {
          Origin: 'https://app.example.com',
          Authorization: `Bearer ${custToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `idem-key-${verb}-${runId}`,
        },
        ...(verb !== 'GET' ? { body: JSON.stringify({ test: true }) } : {}),
      });
      assert.equal(mRes.status, 200);
      assert.equal(mRes.headers.get('access-control-allow-origin'), 'https://app.example.com');
    }

    // 3c. Preflight OPTIONS checks (allowed origin vs arbitrary header non-reflection vs disallowed origin)
    const preflightOk = await fetch(`${baseUrl}/cors-method-probe`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://app.example.com',
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'Authorization,Content-Type,Idempotency-Key',
      },
    });
    assert.equal(preflightOk.status, 204);
    assert.equal(preflightOk.headers.get('access-control-allow-origin'), 'https://app.example.com');
    assert.equal(preflightOk.headers.get('access-control-max-age'), '600');
    assert.match(String(preflightOk.headers.get('access-control-allow-methods') || ''), /PATCH/);
    assert.match(String(preflightOk.headers.get('access-control-allow-headers') || ''), /Authorization/);
    assert.match(String(preflightOk.headers.get('access-control-allow-headers') || ''), /Idempotency-Key/);

    // Unlisted dangerous header MUST NOT be echoed cleanly by CORS middleware
    const preflightWeirdHeader = await fetch(`${baseUrl}/cors-method-probe`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://app.example.com',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'X-Evil-Injected-Header',
      },
    });
    assert.equal(
      String(preflightWeirdHeader.headers.get('access-control-allow-headers') || '').includes(
        'X-Evil-Injected-Header'
      ),
      false
    );

    const preflightBadOrigin = await fetch(`${baseUrl}/cors-method-probe`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil.example.org',
        'Access-Control-Request-Method': 'POST',
      },
    });
    assert.equal(preflightBadOrigin.status, 403);
    assert.equal(preflightBadOrigin.headers.get('access-control-allow-origin'), null);

    // 3d. Spoofed / mismatch scheme / subdomain trick origins rejected without leaking allowlist
    for (const badOrigin of [
      'https://evil.example.org',
      'http://app.example.com',
      'https://app.example.com.evil.org',
    ]) {
      const badRes = await fetch(`${baseUrl}/auth/me`, {
        headers: {
          Origin: badOrigin,
          Authorization: `Bearer ${custToken}`,
        },
      });
      assert.equal(badRes.status, 403, `Disallowed origin ${badOrigin} must be rejected`);
      assert.equal(badRes.headers.get('access-control-allow-origin'), null);
      const badJson = await badRes.json();
      assert.equal(badJson.code, 'CORS_ORIGIN_FORBIDDEN');
      assert.equal(JSON.stringify(badJson).includes('shop.example.com'), false);
    }

    // 3e. Non-browser client (no Origin header) works without unnecessary CORS headers
    const serverClientRes = await fetch(`${baseUrl}/health`);
    assert.equal(serverClientRes.status, 200);
    assert.equal(serverClientRes.headers.get('access-control-allow-origin'), null);
    assert.equal(serverClientRes.headers.get('access-control-allow-credentials'), null);

    // 3f. Protected JWT auth endpoint: allowed origin + valid JWT succeeds (200); missing JWT fails (401)
    const authMeOk = await fetch(`${baseUrl}/auth/me`, {
      headers: {
        Origin: 'https://app.example.com',
        Authorization: `Bearer ${custToken}`,
      },
    });
    assert.equal(authMeOk.status, 200);
    assert.equal(authMeOk.headers.get('access-control-allow-origin'), 'https://app.example.com');

    const authMeNoToken = await fetch(`${baseUrl}/auth/me`, {
      headers: { Origin: 'https://app.example.com' },
    });
    assert.equal(authMeNoToken.status, 401, 'CORS allowlist must never bypass JWT authentication');

    // 3g. Disable credentials dynamically via CORS_ALLOW_CREDENTIALS=false
    process.env.CORS_ALLOW_CREDENTIALS = 'false';
    const noCredRes = await fetch(`${baseUrl}/cors-method-probe`, {
      headers: { Origin: 'https://app.example.com' },
    });
    assert.equal(noCredRes.status, 200);
    assert.equal(noCredRes.headers.get('access-control-allow-credentials'), null);

    console.log('ALL PRODUCTION CORS CONFIGURATION TESTS PASSED!');
  } finally {
    process.env = prevEnv;
    clearCorsLogThrottleForTesting();
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      try {
        await mongoose.connection.dropDatabase();
      } catch {
        // ignore cleanup error
      }
      await mongoose.disconnect();
    }
  }
}

runCorsTests().catch((err) => {
  console.error('CORS TEST FAILED:', err);
  process.exit(1);
});
