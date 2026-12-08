import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import request from 'supertest';
import { Product } from '../../server/db/db.js';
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

describe('Backend Cart, Checkout & Order Lifecycle', () => {
  beforeAll(async () => {
    app = await initBackendTestApp('cart_orders');
  });

  beforeEach(async () => {
    await resetBackendTestData();
  });

  afterAll(async () => {
    await teardownBackendTestApp();
  });

  describe('Cart Management', () => {
    it('requires authentication, manages quantities server-side, enforces stock, and flags multi-merchant conflicts', async () => {
      const unauthCartRes = await request(app).get('/api/cart');
      expect(unauthCartRes.status).toBe(401);

      const customer = await createTestUser({ role: 'customer' });
      const ownerA = await createTestUser({ role: 'business_owner' });
      const ownerB = await createTestUser({ role: 'business_owner' });
      const cat = await createTestCategory('Coffee & Bakes');

      const bizA = await createTestBusiness({
        ownerId: String(ownerA.user._id),
        category: cat.name,
        status: 'active',
      });
      const bizB = await createTestBusiness({
        ownerId: String(ownerB.user._id),
        category: cat.name,
        status: 'active',
      });

      const prodA = await createTestProduct({
        businessId: String(bizA._id),
        categoryId: String(cat._id),
        categoryName: cat.name,
        name: 'Single Origin Roast',
        price: 300,
        stock: 3,
      });
      const prodB = await createTestProduct({
        businessId: String(bizB._id),
        categoryId: String(cat._id),
        categoryName: cat.name,
        name: 'Matcha Powder',
        price: 450,
        stock: 5,
      });

      const addRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ productId: String(prodA._id), quantity: 2, businessId: String(bizA._id) });

      expect(addRes.status).toBe(200);
      expect(addRes.body.data.subtotal).toBe(600);
      expect(addRes.body.data.items).toHaveLength(1);

      // Exceeding stock limit is rejected cleanly
      const exceedRes = await request(app)
        .put('/api/cart/items')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ productId: String(prodA._id), quantity: 10, businessId: String(bizA._id) });
      expect(exceedRes.status).toBeGreaterThanOrEqual(400);

      // Cross-merchant add without replaceCart triggers multi-merchant conflict
      const conflictRes = await request(app)
        .post('/api/cart/items')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({ productId: String(prodB._id), quantity: 1, businessId: String(bizB._id) });
      expect(conflictRes.status).toBe(409);
      expect(conflictRes.body.success).toBe(false);
    });
  });

  describe('Checkout & Order Lifecycle', () => {
    it('places order with authoritative server pricing, deducts stock, enforces RBAC, and transitions statuses cleanly', async () => {
      const customer = await createTestUser({ role: 'customer', name: 'Riya Kapoor' });
      const otherCustomer = await createTestUser({ role: 'customer', name: 'Other Customer' });
      const ownerA = await createTestUser({ role: 'business_owner', name: 'Bakery Owner' });
      const ownerB = await createTestUser({ role: 'business_owner', name: 'Other Merchant' });

      const cat = await createTestCategory('Pantry');
      const bizA = await createTestBusiness({
        ownerId: String(ownerA.user._id),
        category: cat.name,
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      });
      await createTestBusiness({
        ownerId: String(ownerB.user._id),
        category: cat.name,
        status: 'active',
      });

      const prod = await createTestProduct({
        businessId: String(bizA._id),
        categoryId: String(cat._id),
        categoryName: cat.name,
        name: 'Honey Jar 500g',
        price: 400,
        stock: 10,
      });

      // Forging protected payment or order status fields during checkout must fail cleanly
      const forgedFieldRes = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          businessId: String(bizA._id),
          items: [{ productId: String(prod._id), quantity: 2 }],
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          phone: '+919876543210',
          paymentStatus: 'paid',
        });
      expect(forgedFieldRes.status).toBe(400);
      expect(forgedFieldRes.body.success).toBe(false);

      // Valid order creation overrides client-forged totalAmount and computes authoritative DB total
      const orderRes = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${customer.token}`)
        .send({
          businessId: String(bizA._id),
          items: [{ productId: String(prod._id), quantity: 2 }],
          deliveryType: 'pickup',
          paymentMethod: 'pay_at_store',
          phone: '+919876543210',
          totalAmount: 1,
          notes: 'Pack gently',
        });

      expect(orderRes.status).toBe(201);
      expect(orderRes.body.success).toBe(true);
      const order = orderRes.body.data;
      expect(order.subtotal).toBe(800);
      expect(order.totalAmount).toBeGreaterThanOrEqual(800);
      expect(order.orderStatus).toBe('Pending');

      const updatedProd = await Product.findById(prod._id).lean();
      expect(updatedProd?.stock).toBe(8);

      // Customer sees order in /my-orders, another customer is denied access
      const myOrdersRes = await request(app)
        .get('/api/orders/my-orders')
        .set('Authorization', `Bearer ${customer.token}`);
      expect(myOrdersRes.status).toBe(200);
      expect((myOrdersRes.body.data as any[]).some(o => String(o._id) === String(order._id))).toBe(true);

      const otherCustDetail = await request(app)
        .get(`/api/orders/${order._id}`)
        .set('Authorization', `Bearer ${otherCustomer.token}`);
      expect(otherCustDetail.status).toBe(403);

      // Customer cannot invoke merchant accept endpoint
      const custAcceptRes = await request(app)
        .post(`/api/orders/${order._id}/accept`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(custAcceptRes.status).toBe(403);

      // Unrelated merchant B cannot accept owner A's order
      const otherMerchAccept = await request(app)
        .post(`/api/orders/${order._id}/accept`)
        .set('Authorization', `Bearer ${ownerB.token}`);
      expect(otherMerchAccept.status).toBe(403);

      // Owning merchant accepts order -> Accepted -> Preparing -> Ready
      const acceptRes = await request(app)
        .post(`/api/orders/${order._id}/accept`)
        .set('Authorization', `Bearer ${ownerA.token}`);
      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.data.orderStatus).toBe('Accepted');

      const prepRes = await request(app)
        .put(`/api/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ status: 'Preparing' });
      expect(prepRes.status).toBe(200);
      expect(prepRes.body.data.orderStatus).toBe('Preparing');

      const readyRes = await request(app)
        .put(`/api/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ status: 'Ready' });
      expect(readyRes.status).toBe(200);
      expect(readyRes.body.data.orderStatus).toBe('Ready');

      // Disallowed backward jump Ready -> Pending fails cleanly
      const badJumpRes = await request(app)
        .put(`/api/orders/${order._id}/status`)
        .set('Authorization', `Bearer ${ownerA.token}`)
        .send({ status: 'Pending' });
      expect(badJumpRes.status).toBe(400);
    });
  });
});
