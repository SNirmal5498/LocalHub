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
  Notification,
  Order,
  PlatformSetting,
  Product,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import notificationRoutes from '../routes/notification.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import {
  closeAllNotificationStreamsForTesting,
  getActiveNotificationStreamCount,
} from '../services/notificationRealtime.service.js';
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

async function runOrderNotificationsTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_order_notif_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;
  const origGatewayMode = process.env.PAYMENT_GATEWAY_MODE;

  try {
    process.env.PAYMENT_GATEWAY_MODE = 'mock';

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
    app.use('/api/payments', paymentRoutes);
    app.use('/api/notifications', notificationRoutes);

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

    const passHash = await bcrypt.hash('NotifTest#123', 10);
    const [custA, custB, merchA, merchB, superAdmin] = await Promise.all([
      User.create({
        name: 'Alice Customer',
        email: `cust_a_${runId}@example.com`,
        phone: '+91 9811111111',
        password: passHash,
        role: 'customer',
        status: 'active',
      }),
      User.create({
        name: 'Bob Customer',
        email: `cust_b_${runId}@example.com`,
        phone: '+91 9822222222',
        password: passHash,
        role: 'customer',
        status: 'active',
      }),
      User.create({
        name: 'Owner One',
        email: `merch_a_${runId}@example.com`,
        phone: '+91 9833333333',
        password: passHash,
        role: 'business_owner',
        status: 'active',
      }),
      User.create({
        name: 'Unrelated Owner Two',
        email: `merch_b_${runId}@example.com`,
        phone: '+91 9844444444',
        password: passHash,
        role: 'business_owner',
        status: 'active',
      }),
      User.create({
        name: 'SuperAdmin User',
        email: `sa_${runId}@example.com`,
        phone: '+91 9855555555',
        password: passHash,
        role: 'superadmin',
        status: 'active',
      }),
    ]);

    const sign = (u: any) =>
      jwt.sign({ id: String(u._id), type: 'access', tokenVersion: 0 }, getJwtSecret(), {
        algorithm: 'HS256',
        expiresIn: '15m',
      });

    const custATok = sign(custA);
    const custBTok = sign(custB);
    const merchATok = sign(merchA);
    const merchBTok = sign(merchB);
    const saTok = sign(superAdmin);

    const storeA = await Business.create({
      owner: String(merchA._id),
      name: 'Bistro One',
      slug: `bistro-one-${runId}`,
      category: 'Food & Bakery',
      phone: '+91 8040001001',
      email: `store_a_${runId}@example.com`,
      address: '45 Church St',
      city: 'Bengaluru',
      status: 'active',
      deliveryAvailable: true,
      pickupAvailable: true,
    });

    const prodA = await Product.create({
      business: String(storeA._id),
      name: 'Sourdough Loaf',
      price: 300,
      category: 'Food & Bakery',
      inStock: true,
      stock: 30,
      status: 'active',
    });

    // 1. Live SSE real-time stream subscribed by Customer A
    const sseEvents: Array<{ event: string; data: any }> = [];
    const sseAbort = new AbortController();
    const sseRes = await fetch(`${baseUrl}/notifications/stream`, {
      headers: { Authorization: `Bearer ${custATok}` },
      signal: sseAbort.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.body);
    assert.ok(getActiveNotificationStreamCount(String(custA._id)) >= 1);

    const sseReader = sseRes.body!.getReader();
    const sseDecoder = new TextDecoder();
    let sseBuffer = '';
    const sseLoop = (async () => {
      try {
        while (true) {
          const { done, value } = await sseReader.read();
          if (done) break;
          sseBuffer += sseDecoder.decode(value, { stream: true });
          let idx: number;
          while ((idx = sseBuffer.indexOf('\n\n')) !== -1) {
            const raw = sseBuffer.slice(0, idx);
            sseBuffer = sseBuffer.slice(idx + 2);
            if (!raw.trim() || raw.startsWith(':')) continue;
            let ev = 'message';
            let dataStr = '';
            for (const line of raw.split(/\r?\n/)) {
              if (line.startsWith('event:')) ev = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (dataStr) {
              sseEvents.push({ event: ev, data: JSON.parse(dataStr) });
            }
          }
        }
      } catch {
        // Expected abort cleanly
      }
    })();

    // Give stream handshake 50ms to flush connected frame
    await new Promise(r => setTimeout(r, 80));
    assert.ok(sseEvents.some(e => e.event === 'connected'), 'Expected initial SSE connected frame');

    // 2. Customer A places an order -> Customer A + Merchant A notified cleanly, Unrelated Merchant B receives ZERO, SuperAdmin not spammed!
    const idemKey = `order-place-${runId}`;
    const createOrderRes = await requestJson('/orders', 'POST', custATok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 2 }],
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'merchant',
      paymentMethod: 'cod',
      phone: '+91 9811111111',
      deliveryAddress: {
        street: '99 Secret Private Lane',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
      },
      idempotencyKey: idemKey,
    });
    assert.equal(createOrderRes.status, 201);
    const order1 = createOrderRes.body.data;

    // Duplicate idempotent replay MUST NOT duplicate notifications
    const replayOrderRes = await requestJson('/orders', 'POST', custATok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 2 }],
      deliveryType: 'delivery',
      deliveryFulfillmentMode: 'merchant',
      paymentMethod: 'cod',
      phone: '+91 9811111111',
      deliveryAddress: {
        street: '99 Secret Private Lane',
        city: 'Bengaluru',
        state: 'KA',
        postalCode: '560001',
      },
      idempotencyKey: idemKey,
    });
    assert.equal(replayOrderRes.status, 200);
    assert.equal(replayOrderRes.body.idempotentReplay, true);

    // Direct duplicate event dispatch also deduplicated via eventKey unique sparse index!
    await notifyOrderPlacedNotifications({
      order: order1,
      businessOwnerId: String(merchA._id),
      businessName: storeA.name,
      customerName: custA.name,
    });

    await new Promise(r => setTimeout(r, 100));

    const custANotifs = await requestJson('/notifications?limit=20', 'GET', custATok);
    assert.equal(custANotifs.status, 200);
    assert.equal(custANotifs.body.data.length, 1, 'Expected strictly 1 customer order_placed notification');
    assert.equal(custANotifs.body.data[0].recipientRole, 'customer');
    assert.equal(custANotifs.body.data[0].relatedOrder, String(order1._id));
    assert.ok(custANotifs.body.data[0].title.includes('Placed'));
    // Ensure zero sensitive customer phone or full street address leaks in notification payload
    const custSerialized = JSON.stringify(custANotifs.body.data[0]);
    assert.ok(!custSerialized.includes('9811111111'), 'Must not leak phone number');
    assert.ok(!custSerialized.includes('Secret Private Lane'), 'Must not leak street address');

    // Verify SSE streamed the newly placed notification live to Customer A
    assert.ok(
      sseEvents.some(
        e => e.event === 'notification:created' && e.data?.notification?.relatedOrder === String(order1._id)
      ),
      'Expected live SSE notification:created for order placement'
    );

    const merchANotifs = await requestJson('/notifications', 'GET', merchATok);
    assert.equal(merchANotifs.status, 200);
    assert.equal(merchANotifs.body.data.length, 1, 'Expected strictly 1 merchant New Order notification');
    assert.equal(merchANotifs.body.data[0].recipientRole, 'merchant');
    assert.ok(merchANotifs.body.data[0].title.includes(`New Order #${order1.orderNumber}`));

    // Unrelated Merchant B & unrelated Customer B & SuperAdmin have ZERO notifications from normal placement
    const merchBNotifs = await requestJson('/notifications', 'GET', merchBTok);
    assert.equal(merchBNotifs.body.data.length, 0);
    const custBNotifs = await requestJson('/notifications', 'GET', custBTok);
    assert.equal(custBNotifs.body.data.length, 0);
    const saBeforeAlerts = await requestJson('/notifications', 'GET', saTok);
    assert.equal(saBeforeAlerts.body.data.length, 0, 'Routine order placement should not spam SuperAdmin');

    // 3. Cross-user notification access & validation guards
    const unauthNotif = await requestJson('/notifications', 'GET');
    assert.equal(unauthNotif.status, 401);

    const merchANotifId = merchANotifs.body.data[0]._id;
    const crossRead = await requestJson(`/notifications/${merchANotifId}/read`, 'PUT', merchBTok);
    assert.equal(crossRead.status, 403);
    assert.equal(crossRead.body.code, 'UNAUTHORIZED_NOTIFICATION_ACCESS');

    const crossDelete = await requestJson(`/notifications/${merchANotifId}`, 'DELETE', custATok);
    assert.equal(crossDelete.status, 403);

    const badIdRead = await requestJson('/notifications/bad$id!/read', 'PUT', custATok);
    assert.equal(badIdRead.status, 400);
    assert.equal(badIdRead.body.code, 'INVALID_NOTIFICATION_ID');

    const badQueryPage = await requestJson('/notifications?page=0', 'GET', custATok);
    assert.equal(badQueryPage.status, 400);
    assert.equal(badQueryPage.body.code, 'INVALID_PAGE');

    const badFilter = await requestJson('/notifications?filter=other_user', 'GET', custATok);
    assert.equal(badFilter.status, 400);
    assert.equal(badFilter.body.code, 'INVALID_FILTER');

    // 4. Status transitions generate customer notifications cleanly without spamming SuperAdmin
    const acceptRes = await requestJson(`/orders/${order1._id}/accept`, 'POST', merchATok, {});
    assert.equal(acceptRes.status, 200);

    const prepRes = await requestJson(`/orders/${order1._id}/status`, 'PUT', merchATok, {
      status: 'Preparing',
    });
    assert.equal(prepRes.status, 200);

    const readyRes = await requestJson(`/orders/${order1._id}/status`, 'PUT', merchATok, {
      status: 'Ready',
    });
    assert.equal(readyRes.status, 200);

    const outRes = await requestJson(`/orders/${order1._id}/status`, 'PUT', merchATok, {
      status: 'Out for Delivery',
    });
    assert.equal(outRes.status, 200);

    const compRes = await requestJson(`/orders/${order1._id}/status`, 'PUT', merchATok, {
      status: 'Completed',
    });
    assert.equal(compRes.status, 200);

    const saAfterRoutine = await requestJson('/notifications', 'GET', saTok);
    assert.equal(saAfterRoutine.body.data.length, 0, 'Routine merchant fulfilment must not notify SuperAdmin');

    // Pagination + unread count check for Customer A (Placed + Accepted + Preparing + Ready + Out for Delivery + Completed = 6)
    const custAPage1 = await requestJson('/notifications?page=1&limit=2&filter=order', 'GET', custATok);
    assert.equal(custAPage1.status, 200);
    assert.equal(custAPage1.body.data.length, 2);
    assert.equal(custAPage1.body.pagination.total, 6);
    assert.equal(custAPage1.body.pagination.totalPages, 3);
    assert.equal(custAPage1.body.unreadCount, 6);

    const unreadCountApi = await requestJson('/notifications/unread-count', 'GET', custATok);
    assert.equal(unreadCountApi.status, 200);
    assert.equal(unreadCountApi.body.unreadCount, 6);

    // Mark 1 read -> unreadCount becomes 5, mark all read -> 0, delete -> total 5
    const firstId = custAPage1.body.data[0]._id;
    const markOneRes = await requestJson(`/notifications/${firstId}/read`, 'PUT', custATok);
    assert.equal(markOneRes.status, 200);
    assert.equal(markOneRes.body.data.isRead, true);
    assert.equal(markOneRes.body.unreadCount, 5);

    const markAllRes = await requestJson('/notifications/read-all', 'PUT', custATok);
    assert.equal(markAllRes.status, 200);
    assert.equal(markAllRes.body.unreadCount, 0);

    const delRes = await requestJson(`/notifications/${firstId}`, 'DELETE', custATok);
    assert.equal(delRes.status, 200);
    const delMissing = await requestJson(`/notifications/${firstId}`, 'DELETE', custATok);
    assert.equal(delMissing.status, 404);

    // 5. Customer cancellation request -> Merchant notified; Merchant decline -> Customer notified; Ready for Pickup notified
    const order2Res = await requestJson('/orders', 'POST', custATok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+91 9811111111',
    });
    assert.equal(order2Res.status, 201, JSON.stringify(order2Res.body));
    const order2 = order2Res.body.data;
    assert.equal((await requestJson(`/orders/${order2._id}/accept`, 'POST', merchATok, {})).status, 200);

    const cancelReqRes = await requestJson(`/orders/${order2._id}/cancellation-request`, 'POST', custATok, {
      reason: 'Changed my mind',
    });
    assert.equal(cancelReqRes.status, 201);

    const reviewCancelRes = await requestJson(
      `/orders/${order2._id}/cancellation-request/review`,
      'POST',
      merchATok,
      { action: 'reject', reason: 'Already packed at counter' }
    );
    assert.equal(reviewCancelRes.status, 200);

    assert.equal((await requestJson(`/orders/${order2._id}/status`, 'PUT', merchATok, { status: 'Preparing' })).status, 200);
    assert.equal((await requestJson(`/orders/${order2._id}/status`, 'PUT', merchATok, { status: 'Ready' })).status, 200);

    const merchNotifsAfterCancelReq = await requestJson('/notifications', 'GET', merchATok);
    assert.ok(
      merchNotifsAfterCancelReq.body.data.some(
        (n: any) =>
          n.relatedOrder === String(order2._id) &&
          n.eventType === 'cancellation_requested'
      )
    );
    const custNotifsAfterDecline = await requestJson('/notifications', 'GET', custATok);
    assert.ok(
      custNotifsAfterDecline.body.data.some(
        (n: any) =>
          n.relatedOrder === String(order2._id) &&
          n.eventType === 'cancellation_reviewed' &&
          n.title.includes('Declined')
      )
    );

    // 6. Verified Online Payment -> Verified notification delivered cleanly; paid cancellation alerts SuperAdmin
    const onlineOrderRes = await requestJson('/orders/checkout', 'POST', custATok, {
      businessId: String(storeA._id),
      items: [{ product: String(prodA._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'online',
      phone: '+91 9811111111',
    });
    assert.equal(onlineOrderRes.status, 201);
    const onlineOrd = onlineOrderRes.body.data.order;
    const providerOrderId = onlineOrderRes.body.data.paymentSession.providerOrderId;

    // Before verified gateway confirmation, no Payment Confirmed notification exists
    const beforePayNotifs = await Notification.countDocuments({
      relatedOrder: String(onlineOrd._id),
      eventType: 'payment_updated',
    });
    assert.equal(beforePayNotifs, 0);

    const simPaidRes = await requestJson(
      `/payments/orders/${onlineOrd._id}/mock-complete`,
      'POST',
      custATok,
      { providerOrderId, outcome: 'successful' }
    );
    assert.equal(simPaidRes.status, 200, JSON.stringify(simPaidRes.body));
    assert.equal(simPaidRes.body.data.paymentStatus, 'paid');

    const afterPayNotifs = await Notification.find({
      relatedId: String(onlineOrd._id),
      eventType: 'payment_updated',
    }).lean();
    assert.equal(afterPayNotifs.length, 2, 'Expected verified payment notifications for customer & merchant');

    // Paid order cancellation triggers SuperAdmin platform alert
    const cancelPaidRes = await requestJson(`/orders/${onlineOrd._id}/cancel`, 'POST', custATok, {
      reason: 'Customer requested cancellation after payment',
    });
    assert.equal(cancelPaidRes.status, 200);

    const saAlerts = await requestJson('/notifications', 'GET', saTok);
    assert.ok(
      saAlerts.body.data.some(
        (n: any) =>
          n.recipientRole === 'superadmin' &&
          n.relatedOrder === String(onlineOrd._id) &&
          n.title.includes('Platform Alert: Paid Order')
      ),
      'Expected SuperAdmin alert when a paid order is cancelled'
    );

    // 7. Resilience test: Notification DB failure MUST NOT corrupt order placement or status updates
    const origCreate = Notification.create.bind(Notification);
    (Notification as any).create = async () => {
      throw new Error('Simulated Notification write outage');
    };
    try {
      const resilientOrderRes = await requestJson('/orders', 'POST', custATok, {
        businessId: String(storeA._id),
        items: [{ product: String(prodA._id), quantity: 1 }],
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        phone: '+91 9811111111',
      });
      assert.equal(resilientOrderRes.status, 201, 'Order placement must succeed even if Notification DB fails');
      const resilientAcceptRes = await requestJson(
        `/orders/${resilientOrderRes.body.data._id}/accept`,
        'POST',
        merchATok,
        {}
      );
      assert.equal(resilientAcceptRes.status, 200, 'Status update must succeed even if Notification DB fails');
    } finally {
      (Notification as any).create = origCreate;
    }

    sseAbort.abort();
    await sseLoop;
    closeAllNotificationStreamsForTesting();

    console.log('ALL ORDER NOTIFICATION TESTS PASSED!');
  } finally {
    closeAllNotificationStreamsForTesting();
    if (origGatewayMode !== undefined) {
      process.env.PAYMENT_GATEWAY_MODE = origGatewayMode;
    } else {
      delete process.env.PAYMENT_GATEWAY_MODE;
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

runOrderNotificationsTests().catch(err => {
  console.error('ORDER NOTIFICATIONS TEST FAILED:', err);
  process.exit(1);
});
