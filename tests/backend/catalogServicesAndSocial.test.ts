import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import {
  createTestBusiness,
  createTestCategory,
  createTestProduct,
  createTestUser,
  initBackendTestApp,
  resetBackendTestData,
  teardownBackendTestApp,
} from './helpers/testHarness.js';

let app: Express;

describe('Backend Businesses, Products, Services, Reviews & Favorites', () => {
  beforeAll(async () => {
    app = await initBackendTestApp('catalog_social');
  });

  beforeEach(async () => {
    await resetBackendTestData();
  });

  afterAll(async () => {
    await teardownBackendTestApp();
  });

  describe('Business Discovery & Onboarding', () => {
    it('lists active storefronts while hiding pending ones, and validates merchant application creation', async () => {
      const ownerA = await createTestUser({ role: 'business_owner' });
      const ownerB = await createTestUser({ role: 'business_owner' });
      const applicant = await createTestUser({ role: 'business_owner' });

      const activeBiz = await createTestBusiness({
        ownerId: String(ownerA.user._id),
        name: 'Sunrise Artisan Bakery',
        status: 'active',
      });
      const pendingBiz = await createTestBusiness({
        ownerId: String(ownerB.user._id),
        name: 'Unverified Secret Shop',
        status: 'pending',
      });

      const listRes = await request(app).get('/api/businesses');
      expect(listRes.status).toBe(200);
      expect(listRes.body.success).toBe(true);
      const ids = (listRes.body.data as any[]).map(b => String(b._id));
      expect(ids).toContain(String(activeBiz._id));
      expect(ids).not.toContain(String(pendingBiz._id));

      // Applicant cannot self-approve on POST /api/businesses
      const selfApproveRes = await request(app)
        .post('/api/businesses')
        .set('Authorization', `Bearer ${applicant.token}`)
        .send({
          name: 'Instant Shop',
          category: 'Grocery',
          phone: '+919876543211',
          address: '10 Main Road',
          city: 'Pune',
          status: 'active',
        });
      expect(selfApproveRes.status).toBe(403);

      // Missing required fields returns 400
      const invalidAppRes = await request(app)
        .post('/api/businesses')
        .set('Authorization', `Bearer ${applicant.token}`)
        .send({ name: 'Incomplete Store' });
      expect(invalidAppRes.status).toBe(400);

      // Valid pending application succeeds
      const createRes = await request(app)
        .post('/api/businesses')
        .set('Authorization', `Bearer ${applicant.token}`)
        .send({
          name: 'Fresh Harvest Market',
          category: 'Grocery',
          phone: '+919876543212',
          address: '15 Market Street',
          city: 'Pune',
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.status).toBe('pending');
    });
  });

  describe('Product & Service Management', () => {
    it('allows owning active merchants to create, update, and delete products while isolating other merchants', async () => {
      const ownerA = await createTestUser({ role: 'business_owner' });
      const ownerB = await createTestUser({ role: 'business_owner' });
      const pendingOwner = await createTestUser({ role: 'business_owner' });

      const cat = await createTestCategory('Artisan Food');
      const bizA = await createTestBusiness({
        ownerId: String(ownerA.user._id),
        category: cat.name,
        status: 'active',
      });
      const pendingBiz = await createTestBusiness({
        ownerId: String(pendingOwner.user._id),
        category: cat.name,
        status: 'pending',
      });

      // Pending storefront owner is blocked from creating products
      const pendingCreateRes = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${pendingOwner.token}`)
        .send({
          businessId: String(pendingBiz._id),
          name: 'Blocked Item',
          price: 150,
          category: cat.name,
          categoryId: String(cat._id),
          stock: 5,
        });
      expect(pendingCreateRes.status).toBe(403);

      // Invalid negative price rejected
      const badPriceRes = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({
          businessId: String(bizA._id),
          name: 'Negative Item',
          price: -25,
          category: cat.name,
          categoryId: String(cat._id),
          stock: 5,
        });
      expect(badPriceRes.status).toBe(400);

      // Owning merchant creates product cleanly
      const createRes = await request(app)
        .post('/api/products')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({
          businessId: String(bizA._id),
          name: 'Multigrain Country Loaf',
          price: 180,
          category: cat.name,
          categoryId: String(cat._id),
          stock: 15,
        });
      expect(createRes.status).toBe(201);
      expect(createRes.body.data.name).toBe('Multigrain Country Loaf');
      const productId = String(createRes.body.data._id);

      // Other merchant cannot update or delete owner A's product
      const crossUpdateRes = await request(app)
        .put(`/api/products/${productId}`)
        .set('Authorization', `Bearer ${ownerB.token}`)
        .send({ name: 'Hijacked Loaf', price: 1 });
      expect(crossUpdateRes.status).toBe(403);

      // Owning merchant updates price and stock
      const updateRes = await request(app)
        .put(`/api/products/${productId}`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ name: 'Multigrain Country Loaf XL', price: 210, stock: 25 });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.data.price).toBe(210);

      // Public lookup returns active product
      const publicGetRes = await request(app).get(`/api/products/${productId}`);
      expect(publicGetRes.status).toBe(200);
      expect(publicGetRes.body.data.name).toBe('Multigrain Country Loaf XL');

      // Owning merchant deletes product cleanly
      const delRes = await request(app)
        .delete(`/api/products/${productId}`)
        .set('Authorization', `Bearer ${ownerA.token}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body.success).toBe(true);
    });

    it('supports service creation, public listing, update, and ownership enforcement', async () => {
      const ownerA = await createTestUser({ role: 'business_owner' });
      const ownerB = await createTestUser({ role: 'business_owner' });
      const bizA = await createTestBusiness({ ownerId: String(ownerA.user._id), status: 'active' });

      const badSvcRes = await request(app)
        .post('/api/services')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ businessId: String(bizA._id), name: 'Missing Price Service' });
      expect(badSvcRes.status).toBe(400);

      const createSvcRes = await request(app)
        .post('/api/services')
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({
          businessId: String(bizA._id),
          name: 'Knife Sharpening',
          price: 120,
          duration: '20 mins',
          category: 'Repair',
        });
      expect(createSvcRes.status).toBe(201);
      const serviceId = String(createSvcRes.body.data._id);

      const listSvcRes = await request(app).get(`/api/services/business/${bizA._id}`);
      expect(listSvcRes.status).toBe(200);
      expect((listSvcRes.body.data as any[]).some(s => String(s._id) === serviceId)).toBe(true);

      const crossSvcUpdate = await request(app)
        .put(`/api/services/${serviceId}`)
        .set('Authorization', `Bearer ${ownerB.token}`)
        .send({ price: 999 });
      expect(crossSvcUpdate.status).toBe(403);

      const delSvcRes = await request(app)
        .delete(`/api/services/${serviceId}`)
        .set('Authorization', `Bearer ${ownerA.token}`);
      expect(delSvcRes.status).toBe(200);
    });
  });

  describe('Reviews & Favorites', () => {
    it('creates and fetches store reviews, rejects self-reviews and invalid ratings, and toggles favorites', async () => {
      const owner = await createTestUser({ role: 'business_owner' });
      const customer = await createTestUser({ role: 'customer' });
      const biz = await createTestBusiness({ ownerId: String(owner.user._id), status: 'active' });
      await createTestProduct({ businessId: String(biz._id) });

      // Invalid rating & short comment rejected
      const invalidReviewRes = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ businessId: String(biz._id), rating: 6, comment: 'Hi' });
      expect(invalidReviewRes.status).toBe(400);

      // Merchant cannot review own store
      const selfReviewRes = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          businessId: String(biz._id),
          rating: 5,
          comment: 'Best shop in the neighbourhood!',
        });
      expect(selfReviewRes.status).toBe(403);

      // Customer posts valid store review
      const reviewRes = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          businessId: String(biz._id),
          rating: 5,
          title: 'Fantastic bread',
          comment: 'Fresh bread and polite local service every morning.',
        });
      expect(reviewRes.status).toBe(201);
      expect(reviewRes.body.data.rating).toBe(5);

      const bizReviewsRes = await request(app).get(`/api/reviews/business/${biz._id}`);
      expect(bizReviewsRes.status).toBe(200);
      expect(bizReviewsRes.body.data.length).toBeGreaterThanOrEqual(1);

      // Duplicate store review rejected
      const dupReviewRes = await request(app)
        .post('/api/reviews')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          businessId: String(biz._id),
          rating: 4,
          comment: 'Trying a second review for the same storefront.',
        });
      expect(dupReviewRes.status).toBe(409);

      // Favorites lifecycle
      const addFavRes = await request(app)
        .post(`/api/favorites/${biz._id}`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(addFavRes.status).toBe(200);

      const listFavRes = await request(app)
        .get('/api/favorites')
        .set('Authorization', `Bearer ${customer.token}`);
      expect(listFavRes.status).toBe(200);
      expect((listFavRes.body.data as any[]).some(b => String(b._id) === String(biz._id))).toBe(true);

      const removeFavRes = await request(app)
        .delete(`/api/favorites/${biz._id}`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(removeFavRes.status).toBe(200);
      expect(removeFavRes.body.data.favorites).not.toContain(String(biz._id));
    });
  });
});
