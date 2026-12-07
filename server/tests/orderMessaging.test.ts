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
  BusinessMessage,
  Category,
  Notification,
  Order,
  OrderConversation,
  OrderConversationMessage,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import messageRoutes from '../routes/message.routes.js';
import notificationRoutes from '../routes/notification.routes.js';
import orderMessagingRoutes from '../routes/orderMessaging.routes.js';
import orderRoutes from '../routes/order.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import { closeAllNotificationStreamsForTesting } from '../services/notificationRealtime.service.js';
import { clearOrderMessagingRateLimitsForTesting } from '../services/orderMessaging.service.js';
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

async function readSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  matcher: (ev: { event: string; data: any }) => boolean,
  timeoutMs = 3000
): Promise<Array<{ event: string; data: any }>> {
  const decoder = new TextDecoder();
  let buffer = '';
  const collected: Array<{ event: string; data: any }> = [];
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const remaining = Math.max(50, deadline - Date.now());
    const readPromise = reader.read();
    const timeoutPromise = new Promise<{ timeout: true }>(resolve =>
      setTimeout(() => resolve({ timeout: true }), remaining)
    );
    const raceResult: any = await Promise.race([readPromise, timeoutPromise]);
    if (raceResult?.timeout || raceResult?.done) break;

    buffer += decoder.decode(raceResult.value, { stream: true });
    let sepIdx: number;
    while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
      const rawBlock = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      if (!rawBlock.trim() || rawBlock.startsWith(':')) continue;
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of rawBlock.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) {
        try {
          const parsed = { event, data: JSON.parse(dataLines.join('\n')) };
          collected.push(parsed);
          if (matcher(parsed)) {
            return collected;
          }
        } catch {
          // ignore
        }
      }
    }
  }
  return collected;
}

