import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import mongoose from 'mongoose';

dotenv.config();

import { RefreshToken, User, connectMongo } from '../db/db.js';
import authRoutes, { clearPasswordResetRateLimitsForTesting } from '../routes/auth.routes.js';
import {
  EmailSendPayload,
  getConfiguredFrontendUrl,
  isEmailProviderConfigured,
  setEmailTransportForTesting,
} from '../services/email.service.js';
import { validatePasswordMatch } from '../../src/pages/ResetPasswordPage.js';

async function runPasswordResetTests() {
  const runId = `test-reset-${Date.now()}`;
  const createdUserIds: string[] = [];
  let server: http.Server | null = null;
  const originalFrontendUrl = process.env.FRONTEND_URL;

  try {
    await connectMongo();
    await RefreshToken.init();
    clearPasswordResetRateLimitsForTesting();
    process.env.FRONTEND_URL = 'https://localhub.example.test';

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);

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

    const liveProviderConfigured = isEmailProviderConfigured();
    console.log(`[Info] Live email provider configured in environment: ${liveProviderConfigured}`);

    const email = `${runId}-user@example.com`;
    const oldPassword = 'OldResetPass123!';
    const newPassword = 'NewResetPass456!';

    // 17. Existing registration & login baseline works
    const reg = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Reset Test User',
      email,
      password: oldPassword,
      role: 'customer',
    });
    assert.equal(reg.status, 201);
    const userId = String(reg.body.data.user._id);
    const oldAccessToken = reg.body.data.token as string;
    const oldRefreshToken = reg.body.data.refreshToken as string;

    // 1, 2, 3, 13, 16 (delivery success): Forgot-password with injected test transport
    let capturedEmail: EmailSendPayload | null = null;
    let extractedRawToken = '';

    setEmailTransportForTesting(async payload => {
      capturedEmail = payload;
      const match = payload.text.match(/token=([a-f0-9]{64})/i);
      if (match) extractedRawToken = match[1];
      return { sent: true, configured: true, provider: 'custom' };
    });

    const registeredForgot = await requestJson('/auth/forgot-password', 'POST', undefined, {
      email: `  ${email.toUpperCase()}  `,
    });
    const unregisteredForgot = await requestJson('/auth/forgot-password', 'POST', undefined, {
      email: `${runId}-missing@example.com`,
    });

    assert.equal(registeredForgot.status, 200);
    assert.equal(unregisteredForgot.status, 200);
    assert.equal(registeredForgot.body.success, true);
    assert.equal(unregisteredForgot.body.success, true);
    assert.equal(registeredForgot.body.message, unregisteredForgot.body.message);
    assert.equal(JSON.stringify(registeredForgot.body).includes(extractedRawToken), false);

    const deliveredEmail = capturedEmail as EmailSendPayload | null;
    assert.ok(deliveredEmail, 'Mock email transport should have received password reset email');
    assert.equal(deliveredEmail.to, email);
    assert.ok(deliveredEmail.html.includes(`${getConfiguredFrontendUrl()}/reset-password?token=`));
    assert.match(extractedRawToken, /^[a-f0-9]{64}$/);
    console.log('PASS [1, 2, 3]: Registered & unregistered forgot-password return identical generic response with normalized lookup');

    // 13. Reset token is stored hashed, never plaintext, and hidden from default projections
    const hiddenCheck = await User.findById(userId);
    assert.equal((hiddenCheck as any)?.passwordResetTokenHash, undefined);
    const storedWithReset = await User.findById(userId).select('+passwordResetTokenHash +passwordResetExpiresAt');
    assert.ok(storedWithReset?.passwordResetTokenHash);
    assert.notEqual(storedWithReset!.passwordResetTokenHash, extractedRawToken);
    const expectedHash = crypto.createHash('sha256').update(extractedRawToken).digest('hex');
    assert.equal(storedWithReset!.passwordResetTokenHash, expectedHash);
    console.log('PASS [13]: Reset token is SHA-256 hashed in DB and excluded from default queries');

    // 16b. Email delivery failure handling does not leak account existence or break API
    setEmailTransportForTesting(async () => {
      throw new Error('Simulated SMTP outage');
    });
    const failureHandledRes = await requestJson('/auth/forgot-password', 'POST', undefined, {
      email,
    });
    assert.equal(failureHandledRes.status, 200);
    assert.equal(failureHandledRes.body.message, unregisteredForgot.body.message);
    // Re-read newly generated token after second request
    const refreshedRecord = await User.findById(userId).select('+passwordResetTokenHash');
    assert.ok(refreshedRecord?.passwordResetTokenHash);
    setEmailTransportForTesting(async payload => {
      capturedEmail = payload;
      const match = payload.text.match(/token=([a-f0-9]{64})/i);
      if (match) extractedRawToken = match[1];
      return { sent: true, configured: true, provider: 'custom' };
    });
    await requestJson('/auth/forgot-password', 'POST', undefined, { email });
    console.log('PASS [16]: Email delivery template (configured URL) & graceful provider failure handling verified (mocked transport)');

    // 5. Invalid reset tokens rejected
    const malformedReset = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: 'not-a-valid-token',
      password: newPassword,
    });
    assert.equal(malformedReset.status, 400);

    const wrongHexToken = crypto.randomBytes(32).toString('hex');
    const wrongReset = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: wrongHexToken,
      password: newPassword,
    });
    assert.equal(wrongReset.status, 400);
    console.log('PASS [5]: Malformed and non-existent reset tokens rejected (400)');

    // 8 & 9. Weak password and mismatch validation rejected
    const weakReset = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: extractedRawToken,
      password: 'short',
      confirmPassword: 'short',
    });
    assert.equal(weakReset.status, 400);

    const mismatchBackend = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: extractedRawToken,
      password: newPassword,
      confirmPassword: 'DifferentPassword123!',
    });
    assert.equal(mismatchBackend.status, 400);
    assert.equal(validatePasswordMatch(newPassword, 'DifferentPassword123!'), 'Passwords do not match.');
    assert.equal(validatePasswordMatch(newPassword, newPassword), null);
    console.log('PASS [8 & 9]: Weak password & password confirmation mismatch rejected on frontend & backend');

    // 6. Expired reset token rejected
    await User.findByIdAndUpdate(userId, {
      $set: { passwordResetExpiresAt: new Date(Date.now() - 60 * 1000) },
    });
    const expiredReset = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: extractedRawToken,
      password: newPassword,
    });
    assert.equal(expiredReset.status, 400);
    console.log('PASS [6]: Expired reset token rejected (400)');

    // Restore valid expiry for real reset test
    await User.findByIdAndUpdate(userId, {
      $set: { passwordResetExpiresAt: new Date(Date.now() + 15 * 60 * 1000) },
    });

    // 4, 10, 14. Valid reset token succeeds, clears token, revokes sessions
    const successReset = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: extractedRawToken,
      password: newPassword,
      confirmPassword: newPassword,
    });
    assert.equal(successReset.status, 200);
    assert.equal(successReset.body.success, true);

    const afterResetUser = await User.findById(userId).select('+passwordResetTokenHash +passwordResetExpiresAt');
    assert.equal(afterResetUser?.passwordResetTokenHash, null);
    assert.equal(afterResetUser?.passwordResetExpiresAt, null);
    assert.equal(Number(afterResetUser?.tokenVersion), 1);

    // Prior access token & refresh token must now be invalid
    const staleAccessCheck = await requestJson('/auth/me', 'GET', oldAccessToken);
    assert.equal(staleAccessCheck.status, 401);
    const staleRefreshCheck = await requestJson('/auth/refresh', 'POST', undefined, {
      refreshToken: oldRefreshToken,
    });
    assert.equal(staleRefreshCheck.status, 401);
    console.log('PASS [4, 10, 14]: Valid reset succeeds, clears token, bumps tokenVersion & revokes refresh sessions');

    // 7. Reuse of already-used token rejected
    const reuseReset = await requestJson('/auth/reset-password', 'POST', undefined, {
      token: extractedRawToken,
      password: 'AnotherPassword789!',
    });
    assert.equal(reuseReset.status, 400);
    console.log('PASS [7]: Single-use reset token cannot be reused (400)');

    // 11 & 12. Old password fails, new password succeeds
    const oldLogin = await requestJson('/auth/login', 'POST', undefined, {
      email,
      password: oldPassword,
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await requestJson('/auth/login', 'POST', undefined, {
      email,
      password: newPassword,
    });
    assert.equal(newLogin.status, 200);
    const freshMe = await requestJson('/auth/me', 'GET', newLogin.body.data.token);
    assert.equal(freshMe.status, 200);
    assert.equal(freshMe.body.data.email, email);
    console.log('PASS [11, 12, 17]: Old password rejected (401), new password authenticates cleanly (200)');

    // 15. Rate limiting on repeated forgot-password requests
    clearPasswordResetRateLimitsForTesting();
    for (let i = 0; i < 5; i++) {
      const okRes = await requestJson('/auth/forgot-password', 'POST', undefined, {
        email: `${runId}-ratelimit-${i}@example.com`,
      });
      assert.equal(okRes.status, 200);
    }
    const rateLimitedRes = await requestJson('/auth/forgot-password', 'POST', undefined, {
      email: `${runId}-ratelimit-extra@example.com`,
    });
    assert.equal(rateLimitedRes.status, 429);
    console.log('PASS [15]: Rate limiting blocks excessive forgot-password bursts (429)');

    console.log('\nALL PASSWORD RECOVERY TESTS PASSED');
  } finally {
    setEmailTransportForTesting(null);
    clearPasswordResetRateLimitsForTesting();
    if (originalFrontendUrl === undefined) {
      delete process.env.FRONTEND_URL;
    } else {
      process.env.FRONTEND_URL = originalFrontendUrl;
    }
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdUserIds.length ? RefreshToken.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? User.deleteMany({ _id: { $in: createdUserIds } }) : Promise.resolve(),
    ]);
    await mongoose.disconnect().catch(() => {});
  }
}

runPasswordResetTests().catch(err => {
  console.error('PASSWORD RESET TEST FAILED:', err);
  process.exitCode = 1;
});
