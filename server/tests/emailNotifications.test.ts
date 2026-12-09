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
  EmailLog,
  Notification,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import authRoutes from '../routes/auth.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import {
  dispatchTransactionalEmail,
  EmailSendPayload,
  isEmailProviderConfigured,
  isValidRecipientEmail,
  setEmailTransportForTesting,
} from '../services/email.service.js';
import { buildRegistrationWelcomeEmailContent } from '../services/emailTemplates.service.js';
import { notifyOrderPlacedNotifications } from '../services/orderNotifications.service.js';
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

async function runEmailNotificationsTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_email_notif_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;
  const origEnv = {
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
    EMAIL_API_KEY: process.env.EMAIL_API_KEY,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
    EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME,
    APP_BASE_URL: process.env.APP_BASE_URL,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
  };
  const origFetch = globalThis.fetch;

  try {
    delete process.env.EMAIL_PROVIDER;
    delete process.env.EMAIL_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    process.env.APP_BASE_URL = 'http://localhost:3000';
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    setEmailTransportForTesting(null);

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
      EmailLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/auth', authRoutes);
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

    // 1. Validate recipient email utility & missing-credential dev preview behavior
    assert.equal(isValidRecipientEmail('user@example.com'), true);
    assert.equal(isValidRecipientEmail('bad\r\n@example.com'), false);
    assert.equal(isValidRecipientEmail('not-an-email'), false);
    assert.equal(isEmailProviderConfigured(), false);

    // Registration while email provider is unconfigured succeeds and logs 'unconfigured_preview' honestly
    const unconfRegRes = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Preview Customer',
      email: `preview_cust_${runId}@example.com`,
      password: 'Password#123',
      role: 'customer',
    });
    assert.equal(unconfRegRes.status, 201);
    const previewLogs = await EmailLog.find({ eventType: 'registration' }).lean();
    assert.equal(previewLogs.length, 1);
    assert.equal(previewLogs[0].status, 'unconfigured_preview');
    assert.ok(previewLogs[0].recipientEmailMasked.startsWith('pr***@'));
    assert.ok(!previewLogs[0].recipientEmailMasked.includes(`preview_cust_${runId}@example.com`));

    // 2. Enable deterministic mock transport + configure verified platform support settings
    await PlatformSetting.create({
      key: 'global',
      supportEmail: 'care@localhub.in',
      generalConfig: { platformName: 'LocalHub', supportPhone: '+91 80 4100 2200' },
    });

    const sentPayloads: EmailSendPayload[] = [];
    setEmailTransportForTesting(async payload => {
      sentPayloads.push(payload);
      return {
        sent: true,
        configured: true,
        provider: 'custom',
        providerMessageId: `msg_${sentPayloads.length}`,
      };
    });
    assert.equal(isEmailProviderConfigured(), true);

    // 3. Registration welcome emails (Customer & Merchant) + security guarantees
    const custRegRes = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Elena Customer',
      email: `elena_${runId}@example.com`,
      password: 'Password#123',
      role: 'customer',
    });
    assert.equal(custRegRes.status, 201);
    const custUser = custRegRes.body.data.user;
    const custTok = custRegRes.body.data.token;

    const merchRegRes = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Marco Merchant',
      email: `marco_${runId}@example.com`,
      phone: '+91 9811112222',
      password: 'Password#123',
      role: 'business_owner',
    });
    assert.equal(merchRegRes.status, 201);
    const merchUser = merchRegRes.body.data.user;
    const merchTok = merchRegRes.body.data.token;

    assert.equal(sentPayloads.length, 2);
    assert.equal(sentPayloads[0].to, `elena_${runId}@example.com`);
    assert.ok(sentPayloads[0].subject.includes('Welcome to LocalHub'));
    assert.ok(sentPayloads[0].html.includes('care@localhub.in'));
    assert.ok(sentPayloads[0].text.includes('Explore Local Stores'));
    assert.ok(!sentPayloads[0].html.includes('Password#123'), 'Email must never include password');
    assert.ok(!sentPayloads[0].html.includes(custTok), 'Email must never include JWT');

    assert.equal(sentPayloads[1].to, `marco_${runId}@example.com`);
    assert.ok(sentPayloads[1].text.includes('/merchant/apply'));

    // 4. Password reset request sends expiring reset link without logging token in EmailLog
    const forgotRes = await requestJson('/auth/forgot-password', 'POST', undefined, {
      email: custUser.email,
    });
    assert.equal(forgotRes.status, 200);
    const resetEmail = sentPayloads.find(m => m.subject.includes('Reset your LocalHub password'));
    assert.ok(resetEmail);
    assert.ok(resetEmail.text.includes('http://localhost:3000/reset-password?token='));
    const resetLog = await EmailLog.findOne({ eventType: 'password_reset' }).lean();
    assert.equal(resetLog?.status, 'sent');
    assert.ok(!JSON.stringify(resetLog).includes('reset-password?token='));

    // Seed Store A (owned by Marco) & Unrelated Store B & SuperAdmin
    const passHash = await bcrypt.hash('Pass#1234', 10);
    const [unrelatedMerch, superAdmin] = await Promise.all([
      User.create({
        name: 'Other Store Owner',
        email: `other_merch_${runId}@example.com`,
        phone: '+91 9877776666',
        password: passHash,
        role: 'business_owner',
        status: 'active',
      }),
      User.create({
        name: 'Platform SuperAdmin',
        email: `sa_email_${runId}@example.com`,
        phone: '+91 9866665555',
        password: passHash,
        role: 'superadmin',
        status: 'active',
      }),
    ]);

    const storeA = await Business.create({
      owner: String(merchUser._id),
      name: 'Marco Artisan Cafe',
      slug: `marco-cafe-${runId}`,
      category: 'Food & Bakery',
      phone: '+91 8041112222',
      email: `store_a_${runId}@example.com`,
      address: '10 Indiranagar High St',
      city: 'Bengaluru',
      status: 'active',
      deliveryAvailable: true,
      pickupAvailable: true,
    });

    const prodA = await Product.create({
      business: String(storeA._id),
      name: 'Filter Coffee Beans',
      price: 420,
      category: 'Food & Bakery',
      inStock: true,
      stock: 50,
      status: 'active',
    });

    // 5. Order confirmation (customer) + new order alert (merchant A only) + deduplication
    sentPayloads.length = 0;
    const idemKey = `email-order-${runId}`;
    const ordRes = await requestJson('/orders', 'POST', custTok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 2 }],
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'merchant',
      paymentMethod: 'cod',
      phone: '+91 9800001111',
      deliveryAddress: {
        street: '77 Confidential Villa',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      },
      idempotencyKey: idemKey,
    });
    assert.equal(ordRes.status, 201);
    const ord1 = ordRes.body.data;

    // Duplicate idempotent checkout replay + direct duplicate event dispatch -> 0 duplicate emails!
    await requestJson('/orders', 'POST', custTok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 2 }],
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'merchant',
      paymentMethod: 'cod',
      phone: '+91 9800001111',
      deliveryAddress: {
        street: '77 Confidential Villa',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560038',
      },
      idempotencyKey: idemKey,
    });
    await notifyOrderPlacedNotifications({
      order: ord1,
      businessOwnerId: String(merchUser._id),
      businessName: storeA.name,
      customerName: custUser.name,
    });

    assert.equal(sentPayloads.length, 2, 'Expected strictly 1 customer confirmation + 1 merchant new order email');
    const custOrderMail = sentPayloads.find(m => m.to === custUser.email)!;
    const merchOrderMail = sentPayloads.find(m => m.to === merchUser.email)!;
    assert.ok(custOrderMail && custOrderMail.subject.includes(`Order #${ord1.orderNumber} Confirmed`));
    assert.ok(custOrderMail.html.includes('Filter Coffee Beans'));
    assert.ok(custOrderMail.html.includes(`/customer/orders/${ord1._id}`));
    assert.ok(merchOrderMail && merchOrderMail.subject.includes(`New Order #${ord1.orderNumber}`));
    assert.ok(merchOrderMail.html.includes(`/business/orders?orderId=${ord1._id}`));
    assert.ok(!merchOrderMail.html.includes('9800001111'), 'Must not expose customer phone in merchant alert');
    assert.ok(!merchOrderMail.html.includes('Confidential Villa'), 'Must not expose private address PII');
    assert.equal(sentPayloads.filter(m => m.to === unrelatedMerch.email).length, 0);
    assert.equal(sentPayloads.filter(m => m.to === superAdmin.email).length, 0);

    // 6. Status transitions -> Accepted -> Preparing -> Ready -> Out for Delivery -> Completed
    sentPayloads.length = 0;
    assert.equal((await requestJson(`/orders/${ord1._id}/accept`, 'POST', merchTok, {})).status, 200);
    assert.equal(
      (await requestJson(`/orders/${ord1._id}/status`, 'PUT', merchTok, { status: 'Preparing' })).status,
      200
    );
    assert.equal(
      (await requestJson(`/orders/${ord1._id}/status`, 'PUT', merchTok, { status: 'Ready' })).status,
      200
    );
    assert.equal(
      (await requestJson(`/orders/${ord1._id}/status`, 'PUT', merchTok, { status: 'Out for Delivery' })).status,
      200
    );
    assert.equal(
      (await requestJson(`/orders/${ord1._id}/status`, 'PUT', merchTok, { status: 'Completed' })).status,
      200
    );

    const custStatusMails = sentPayloads.filter(m => m.to === custUser.email);
    assert.equal(custStatusMails.length, 5, 'Expected 5 distinct status emails for Accepted/Preparing/Ready/OutForDelivery/Completed');
    assert.equal(
      sentPayloads.filter(m => m.to === superAdmin.email).length,
      0,
      'SuperAdmin must NOT receive emails for routine order transitions'
    );

    // 7. Verified online payment only + paid cancellation triggers customer, merchant, and SuperAdmin alert
    sentPayloads.length = 0;
    const onlineCheckoutRes = await requestJson('/orders/checkout', 'POST', custTok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'online',
      phone: '+91 9800001111',
    });
    assert.equal(onlineCheckoutRes.status, 201);
    const ordOnline = onlineCheckoutRes.body.data.order;
    const provOrdId = onlineCheckoutRes.body.data.paymentSession.providerOrderId;

    // Only order confirmation + merchant new order sent before payment verification; zero Payment Confirmed emails
    assert.equal(
      sentPayloads.filter(m => m.subject.includes('Payment Confirmed')).length,
      0
    );

    sentPayloads.length = 0;
    const verifyPayRes = await requestJson(
      `/payments/orders/${ordOnline._id}/mock-complete`,
      'POST',
      custTok,
      { providerOrderId: provOrdId, outcome: 'successful' }
    );
    assert.equal(verifyPayRes.status, 200);
    assert.equal(verifyPayRes.body.data.paymentStatus, 'paid');
    assert.ok(sentPayloads.some(m => m.to === custUser.email && m.subject.includes('Payment Confirmed')));
    assert.ok(sentPayloads.some(m => m.to === merchUser.email && m.subject.includes('Online Payment Received')));

    // Cancel paid order -> Customer + Merchant + SuperAdmin alert emails
    sentPayloads.length = 0;
    const cancelRes = await requestJson(`/orders/${ordOnline._id}/cancel`, 'POST', custTok, {
      reason: 'Ordered wrong roast',
    });
    assert.equal(cancelRes.status, 200);
    assert.ok(sentPayloads.some(m => m.to === custUser.email && m.subject.includes('Cancellation')));
    assert.ok(sentPayloads.some(m => m.to === merchUser.email && m.subject.includes('Cancelled')));
    assert.ok(
      sentPayloads.some(
        m =>
          m.to === superAdmin.email &&
          m.subject.includes('Platform Alert: Paid Order') &&
          m.html.includes(`/admin/orders?orderId=${ordOnline._id}`)
      ),
      'Expected concise platform alert email for SuperAdmin on paid order cancellation'
    );

    // 8. Cancellation request -> merchant email; decline -> customer email
    const ord3Res = await requestJson('/orders', 'POST', custTok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+91 9800001111',
    });
    const ord3 = ord3Res.body.data;
    await requestJson(`/orders/${ord3._id}/accept`, 'POST', merchTok, {});

    sentPayloads.length = 0;
    const reqCancelRes = await requestJson(`/orders/${ord3._id}/cancellation-request`, 'POST', custTok, {
      reason: 'Changed plans',
    });
    assert.equal(reqCancelRes.status, 201);
    assert.ok(
      sentPayloads.some(m => m.to === merchUser.email && m.subject.includes('Cancellation Request'))
    );

    sentPayloads.length = 0;
    const declRes = await requestJson(
      `/orders/${ord3._id}/cancellation-request/review`,
      'POST',
      merchTok,
      { action: 'reject', reason: 'Counter ready' }
    );
    assert.equal(declRes.status, 200);
    assert.ok(sentPayloads.some(m => m.to === custUser.email && m.subject.includes('Cancellation')));

    // 9. Pickup Ready + OTP email single dispatch check (no duplicate Ready email!)
    sentPayloads.length = 0;
    assert.equal(
      (await requestJson(`/orders/${ord3._id}/status`, 'PUT', merchTok, { status: 'Preparing' })).status,
      200
    );
    sentPayloads.length = 0;
    assert.equal(
      (await requestJson(`/orders/${ord3._id}/status`, 'PUT', merchTok, { status: 'Ready' })).status,
      200
    );
    const readyEmails = sentPayloads.filter(m => m.to === custUser.email);
    assert.equal(readyEmails.length, 1, 'Ready for Pickup OTP order must send strictly 1 Ready email');
    assert.ok(readyEmails[0].subject.includes('Pickup OTP'));

    // 10. Provider failure transient retry + permanent failure order safety
    let flakyCount = 0;
    setEmailTransportForTesting(async payload => {
      flakyCount += 1;
      if (flakyCount === 1) {
        return { sent: false, configured: true, provider: 'custom', error: 'Transient 503' };
      }
      sentPayloads.push(payload);
      return { sent: true, configured: true, provider: 'custom', providerMessageId: 'retry_ok_1' };
    });

    const retryResult = await dispatchTransactionalEmail({
      eventKey: `email:retry_test_${runId}`,
      eventType: 'registration',
      recipientRole: 'customer',
      recipientUserId: String(custUser._id),
      buildContent: ({ recipientName, brand }) =>
        buildRegistrationWelcomeEmailContent({ brand, recipientName, role: 'customer' }),
    });
    assert.equal(retryResult.sent, true);
    assert.equal(retryResult.attempts, 2);

    // Permanent outage MUST NOT break order placement!
    setEmailTransportForTesting(async () => ({
      sent: false,
      configured: true,
      provider: 'custom',
      error: 'Simulated SMTP hard failure',
    }));
    const resilientOrderRes = await requestJson('/orders', 'POST', custTok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+91 9800001111',
    });
    assert.equal(resilientOrderRes.status, 201, 'Order placement must succeed even if email provider fails permanently');

    // 11. Resend HTTP API format & header integration verification (using mocked globalThis.fetch)
    setEmailTransportForTesting(null);
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.EMAIL_API_KEY = 'fake_test_email_api_key_placeholder';
    process.env.EMAIL_FROM = 'orders@localhub.in';
    process.env.EMAIL_FROM_NAME = 'LocalHub India';

    const resendRequests: Array<{ url: string; auth: string; body: any }> = [];
    (globalThis as any).fetch = async (url: string, init: any) => {
      resendRequests.push({
        url: String(url),
        auth: init?.headers?.Authorization || '',
        body: JSON.parse(String(init?.body || '{}')),
      });
      return new Response(JSON.stringify({ id: 're_msg_999' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const resendResult = await dispatchTransactionalEmail({
      eventKey: `email:resend_check_${runId}`,
      eventType: 'registration',
      recipientRole: 'customer',
      recipientUserId: String(custUser._id),
      buildContent: ({ recipientName, brand }) =>
        buildRegistrationWelcomeEmailContent({ brand, recipientName, role: 'customer' }),
    });
    assert.equal(resendResult.sent, true);
    assert.equal(resendResult.provider, 'resend');
    assert.equal(resendResult.providerMessageId, 're_msg_999');
    assert.equal(resendRequests.length, 1);
    assert.equal(resendRequests[0].url, 'https://api.resend.com/emails');
    assert.equal(resendRequests[0].auth, 'Bearer fake_test_email_api_key_placeholder');
    assert.equal(resendRequests[0].body.from, 'LocalHub India <orders@localhub.in>');
    assert.deepEqual(resendRequests[0].body.to, [custUser.email]);

    console.log('ALL EMAIL NOTIFICATION TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
    setEmailTransportForTesting(null);
    for (const [k, v] of Object.entries(origEnv)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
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

runEmailNotificationsTests().catch(err => {
  console.error('EMAIL NOTIFICATIONS TEST FAILED:', err);
  process.exit(1);
});