async function runOrderMessagingTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_order_msg_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;
  const abortControllers: AbortController[] = [];

  try {
    setEmailTransportForTesting(null);
    clearOrderMessagingRateLimitsForTesting();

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
      BusinessMessage.init(),
      OrderConversation.init(),
      OrderConversationMessage.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/orders', orderRoutes);
    app.use('/api/order-messages', orderMessagingRoutes);
    app.use('/api/messages', messageRoutes);
    app.use('/api/notifications', notificationRoutes);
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

    // Seed actors
    const pwHash = await bcrypt.hash('Password#123', 10);
    const [superAdmin, regularAdmin, merchant, otherMerchant, customer, otherCustomer, courier] =
      await Promise.all([
        User.create({
          name: 'Platform SuperAdmin',
          email: `sa_chat_${runId}@localhub.test`,
          password: pwHash,
          role: 'superadmin',
          status: 'active',
        }),
        User.create({
          name: 'Legacy Admin',
          email: `adm_chat_${runId}@localhub.test`,
          password: pwHash,
          role: 'admin',
          status: 'active',
        }),
        User.create({
          name: 'Ravi Store Owner',
          email: `merch_chat_${runId}@localhub.test`,
          phone: '+919811111111',
          password: pwHash,
          role: 'business_owner',
          status: 'active',
        }),
        User.create({
          name: 'Other Store Owner',
          email: `other_merch_chat_${runId}@localhub.test`,
          phone: '+919822222222',
          password: pwHash,
          role: 'business_owner',
          status: 'active',
        }),
        User.create({
          name: 'Meera Buyer',
          email: `cust_chat_${runId}@localhub.test`,
          phone: '+919876540001',
          password: pwHash,
          role: 'customer',
          status: 'active',
        }),
        User.create({
          name: 'Unrelated Shopper',
          email: `other_cust_chat_${runId}@localhub.test`,
          phone: '+919876540002',
          password: pwHash,
          role: 'customer',
          status: 'active',
        }),
        User.create({
          name: 'Delivery Rider',
          email: `rider_chat_${runId}@localhub.test`,
          password: pwHash,
          role: 'delivery_person',
          status: 'active',
        }),
      ]);

    const secret = getJwtSecret();
    const signToken = (u: any) =>
      jwt.sign({ id: String(u._id), role: u.role, tokenVersion: 0 }, secret, { expiresIn: '1h' });

    const saToken = signToken(superAdmin);
    const adminToken = signToken(regularAdmin);
    const merchToken = signToken(merchant);
    const otherMerchToken = signToken(otherMerchant);
    const custToken = signToken(customer);
    const otherCustToken = signToken(otherCustomer);
    const courierToken = signToken(courier);

    await PlatformSetting.create({
      key: 'global',
      notificationConfig: { inAppEnabled: true },
    });

    await Category.create({
      name: 'Fresh Produce',
      slug: `fresh-produce-chat-${runId}`,
      isActive: true,
    });

    const business = await Business.create({
      owner: String(merchant._id),
      name: 'GreenLeaf Grocers',
      slug: `greenleaf-${runId}`,
      category: 'Fresh Produce',
      phone: '+919811111199',
      email: `store_chat_${runId}@localhub.test`,
      address: '21 Park Avenue',
      city: 'Bengaluru',
      status: 'active',
      deliveryAvailable: true,
      pickupAvailable: true,
    });

    const otherBusiness = await Business.create({
      owner: String(otherMerchant._id),
      name: 'Other Mart',
      slug: `other-mart-${runId}`,
      category: 'Fresh Produce',
      phone: '+919822222299',
      email: `other_store_chat_${runId}@localhub.test`,
      address: '99 Second St',
      city: 'Bengaluru',
      status: 'active',
      deliveryAvailable: true,
      pickupAvailable: true,
    });

    const product = await Product.create({
      business: String(business._id),
      name: 'Alphonso Mangoes 1kg',
      price: 380,
      category: 'Fresh Produce',
      stock: 40,
      inStock: true,
      status: 'active',
    });

    // Place eligible active order as Meera
    const placeRes = await requestJson('/orders', 'POST', custToken, {
      businessId: String(business._id),
      items: [{ product: String(product._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+919876540001',
    });
    assert.equal(placeRes.status, 201);
    const activeOrder = placeRes.body.data;
    const activeOrderId = String(activeOrder._id);

    // -----------------------------------------------------------------------
    // 1. Conversation Creation + Duplicate Prevention Under Concurrency
    // -----------------------------------------------------------------------
    const [c1, c2, c3] = await Promise.all([
      requestJson(`/order-messages/conversations/order/${activeOrderId}`, 'POST', custToken),
      requestJson(`/order-messages/conversations/order/${activeOrderId}`, 'POST', custToken),
      requestJson(`/order-messages/conversations/order/${activeOrderId}`, 'POST', merchToken),
    ]);
    assert.ok([200, 201].includes(c1.status));
    assert.ok([200, 201].includes(c2.status));
    assert.ok([200, 201].includes(c3.status));
    const conversationId = String(c1.body.data._id);
    assert.equal(String(c2.body.data._id), conversationId);
    assert.equal(String(c3.body.data._id), conversationId);

    const convCount = await OrderConversation.countDocuments({ order: activeOrderId });
    assert.equal(convCount, 1, 'Duplicate conversations for same order must be prevented');

    // Ensure private PII (customer/merchant phones & emails) are never leaked inside conversation model response
    const serializedConv = JSON.stringify(c1.body.data);
    assert.ok(!serializedConv.includes('9876540001'));
    assert.ok(!serializedConv.includes('9811111111'));
    assert.ok(!serializedConv.includes('cust_chat_'));
    assert.ok(!serializedConv.includes('merch_chat_'));

    // -----------------------------------------------------------------------
    // 2. Strict Authorization & Access Isolation
    // -----------------------------------------------------------------------
    const unauthRes = await requestJson(`/order-messages/conversations/${conversationId}`);
    assert.equal(unauthRes.status, 401);

    for (const [label, tok] of [
      ['Unrelated Customer', otherCustToken],
      ['Unrelated Merchant', otherMerchToken],
      ['Delivery Courier', courierToken],
      ['Regular Admin', adminToken],
      ['SuperAdmin (unrestricted direct endpoint)', saToken],
    ] as const) {
      const openAttempt = await requestJson(
        `/order-messages/conversations/order/${activeOrderId}`,
        'POST',
        tok
      );
      assert.equal(openAttempt.status, 403, `${label} must be denied 403 opening conversation`);

      const readAttempt = await requestJson(
        `/order-messages/conversations/${conversationId}/messages`,
        'GET',
        tok
      );
      assert.equal(readAttempt.status, 403, `${label} must be denied 403 reading messages`);

      const sendAttempt = await requestJson(
        `/order-messages/conversations/${conversationId}/messages`,
        'POST',
        tok,
        { content: 'Intrusion attempt' }
      );
      assert.equal(sendAttempt.status, 403, `${label} must be denied 403 sending messages`);
    }

    // Merchant cannot list another merchant's business conversations
    const wrongBizList = await requestJson(
      `/order-messages/conversations?scope=merchant&businessId=${String(otherBusiness._id)}`,
      'GET',
      merchToken
    );
    assert.equal(wrongBizList.status, 403);

    // Unauthorized SSE stream join is rejected before upgrade (403)
    const badStreamRes = await fetch(
      `${baseUrl}/order-messages/stream?conversationId=${encodeURIComponent(conversationId)}`,
      { headers: { Authorization: `Bearer ${otherCustToken}` } }
    );
    assert.equal(badStreamRes.status, 403);

    // -----------------------------------------------------------------------
    // 3. Real-Time SSE Streaming (Customer <-> Merchant Only)
    // -----------------------------------------------------------------------
    const merchAbort = new AbortController();
    const otherAbort = new AbortController();
    abortControllers.push(merchAbort, otherAbort);

    const merchStreamRes = await fetch(
      `${baseUrl}/order-messages/stream?conversationId=${encodeURIComponent(conversationId)}`,
      { headers: { Authorization: `Bearer ${merchToken}` }, signal: merchAbort.signal }
    );
    assert.equal(merchStreamRes.status, 200);
    const merchReader = merchStreamRes.body!.getReader();

    // Unrelated customer listens on their own global stream -> must NEVER receive activeOrder messages
    const otherStreamRes = await fetch(`${baseUrl}/order-messages/stream`, {
      headers: { Authorization: `Bearer ${otherCustToken}` },
      signal: otherAbort.signal,
    });
    assert.equal(otherStreamRes.status, 200);
    const otherReader = otherStreamRes.body!.getReader();

    // Drain initial connected frames cleanly
    await readSseEventsUntil(merchReader, ev => ev.event === 'connected', 1500);
    await readSseEventsUntil(otherReader, ev => ev.event === 'connected', 1500);

    // Customer sends message -> merchant SSE stream receives order_message:created in real time
    const send1Res = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: 'Please pack ripe mangoes carefully!' }
    );
    assert.equal(send1Res.status, 201);
    const msg1 = send1Res.body.data.message;
    assert.equal(msg1.senderRole, 'customer');
    assert.equal(msg1.isRead, false);

    const merchSseEvents = await readSseEventsUntil(
      merchReader,
      ev => ev.event === 'order_message:created',
      2500
    );
    assert.ok(
      merchSseEvents.some(
        ev =>
          ev.event === 'order_message:created' &&
          ev.data?.message?._id === msg1._id &&
          ev.data?.message?.content === 'Please pack ripe mangoes carefully!'
      ),
      'Authorized merchant must receive real-time SSE message'
    );

    const otherLeakCheck = await readSseEventsUntil(otherReader, () => true, 250);
    assert.equal(
      otherLeakCheck.length,
      0,
      'Unrelated customer SSE stream must receive zero frames for private order'
    );

    // -----------------------------------------------------------------------
    // 4. Notification Separation (Recipient Only, Never Sender, Respects Opt-Out)
    // -----------------------------------------------------------------------
    const merchNotifs = await Notification.find({
      user: String(merchant._id),
      type: 'message',
      eventType: 'order_message',
    }).lean();
    assert.equal(merchNotifs.length, 1);
    assert.ok(merchNotifs[0].title.includes(activeOrder.orderNumber));
    assert.ok(
      !merchNotifs[0].message.includes('Please pack ripe mangoes carefully!'),
      'Notification summary must remain separate from private conversation text'
    );

    const custSelfNotifs = await Notification.find({
      user: String(customer._id),
      type: 'message',
      eventType: 'order_message',
    }).lean();
    assert.equal(custSelfNotifs.length, 0, 'Sender must not be notified about their own message');

    // Test user preference opt-out for order chat bell alerts
    const prefMuteRes = await requestJson('/notifications/preferences', 'PUT', custToken, {
      inAppMessageAlertsEnabled: false,
    });
    assert.equal(prefMuteRes.status, 200);
    assert.equal(prefMuteRes.body.data.userPreferences.inAppMessageAlertsEnabled, false);

    // Merchant replies -> unread count rises for customer, customer receives no bell notification while muted
    const reply1Res = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      merchToken,
      { content: 'Yes, handpicked fresh batch ready for you!' }
    );
    assert.equal(reply1Res.status, 201);

    const custNotifsWhileMuted = await Notification.find({
      user: String(customer._id),
      eventType: 'order_message',
    }).lean();
    assert.equal(
      custNotifsWhileMuted.length,
      0,
      'Muted inAppMessageAlertsEnabled preference must suppress message bell alert'
    );

    // Unmute & verify customer unread count + merchant read sync
    await requestJson('/notifications/preferences', 'PUT', custToken, {
      inAppMessageAlertsEnabled: true,
    });

    const merchUnreadRes = await requestJson(
      `/order-messages/unread-count?scope=merchant&businessId=${String(business._id)}`,
      'GET',
      merchToken
    );
    assert.equal(merchUnreadRes.status, 200);
    assert.equal(merchUnreadRes.body.unreadCount, 1);

    const custUnreadRes = await requestJson(
      '/order-messages/unread-count?scope=customer',
      'GET',
      custToken
    );
    assert.equal(custUnreadRes.status, 200);
    assert.equal(custUnreadRes.body.unreadCount, 1);

    // Merchant marks read -> merchant unread resets cleanly to 0 and SSE emits read event
    const merchMarkReadRes = await requestJson(
      `/order-messages/conversations/${conversationId}/read`,
      'PUT',
      merchToken
    );
    assert.equal(merchMarkReadRes.status, 200);
    assert.equal(merchMarkReadRes.body.data.modifiedCount, 1);
    assert.equal(merchMarkReadRes.body.data.totalUnreadCount, 0);

    const readVerifyMsg = await OrderConversationMessage.findById(msg1._id).lean();
    assert.equal(readVerifyMsg!.isRead, true);
    assert.ok(readVerifyMsg!.readAt);

    merchAbort.abort();
    otherAbort.abort();

    // -----------------------------------------------------------------------
    // 5. Validation, XSS Sanitization, Spoof Protection & Pagination
    // -----------------------------------------------------------------------
    const blankRes = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: '    ' }
    );
    assert.equal(blankRes.status, 400);

    const pureXssRes = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: '<script>alert("xss")</script>' }
    );
    assert.equal(pureXssRes.status, 400);

    const longRes = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: 'A'.repeat(1501) }
    );
    assert.equal(longRes.status, 400);
    assert.equal(longRes.body.code, 'MESSAGE_TOO_LONG');

    const attachRes = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: 'Checking file block', attachments: [{ fileName: 'evil.exe' }] }
    );
    assert.equal(attachRes.status, 400);
    assert.equal(attachRes.body.code, 'ATTACHMENTS_NOT_SUPPORTED');

    const spoofRes = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: 'Trying spoof', senderRole: 'merchant' }
    );
    assert.equal(spoofRes.status, 403);
    assert.equal(spoofRes.body.code, 'FORBIDDEN_SENDER_SPOOFING');

    const mixedXssRes = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: '<img src=x onerror=alert(1)> Pickup around 5 PM please' }
    );
    assert.equal(mixedXssRes.status, 201);
    assert.equal(mixedXssRes.body.data.message.content, 'Pickup around 5 PM please');

    // Add 4 more messages so total = 7, verify pagination page 1 (newest 3), page 2 (3), page 3 (1)
    for (let i = 1; i <= 4; i++) {
      const mRes = await requestJson(
        `/order-messages/conversations/${conversationId}/messages`,
        'POST',
        i % 2 === 0 ? merchToken : custToken,
        { content: `Follow-up msg #${i}` }
      );
      assert.equal(mRes.status, 201);
    }

    const p1 = await requestJson(
      `/order-messages/conversations/${conversationId}/messages?page=1&limit=3`,
      'GET',
      custToken
    );
    assert.equal(p1.status, 200);
    assert.equal(p1.body.data.messages.length, 3);
    assert.equal(p1.body.data.pagination.total, 7);
    assert.equal(p1.body.data.pagination.hasMoreOlder, true);
    assert.equal(p1.body.data.messages[2].content, 'Follow-up msg #4');

    const p3 = await requestJson(
      `/order-messages/conversations/${conversationId}/messages?page=3&limit=3`,
      'GET',
      custToken
    );
    assert.equal(p3.status, 200);
    assert.equal(p3.body.data.messages.length, 1);
    assert.equal(p3.body.data.pagination.hasMoreOlder, false);
    assert.equal(p3.body.data.messages[0].content, 'Please pack ripe mangoes carefully!');

    // -----------------------------------------------------------------------
    // 6. SuperAdmin Audited Moderation Access (Reason Required + Immutable AuditLog)
    // -----------------------------------------------------------------------
    const badReasonAudit = await requestJson(
      `/admin/superadmin/order-conversations/order/${activeOrderId}?reason=short`,
      'GET',
      saToken
    );
    assert.equal(badReasonAudit.status, 400);
    assert.equal(badReasonAudit.body.code, 'MODERATION_REASON_REQUIRED');

    const nonSaAudit = await requestJson(
      `/admin/superadmin/order-conversations/order/${activeOrderId}?reason=Legitimate+audit+check`,
      'GET',
      adminToken
    );
    assert.equal(nonSaAudit.status, 403);

    const okAudit = await requestJson(
      `/admin/superadmin/order-conversations/order/${activeOrderId}?reason=${encodeURIComponent(
        'Investigating customer complaint DISP-901'
      )}`,
      'GET',
      saToken
    );
    assert.equal(okAudit.status, 200);
    assert.equal(okAudit.body.data.auditRecorded, true);
    assert.equal(okAudit.body.data.messages.length, 7);

    const modAuditLog = await AuditLog.findOne({
      action: 'order_conversation.moderation_viewed',
      targetId: conversationId,
    }).lean();
    assert.ok(modAuditLog);
    assert.equal(modAuditLog!.reason, 'Investigating customer complaint DISP-901');
    assert.ok(
      !JSON.stringify(modAuditLog).includes('Please pack ripe mangoes carefully!'),
      'Audit log must record access without duplicating private chat message body'
    );

    // -----------------------------------------------------------------------
    // 7. Cancelled Order Read-Only Policy & Preserved Storefront Inquiry Flow
    // -----------------------------------------------------------------------
    const cancelRes = await requestJson(`/orders/${activeOrderId}/cancel`, 'POST', custToken, {
      reason: 'Need to change delivery day',
    });
    assert.equal(cancelRes.status, 200);

    // History remains readable
    const afterCancelRead = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'GET',
      custToken
    );
    assert.equal(afterCancelRead.status, 200);
    assert.equal(afterCancelRead.body.data.conversation.canSend, false);

    // New messages rejected cleanly with 409 CONVERSATION_READ_ONLY
    const afterCancelWrite = await requestJson(
      `/order-messages/conversations/${conversationId}/messages`,
      'POST',
      custToken,
      { content: 'Trying to message after cancellation' }
    );
    assert.equal(afterCancelWrite.status, 409);
    assert.equal(afterCancelWrite.body.code, 'CONVERSATION_READ_ONLY');

    // Legacy storefront inquiry route remains fully intact
    const inquiryRes = await requestJson('/messages', 'POST', undefined, {
      businessId: String(business._id),
      name: 'Walk-in Guest',
      email: 'guest@example.com',
      message: 'Do you carry organic honey in stock?',
    });
    assert.equal(inquiryRes.status, 201);
    const merchBizMsgs = await requestJson(
      `/messages/business/${String(business._id)}`,
      'GET',
      merchToken
    );
    assert.equal(merchBizMsgs.status, 200);
    assert.equal(merchBizMsgs.body.data.length, 1);

    // -----------------------------------------------------------------------
    // 8. Completed Order 7-Day Follow-up Window + Fallback API Fetching
    // -----------------------------------------------------------------------
    const compOrder = await Order.create({
      orderNumber: `LH-COMP-${runId}`,
      customer: String(customer._id),
      customerName: customer.name,
      customerEmail: customer.email,
      business: String(business._id),
      businessName: business.name,
      items: [
        {
          product: String(product._id),
          name: product.name,
          price: 380,
          quantity: 1,
          subtotal: 380,
        },
      ],
      subtotal: 380,
      deliveryFee: 0,
      totalAmount: 380,
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      paymentStatus: 'paid',
      orderStatus: 'Completed',
      deliveredAt: new Date(),
    });
    const compOpen = await requestJson(
      `/order-messages/conversations/order/${String(compOrder._id)}`,
      'POST',
      custToken
    );
    assert.equal(compOpen.status, 201);
    assert.equal(compOpen.body.data.canSend, true);

    const compSend = await requestJson(
      `/order-messages/conversations/${String(compOpen.body.data._id)}/messages`,
      'POST',
      custToken,
      { content: 'Thank you, mangoes tasted great!' }
    );
    assert.equal(compSend.status, 201);

    // Simulate >7 days post-delivery expiry -> becomes read-only
    const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await Order.updateOne(
      { _id: compOrder._id },
      { $set: { deliveredAt: eightDaysAgo, updatedAt: eightDaysAgo } }
    );
    const expiredWrite = await requestJson(
      `/order-messages/conversations/${String(compOpen.body.data._id)}/messages`,
      'POST',
      custToken,
      { content: 'One more message after 8 days' }
    );
    assert.equal(expiredWrite.status, 409);
    assert.equal(expiredWrite.body.code, 'CONVERSATION_READ_ONLY');

    // -----------------------------------------------------------------------
    // 9. Per-User Send Rate Limiting (429) & Security Audit Logging
    // -----------------------------------------------------------------------
    const freshOrder = await Order.create({
      orderNumber: `LH-RATE-${runId}`,
      customer: String(customer._id),
      customerName: customer.name,
      customerEmail: customer.email,
      business: String(business._id),
      businessName: business.name,
      items: [
        {
          product: String(product._id),
          name: product.name,
          price: 380,
          quantity: 1,
          subtotal: 380,
        },
      ],
      subtotal: 380,
      deliveryFee: 0,
      totalAmount: 380,
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      paymentStatus: 'pending',
      orderStatus: 'Accepted',
    });
    const freshConvRes = await requestJson(
      `/order-messages/conversations/order/${String(freshOrder._id)}`,
      'POST',
      custToken
    );
    assert.equal(freshConvRes.status, 201);
    const freshConvId = String(freshConvRes.body.data._id);

    clearOrderMessagingRateLimitsForTesting();
    for (let i = 1; i <= 25; i++) {
      const okBurst = await requestJson(
        `/order-messages/conversations/${freshConvId}/messages`,
        'POST',
        custToken,
        { content: `Burst check ${i}` }
      );
      assert.equal(okBurst.status, 201);
    }
    const rateLimitedRes = await requestJson(
      `/order-messages/conversations/${freshConvId}/messages`,
      'POST',
      custToken,
      { content: 'Burst message 26 should rate limit' }
    );
    assert.equal(rateLimitedRes.status, 429);
    assert.equal(rateLimitedRes.body.code, 'RATE_LIMIT_EXCEEDED');

    const rateAudit = await AuditLog.findOne({
      action: 'order_conversation.rate_limited',
      targetId: freshConvId,
    }).lean();
    assert.ok(rateAudit);
    assert.ok(!JSON.stringify(rateAudit).includes('Burst message 26'));

    console.log('ALL_ORDER_MESSAGING_TESTS_PASSED');
  } finally {
    abortControllers.forEach(c => c.abort());
    closeAllNotificationStreamsForTesting();
    clearOrderMessagingRateLimitsForTesting();
    setEmailTransportForTesting(null);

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

runOrderMessagingTests().catch(err => {
  console.error('ORDER_MESSAGING_TEST_FAILED', err);
  process.exit(1);
});
