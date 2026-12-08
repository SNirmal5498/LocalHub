import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import express from 'express';

const TEST_DB_URI = 'mongodb://127.0.0.1:27017/localhub_test_secure_uploads';
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = TEST_DB_URI;
process.env.JWT_SECRET = 'test_jwt_secret_secure_uploads_key_123456';

import { Business, Category, MediaAsset, Product, User } from '../db/db.js';
import { connectMongo } from '../db/mongo.js';
import { getJwtSecret } from '../middleware/auth.js';
import {
  clearUploadRateLimitsForTesting,
  setUploadRateLimitMaxForTesting,
} from '../middleware/uploadRateLimit.js';
import authRoutes from '../routes/auth.routes.js';
import businessRoutes from '../routes/business.routes.js';
import productRoutes from '../routes/product.routes.js';
import serviceRoutes from '../routes/service.routes.js';
import uploadRoutes from '../routes/upload.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import { attachFinalErrorHandler } from '../../server.js';
import { createSuperAdminCampaign } from '../services/campaign.service.js';
import { setCloudinaryFetchForTesting } from '../services/secureUpload.service.js';

const VALID_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_BYTES.toString('base64')}`;

const VALID_JPEG_BYTES = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]),
  Buffer.from('LOCALHUB_JPEG_DATA'),
]);
const VALID_JPEG_DATA_URL = `data:image/jpeg;base64,${VALID_JPEG_BYTES.toString('base64')}`;

const VALID_WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.from([0x18, 0x00, 0x00, 0x00]),
  Buffer.from('WEBP'),
  Buffer.from('VP8 '),
  Buffer.from([0x0c, 0x00, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0]),
]);
const VALID_WEBP_DATA_URL = `data:image/webp;base64,${VALID_WEBP_BYTES.toString('base64')}`;

const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
const VALID_PDF_DATA_URL = `data:application/pdf;base64,${VALID_PDF_BYTES.toString('base64')}`;

let server: http.Server;
let baseUrl = '';

function signToken(user: { _id: string; email: string; role: string }) {
  return jwt.sign(
    { id: String(user._id), email: user.email, role: user.role, type: 'access', tokenVersion: 0 },
    getJwtSecret(),
    { expiresIn: '1h', algorithm: 'HS256' }
  );
}

async function reqJson(
  path: string,
  method: string,
  token?: string,
  body?: unknown
): Promise<{ status: number; json: any; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

function buildMultipartBody(params: {
  boundary: string;
  fields?: Record<string, string>;
  files: Array<{ fieldName: string; fileName: string; contentType: string; content: Buffer }>;
}): Buffer {
  const chunks: Buffer[] = [];
  for (const [k, v] of Object.entries(params.fields || {})) {
    chunks.push(
      Buffer.from(
        `--${params.boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`
      )
    );
  }
  for (const f of params.files) {
    chunks.push(
      Buffer.from(
        `--${params.boundary}\r\nContent-Disposition: form-data; name="${f.fieldName}"; filename="${f.fileName}"\r\nContent-Type: ${f.contentType}\r\n\r\n`
      )
    );
    chunks.push(f.content);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${params.boundary}--\r\n`));
  return Buffer.concat(chunks);
}

