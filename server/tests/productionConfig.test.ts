import assert from 'node:assert/strict';
import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import mongoose from 'mongoose';

dotenv.config();

import {
  getAccessTokenExpiry,
  getAllowedCorsOrigins,
  getAppEnvironment,
  getForceHttpsMode,
  getOrderedEnvFilesForMode,
  getSecureCookieOptions,
  getTrustProxySetting,
  isHstsEnabled,
  isRequestHttps,
  loadEnvironmentFiles,
  redactConnectionUri,
  validateRuntimeEnvironment,
} from '../config/env.js';
import { getJwtSecret } from '../middleware/auth.js';
import { connectMongo } from '../db/mongo.js';
import { getConfiguredFrontendUrl } from '../services/email.service.js';
import { scanContentForSecrets } from '../scripts/checkSecrets.js';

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

async function runProductionConfigTests() {
  const runId = Date.now();
  const prevEnvSnapshot = { ...process.env };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `lh_env_${runId}_`));
  let server: http.Server | null = null;
  let spawnedChild: ChildProcess | null = null;
  let connected = false;

  try {
    // 1. Environment mode detection & ordered dotenv loading isolation
    assert.equal(getAppEnvironment({ NODE_ENV: 'production' }), 'production');
    assert.equal(getAppEnvironment({ NODE_ENV: 'test' }), 'test');
    assert.equal(getAppEnvironment({ NODE_ENV: 'development' }), 'development');
    assert.equal(getAppEnvironment({}), 'development');

    assert.deepEqual(getOrderedEnvFilesForMode('production'), ['.env.production', '.env']);
    assert.equal(getOrderedEnvFilesForMode('production').includes('.env.local'), false);
    assert.deepEqual(getOrderedEnvFilesForMode('test'), ['.env.test', '.env']);
    assert.equal(getOrderedEnvFilesForMode('test').includes('.env.production'), false);

    fs.writeFileSync(path.join(tmpDir, '.env.local'), 'SAMPLE_ORIGIN_FLAG=local_dev_override\n');
    fs.writeFileSync(path.join(tmpDir, '.env.production'), 'SAMPLE_ORIGIN_FLAG=prod_only\nHOST_VAR=from_file\n');
    fs.writeFileSync(path.join(tmpDir, '.env'), 'SAMPLE_ORIGIN_FLAG=base_env\n');

    delete process.env.SAMPLE_ORIGIN_FLAG;
    process.env.HOST_VAR = 'from_host';
    process.env.NODE_ENV = 'production';
    loadEnvironmentFiles({ cwd: tmpDir, force: true });
    assert.equal(
      process.env.SAMPLE_ORIGIN_FLAG,
      'prod_only',
      'Production loader must read .env.production and NEVER load .env.local'
    );
    assert.equal(
      process.env.HOST_VAR,
      'from_host',
      'Pre-set host environment variables must never be overwritten by dotenv files'
    );

    // 2. Base valid production env baseline & validation rules (using synthetic test values)
    const strongTestJwt = 'synthetic_prod_jwt_key_at_least_32_characters_long_001';
    const validProdEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      PORT: '4000',
      MONGO_URI: 'mongodb://127.0.0.1:27017/localhub_synthetic',
      JWT_SECRET: strongTestJwt,
      JWT_EXPIRY: '30m',
      REFRESH_TOKEN_EXPIRES_IN: '14d',
      CLIENT_URL: 'https://shop.example.com',
      APP_BASE_URL: 'https://shop.example.com',
    };

    const okResult = validateRuntimeEnvironment(validProdEnv);
    assert.equal(okResult.mode, 'production');
    assert.equal(okResult.port, 4000);
    assert.equal(getAccessTokenExpiry(validProdEnv), '30m');
    assert.equal(getTrustProxySetting(validProdEnv), 1);
    assert.deepEqual(getAllowedCorsOrigins(validProdEnv), ['https://shop.example.com']);

    // 3. Missing / invalid / placeholder config rejection + secret non-disclosure in error text
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, MONGO_URI: '' }),
      /MONGO_URI is required/
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...validProdEnv,
          MONGO_URI: 'mongodb+srv://test-user:<password>@example.invalid/testdb',
        }),
      /placeholder credentials/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, JWT_SECRET: 'short_dev_key_16_char' }),
      /at least 32 characters/
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...validProdEnv,
          JWT_SECRET: 'your_jwt_secret_here_padded_to_over_32_chars'.slice(0, 20),
        }),
      /32 characters/
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...validProdEnv,
          JWT_SECRET: 'your_jwt_secret_here',
        }),
      /32 characters|placeholder/
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...validProdEnv,
          JWT_SECRET: 'your_jwt_secret_here',
          NODE_ENV: 'production',
        })
    );
    assert.throws(
      () =>
        validateRuntimeEnvironment({
          ...validProdEnv,
          CORS_ORIGINS: '',
          CLIENT_URL: '',
          APP_BASE_URL: '',
          FRONTEND_URL: '',
        }),
      /requires CORS_ORIGINS, CLIENT_URL, or APP_BASE_URL/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, PORT: '99999' }),
      /PORT must be an integer/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, TRUST_PROXY: '-1' }),
      /TRUST_PROXY/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, FORCE_HTTPS: 'sometimes' }),
      /FORCE_HTTPS/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, HSTS_ENABLED: 'maybe' }),
      /HSTS_ENABLED/
    );

    // HTTPS / proxy / cookie option helpers
    assert.equal(getForceHttpsMode(validProdEnv), 'auto');
    assert.equal(isHstsEnabled(validProdEnv), true);
    assert.equal(
      isRequestHttps({ headers: { 'x-forwarded-proto': 'https, http' } }, true),
      true
    );
    assert.equal(
      isRequestHttps({ headers: { 'x-forwarded-proto': 'https' } }, false),
      false,
      'X-Forwarded-Proto must never be trusted when trust proxy is disabled'
    );
    const prodCookieOpts = getSecureCookieOptions(
      { headers: { 'x-forwarded-proto': 'https' } },
      true,
      { sameSite: 'lax' },
      validProdEnv
    );
    assert.equal(prodCookieOpts.httpOnly, true);
    assert.equal(prodCookieOpts.secure, true);
    assert.equal(prodCookieOpts.sameSite, 'lax');

    // Partial Cloudinary error lists ONLY variable names, NEVER values!
    let cloudErrMsg = '';
    try {
      validateRuntimeEnvironment({
        ...validProdEnv,
        CLOUDINARY_CLOUD_NAME: 'demo-cloud',
        CLOUDINARY_API_KEY: 'SECRET_KEY_MUST_NOT_LEAK',
        CLOUDINARY_API_SECRET: '',
      });
    } catch (e: any) {
      cloudErrMsg = String(e?.message || '');
    }
    assert.match(cloudErrMsg, /CLOUDINARY_API_SECRET/);
    assert.equal(cloudErrMsg.includes('SECRET_KEY_MUST_NOT_LEAK'), false);

    // Mock payment / delivery providers strictly prohibited in production
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, PAYMENT_GATEWAY_MODE: 'mock' }),
      /prohibited in production/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, DELIVERY_PROVIDER_MODE: 'mock' }),
      /prohibited in production/
    );
    assert.throws(
      () => validateRuntimeEnvironment({ ...validProdEnv, EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.example.com' }),
      /SMTP_HOST, SMTP_USER, and SMTP_PASS/
    );

    // Development env works cleanly with dev-length >= 16 JWT secret and optional blanks
    const devResult = validateRuntimeEnvironment({
      NODE_ENV: 'development',
      PORT: '3000',
      MONGO_URI: 'mongodb://127.0.0.1:27017/localhub',
      JWT_SECRET: 'dev_secret_16chars',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
    });
    assert.equal(devResult.mode, 'development');

    // 4. Mongo URI credential redaction & no silent local fallback in production (synthetic fake fixtures only)
    const rawCredUri = 'mongodb+srv://test-user:FAKE_TEST_PASSWORD@example.invalid/testdb?retryWrites=true&w=majority';
    const redacted = redactConnectionUri(rawCredUri);
    assert.equal(redacted.includes('FAKE_TEST_PASSWORD'), false);
    assert.equal(redacted.includes('test-user'), false);
    assert.equal(redacted, 'mongodb+srv://***:***@example.invalid/testdb?retryWrites=true&w=majority');

    process.env.NODE_ENV = 'production';
    process.env.MONGO_URI = 'mongodb://test-user:FAKE_TEST_PASSWORD@127.0.0.1:27999/unreachable_testdb';
    process.env.JWT_SECRET = strongTestJwt;
    let mongoFailMsg = '';
    try {
      await connectMongo();
    } catch (mongoErr: any) {
      mongoFailMsg = String(mongoErr?.message || '');
    }
    assert.ok(mongoFailMsg.length > 0, 'Production DB failure must throw cleanly without silent local fallback');
    assert.equal(mongoFailMsg.includes('FAKE_TEST_PASSWORD'), false, 'DB failure message must never leak URI password');
    assert.equal(mongoFailMsg.includes('test-user'), false, 'DB failure message must never leak URI username');

    // Ensure unrelated startup validation errors also never leak synthetic URI credentials
    let portErrMsg = '';
    try {
      validateRuntimeEnvironment({
        ...validProdEnv,
        MONGO_URI: rawCredUri,
        PORT: 'invalid_port',
      });
    } catch (portErr: any) {
      portErrMsg = String(portErr?.message || '');
    }
    assert.match(portErrMsg, /PORT must be an integer/);
    assert.equal(portErrMsg.includes('FAKE_TEST_PASSWORD'), false);

    // Ensure repository secret scanner permits RFC-2606 synthetic fixture and catches unredacted Atlas URIs
    assert.deepEqual(
      scanContentForSecrets('server/tests/productionConfig.test.ts', `const u = '${rawCredUri}';`),
      []
    );
    const simulatedBadUri = ['mongodb+srv://', 'sampleUser', ':', 'SimulatedSecret987', '@cluster0.mongodb.net/localhub'].join('');
    const badFindings = scanContentForSecrets('server/tests/example.ts', `const u = '${simulatedBadUri}';`);
    assert.equal(badFindings.length, 1);
    assert.equal(badFindings[0].rule, 'mongodb_uri_with_credentials');
    assert.equal(badFindings[0].detail.includes('SimulatedSecret987'), false);

    // 5. Real production Express app checks (CORS, headers, health check, error masking, URL resolution)
    process.env.MONGO_URI = prevEnvSnapshot.MONGO_URI;
    const testMongoUri = resolveIsolatedTestMongoUri(`localhub_prod_cfg_test_${runId}`);
    process.env.NODE_ENV = 'production';
    process.env.MONGO_URI = testMongoUri;
    process.env.JWT_SECRET = strongTestJwt;
    process.env.CLIENT_URL = 'https://shop.example.com';
    process.env.APP_BASE_URL = 'https://shop.example.com';

    assert.equal(getJwtSecret(), strongTestJwt);
    assert.equal(getConfiguredFrontendUrl(), 'https://shop.example.com');

    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    const { createServerApp, attachFinalErrorHandler } = await import('../../server.js');
    const app = createServerApp();
    app.get('/api/test-error-leak-check', (_req, _res, next) => {
      next(new Error('INTERNAL_DB_SENSITIVE_DETAIL /var/secret/key'));
    });
    attachFinalErrorHandler(app);

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Health check + security headers
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-frame-options'), 'DENY');
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.database, 'connected');
    assert.equal(healthJson.environment, 'production');
    assert.equal(JSON.stringify(healthJson).includes(strongTestJwt), false);

    // CORS allowlist vs foreign origin rejection in production
    const allowedOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://shop.example.com' },
    });
    assert.equal(allowedOriginRes.status, 200);
    assert.equal(
      allowedOriginRes.headers.get('access-control-allow-origin'),
      'https://shop.example.com'
    );

    const blockedOriginRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://malicious.example.org' },
    });
    assert.equal(blockedOriginRes.status, 403);

    // Global 500 error masking in production (no stack trace or internal error leak)
    const errRes = await fetch(`${baseUrl}/api/test-error-leak-check`);
    assert.equal(errRes.status, 500);
    const errJson = await errRes.json();
    assert.equal(errJson.success, false);
    assert.equal(errJson.stack, undefined);
    assert.equal(JSON.stringify(errJson).includes('INTERNAL_DB_SENSITIVE_DETAIL'), false);

    // HTTPS headers under X-Forwarded-Proto: https (TRUST_PROXY defaults to 1 in production)
    const httpsHeadersRes = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    assert.equal(httpsHeadersRes.status, 200);
    assert.equal(
      httpsHeadersRes.headers.get('strict-transport-security'),
      'max-age=31536000; includeSubDomains'
    );
    assert.equal(
      httpsHeadersRes.headers.get('content-security-policy'),
      'upgrade-insecure-requests'
    );
    assert.equal(
      httpsHeadersRes.headers.get('cross-origin-opener-policy'),
      'same-origin-allow-popups'
    );

    const httpGetRaw = (
      port: number,
      urlPath: string,
      headers: Record<string, string>
    ): Promise<{ status: number; headers: http.IncomingHttpHeaders }> =>
      new Promise((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port, path: urlPath, method: 'GET', headers },
          (res) => {
            res.resume();
            resolve({ status: res.statusCode || 0, headers: res.headers });
          }
        );
        req.on('error', reject);
        req.end();
      });

    // FORCE_HTTPS=auto behind reverse proxy redirects non-health HTTP requests while sparing /api/health
    const proxyHttpRes = await httpGetRaw(addr.port, '/api/platform/public-settings', {
      Host: 'shop.example.com',
      'X-Forwarded-Proto': 'http',
    });
    assert.equal(proxyHttpRes.status, 301);
    assert.equal(
      proxyHttpRes.headers.location,
      'https://shop.example.com/api/platform/public-settings'
    );

    const proxyHealthRes = await httpGetRaw(addr.port, '/api/health', {
      Host: 'shop.example.com',
      'X-Forwarded-Proto': 'http',
    });
    assert.equal(proxyHealthRes.status, 200);

    // FORCE_HTTPS=true redirects all non-health insecure requests
    process.env.FORCE_HTTPS = 'true';
    const strictHttpsApp = createServerApp();
    let strictServer: http.Server | null = null;
    try {
      await new Promise<void>((resolve) => {
        strictServer = strictHttpsApp.listen(0, '127.0.0.1', () => resolve());
      });
      const strictAddr = strictServer!.address() as net.AddressInfo;
      const strictRedirectRes = await httpGetRaw(strictAddr.port, '/orders', {
        Host: 'shop.example.com',
      });
      assert.equal(strictRedirectRes.status, 301);
      assert.equal(strictRedirectRes.headers.location, 'https://shop.example.com/orders');
    } finally {
      delete process.env.FORCE_HTTPS;
      if (strictServer) {
        await new Promise<void>((resolve) => strictServer!.close(() => resolve()));
      }
    }

    // 6. Real `server.ts` process startup in production mode (fail-fast + healthy boot + SPA serving)
    const tsxCliPath = path.resolve(process.cwd(), 'node_modules', 'tsx', 'dist', 'cli.mjs');

    // 6a. Missing production config triggers clean non-zero startup exit
    const failExitCode = await new Promise<number | null>((resolve) => {
      const badChild = spawn(process.execPath, [tsxCliPath, 'server.ts'], {
        cwd: process.cwd(),
        env: {
          ...prevEnvSnapshot,
          NODE_ENV: 'production',
          PORT: '0',
          MONGO_URI: testMongoUri,
          JWT_SECRET: strongTestJwt,
          CLIENT_URL: '',
          APP_BASE_URL: '',
          FRONTEND_URL: '',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      badChild.on('exit', (code) => resolve(code));
      setTimeout(() => {
        badChild.kill();
        resolve(-1);
      }, 10000);
    });
    assert.notEqual(failExitCode, 0, 'Production server must refuse to start cleanly without CLIENT_URL/APP_BASE_URL');

    // 6b. Valid production configuration starts full-stack server and serves `/api/health` + `dist/`
    const freePort = await new Promise<number>((resolve, reject) => {
      const probe = net.createServer();
      probe.listen(0, '0.0.0.0', () => {
        const p = (probe.address() as net.AddressInfo).port;
        probe.close((e) => (e ? reject(e) : resolve(p)));
      });
    });

    spawnedChild = spawn(process.execPath, [tsxCliPath, 'server.ts'], {
      cwd: process.cwd(),
      env: {
        ...prevEnvSnapshot,
        NODE_ENV: 'production',
        PORT: String(freePort),
        MONGO_URI: testMongoUri,
        JWT_SECRET: strongTestJwt,
        CLIENT_URL: `http://127.0.0.1:${freePort}`,
        APP_BASE_URL: `http://127.0.0.1:${freePort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let childLogs = '';
    spawnedChild.stdout?.on('data', (d) => {
      childLogs += d.toString();
    });
    spawnedChild.stderr?.on('data', (d) => {
      childLogs += d.toString();
    });

    const prodBase = `http://127.0.0.1:${freePort}`;
    let bootHealth: any = null;
    for (let i = 0; i < 60; i++) {
      if (spawnedChild.exitCode !== null) break;
      try {
        const res = await fetch(`${prodBase}/api/health`);
        if (res.status === 200) {
          bootHealth = await res.json();
          break;
        }
      } catch {
        // wait until listening
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    assert.ok(bootHealth, `Expected production server boot at ${prodBase}, logs: ${childLogs}`);
    assert.equal(bootHealth.status, 'ok');
    assert.equal(bootHealth.environment, 'production');
    assert.equal(bootHealth.database, 'connected');

    if (fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
      const spaRes = await fetch(`${prodBase}/`);
      assert.equal(spaRes.status, 200);
      const html = await spaRes.text();
      assert.match(html, /LocalHub/i);

      // Nested SPA route fallback must return index.html on refresh, while unknown /api/* returns 404 JSON
      const nestedSpaRes = await fetch(`${prodBase}/businesses/sample-local-store`);
      assert.equal(nestedSpaRes.status, 200);
      const nestedHtml = await nestedSpaRes.text();
      assert.match(nestedHtml, /LocalHub/i);

      const missingApiRes = await fetch(`${prodBase}/api/definitely-not-a-route`);
      assert.equal(missingApiRes.status, 404);
      const missingApiJson = await missingApiRes.json();
      assert.equal(missingApiJson.success, false);
    }

    console.log('ALL PRODUCTION ENVIRONMENT CONFIGURATION TESTS PASSED!');
  } finally {
    process.env = prevEnvSnapshot;
    if (spawnedChild && !spawnedChild.killed) {
      spawnedChild.kill();
    }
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
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runProductionConfigTests().catch((err) => {
  console.error('PRODUCTION CONFIG TEST FAILED:', err);
  process.exit(1);
});
