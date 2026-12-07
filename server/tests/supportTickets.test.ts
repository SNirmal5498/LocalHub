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
  SupportTicket,
  SupportTicketMessage,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import orderRoutes from '../routes/order.routes.js';
import supportTicketRoutes from '../routes/supportTicket.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';
import { clearSupportTicketRateLimitsForTesting } from '../services/supportTickets.service.js';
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

// Valid minimal 1x1 transparent PNG signature bytes
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BASE64}`;

async function runSupportTicketsTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_support_tickets_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    setEmailTransportForTesting(null);
    clearSupportTicketRateLimitsForTesting();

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
      SupportTicket.init(),
      SupportTicketMessage.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use((req: any, res, next) => {
      const correlationId = generateCorrelationId();
      req.correlationId = correlationId;
      res.setHeader('X-Correlation-Id', correlationId);
      auditRequestContextStorage.run({ correlationId }, () => next());
    });
    app.use('/api/orders', orderRoutes);
    app.use('/api/support-tickets', supportTicketRoutes);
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

    // Seed accounts
    const pwHash = await bcrypt.hash('Password#123', 10);
    const [
      superAdmin,
      supportAdmin,
      customer1,
      customer2,
      merchant1,
      merchant2,
    ] = await Promise.all([
      User.create({
        name: 'Lead SuperAdmin',
        email: `sa_sup_${runId}@localhub.test`,
        password: pwHash,
        role: 'superadmin',
        status: 'active',
      }),
      User.create({
        name: 'Triage Support Admin',
        email: `adm_sup_${runId}@localhub.test`,
        password: pwHash,
        role: 'admin',
        status: 'active',
      }),
      User.create({
        name: 'Neha Customer',
        email: `cust1_sup_${runId}@localhub.test`,
        password: pwHash,
        role: 'customer',
        status: 'active',
      }),
      User.create({
        name: 'Other Buyer',
        email: `cust2_sup_${runId}@localhub.test`,
        password: pwHash,
        role: 'customer',
        status: 'active',
      }),
      User.create({
        name: 'Kiran Merchant',
        email: `merch1_sup_${runId}@localhub.test`,
        password: pwHash,
        role: 'business_owner',
        status: 'active',
      }),
      User.create({
        name: 'Rival Merchant',
        email: `merch2_sup_${runId}@localhub.test`,
        password: pwHash,
        role: 'business_owner',
        status: 'active',
      }),
    ]);

    const secret = getJwtSecret();
    const signToken = (u: any) =>
      jwt.sign({ id: String(u._id), role: u.role, tokenVersion: 0 }, secret, {
        expiresIn: '1h',
      });

    const saToken = signToken(superAdmin);
    const adminToken = signToken(supportAdmin);
    const cust1Token = signToken(customer1);
    const cust2Token = signToken(customer2);
    const merch1Token = signToken(merchant1);
    const merch2Token = signToken(merchant2);

    await PlatformSetting.create({
      key: 'global',
      notificationConfig: { inAppEnabled: true },
    });

    await Category.create({
      name: 'Bakery & Goods',
      slug: `bakery-sup-${runId}`,
      isActive: true,
    });

    const biz1 = await Business.create({
      owner: String(merchant1._id),
      name: 'Sunrise Bakery',
      slug: `sunrise-bakery-${runId}`,
      category: 'Bakery & Goods',
      phone: '+919811110001',
      email: `biz1_sup_${runId}@localhub.test`,
      address: '10 Bakery Lane',
      city: 'Bengaluru',
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });

    const biz2 = await Business.create({
      owner: String(merchant2._id),
      name: 'Moonlight Store',
      slug: `moonlight-${runId}`,
      category: 'Bakery & Goods',
      phone: '+919822220002',
      email: `biz2_sup_${runId}@localhub.test`,
      address: '88 Side St',
      city: 'Bengaluru',
      status: 'active',
      pickupAvailable: true,
    });

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: 'Whole Wheat Loaf',
      price: 120,
      category: 'Bakery & Goods',
      stock: 30,
      inStock: true,
      status: 'active',
    });

    const orderRes = await requestJson('/orders', 'POST', cust1Token, {
      businessId: String(biz1._id),
      items: [{ product: String(prod1._id), quantity: 2 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+919876541111',
    });
    assert.equal(orderRes.status, 201);
    const custOrder = orderRes.body.data;

    // -----------------------------------------------------------------------
    // 1. Validation, XSS Protection & Attachment Security on Creation
    // -----------------------------------------------------------------------
    const badCat = await requestJson('/support-tickets', 'POST', cust1Token, {
      subject: 'Broken item issue',
      description: 'My product arrived damaged at pickup counter.',
      category: 'not_a_category',
    });
    assert.equal(badCat.status, 400);

    const shortDesc = await requestJson('/support-tickets', 'POST', cust1Token, {
      subject: 'Need help',
      description: 'Short',
      category: 'order_issue',
    });
    assert.equal(shortDesc.status, 400);

    const spoofAtt = await requestJson('/support-tickets', 'POST', cust1Token, {
      subject: 'Payment confirmation bug',
      description: 'Screenshot attached with invalid PNG signature bytes.',
      category: 'payment_issue',
      attachments: [
        {
          fileName: 'fake.png',
          mimeType: 'image/png',
          dataUrl: `data:image/png;base64,${Buffer.from('not-really-a-png').toString('base64')}`,
        },
      ],
    });
    assert.equal(spoofAtt.status, 400);

    const spoofRole = await requestJson('/support-tickets', 'POST', cust1Token, {
      subject: 'Valid issue subject',
      description: 'Detailed explanation of more than fifteen chars.',
      category: 'other',
      createdBy: String(customer2._id),
    });
    assert.equal(spoofRole.status, 403);

    // Cross-user order linking blocked (403)
    const crossOrder = await requestJson('/support-tickets', 'POST', cust2Token, {
      subject: 'Trying to link customer1 order',
      description: 'Attempt to reference an order owned by another user.',
      category: 'order_issue',
      relatedOrderId: String(custOrder._id),
    });
    assert.equal(crossOrder.status, 403);

    // -----------------------------------------------------------------------
    // 2. Customer & Merchant Ticket Creation, Attachments & Notifications
    // -----------------------------------------------------------------------
    const custCreateRes = await requestJson('/support-tickets', 'POST', cust1Token, {
      subject: '<script>alert(1)</script> Missing pastry item in pickup bag',
      description: '<b>Order pickup</b> was missing 1 loaf of Whole Wheat Bread.',
      category: 'order_issue',
      priority: 'medium',
      relatedOrderId: String(custOrder._id),
      attachments: [
        {
          fileName: 'receipt-proof.png',
          mimeType: 'image/png',
          dataUrl: VALID_PNG_DATA_URL,
        },
      ],
    });
    assert.equal(custCreateRes.status, 201);
    const custTicket = custCreateRes.body.data;
    assert.ok(custTicket.ticketRef.startsWith('SUP-'));
    assert.equal(custTicket.status, 'Open');
    assert.equal(custTicket.subject, 'Missing pastry item in pickup bag');
    assert.equal(custTicket.description, 'Order pickup was missing 1 loaf of Whole Wheat Bread.');
    assert.equal(custTicket.attachments.length, 1);
    assert.equal(custTicket.attachments[0].storageData, undefined, 'storageData must never be exposed in JSON');

    // Merchant creates settlement / account support ticket
    const merchCreateRes = await requestJson('/support-tickets', 'POST', merch1Token, {
      subject: 'Settlement payout verification needed',
      description: 'Checking weekly settlement payout status for Sunrise Bakery.',
      category: 'merchant_business',
      priority: 'high',
      relatedBusinessId: String(biz1._id),
    });
    assert.equal(merchCreateRes.status, 201);
    const merchTicket = merchCreateRes.body.data;
    assert.equal(merchTicket.createdByRole, 'merchant');
    assert.equal(merchTicket.relatedBusiness, String(biz1._id));

    // Merchant2 blocked from creating ticket on biz1
    const rivalBizCreate = await requestJson('/support-tickets', 'POST', merch2Token, {
      subject: 'Attempting cross business ticket',
      description: 'Trying to impersonate rival Sunrise Bakery owner.',
      category: 'merchant_business',
      relatedBusinessId: String(biz1._id),
    });
    assert.equal(rivalBizCreate.status, 403);

    // Notifications created for customer & SuperAdmin
    const saCreatedNotif = await Notification.findOne({
      user: String(superAdmin._id),
      type: 'support',
      eventType: 'support_ticket_created',
      'metadata.ticketId': String(custTicket._id),
    }).lean();
    assert.ok(saCreatedNotif);

    const custCreatedNotif = await Notification.findOne({
      user: String(customer1._id),
      type: 'support',
      eventType: 'support_ticket_created',
      'metadata.ticketId': String(custTicket._id),
    }).lean();
    assert.ok(custCreatedNotif);

    // -----------------------------------------------------------------------
    // 3. Listing & Unauthorized IDOR Access Isolation
    // -----------------------------------------------------------------------
    const custMy = await requestJson('/support-tickets/my', 'GET', cust1Token);
    assert.equal(custMy.status, 200);
    assert.equal(custMy.body.data.items.length, 1);
    assert.equal(custMy.body.data.items[0]._id, custTicket._id);

    const merchMy = await requestJson('/support-tickets/my', 'GET', merch1Token);
    assert.equal(merchMy.status, 200);
    assert.equal(merchMy.body.data.items.length, 1);
    assert.equal(merchMy.body.data.items[0]._id, merchTicket._id);

    for (const [label, tok] of [
      ['Other Customer', cust2Token],
      ['Unrelated Merchant', merch1Token],
      ['Other Merchant', merch2Token],
      ['Legacy Admin direct participant route', adminToken],
    ] as const) {
      const getAttempt = await requestJson(`/support-tickets/${custTicket._id}`, 'GET', tok);
      assert.equal(getAttempt.status, 403, `${label} must be blocked from viewing customer ticket`);

      const replyAttempt = await requestJson(
        `/support-tickets/${custTicket._id}/messages`,
        'POST',
        tok,
        { content: 'Unauthorized reply attempt' }
      );
      assert.equal(replyAttempt.status, 403, `${label} must be blocked from replying`);
    }

    // Participant cannot download rival's attachment
    const badAttDownload = await fetch(
      `${baseUrl}/support-tickets/${custTicket._id}/attachments/${custTicket.attachments[0].attachmentId}`,
      { headers: { Authorization: `Bearer ${cust2Token}` } }
    );
    assert.equal(badAttDownload.status, 403);

    // Creator can download attachment securely with nosniff header
    const okAttDownload = await fetch(
      `${baseUrl}/support-tickets/${custTicket._id}/attachments/${custTicket.attachments[0].attachmentId}`,
      { headers: { Authorization: `Bearer ${cust1Token}` } }
    );
    assert.equal(okAttDownload.status, 200);
    assert.equal(okAttDownload.headers.get('x-content-type-options'), 'nosniff');

    // Creator cannot modify admin fields via PATCH /:id
    const adminFieldTamper = await requestJson(
      `/support-tickets/${custTicket._id}`,
      'PATCH',
      cust1Token,
      { status: 'Resolved' }
    );
    assert.equal(adminFieldTamper.status, 403);

    // Creator cannot create internal notes
    const userInternalAttempt = await requestJson(
      `/support-tickets/${custTicket._id}/messages`,
      'POST',
      cust1Token,
      { content: 'Trying internal note', isInternal: true }
    );
    assert.equal(userInternalAttempt.status, 403);

    // Regular admin blocked from SuperAdmin management list
    const nonSaList = await requestJson('/admin/superadmin/support-tickets', 'GET', adminToken);
    assert.equal(nonSaList.status, 403);

    // -----------------------------------------------------------------------
    // 4. SuperAdmin Queue, Filters, Assignment, Priority & Internal Notes
    // -----------------------------------------------------------------------
    const saList = await requestJson(
      `/admin/superadmin/support-tickets?q=${encodeURIComponent(custTicket.ticketRef)}&status=Open`,
      'GET',
      saToken
    );
    assert.equal(saList.status, 200);
    assert.equal(saList.body.data.items.length, 1);
    assert.equal(saList.body.data.summary.totalTickets, 2);
    assert.ok(saList.body.data.filterOptions.admins.length >= 2);

    // Filter by merchant role
    const merchOnlyList = await requestJson(
      '/admin/superadmin/support-tickets?createdByRole=merchant&priority=high',
      'GET',
      saToken
    );
    assert.equal(merchOnlyList.status, 200);
    assert.equal(merchOnlyList.body.data.items.length, 1);
    assert.equal(merchOnlyList.body.data.items[0]._id, merchTicket._id);

    // Assign ticket to triage support admin
    const assignRes = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/assign`,
      'POST',
      saToken,
      { assignedAdminId: String(supportAdmin._id) }
    );
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.body.data.assignedAdmin, String(supportAdmin._id));

    // Update priority to urgent
    const priRes = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/priority`,
      'PATCH',
      saToken,
      { priority: 'urgent' }
    );
    assert.equal(priRes.status, 200);
    assert.equal(priRes.body.data.priority, 'urgent');

    // Add INTERNAL note -> strictly hidden from customer
    const internalNoteRes = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/replies`,
      'POST',
      saToken,
      {
        content: 'INTERNAL SECRET: Verified store CCTV discrepancy at pickup counter.',
        isInternal: true,
      }
    );
    assert.equal(internalNoteRes.status, 201);
    assert.equal(internalNoteRes.body.data.message.isInternal, true);

    // Customer never receives notifications or message rows for internal notes
    const custMsgsAfterInternal = await requestJson(
      `/support-tickets/${custTicket._id}/messages`,
      'GET',
      cust1Token
    );
    assert.equal(custMsgsAfterInternal.status, 200);
    assert.equal(custMsgsAfterInternal.body.data.messages.length, 0);
    assert.ok(
      !JSON.stringify(custMsgsAfterInternal.body).includes('INTERNAL SECRET'),
      'Internal notes must never leak to customer'
    );
    const leakedNotif = await Notification.findOne({
      user: String(customer1._id),
      message: /INTERNAL SECRET/,
    }).lean();
    assert.equal(leakedNotif, null);

    // SuperAdmin posts PUBLIC reply & sets Waiting for Customer
    const publicReplyRes = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/replies`,
      'POST',
      saToken,
      {
        content: 'We checked with Sunrise Bakery and arranged a replacement loaf. Confirm receipt?',
        isInternal: false,
        nextStatus: 'Waiting for Customer',
      }
    );
    assert.equal(publicReplyRes.status, 201);
    assert.equal(publicReplyRes.body.data.ticket.status, 'Waiting for Customer');

    const custReplyNotif = await Notification.findOne({
      user: String(customer1._id),
      eventType: 'support_ticket_replied',
      'metadata.ticketId': String(custTicket._id),
    }).lean();
    assert.ok(custReplyNotif);

    // Customer replies -> status moves Waiting for Customer -> In Progress, notifies assigned supportAdmin (NOT customer!)
    const custReplyRes = await requestJson(
      `/support-tickets/${custTicket._id}/messages`,
      'POST',
      cust1Token,
      { content: 'Received the fresh replacement loaf cleanly, thank you!' }
    );
    assert.equal(custReplyRes.status, 201);
    assert.equal(custReplyRes.body.data.ticket.status, 'In Progress');

    const assignedNotif = await Notification.findOne({
      user: String(supportAdmin._id),
      eventType: 'support_ticket_replied',
      'metadata.ticketId': String(custTicket._id),
    }).lean();
    assert.ok(assignedNotif);

    // SuperAdmin sees BOTH public messages AND internal note; Customer sees ONLY public messages
    const saMsgsView = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/messages`,
      'GET',
      saToken
    );
    assert.equal(saMsgsView.status, 200);
    assert.equal(saMsgsView.body.data.messages.length, 3);

    const custMsgsView = await requestJson(
      `/support-tickets/${custTicket._id}/messages?page=1&limit=1`,
      'GET',
      cust1Token
    );
    assert.equal(custMsgsView.status, 200);
    assert.equal(custMsgsView.body.data.messages.length, 1);
    assert.equal(custMsgsView.body.data.pagination.total, 2);
    assert.equal(custMsgsView.body.data.pagination.hasMoreOlder, true);

    // -----------------------------------------------------------------------
    // 5. Status Lifecycle, Resolution, Creator Close & Closed Reply Guard
    // -----------------------------------------------------------------------
    // Customer cannot close a non-Resolved ticket
    const earlyClose = await requestJson(`/support-tickets/${custTicket._id}/close`, 'POST', cust1Token, {});
    assert.equal(earlyClose.status, 409);

    // Invalid jump Closed cannot be applied directly if already Closed, first resolve cleanly
    const resolveRes = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/status`,
      'PATCH',
      saToken,
      { status: 'Resolved', resolutionSummary: 'Replacement verified by customer.' }
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.data.status, 'Resolved');

    // Creator closes Resolved ticket -> status becomes Closed
    const custCloseRes = await requestJson(
      `/support-tickets/${custTicket._id}/close`,
      'POST',
      cust1Token,
      { reason: 'Issue resolved to satisfaction' }
    );
    assert.equal(custCloseRes.status, 200);
    assert.equal(custCloseRes.body.data.status, 'Closed');

    // Replies to Closed ticket are rejected (409)
    const closedReply = await requestJson(
      `/support-tickets/${custTicket._id}/messages`,
      'POST',
      cust1Token,
      { content: 'Trying to reply after closure' }
    );
    assert.equal(closedReply.status, 409);
    assert.equal(closedReply.body.code, 'TICKET_CLOSED');

    // Customer cannot reopen a Closed ticket (403)
    const custReopenBlocked = await requestJson(
      `/support-tickets/${custTicket._id}/reopen`,
      'POST',
      cust1Token,
      { reason: 'Please reopen' }
    );
    assert.equal(custReopenBlocked.status, 403);

    // Authorized SuperAdmin reopens Closed ticket -> public reply succeeds again
    const saReopenRes = await requestJson(
      `/admin/superadmin/support-tickets/${custTicket._id}/reopen`,
      'POST',
      saToken,
      { reason: 'Post-closure follow-up verification' }
    );
    assert.equal(saReopenRes.status, 200);
    assert.equal(saReopenRes.body.data.status, 'Open');

    const postReopenReply = await requestJson(
      `/support-tickets/${custTicket._id}/messages`,
      'POST',
      cust1Token,
      { content: 'Follow-up confirmed after reopening.' }
    );
    assert.equal(postReopenReply.status, 201);

    // AuditLog integrity: sensitive private note/message strings are never stored in AuditLog
    const ticketAudits = await AuditLog.find({
      targetType: 'support_ticket',
      targetId: String(custTicket._id),
    }).lean();
    assert.ok(ticketAudits.length >= 4);
    assert.ok(!JSON.stringify(ticketAudits).includes('INTERNAL SECRET'));
    assert.ok(!JSON.stringify(ticketAudits).includes('We checked with Sunrise Bakery'));

    // -----------------------------------------------------------------------
    // 6. Rate Limit Verification (429 on ticket burst > 6)
    // -----------------------------------------------------------------------
    clearSupportTicketRateLimitsForTesting();
    for (let i = 1; i <= 6; i++) {
      const r = await requestJson('/support-tickets', 'POST', cust2Token, {
        subject: `Rate check ticket ${i}`,
        description: `Testing ticket creation rate threshold number ${i}.`,
        category: 'other',
      });
      assert.equal(r.status, 201);
    }
    const throttledCreate = await requestJson('/support-tickets', 'POST', cust2Token, {
      subject: 'Rate check ticket 7',
      description: 'Seventh ticket inside 10 minute rate window should be blocked.',
      category: 'other',
    });
    assert.equal(throttledCreate.status, 429);
    assert.equal(throttledCreate.body.code, 'RATE_LIMIT_EXCEEDED');

    console.log('ALL_SUPPORT_TICKETS_TESTS_PASSED');
  } finally {
    clearSupportTicketRateLimitsForTesting();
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

runSupportTicketsTests().catch(err => {
  console.error('SUPPORT_TICKETS_TEST_FAILED', err);
  process.exit(1);
});
