import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  AuditLog,
  Business,
  Category,
  CommissionRecord,
  DocumentSequence,
  FinancialDocument,
  Notification,
  Order,
  PaymentWebhookEvent,
  PlatformSetting,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import adminRoutes from '../routes/admin.routes.js';
import businessRoutes from '../routes/business.routes.js';
import orderRoutes from '../routes/order.routes.js';
import paymentRoutes from '../routes/payment.routes.js';
import { ensureOrderInvoiceDocument } from '../services/document.service.js';
import { clearPaymentProviderCacheForTesting } from '../services/paymentProvider/registry.js';

async function runDocumentManagementTests() {
  const runId = `DOC8-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    categories: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let originalGlobalSettings: any = null;
  let server: http.Server | null = null;
  const prevEnv = {
    PAYMENT_GATEWAY_MODE: process.env.PAYMENT_GATEWAY_MODE,
    PAYMENT_GATEWAY_ENV: process.env.PAYMENT_GATEWAY_ENV,
    PAYMENT_GATEWAY_KEY: process.env.PAYMENT_GATEWAY_KEY,
    PAYMENT_GATEWAY_SECRET: process.env.PAYMENT_GATEWAY_SECRET,
    PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
    RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET,
  };

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Category.init(),
      Product.init(),
      Order.init(),
      DocumentSequence.init(),
      FinancialDocument.init(),
      CommissionRecord.init(),
      PlatformSetting.init(),
      AuditLog.init(),
      Notification.init(),
    ]);

    const secretPlaceholder = 'rzp_test_doc_secret_should_never_leak';
    process.env.PAYMENT_GATEWAY_MODE = 'mock';
    process.env.PAYMENT_GATEWAY_ENV = 'test';
    process.env.PAYMENT_GATEWAY_KEY = 'rzp_test_doc_key';
    process.env.PAYMENT_GATEWAY_SECRET = secretPlaceholder;
    process.env.PAYMENT_WEBHOOK_SECRET = `whsec_${runId}`;
    process.env.RAZORPAY_WEBHOOK_SECRET = `whsec_${runId}`;
    clearPaymentProviderCacheForTesting();

    originalGlobalSettings = await PlatformSetting.findOne({ key: 'global' }).lean();
    await PlatformSetting.findOneAndUpdate(
      { key: 'global' },
      {
        $set: {
          documentConfig: {
            invoicePrefix: 'LH-INV',
            receiptPrefix: 'LH-RCT',
            refundPrefix: 'LH-RFN',
            creditNotePrefix: 'LH-CN',
            platformBrandName: 'LocalHub Marketplace',
            platformSupportEmail: 'support@localhub.platform',
          },
        },
        $setOnInsert: { key: 'global' },
      },
      { upsert: true }
    );

    const makeUser = async (
      name: string,
      role: 'customer' | 'owner' | 'delivery_person' | 'admin' | 'superadmin'
    ) => {
      const user = await User.create({
        name,
        email: `${runId.toLowerCase()}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9876543210',
        password: 'hashed-test-password',
        role,
      });
      createdIds.users.push(String(user._id));
      const token = jwt.sign(
        { id: String(user._id), email: user.email, role: user.role },
        getJwtSecret(),
        { expiresIn: '1h' }
      );
      return { user, token };
    };

    const [customerA, customerB, merchantA, merchantB, deliveryGuy, adminUser] = await Promise.all([
      makeUser('Doc Customer A', 'customer'),
      makeUser('Doc Customer B', 'customer'),
      makeUser('Doc Merchant A', 'owner'),
      makeUser('Doc Merchant B', 'owner'),
      makeUser('Doc Courier', 'delivery_person'),
      makeUser('Doc Admin', 'admin'),
    ]);

    const cat = await Category.create({
      name: `${runId} Gourmet`,
      slug: `${runId.toLowerCase()}-gourmet`,
      isActive: true,
    });
    createdIds.categories.push(String(cat._id));

    const [bizNonTax, bizRival, bizTaxVerified] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Artisanal Roasters`,
        slug: `${runId.toLowerCase()}-roasters`,
        category: cat.name,
        phone: '9800022201',
        email: 'roasters@example.com',
        address: '42 Roast Lane',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        paymentSettings: {
          codEnabled: true,
          payAtStoreEnabled: true,
        },
        registrationDetails: {
          registrationNumber: 'REG-NTX-100',
          licenseType: 'Trade',
          taxId: '', // Intentionally missing taxId -> Non-Tax Invoice
        },
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Rival Books`,
        slug: `${runId.toLowerCase()}-rival-books`,
        category: cat.name,
        phone: '9800022202',
        address: '99 Rival St',
        city: 'Mumbai',
        status: 'active',
      }),
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Verified Tax Mart`,
        slug: `${runId.toLowerCase()}-tax-mart`,
        category: cat.name,
        phone: '9800022203',
        email: 'billing@taxmart.example.com',
        address: '108 GST Plaza, MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560002',
        country: 'India',
        status: 'active',
        deliveryAvailable: true,
        pickupAvailable: true,
        registrationDetails: {
          registrationNumber: 'CIN-123456',
          licenseType: 'GST',
          taxId: '29ABCDE1234F1Z5',
        },
      }),
    ]);
    createdIds.businesses.push(String(bizNonTax._id), String(bizRival._id), String(bizTaxVerified._id));

    // Create 16 products on bizNonTax to test multi-page long item table + normal products
    const longProducts = await Promise.all(
      Array.from({ length: 16 }).map((_, idx) =>
        Product.create({
          business: String(bizNonTax._id),
          name: `${runId} Reserve Estate Coffee Blend Box #${idx + 1} — Single Origin Medium Dark Roast Whole Bean 500g Limited Harvest Edition`,
          category: cat.name,
          price: 250 + idx * 10,
          stock: 100,
          sku: `${runId}-SKU-${idx + 1}`,
          isAvailable: true,
        })
      )
    );
    const cakeProd = longProducts[0];
    const taxProd = await Product.create({
      business: String(bizTaxVerified._id),
      name: `${runId} GST Verified Laptop Stand`,
      category: cat.name,
      price: 1000,
      stock: 50,
      sku: `${runId}-TAX1`,
      isAvailable: true,
    });
    createdIds.products.push(...longProducts.map(p => String(p._id)), String(taxProd._id));

    const app = express();
    app.use('/api/payments/webhook', express.raw({ type: '*/*', limit: '2mb' }));
    app.use(
      express.json({
        limit: '5mb',
        verify: (req: any, _res, buf) => {
          req.rawBody = buf.toString('utf8');
        },
      })
    );
    app.use('/api/orders', orderRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/payments', paymentRoutes);
    app.use('/api/admin', adminRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${port}/api`;

    const reqJson = async (
      path: string,
      method: string,
      token?: string,
      payload?: any,
      extraHeaders: Record<string, string> = {}
    ) => {
      const headers: Record<string, string> = { ...extraHeaders };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (payload !== undefined && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: payload !== undefined ? (typeof payload === 'string' ? payload : JSON.stringify(payload)) : undefined,
      });
      const text = await res.text();
      let body: any = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
      return { status: res.status, body, text };
    };

    const reqBinary = async (path: string, token?: string) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await fetch(`${baseUrl}${path}`, { method: 'GET', headers });
      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      let jsonBody: any = null;
      if ((res.headers.get('content-type') || '').includes('application/json')) {
        try {
          jsonBody = JSON.parse(buffer.toString('utf8'));
        } catch {
          jsonBody = null;
        }
      }
      return {
        status: res.status,
        headers: res.headers,
        buffer,
        jsonBody,
      };
    };

    // -------------------------------------------------------------------
    // 1. Place Online Order (Pending) -> Check Invoice Ready & Receipt Blocked
    // -------------------------------------------------------------------
    const onlineCreate = await reqJson('/orders', 'POST', customerA.token, {
      businessId: String(bizNonTax._id),
      items: [
        { productId: String(longProducts[0]._id), quantity: 1 },
        { productId: String(longProducts[1]._id), quantity: 1 },
      ],
      deliveryType: 'delivery',
      deliveryAddress: {
        fullName: 'Doc Customer A',
        phone: '9876543210',
        street: '10 Coffee St',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
      },
      phone: '9876543210',
      paymentMethod: 'online',
      idempotencyKey: `${runId}-online-1`,
    });
    assert.equal(onlineCreate.status, 201, `Online order creation failed: ${onlineCreate.text}`);
    const onlineOrderId = String(onlineCreate.body.data._id);
    createdIds.orders.push(onlineOrderId);

    // Pending order: Invoice available, Receipt strictly blocked!
    const pendingList = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', customerA.token);
    assert.equal(pendingList.status, 200);
    assert.equal(pendingList.body.data.eligibility.invoiceAvailable, true);
    assert.equal(pendingList.body.data.eligibility.receiptAvailable, false);
    assert.equal(pendingList.body.data.documents.length, 1);
    const initialInvoice = pendingList.body.data.documents[0];
    assert.equal(initialInvoice.documentType, 'invoice');
    assert.equal(initialInvoice.isTaxInvoice, false, 'Invoice must NOT claim Tax Invoice without seller GSTIN & tax rate');
    assert.equal(initialInvoice.complianceFlags.taxConfigured, false);
    assert.ok(initialInvoice.complianceFlags.missingFields.length > 0);
    assert.match(initialInvoice.documentNumber, /^LH-INV-\d{4}-\d{6}$/);

    // Attempt receipt download while pending -> MUST reject 400!
    const pendingReceiptPdf = await reqBinary(`/orders/${onlineOrderId}/receipt/pdf`, customerA.token);
    assert.equal(pendingReceiptPdf.status, 400);
    assert.equal(pendingReceiptPdf.jsonBody?.code, 'RECEIPT_PAYMENT_UNVERIFIED');

    // Attempt receipt download when payment fails -> MUST reject 400!
    await Order.updateOne({ _id: onlineOrderId }, { $set: { paymentStatus: 'failed' } });
    const failedReceiptPdf = await reqBinary(`/orders/${onlineOrderId}/receipt/pdf`, customerA.token);
    assert.equal(failedReceiptPdf.status, 400);
    assert.equal(failedReceiptPdf.jsonBody?.code, 'RECEIPT_PAYMENT_UNVERIFIED');
    // Restore to pending for online payment session + verify
    await Order.updateOne({ _id: onlineOrderId }, { $set: { paymentStatus: 'pending' } });

    // -------------------------------------------------------------------
    // 2. Authorization & RBAC + Secret Safety + Immutability
    // -------------------------------------------------------------------
    const unauthDocs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET');
    assert.equal(unauthDocs.status, 401);
    const unauthPdf = await reqBinary(`/orders/${onlineOrderId}/invoice/pdf`);
    assert.equal(unauthPdf.status, 401);

    const crossCustDocs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', customerB.token);
    assert.equal(crossCustDocs.status, 403);
    const crossCustPdf = await reqBinary(`/orders/${onlineOrderId}/invoice/pdf`, customerB.token);
    assert.equal(crossCustPdf.status, 403);

    const crossMerchDocs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', merchantB.token);
    assert.equal(crossMerchDocs.status, 403);
    const courierDocs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', deliveryGuy.token);
    assert.equal(courierDocs.status, 403);

    const ownerDocs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', merchantA.token);
    assert.equal(ownerDocs.status, 200);

    const custAdminAccess = await reqJson('/admin/documents', 'GET', customerA.token);
    assert.equal(custAdminAccess.status, 403);
    const merchAdminAccess = await reqJson('/admin/documents', 'GET', merchantA.token);
    assert.equal(merchAdminAccess.status, 403);

    // Tampering protection on immutable document
    const mutateRes = await reqJson(
      `/orders/${onlineOrderId}/documents/${initialInvoice._id}`,
      'DELETE',
      customerA.token
    );
    assert.equal(mutateRes.status, 405);
    assert.equal(mutateRes.body?.code, 'DOCUMENT_IMMUTABLE');

    // -------------------------------------------------------------------
    // 3. Complete Verified Online Payment -> Auto-Issued Receipt & PDF Check
    // -------------------------------------------------------------------
    const initPay = await reqJson(
      `/payments/orders/${onlineOrderId}/session`,
      'POST',
      customerA.token,
      {}
    );
    assert.equal(initPay.status, 200, `Online payment session failed: ${initPay.text}`);
    const providerOrderId = initPay.body.data.providerOrderId;
    const providerPaymentId = `pay_mock_${runId}_1`;
    const mockSig = crypto
      .createHmac('sha256', secretPlaceholder)
      .update(`${providerOrderId}|${providerPaymentId}`)
      .digest('hex');

    const verifyPay = await reqJson(
      `/payments/orders/${onlineOrderId}/verify`,
      'POST',
      customerA.token,
      {
        providerOrderId,
        providerPaymentId,
        signature: mockSig,
      }
    );
    assert.equal(verifyPay.status, 200, `Payment verify failed: ${verifyPay.text}`);

    const paidList = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', customerA.token);
    assert.equal(paidList.status, 200);
    assert.equal(paidList.body.data.eligibility.receiptAvailable, true);
    const receiptDoc = paidList.body.data.documents.find((d: any) => d.documentType === 'payment_receipt');
    assert.ok(receiptDoc, 'Verified online payment must issue payment_receipt automatically');
    assert.match(receiptDoc.documentNumber, /^LH-RCT-\d{4}-\d{6}$/);
    assert.equal(receiptDoc.paymentSummary.paymentReference, providerPaymentId);

    // Concurrent downloads must never duplicate document numbers or fail!
    const concurrentPdfs = await Promise.all([
      reqBinary(`/orders/${onlineOrderId}/receipt/pdf`, customerA.token),
      reqBinary(`/orders/${onlineOrderId}/receipt/pdf`, merchantA.token),
      reqBinary(`/orders/${onlineOrderId}/receipt/pdf`, adminUser.token),
    ]);
    for (const r of concurrentPdfs) {
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('content-type'), 'application/pdf');
      assert.equal(r.headers.get('x-document-number'), receiptDoc.documentNumber);
      assert.equal(r.buffer.subarray(0, 5).toString('latin1'), '%PDF-');
      assert.ok(!r.buffer.toString('latin1').includes(secretPlaceholder), 'Gateway secret leaked in PDF!');
    }

    const receiptDocsAfterConcurrency = await FinancialDocument.find({
      orderId: onlineOrderId,
      documentType: 'payment_receipt',
    }).lean();
    assert.equal(receiptDocsAfterConcurrency.length, 1, 'Must never create duplicate receipt documents under concurrency');

    // -------------------------------------------------------------------
    // 4. COD & Pay-at-Store Receipt Verification
    // -------------------------------------------------------------------
    const codCreate = await reqJson('/orders', 'POST', customerA.token, {
      businessId: String(bizNonTax._id),
      items: [{ productId: String(cakeProd._id), quantity: 1 }],
      deliveryType: 'delivery',
      deliveryAddress: {
        fullName: 'Doc Customer A',
        phone: '9876543210',
        street: '10 Coffee St',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
      },
      phone: '9876543210',
      paymentMethod: 'cod',
    });
    assert.equal(codCreate.status, 201);
    const codOrderId = String(codCreate.body.data._id);
    createdIds.orders.push(codOrderId);

    assert.equal((await reqBinary(`/orders/${codOrderId}/receipt/pdf`, customerA.token)).status, 400);
    const codConfirm = await reqJson(`/orders/${codOrderId}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: `COD-${runId}`,
    });
    assert.equal(codConfirm.status, 200);
    const codPdf = await reqBinary(`/orders/${codOrderId}/receipt/pdf`, customerA.token);
    assert.equal(codPdf.status, 200);
    assert.equal(codPdf.buffer.subarray(0, 5).toString('latin1'), '%PDF-');

    const pasCreate = await reqJson('/orders', 'POST', customerA.token, {
      businessId: String(bizNonTax._id),
      items: [{ productId: String(cakeProd._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9876543210',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(pasCreate.status, 201);
    const pasOrderId = String(pasCreate.body.data._id);
    createdIds.orders.push(pasOrderId);

    assert.equal((await reqBinary(`/orders/${pasOrderId}/receipt/pdf`, customerA.token)).status, 400);
    const pasConfirm = await reqJson(`/orders/${pasOrderId}/payment`, 'PUT', merchantA.token, {
      paymentStatus: 'paid',
      confirmed: true,
      reference: `POS-${runId}`,
    });
    assert.equal(pasConfirm.status, 200);
    assert.equal((await reqBinary(`/orders/${pasOrderId}/receipt/pdf`, customerA.token)).status, 200);

    // -------------------------------------------------------------------
    // 5. Partial & Full Verified Refund Confirmations & Linked Credit Notes
    // -------------------------------------------------------------------
    // Order must be Completed / Cancelled / failed fulfilment before requesting refund
    await Order.updateOne(
      { _id: onlineOrderId },
      { $set: { orderStatus: 'Completed', deliveredAt: new Date() } }
    );

    const submitAndSettleRefundTranche = async (amountRupees: number, trancheIdx: number) => {
      const refReq = await reqJson(`/orders/${onlineOrderId}/refund-request`, 'POST', customerA.token, {
        reason: trancheIdx === 1 ? 'Damaged item delivered' : 'Incorrect or defective batch',
        explanation: `Tranche #${trancheIdx} quality complaint`,
        requestedAmount: amountRupees,
      });
      assert.equal(refReq.status, 201, `Refund req ${trancheIdx} failed: ${refReq.text}`);
      const refundId = String(refReq.body.data.refundRequest.refundId);
      const refundRefCode = String(refReq.body.data.refundRequest.refundReference);

      // While Requested -> refund receipt/credit note MUST block 400
      const unsettledRequestedPdf = await reqBinary(
        `/orders/${onlineOrderId}/refunds/${encodeURIComponent(refundId)}/receipt/pdf`,
        customerA.token
      );
      assert.equal(unsettledRequestedPdf.status, 400);
      assert.equal(unsettledRequestedPdf.jsonBody?.code, 'REFUND_NOT_SETTLED');

      const approveRes = await reqJson(`/admin/refunds/${refundId}/review`, 'POST', adminUser.token, {
        action: 'approve',
        approvedAmount: amountRupees,
        reason: `Approved tranche ${trancheIdx}`,
      });
      assert.equal(approveRes.status, 200, `Refund approve ${trancheIdx} failed: ${approveRes.text}`);

      const initRes = await reqJson(`/admin/refunds/${refundId}/initiate`, 'POST', adminUser.token, {});
      assert.equal(initRes.status, 200, `Refund initiate ${trancheIdx} failed: ${initRes.text}`);
      const providerRefundRef = String(initRes.body.data.refund.providerRefundReference);

      // While Pending (gateway initiated, not yet settled) -> STILL blocked 400!
      const unsettledPendingPdf = await reqBinary(
        `/orders/${onlineOrderId}/refunds/${encodeURIComponent(refundId)}/credit-note/pdf`,
        customerA.token
      );
      assert.equal(unsettledPendingPdf.status, 400);
      assert.equal(unsettledPendingPdf.jsonBody?.code, 'REFUND_NOT_SETTLED');

      const whEventId = `evt-${runId}-rfnd-${trancheIdx}`;
      const whPayload = JSON.stringify({
        event: 'refund.processed',
        event_id: whEventId,
        created_at: Math.floor(Date.now() / 1000),
        payload: {
          refund: {
            entity: {
              id: providerRefundRef,
              entity: 'refund',
              amount: Math.round(amountRupees * 100),
              currency: 'INR',
              payment_id: providerPaymentId,
              receipt: refundRefCode,
              status: 'processed',
              notes: { internalOrderId: onlineOrderId },
            },
          },
        },
      });
      const whSig = crypto
        .createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET!)
        .update(whPayload, 'utf8')
        .digest('hex');

      const whRes = await reqJson('/payments/webhook/razorpay', 'POST', undefined, whPayload, {
        'x-razorpay-signature': whSig,
      });
      assert.equal(whRes.status, 200, `Refund webhook ${trancheIdx} failed: ${whRes.text}`);
      return { refundId, refundRefCode, providerRefundRef, whEventId };
    };

    const tranche1 = await submitAndSettleRefundTranche(150, 1);

    const afterRef1Docs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', customerA.token);
    assert.equal(afterRef1Docs.status, 200);
    const rfndReceipt1 = afterRef1Docs.body.data.documents.find(
      (d: any) => d.documentType === 'refund_receipt' && d.refundId === tranche1.refundId
    );
    const creditNote1 = afterRef1Docs.body.data.documents.find(
      (d: any) => d.documentType === 'credit_note' && d.refundId === tranche1.refundId
    );
    assert.ok(rfndReceipt1, 'Settled partial refund must issue refund_receipt');
    assert.ok(creditNote1, 'Settled partial refund must issue linked credit_note');
    assert.match(rfndReceipt1.documentNumber, /^LH-RFN-\d{4}-\d{6}$/);
    assert.match(creditNote1.documentNumber, /^LH-CN-\d{4}-\d{6}$/);
    assert.equal(rfndReceipt1.parentDocumentNumber, initialInvoice.documentNumber);
    assert.equal(creditNote1.parentDocumentNumber, initialInvoice.documentNumber);
    assert.equal(creditNote1.refundSummary.refundAmount, 150);

    // Download both partial refund PDFs
    const rfnd1Pdf = await reqBinary(
      `/orders/${onlineOrderId}/refunds/${encodeURIComponent(tranche1.refundId)}/receipt/pdf`,
      customerA.token
    );
    const cn1Pdf = await reqBinary(
      `/orders/${onlineOrderId}/refunds/${encodeURIComponent(tranche1.refundId)}/credit-note/pdf`,
      customerA.token
    );
    assert.equal(rfnd1Pdf.status, 200);
    assert.equal(cn1Pdf.status, 200);
    assert.equal(cn1Pdf.buffer.subarray(0, 5).toString('latin1'), '%PDF-');

    // Verify original invoice stays 100% immutable!
    const originalInvoiceRecheck: any = await FinancialDocument.findById(initialInvoice._id).lean();
    assert.equal(originalInvoiceRecheck.documentNumber, initialInvoice.documentNumber);
    assert.equal(
      originalInvoiceRecheck.financialSummary.totalAmount,
      initialInvoice.financialSummary.totalAmount
    );

    // Second tranche (remaining balance)
    const remaining = Number(onlineCreate.body.data.totalAmount) - 150;
    const tranche2 = await submitAndSettleRefundTranche(remaining, 2);

    const afterRef2Docs = await reqJson(`/orders/${onlineOrderId}/documents`, 'GET', customerA.token);
    const cnDocs = afterRef2Docs.body.data.documents.filter((d: any) => d.documentType === 'credit_note');
    assert.equal(cnDocs.length, 2, 'Two refund tranches must generate two separate linked credit notes');
    assert.notEqual(cnDocs[0].documentNumber, cnDocs[1].documentNumber);
    await PaymentWebhookEvent.deleteMany({ eventId: { $in: [tranche1.whEventId, tranche2.whEventId] } });

    // -------------------------------------------------------------------
    // 6. Verified Tax Invoice Compliance Check (Only when GSTIN + Address + Tax Configured)
    // -------------------------------------------------------------------
    const taxOrder = await Order.create({
      orderNumber: `LH-${runId}-TAX`,
      customer: String(customerA.user._id),
      customerName: 'Doc Customer A',
      business: String(bizTaxVerified._id),
      businessName: bizTaxVerified.name,
      items: [
        {
          product: String(taxProd._id),
          name: taxProd.name,
          sku: taxProd.sku,
          price: 1000,
          quantity: 1,
        },
      ],
      subtotal: 1000,
      discount: 0,
      taxAmount: 180,
      deliveryFee: 0,
      totalAmount: 1180,
      pricingSnapshot: {
        subtotal: 1000,
        discount: 0,
        deliveryFee: 0,
        taxAmount: 180,
        taxConfigured: true,
        taxRatePercent: 18,
        totalAmount: 1180,
        calculatedAt: new Date(),
      },
      deliveryType: 'pickup',
      phone: '9876543210',
      paymentMethod: 'online',
      paymentStatus: 'paid',
      capturedAmount: 1180,
      orderStatus: 'Accepted',
    });
    createdIds.orders.push(String(taxOrder._id));
    const taxInv = await ensureOrderInvoiceDocument(taxOrder, {
      actorId: String(customerA.user._id),
      actorRole: 'customer',
    });
    assert.equal(taxInv.isTaxInvoice, true, 'Full seller GSTIN + address + tax configured should mark verified Tax Invoice');
    assert.equal(taxInv.complianceFlags.sellerTaxIdPresent, true);
    assert.equal(taxInv.complianceFlags.sellerAddressPresent, true);
    assert.equal(taxInv.complianceFlags.taxConfigured, true);
    assert.equal(taxInv.complianceFlags.missingFields.length, 0);
    assert.equal(taxInv.sellerSnapshot.taxId, '29ABCDE1234F1Z5');

    const taxPdfRes = await reqBinary(`/orders/${taxOrder._id}/invoice/pdf`, customerA.token);
    assert.equal(taxPdfRes.status, 200);
    assert.equal(taxPdfRes.buffer.subarray(0, 5).toString('latin1'), '%PDF-');

    // -------------------------------------------------------------------
    // 7. Multi-Page PDF Wrapping & Pagination + Historical Snapshot Immutability
    // -------------------------------------------------------------------
    const bigOrderCreate = await reqJson('/orders', 'POST', customerA.token, {
      businessId: String(bizNonTax._id),
      items: longProducts.map(p => ({ productId: String(p._id), quantity: 1 })),
      deliveryType: 'delivery',
      deliveryAddress: {
        fullName: 'Doc Customer A',
        phone: '9876543210',
        street: '77 Long Boulevard',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        country: 'India',
      },
      phone: '9876543210',
      paymentMethod: 'cod',
    });
    assert.equal(bigOrderCreate.status, 201);
    const bigOrderId = String(bigOrderCreate.body.data._id);
    createdIds.orders.push(bigOrderId);

    const bigPdf = await reqBinary(`/orders/${bigOrderId}/invoice/pdf`, customerA.token);
    assert.equal(bigPdf.status, 200);
    const bigPdfLatin1 = bigPdf.buffer.toString('latin1');
    const pageMatches = bigPdfLatin1.match(/\/Type\s*\/Page\b/g) || [];
    assert.ok(pageMatches.length >= 2, `16 long-description line items should paginate into >= 2 pages, got ${pageMatches.length}`);

    // Snapshot Immutability: rename merchant address & store name AFTER invoice issued
    const bigInvDocBefore: any = await FinancialDocument.findOne({
      orderId: bigOrderId,
      documentType: 'invoice',
    }).lean();
    const originalSnapName = bigInvDocBefore.sellerSnapshot.businessName;
    await Business.updateOne(
      { _id: bizNonTax._id },
      { $set: { name: `${runId} Renamed Later Roasters`, address: '999 New Plaza' } }
    );
    const bigInvDocAfter: any = await FinancialDocument.findById(bigInvDocBefore._id).lean();
    assert.equal(
      bigInvDocAfter.sellerSnapshot.businessName,
      originalSnapName,
      'Historical invoice snapshot must not change after store updates'
    );

    // -------------------------------------------------------------------
    // 8. PDF Generation Failure Recording, Number Preservation & Admin Retry
    // -------------------------------------------------------------------
    const simFailRes = await reqBinary(
      `/admin/documents/${bigInvDocBefore._id}/pdf?simulateFailure=true`,
      adminUser.token
    );
    assert.equal(simFailRes.status, 500);

    const failedDocRecord: any = await FinancialDocument.findById(bigInvDocBefore._id).lean();
    assert.equal(failedDocRecord.generationStatus, 'failed');
    assert.equal(
      failedDocRecord.documentNumber,
      bigInvDocBefore.documentNumber,
      'Failed render must preserve allocated monotonic number'
    );
    assert.ok(failedDocRecord.lastGenerationError.length > 0);

    const retryRes = await reqJson(`/admin/documents/${bigInvDocBefore._id}/retry`, 'POST', adminUser.token);
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.data.generationStatus, 'ready');
    assert.equal(retryRes.body.data.documentNumber, bigInvDocBefore.documentNumber);

    // -------------------------------------------------------------------
    // 9. Admin Search & Prefix Config Update (Monotonic New Number, Audit Logged)
    // -------------------------------------------------------------------
    const adminSearch = await reqJson(
      `/admin/documents?q=${encodeURIComponent(bigInvDocBefore.documentNumber)}`,
      'GET',
      adminUser.token
    );
    assert.equal(adminSearch.status, 200);
    assert.equal(adminSearch.body.data.items.length, 1);

    const cfgUpdate = await reqJson('/admin/documents/config', 'PUT', adminUser.token, {
      invoicePrefix: 'LHT-INV',
      platformBrandName: 'LocalHub Verified Test',
    });
    assert.equal(cfgUpdate.status, 200);
    assert.equal(cfgUpdate.body.data.invoicePrefix, 'LHT-INV');

    // Audit log recorded?
    const cfgAudit = await AuditLog.findOne({
      actor: String(adminUser.user._id),
      action: 'admin.document_config_updated',
    }).lean();
    assert.ok(cfgAudit, 'Admin document config change must write AuditLog entry');

    // New order after prefix update gets LHT-INV-YYYY-XXXXXX without changing past LH-INV documents
    const afterCfgOrder = await reqJson('/orders', 'POST', customerA.token, {
      businessId: String(bizNonTax._id),
      items: [{ productId: String(cakeProd._id), quantity: 1 }],
      deliveryType: 'pickup',
      phone: '9876543210',
      paymentMethod: 'pay_at_store',
    });
    assert.equal(afterCfgOrder.status, 201);
    const afterCfgId = String(afterCfgOrder.body.data._id);
    createdIds.orders.push(afterCfgId);
    const afterCfgDocs = await reqJson(`/orders/${afterCfgId}/documents`, 'GET', customerA.token);
    assert.match(afterCfgDocs.body.data.documents[0].documentNumber, /^LHT-INV-\d{4}-\d{6}$/);

    // Original historical invoice remains unchanged
    const pastInvStillUnchanged: any = await FinancialDocument.findById(bigInvDocBefore._id).lean();
    assert.match(pastInvStillUnchanged.documentNumber, /^LH-INV-\d{4}-\d{6}$/);

    console.log('ALL DOCUMENT MANAGEMENT TESTS PASSED CLEANLY.');
  } finally {
    // Restore original platform settings & clean up all test records
    try {
      if (originalGlobalSettings) {
        const { _id, __v, createdAt, updatedAt, ...rest } = originalGlobalSettings;
        await PlatformSetting.findOneAndUpdate({ key: 'global' }, { $set: rest }, { upsert: true });
      }
      if (createdIds.orders.length > 0) {
        await FinancialDocument.deleteMany({ orderId: { $in: createdIds.orders } });
        await CommissionRecord.deleteMany({ orderId: { $in: createdIds.orders } });
        await AuditLog.deleteMany({ targetId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.users.length > 0) {
        await AuditLog.deleteMany({ actor: { $in: createdIds.users } });
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      if (createdIds.products.length > 0) {
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.categories.length > 0) {
        await Category.deleteMany({ _id: { $in: createdIds.categories } });
      }
    } catch (cleanupErr) {
      console.error('Cleanup error:', cleanupErr);
    }

    Object.entries(prevEnv).forEach(([k, v]) => {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });

    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    await mongoose.disconnect();
  }
}

runDocumentManagementTests()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Document management tests failed:', err);
    process.exit(1);
  });
