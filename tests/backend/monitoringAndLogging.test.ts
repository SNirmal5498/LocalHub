import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getMonitoringEnvConfig } from '../../server/config/env.js';
import { disconnectMongo } from '../../server/db/db.js';
import {
  redactSensitiveForLog,
  redactSensitiveString,
} from '../../server/middleware/requestSecurity.js';
import {
  appendAndRotateLogLine,
  buildStructuredLogEntry,
  shouldLogSeverity,
} from '../../server/services/logger.service.js';
import { resetMonitoringStateForTests } from '../../server/services/monitoring.service.js';
import { auditRequestContextStorage } from '../../server/utils/auditContext.js';
import { attachFinalErrorHandler, createServerApp } from '../../server.js';
import {
  createTestUser,
  initBackendTestApp,
  resetBackendTestData,
  teardownBackendTestApp,
} from './helpers/testHarness.js';

let app: Express;

describe('Backend Monitoring, Structured Logging, Health & Redaction', () => {
  beforeAll(async () => {
    app = await initBackendTestApp('monitoring_logging');
  });

  beforeEach(async () => {
    await resetBackendTestData();
    resetMonitoringStateForTests();
  });

  afterAll(async () => {
    delete process.env.METRICS_AUTH_TOKEN;
    await teardownBackendTestApp();
  });

  describe('Structured Logging & Bounded File Rotation', () => {
    it('enforces severity thresholds cleanly and inherits correlationId from async context', () => {
      expect(shouldLogSeverity('DEBUG', 'info')).toBe(false);
      expect(shouldLogSeverity('INFO', 'info')).toBe(true);
      expect(shouldLogSeverity('WARN', 'warn')).toBe(true);
      expect(shouldLogSeverity('ERROR', 'warn')).toBe(true);

      const entry = auditRequestContextStorage.run(
        { correlationId: 'corr-trace-998877' },
        () => buildStructuredLogEntry('INFO', 'Order processed', { orderId: 'ord-42' })
      );

      expect(entry.level).toBe('INFO');
      expect(entry.service).toBe('localhub-api');
      expect(entry.correlationId).toBe('corr-trace-998877');
      expect(entry.context).toEqual({ orderId: 'ord-42' });
      expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false);
    });

    it('validates monitoring configuration variables safely', () => {
      const cfg = getMonitoringEnvConfig({
        NODE_ENV: 'production',
        LOG_LEVEL: 'warn',
        LOG_FORMAT: 'json',
        SLOW_REQUEST_THRESHOLD_MS: '2000',
      });
      expect(cfg.logLevel).toBe('warn');
      expect(cfg.logFormat).toBe('json');
      expect(cfg.slowRequestThresholdMs).toBe(2000);

      expect(() =>
        getMonitoringEnvConfig({ NODE_ENV: 'production', LOG_LEVEL: 'verbose' })
      ).toThrow(/LOG_LEVEL/);
      expect(() =>
        getMonitoringEnvConfig({ NODE_ENV: 'production', SENTRY_DSN: 'not-a-valid-dsn' })
      ).toThrow(/SENTRY_DSN/);
      expect(() =>
        getMonitoringEnvConfig({
          NODE_ENV: 'production',
          ALERT_WEBHOOK_URL: 'http://insecure.example.com/hook',
        })
      ).toThrow(/ALERT_WEBHOOK_URL/);
    });

    it('rotates log files and prunes old archives beyond LOG_MAX_FILES', () => {
      const tempLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lh_logs_'));
      try {
        // Use small line writes after pre-seeding active file > 1MB to force multiple rotations
        const bigPayload = 'x'.repeat(1024 * 1024 + 32);
        for (let i = 0; i < 4; i++) {
          appendAndRotateLogLine(bigPayload, {
            logDir: tempLogDir,
            maxSizeMb: 1,
            maxFiles: 2,
            filename: 'test.log',
          });
        }
        const files = fs.readdirSync(tempLogDir).sort();
        expect(files).toContain('test.log');
        expect(files).toContain('test.log.1');
        expect(files).toContain('test.log.2');
        expect(files).not.toContain('test.log.3');
      } finally {
        fs.rmSync(tempLogDir, { recursive: true, force: true });
      }
    });
  });

  describe('Sensitive Data Redaction', () => {
    it('scrubs passwords, JWTs, cookies, DB URIs, and query secrets from logs', () => {
      const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJ0ZXN0In0', 'fakeSigSegment12345'].join('.');
      const fakeMongoUri = 'mongodb+srv://test-user:FAKE_TEST_PASSWORD@example.invalid/localhub?retryWrites=true';

      const redactedText = redactSensitiveString(
        `Failed GET /auth?token=abc123&next=/home with Bearer ${fakeJwt} and ${fakeMongoUri}`
      );
      expect(redactedText).not.toContain('abc123');
      expect(redactedText).not.toContain(fakeJwt);
      expect(redactedText).not.toContain('FAKE_TEST_PASSWORD');
      expect(redactedText).toContain('Bearer [REDACTED]');
      expect(redactedText).toContain('***:***@example.invalid');

      const redactedObj = redactSensitiveForLog({
        userId: 'usr-1',
        password: 'SuperSecretValue!',
        cookie: 'session=secret-cookie-val',
        authorization: `Bearer ${fakeJwt}`,
        nested: {
          apiKey: 'rzp_test_secret_abc',
          cvv: '999',
          tokenVersion: 2,
          safeNote: `Token leak check ${fakeJwt}`,
        },
      }) as Record<string, any>;

      expect(redactedObj.userId).toBe('usr-1');
      expect(redactedObj.password).toBe('[REDACTED]');
      expect(redactedObj.cookie).toBe('[REDACTED]');
      expect(redactedObj.authorization).toBe('[REDACTED]');
      expect(redactedObj.nested.apiKey).toBe('[REDACTED]');
      expect(redactedObj.nested.cvv).toBe('[REDACTED]');
      expect(redactedObj.nested.tokenVersion).toBe(2);
      expect(redactedObj.nested.safeNote).not.toContain(fakeJwt);
    });
  });

  describe('Health, Liveness, Readiness & Error Monitoring Endpoints', () => {
    it('returns non-sensitive health, liveness, and readiness statuses', async () => {
      const liveRes = await request(app).get('/api/health/live');
      expect(liveRes.status).toBe(200);
      expect(liveRes.body.status).toBe('alive');
      expect(liveRes.headers['x-correlation-id']).toBeTruthy();

      const readyRes = await request(app).get('/api/health/ready');
      expect(readyRes.status).toBe(200);
      expect(readyRes.body.status).toBe('ready');
      expect(readyRes.body.checks.mongodb).toBe('up');
      expect(JSON.stringify(readyRes.body)).not.toMatch(/27017|mongodb:\/\//i);
    });

    it('reports degraded/not_ready cleanly when MongoDB is disconnected without leaking credentials', async () => {
      await disconnectMongo();
      try {
        const healthRes = await request(app).get('/api/health');
        expect(healthRes.status).toBe(503);
        expect(healthRes.body.status).toBe('degraded');
        expect(healthRes.body.database).toBe('disconnected');

        const readyRes = await request(app).get('/api/health/ready');
        expect(readyRes.status).toBe(503);
        expect(readyRes.body.status).toBe('not_ready');
        expect(readyRes.body.checks.mongodb).toBe('down');
      } finally {
        await initBackendTestApp('monitoring_logging');
      }
    });

    it('protects Prometheus /api/metrics and SuperAdmin monitoring summary strictly', async () => {
      const { token: customerToken } = await createTestUser({ role: 'customer' });
      const { token: superAdminToken } = await createTestUser({ role: 'superadmin' });

      const unauthMetrics = await request(app).get('/api/metrics');
      expect(unauthMetrics.status).toBe(401);

      const customerMetrics = await request(app)
        .get('/api/metrics')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(customerMetrics.status).toBe(403);

      process.env.METRICS_AUTH_TOKEN = 'prom_scrape_synthetic_token_12345';
      const tokenMetrics = await request(app)
        .get('/api/metrics')
        .set('Authorization', 'Bearer prom_scrape_synthetic_token_12345');
      expect(tokenMetrics.status).toBe(200);
      expect(tokenMetrics.text).toContain('localhub_http_requests_total');
      expect(tokenMetrics.text).toContain('localhub_mongodb_ready 1');

      const custAdminRes = await request(app)
        .get('/api/admin/monitoring/summary')
        .set('Authorization', `Bearer ${customerToken}`);
      expect(custAdminRes.status).toBe(403);

      const adminSummaryRes = await request(app)
        .get('/api/admin/monitoring/summary')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(adminSummaryRes.status).toBe(200);
      expect(adminSummaryRes.body.success).toBe(true);
      expect(adminSummaryRes.body.data.readiness.checks.mongodb).toBe('up');
      expect(adminSummaryRes.body.data.requests.total).toBeGreaterThanOrEqual(1);
    });

    it('ingests sanitized frontend runtime errors and rejects invalid payloads', async () => {
      const badRes = await request(app).post('/api/monitoring/client-error').send({ source: 'error_boundary' });
      expect(badRes.status).toBe(400);

      const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiJjbGllbnQifQ', 'sigFake1234567890'].join('.');
      const okRes = await request(app)
        .post('/api/monitoring/client-error')
        .send({
          source: 'error_boundary',
          name: 'TypeError',
          route: '/orders?token=secretQueryVal',
          message: `Cannot read properties of undefined using ${fakeJwt}`,
        });

      expect(okRes.status).toBe(202);
      expect(okRes.body.success).toBe(true);
      expect(okRes.body.correlationId).toBeTruthy();

      const { token: superAdminToken } = await createTestUser({ role: 'superadmin' });
      const summary = await request(app)
        .get('/api/admin/monitoring/summary')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(summary.body.data.errors.frontendErrorsTotal).toBe(1);
      const alertMsg = summary.body.data.recentAlerts[0]?.message || '';
      expect(alertMsg).not.toContain(fakeJwt);
      expect(alertMsg).toContain('[REDACTED_JWT]');
    });

    it('masks production unexpected backend 500 stack traces and tracks apiErrorsTotal', async () => {
      const prevNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';
      process.env.CLIENT_URL = 'https://shop.example.com';
      try {
        const prodApp = createServerApp();
        prodApp.get('/api/test-monitoring-crash', (_req, _res, next) => {
          const err = new Error('Sensitive internal failure mongodb+srv://test-user:FAKE_TEST_PASSWORD@example.invalid/db');
          next(err);
        });
        attachFinalErrorHandler(prodApp);

        const crashRes = await request(prodApp)
          .get('/api/test-monitoring-crash')
          .set('X-Correlation-Id', 'corr-crash-test-01');
        expect(crashRes.status).toBe(500);
        expect(crashRes.body.success).toBe(false);
        expect(crashRes.body.stack).toBeUndefined();
        expect(crashRes.body.correlationId).toBe('corr-crash-test-01');
        expect(JSON.stringify(crashRes.body)).not.toContain('FAKE_TEST_PASSWORD');
        expect(mongoose.connection.readyState).toBe(1);
      } finally {
        process.env.NODE_ENV = prevNodeEnv;
      }
    });
  });
});
