import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import {
  capturedEmails,
  createTestBusiness,
  createTestUser,
  initBackendTestApp,
  resetBackendTestData,
  signUserAccessToken,
  teardownBackendTestApp,
} from './helpers/testHarness.js';

let app: Express;

describe('Backend Auth, JWT Verification, RBAC & Validation', () => {
  beforeAll(async () => {
    app = await initBackendTestApp('auth_rbac');
  });

  beforeEach(async () => {
    await resetBackendTestData();
  });

  afterAll(async () => {
    await teardownBackendTestApp();
  });

  describe('User Registration & Login', () => {
    it('registers a customer, sanitizes password, dispatches mocked email, and rejects duplicates', async () => {
      const registerRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Asha Mehta',
          email: 'asha.mehta@example.com',
          phone: '+91 98765 43210',
          password: 'Password123!',
          role: 'customer',
        });

      expect(registerRes.status).toBe(201);
      expect(registerRes.body.success).toBe(true);
      expect(registerRes.body.data.token).toBeTruthy();
      expect(registerRes.body.data.refreshToken).toBeTruthy();
      expect(registerRes.body.data.user.email).toBe('asha.mehta@example.com');
      expect(registerRes.body.data.user.role).toBe('customer');
      expect(registerRes.body.data.user.password).toBeUndefined();
      expect(capturedEmails.some(e => e.to === 'asha.mehta@example.com')).toBe(true);

      const dupRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Asha Duplicate',
          email: 'ASHA.MEHTA@example.com',
          password: 'Password123!',
          role: 'customer',
        });

      expect(dupRes.status).toBe(409);
      expect(dupRes.body.success).toBe(false);
    });

    it('rejects self-escalation roles and weak passwords on registration', async () => {
      const adminEscalationRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Escalation Attempt',
          email: 'escalate@example.com',
          password: 'Password123!',
          role: 'admin',
        });

      expect(adminEscalationRes.status).toBe(403);
      expect(adminEscalationRes.body.success).toBe(false);

      const weakPasswordRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Weak User',
          email: 'weak@example.com',
          password: 'short',
          role: 'customer',
        });

      expect(weakPasswordRes.status).toBe(400);
      expect(weakPasswordRes.body.success).toBe(false);
    });

    it('logs in registered users and rejects invalid credentials', async () => {
      const { user, plainPassword } = await createTestUser({
        email: 'login.user@example.com',
        role: 'customer',
      });

      const okRes = await request(app)
        .post('/api/auth/login')
        .send({ email: user.email, password: plainPassword });

      expect(okRes.status).toBe(200);
      expect(okRes.body.success).toBe(true);
      expect(okRes.body.data.token).toBeTruthy();
      expect(okRes.body.data.user.password).toBeUndefined();

      const badPassRes = await request(app)
        .post('/api/auth/login')
        .send({ email: user.email, password: 'WrongPassword99!' });

      expect(badPassRes.status).toBe(401);
      expect(badPassRes.body.success).toBe(false);

      const unknownRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'nobody@example.com', password: plainPassword });

      expect(unknownRes.status).toBe(401);
    });
  });

  describe('JWT Verification', () => {
    it('verifies valid access JWTs and rejects missing, tampered, expired, or refresh-typed tokens', async () => {
      const { user, token } = await createTestUser({ role: 'customer' });

      const meOk = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`);

      expect(meOk.status).toBe(200);
      expect(meOk.body.success).toBe(true);
      expect(meOk.body.data._id).toBe(String(user._id));

      const missingRes = await request(app).get('/api/auth/me');
      expect(missingRes.status).toBe(401);

      const tamperedToken = `${token.slice(0, -4)}zzzz`;
      const tamperedRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${tamperedToken}`);
      expect(tamperedRes.status).toBe(401);

      const wrongSecretToken = signUserAccessToken(String(user._id), {
        secret: 'completely_wrong_signing_secret_00000',
      });
      const wrongSecretRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${wrongSecretToken}`);
      expect(wrongSecretRes.status).toBe(401);

      const expiredToken = signUserAccessToken(String(user._id), { expiresIn: -10 });
      const expiredRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);

      const refreshTypedToken = signUserAccessToken(String(user._id), { type: 'refresh' });
      const refreshTypedRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${refreshTypedToken}`);
      expect(refreshTypedRes.status).toBe(401);
    });
  });

  describe('Role-Based Access Control (RBAC)', () => {
    it('enforces customer, merchant owner, admin, and superadmin permissions cleanly', async () => {
      const customer = await createTestUser({ role: 'customer' });
      const merchant = await createTestUser({ role: 'business_owner' });
      const admin = await createTestUser({ role: 'admin' });
      const superadmin = await createTestUser({ role: 'superadmin' });
      await createTestBusiness({ ownerId: String(merchant.user._id), status: 'active' });
      const pendingApplicant = await createTestUser({ role: 'business_owner' });
      const pendingBiz = await createTestBusiness({
        ownerId: String(pendingApplicant.user._id),
        status: 'pending',
      });

      // Customer blocked from merchant catalog & admin routes
      const custMerchantRes = await request(app)
        .get('/api/products/merchant')
        .set('Authorization', `Bearer ${customer.token}`);
      expect(custMerchantRes.status).toBe(403);

      const custAdminRes = await request(app)
        .get('/api/admin/analytics')
        .set('Authorization', `Bearer ${customer.token}`);
      expect(custAdminRes.status).toBe(403);

      // Business owner can access merchant endpoints, blocked from admin analytics
      const merchOkRes = await request(app)
        .get('/api/products/merchant')
        .set('Authorization', `Bearer ${merchant.token}`);
      expect(merchOkRes.status).toBe(200);

      const merchAdminRes = await request(app)
        .get('/api/admin/analytics')
        .set('Authorization', `Bearer ${merchant.token}`);
      expect(merchAdminRes.status).toBe(403);

      // Standard admin can view admin analytics but cannot hit SuperAdmin-only endpoints
      const adminAnalyticsRes = await request(app)
        .get('/api/admin/analytics')
        .set('Authorization', `Bearer ${admin.token}`);
      expect(adminAnalyticsRes.status).toBe(200);

      const adminSuperRes = await request(app)
        .get('/api/admin/superadmin/overview')
        .set('Authorization', `Bearer ${admin.token}`);
      expect(adminSuperRes.status).toBe(403);

      // SuperAdmin accesses SuperAdmin overview & approves merchant business
      const superOverviewRes = await request(app)
        .get('/api/admin/superadmin/overview')
        .set('Authorization', `Bearer ${superadmin.token}`);
      expect(superOverviewRes.status).toBe(200);
      expect(superOverviewRes.body.success).toBe(true);

      const approveRes = await request(app)
        .post(`/api/admin/superadmin/businesses/${pendingBiz._id}/approve`)
        .set('Authorization', `Bearer ${superadmin.token}`)
        .send({ reason: 'Documents verified in automated test' });
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.data.business.status).toBe('active');
    });
  });

  describe('Input Validation & Error Handling', () => {
    it('blocks NoSQL operator injection, rejects unknown schema keys, and handles malformed JSON gracefully', async () => {
      const noSqlRes = await request(app)
        .post('/api/auth/login')
        .send({ email: { $ne: null }, password: 'Password123!' });
      expect(noSqlRes.status).toBe(400);
      expect(noSqlRes.body.success).toBe(false);

      const extraKeysRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Valid Name',
          email: 'extra.keys@example.com',
          password: 'Password123!',
          unexpectedPrivilegeFlag: true,
        });
      expect(extraKeysRes.status).toBe(400);
      expect(extraKeysRes.body.success).toBe(false);

      const malformedJsonRes = await request(app)
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email":"broken@example.com",');
      expect(malformedJsonRes.status).toBe(400);
      expect(malformedJsonRes.body.success).toBe(false);
    });
  });

  describe('Legal Policy Consent Recording', () => {
    it('rejects explicit acceptedPolicies=false, records versions/timestamps on true, and preserves non-accepted state for existing users', async () => {
      const declinedRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Declining User',
          email: 'declined.consent@example.com',
          password: 'Password123!',
          acceptedPolicies: false,
        });
      expect(declinedRes.status).toBe(400);
      expect(declinedRes.body.code).toBe('POLICIES_NOT_ACCEPTED');

      const acceptedRes = await request(app)
        .post('/api/auth/register')
        .send({
          name: 'Consented User',
          email: 'consented.user@example.com',
          password: 'Password123!',
          acceptedPolicies: true,
          acceptedTermsVersion: '2026-12-10-v1',
          acceptedPrivacyVersion: '2026-12-10-v1',
        });
      expect(acceptedRes.status).toBe(201);
      expect(acceptedRes.body.data.user.legalConsent.termsAccepted).toBe(true);
      expect(acceptedRes.body.data.user.legalConsent.privacyAccepted).toBe(true);
      expect(acceptedRes.body.data.user.legalConsent.termsVersion).toBe('2026-12-10-v1');
      expect(acceptedRes.body.data.user.legalConsent.acceptedAt).toBeTruthy();

      // Existing user without consent must NOT be auto-marked as accepted
      const { token: legacyToken } = await createTestUser({ email: 'legacy.policy@example.com' });
      const meBefore = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${legacyToken}`);
      expect(meBefore.status).toBe(200);
      expect(meBefore.body.data.legalConsent?.termsAccepted).toBeFalsy();

      const partialAccept = await request(app)
        .post('/api/auth/accept-policies')
        .set('Authorization', `Bearer ${legacyToken}`)
        .send({ acceptedTerms: true, acceptedPrivacy: false });
      expect(partialAccept.status).toBe(400);

      const confirmAccept = await request(app)
        .post('/api/auth/accept-policies')
        .set('Authorization', `Bearer ${legacyToken}`)
        .send({ acceptedTerms: true, acceptedPrivacy: true });
      expect(confirmAccept.status).toBe(200);
      expect(confirmAccept.body.data.legalConsent.termsAccepted).toBe(true);
      expect(confirmAccept.body.data.legalConsent.privacyAccepted).toBe(true);
      expect(confirmAccept.body.data.legalConsent.acceptedAt).toBeTruthy();
    });
  });
});
