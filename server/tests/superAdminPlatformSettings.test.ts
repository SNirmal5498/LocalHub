import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Category,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import reviewRoutes from '../routes/review.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import { getPublicPlatformSettings } from '../services/superAdminPlatformSettings.service.js';
import {
  auditRequestContextStorage,
  generateCorrelationId,
} from '../utils/auditContext.js';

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

async function runSuperAdminPlatformSettingsTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_settings_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  const originalEnv = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    PASSWORD_RESET_EXPIRES_MINUTES: process.env.PASSWORD_RESET_EXPIRES_MINUTES,
  };

  try {
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.PASSWORD_RESET_EXPIRES_MINUTES;
    setEmailTransportForTesting(null);

    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      PlatformSetting.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.get('/api/platform/public-settings', async (_req, res) => {
      try {
        const data = await getPublicPlatformSettings();
        return res.json({ success: true, data });
      } catch (err: any) {
        return res.status(500).json({ success: false, message: err?.message });
      }
    });
    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/reviews', reviewRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/admin', adminRoutes);

    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
      token?: string,
      body?: Record<string, any>
    ) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, body: json };
    };

    const passwordHash = await bcrypt.hash('TestPass#123', 10);
    const [customerUser, merchantUser, adminUser, superAdminUser] = await Promise.all([
      User.create({
        name: 'Settings Customer',
        email: `cust_set_${runId}@example.com`,
        phone: '+91 9876543210',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      }),
      User.create({
        name: 'Settings Merchant',
        email: `merch_set_${runId}@example.com`,
        phone: '+91 9876543211',
        password: passwordHash,
        role: 'business_owner',
        status: 'active',
      }),
      User.create({
        name: 'Standard Admin',
        email: `admin_set_${runId}@example.com`,
        phone: '+91 9876543212',
        password: passwordHash,
        role: 'admin',
        status: 'active',
      }),
      User.create({
        name: 'Root SuperAdmin',
        email: `super_set_${runId}@example.com`,
        phone: '+91 9876543213',
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
      }),
    ]);

    const signToken = (u: any) =>
      jwt.sign({ id: String(u._id), type: 'access', tokenVersion: 0 }, getJwtSecret(), {
        algorithm: 'HS256',
        expiresIn: '15m',
      });

    const custToken = signToken(customerUser);
    const merchToken = signToken(merchantUser);
    const adminToken = signToken(adminUser);
    const superToken = signToken(superAdminUser);

    const activeStore = await Business.create({
      owner: String(merchantUser._id),
      name: 'Existing Artisan Store',
      slug: `existing-artisan-${runId}`,
      category: 'Food & Bakery',
      phone: '+91 9876543299',
      email: `store_${runId}@example.com`,
      address: '12 MG Road',
      city: 'Bengaluru',
      status: 'active',
      deliveryAvailable: true,
      pickupAvailable: true,
    });

    const sampleProduct = await Product.create({
      business: String(activeStore._id),
      name: 'Masala Chai Blend',
      price: 250,
      category: 'Food & Bakery',
      inStock: true,
      stock: 20,
      status: 'active',
    });

    const historicalOrder = await Order.create({
      orderNumber: `ORD-HIST-${runId}`,
      customer: String(customerUser._id),
      customerName: customerUser.name,
      business: String(activeStore._id),
      businessName: activeStore.name,
      items: [
        {
          product: String(sampleProduct._id),
          name: sampleProduct.name,
          quantity: 4,
          price: 250,
          subtotal: 1000,
        },
      ],
      subtotal: 1000,
      totalAmount: 1000,
      deliveryType: 'pickup',
      paymentMethod: 'cod',
      paymentStatus: 'paid',
      status: 'completed',
      pricingSnapshot: {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: 5,
        commissionSource: 'platform_default',
        commissionBasis: 'order_total',
        commissionBaseAmount: 1000,
        platformCommissionAmount: 50,
        commissionCurrency: 'INR',
        commissionRoundingMode: 'half_up',
        taxAmount: 0,
        taxConfigured: false,
        taxRatePercent: null,
        subtotal: 1000,
        discountTotal: 0,
        deliveryCharge: 0,
        finalTotal: 1000,
        currency: 'INR',
      },
    });

    // 1. Strict SuperAdmin-only RBAC authorization enforcement
    const unauthRes = await requestJson('/admin/superadmin/settings', 'GET');
    assert.equal(unauthRes.status, 401);

    for (const deniedToken of [custToken, merchToken, adminToken]) {
      const g = await requestJson('/admin/superadmin/settings', 'GET', deniedToken);
      assert.equal(g.status, 403);
      const u = await requestJson('/admin/superadmin/settings/general', 'PUT', deniedToken, {
        platformName: 'TamperedHub',
      });
      assert.equal(u.status, 403);
      const r = await requestJson('/admin/superadmin/settings/reset', 'POST', deniedToken, {
        section: 'general',
      });
      assert.equal(r.status, 403);
      const t = await requestJson('/admin/superadmin/settings/test-email', 'POST', deniedToken, {
        recipientEmail: 'hacker@example.com',
      });
      assert.equal(t.status, 403);
    }

    // 2. SuperAdmin load & public non-sensitive settings check
    const initialOverview = await requestJson('/admin/superadmin/settings', 'GET', superToken);
    assert.equal(initialOverview.status, 200);
    assert.equal(initialOverview.body.data.settings.generalConfig.platformName, 'LocalHub');
    assert.equal(initialOverview.body.data.settings.generalConfig.defaultCurrency, 'INR');
    assert.equal(initialOverview.body.data.integrations.notifications.sms.status, 'not_configured');
    assert.equal(
      initialOverview.body.data.integrations.notifications.whatsapp.status,
      'not_configured'
    );
    assert.equal(initialOverview.body.data.integrations.notifications.email.configured, false);

    // Ensure no JWT secret or sensitive credentials appear in securityPosture or public endpoint
    const rawOverviewStr = JSON.stringify(initialOverview.body);
    assert.ok(!rawOverviewStr.includes(getJwtSecret()), 'JWT secret must never appear in API payload');

    const publicRes = await requestJson('/platform/public-settings', 'GET');
    assert.equal(publicRes.status, 200);
    assert.equal(publicRes.body.data.platformName, 'LocalHub');
    assert.equal(publicRes.body.data.defaultCurrency, 'INR');
    assert.equal(publicRes.body.data.currencySymbol, '₹');
    assert.equal(publicRes.body.data.securityConfig, undefined);
    assert.equal(publicRes.body.data.commissionDefaults, undefined);

    // 3. Mass assignment, unknown section, delivery anti-duplication, and INR currency lock
    const massAssignRes = await requestJson('/admin/superadmin/settings/general', 'PUT', superToken, {
      platformName: 'ValidHub',
      jwtSecret: 'spoofed-secret',
    });
    assert.equal(massAssignRes.status, 400);
    assert.equal(massAssignRes.body.code, 'MASS_ASSIGNMENT_REJECTED');

    const patchBlocked = await requestJson('/admin/superadmin/settings', 'PATCH', superToken, {
      maintenanceMode: true,
    });
    assert.equal(patchBlocked.status, 400);
    assert.equal(patchBlocked.body.code, 'SECTION_ENDPOINT_REQUIRED');

    const deliveryDupBlocked = await requestJson(
      '/admin/superadmin/settings/delivery',
      'PUT',
      superToken,
      { defaultDeliveryCharge: 25 }
    );
    assert.equal(deliveryDupBlocked.status, 400);
    assert.equal(deliveryDupBlocked.body.code, 'USE_DELIVERY_SETTINGS_MODULE');

    const usdReject = await requestJson('/admin/superadmin/settings/general', 'PUT', superToken, {
      defaultCurrency: 'USD',
    });
    assert.equal(usdReject.status, 400);
    assert.equal(usdReject.body.code, 'CURRENCY_LOCKED');

    const badTzReject = await requestJson('/admin/superadmin/settings/general', 'PUT', superToken, {
      defaultTimezone: 'Mars/Olympus',
    });
    assert.equal(badTzReject.status, 400);
    assert.equal(badTzReject.body.code, 'INVALID_TIMEZONE');

    const xssLogoReject = await requestJson('/admin/superadmin/settings/general', 'PUT', superToken, {
      platformLogo: 'javascript:alert(1)',
    });
    assert.equal(xssLogoReject.status, 400);
    assert.equal(xssLogoReject.body.code, 'INVALID_LOGO_URL');

    // 4. Valid General update + public sync + optimistic concurrency conflict
    const initialVersion = initialOverview.body.data.settings.settingsVersion;
    const generalSave = await requestJson('/admin/superadmin/settings/general', 'PUT', superToken, {
      platformName: 'LocalHub India',
      supportEmail: 'help@localhub.in',
      supportPhone: '+91 80 4000 1234',
      publicWebsiteUrl: 'https://localhub.in',
      defaultTimezone: 'Asia/Kolkata',
      dateFormat: 'YYYY-MM-DD',
      timeFormat: '24h',
      defaultCurrency: 'INR',
      reason: 'Brand localization',
      expectedVersion: initialVersion,
    });
    assert.equal(generalSave.status, 200);
    assert.equal(generalSave.body.data.settings.generalConfig.platformName, 'LocalHub India');
    assert.equal(generalSave.body.data.settings.supportEmail, 'help@localhub.in');
    assert.equal(generalSave.body.data.settings.settingsVersion, initialVersion + 1);

    // Stale expectedVersion should return 409 conflict cleanly
    const staleWrite = await requestJson('/admin/superadmin/settings/general', 'PUT', superToken, {
      platformName: 'Stale Overwrite',
      expectedVersion: initialVersion,
    });
    assert.equal(staleWrite.status, 409);
    assert.equal(staleWrite.body.code, 'SETTINGS_VERSION_CONFLICT');

    const publicAfterSave = await requestJson('/platform/public-settings', 'GET');
    assert.equal(publicAfterSave.status, 200);
    assert.equal(publicAfterSave.body.data.platformName, 'LocalHub India');
    assert.equal(publicAfterSave.body.data.supportEmail, 'help@localhub.in');
    assert.equal(publicAfterSave.body.data.supportPhone, '+91 80 4000 1234');

    // 5. Marketplace controls live backend enforcement
    // Pause customer registration only
    const pauseCustReg = await requestJson(
      '/admin/superadmin/settings/marketplace',
      'PUT',
      superToken,
      {
        allowCustomerRegistrations: false,
        allowMerchantRegistrations: true,
        reason: 'Temporarily pause customer onboarding',
      }
    );
    assert.equal(pauseCustReg.status, 200);

    const custRegBlocked = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Blocked Customer',
      email: `blk_cust_${runId}@example.com`,
      password: 'Password#123',
      role: 'customer',
    });
    assert.equal(custRegBlocked.status, 403);
    assert.equal(custRegBlocked.body.code, 'CUSTOMER_REGISTRATIONS_DISABLED');

    const merchRegAllowed = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Allowed Merchant',
      email: `ok_merch_${runId}@example.com`,
      phone: '+91 9876500001',
      password: 'Password#123',
      role: 'business_owner',
    });
    assert.equal(merchRegAllowed.status, 201);

    // Re-enable customer registration, pause new business listings
    const pauseListings = await requestJson(
      '/admin/superadmin/settings/marketplace',
      'PUT',
      superToken,
      {
        allowCustomerRegistrations: true,
        allowNewBusinessListings: false,
        reason: 'Pause new store applications',
      }
    );
    assert.equal(pauseListings.status, 200);

    const createBizBlocked = await requestJson('/businesses', 'POST', merchToken, {
      name: 'Paused Bakery',
      category: 'Food & Bakery',
      phone: '+91 9876511111',
      address: '100 Church St',
      city: 'Bengaluru',
    });
    assert.equal(createBizBlocked.status, 403);
    assert.equal(createBizBlocked.body.code, 'BUSINESS_LISTINGS_DISABLED');

    // Enable listings with manual approval OFF -> verified merchant branch auto-activates, customer stays pending
    const autoApproveMerch = await requestJson(
      '/admin/superadmin/settings/marketplace',
      'PUT',
      superToken,
      {
        allowNewBusinessListings: true,
        requireManualBusinessApproval: false,
      }
    );
    assert.equal(autoApproveMerch.status, 200);

    const merchSecondStore = await requestJson('/businesses', 'POST', merchToken, {
      name: 'Second Merchant Branch',
      category: 'Food & Bakery',
      phone: '+91 9876511122',
      address: '101 Church St',
      city: 'Bengaluru',
    });
    assert.equal(merchSecondStore.status, 201);
    assert.equal(merchSecondStore.body.data.status, 'active');

    const custStoreApp = await requestJson('/businesses', 'POST', custToken, {
      name: 'Customer Unverified App',
      category: 'Food & Bakery',
      phone: '+91 9876511133',
      address: '102 Church St',
      city: 'Bengaluru',
    });
    assert.equal(custStoreApp.status, 201);
    assert.equal(custStoreApp.body.data.status, 'pending');

    // Toggle review controls off & verify POST /api/reviews enforces them
    const disableReviews = await requestJson(
      '/admin/superadmin/settings/marketplace',
      'PUT',
      superToken,
      {
        allowProductReviews: false,
        allowCustomerReviews: false,
        requireManualBusinessApproval: true,
      }
    );
    assert.equal(disableReviews.status, 200);

    const blockedProdReview = await requestJson('/reviews', 'POST', custToken, {
      productId: String(sampleProduct._id),
      rating: 5,
      comment: 'Great chai!',
    });
    assert.equal(blockedProdReview.status, 403);
    assert.equal(blockedProdReview.body.code, 'PRODUCT_REVIEWS_DISABLED');

    const blockedStoreReview = await requestJson('/reviews', 'POST', custToken, {
      businessId: String(activeStore._id),
      rating: 5,
      comment: 'Lovely shop!',
    });
    assert.equal(blockedStoreReview.status, 403);
    assert.equal(blockedStoreReview.body.code, 'CUSTOMER_REVIEWS_DISABLED');

    // Maintenance mode blocks customer order placement while keeping SuperAdmin recovery intact
    const maintOn = await requestJson('/admin/superadmin/settings/marketplace', 'PUT', superToken, {
      maintenanceMode: true,
      reason: 'Holiday pause check',
    });
    assert.equal(maintOn.status, 200);

    const blockedOrder = await requestJson('/orders', 'POST', custToken, {
      businessId: String(activeStore._id),
      items: [{ product: String(sampleProduct._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'cod',
    });
    assert.equal(blockedOrder.status, 503);
    assert.equal(blockedOrder.body.code, 'MAINTENANCE_MODE');

    // SuperAdmin can still access settings and turn maintenance OFF cleanly
    const maintOff = await requestJson('/admin/superadmin/settings/marketplace', 'PUT', superToken, {
      maintenanceMode: false,
      allowProductReviews: true,
      allowCustomerReviews: true,
    });
    assert.equal(maintOff.status, 200);

    // 6. Commission & Financial Defaults + Historical Snapshot Integrity + Delivery Sync
    const badCurrencyFin = await requestJson(
      '/admin/superadmin/settings/commission_financial',
      'PUT',
      superToken,
      {
        defaultCommissionRate: 12,
        commissionCurrency: 'EUR',
      }
    );
    assert.equal(badCurrencyFin.status, 400);
    assert.equal(badCurrencyFin.body.code, 'CURRENCY_LOCKED');

    const saveCommissionFin = await requestJson(
      '/admin/superadmin/settings/commission_financial',
      'PUT',
      superToken,
      {
        commissionEnabled: true,
        defaultCommissionRate: 12,
        commissionBasis: 'product_subtotal_after_discount',
        commissionRoundingMode: 'half_up',
        commissionRefundPolicy: 'proportional_reversal',
        reason: 'Updated global default commission',
      }
    );
    assert.equal(saveCommissionFin.status, 200);
    assert.equal(saveCommissionFin.body.data.settings.commissionDefaults.defaultCommissionRate, 12);
    assert.equal(
      saveCommissionFin.body.data.settings.commissionDefaults.taxConfiguration.taxConfigured,
      false
    );

    // Historical order commission snapshot remains untouched!
    const histReloaded = await Order.findById(historicalOrder._id).lean();
    assert.equal(histReloaded?.pricingSnapshot?.commissionRatePercent, 5);
    assert.equal(histReloaded?.pricingSnapshot?.platformCommissionAmount, 50);

    // Update Delivery Settings via Delivery module & confirm Settings overview stays live-synced without duplication
    const delivSave = await requestJson('/admin/superadmin/delivery/settings', 'PUT', superToken, {
      defaultDeliveryCharge: 45,
      freeDeliveryThreshold: 600,
    });
    assert.equal(delivSave.status, 200);
    const afterDelivOverview = await requestJson('/admin/superadmin/settings', 'GET', superToken);
    assert.equal(
      afterDelivOverview.body.data.settings.deliveryDefaultsSummary.defaultDeliveryCharge,
      45
    );
    assert.equal(
      afterDelivOverview.body.data.settings.deliveryDefaultsSummary.freeDeliveryThreshold,
      600
    );

    // 7. Notifications honesty + SMS/WhatsApp unconfigured rejection + Test Email action
    const smsEnableBlocked = await requestJson(
      '/admin/superadmin/settings/notifications',
      'PUT',
      superToken,
      { smsEnabled: true }
    );
    assert.equal(smsEnableBlocked.status, 400);
    assert.equal(smsEnableBlocked.body.code, 'PROVIDER_NOT_CONFIGURED');

    const unconfiguredEmailTest = await requestJson(
      '/admin/superadmin/settings/test-email',
      'POST',
      superToken,
      { recipientEmail: superAdminUser.email }
    );
    assert.equal(unconfiguredEmailTest.status, 400);
    assert.equal(unconfiguredEmailTest.body.code, 'EMAIL_PROVIDER_NOT_CONFIGURED');

    const capturedEmails: Array<{ to: string; subject: string; text: string }> = [];
    setEmailTransportForTesting(async payload => {
      capturedEmails.push({ to: payload.to, subject: payload.subject, text: payload.text });
      return { sent: true, configured: true, provider: 'custom' };
    });

    const sentTestEmail = await requestJson(
      '/admin/superadmin/settings/test-email',
      'POST',
      superToken,
      { recipientEmail: 'verify-ops@localhub.in' }
    );
    assert.equal(sentTestEmail.status, 200);
    assert.equal(capturedEmails.length, 1);
    assert.equal(capturedEmails[0].to, 'verify-ops@localhub.in');
    assert.ok(capturedEmails[0].subject.includes('LocalHub India'));

    const disableEmail = await requestJson(
      '/admin/superadmin/settings/notifications',
      'PUT',
      superToken,
      { emailEnabled: false }
    );
    assert.equal(disableEmail.status, 200);
    const disabledTestEmail = await requestJson(
      '/admin/superadmin/settings/test-email',
      'POST',
      superToken,
      { recipientEmail: 'verify-ops@localhub.in' }
    );
    assert.equal(disabledTestEmail.status, 400);
    assert.equal(disabledTestEmail.body.code, 'EMAIL_CHANNEL_DISABLED');

    // 8. Security policy validation + registration enforcement + audit history + reset to defaults
    const weakMinReject = await requestJson('/admin/superadmin/settings/security', 'PUT', superToken, {
      minPasswordLength: 4,
    });
    assert.equal(weakMinReject.status, 400);
    assert.equal(weakMinReject.body.code, 'INVALID_PASSWORD_LENGTH');

    const secSave = await requestJson('/admin/superadmin/settings/security', 'PUT', superToken, {
      minPasswordLength: 10,
      requireUppercaseInPassword: true,
      passwordResetExpiryMinutes: 45,
      reason: 'Strengthen password policy',
    });
    assert.equal(secSave.status, 200);
    assert.equal(secSave.body.data.settings.securityConfig.minPasswordLength, 10);
    assert.equal(secSave.body.data.settings.securityConfig.requireUppercaseInPassword, true);

    const shortPwReg = await requestJson('/auth/register', 'POST', undefined, {
      name: 'ShortPw User',
      email: `shortpw_${runId}@example.com`,
      password: 'Pass#1234',
    });
    assert.equal(shortPwReg.status, 400);

    const noUpperReg = await requestJson('/auth/register', 'POST', undefined, {
      name: 'NoUpper User',
      email: `noupper_${runId}@example.com`,
      password: 'lowercase#123',
    });
    assert.equal(noUpperReg.status, 400);

    const strongPwReg = await requestJson('/auth/register', 'POST', undefined, {
      name: 'StrongPw User',
      email: `strongpw_${runId}@example.com`,
      password: 'StrongPass#123',
    });
    assert.equal(strongPwReg.status, 201);

    // Reset General section back to safe defaults & verify AuditLog entries
    const resetRes = await requestJson('/admin/superadmin/settings/reset', 'POST', superToken, {
      section: 'general',
      reason: 'Restore LocalHub defaults cleanly',
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.body.data.settings.generalConfig.platformName, 'LocalHub');
    assert.equal(resetRes.body.data.settings.supportEmail, 'support@localhub.platform');

    const auditEntries = await AuditLog.find({ targetType: 'platform_setting' })
      .sort({ createdAt: -1 })
      .lean();
    assert.ok(auditEntries.length >= 6, 'Expected detailed audit trail for platform settings updates');
    const resetAudit = auditEntries.find(e => e.action === 'platform_setting.reset_to_defaults');
    assert.ok(resetAudit, 'Expected platform_setting.reset_to_defaults audit log');
    assert.equal((resetAudit as any).previousValue?.platformName, 'LocalHub India');
    assert.equal((resetAudit as any).newValue?.platformName, 'LocalHub');
    assert.ok((resetAudit as any).correlationId, 'Expected correlationId on audit record');

    console.log('ALL SUPERADMIN PLATFORM SETTINGS TESTS PASSED!');
  } finally {
    setEmailTransportForTesting(null);
    if (originalEnv.RESEND_API_KEY !== undefined) process.env.RESEND_API_KEY = originalEnv.RESEND_API_KEY;
    else delete process.env.RESEND_API_KEY;
    if (originalEnv.SMTP_HOST !== undefined) process.env.SMTP_HOST = originalEnv.SMTP_HOST;
    else delete process.env.SMTP_HOST;
    if (originalEnv.SMTP_USER !== undefined) process.env.SMTP_USER = originalEnv.SMTP_USER;
    else delete process.env.SMTP_USER;
    if (originalEnv.SMTP_PASS !== undefined) process.env.SMTP_PASS = originalEnv.SMTP_PASS;
    else delete process.env.SMTP_PASS;
    if (originalEnv.PASSWORD_RESET_EXPIRES_MINUTES !== undefined) {
      process.env.PASSWORD_RESET_EXPIRES_MINUTES = originalEnv.PASSWORD_RESET_EXPIRES_MINUTES;
    } else {
      delete process.env.PASSWORD_RESET_EXPIRES_MINUTES;
    }

    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect();
    }
  }
}

runSuperAdminPlatformSettingsTests().catch(err => {
  console.error('SUPERADMIN PLATFORM SETTINGS TEST FAILED:', err);
  process.exit(1);
});
