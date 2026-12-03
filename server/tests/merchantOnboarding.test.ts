import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Notification,
  Product,
  RefreshToken,
  User,
  connectMongo,
} from '../db/db.js';
import authRoutes from '../routes/auth.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import uploadRoutes from '../routes/upload.routes.js';
import productRoutes from '../routes/product.routes.js';
import analyticsRoutes from '../routes/analytics.routes.js';
import orderRoutes from '../routes/order.routes.js';

async function runMerchantOnboardingTests() {
  const runId = `test-onboard-${Date.now()}`;
  const createdUserIds: string[] = [];
  const createdBusinessIds: string[] = [];
  const createdProductIds: string[] = [];
  let server: http.Server | null = null;

  try {
    await connectMongo();
    await RefreshToken.init();

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/upload', uploadRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/analytics', analyticsRoutes);
    app.use('/api/orders', orderRoutes);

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
      if (path === '/businesses' && method === 'POST' && json?.data?._id) {
        createdBusinessIds.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    const password = 'OnboardPass123!';
    const passHash = await bcrypt.hash(password, 10);

    // Seed an admin user cleanly
    const adminUser = await User.create({
      name: 'Verification Admin',
      email: `${runId}-admin@example.com`,
      phone: '+91 9876501111',
      password: passHash,
      role: 'admin',
      status: 'active',
    });
    createdUserIds.push(String(adminUser._id));

    const adminLogin = await requestJson('/auth/login', 'POST', undefined, {
      email: adminUser.email,
      password,
    });
    const adminToken = adminLogin.body.data.token as string;

    // Register two customers (Applicant A and Applicant B) and an existing approved merchant C
    const regA = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Applicant Alice',
      email: `${runId}-alice@example.com`,
      phone: '+91 9876511111',
      password,
      role: 'customer',
    });
    assert.equal(regA.status, 201);
    const aliceToken = regA.body.data.token as string;
    const aliceId = String(regA.body.data.user._id);

    const regB = await requestJson('/auth/register', 'POST', undefined, {
      name: 'Applicant Bob',
      email: `${runId}-bob@example.com`,
      phone: '+91 9876522222',
      password,
      role: 'customer',
    });
    assert.equal(regB.status, 201);
    const bobToken = regB.body.data.token as string;
    const bobId = String(regB.body.data.user._id);

    const otherMerch = await User.create({
      name: 'Existing Merchant',
      email: `${runId}-other-merch@example.com`,
      password: passHash,
      role: 'owner',
      status: 'active',
    });
    createdUserIds.push(String(otherMerch._id));

    const otherBiz = await Business.create({
      owner: String(otherMerch._id),
      name: `${runId} Existing Store`,
      slug: `${runId}-existing-store`,
      category: 'Retail',
      phone: '+91 9876533333',
      email: `${runId}-existing@example.com`,
      address: '10 Existing Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      status: 'active',
    });
    createdBusinessIds.push(String(otherBiz._id));

    // 2. Unauthenticated users cannot apply or upload verification docs
    assert.equal((await requestJson('/businesses', 'POST', undefined, { name: 'Anon Store' })).status, 401);
    assert.equal((await requestJson('/businesses/applications/my', 'GET')).status, 401);
    assert.equal((await requestJson('/upload/document', 'POST', undefined, {})).status, 401);
    console.log('PASS [2]: Unauthenticated onboarding and document upload requests rejected (401)');

    // Supporting document upload validation (reject spoofed/non-PDF/invalid bytes; accept valid PDF)
    const badDoc = await requestJson('/upload/document', 'POST', aliceToken, {
      fileName: 'malware.exe.pdf',
      mimeType: 'application/pdf',
      dataUrl: `data:application/pdf;base64,${Buffer.from('MZ_NOT_A_PDF').toString('base64')}`,
    });
    assert.equal(badDoc.status, 400);

    const fakePdfPayload = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF`;
    const validPdfDataUrl = `data:application/pdf;base64,${Buffer.from(fakePdfPayload).toString('base64')}`;
    const stagedDoc = await requestJson('/upload/document', 'POST', aliceToken, {
      fileName: 'trade-license.pdf',
      mimeType: 'application/pdf',
      dataUrl: validPdfDataUrl,
      title: 'Trade License PDF',
      documentType: 'business_license',
    });
    assert.equal(stagedDoc.status, 200);
    assert.ok(stagedDoc.body.data._id);
    const aliceDocId = String(stagedDoc.body.data._id);

    // 1. Customer submits merchant application (including self-approval tamper block check first)
    const selfApprovePost = await requestJson('/businesses', 'POST', aliceToken, {
      name: `${runId} Self Approved`,
      category: 'Food & Bakery',
      phone: '+91 9876511111',
      address: '42 Maple Ave',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
      status: 'active',
    });
    assert.equal(selfApprovePost.status, 403);

    const aliceApply = await requestJson('/businesses', 'POST', aliceToken, {
      name: `${runId} Alice Cafe`,
      category: 'Food & Bakery',
      description: 'Fresh neighborhood baked goods',
      phone: '+91 9876511111',
      email: 'cafe@alice.example.com',
      address: '42 Maple Ave',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
      latitude: 12.9716,
      longitude: 77.5946,
      applicantDetails: {
        fullName: 'Applicant Alice',
        email: `${runId}-alice@example.com`,
        phone: '+91 9876511111',
      },
      registrationDetails: {
        licenseType: 'FSSAI',
        registrationNumber: 'FSSAI-2026-9988',
      },
      documents: [stagedDoc.body.data],
    });
    assert.equal(aliceApply.status, 201);
    assert.equal(aliceApply.body.data.status, 'pending');
    const aliceBizId = String(aliceApply.body.data._id);
    console.log('PASS [1 & 4a]: Customer submitted merchant application with validated document; self-approval blocked');

    // 3. Duplicate active application rejected (409)
    const dupApply = await requestJson('/businesses', 'POST', aliceToken, {
      name: `${runId} Alice Second Store`,
      category: 'Retail',
      phone: '+91 9876511111',
      address: '99 Another St',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
    });
    assert.equal(dupApply.status, 409);
    console.log('PASS [3]: Duplicate active application prevented (409)');

    // 4b & 5. Applicant remains customer while pending, cannot access merchant features, private docs hidden publicly
    const aliceDbPending = await User.findById(aliceId);
    assert.equal(aliceDbPending?.role, 'customer');

    assert.equal((await requestJson('/businesses/owner/my-businesses', 'GET', aliceToken)).status, 403);
    assert.equal(
      (await requestJson('/products', 'POST', aliceToken, { businessId: aliceBizId, name: 'Bread', price: 50 })).status,
      403
    );
    assert.equal((await requestJson('/orders/merchant', 'GET', aliceToken)).status, 403);
    assert.equal((await requestJson(`/analytics/business/${aliceBizId}`, 'GET', aliceToken)).status, 403);
    assert.equal((await requestJson(`/admin/businesses/${aliceBizId}/status`, 'PUT', aliceToken, { status: 'active' })).status, 403);

    // Private documents & unapproved storefronts must NOT appear in public business GETs, and other users cannot fetch private docs
    assert.equal((await requestJson(`/businesses/${aliceBizId}`, 'GET')).status, 404);
    assert.equal((await requestJson(`/businesses/${aliceBizId}`, 'GET', bobToken)).status, 404);
    const ownerById = await requestJson(`/businesses/${aliceBizId}`, 'GET', aliceToken);
    assert.equal(ownerById.status, 200);
    assert.equal(ownerById.body.data.documents, undefined);
    assert.equal(ownerById.body.data.applicantDetails, undefined);

    assert.equal((await requestJson(`/businesses/${aliceBizId}/documents/${aliceDocId}`, 'GET', bobToken)).status, 403);
    assert.equal((await requestJson(`/businesses/${aliceBizId}/documents/${aliceDocId}`, 'GET', aliceToken)).status, 200);
    console.log('PASS [4 & 5]: Applicant remains customer while pending; merchant/admin routes & private docs protected');

    // 12. Non-admin users cannot access admin verification APIs
    assert.equal((await requestJson('/admin/businesses', 'GET', aliceToken)).status, 403);
    assert.equal((await requestJson(`/admin/businesses/${aliceBizId}`, 'GET', aliceToken)).status, 403);
    assert.equal((await requestJson(`/admin/businesses/${aliceBizId}`, 'GET', bobToken)).status, 403);
    console.log('PASS [12]: Non-admin users blocked (403) from admin verification endpoints');

    // 8 & 9. Admin marks under_review then requests corrections; applicant updates & resubmits
    const underRev = await requestJson(`/admin/businesses/${aliceBizId}/status`, 'PUT', adminToken, {
      status: 'under_review',
      reason: 'Verifying license ID',
    });
    assert.equal(underRev.status, 200);

    // Cannot update application while under_review
    assert.equal(
      (await requestJson(`/businesses/applications/${aliceBizId}`, 'PUT', aliceToken, { name: 'Premature Edit' })).status,
      403
    );

    // Require reason when requesting changes
    const missingFeedback = await requestJson(`/admin/businesses/${aliceBizId}/status`, 'PUT', adminToken, {
      status: 'changes_requested',
      reason: '',
    });
    assert.equal(missingFeedback.status, 400);

    const reqChanges = await requestJson(`/admin/businesses/${aliceBizId}/status`, 'PUT', adminToken, {
      status: 'changes_requested',
      reason: 'Please update registration number with full 14-digit code',
    });
    assert.equal(reqChanges.status, 200);
    assert.equal(reqChanges.body.data.status, 'changes_requested');

    // Applicant updates and resubmits -> status goes back to pending (never self-approved)
    const badResubmitActive = await requestJson(`/businesses/applications/${aliceBizId}`, 'PUT', aliceToken, {
      status: 'active',
      name: 'Hack Active',
    });
    assert.equal(badResubmitActive.status, 403);

    const resubmitRes = await requestJson(`/businesses/applications/${aliceBizId}`, 'PUT', aliceToken, {
      name: `${runId} Alice Cafe Verified`,
      registrationDetails: {
        licenseType: 'FSSAI',
        registrationNumber: 'FSSAI-2026-99887766',
      },
      documents: [{ _id: aliceDocId }],
    });
    assert.equal(resubmitRes.status, 200);
    assert.equal(resubmitRes.body.data.status, 'pending');
    console.log('PASS [8 & 9]: Admin requested changes; applicant updated & resubmitted to pending');

    // 6 & 10. Admin inspects dossier, downloads doc, approves -> customer promoted to owner & gains merchant access
    const adminDetail = await requestJson(`/admin/businesses/${aliceBizId}`, 'GET', adminToken);
    assert.equal(adminDetail.status, 200);
    assert.equal(adminDetail.body.data.documents.length, 1);

    const adminDocFetch = await requestJson(`/businesses/${aliceBizId}/documents/${aliceDocId}`, 'GET', adminToken);
    assert.equal(adminDocFetch.status, 200);
    assert.equal(adminDocFetch.body.data.dataUrl, validPdfDataUrl);

    const approveRes = await requestJson(`/admin/businesses/${aliceBizId}/status`, 'PUT', adminToken, {
      status: 'active',
      reason: 'Documents and details verified',
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.data.status, 'active');

    const aliceDbApproved = await User.findById(aliceId);
    assert.equal(aliceDbApproved?.role, 'owner');

    const aliceNotifications = await Notification.find({ user: aliceId });
    assert.ok(aliceNotifications.some(n => n.title.includes('Approved')));

    // Approved merchant can now access merchant portal APIs & create product on own business
    const createProd = await requestJson('/products', 'POST', aliceToken, {
      businessId: aliceBizId,
      name: 'Sourdough Loaf',
      price: 180,
      stock: 15,
    });
    assert.equal(createProd.status, 201);
    createdProductIds.push(String(createProd.body.data._id));

    const aliceAnalytics = await requestJson(`/analytics/business/${aliceBizId}`, 'GET', aliceToken);
    assert.equal(aliceAnalytics.status, 200);
    console.log('PASS [6 & 10]: Admin approved application; applicant promoted to owner and unlocked merchant access');

    // 11. Approved merchant cannot access another merchant's business or documents
    assert.equal((await requestJson(`/businesses/${otherBiz._id}`, 'PUT', aliceToken, { name: 'Hijack' })).status, 403);
    assert.equal((await requestJson(`/analytics/business/${otherBiz._id}`, 'GET', aliceToken)).status, 403);
    assert.equal((await requestJson(`/businesses/${otherBiz._id}/documents/fake`, 'GET', aliceToken)).status, 403);
    console.log('PASS [11]: Approved merchant isolated from other merchants businesses');

    // 7. Applicant Bob submits & Admin rejects with mandatory reason
    const bobApply = await requestJson('/businesses', 'POST', bobToken, {
      name: `${runId} Bob Unverified`,
      category: 'Retail',
      phone: '+91 9876522222',
      address: '15 Pine St',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
    });
    assert.equal(bobApply.status, 201);
    const bobBizId = String(bobApply.body.data._id);

    const rejectMissingReason = await requestJson(`/admin/businesses/${bobBizId}/status`, 'PUT', adminToken, {
      status: 'rejected',
    });
    assert.equal(rejectMissingReason.status, 400);

    const rejectOk = await requestJson(`/admin/businesses/${bobBizId}/status`, 'PUT', adminToken, {
      status: 'rejected',
      reason: 'Business registration could not be verified',
    });
    assert.equal(rejectOk.status, 200);
    assert.equal(rejectOk.body.data.status, 'rejected');

    const bobDb = await User.findById(bobId);
    assert.equal(bobDb?.role, 'customer');
    console.log('PASS [7]: Admin rejection requires reason, rejects cleanly, and leaves applicant as customer');

    console.log('\nALL 12 MERCHANT ONBOARDING & VERIFICATION TESTS PASSED');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await Promise.all([
      createdProductIds.length ? Product.deleteMany({ _id: { $in: createdProductIds } }) : Promise.resolve(),
      createdBusinessIds.length ? Business.deleteMany({ _id: { $in: createdBusinessIds } }) : Promise.resolve(),
      createdUserIds.length ? Notification.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdBusinessIds.length ? AuditLog.deleteMany({ targetId: { $in: createdBusinessIds } }) : Promise.resolve(),
      createdUserIds.length ? RefreshToken.deleteMany({ user: { $in: createdUserIds } }) : Promise.resolve(),
      createdUserIds.length ? User.deleteMany({ _id: { $in: createdUserIds } }) : Promise.resolve(),
    ]);
    await mongoose.disconnect().catch(() => {});
  }
}

runMerchantOnboardingTests().catch(err => {
  console.error('MERCHANT ONBOARDING TEST FAILED:', err);
  process.exitCode = 1;
});