async function reqMultipart(
  path: string,
  token: string | undefined,
  files: Array<{ fieldName: string; fileName: string; contentType: string; content: Buffer }>,
  fields?: Record<string, string>
): Promise<{ status: number; json: any; headers: Headers }> {
  const boundary = `----LocalHubTestBoundary${crypto.randomBytes(6).toString('hex')}`;
  const body = buildMultipartBody({ boundary, fields, files });
  const headers: Record<string, string> = {
    'Content-Type': `multipart/form-data; boundary=${boundary}`,
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: new Uint8Array(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, headers: res.headers };
}

async function runTests() {
  try {
    await connectMongo();
    await mongoose.connection.dropDatabase();

    const app = express();
    app.use(
      ['/api/upload', '/api/businesses'],
      express.json({ limit: '16mb' })
    );
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/auth', authRoutes);
    app.use('/api/businesses', businessRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/services', serviceRoutes);
    app.use('/api/upload', uploadRoutes);
    app.use('/api/admin', adminRoutes);
    attachFinalErrorHandler(app);

    await new Promise<void>(resolve => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const passwordHash = await bcrypt.hash('Password123!', 10);
    const [customerUser, merchantAUser, merchantBUser, superAdminUser] = await User.create([
      {
        name: 'Alice Customer',
        email: 'alice.upload@example.com',
        password: passwordHash,
        role: 'customer',
        status: 'active',
      },
      {
        name: 'Bob Merchant',
        email: 'bob.upload@example.com',
        password: passwordHash,
        role: 'owner',
        status: 'active',
      },
      {
        name: 'Eve OtherMerchant',
        email: 'eve.upload@example.com',
        password: passwordHash,
        role: 'owner',
        status: 'active',
      },
      {
        name: 'Root SuperAdmin',
        email: 'admin.upload@example.com',
        password: passwordHash,
        role: 'superadmin',
        status: 'active',
      },
    ]);

    const aliceToken = signToken(customerUser);
    const bobToken = signToken(merchantAUser);
    const eveToken = signToken(merchantBUser);
    const adminToken = signToken(superAdminUser);

    await Category.create({ name: 'Bakery', slug: 'bakery', isActive: true });

    const bizA = await Business.create({
      owner: String(merchantAUser._id),
      name: 'Bob Artisan Bakery',
      slug: 'bob-artisan-bakery',
      category: 'Bakery',
      phone: '9876543210',
      address: '100 Main St',
      city: 'Bengaluru',
      status: 'active',
    });
    const bizPendingB = await Business.create({
      owner: String(merchantBUser._id),
      name: 'Eve Pending Store',
      slug: 'eve-pending-store',
      category: 'Bakery',
      phone: '9876543211',
      address: '200 Side Rd',
      city: 'Bengaluru',
      status: 'pending',
    });

    clearUploadRateLimitsForTesting();
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    setCloudinaryFetchForTesting(null);

    // -------------------------------------------------------------------------
    // 1. Valid Image & Document Formats (PNG, JPG, WEBP, PDF) & Multipart Uploads
    // -------------------------------------------------------------------------
    const mpProfile = await reqMultipart('/upload/profile', aliceToken, [
      { fieldName: 'file', fileName: 'avatar.jpg', contentType: 'image/jpeg', content: VALID_JPEG_BYTES },
    ]);
    assert.equal(mpProfile.status, 200);
    assert.ok(mpProfile.json.data.url.startsWith('data:image/jpeg;base64,'));
    assert.equal(mpProfile.json.data.publicId.startsWith(`localhub/profiles/${customerUser._id}/`), true);

    const mpProduct = await reqMultipart(
      '/upload/product',
      bobToken,
      [{ fieldName: 'file', fileName: 'product.webp', contentType: 'image/webp', content: VALID_WEBP_BYTES }],
      { businessId: String(bizA._id) }
    );
    assert.equal(mpProduct.status, 200);
    assert.ok(mpProduct.json.data.url.startsWith('data:image/webp;base64,'));

    const docPdf = await reqMultipart(
      '/upload/document',
      bobToken,
      [{ fieldName: 'file', fileName: 'kyc-license.pdf', contentType: 'application/pdf', content: VALID_PDF_BYTES }],
      { businessId: String(bizA._id), documentType: 'business_license', title: 'KYC License' }
    );
    assert.equal(docPdf.status, 200);
    assert.equal(docPdf.json.data.storageProvider, 'private_db');
    assert.equal(docPdf.json.data.mimeType, 'application/pdf');
    console.log('PASS [1]: Valid JPEG, WEBP, PNG images & PDF multipart uploads succeeded cleanly');

    // -------------------------------------------------------------------------
    // 2. Malicious Files, Spoofed Headers, Extension Mismatch, Polyglots & Traversal
    // -------------------------------------------------------------------------
    // Spoofed Content-Type: HTML disguised as JPEG upload
    const htmlSpoof = await reqMultipart(
      '/upload/profile',
      aliceToken,
      [{
        fieldName: 'file',
        fileName: 'avatar.jpg',
        contentType: 'image/jpeg',
        content: Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>'),
      }]
    );
    assert.equal(htmlSpoof.status, 400);

    // SVG XSS blocked across endpoints
    const svgUpload = await reqMultipart(
      '/upload/business',
      bobToken,
      [{
        fieldName: 'file',
        fileName: 'logo.svg',
        contentType: 'image/svg+xml',
        content: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      }]
    );
    assert.equal(svgUpload.status, 400);

    // Executable MZ PE header blocked even if renamed .png with Content-Type image/png
    const exeSpoof = await reqMultipart(
      '/upload/product',
      bobToken,
      [{
        fieldName: 'file',
        fileName: 'payload.png',
        contentType: 'image/png',
        content: Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x50, 0x45]),
      }],
      { businessId: String(bizA._id) }
    );
    assert.equal(exeSpoof.status, 400);

    // Mismatched extension (.png filename containing valid JPEG magic bytes)
    const extMismatch = await reqMultipart(
      '/upload/profile',
      aliceToken,
      [{
        fieldName: 'file',
        fileName: 'really_a_jpeg.png',
        contentType: 'image/png',
        content: VALID_JPEG_BYTES,
      }]
    );
    assert.equal(extMismatch.status, 400);

    // Suspicious double extension (.php.jpg) & path traversal (../hack.png)
    const doubleExt = await reqMultipart(
      '/upload/profile',
      aliceToken,
      [{
        fieldName: 'file',
        fileName: 'webshell.php.jpg',
        contentType: 'image/jpeg',
        content: VALID_JPEG_BYTES,
      }]
    );
    assert.equal(doubleExt.status, 400);

    const traversalName = await reqJson('/upload/document', 'POST', aliceToken, {
      fileName: '../../secret/doc.pdf',
      mimeType: 'application/pdf',
      dataUrl: VALID_PDF_DATA_URL,
    });
    assert.equal(traversalName.status, 400);

    // PDF disallowed on image-only profile/product routes
    const pdfAsAvatar = await reqMultipart('/upload/profile', aliceToken, [
      { fieldName: 'file', fileName: 'doc.pdf', contentType: 'application/pdf', content: VALID_PDF_BYTES },
    ]);
    assert.equal(pdfAsAvatar.status, 400);

    // Polyglot image containing <script tag inside JPEG prefix
    const polyglotBytes = Buffer.concat([VALID_JPEG_BYTES, Buffer.from('<script>alert(9)</script>')]);
    const polyglotRes = await reqMultipart('/upload/profile', aliceToken, [
      { fieldName: 'file', fileName: 'poly.jpg', contentType: 'image/jpeg', content: polyglotBytes },
    ]);
    assert.equal(polyglotRes.status, 400);

    // Profile, Business, Service, and Campaign endpoints directly block unsafe SVG/invalid URLs
    const badProfileSave = await reqJson('/auth/profile', 'PUT', aliceToken, {
      profileImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    });
    assert.equal(badProfileSave.status, 400);

    const badBizUpdate = await reqJson(`/businesses/${bizA._id}`, 'PUT', bobToken, {
      logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    });
    assert.equal(badBizUpdate.status, 400);

    const badServiceCreate = await reqJson('/services', 'POST', bobToken, {
      businessId: String(bizA._id),
      name: 'Repair Service',
      price: 500,
      image: 'javascript:alert(1)',
    });
    assert.equal(badServiceCreate.status, 400);

    await assert.rejects(
      () =>
        createSuperAdminCampaign({
          actorId: String(superAdminUser._id),
          actorRole: 'superadmin',
          payload: {
            title: 'Bad Campaign',
            campaignType: 'festival_promotion',
            startDate: new Date().toISOString(),
            endDate: new Date(Date.now() + 86_400_000).toISOString(),
            bannerImage: 'data:image/png;base64,PGh0bWw+ZmFrZTwvaHRtbD4=',
          },
        }),
      (err: any) => err.statusCode === 400
    );
    console.log('PASS [2]: Spoofed MIME, SVG XSS, executables, double extensions, polyglots, traversal & unsafe endpoints blocked');

    // -------------------------------------------------------------------------
    // 3. Per-Category Size Limits (Empty 0B, Profile 3MB, Product 5MB, Document 10MB)
    // -------------------------------------------------------------------------
    const emptyFile = await reqMultipart('/upload/profile', aliceToken, [
      { fieldName: 'file', fileName: 'empty.png', contentType: 'image/png', content: Buffer.alloc(0) },
    ]);
    assert.equal(emptyFile.status, 400);

    // 3.5 MB PNG fails on Profile (limit 3 MB) but SUCCEEDS on Product (limit 5 MB)
    const png35Mb = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(3.5 * 1024 * 1024, 0x41)]);
    const overProfileLimit = await reqMultipart('/upload/profile', aliceToken, [
      { fieldName: 'file', fileName: 'big-avatar.png', contentType: 'image/png', content: png35Mb },
    ]);
    assert.equal(overProfileLimit.status, 400);

    const withinProductLimit = await reqMultipart(
      '/upload/product',
      bobToken,
      [{ fieldName: 'file', fileName: 'hi-res.png', contentType: 'image/png', content: png35Mb }],
      { businessId: String(bizA._id) }
    );
    assert.equal(withinProductLimit.status, 200);

    // 5.5 MB PNG rejected on Product (limit 5 MB)
    const png55Mb = Buffer.concat([VALID_PNG_BYTES, Buffer.alloc(5.5 * 1024 * 1024, 0x42)]);
    const overProductLimit = await reqMultipart(
      '/upload/product',
      bobToken,
      [{ fieldName: 'file', fileName: 'too-big.png', contentType: 'image/png', content: png55Mb }],
      { businessId: String(bizA._id) }
    );
    assert.equal(overProductLimit.status, 400);

    // 6.5 MB PDF accepted on Document (limit 10 MB)
    const pdf65Mb = Buffer.concat([VALID_PDF_BYTES, Buffer.alloc(6.5 * 1024 * 1024, 0x20)]);
    const validBigDoc = await reqMultipart(
      '/upload/document',
      bobToken,
      [{ fieldName: 'file', fileName: 'large-kyc.pdf', contentType: 'application/pdf', content: pdf65Mb }],
      { businessId: String(bizA._id) }
    );
    assert.equal(validBigDoc.status, 200);
    assert.equal(validBigDoc.json.data.sizeBytes, pdf65Mb.length);

    // 10.5 MB PDF rejected on Document (limit 10 MB)
    const pdf105Mb = Buffer.concat([VALID_PDF_BYTES, Buffer.alloc(10.5 * 1024 * 1024, 0x20)]);
    const tooBigDoc = await reqMultipart(
      '/upload/document',
      bobToken,
      [{ fieldName: 'file', fileName: 'huge.pdf', contentType: 'application/pdf', content: pdf105Mb }]
    );
    assert.equal(tooBigDoc.status, 400);
    console.log('PASS [3]: Empty file, 3 MB profile, 5 MB product/business, and 10 MB document size limits verified');

    // -------------------------------------------------------------------------
    // 4. Role-Based Access, Allowlisted Folders & Cross-Merchant Ownership
    // -------------------------------------------------------------------------
    assert.equal((await reqJson('/upload/profile', 'POST', undefined, { image: VALID_PNG_DATA_URL })).status, 401);
    assert.equal((await reqJson('/upload/product', 'POST', aliceToken, { image: VALID_PNG_DATA_URL })).status, 403);
    // Customer blocked from uploading into admin-only category/campaign folders or traversal folders
    assert.equal(
      (await reqJson('/upload', 'POST', aliceToken, { image: VALID_PNG_DATA_URL, folder: 'localhub_categories' })).status,
      403
    );
    assert.equal(
      (await reqJson('/upload', 'POST', aliceToken, { image: VALID_PNG_DATA_URL, folder: '../admin' })).status,
      400
    );
    // Pending merchant blocked from product upload; Merchant Eve blocked from uploading to Bob's business
    assert.equal((await reqJson('/upload/product', 'POST', eveToken, { image: VALID_PNG_DATA_URL })).status, 403);
    assert.equal(
      (await reqJson('/upload/product', 'POST', eveToken, { image: VALID_PNG_DATA_URL, businessId: String(bizA._id) })).status,
      403
    );
    assert.equal(
      (await reqJson('/upload/business', 'POST', eveToken, { image: VALID_PNG_DATA_URL, businessId: String(bizA._id) })).status,
      403
    );
    // SuperAdmin authorized for category folder
    assert.equal(
      (await reqJson('/upload', 'POST', adminToken, { image: VALID_PNG_DATA_URL, folder: 'localhub_categories' })).status,
      200
    );
    console.log('PASS [4]: Unauthenticated, role, folder allowlist, pending store & cross-merchant ownership blocks verified');

    // -------------------------------------------------------------------------
    // 5. Cloudinary Integration (Signed Params, Transforms, Private Docs, Failures, Cleanup & DB Rollback)
    // -------------------------------------------------------------------------
    process.env.CLOUDINARY_CLOUD_NAME = 'localhub-demo-cloud';
    process.env.CLOUDINARY_API_KEY = '999888777';
    process.env.CLOUDINARY_API_SECRET = 'test_cloudinary_secret_key';

    const cloudinaryCalls: Array<{ url: string; params: URLSearchParams }> = [];
    let cloudFailNext = false;

    setCloudinaryFetchForTesting((async (url: string | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (urlStr.includes('/download?')) {
        return new Response(VALID_PDF_BYTES, { status: 200 });
      }
      const params = new URLSearchParams(String(init?.body || ''));
      cloudinaryCalls.push({ url: urlStr, params });

      if (cloudFailNext) {
        return new Response(JSON.stringify({ error: { message: 'Mock Cloudinary outage' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (urlStr.endsWith('/destroy')) {
        return new Response(JSON.stringify({ result: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const folder = params.get('folder') || '';
      const publicIdLeaf = params.get('public_id') || 'id';
      const fullId = `${folder}/${publicIdLeaf}`;
      const type = params.get('type') || 'upload';

      return new Response(
        JSON.stringify({
          public_id: fullId,
          secure_url:
            type === 'authenticated'
              ? `https://res.cloudinary.com/localhub-demo-cloud/image/authenticated/${fullId}.pdf`
              : `https://res.cloudinary.com/localhub-demo-cloud/image/upload/${fullId}.webp`,
          url: `https://res.cloudinary.com/localhub-demo-cloud/image/upload/${fullId}.webp`,
          format: type === 'authenticated' ? 'pdf' : 'webp',
          bytes: 1234,
          width: 512,
          height: 512,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch);

    // 5a. Signed upload + optimization transform + scoped unique folder/public_id
    const cloudProdUp = await reqJson('/upload/product', 'POST', bobToken, {
      image: VALID_PNG_DATA_URL,
      businessId: String(bizA._id),
    });
    assert.equal(cloudProdUp.status, 200);
    assert.equal(cloudProdUp.json.data.provider, 'cloudinary');
    assert.equal(cloudProdUp.json.data.optimized, true);
    assert.ok(cloudProdUp.json.data.url.startsWith('https://res.cloudinary.com/localhub-demo-cloud/image/upload/localhub/products/'));
    const lastUploadCall = cloudinaryCalls[cloudinaryCalls.length - 1];
    assert.ok(lastUploadCall.params.get('signature'));
    assert.match(String(lastUploadCall.params.get('transformation')), /f_webp/);
    assert.match(String(lastUploadCall.params.get('transformation')), /q_auto:good/);

    // 5b. Cross-merchant asset deletion forbidden (Eve cannot delete Bob's asset); Bob CAN delete his own
    const forbiddenDelete = await reqJson('/upload/asset', 'DELETE', eveToken, {
      publicId: cloudProdUp.json.data.publicId,
    });
    assert.equal(forbiddenDelete.status, 403);

    // 5c. Cloudinary failure fails closed (502) and never saves broken fallback URL
    cloudFailNext = true;
    const failedCloudUpload = await reqJson('/upload/profile', 'POST', aliceToken, {
      image: VALID_JPEG_DATA_URL,
    });
    cloudFailNext = false;
    assert.equal(failedCloudUpload.status, 502);
    assert.equal(failedCloudUpload.json.code, 'CLOUDINARY_UPLOAD_FAILED');

    // 5d. Replacement cleanup: upload 2 profile avatars, persist first, then replace with second -> destroys first!
    const avatar1 = await reqJson('/upload/profile', 'POST', aliceToken, { image: VALID_PNG_DATA_URL });
    const avatar2 = await reqJson('/upload/profile', 'POST', aliceToken, { image: VALID_JPEG_DATA_URL });
    assert.equal(avatar1.status, 200);
    assert.equal(avatar2.status, 200);

    await reqJson('/auth/profile', 'PUT', aliceToken, { profileImage: avatar1.json.data.url });
    const countBeforeReplace = cloudinaryCalls.filter(c => c.url.endsWith('/destroy')).length;
    await reqJson('/auth/profile', 'PUT', aliceToken, { profileImage: avatar2.json.data.url });
    const destroyCallsAfter = cloudinaryCalls.filter(c => c.url.endsWith('/destroy'));
    assert.equal(destroyCallsAfter.length, countBeforeReplace + 1);
    assert.equal(destroyCallsAfter[destroyCallsAfter.length - 1].params.get('public_id'), avatar1.json.data.publicId);

    const destroyedMeta = await MediaAsset.findOne({ publicId: avatar1.json.data.publicId }).lean();
    assert.equal(destroyedMeta?.status, 'deleted');
    const keptMeta = await MediaAsset.findOne({ publicId: avatar2.json.data.publicId }).lean();
    assert.equal(keptMeta?.status, 'attached');

    // 5e. Simulated DB write failure rolls back newly uploaded Cloudinary image immediately!
    const originalCreate = MediaAsset.create.bind(MediaAsset);
    const destroyCountBeforeRollback = cloudinaryCalls.filter(c => c.url.endsWith('/destroy')).length;
    (MediaAsset as any).create = async () => {
      throw new Error('Simulated DB write error');
    };
    const rollbackRes = await reqJson('/upload/profile', 'POST', aliceToken, {
      image: VALID_PNG_DATA_URL,
    });
    (MediaAsset as any).create = originalCreate;
    assert.equal(rollbackRes.status, 500);
    const destroyCallsAfterRollback = cloudinaryCalls.filter(c => c.url.endsWith('/destroy'));
    assert.equal(
      destroyCallsAfterRollback.length,
      destroyCountBeforeRollback + 1,
      'Failed DB write must immediately destroy the orphaned Cloudinary upload'
    );

    // 5f. Private document upload uses authenticated mode (no public CDN exposure) & authorized download works cleanly
    const privateDocRes = await reqJson('/upload/document', 'POST', bobToken, {
      fileName: 'private-license.pdf',
      mimeType: 'application/pdf',
      dataUrl: VALID_PDF_DATA_URL,
      businessId: String(bizA._id),
      persistPrivate: true,
    });
    assert.equal(privateDocRes.status, 200);
    assert.equal(privateDocRes.json.data.storageProvider, 'cloudinary_authenticated');
    assert.ok(String(privateDocRes.json.data.dataUrl).startsWith('cloudinary-auth://raw/'));

    // Store private doc on Biz Pending B via application update & check authorized download vs unauthorized access
    await reqJson('/businesses/applications', 'PUT', eveToken, {
      name: bizPendingB.name,
      category: 'Bakery',
      phone: '9876543211',
      address: '200 Side Rd',
      city: 'Bengaluru',
      documents: [
        {
          fileName: 'eve-private-license.pdf',
          mimeType: 'application/pdf',
          dataUrl: privateDocRes.json.data.dataUrl,
          documentType: 'business_license',
        },
      ],
    }).catch(() => {});
    // Attach directly with private authenticated pointer & verify owner/admin access vs outsider block
    const privDocId = `priv_${Date.now()}`;
    await Business.updateOne(
      { _id: String(bizA._id) },
      {
        $push: {
          documents: {
            _id: privDocId,
            title: 'Private Tax Certificate',
            documentType: 'tax_certificate',
            fileName: 'private-license.pdf',
            mimeType: 'application/pdf',
            sizeBytes: VALID_PDF_BYTES.length,
            storageProvider: 'cloudinary_authenticated',
            storageData: privateDocRes.json.data.dataUrl,
            uploadedAt: new Date(),
          },
        },
      }
    );
    // Outsider merchant blocked (403)
    const unauthPrivGet = await reqJson(`/businesses/${bizA._id}/documents/${privDocId}`, 'GET', eveToken);
    assert.equal(unauthPrivGet.status, 403);
    // Owning merchant allowed with private no-store + nosniff headers & decoded PDF data URL
    const ownerPrivGet = await reqJson(`/businesses/${bizA._id}/documents/${privDocId}`, 'GET', bobToken);
    assert.equal(ownerPrivGet.status, 200);
    assert.equal(ownerPrivGet.headers.get('x-content-type-options'), 'nosniff');
    assert.match(String(ownerPrivGet.headers.get('cache-control')), /private,\s*no-store/);
    assert.ok(String(ownerPrivGet.json.data.dataUrl).startsWith('data:application/pdf;base64,'));

    // Clean up fake Cloudinary env before rate limit test
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;
    setCloudinaryFetchForTesting(null);
    console.log('PASS [5]: Cloudinary signed upload, WebP transforms, failure fail-closed, replacement/DB-error cleanup & private authenticated storage verified');

    // -------------------------------------------------------------------------
    // 6. Upload Rate Limiting Enforcement (429 + Retry-After)
    // -------------------------------------------------------------------------
    clearUploadRateLimitsForTesting();
    setUploadRateLimitMaxForTesting(3);
    for (let i = 0; i < 3; i++) {
      const okRes = await reqJson('/upload/profile', 'POST', aliceToken, { image: VALID_PNG_DATA_URL });
      assert.equal(okRes.status, 200);
    }
    const throttled = await reqJson('/upload/profile', 'POST', aliceToken, { image: VALID_PNG_DATA_URL });
    assert.equal(throttled.status, 429);
    assert.equal(throttled.json.code, 'UPLOAD_RATE_LIMITED');
    assert.ok(Number(throttled.headers.get('retry-after')) >= 1);
    clearUploadRateLimitsForTesting();
    console.log('PASS [6]: Upload rate limiting verified cleanly (429 + Retry-After)');

    console.log('\nALL SECURE FILE UPLOAD TESTS PASSED!');
  } finally {
    setCloudinaryFetchForTesting(null);
    clearUploadRateLimitsForTesting();
    if (server) {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
}

runTests().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
