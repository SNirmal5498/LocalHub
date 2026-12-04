import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  Notification,
  Order,
  Product,
  Review,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import reviewRoutes from '../routes/review.routes.js';
import adminRoutes from '../routes/admin.routes.js';
import uploadRoutes from '../routes/upload.routes.js';

// Minimal valid 1x1 PNG binary payload encoded as base64 data URL
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function runReviewsRatingsTests() {
  const runId = `test-reviews-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
    reviews: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();
    if (mongoose.connection.readyState !== 1) {
      throw new Error('MongoDB connection did not become ready');
    }

    await Promise.all([
      User.init(),
      Business.init(),
      Product.init(),
      Order.init(),
      Review.init(),
    ]);

    const makeToken = (user: any) =>
      jwt.sign(
        { id: String(user._id), type: 'access', tokenVersion: Number(user.tokenVersion || 0) },
        getJwtSecret(),
        { algorithm: 'HS256', expiresIn: '1h' }
      );

    const [owner1, owner2, adminUser, cust1, cust2, cust3] = await Promise.all([
      User.create({
        name: 'Store Owner One',
        email: `${runId}-owner1@example.com`,
        phone: '9300000001',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Store Owner Two',
        email: `${runId}-owner2@example.com`,
        phone: '9300000002',
        password: 'hashed-password',
        role: 'owner',
      }),
      User.create({
        name: 'Platform Admin',
        email: `${runId}-admin@example.com`,
        phone: '9300000003',
        password: 'hashed-password',
        role: 'admin',
      }),
      User.create({
        name: 'Buyer One',
        email: `${runId}-c1@example.com`,
        phone: '9300000011',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'Buyer Two',
        email: `${runId}-c2@example.com`,
        phone: '9300000012',
        password: 'hashed-password',
        role: 'customer',
      }),
      User.create({
        name: 'Buyer Three',
        email: `${runId}-c3@example.com`,
        phone: '9300000013',
        password: 'hashed-password',
        role: 'customer',
      }),
    ]);

    createdIds.users.push(
      ...[owner1, owner2, adminUser, cust1, cust2, cust3].map(u => String(u._id))
    );

    const owner1Token = makeToken(owner1);
    const owner2Token = makeToken(owner2);
    const adminToken = makeToken(adminUser);
    const cust1Token = makeToken(cust1);
    const cust2Token = makeToken(cust2);
    const cust3Token = makeToken(cust3);

    const [biz1, biz2] = await Promise.all([
      Business.create({
        owner: String(owner1._id),
        name: `${runId} Artisan Goods`,
        slug: `${runId}-artisan`,
        category: 'Crafts',
        phone: '9888800001',
        address: '10 Craft Street',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        rating: 0,
        reviewCount: 0,
      }),
      Business.create({
        owner: String(owner2._id),
        name: `${runId} Rival Goods`,
        slug: `${runId}-rival`,
        category: 'Crafts',
        phone: '9888800002',
        address: '20 Craft Street',
        city: 'Coimbatore',
        state: 'TN',
        status: 'active',
        rating: 0,
        reviewCount: 0,
      }),
    ]);
    createdIds.businesses.push(String(biz1._id), String(biz2._id));

    const prod1 = await Product.create({
      business: String(biz1._id),
      name: `${runId} Handcrafted Kettle`,
      price: 1200,
      stock: 15,
      isAvailable: true,
      hasVariants: true,
      variantAttributes: ['Finish'],
      variants: [
        {
          _id: `${runId}-var-copper`,
          name: 'Copper Matte',
          options: { Finish: 'Copper Matte' },
          optionSignature: 'finish=copper matte',
          price: 1200,
          discountPrice: null,
          stock: 10,
          images: [],
          isActive: true,
        },
      ],
    });
    createdIds.products.push(String(prod1._id));

    // Orders for verification scenarios:
    // - orderCust1Completed: Completed, non-refunded (qualifies!)
    // - orderCust2Completed: Completed, non-refunded (qualifies!)
    // - orderCust3Completed: Completed, non-refunded (qualifies!)
    // - orderCust2Pending: Pending only (does NOT qualify for product review / verifiedPurchase)
    // - orderCust3Refunded: Completed + refunded (does NOT qualify!)
    const [orderCust1Completed, orderCust2Completed, orderCust3Completed, orderCust2Pending, orderCust3Refunded] =
      await Promise.all([
        Order.create({
          orderNumber: `${runId}-ORD1`,
          customer: String(cust1._id),
          customerName: cust1.name,
          business: String(biz1._id),
          businessName: biz1.name,
          items: [
            {
              product: String(prod1._id),
              variantId: `${runId}-var-copper`,
              variantName: 'Copper Matte',
              variantOptions: { Finish: 'Copper Matte' },
              name: prod1.name,
              price: 1200,
              quantity: 1,
            },
          ],
          subtotal: 1200,
          totalAmount: 1200,
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          paymentStatus: 'paid',
          orderStatus: 'Completed',
        }),
        Order.create({
          orderNumber: `${runId}-ORD2`,
          customer: String(cust2._id),
          customerName: cust2.name,
          business: String(biz1._id),
          businessName: biz1.name,
          items: [
            {
              product: String(prod1._id),
              variantId: `${runId}-var-copper`,
              variantName: 'Copper Matte',
              variantOptions: { Finish: 'Copper Matte' },
              name: prod1.name,
              price: 1200,
              quantity: 1,
            },
          ],
          subtotal: 1200,
          totalAmount: 1200,
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          paymentStatus: 'paid',
          orderStatus: 'Completed',
        }),
        Order.create({
          orderNumber: `${runId}-ORD3`,
          customer: String(cust3._id),
          customerName: cust3.name,
          business: String(biz1._id),
          businessName: biz1.name,
          items: [
            {
              product: String(prod1._id),
              name: prod1.name,
              price: 1200,
              quantity: 1,
            },
          ],
          subtotal: 1200,
          totalAmount: 1200,
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          paymentStatus: 'paid',
          orderStatus: 'Completed',
        }),
        Order.create({
          orderNumber: `${runId}-ORD-PEND`,
          customer: String(cust2._id),
          customerName: cust2.name,
          business: String(biz2._id),
          businessName: biz2.name,
          items: [{ product: String(prod1._id), name: prod1.name, price: 1200, quantity: 1 }],
          subtotal: 1200,
          totalAmount: 1200,
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          paymentStatus: 'pending',
          orderStatus: 'Pending',
        }),
        Order.create({
          orderNumber: `${runId}-ORD-REF`,
          customer: String(cust3._id),
          customerName: cust3.name,
          business: String(biz2._id),
          businessName: biz2.name,
          items: [{ product: String(prod1._id), name: prod1.name, price: 1200, quantity: 1 }],
          subtotal: 1200,
          totalAmount: 1200,
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          paymentStatus: 'refunded',
          orderStatus: 'Completed',
        }),
      ]);
    createdIds.orders.push(
      ...[
        orderCust1Completed,
        orderCust2Completed,
        orderCust3Completed,
        orderCust2Pending,
        orderCust3Refunded,
      ].map(o => String(o._id))
    );

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api/reviews', reviewRoutes);
    app.use('/api/admin', adminRoutes);
    app.use('/api/upload', uploadRoutes);

    server = await new Promise<http.Server>(resolve => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as { port: number };
    const apiBase = `http://127.0.0.1:${port}/api`;

    const requestJson = async (
      path: string,
      method = 'GET',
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
      if (path === '/reviews' && method === 'POST' && json?.data?._id) {
        createdIds.reviews.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // 1. Validate secure image upload protection (rejects SVG XSS, accepts valid PNG)
    const badSvgUpload = await requestJson('/upload', 'POST', cust1Token, {
      image: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0PmFsZXJ0KDEpPC9zY3JpcHQ+PC9zdmc+',
    });
    assert.equal(badSvgUpload.status, 400);

    const goodPngUpload = await requestJson('/upload', 'POST', cust1Token, {
      image: VALID_PNG_DATA_URL,
    });
    assert.equal(goodPngUpload.status, 200);
    assert.ok(
      typeof goodPngUpload.body.data.url === 'string' &&
        (goodPngUpload.body.data.url === VALID_PNG_DATA_URL ||
          goodPngUpload.body.data.url.startsWith('https://'))
    );

    // 2. Reject invalid ratings, short comment, and spoofed image URLs
    const badRating0 = await requestJson('/reviews', 'POST', cust1Token, {
      productId: String(prod1._id),
      rating: 0,
      comment: 'Trying zero stars',
    });
    assert.equal(badRating0.status, 400);

    const badRatingFloat = await requestJson('/reviews', 'POST', cust1Token, {
      productId: String(prod1._id),
      rating: 4.5,
      comment: 'Trying float stars',
    });
    assert.equal(badRatingFloat.status, 400);

    const badShortComment = await requestJson('/reviews', 'POST', cust1Token, {
      productId: String(prod1._id),
      rating: 5,
      comment: 'hi',
    });
    assert.equal(badShortComment.status, 400);

    const badImageReview = await requestJson('/reviews', 'POST', cust1Token, {
      productId: String(prod1._id),
      rating: 5,
      comment: 'Kettle with bad photo payload',
      images: ['javascript:alert(1)'],
    });
    assert.equal(badImageReview.status, 400);

    // 3. Reject ineligible buyers & cross-customer orderId spoofing on product review
    const crossOrderReview = await requestJson('/reviews', 'POST', cust2Token, {
      productId: String(prod1._id),
      rating: 5,
      comment: 'Using someone else completed order',
      orderId: String(orderCust1Completed._id),
    });
    assert.equal(crossOrderReview.status, 403);

    // Owner self-review rejected
    const ownerSelfProdReview = await requestJson('/reviews', 'POST', owner1Token, {
      productId: String(prod1._id),
      rating: 5,
      comment: 'Buying my own product',
    });
    assert.equal(ownerSelfProdReview.status, 403);

    // Customer with only refunded / pending order trying to review with orderId is rejected
    const pendingProdReview = await requestJson('/reviews', 'POST', cust2Token, {
      productId: String(prod1._id),
      rating: 4,
      comment: 'Not delivered yet',
      orderId: String(orderCust2Pending._id),
    });
    assert.equal(pendingProdReview.status, 403);

    const refundedProdReview = await requestJson('/reviews', 'POST', cust3Token, {
      productId: String(prod1._id),
      rating: 2,
      comment: 'Refunded item review attempt',
      orderId: String(orderCust3Refunded._id),
    });
    assert.equal(refundedProdReview.status, 403);

    // 4. Customer 1 submits valid product review -> verifiedPurchase=true, variant saved, Product rating updated, Business rating unchanged!
    const createProdRev1 = await requestJson('/reviews', 'POST', cust1Token, {
      productId: String(prod1._id),
      rating: 5,
      title: 'Solid craftsmanship',
      comment: 'Heats evenly and copper finish looks lovely on the stove.',
      images: [VALID_PNG_DATA_URL],
      verifiedPurchase: false, // Even if client passes false or wrong flag, backend sets true from Completed order
    });
    assert.equal(createProdRev1.status, 201);
    const rev1 = createProdRev1.body.data;
    assert.equal(rev1.reviewType, 'product');
    assert.equal(rev1.verifiedPurchase, true);
    assert.equal(rev1.variantId, `${runId}-var-copper`);
    assert.equal(rev1.variantName, 'Copper Matte');

    const prodAfterRev1 = await Product.findById(prod1._id).lean();
    assert.equal(prodAfterRev1!.rating, 5);
    assert.equal(prodAfterRev1!.reviewCount, 1);

    // Business rating must NOT be mixed with product reviews!
    const bizAfterProdRev = await Business.findById(biz1._id).lean();
    assert.equal(bizAfterProdRev!.reviewCount, 0);
    assert.equal(bizAfterProdRev!.rating, 0);

    // 5. Prevent duplicate active product review by same customer (sequential & concurrent)
    const dupProdRev = await requestJson('/reviews', 'POST', cust1Token, {
      productId: String(prod1._id),
      rating: 4,
      comment: 'Trying second review for same product',
    });
    assert.equal(dupProdRev.status, 409);

    const [concRevA, concRevB] = await Promise.all([
      requestJson('/reviews', 'POST', cust1Token, {
        businessId: String(biz2._id),
        rating: 5,
        comment: 'First concurrent store review attempt.',
      }),
      requestJson('/reviews', 'POST', cust1Token, {
        businessId: String(biz2._id),
        rating: 5,
        comment: 'Second concurrent store review attempt.',
      }),
    ]);
    const concStatuses = [concRevA.status, concRevB.status].sort();
    assert.deepEqual(concStatuses, [201, 409], 'Concurrent duplicate store review must yield 201 and 409');

    // 6. Add 4-star (Cust 2) and 1-star negative (Cust 3) product reviews -> test distribution, sort, filters, pagination
    const createProdRev2 = await requestJson('/reviews', 'POST', cust2Token, {
      productId: String(prod1._id),
      rating: 4,
      title: 'Very good everyday kettle',
      comment: 'Good capacity and sturdy copper handle.',
    });
    assert.equal(createProdRev2.status, 201);

    const createProdRev3 = await requestJson('/reviews', 'POST', cust3Token, {
      productId: String(prod1._id),
      rating: 1,
      title: 'Disappointed with dent',
      comment: 'Arrived with a noticeable dent near the spout.',
    });
    assert.equal(createProdRev3.status, 201);
    const rev3Id = createProdRev3.body.data._id;

    // Average of [5, 4, 1] = 10 / 3 = 3.3
    const prodListSummaryRes = await requestJson(
      `/reviews/product/${prod1._id}?limit=2&page=1&sort=lowest`
    );
    assert.equal(prodListSummaryRes.status, 200);
    assert.equal(prodListSummaryRes.body.summary.totalReviews, 3);
    assert.equal(prodListSummaryRes.body.summary.averageRating, 3.3);
    assert.equal(prodListSummaryRes.body.totalPages, 2);
    assert.equal(prodListSummaryRes.body.data.length, 2);
    assert.equal(prodListSummaryRes.body.data[0].rating, 1, 'Lowest rating sort must put 1-star first');
    const dist5 = prodListSummaryRes.body.summary.distribution.find((d: any) => d.stars === 5);
    const dist1 = prodListSummaryRes.body.summary.distribution.find((d: any) => d.stars === 1);
    assert.equal(dist5.count, 1);
    assert.equal(dist1.count, 1);

    // Filter withPhotos=true & rating=5
    const photoFiltered = await requestJson(`/reviews/product/${prod1._id}?withPhotos=true&rating=5`);
    assert.equal(photoFiltered.status, 200);
    assert.equal(photoFiltered.body.total, 1);
    assert.equal(photoFiltered.body.data[0]._id, rev1._id);

    // Verify private fields (reports, moderationHistory) stripped cleanly
    assert.equal(photoFiltered.body.data[0].moderationHistory, undefined);
    assert.equal(photoFiltered.body.data[0].reports, undefined);

    // 7. Customer edits own review; Customer 2 blocked from editing Customer 1's review
    const otherEditBlocked = await requestJson(`/reviews/${rev1._id}`, 'PUT', cust2Token, {
      rating: 1,
      comment: 'Hacking someone else review',
    });
    assert.equal(otherEditBlocked.status, 403);

    const ownEditRes = await requestJson(`/reviews/${rev1._id}`, 'PUT', cust1Token, {
      rating: 4,
      title: 'Updated after 2 weeks',
      comment: 'Still sturdy and heats quickly after daily use.',
    });
    assert.equal(ownEditRes.status, 200);
    assert.equal(ownEditRes.body.data.rating, 4);
    assert.ok(ownEditRes.body.data.editedAt);
    assert.equal(ownEditRes.body.data.verifiedPurchase, true);
    // Average of [4, 4, 1] = 9 / 3 = 3.0
    assert.equal(ownEditRes.body.summary.averageRating, 3);

    // 8. Helpful voting + Reporting (negative 1-star review stays published until admin reviews!)
    const helpfulRes = await requestJson(`/reviews/${rev3Id}/helpful`, 'POST', cust2Token);
    assert.equal(helpfulRes.status, 200);
    assert.equal(helpfulRes.body.data.helpfulCount, 1);

    const reportRes = await requestJson(`/reviews/${rev3Id}/report`, 'POST', cust2Token, {
      category: 'irrelevant',
      reason: 'Customer checking if this dent issue was shipping related.',
    });
    assert.equal(reportRes.status, 201);
    const rev3StillPublished = await Review.findById(rev3Id).lean();
    assert.equal(rev3StillPublished!.status, 'published', 'Single report must NOT auto-hide genuine negative review');

    // Admin sees reported queue & checks objective policy: moderating 4-star spam without reason fails 400
    const badModNoReason = await requestJson(
      `/admin/reviews/${rev1._id}/moderate`,
      'PUT',
      adminToken,
      { status: 'rejected', reason: 'no', category: 'spam' }
    );
    assert.equal(badModNoReason.status, 400);

    // Admin rejects rev1 as spam -> rating recalculates across remaining published reviews [4, 1] => 2.5
    const rejectRev1 = await requestJson(`/admin/reviews/${rev1._id}/moderate`, 'PUT', adminToken, {
      status: 'rejected',
      category: 'spam',
      reason: 'Contains repetitive promotional copy.',
    });
    assert.equal(rejectRev1.status, 200);
    const prodAfterReject = await Product.findById(prod1._id).lean();
    assert.equal(prodAfterReject!.reviewCount, 2);
    assert.equal(prodAfterReject!.rating, 2.5);

    // Admin approves/restores rev1 -> returns to 3.0 cleanly with moderationHistory audit preserved
    const restoreRev1 = await requestJson(
      `/admin/reviews/${rev1._id}/moderate`,
      'PUT',
      adminToken,
      {
        status: 'published',
        category: 'policy_compliant',
        reason: 'Verified genuine product feedback upon inspection.',
      }
    );
    assert.equal(restoreRev1.status, 200);
    assert.equal(restoreRev1.body.data.moderationHistory.length, 2);
    const prodAfterRestore = await Product.findById(prod1._id).lean();
    assert.equal(prodAfterRestore!.reviewCount, 3);
    assert.equal(prodAfterRestore!.rating, 3);

    // 9. Merchant responses: owner can respond once (POST), edit (PUT), delete (DELETE); rival owner blocked (403); review unchanged
    const rivalReply = await requestJson(`/reviews/${rev3Id}/respond`, 'POST', owner2Token, {
      response: 'Trying to respond for rival store',
    });
    assert.equal(rivalReply.status, 403);

    const postReply = await requestJson(`/reviews/${rev3Id}/respond`, 'POST', owner1Token, {
      response: 'We apologize for the transit dent and are shipping a replacement lid.',
    });
    assert.equal(postReply.status, 200);

    const dupReply = await requestJson(`/reviews/${rev3Id}/respond`, 'POST', owner1Token, {
      response: 'Duplicate uncontrolled reply',
    });
    assert.equal(dupReply.status, 409);

    const editReply = await requestJson(`/reviews/${rev3Id}/respond`, 'PUT', owner1Token, {
      response: 'Replacement kettle dispatched today — thank you for letting us fix this!',
    });
    assert.equal(editReply.status, 200);
    assert.equal(editReply.body.data.rating, 1, 'Merchant response must never alter customer star rating');
    assert.equal(
      editReply.body.data.comment,
      'Arrived with a noticeable dent near the spout.',
      'Merchant response must never alter customer text'
    );

    const deleteReply = await requestJson(`/reviews/${rev3Id}/respond`, 'DELETE', owner1Token);
    assert.equal(deleteReply.status, 200);
    assert.equal(deleteReply.body.data.ownerResponse, null);

    // 10. Separate Business / Store reviews & spoofing check:
    //     Cust 2 has a PENDING order on Biz 2 (plus spoils verifiedPurchase: true!) -> accepted cleanly with verifiedPurchase=false!
    const storeRevUnverified = await requestJson('/reviews', 'POST', cust2Token, {
      businessId: String(biz2._id),
      rating: 4,
      customerServiceRating: 5,
      deliveryRating: 4,
      comment: 'Friendly staff at pickup counter.',
      orderId: String(orderCust2Pending._id),
      verifiedPurchase: true, // MUST be ignored by backend!
    });
    assert.equal(storeRevUnverified.status, 201);
    assert.equal(storeRevUnverified.body.data.reviewType, 'business');
    assert.equal(
      storeRevUnverified.body.data.verifiedPurchase,
      false,
      'Pending order must NOT receive Verified Purchase badge despite client spoofing'
    );

    // Cust 1 has a Completed order on Biz 1 -> store review automatically receives verifiedPurchase=true!
    const storeRevVerified = await requestJson('/reviews', 'POST', cust1Token, {
      businessId: String(biz1._id),
      rating: 5,
      customerServiceRating: 5,
      deliveryRating: 5,
      title: 'Consistent neighbourhood quality',
      comment: 'Fast local pickup and helpful store staff.',
    });
    assert.equal(storeRevVerified.status, 201);
    assert.equal(storeRevVerified.body.data.verifiedPurchase, true);

    const biz1Final = await Business.findById(biz1._id).lean();
    assert.equal(biz1Final!.reviewCount, 1, 'Business rating must count strictly 1 business review, excluding 3 product reviews');
    assert.equal(biz1Final!.rating, 5);

    const bizPublicReviewsRes = await requestJson(`/reviews/business/${biz1._id}`);
    assert.equal(bizPublicReviewsRes.status, 200);
    assert.equal(bizPublicReviewsRes.body.total, 1);
    assert.equal(bizPublicReviewsRes.body.summary.serviceAverageRating, 5);
    assert.equal(bizPublicReviewsRes.body.summary.deliveryAverageRating, 5);

    // Delete rev3 -> Product average of [4, 4] updates to 4.0
    const deleteCust3Rev = await requestJson(`/reviews/${rev3Id}`, 'DELETE', cust3Token);
    assert.equal(deleteCust3Rev.status, 200);
    const prodAfterDel = await Product.findById(prod1._id).lean();
    assert.equal(prodAfterDel!.reviewCount, 2);
    assert.equal(prodAfterDel!.rating, 4);

    console.log('ALL REVIEWS & RATINGS TESTS PASSED!');
  } finally {
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      await Notification.deleteMany({
        $or: [{ user: { $in: createdIds.users } }, { relatedId: { $in: createdIds.reviews } }],
      });
      await Review.deleteMany({
        $or: [{ _id: { $in: createdIds.reviews } }, { customer: { $in: createdIds.users } }],
      });
      await Order.deleteMany({ _id: { $in: createdIds.orders } });
      await Product.deleteMany({ _id: { $in: createdIds.products } });
      await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      await User.deleteMany({ _id: { $in: createdIds.users } });
    }
    await mongoose.disconnect();
  }
}

runReviewsRatingsTests().catch(err => {
  console.error('Reviews & ratings test suite failed:', err);
  process.exit(1);
});
