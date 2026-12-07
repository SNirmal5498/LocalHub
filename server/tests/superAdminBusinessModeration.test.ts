import assert from 'node:assert/strict';
import http from 'node:http';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';

dotenv.config();

import {
  AuditLog,
  Business,
  Notification,
  Order,
  Product,
  RefreshToken,
  Review,
  User,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import cartRoutes from '../routes/cart.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import {
  buildBusinessStatusEmailContent,
  EmailSendPayload,
  setEmailTransportForTesting,
} from '../services/email.service.js';
import { BusinessStatusPage } from '../../src/pages/business/BusinessStatusPage.js';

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

async function runSuperAdminBusinessModerationTests() {
  const runId = Date.now();
  const testMongoUri = resolveIsolatedTestMongoUri(`localhub_sa_biz_mod_test_${runId}`);
  let server: http.Server | null = null;
  let connected = false;

  try {
    await mongoose.connect(testMongoUri, { serverSelectionTimeoutMS: 5000 });
    connected = true;

    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      Review.init(),
      Notification.init(),
      RefreshToken.init(),
      AuditLog.init(),
    ]);

    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/cart', cartRoutes);
    app.use('/api/orders', orderRoutes);

    server = app.listen(0);
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
      token?: string,
      payload?: any
    ) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
      });
      const body = await res.json().catch(() => ({}));
      return { status: res.status, body };
    };

    const passwordHash = await bcrypt.hash('TestPass#2026!', 10);
    const signToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), role: user.role, tokenVersion: user.tokenVersion ?? 0 },
        getJwtSecret(),
        { expiresIn: '2h' }
      );

    // Users: SuperAdmin, Standard Admin, Customer, Delivery, Multi-Business Merchant M, Applicant C, Applicant D
    const [
      superAdmin,
      standardAdmin,
      customer,
      deliveryStaff,
      merchantM,
      applicantC,
      applicantD,
    ] = await User.create([
      {
        name: 'Platform SuperAdmin',
        email: `superadmin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
      },
      {
        name: 'Standard Admin',
        email: `admin.${runId}@localhub.test`,
        password: passwordHash,
        role: 'admin',
        status: 'active',
      },
      {
        name: 'Shopper Maya',
        email: `maya.${runId}@localhub.test`,
        phone: '9876543210',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Courier Dev',
        email: `courier.${runId}@localhub.test`,
        password: passwordHash,
        role: 'delivery_person',
        status: 'active',
      },
      {
        name: 'MultiStore Merchant Mira',
        email: `mira.${runId}@localhub.test`,
        phone: '9888877776',
        password: passwordHash,
        role: 'owner',
        status: 'active',
      },
      {
        name: 'Applicant Rohan',
        email: `rohan.${runId}@localhub.test`,
        phone: '9888877771',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Applicant Bakery Sana',
        email: `sana.${runId}@localhub.test`,
        phone: '9888877772',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
    ]);

    const saToken = signToken(superAdmin);
    const adminToken = signToken(standardAdmin);
    const customerToken = signToken(customer);
    const deliveryToken = signToken(deliveryStaff);
    const merchantMToken = signToken(merchantM);
    const applicantCToken = signToken(applicantC);
    const applicantDToken = signToken(applicantD);

    const t1 = new Date(Date.now() - 4 * 86400000);
    const t2 = new Date(Date.now() - 3 * 86400000);
    const t3 = new Date(Date.now() - 2 * 86400000);
    const t4 = new Date(Date.now() - 1 * 86400000);

    // Create test businesses:
    // Store A: Mira pending store (with complete docs + secret linkedAccountId to verify privacy)
    // Store B: Mira second store, already active (multi-business independence test)
    // Store C: Rohan incomplete pending store (missing documents & registrationDetails)
    // Store D: Sana pending bakery store (rejection & resubmission test)
    const [storeA, storeB, storeC, storeD] = await Business.create([
      {
        owner: String(merchantM._id),
        name: `Mira Electronics Hub ${runId}`,
        slug: `mira-electronics-${runId}`,
        category: 'Electronics',
        phone: '9811112221',
        email: `storea.${runId}@localhub.test`,
        address: '42 Tech Park Road',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411001',
        country: 'India',
        status: 'pending',
        submittedAt: t1,
        deliveryAvailable: true,
        pickupAvailable: true,
        applicantDetails: {
          fullName: 'MultiStore Merchant Mira',
          email: merchantM.email,
          phone: merchantM.phone,
        },
        registrationDetails: {
          registrationNumber: 'UDYAM-MH-01-999111',
          licenseType: 'Shop Act',
        },
        documents: [
          {
            title: 'Shop License PDF',
            documentType: 'business_license',
            fileName: 'license.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1280,
            storageProvider: 'private_db',
            storageData: 'data:application/pdf;base64,SENSITIVE_DOC_SECRET_A',
          },
        ],
        settlementConfig: {
          linkedAccountId: 'acc_secret_route_9911',
          linkedAccountStatus: 'verified',
          routeEligible: true,
        },
      },
      {
        owner: String(merchantM._id),
        name: `Mira Pantry Fresh ${runId}`,
        slug: `mira-pantry-${runId}`,
        category: 'Groceries',
        phone: '9811112222',
        email: `storeb.${runId}@localhub.test`,
        address: '88 Market Lane',
        city: 'Pune',
        state: 'Maharashtra',
        postalCode: '411002',
        country: 'India',
        status: 'active',
        submittedAt: t2,
        deliveryAvailable: true,
        pickupAvailable: true,
      },
      {
        owner: String(applicantC._id),
        name: `Rohan Books Incomplete ${runId}`,
        slug: `rohan-books-${runId}`,
        category: 'Books',
        phone: '9811112223',
        email: `storec.${runId}@localhub.test`,
        address: '10 College Street',
        city: 'Mumbai',
        state: 'Maharashtra',
        postalCode: '400001',
        country: 'India',
        status: 'pending',
        submittedAt: t3,
      },
      {
        owner: String(applicantD._id),
        name: `Sana Artisan Bakery ${runId}`,
        slug: `sana-bakery-${runId}`,
        category: 'Bakery',
        phone: '9811112224',
        email: `stored.${runId}@localhub.test`,
        address: '19 Rose Avenue',
        city: 'Delhi',
        state: 'Delhi',
        postalCode: '110001',
        country: 'India',
        status: 'pending',
        submittedAt: t4,
        applicantDetails: {
          fullName: 'Applicant Bakery Sana',
          email: applicantD.email,
          phone: applicantD.phone,
        },
      },
    ]);

    // -------------------------------------------------------------
    // 1. Authorization & Self-Approval Prevention
    // -------------------------------------------------------------
    assert.equal((await requestJson('/admin/superadmin/businesses')).status, 401);
    assert.equal(
      (await requestJson(`/admin/superadmin/businesses/${storeA._id}/approve`, 'POST')).status,
      401
    );

    for (const badToken of [adminToken, customerToken, deliveryToken, merchantMToken, applicantCToken]) {
      assert.equal(
        (await requestJson('/admin/superadmin/businesses', 'GET', badToken)).status,
        403
      );
      assert.equal(
        (
          await requestJson(
            `/admin/superadmin/businesses/${storeA._id}/approve`,
            'POST',
            badToken,
            { remarks: 'Unauthorized attempt' }
          )
        ).status,
        403
      );
      assert.equal(
        (
          await requestJson(
            `/admin/superadmin/businesses/${storeB._id}/suspend`,
            'POST',
            badToken,
            { reason: 'Unauthorized suspend' }
          )
        ).status,
        403
      );
    }

    // Merchant cannot self-approve via applicant update or legacy admin status endpoint
    const selfAppRes = await requestJson(
      `/businesses/applications/${storeC._id}`,
      'PUT',
      applicantCToken,
      { status: 'active' }
    );
    assert.equal(selfAppRes.status, 403);

    const merchAdminApprove = await requestJson(
      `/admin/businesses/${storeA._id}/status`,
      'PUT',
      merchantMToken,
      { status: 'active' }
    );
    assert.equal(merchAdminApprove.status, 403);
    console.log('PASS [1]: SuperAdmin RBAC & merchant self-approval blocks verified');

    // -------------------------------------------------------------
    // 2. Listing, Search, Filtering, Completeness & Privacy
    // -------------------------------------------------------------
    const listAll = await requestJson('/admin/superadmin/businesses?limit=2&page=1&sortBy=submittedAt&sortOrder=desc', 'GET', saToken);
    assert.equal(listAll.status, 200);
    assert.equal(listAll.body.data.businesses.length, 2);
    assert.equal(listAll.body.data.pagination.total, 4);
    assert.equal(listAll.body.data.summary.pending, 3);
    assert.equal(listAll.body.data.summary.active, 1);
    assert.equal(String(listAll.body.data.businesses[0]._id), String(storeD._id));

    const searchByEmail = await requestJson(
      `/admin/superadmin/businesses?q=${encodeURIComponent(applicantD.email)}`,
      'GET',
      saToken
    );
    assert.equal(searchByEmail.status, 200);
    assert.equal(searchByEmail.body.data.businesses.length, 1);
    assert.equal(String(searchByEmail.body.data.businesses[0]._id), String(storeD._id));

    const incompleteRes = await requestJson(
      '/admin/superadmin/businesses?incompleteOnly=true',
      'GET',
      saToken
    );
    assert.equal(incompleteRes.status, 200);
    const rohanRow = incompleteRes.body.data.businesses.find(
      (b: any) => String(b._id) === String(storeC._id)
    );
    assert.ok(rohanRow, 'Incomplete filter should include Store C lacking docs/reg details');
    assert.equal(rohanRow.completeness.complete, false);
    assert.ok(rohanRow.completeness.missingVerificationFields.length >= 2);

    const detailA = await requestJson(`/admin/superadmin/businesses/${storeA._id}`, 'GET', saToken);
    assert.equal(detailA.status, 200);
    assert.equal(detailA.body.data.otherBusinessesByOwner.length, 1);
    assert.equal(String(detailA.body.data.otherBusinessesByOwner[0]._id), String(storeB._id));
    const serializedRaw = JSON.stringify({ list: listAll.body, detail: detailA.body });
    assert.equal(serializedRaw.includes('SENSITIVE_DOC_SECRET_A'), false);
    assert.equal(serializedRaw.includes('acc_secret_route_9911'), false);
    console.log('PASS [2]: Search, filters, sorting, pagination, completeness & secret exclusion verified');

    // -------------------------------------------------------------
    // 3. Approval Workflow, Remarks, Role Promotion, Email + Honest Unconfigured Check
    // -------------------------------------------------------------
    // Honest unconfigured check first (no transport set -> emailSent: false, emailConfigured: false)
    setEmailTransportForTesting(null);
    const underReviewRes = await requestJson(
      `/admin/superadmin/businesses/${storeC._id}/review-state`,
      'POST',
      saToken,
      { action: 'mark_under_review', reason: 'Checking merchant address' }
    );
    assert.equal(underReviewRes.status, 200);
    assert.equal(underReviewRes.body.data.business.status, 'under_review');
    assert.equal(underReviewRes.body.data.notification.emailSent, false);
    assert.equal(underReviewRes.body.data.notification.emailConfigured, false);

    // Deterministic email spy for approval
    const sentEmails: EmailSendPayload[] = [];
    setEmailTransportForTesting(async (payload) => {
      sentEmails.push(payload);
      return { sent: true, configured: true, provider: 'custom' };
    });

    const approveC = await requestJson(
      `/admin/superadmin/businesses/${storeC._id}/approve`,
      'POST',
      saToken,
      { remarks: 'Approved after phone verification' }
    );
    assert.equal(approveC.status, 200);
    assert.equal(approveC.body.data.business.status, 'active');
    assert.equal(approveC.body.data.business.verificationStatus, 'verified');
    assert.equal(approveC.body.data.notification.emailSent, true);
    assert.ok(sentEmails.some((e) => e.to === applicantC.email && e.text.includes('Approved after phone verification')));

    const updatedApplicantC = await User.findById(applicantC._id);
    assert.equal(updatedApplicantC?.role, 'owner');

    const cNotifs = await Notification.find({ user: String(applicantC._id) });
    assert.ok(cNotifs.some((n) => n.title === 'Merchant Application Approved!'));

    // Duplicate approval must fail with 409 Conflict
    const dupApprove = await requestJson(
      `/admin/superadmin/businesses/${storeC._id}/approve`,
      'POST',
      saToken,
      { remarks: 'Trying duplicate' }
    );
    assert.equal(dupApprove.status, 409);

    // Public discovery now shows Store C
    const pubAfterApprove = await requestJson('/businesses');
    assert.equal(pubAfterApprove.status, 200);
    assert.ok(pubAfterApprove.body.data.some((b: any) => String(b._id) === String(storeC._id)));
    console.log('PASS [3]: Approval workflow, role promotion, notifications, duplicate 409 & honest email result verified');

    // -------------------------------------------------------------
    // 4. Rejection Workflow, Mandatory Reason, Invalid Direct Jump & Defined Resubmission
    // -------------------------------------------------------------
    const badReject = await requestJson(
      `/admin/superadmin/businesses/${storeD._id}/reject`,
      'POST',
      saToken,
      { reason: 'no' }
    );
    assert.equal(badReject.status, 400);

    const rejectOk = await requestJson(
      `/admin/superadmin/businesses/${storeD._id}/reject`,
      'POST',
      saToken,
      { reason: 'Missing bakery FSSAI license number' }
    );
    assert.equal(rejectOk.status, 200);
    assert.equal(rejectOk.body.data.business.status, 'rejected');
    assert.equal(rejectOk.body.data.business.statusReason, 'Missing bakery FSSAI license number');
    assert.ok(sentEmails.some((e) => e.to === applicantD.email && e.text.includes('Missing bakery FSSAI license number')));

    // Cannot approve directly from rejected without reopening/resubmitting
    const directRejectToActive = await requestJson(
      `/admin/superadmin/businesses/${storeD._id}/approve`,
      'POST',
      saToken,
      { remarks: 'Bypass attempt' }
    );
    assert.equal(directRejectToActive.status, 400);

    // Rejected application cannot be saved as draft on resubmit endpoint
    const draftAttempt = await requestJson(
      `/businesses/applications/${storeD._id}`,
      'PUT',
      applicantDToken,
      { saveAsDraft: true }
    );
    assert.equal(draftAttempt.status, 400);

    // Resubmit rejected application cleanly -> transitions rejected -> pending
    const resubmitD = await requestJson(
      `/businesses/applications/${storeD._id}`,
      'PUT',
      applicantDToken,
      {
        registrationDetails: {
          registrationNumber: 'FSSAI-DL-2026-8844',
          licenseType: 'FSSAI License',
        },
      }
    );
    assert.equal(resubmitD.status, 200);
    assert.equal(resubmitD.body.data.status, 'pending');

    // Now SuperAdmin can approve resubmitted Store D
    const approveD = await requestJson(
      `/admin/superadmin/businesses/${storeD._id}/approve`,
      'POST',
      saToken,
      { remarks: 'FSSAI license verified' }
    );
    assert.equal(approveD.status, 200);
    assert.equal(approveD.body.data.business.status, 'active');
    console.log('PASS [4]: Rejection reason check, blocked direct rejected->active jump & resubmission verified');

    // -------------------------------------------------------------
    // 5. Suspension Workflow, Storefront/Catalog/Checkout Impact, Multi-Business & Data Preservation
    // -------------------------------------------------------------
    // Approve Store A first so we can create products, historical order, active order, and review
    const approveA = await requestJson(
      `/admin/superadmin/businesses/${storeA._id}/approve`,
      'POST',
      saToken,
      { remarks: 'Initial approval' }
    );
    assert.equal(approveA.status, 200);

    const [prodA1, prodB1] = await Product.create([
      {
        business: String(storeA._id),
        name: `Wireless Studio Headphones ${runId}`,
        price: 1500,
        category: 'Electronics',
        stock: 20,
        trackInventory: true,
        isAvailable: true,
      },
      {
        business: String(storeB._id),
        name: `Organic Espresso Beans ${runId}`,
        price: 450,
        category: 'Groceries',
        stock: 30,
        trackInventory: true,
        isAvailable: true,
      },
    ]);

    // Historical completed order + payment + review + active confirmed order on Store A
    const [histOrder, activeOrder] = await Order.create([
      {
        orderNumber: `ORD-HIST-${runId}`,
        customer: String(customer._id),
        customerName: customer.name,
        customerEmail: customer.email,
        business: String(storeA._id),
        businessName: storeA.name,
        items: [{ product: String(prodA1._id), name: prodA1.name, price: 1500, quantity: 1 }],
        subtotal: 1500,
        deliveryFee: 0,
        totalAmount: 1500,
        deliveryType: 'pickup',
        paymentMethod: 'razorpay',
        paymentStatus: 'paid',
        paymentGateway: {
          providerKey: 'razorpay',
          providerLabel: 'Razorpay',
          status: 'successful',
          currency: 'INR',
          amount: 1500,
          amountPaise: 150000,
        },
        orderStatus: 'Completed',
      },
      {
        orderNumber: `ORD-ACT-${runId}`,
        customer: String(customer._id),
        customerName: customer.name,
        customerEmail: customer.email,
        business: String(storeA._id),
        businessName: storeA.name,
        items: [{ product: String(prodA1._id), name: prodA1.name, price: 1500, quantity: 1 }],
        subtotal: 1500,
        deliveryFee: 0,
        totalAmount: 1500,
        deliveryType: 'pickup',
        paymentMethod: 'pay_at_store',
        paymentStatus: 'pending',
        orderStatus: 'Pending',
      },
    ]);

    const histReview = await Review.create({
      reviewType: 'business',
      customer: String(customer._id),
      customerName: customer.name,
      business: String(storeA._id),
      order: String(histOrder._id),
      verifiedPurchase: true,
      rating: 5,
      comment: 'Great store before suspension!',
      status: 'published',
    });

    // Storefront & product currently visible before suspension
    const pubBeforeSusp = await requestJson('/businesses');
    assert.ok(pubBeforeSusp.body.data.some((b: any) => String(b._id) === String(storeA._id)));

    // Missing reason rejected
    assert.equal(
      (await requestJson(`/admin/superadmin/businesses/${storeA._id}/suspend`, 'POST', saToken, { reason: ' ' })).status,
      400
    );

    // Invalid state transition: create a draft store E and try suspending it directly -> 400
    const storeE = await Business.create({
      owner: String(merchantM._id),
      name: `Mira Draft ${runId}`,
      slug: `mira-draft-${runId}`,
      category: 'Electronics',
      phone: '9811112299',
      address: '99 Draft Road',
      city: 'Pune',
      status: 'draft',
    });
    assert.equal(
      (await requestJson(`/admin/superadmin/businesses/${storeE._id}/suspend`, 'POST', saToken, { reason: 'Cannot suspend draft' })).status,
      400
    );

    // Suspend Store A
    const suspendA = await requestJson(
      `/admin/superadmin/businesses/${storeA._id}/suspend`,
      'POST',
      saToken,
      { reason: 'Temporary counterfeit inspection audit' }
    );
    assert.equal(suspendA.status, 200);
    assert.equal(suspendA.body.data.business.status, 'suspended');
    assert.equal(suspendA.body.data.business.reviewedBy, String(superAdmin._id));
    assert.ok(sentEmails.some((e) => e.to === merchantM.email && e.text.includes('Temporary counterfeit inspection audit')));

    // Merchant user account remains active & Store B (same merchant) remains active & visible!
    const merchAccountAfter = await User.findById(merchantM._id);
    assert.equal(merchAccountAfter?.status, 'active');
    assert.equal((await requestJson('/auth/me', 'GET', merchantMToken)).status, 200);

    const storeBAfter = await Business.findById(storeB._id);
    assert.equal(storeBAfter?.status, 'active');

    // Public endpoints hide Store A and Product A1, keep Store B and Product B1
    const pubAfterSusp = await requestJson('/businesses');
    assert.equal(pubAfterSusp.body.data.some((b: any) => String(b._id) === String(storeA._id)), false);
    assert.equal(pubAfterSusp.body.data.some((b: any) => String(b._id) === String(storeB._id)), true);
    assert.equal((await requestJson(`/businesses/slug/${storeA.slug}`)).status, 404);
    assert.equal((await requestJson(`/businesses/${storeA._id}`)).status, 404);

    const prodListAfterSusp = await requestJson('/products');
    assert.equal(prodListAfterSusp.body.data.some((p: any) => String(p._id) === String(prodA1._id)), false);
    assert.equal(prodListAfterSusp.body.data.some((p: any) => String(p._id) === String(prodB1._id)), true);
    assert.equal((await requestJson(`/products/${prodA1._id}`)).status, 404);

    // Customer cart & checkout against suspended Store A blocked
    const addCartRes = await requestJson('/cart/items', 'POST', customerToken, {
      productId: String(prodA1._id),
      quantity: 1,
    });
    assert.ok([400, 403, 404].includes(addCartRes.status), `Expected blocked cart add, got ${addCartRes.status}`);

    const checkoutSuspRes = await requestJson('/orders', 'POST', customerToken, {
      businessId: String(storeA._id),
      items: [{ productId: String(prodA1._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
    });
    assert.ok([400, 403, 404].includes(checkoutSuspRes.status), `Expected blocked checkout, got ${checkoutSuspRes.status}`);

    // Merchant edits & order status updates blocked on suspended Store A
    assert.equal(
      (await requestJson(`/businesses/${storeA._id}`, 'PUT', merchantMToken, { tagline: 'Trying edit while suspended' })).status,
      403
    );
    const merchOrderUpdateSusp = await requestJson(
      `/orders/${activeOrder._id}/status`,
      'PUT',
      merchantMToken,
      { status: 'Accepted' }
    );
    assert.equal(merchOrderUpdateSusp.status, 403);
    assert.equal(merchOrderUpdateSusp.body.code, 'BUSINESS_NOT_ACTIVE');

    // Historical orders, payments, and reviews preserved intact!
    assert.equal(await Order.countDocuments({ business: String(storeA._id) }), 2);
    const preservedOrder = await Order.findById(histOrder._id);
    assert.equal(preservedOrder?.paymentStatus, 'paid');
    const preservedReview = await Review.findById(histReview._id);
    assert.equal(preservedReview?.rating, 5);
    console.log('PASS [5]: Suspension hides Store A, preserves historical orders/reviews & leaves Store B/User active');

    // -------------------------------------------------------------
    // 6. Controlled Reinstatement, Concurrency Race Guard, AuditLog & UI Render Check
    // -------------------------------------------------------------
    // Reinstate without reason -> 400
    assert.equal(
      (await requestJson(`/admin/superadmin/businesses/${storeA._id}/reinstate`, 'POST', saToken, { reason: ' ' })).status,
      400
    );
    // Direct /approve on suspended store blocked
    assert.equal(
      (await requestJson(`/admin/superadmin/businesses/${storeA._id}/approve`, 'POST', saToken, { remarks: 'Wrong path' })).status,
      400
    );

    // Valid reinstate
    const reinstateA = await requestJson(
      `/admin/superadmin/businesses/${storeA._id}/reinstate`,
      'POST',
      saToken,
      { reason: 'Inspection passed and compliance documents verified' }
    );
    assert.equal(reinstateA.status, 200);
    assert.equal(reinstateA.body.data.business.status, 'active');
    assert.equal(reinstateA.body.data.transition.isReinstatement, true);
    assert.ok(sentEmails.some((e) => e.to === merchantM.email && e.subject.includes('reinstated')));

    // Storefront, product, merchant edits, and order transitions restored cleanly
    assert.equal((await requestJson(`/businesses/slug/${storeA.slug}`)).status, 200);
    assert.equal((await requestJson(`/products/${prodA1._id}`)).status, 200);
    assert.equal(
      (await requestJson(`/businesses/${storeA._id}`, 'PUT', merchantMToken, { tagline: 'Back open and verified!' })).status,
      200
    );
    assert.equal(
      (await requestJson(`/orders/${activeOrder._id}/status`, 'PUT', merchantMToken, { status: 'Accepted' })).status,
      200
    );

    // Concurrency test: two simultaneous suspend requests -> exactly 1 succeeds (200) and 1 fails (409)
    const [race1, race2] = await Promise.all([
      requestJson(`/admin/superadmin/businesses/${storeA._id}/suspend`, 'POST', saToken, { reason: 'Race check 1' }),
      requestJson(`/admin/superadmin/businesses/${storeA._id}/suspend`, 'POST', saToken, { reason: 'Race check 2' }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(raceStatuses, [200, 409]);

    // AuditLog verification
    const bizAuditCount = await AuditLog.countDocuments({
      targetType: 'business',
      action: {
        $in: [
          'superadmin_business_approved',
          'superadmin_business_rejected',
          'superadmin_business_suspended',
          'superadmin_business_reinstated',
        ],
      },
    });
    assert.ok(bizAuditCount >= 5, `Expected >= 5 moderation AuditLog entries, got ${bizAuditCount}`);

    // Email builder unit check + React SSR smoke check for BusinessStatusPage
    const emailSample = buildBusinessStatusEmailContent({
      recipientName: 'Mira',
      businessName: storeA.name,
      action: 'rejected',
      reason: 'Need clearer address proof',
    });
    assert.ok(emailSample.html.includes('Need clearer address proof'));
    assert.ok(emailSample.html.includes('/merchant/status'));

    const rejectedUiHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          Routes,
          null,
          React.createElement(
            Route,
            {
              path: '*',
              element: React.createElement(Outlet, {
                context: {
                  business: {
                    _id: String(storeD._id),
                    name: storeD.name,
                    status: 'rejected',
                    statusReason: 'Missing bakery license',
                  },
                },
              }),
            },
            React.createElement(Route, {
              index: true,
              element: React.createElement(BusinessStatusPage),
            })
          )
        )
      )
    );
    assert.ok(rejectedUiHtml.includes('Revise &amp; Resubmit Application'));
    assert.ok(rejectedUiHtml.includes('Missing bakery license'));

    console.log('PASS [6]: Reinstatement, concurrency lock, AuditLog & status UI SSR verified');
    console.log('\nALL PHASE 8 TASK 3 SUPERADMIN BUSINESS APPROVAL & SUSPENSION TESTS PASSED CLEANLY.');
  } finally {
    setEmailTransportForTesting(null);
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (connected) {
      await mongoose.connection.dropDatabase().catch(() => {});
      await mongoose.disconnect().catch(() => {});
    }
  }
}

runSuperAdminBusinessModerationTests().catch((err) => {
  console.error('SUPERADMIN BUSINESS MODERATION TESTS FAILED:', err);
  process.exitCode = 1;
});
