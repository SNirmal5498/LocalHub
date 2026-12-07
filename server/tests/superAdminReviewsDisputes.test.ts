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
  Dispute,
  Notification,
  Order,
  PlatformSetting,
  Product,
  Review,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import disputeRoutes from '../routes/dispute.routes.js';
import reviewRoutes from '../routes/review.routes.js';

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

async function runSuperAdminReviewsDisputesTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_rev_dsp_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      Review.init(),
      Dispute.init(),
      AuditLog.init(),
      Notification.init(),
      PlatformSetting.init(),
    ]);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/admin', adminRoutes);
    app.use('/api/disputes', disputeRoutes);
    app.use('/api/reviews', reviewRoutes);

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server!.address() as any;
    const baseUrl = `http://127.0.0.1:${address.port}/api`;

    const hash = await bcrypt.hash('TestPass123!', 10);
    const [superAdmin, stdAdmin, merchant, otherMerchant, customer, otherCustomer] =
      await User.insertMany([
        {
          _id: `u_sa_${runId}`,
          name: 'Platform SuperAdmin',
          email: `sa_${runId}@localhub.test`,
          password: hash,
          role: 'superadmin',
          status: 'active',
        },
        {
          _id: `u_adm_${runId}`,
          name: 'Standard Admin',
          email: `adm_${runId}@localhub.test`,
          password: hash,
          role: 'admin',
          status: 'active',
        },
        {
          _id: `u_merch_${runId}`,
          name: 'Ravi Merchant',
          email: `merch_${runId}@localhub.test`,
          password: hash,
          role: 'owner',
          status: 'active',
        },
        {
          _id: `u_om_${runId}`,
          name: 'Other Merchant',
          email: `om_${runId}@localhub.test`,
          password: hash,
          role: 'owner',
          status: 'active',
        },
        {
          _id: `u_cust_${runId}`,
          name: 'Ananya Customer',
          email: `cust_${runId}@localhub.test`,
          password: hash,
          role: 'customer',
          status: 'active',
        },
        {
          _id: `u_oc_${runId}`,
          name: 'Vikram Stranger',
          email: `oc_${runId}@localhub.test`,
          password: hash,
          role: 'customer',
          status: 'active',
        },
      ]);

    const makeToken = (u: any) =>
      jwt.sign(
        { id: String(u._id), role: u.role, email: u.email, tokenVersion: u.tokenVersion ?? 0 },
        getJwtSecret(),
        { expiresIn: '1h' }
      );

    const saToken = makeToken(superAdmin);
    const admToken = makeToken(stdAdmin);
    const merchToken = makeToken(merchant);
    const otherMerchToken = makeToken(otherMerchant);
    const custToken = makeToken(customer);
    const otherCustToken = makeToken(otherCustomer);

    const request = async (
      method: string,
      path: string,
      token: string | null,
      body?: any
    ): Promise<{ status: number; json: any; buf?: Buffer }> => {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        return { status: res.status, json: await res.json() };
      }
      const arr = await res.arrayBuffer();
      return { status: res.status, json: null, buf: Buffer.from(arr) };
    };

    // Seed category, business, product, and orders
    await Category.create({
      _id: `cat_${runId}`,
      name: 'Groceries',
      slug: `groceries-${runId}`,
      isActive: true,
    });

    const [biz1, biz2] = await Business.insertMany([
      {
        _id: `biz1_${runId}`,
        owner: String(merchant._id),
        name: 'Spice Mart Store',
        slug: `spice-mart-${runId}`,
        category: 'Groceries',
        description: 'Local grocery merchant storefront',
        address: '12 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        phone: '+919876543210',
        email: `spicemart.${runId}@localhub.test`,
        status: 'active',
        isVerified: true,
        rating: 3,
        reviewCount: 2,
      },
      {
        _id: `biz2_${runId}`,
        owner: String(otherMerchant._id),
        name: 'Fresh Bakery Hub',
        slug: `fresh-bakery-${runId}`,
        category: 'Groceries',
        description: 'Bakery storefront',
        address: '99 Park St',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560002',
        country: 'India',
        phone: '+919876500000',
        email: `freshbakery.${runId}@localhub.test`,
        status: 'active',
        isVerified: true,
      },
    ]);

    const product1 = await Product.create({
      _id: `prod1_${runId}`,
      business: String(biz1._id),
      merchantId: String(merchant._id),
      name: 'Kashmiri Saffron Pack',
      sku: `SAF-${runId}`,
      category: 'Groceries',
      price: 500,
      stock: 20,
      isAvailable: true,
      status: 'active',
      rating: 3,
      reviewCount: 2,
    });

    const paidOrder = await Order.create({
      _id: `ord_paid_${runId}`,
      orderNumber: `LH-${runId}-01`,
      customer: String(customer._id),
      customerName: customer.name,
      phone: '+919000011111',
      business: String(biz1._id),
      businessName: biz1.name,
      deliveryType: 'delivery',
      deliveryAddress: '45 Indiranagar, Bengaluru',
      items: [
        {
          product: String(product1._id),
          name: product1.name,
          price: 500,
          lineSubtotal: 500,
          quantity: 1,
        },
      ],
      subtotal: 500,
      capturedAmount: 500,
      refundedAmount: 0,
      totalAmount: 500,
      orderStatus: 'Completed',
      paymentMethod: 'online',
      paymentStatus: 'paid',
      paymentReference: `pay_rzp_${runId}`,
      paymentGateway: {
        providerKey: 'mock_pay',
        isMockAdapter: true,
        status: 'successful',
        providerPaymentId: `pay_rzp_${runId}`,
        amount: 500,
        currency: 'INR',
        paidAt: new Date(),
      },
      financialSnapshot: {
        commissionConfigured: true,
        commissionEnabled: true,
        commissionRatePercent: 10,
        platformCommissionAmount: 50,
        grossOrderAmount: 500,
        merchantGrossAmount: 500,
        merchantNetEarningsAmount: 450,
        commissionStatus: 'recorded',
      },
      settlementStatus: 'pending',
    });

    const unpaidCodOrder = await Order.create({
      _id: `ord_cod_${runId}`,
      orderNumber: `LH-${runId}-02`,
      customer: String(otherCustomer._id),
      customerName: otherCustomer.name,
      phone: '+919000022222',
      business: String(biz2._id),
      businessName: biz2.name,
      deliveryType: 'delivery',
      deliveryAddress: '77 Koramangala',
      items: [
        {
          product: `prod2_${runId}`,
          name: 'Sourdough Bread',
          price: 250,
          lineSubtotal: 250,
          quantity: 1,
        },
      ],
      subtotal: 250,
      totalAmount: 250,
      orderStatus: 'Pending',
      paymentMethod: 'cod',
      paymentStatus: 'pending',
    });

    // Seed Reviews
    const [goodReview, badReportedReview] = await Review.insertMany([
      {
        _id: `rev_good_${runId}`,
        reviewType: 'product',
        customer: String(customer._id),
        customerName: customer.name,
        business: String(biz1._id),
        product: String(product1._id),
        order: String(paidOrder._id),
        verifiedPurchase: true,
        rating: 5,
        title: 'Authentic saffron',
        comment: 'Top quality packaging and aroma.',
        status: 'published',
        reportCount: 0,
      },
      {
        _id: `rev_bad_${runId}`,
        reviewType: 'product',
        customer: String(otherCustomer._id),
        customerName: otherCustomer.name,
        business: String(biz1._id),
        product: String(product1._id),
        verifiedPurchase: false,
        rating: 1,
        title: 'Buy cheap followers at spam.test',
        comment: 'Terrible fake shop call 9999999999 spam spam!',
        status: 'flagged',
        reportCount: 2,
        reports: [
          {
            reporter: String(merchant._id),
            reporterRole: 'owner',
            category: 'spam',
            reason: 'Contains spam promotional link and phone number.',
            reportedAt: new Date(),
          },
          {
            reporter: String(customer._id),
            reporterRole: 'customer',
            category: 'abuse',
            reason: 'Abusive spam message',
            reportedAt: new Date(),
          },
        ],
      },
    ]);

    // -------------------------------------------------------------
    // 1. Reviews Management RBAC & Search / Filters / Moderation Tests
    // -------------------------------------------------------------
    const nonSaRev1 = await request('GET', '/admin/superadmin/reviews', admToken);
    assert.equal(nonSaRev1.status, 403, 'Standard admin must receive 403 on superadmin reviews');

    const nonSaRev2 = await request('GET', '/admin/superadmin/reviews', merchToken);
    assert.equal(nonSaRev2.status, 403, 'Merchant must receive 403 on superadmin reviews');

    const listAllRes = await request(
      'GET',
      '/admin/superadmin/reviews?status=reported&limit=10',
      saToken
    );
    assert.equal(listAllRes.status, 200);
    assert.equal(listAllRes.json.data.items.length, 1);
    assert.equal(listAllRes.json.data.items[0]._id, String(badReportedReview._id));
    assert.equal(listAllRes.json.data.summary.totalReviews, 2);

    const searchByTextRes = await request(
      'GET',
      '/admin/superadmin/reviews?q=Kashmiri&verifiedPurchase=true',
      saToken
    );
    assert.equal(searchByTextRes.status, 200);
    assert.equal(searchByTextRes.json.data.items.length, 1);
    assert.equal(searchByTextRes.json.data.items[0]._id, String(goodReview._id));

    const revDetailRes = await request(
      'GET',
      `/admin/superadmin/reviews/${badReportedReview._id}`,
      saToken
    );
    assert.equal(revDetailRes.status, 200);
    assert.equal(revDetailRes.json.data.review.reports.length, 2);
    assert.equal(revDetailRes.json.data.business._id, String(biz1._id));

    // Missing category or short reason must fail 400
    const missingReasonRes = await request(
      'PUT',
      `/admin/superadmin/reviews/${badReportedReview._id}/moderate`,
      saToken,
      { status: 'hidden', moderationCategory: 'spam', reason: 'no' }
    );
    assert.equal(missingReasonRes.status, 400);

    // Hide bad review & verify rating recalculation + immutable text preservation
    const hideRes = await request(
      'PUT',
      `/admin/superadmin/reviews/${badReportedReview._id}/moderate`,
      saToken,
      {
        status: 'hidden',
        moderationCategory: 'spam',
        reason: 'Confirmed promotional spam & personal phone number.',
      }
    );
    assert.equal(hideRes.status, 200);
    assert.equal(hideRes.json.data.review.status, 'hidden');
    assert.equal(
      hideRes.json.data.review.comment,
      'Terrible fake shop call 9999999999 spam spam!',
      'Original review comment must never be mutated'
    );

    const updatedProdAfterHide = await Product.findById(product1._id).lean();
    assert.equal(updatedProdAfterHide?.reviewCount, 1);
    assert.equal(updatedProdAfterHide?.rating, 5);

    // Duplicate same-status hide returns 409
    const dupHideRes = await request(
      'PUT',
      `/admin/superadmin/reviews/${badReportedReview._id}/moderate`,
      saToken,
      {
        status: 'hidden',
        moderationCategory: 'spam',
        reason: 'Duplicate attempt',
      }
    );
    assert.equal(dupHideRes.status, 409);

    // Restore bad review -> published recalculates product rating back to (5+1)/2 = 3
    const restoreRes = await request(
      'PUT',
      `/admin/superadmin/reviews/${badReportedReview._id}/moderate`,
      saToken,
      {
        status: 'published',
        reason: 'Restored cleanly to verify rating recalculation behavior.',
      }
    );
    assert.equal(restoreRes.status, 200);
    assert.equal(restoreRes.json.data.review.status, 'published');
    assert.equal(restoreRes.json.data.review.moderationHistory.length, 2);

    const prodAfterRestore = await Product.findById(product1._id).lean();
    assert.equal(prodAfterRestore?.reviewCount, 2);
    assert.equal(prodAfterRestore?.rating, 3);

    // Hide again so bad review stays suppressed
    await request(
      'PUT',
      `/admin/superadmin/reviews/${badReportedReview._id}/moderate`,
      saToken,
      {
        status: 'rejected',
        moderationCategory: 'spam',
        reason: 'Rejected permanently after audit.',
      }
    );

    // Block review text editing & hard deletion + merchant delete
    const patchRevRes = await request(
      'PATCH',
      `/admin/superadmin/reviews/${goodReview._id}`,
      saToken,
      { comment: 'Edited text', rating: 1 }
    );
    assert.equal(patchRevRes.status, 403);

    const delSaRevRes = await request(
      'DELETE',
      `/admin/superadmin/reviews/${goodReview._id}`,
      saToken
    );
    assert.equal(delSaRevRes.status, 403);

    const delMerchRevRes = await request(
      'DELETE',
      `/reviews/${goodReview._id}`,
      merchToken
    );
    assert.equal(delMerchRevRes.status, 403);

    // -------------------------------------------------------------
    // 2. Disputes Workflow, Privacy, Attachments & Refund Tests
    // -------------------------------------------------------------
    // Valid 1x1 PNG base64 magic-byte payload
    const validPngDataUrl =
      'data:image/png;base64,' +
      Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]).toString('base64');

    // Stranger cannot create dispute on someone else's order
    const strangerDisputeRes = await request('POST', '/disputes', otherCustToken, {
      orderId: String(paidOrder._id),
      category: 'incorrect_or_damaged',
      subject: 'Hijacked dispute attempt',
      description: 'Attempting to file dispute on someone else order.',
    });
    assert.equal(strangerDisputeRes.status, 403);

    // Owning customer creates dispute with evidence attachment
    const createDisputeRes = await request('POST', '/disputes', custToken, {
      orderId: String(paidOrder._id),
      category: 'incorrect_or_damaged',
      subject: 'Damaged seal on saffron box',
      description: 'Outer packaging arrived opened and saffron seal was broken.',
      priority: 'high',
      attachments: [
        {
          fileName: 'damaged-seal.png',
          mimeType: 'image/png',
          dataUrl: validPngDataUrl,
        },
      ],
    });
    assert.equal(createDisputeRes.status, 201);
    const disputeId = createDisputeRes.json.data._id;
    const attachmentId = createDisputeRes.json.data.attachments[0].attachmentId;
    assert.ok(createDisputeRes.json.data.disputeNumber.startsWith('DSP-'));
    assert.equal(
      createDisputeRes.json.data.attachments[0].storageData,
      undefined,
      'Attachment raw binary must never leak in JSON payload'
    );

    // Duplicate open dispute for same order + category blocked with 409
    const dupDisputeRes = await request('POST', '/disputes', custToken, {
      orderId: String(paidOrder._id),
      category: 'incorrect_or_damaged',
      subject: 'Duplicate claim',
      description: 'Trying to create duplicate dispute for same category.',
    });
    assert.equal(dupDisputeRes.status, 409);

    // Notifications created for superadmin & owning merchant
    const merchantNotifs = await Notification.find({
      user: String(merchant._id),
      type: 'dispute',
    }).lean();
    assert.ok(merchantNotifs.length >= 1, 'Merchant should receive dispute notification');

    // Private note added by SuperAdmin must NEVER leak to customer or merchant
    const nonSaDisputeGate = await request('GET', '/admin/superadmin/disputes', admToken);
    assert.equal(nonSaDisputeGate.status, 403);

    const assignRes = await request(
      'POST',
      `/admin/superadmin/disputes/${disputeId}/assign`,
      saToken,
      { assignedAdminId: String(superAdmin._id) }
    );
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.json.data.assignedAdmin, String(superAdmin._id));

    const noteRes = await request(
      'POST',
      `/admin/superadmin/disputes/${disputeId}/notes`,
      saToken,
      { note: 'INTERNAL ONLY: courier GPS mismatch verified, customer credible.' }
    );
    assert.equal(noteRes.status, 200);
    assert.equal(noteRes.json.data.internalNotes.length, 1);

    const findingRes = await request(
      'POST',
      `/admin/superadmin/disputes/${disputeId}/findings`,
      saToken,
      { summary: 'Internal audit log check passed', visibility: 'internal' }
    );
    assert.equal(findingRes.status, 200);

    // Customer & Merchant detail views MUST strip internalNotes & internal findings
    const custViewRes = await request('GET', `/disputes/${disputeId}`, custToken);
    assert.equal(custViewRes.status, 200);
    assert.equal(custViewRes.json.data.dispute.internalNotes, undefined);
    assert.equal(custViewRes.json.data.dispute.findings.length, 0);

    const merchViewRes = await request('GET', `/disputes/${disputeId}`, merchToken);
    assert.equal(merchViewRes.status, 200);
    assert.equal(merchViewRes.json.data.dispute.internalNotes, undefined);

    // Unauthorized access & attachment isolation (403)
    const strangerGetRes = await request('GET', `/disputes/${disputeId}`, otherCustToken);
    assert.equal(strangerGetRes.status, 403);

    const otherMerchGetRes = await request('GET', `/disputes/${disputeId}`, otherMerchToken);
    assert.equal(otherMerchGetRes.status, 403);

    const strangerAttRes = await request(
      'GET',
      `/disputes/${disputeId}/attachments/${attachmentId}`,
      otherCustToken
    );
    assert.equal(strangerAttRes.status, 403);

    const ownerAttRes = await request(
      'GET',
      `/disputes/${disputeId}/attachments/${attachmentId}`,
      custToken
    );
    assert.equal(ownerAttRes.status, 200);
    assert.ok(ownerAttRes.buf && ownerAttRes.buf.length > 8);

    // Status transition workflow: open -> awaiting_merchant -> merchant reply -> under_review
    const reqMerchantRes = await request(
      'PUT',
      `/admin/superadmin/disputes/${disputeId}/status`,
      saToken,
      {
        status: 'awaiting_merchant',
        reason: 'Please share dispatch seal photo.',
      }
    );
    assert.equal(reqMerchantRes.status, 200);
    assert.equal(reqMerchantRes.json.data.status, 'awaiting_merchant');

    const merchReplyRes = await request('POST', `/disputes/${disputeId}/messages`, merchToken, {
      body: 'Dispatch seal was intact at pickup; courier reported box crush in transit.',
    });
    assert.equal(merchReplyRes.status, 200);
    assert.equal(
      merchReplyRes.json.data.status,
      'under_review',
      'Merchant response to awaiting_merchant should return dispute to under_review'
    );

    // Initiate refund safely from dispute on paid order
    const refundRes = await request(
      'POST',
      `/admin/superadmin/disputes/${disputeId}/refund`,
      saToken,
      { requestedAmount: 250, reason: 'Approved partial dispute refund' }
    );
    assert.equal(refundRes.status, 200);
    assert.equal(refundRes.json.data.refund.status, 'Requested');
    assert.equal(refundRes.json.data.refund.requestedAmount, 250);

    // Verify order paymentStatus & historical commission/earnings untouched and refund NOT auto-completed
    const orderAfterRefundReq = await Order.findById(paidOrder._id).lean();
    assert.equal(orderAfterRefundReq?.paymentStatus, 'paid');
    assert.equal(orderAfterRefundReq?.financialSnapshot?.platformCommissionAmount, 50);
    assert.equal(orderAfterRefundReq?.financialSnapshot?.merchantNetEarningsAmount, 450);

    // Second refund attempt on same dispute blocked (409)
    const dupRefundDisputeRes = await request(
      'POST',
      `/admin/superadmin/disputes/${disputeId}/refund`,
      saToken,
      { requestedAmount: 100 }
    );
    assert.equal(dupRefundDisputeRes.status, 409);

    // Unpaid COD order refund blocked (400 REFUND_INELIGIBLE_UNPAID)
    const unpaidDisputeRes = await request('POST', '/disputes', otherCustToken, {
      orderId: String(unpaidCodOrder._id),
      category: 'payment_issue',
      subject: 'Testing unpaid order refund guard',
      description: 'Customer opened dispute on an unpaid cash-on-delivery order.',
    });
    assert.equal(unpaidDisputeRes.status, 201);
    const unpaidRefundTry = await request(
      'POST',
      `/admin/superadmin/disputes/${unpaidDisputeRes.json.data._id}/refund`,
      saToken,
      { requestedAmount: 100 }
    );
    assert.equal(unpaidRefundTry.status, 400);

    // Resolve without reason -> 400
    const badResolveRes = await request(
      'PUT',
      `/admin/superadmin/disputes/${disputeId}/status`,
      saToken,
      { status: 'resolved', reason: 'ok' }
    );
    assert.equal(badResolveRes.status, 400);

    // Resolve properly
    const resolveRes = await request(
      'PUT',
      `/admin/superadmin/disputes/${disputeId}/status`,
      saToken,
      {
        status: 'resolved',
        resolutionOutcome: 'refund_initiated',
        reason: 'Partial refund request approved and queued based on transit evidence.',
      }
    );
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.json.data.status, 'resolved');

    // Customer reply on resolved dispute blocked
    const closedReplyRes = await request('POST', `/disputes/${disputeId}/messages`, custToken, {
      body: 'Sending message after resolution',
    });
    assert.equal(closedReplyRes.status, 400);

    // Reopen requires explanation
    const badReopenRes = await request(
      'PUT',
      `/admin/superadmin/disputes/${disputeId}/status`,
      saToken,
      { status: 'under_review', reason: '' }
    );
    assert.equal(badReopenRes.status, 400);

    const reopenRes = await request(
      'PUT',
      `/admin/superadmin/disputes/${disputeId}/status`,
      saToken,
      {
        status: 'under_review',
        reason: 'Customer submitted follow-up invoice discrepancy requiring secondary review.',
      }
    );
    assert.equal(reopenRes.status, 200);
    assert.equal(reopenRes.json.data.status, 'under_review');
    assert.equal(reopenRes.json.data.reopenCount, 1);

    // Tampering protection checks
    assert.equal(
      (await request('PATCH', `/admin/superadmin/disputes/${disputeId}`, saToken, { totalAmount: 1 }))
        .status,
      403
    );
    assert.equal(
      (await request('PATCH', `/disputes/${disputeId}`, custToken, { status: 'resolved' })).status,
      403
    );
    assert.equal(
      (await request('DELETE', `/disputes/${disputeId}`, custToken)).status,
      403
    );

    const auditLogs = await AuditLog.find({
      targetType: { $in: ['review', 'dispute'] },
    }).lean();
    assert.ok(auditLogs.length >= 10, 'Expected rich review & dispute audit trail logs');

    console.log('ALL_SUPERADMIN_REVIEWS_DISPUTES_TESTS_PASSED');
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

runSuperAdminReviewsDisputesTests().catch((err) => {
  console.error('SUPERADMIN_REVIEWS_DISPUTES_TEST_FAILED:', err);
  process.exit(1);
});
