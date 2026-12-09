import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
  MessagingDeliveryLog,
  Notification,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import notificationRoutes from '../routes/notification.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import { maskPhoneForLog, normalizeAndValidateE164Phone } from '../services/messaging/phoneUtils.js';
import {
  getSmsProviderStatusSummary,
  isSmsProviderConfigured,
  setSmsTransportForTesting,
  SmsSendPayload,
} from '../services/messaging/sms.adapter.js';
import {
  getWhatsappProviderStatusSummary,
  isWhatsappProviderConfigured,
  setWhatsappTransportForTesting,
  WhatsappTemplateSendPayload,
} from '../services/messaging/whatsapp.adapter.js';
import {
  clearMessagingRateLimitsForTesting,
  dispatchOrderPlacedMessaging,
  dispatchOrderStatusMessaging,
} from '../services/messagingNotifications.service.js';
import { auditRequestContextStorage, generateCorrelationId } from '../utils/auditContext.js';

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

async function runMessagingNotificationsTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_messaging_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  const origEnv = {
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    SMS_API_KEY: process.env.SMS_API_KEY,
    SMS_ACCOUNT_SID: process.env.SMS_ACCOUNT_SID,
    SMS_SENDER_ID: process.env.SMS_SENDER_ID,
    SMS_DLT_TEMPLATE_ID: process.env.SMS_DLT_TEMPLATE_ID,
    SMS_WEBHOOK_SECRET: process.env.SMS_WEBHOOK_SECRET,
    WHATSAPP_PROVIDER: process.env.WHATSAPP_PROVIDER,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID,
    WHATSAPP_WEBHOOK_VERIFY_TOKEN: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN,
    WHATSAPP_WEBHOOK_SECRET: process.env.WHATSAPP_WEBHOOK_SECRET,
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
  };
  const origFetch = globalThis.fetch;

  const clearProviderEnv = () => {
    delete process.env.SMS_PROVIDER;
    delete process.env.SMS_API_KEY;
    delete process.env.SMS_ACCOUNT_SID;
    delete process.env.SMS_SENDER_ID;
    delete process.env.SMS_DLT_TEMPLATE_ID;
    delete process.env.SMS_WEBHOOK_SECRET;
    delete process.env.WHATSAPP_PROVIDER;
    delete process.env.WHATSAPP_ACCESS_TOKEN;
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
    delete process.env.WHATSAPP_WEBHOOK_SECRET;
  };

  try {
    clearProviderEnv();
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    setEmailTransportForTesting(null);
    setSmsTransportForTesting(null);
    setWhatsappTransportForTesting(null);
    clearMessagingRateLimitsForTesting();

    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      Notification.init(),
      PlatformSetting.init(),
      AuditLog.init(),
      MessagingDeliveryLog.init(),
    ]);

    const app = express();
    app.use('/api/notifications/webhooks', express.raw({ type: '*/*', limit: '1mb' }));
    app.use(express.json());
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/admin', adminRoutes);
    app.use('/api/auth', authRoutes);
    app.use('/api/notifications', notificationRoutes);
    app.use('/api/orders', orderRoutes);
    app.use('/api/payments', paymentRoutes);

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
      const res = await origFetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      return { status: res.status, body: json };
    };

    const requestRaw = async (
      path: string,
      method: string,
      rawBody: string,
      headers: Record<string, string> = {}
    ) => {
      const res = await origFetch(`${baseUrl}${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: method === 'GET' || method === 'HEAD' ? undefined : rawBody,
      });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        // non-JSON response allowed for challenge string
      }
      return { status: res.status, text, json };
    };

    // -----------------------------------------------------------------------
    // 1. E.164 phone validation & masking utilities
    // -----------------------------------------------------------------------
    assert.deepEqual(normalizeAndValidateE164Phone('9876543210'), {
      valid: true,
      e164: '+919876543210',
    });
    assert.deepEqual(normalizeAndValidateE164Phone('+1 415 555 2671'), {
      valid: true,
      e164: '+14155552671',
    });
    assert.equal(normalizeAndValidateE164Phone('12345').valid, false);
    assert.equal(normalizeAndValidateE164Phone('abc-phone').valid, false);
    assert.equal(normalizeAndValidateE164Phone('').valid, false);
    const masked = maskPhoneForLog('+919876543210');
    assert.equal(masked, '+91******3210');
    assert.ok(!masked.includes('987654'));

    // -----------------------------------------------------------------------
    // 2. Unconfigured provider status & honest Platform Settings gating
    // -----------------------------------------------------------------------
    assert.equal(isSmsProviderConfigured(), false);
    assert.equal(isWhatsappProviderConfigured(), false);
    assert.equal(getSmsProviderStatusSummary().status, 'not_configured');
    assert.equal(getWhatsappProviderStatusSummary().status, 'not_configured');

    // Create seed users, merchant stores, and superadmin
    const pwHash = await bcrypt.hash('Password#123', 10);
    const superAdmin = await User.create({
      name: 'Super Admin',
      email: `sa_msg_${runId}@localhub.test`,
      password: pwHash,
      role: 'superadmin',
      status: 'active',
      phone: '+919800000001',
      notificationPreferences: {
        smsTransactionalEnabled: true,
        whatsappTransactionalEnabled: true,
        consentRecordedAt: new Date(),
      },
    });
    const merchant = await User.create({
      name: 'Merchant Owner',
      email: `merch_msg_${runId}@localhub.test`,
      password: pwHash,
      role: 'business_owner',
      status: 'active',
      phone: '+919811111111',
    });
    const otherMerchant = await User.create({
      name: 'Other Merchant',
      email: `other_merch_msg_${runId}@localhub.test`,
      password: pwHash,
      role: 'business_owner',
      status: 'active',
      phone: '+919822222222',
    });
    const customer = await User.create({
      name: 'Aarav Customer',
      email: `cust_msg_${runId}@localhub.test`,
      password: pwHash,
      role: 'customer',
      status: 'active',
    });

    const jwtSecret = getJwtSecret();
    const saToken = jwt.sign(
      { id: String(superAdmin._id), role: 'superadmin', tokenVersion: 0 },
      jwtSecret,
      { expiresIn: '1h' }
    );
    const merchToken = jwt.sign(
      { id: String(merchant._id), role: 'business_owner', tokenVersion: 0 },
      jwtSecret,
      { expiresIn: '1h' }
    );
    const otherMerchToken = jwt.sign(
      { id: String(otherMerchant._id), role: 'business_owner', tokenVersion: 0 },
      jwtSecret,
      { expiresIn: '1h' }
    );
    const custToken = jwt.sign(
      { id: String(customer._id), role: 'customer', tokenVersion: 0 },
      jwtSecret,
      { expiresIn: '1h' }
    );

    const cat = await Category.create({
      name: 'Grocery Essentials',
      slug: `grocery-msg-${runId}`,
      isActive: true,
    });

    const business = await Business.create({
      name: 'FreshBasket Bazaar',
      slug: `freshbasket-${runId}`,
      category: 'Grocery Essentials',
      description: 'Daily groceries',
      address: '100ft Road, Indiranagar',
      city: 'Bengaluru',
      email: `store_msg_${runId}@localhub.test`,
      phone: '+919811111199',
      owner: String(merchant._id),
      status: 'active',
      isVerified: true,
      deliveryAvailable: true,
      pickupAvailable: true,
      deliverySettings: {
        deliveryEnabled: true,
        pickupEnabled: true,
        deliveryRadiusKm: 10,
        deliveryCharge: 30,
      },
    });

    const otherBusiness = await Business.create({
      name: 'Rival Mart',
      slug: `rival-mart-${runId}`,
      category: 'Grocery Essentials',
      description: 'Other store',
      address: 'Koramangala',
      city: 'Bengaluru',
      email: `rival_msg_${runId}@localhub.test`,
      phone: '+919822222299',
      owner: String(otherMerchant._id),
      status: 'active',
      isVerified: true,
      deliveryAvailable: true,
      pickupAvailable: true,
    });

    const product = await Product.create({
      name: 'Organic Basmati Rice 5kg',
      price: 550,
      business: String(business._id),
      category: 'Grocery Essentials',
      stock: 50,
      inStock: true,
      status: 'active',
    });

    // Platform settings starts with smsEnabled: false, whatsappEnabled: false
    await PlatformSetting.create({
      key: 'global',
      generalConfig: { platformName: 'LocalHub', supportPhone: '+918041002200' },
      notificationConfig: {
        inAppEnabled: true,
        emailEnabled: true,
        smsEnabled: false,
        whatsappEnabled: false,
        orderStatusEmailsEnabled: true,
        disputeAlertEmailsEnabled: true,
        businessApprovalEmailsEnabled: true,
      },
    });

    // Reject enabling SMS/WhatsApp while provider env credentials are absent
    const blockedSmsRes = await requestJson('/admin/superadmin/settings/notifications', 'PUT', saToken, {
      smsEnabled: true,
    });
    assert.equal(blockedSmsRes.status, 400);
    assert.equal(blockedSmsRes.body.code, 'PROVIDER_NOT_CONFIGURED');

    const blockedWaRes = await requestJson('/admin/superadmin/settings/notifications', 'PUT', saToken, {
      whatsappEnabled: true,
    });
    assert.equal(blockedWaRes.status, 400);
    assert.equal(blockedWaRes.body.code, 'PROVIDER_NOT_CONFIGURED');

    // -----------------------------------------------------------------------
    // 3. Explicit Opt-In Consent & Security Checks (customer & merchant)
    // -----------------------------------------------------------------------
    // Default consent is OFF even when someone sets a phone
    const initialPrefsRes = await requestJson('/notifications/preferences', 'GET', custToken);
    assert.equal(initialPrefsRes.status, 200);
    assert.equal(initialPrefsRes.body.data.userPreferences.smsTransactionalEnabled, false);
    assert.equal(initialPrefsRes.body.data.userPreferences.whatsappTransactionalEnabled, false);
    assert.equal(initialPrefsRes.body.data.userPreferences.smsMarketingOptIn, false);
    assert.equal(initialPrefsRes.body.data.userPreferences.consentRecordedAt, null);

    // Reject enabling SMS/WhatsApp without valid E.164 phone
    const noPhoneRes = await requestJson('/notifications/preferences', 'PUT', custToken, {
      smsTransactionalEnabled: true,
    });
    assert.equal(noPhoneRes.status, 400);
    assert.equal(noPhoneRes.body.code, 'VALID_PHONE_REQUIRED');

    // Reject invalid phone number string
    const badPhoneRes = await requestJson('/notifications/preferences', 'PUT', custToken, {
      phone: '1234',
      smsTransactionalEnabled: true,
    });
    assert.equal(badPhoneRes.status, 400);
    assert.equal(badPhoneRes.body.code, 'INVALID_PHONE_NUMBER');

    // Reject unauthorized userId tampering & cross-merchant businessId preference modification
    const tamperUserRes = await requestJson('/notifications/preferences', 'PUT', custToken, {
      userId: String(merchant._id),
      smsTransactionalEnabled: true,
    });
    assert.equal(tamperUserRes.status, 403);
    assert.equal(tamperUserRes.body.code, 'UNAUTHORIZED_PREFERENCE_TARGET');

    const tamperBizRes = await requestJson('/notifications/preferences', 'PUT', merchToken, {
      businessId: String(otherBusiness._id),
      smsOrderAlertsEnabled: true,
    });
    assert.equal(tamperBizRes.status, 403);
    assert.equal(tamperBizRes.body.code, 'UNAUTHORIZED_BUSINESS_ACCESS');

    const unauthorizedGetRes = await requestJson(
      `/notifications/preferences?businessId=${String(otherBusiness._id)}`,
      'GET',
      merchToken
    );
    assert.equal(unauthorizedGetRes.status, 403);

    // Customer opts in explicitly with valid phone (transactional ON, marketing remains OFF)
    const custOptInRes = await requestJson('/notifications/preferences', 'PUT', custToken, {
      phone: '9876500101',
      smsTransactionalEnabled: true,
      whatsappTransactionalEnabled: true,
    });
    assert.equal(custOptInRes.status, 200);
    assert.equal(custOptInRes.body.data.hasVerifiedPhone, true);
    assert.equal(custOptInRes.body.data.phoneMasked, '+91******0101');
    assert.ok(custOptInRes.body.data.userPreferences.consentRecordedAt);
    assert.equal(custOptInRes.body.data.userPreferences.smsMarketingOptIn, false);

    // Merchant opts in explicitly for store order alerts
    const merchOptInRes = await requestJson('/notifications/preferences', 'PUT', merchToken, {
      businessId: String(business._id),
      preferredPhone: '+919811111222',
      smsOrderAlertsEnabled: true,
      whatsappOrderAlertsEnabled: true,
    });
    assert.equal(merchOptInRes.status, 200);
    assert.equal(merchOptInRes.body.data.businessPreferences.smsOrderAlertsEnabled, true);
    assert.equal(merchOptInRes.body.data.businessPreferences.storePhoneMasked, '+91******1222');

    // -----------------------------------------------------------------------
    // 4. Unconfigured Provider Behavior -> `unconfigured_preview` (never fake sent)
    // -----------------------------------------------------------------------
    await PlatformSetting.updateOne(
      { key: 'global' },
      { $set: { 'notificationConfig.smsEnabled': true, 'notificationConfig.whatsappEnabled': true } }
    );

    const previewOrder = await Order.create({
      orderNumber: `LH-PREV-${runId}`,
      customer: String(customer._id),
      customerName: customer.name,
      customerEmail: customer.email,
      business: String(business._id),
      businessName: business.name,
      items: [
        {
          product: String(product._id),
          name: product.name,
          price: 550,
          quantity: 1,
          subtotal: 550,
        },
      ],
      totalAmount: 550,
      subtotal: 550,
      deliveryFee: 0,
      deliveryType: 'pickup',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      orderStatus: 'Pending',
    });

    await dispatchOrderPlacedMessaging({
      order: previewOrder,
      businessOwnerId: String(merchant._id),
      businessName: business.name,
    });

    const previewLogs = await MessagingDeliveryLog.find({ relatedOrder: String(previewOrder._id) }).lean();
    assert.equal(previewLogs.length, 4); // customer SMS+WA + merchant SMS+WA
    assert.ok(previewLogs.every(l => l.status === 'unconfigured_preview'));

    // -----------------------------------------------------------------------
    // 5. Enable Deterministic Mock Transports + Test Full Order & Payment Lifecycle
    // -----------------------------------------------------------------------
    const sentSms: SmsSendPayload[] = [];
    const sentWhatsapp: WhatsappTemplateSendPayload[] = [];

    process.env.SMS_PROVIDER = 'twilio';
    process.env.SMS_ACCOUNT_SID = 'AC_TEST_123456';
    process.env.SMS_API_KEY = 'secret_twilio_token_never_log';
    process.env.SMS_SENDER_ID = '+15005550006';
    process.env.SMS_WEBHOOK_SECRET = 'sms_webhook_secret_test_123';

    process.env.WHATSAPP_PROVIDER = 'meta_cloud';
    process.env.WHATSAPP_ACCESS_TOKEN = 'TEST_WHATSAPP_TOKEN_NEVER_EXPOSE';
    process.env.WHATSAPP_PHONE_NUMBER_ID = '10987654321';
    process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'wa_verify_token_test_123';
    process.env.WHATSAPP_WEBHOOK_SECRET = 'wa_webhook_secret_test_123';

    assert.equal(isSmsProviderConfigured(), true);
    assert.equal(isWhatsappProviderConfigured(), true);

    // SuperAdmin can now enable live SMS & WhatsApp in Platform Settings!
    const enableLiveSettings = await requestJson('/admin/superadmin/settings/notifications', 'PUT', saToken, {
      smsEnabled: true,
      whatsappEnabled: true,
    });
    assert.equal(enableLiveSettings.status, 200);
    assert.equal(enableLiveSettings.body.data.settings.notificationConfig.smsEnabled, true);
    assert.equal(enableLiveSettings.body.data.settings.notificationConfig.whatsappEnabled, true);
    assert.equal(enableLiveSettings.body.data.integrations.notifications.sms.status, 'configured');
    assert.equal(
      enableLiveSettings.body.data.integrations.notifications.whatsapp.status,
      'configured'
    );

    let msgCounter = 0;
    setSmsTransportForTesting(async payload => {
      sentSms.push(payload);
      msgCounter += 1;
      return {
        accepted: true,
        configured: true,
        provider: 'twilio',
        providerMessageId: `SM_TEST_${msgCounter}`,
        status: 'sent',
      };
    });
    setWhatsappTransportForTesting(async payload => {
      sentWhatsapp.push(payload);
      msgCounter += 1;
      return {
        accepted: true,
        configured: true,
        provider: 'meta_cloud',
        providerMessageId: `wamid.TEST_${msgCounter}`,
        templateName: `localhub_${payload.templateKey}`,
        status: 'sent',
      };
    });

    // Place a real delivery order + pay online via HTTP endpoints
    const placeRes = await requestJson('/orders', 'POST', custToken, {
      businessId: String(business._id),
      items: [{ product: String(product._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'merchant',
      paymentMethod: 'online',
      phone: '+919876500101',
      deliveryAddress: {
        fullName: 'Aarav Customer',
        phone: '+919876500101',
        houseNumber: '42',
        street: '100ft Rd',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560038',
      },
    });
    assert.equal(placeRes.status, 201);
    const liveOrder = placeRes.body.data;
    const liveOrderId = String(liveOrder._id);

    // Both customer (+919876500101) & merchant (+919811111222) should receive SMS + WhatsApp order confirmation/new order
    const custConfirmSms = sentSms.find(
      s => s.to === '+919876500101' && s.notificationType === 'order_confirmation'
    );
    const merchNewSms = sentSms.find(
      s => s.to === '+919811111222' && s.notificationType === 'merchant_new_order'
    );
    const custConfirmWa = sentWhatsapp.find(
      w => w.to === '+919876500101' && w.templateKey === 'order_confirmation'
    );
    const merchNewWa = sentWhatsapp.find(
      w => w.to === '+919811111222' && w.templateKey === 'merchant_new_order'
    );
    assert.ok(custConfirmSms);
    assert.ok(merchNewSms);
    assert.ok(custConfirmWa);
    assert.ok(merchNewWa);

    // Verified online payment initiation & confirmation
    const initPayRes = await requestJson(`/payments/orders/${liveOrderId}/session`, 'POST', custToken, {});
    assert.equal(initPayRes.status, 200);
    const verifyPayRes = await requestJson(`/payments/orders/${liveOrderId}/mock-complete`, 'POST', custToken, {
      providerOrderId: initPayRes.body.data?.providerOrderId,
      outcome: 'successful',
      method: 'upi',
    });
    assert.equal(verifyPayRes.status, 200);

    const paidSms = sentSms.find(
      s => s.to === '+919876500101' && s.notificationType === 'payment_updated'
    );
    const paidWa = sentWhatsapp.find(
      w => w.to === '+919876500101' && w.templateKey === 'payment_update'
    );
    assert.ok(paidSms);
    assert.ok(paidWa);

    // Merchant transitions: Accepted -> Preparing (no SMS/WA chatter) -> Ready -> Out for Delivery -> Completed (Delivered)
    const acceptRes = await requestJson(`/orders/${liveOrderId}/status`, 'PUT', merchToken, {
      status: 'Accepted',
    });
    assert.equal(acceptRes.status, 200);
    const smsCountAfterAccept = sentSms.length;

    const prepRes = await requestJson(`/orders/${liveOrderId}/status`, 'PUT', merchToken, {
      status: 'Preparing',
    });
    assert.equal(prepRes.status, 200);
    // Preparing is internal prep step and should not spam customer SMS/WhatsApp
    assert.equal(sentSms.length, smsCountAfterAccept);

    const readyRes = await requestJson(`/orders/${liveOrderId}/status`, 'PUT', merchToken, {
      status: 'Ready',
    });
    assert.equal(readyRes.status, 200);
    assert.ok(
      sentSms.some(s => s.message.includes('Ready for Dispatch')),
      'Delivery Ready status should trigger SMS alert'
    );

    const outRes = await requestJson(`/orders/${liveOrderId}/status`, 'PUT', merchToken, {
      status: 'Out for Delivery',
    });
    assert.equal(outRes.status, 200);
    assert.ok(sentSms.some(s => s.message.includes('Out for Delivery')));

    const deliverRes = await requestJson(`/orders/${liveOrderId}/delivery-complete`, 'POST', merchToken, {
      note: 'Handed at doorstep',
    });
    assert.equal(deliverRes.status, 200);
    assert.ok(sentSms.some(s => s.message.includes('Delivered')));

    // -----------------------------------------------------------------------
    // 6. Duplicate Prevention (`eventKey` idempotency) & Customer Cancellation Request + Paid Cancellation Alert
    // -----------------------------------------------------------------------
    const beforeDedupeCount = sentSms.length;
    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Accepted',
      statusSequence: `dedupe_check_${runId}`,
    });
    const afterFirstCall = sentSms.length;
    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Accepted',
      statusSequence: `dedupe_check_${runId}`,
    });
    assert.equal(sentSms.length, afterFirstCall);
    assert.ok(afterFirstCall > beforeDedupeCount);

    // New paid order -> customer cancellation request alerts merchant; admin override triggers critical SuperAdmin alert
    const cancelOrder = await Order.create({
      orderNumber: `LH-CANC-${runId}`,
      customer: String(customer._id),
      customerName: customer.name,
      customerEmail: customer.email,
      business: String(business._id),
      businessName: business.name,
      items: [
        {
          product: String(product._id),
          name: product.name,
          price: 550,
          quantity: 1,
          subtotal: 550,
        },
      ],
      totalAmount: 550,
      subtotal: 550,
      deliveryFee: 0,
      deliveryType: 'pickup',
      paymentMethod: 'online',
      paymentStatus: 'paid',
      orderStatus: 'Preparing',
      statusHistory: [
        {
          previousStatus: 'Accepted',
          newStatus: 'Preparing',
          actor: String(merchant._id),
          actorRole: 'business_owner',
          timestamp: new Date(),
        },
      ],
    });

    const cancelReqRes = await requestJson(
      `/orders/${String(cancelOrder._id)}/cancellation-request`,
      'POST',
      custToken,
      { reason: 'Changed schedule, please cancel' }
    );
    assert.equal(cancelReqRes.status, 201);
    assert.ok(
      sentSms.some(
        s =>
          s.to === '+919811111222' &&
          s.notificationType === 'merchant_cancellation_request'
      )
    );

    const adminOverrideRes = await requestJson(
      `/orders/${String(cancelOrder._id)}/status`,
      'PUT',
      saToken,
      { status: 'Cancelled', reason: 'Admin verified paid cancellation', adminOverride: true }
    );
    assert.equal(adminOverrideRes.status, 200);
    assert.ok(
      sentSms.some(
        s => s.to === '+919800000001' && s.notificationType === 'platform_order_alert'
      ),
      'SuperAdmin critical paid-cancellation alert should dispatch cleanly'
    );

    // -----------------------------------------------------------------------
    // 7. Transient Failure Retry vs Permanent Template Failure (NO Retry)
    // -----------------------------------------------------------------------
    let transientCalls = 0;
    let permanentWaCalls = 0;
    setSmsTransportForTesting(async payload => {
      transientCalls += 1;
      if (transientCalls === 1) {
        return {
          accepted: false,
          configured: true,
          provider: 'twilio',
          status: 'failed',
          isPermanentFailure: false,
          retryAfterMs: 5,
          errorCode: 'HTTP_429',
          errorMessage: 'Twilio rate limit transient',
        };
      }
      return {
        accepted: true,
        configured: true,
        provider: 'twilio',
        providerMessageId: 'SM_RETRY_OK_1',
        status: 'sent',
      };
    });
    setWhatsappTransportForTesting(async payload => {
      permanentWaCalls += 1;
      return {
        accepted: false,
        configured: true,
        provider: 'meta_cloud',
        templateName: payload.templateName,
        status: 'failed',
        isPermanentFailure: true,
        errorCode: '132001',
        errorMessage: 'Template name does not exist in translation',
      };
    });

    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Rejected',
      statusSequence: `retry_perm_${runId}`,
    });
    assert.equal(transientCalls, 2, 'Transient SMS 429 must retry once and succeed');
    assert.equal(permanentWaCalls, 1, 'Permanent Meta error 132001 must NOT retry');

    const retrySmsLog = await MessagingDeliveryLog.findOne({ providerMessageId: 'SM_RETRY_OK_1' }).lean();
    assert.ok(retrySmsLog);
    assert.equal(retrySmsLog!.status, 'sent');
    assert.equal(retrySmsLog!.attempts, 2);

    const permWaLog = await MessagingDeliveryLog.findOne({
      channel: 'whatsapp',
      errorCode: '132001',
    }).lean();
    assert.ok(permWaLog);
    assert.equal(permWaLog!.status, 'failed');
    assert.equal(permWaLog!.isPermanentFailure, true);
    assert.equal(permWaLog!.attempts, 1);

    // -----------------------------------------------------------------------
    // 8. Opt-Out Immediately Stops Future Dispatches
    // -----------------------------------------------------------------------
    const optOutRes = await requestJson('/notifications/preferences', 'PUT', custToken, {
      smsTransactionalEnabled: false,
      whatsappTransactionalEnabled: false,
    });
    assert.equal(optOutRes.status, 200);
    assert.ok(optOutRes.body.data.userPreferences.optedOutAt);

    let afterOptOutSms = 0;
    setSmsTransportForTesting(async () => {
      afterOptOutSms += 1;
      return { accepted: true, configured: true, provider: 'twilio', status: 'sent', providerMessageId: 'NO' };
    });
    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Delivered',
      statusSequence: `opted_out_${runId}`,
    });
    assert.equal(afterOptOutSms, 0);

    // -----------------------------------------------------------------------
    // 9. Delivery Webhooks (Challenge + Cryptographic HMAC-SHA256 Signature)
    // -----------------------------------------------------------------------
    const challengeRes = await requestRaw(
      `/notifications/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wa_verify_token_test_123&hub.challenge=CHAL_${runId}`,
      'GET',
      ''
    );
    assert.equal(challengeRes.status, 200);
    assert.equal(challengeRes.text, `CHAL_${runId}`);

    const badChallengeRes = await requestRaw(
      '/notifications/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123',
      'GET',
      ''
    );
    assert.equal(badChallengeRes.status, 403);

    // Create delivered SMS & WhatsApp webhook payloads signed with HMAC-SHA256
    const targetWaLog = await MessagingDeliveryLog.findOne({
      channel: 'whatsapp',
      status: 'sent',
    }).lean();
    assert.ok(targetWaLog?.providerMessageId);

    const waWebhookBody = JSON.stringify({
      entry: [
        {
          changes: [
            {
              value: {
                statuses: [
                  {
                    id: targetWaLog!.providerMessageId,
                    status: 'delivered',
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const badWaHook = await requestRaw('/notifications/webhooks/whatsapp', 'POST', waWebhookBody, {
      'x-hub-signature-256': 'sha256=deadbeef',
    });
    assert.equal(badWaHook.status, 401);

    const waSig =
      'sha256=' +
      crypto
        .createHmac('sha256', process.env.WHATSAPP_WEBHOOK_SECRET!)
        .update(waWebhookBody, 'utf8')
        .digest('hex');
    const goodWaHook = await requestRaw('/notifications/webhooks/whatsapp', 'POST', waWebhookBody, {
      'x-hub-signature-256': waSig,
    });
    assert.equal(goodWaHook.status, 200);
    assert.equal(goodWaHook.json.updatedCount, 1);

    const updatedWaLog = await MessagingDeliveryLog.findById(targetWaLog!._id).lean();
    assert.equal(updatedWaLog!.status, 'delivered');

    const smsWebhookBody = JSON.stringify({
      MessageSid: 'SM_RETRY_OK_1',
      MessageStatus: 'delivered',
    });
    const badSmsHook = await requestRaw('/notifications/webhooks/sms', 'POST', smsWebhookBody, {
      'x-sms-signature': 'sha256=badhex',
    });
    assert.equal(badSmsHook.status, 401);

    const smsSig =
      'sha256=' +
      crypto
        .createHmac('sha256', process.env.SMS_WEBHOOK_SECRET!)
        .update(smsWebhookBody, 'utf8')
        .digest('hex');
    const goodSmsHook = await requestRaw('/notifications/webhooks/sms', 'POST', smsWebhookBody, {
      'x-sms-signature': smsSig,
    });
    assert.equal(goodSmsHook.status, 200);
    assert.equal(goodSmsHook.json.updatedCount, 1);

    const updatedSmsLog = await MessagingDeliveryLog.findOne({
      providerMessageId: 'SM_RETRY_OK_1',
    }).lean();
    assert.equal(updatedSmsLog!.status, 'delivered');

    // Verify customer delivery history API returns masked phones and never leaks secrets
    const historyRes = await requestJson('/notifications/deliveries', 'GET', custToken);
    assert.equal(historyRes.status, 200);
    assert.ok(Array.isArray(historyRes.body.data) && historyRes.body.data.length > 0);
    const serialized = JSON.stringify(historyRes.body);
    assert.ok(!serialized.includes('secret_twilio_token_never_log'));
    assert.ok(!serialized.includes('TEST_WHATSAPP_TOKEN_NEVER_EXPOSE'));
    assert.ok(!serialized.includes('9876500101')); // Full unmasked number never returned

    // -----------------------------------------------------------------------
    // 10. Official HTTP Adapter Request Formatting Check (Twilio, MSG91, Meta Cloud)
    // -----------------------------------------------------------------------
    setSmsTransportForTesting(null);
    setWhatsappTransportForTesting(null);
    const fetchCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    (globalThis as any).fetch = async (url: string, init: any = {}) => {
      fetchCalls.push({
        url: String(url),
        headers: (init.headers || {}) as Record<string, string>,
        body: String(init.body || ''),
      });
      if (String(url).includes('twilio.com')) {
        return new Response(JSON.stringify({ sid: 'SM_TWILIO_MOCK_1', status: 'queued' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (String(url).includes('msg91.com')) {
        return new Response(JSON.stringify({ type: 'success', request_id: 'MSG91_MOCK_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({ messages: [{ id: 'wamid.META_MOCK_1' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    // Re-opt-in customer & test Twilio + Meta Cloud + MSG91 HTTP payloads
    await requestJson('/notifications/preferences', 'PUT', custToken, {
      smsTransactionalEnabled: true,
      whatsappTransactionalEnabled: true,
    });
    clearMessagingRateLimitsForTesting();

    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Completed',
      statusSequence: `http_twilio_meta_${runId}`,
    });

    const twilioCall = fetchCalls.find(c => c.url.includes('twilio.com/2010-04-01/Accounts/AC_TEST_123456'));
    const metaCall = fetchCalls.find(c => c.url.includes('graph.facebook.com/v20.0/10987654321/messages'));
    assert.ok(twilioCall, 'Expected Twilio official Messages API call');
    assert.ok(twilioCall!.headers.Authorization?.startsWith('Basic '));
    assert.ok(metaCall, 'Expected Meta Graph API v20.0 Cloud WhatsApp call');
    assert.equal(metaCall!.headers.Authorization, 'Bearer TEST_WHATSAPP_TOKEN_NEVER_EXPOSE');
    const parsedMetaBody = JSON.parse(metaCall!.body);
    assert.equal(parsedMetaBody.messaging_product, 'whatsapp');
    assert.equal(parsedMetaBody.type, 'template');
    assert.equal(parsedMetaBody.to, '919876500101');

    // Switch SMS provider to MSG91 India REST & verify DLT payload
    process.env.SMS_PROVIDER = 'msg91';
    process.env.SMS_API_KEY = 'msg91_authkey_test';
    process.env.SMS_SENDER_ID = 'LCLHUB';
    process.env.SMS_DLT_TEMPLATE_ID = '11071600000000001';
    clearMessagingRateLimitsForTesting();
    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Accepted',
      statusSequence: `http_msg91_${runId}`,
    });
    const msg91Call = fetchCalls.find(c => c.url.includes('msg91.com/api/v5/flow'));
    assert.ok(msg91Call, 'Expected MSG91 official v5/flow API call');
    assert.equal(msg91Call!.headers.authkey, 'msg91_authkey_test');

    // SMS webhook 'undelivered' transition updates delivery log status cleanly
    const undeliveredPayload = JSON.stringify({
      requestId: 'MSG91_MOCK_1',
      status: 'undelivered',
    });
    const undeliveredSig =
      'sha256=' +
      crypto
        .createHmac('sha256', process.env.SMS_WEBHOOK_SECRET!)
        .update(undeliveredPayload, 'utf8')
        .digest('hex');
    const undelRes = await requestRaw('/notifications/webhooks/sms', 'POST', undeliveredPayload, {
      'x-sms-signature': undeliveredSig,
    });
    assert.equal(undelRes.status, 200);
    assert.equal(undelRes.json.updatedCount, 1);
    const undelLog = await MessagingDeliveryLog.findOne({ providerMessageId: 'MSG91_MOCK_1' }).lean();
    assert.equal(undelLog!.status, 'undelivered');

    // -----------------------------------------------------------------------
    // 11. Marketing Consent Separation + Pickup Ready Notification
    // -----------------------------------------------------------------------
    let marketingOnlySmsCalls = 0;
    setSmsTransportForTesting(async () => {
      marketingOnlySmsCalls += 1;
      return { accepted: true, configured: true, provider: 'twilio', status: 'sent', providerMessageId: 'MKT_NO' };
    });
    await requestJson('/notifications/preferences', 'PUT', custToken, {
      smsTransactionalEnabled: false,
      whatsappTransactionalEnabled: false,
      smsMarketingOptIn: true,
    });
    clearMessagingRateLimitsForTesting();
    await dispatchOrderStatusMessaging({
      order: liveOrder,
      businessName: business.name,
      targetStatus: 'Accepted',
      statusSequence: `mkt_iso_${runId}`,
    });
    assert.equal(marketingOnlySmsCalls, 0, 'Marketing opt-in alone must never trigger transactional SMS');

    // Opt customer back in and verify Pickup Ready + Picked Up path
    await requestJson('/notifications/preferences', 'PUT', custToken, {
      smsTransactionalEnabled: true,
      whatsappTransactionalEnabled: true,
    });
    const pickupSmsSent: SmsSendPayload[] = [];
    setSmsTransportForTesting(async payload => {
      pickupSmsSent.push(payload);
      return {
        accepted: true,
        configured: true,
        provider: 'twilio',
        providerMessageId: `SM_PICK_${pickupSmsSent.length}`,
        status: 'sent',
      };
    });
    setWhatsappTransportForTesting(async payload => ({
      accepted: true,
      configured: true,
      provider: 'meta_cloud',
      providerMessageId: `wamid.PICK_${Date.now()}`,
      templateName: payload.templateKey,
      status: 'sent',
    }));

    const pickupPlace = await requestJson('/orders', 'POST', custToken, {
      businessId: String(business._id),
      items: [{ product: String(product._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+919876500101',
    });
    assert.equal(pickupPlace.status, 201);
    const pickupId = String(pickupPlace.body.data._id);
    const accPickRes = await requestJson(`/orders/${pickupId}/status`, 'PUT', merchToken, {
      status: 'Accepted',
    });
    assert.equal(accPickRes.status, 200);
    const prepPickRes = await requestJson(`/orders/${pickupId}/status`, 'PUT', merchToken, {
      status: 'Preparing',
    });
    assert.equal(prepPickRes.status, 200);
    const readyPickRes = await requestJson(`/orders/${pickupId}/status`, 'PUT', merchToken, {
      status: 'Ready',
    });
    assert.equal(readyPickRes.status, 200);
    assert.ok(
      pickupSmsSent.some(s => s.to === '+919876500101' && s.message.includes('Ready for Pickup')),
      'Pickup Ready status should dispatch Ready for Pickup SMS'
    );

    console.log('ALL_MESSAGING_NOTIFICATIONS_TESTS_PASSED');
  } finally {
    globalThis.fetch = origFetch;
    setSmsTransportForTesting(null);
    setWhatsappTransportForTesting(null);
    setEmailTransportForTesting(null);
    clearMessagingRateLimitsForTesting();

    for (const [key, val] of Object.entries(origEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }

    const closingServer = server as http.Server | null;
    if (closingServer) {
      closingServer.closeAllConnections?.();
      await new Promise<void>(resolve => closingServer.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
  }
}

runMessagingNotificationsTests().catch(err => {
  console.error('MESSAGING_NOTIFICATIONS_TEST_FAILED', err);
  process.exit(1);
});
