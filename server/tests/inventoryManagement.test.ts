import assert from 'node:assert/strict';
import http from 'node:http';
import dotenv from 'dotenv';
import express from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';

dotenv.config();

import {
  Business,
  InventoryMovement,
  Notification,
  Order,
  Product,
  User,
  connectMongo,
} from '../db/db.js';
import { getJwtSecret } from '../middleware/auth.js';
import { restockOrderInventoryOnce } from '../services/inventory.service.js';
import inventoryRoutes from '../routes/inventory.routes.js';
import orderRoutes from '../routes/order.routes.js';
import productRoutes from '../routes/product.routes.js';
import { setEmailTransportForTesting } from '../services/email.service.js';

async function runInventoryManagementTests() {
  const runId = `test-inventory-${Date.now()}`;
  const createdIds = {
    users: [] as string[],
    businesses: [] as string[],
    products: [] as string[],
    orders: [] as string[],
  };

  let server: http.Server | null = null;

  try {
    await connectMongo();

    const makeUser = async (name: string, role: 'customer' | 'owner' | 'admin') => {
      const user = await User.create({
        name,
        email: `${runId}-${name.toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}@example.com`,
        phone: '9000000950',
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

    const merchantA = await makeUser('Inv Merchant A', 'owner');
    const merchantB = await makeUser('Inv Merchant B', 'owner');
    const customer1 = await makeUser('Inv Customer 1', 'customer');
    const customer2 = await makeUser('Inv Customer 2', 'customer');

    const [bizA, bizPendingA, bizB] = await Promise.all([
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Store A`,
        slug: `${runId}-store-a`,
        category: 'Grocery',
        phone: '9876543951',
        address: '10 Inventory Plaza',
        city: 'Coimbatore',
        status: 'active',
        pickupAvailable: true,
        deliveryAvailable: true,
      }),
      Business.create({
        owner: String(merchantA.user._id),
        name: `${runId} Pending Store`,
        slug: `${runId}-pending`,
        category: 'Grocery',
        phone: '9876543952',
        address: '11 Inventory Plaza',
        city: 'Coimbatore',
        status: 'pending',
      }),
      Business.create({
        owner: String(merchantB.user._id),
        name: `${runId} Store B`,
        slug: `${runId}-store-b`,
        category: 'Grocery',
        phone: '9876543953',
        address: '20 Other Plaza',
        city: 'Coimbatore',
        status: 'active',
      }),
    ]);
    createdIds.businesses.push(String(bizA._id), String(bizPendingA._id), String(bizB._id));

    const app = express();
    app.use(express.json());
    app.use('/api/inventory', inventoryRoutes);
    app.use('/api/products', productRoutes);
    app.use('/api/orders', orderRoutes);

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
      if (path === '/products' && method === 'POST' && json?.data?._id) {
        createdIds.products.push(String(json.data._id));
      }
      if (path === '/orders' && method === 'POST' && json?.data?._id) {
        createdIds.orders.push(String(json.data._id));
      }
      return { status: res.status, body: json };
    };

    // Seed initial products via API so 'initial_stock' movement is recorded automatically
    const prodSimpleRes = await requestJson('/products', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      name: `${runId} Organic Ghee`,
      sku: `${runId}-GHEE`,
      category: 'Grocery',
      price: 650,
      stock: 10,
      lowStockThreshold: 4,
    });
    assert.equal(prodSimpleRes.status, 201);
    const simpleProd = prodSimpleRes.body.data;

    const prodVarRes = await requestJson('/products', 'POST', merchantA.token, {
      businessId: String(bizA._id),
      name: `${runId} Cotton Bedsheet`,
      category: 'Home',
      lowStockThreshold: 3,
      variants: [
        { options: { Size: 'Queen' }, price: 999, stock: 6, sku: `${runId}-BED-Q` },
        { options: { Size: 'King' }, price: 1299, stock: 2, sku: `${runId}-BED-K` },
      ],
    });
    assert.equal(prodVarRes.status, 201);
    const varProd = prodVarRes.body.data;
    const varQueenId = String(varProd.variants[0]._id);
    const varKingId = String(varProd.variants[1]._id);

    const prodBRes = await requestJson('/products', 'POST', merchantB.token, {
      businessId: String(bizB._id),
      name: `${runId} Store B Tea`,
      price: 200,
      stock: 12,
    });
    assert.equal(prodBRes.status, 201);
    const prodB = prodBRes.body.data;

    // 1 & 14. RBAC & ownership isolation
    {
      assert.equal((await requestJson(`/inventory?businessId=${bizA._id}`)).status, 401);
      assert.equal((await requestJson(`/inventory?businessId=${bizA._id}`, 'GET', customer1.token)).status, 403);
      assert.equal((await requestJson(`/inventory/alerts?businessId=${bizA._id}`, 'GET', customer1.token)).status, 403);
      assert.equal((await requestJson(`/inventory/history?businessId=${bizA._id}`, 'GET', customer1.token)).status, 403);
      assert.equal(
        (
          await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', customer1.token, {
            action: 'add',
            quantity: 5,
          })
        ).status,
        403
      );
      assert.equal(
        (
          await requestJson(`/inventory/${simpleProd._id}/threshold`, 'PATCH', customer1.token, {
            lowStockThreshold: 2,
          })
        ).status,
        403
      );

      // Cross-merchant and pending storefront isolation
      assert.equal((await requestJson(`/inventory?businessId=${bizB._id}`, 'GET', merchantA.token)).status, 403);
      assert.equal((await requestJson(`/inventory?businessId=${bizPendingA._id}`, 'GET', merchantA.token)).status, 403);
      assert.equal(
        (
          await requestJson(`/inventory/${prodB._id}/adjust`, 'PATCH', merchantA.token, {
            action: 'add',
            quantity: 1,
          })
        ).status,
        403
      );

      // Own inventory returns strictly Merchant A items
      const ownInv = await requestJson(`/inventory?businessId=${bizA._id}`, 'GET', merchantA.token);
      assert.equal(ownInv.status, 200);
      assert.equal(ownInv.body.data.length, 2);
      assert.equal(ownInv.body.summary.totalUnits, 18); // 10 + (6 + 2)
      console.log('PASS [1, 14]: Inventory RBAC, customer block, and business isolation verified');
    }

    // 2, 3, 4, 5, 6, 7. Stock Adjustments (add, reduce, set), Negative rejection, Stale 409 guard & Single Source of Truth
    {
      // Add +5 to simple product (10 -> 15)
      const addRes = await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'add',
        quantity: 5,
        expectedStock: 10,
        reason: 'Morning restock',
      });
      assert.equal(addRes.status, 200);
      assert.equal(addRes.body.data.previousStock, 10);
      assert.equal(addRes.body.data.newStock, 15);
      assert.equal(addRes.body.data.movement.movementType, 'manual_addition');

      // Stale expectedStock=10 rejected cleanly with 409!
      const staleRes = await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'reduce',
        quantity: 2,
        expectedStock: 10,
        reason: 'Stale screen retry',
      });
      assert.equal(staleRes.status, 409);

      // Reduce -3 from simple product (15 -> 12)
      const reduceRes = await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'reduce',
        quantity: 3,
        expectedStock: 15,
        reason: 'Broken jar',
      });
      assert.equal(reduceRes.status, 200);
      assert.equal(reduceRes.body.data.newStock, 12);
      assert.equal(reduceRes.body.data.movement.movementType, 'manual_reduction');

      // Reject reducing below zero or negative/fractional quantities (400)
      assert.equal(
        (
          await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
            action: 'reduce',
            quantity: 20,
            reason: 'Too large',
          })
        ).status,
        400
      );
      assert.equal(
        (
          await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
            action: 'set',
            quantity: -5,
            reason: 'Negative test',
          })
        ).status,
        400
      );
      assert.equal(
        (
          await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
            action: 'add',
            quantity: 1.5,
          })
        ).status,
        400
      );
      assert.equal((await Product.findById(simpleProd._id))?.stock, 12);

      // Set exact stock quantity on variant Queen (6 -> 4) & enforce variantId required on variant product
      assert.equal(
        (
          await requestJson(`/inventory/${varProd._id}/adjust`, 'PATCH', merchantA.token, {
            action: 'add',
            quantity: 2,
          })
        ).status,
        400,
        'Variant product cannot be adjusted without variantId (Single Source of Truth)'
      );

      const varSetRes = await requestJson(`/inventory/${varProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'set',
        variantId: varQueenId,
        quantity: 4,
        expectedStock: 6,
        reason: 'Count correction',
      });
      assert.equal(varSetRes.status, 200);
      assert.equal(varSetRes.body.data.previousStock, 6);
      assert.equal(varSetRes.body.data.newStock, 4);
      assert.equal(varSetRes.body.data.movement.movementType, 'inventory_correction');
      // Cached product.stock reflects active variants sum (4 + 2 = 6)
      assert.equal((await Product.findById(varProd._id))?.stock, 6);

      console.log('PASS [2-7]: Add/reduce/set adjustments, 409 concurrency check, negative rejection, and variant truth passed');
    }

    // 8 & 9. Low-Stock Alerts Threshold Trigger + Deduplication + Auto-Resolution on Restock
    {
      // Reduce simpleProd from 12 -> 3 (threshold is 4) => creates 1 unread low-stock alert
      await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'reduce',
        quantity: 9,
        reason: 'Wholesale order',
      });
      let unreadCount = await Notification.countDocuments({
        user: String(merchantA.user._id),
        type: 'inventory',
        relatedId: simpleProd._id,
        isRead: false,
      });
      assert.equal(unreadCount, 1, 'Crossing threshold must create exactly 1 unread low-stock alert');

      // Deduct again from 3 -> 2 + fetch alerts twice => MUST NOT create duplicate unread alerts!
      await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'reduce',
        quantity: 1,
        reason: 'Sample unit',
      });
      await requestJson(`/inventory/alerts?businessId=${bizA._id}`, 'GET', merchantA.token);
      await requestJson(`/inventory/alerts?businessId=${bizA._id}`, 'GET', merchantA.token);

      unreadCount = await Notification.countDocuments({
        user: String(merchantA.user._id),
        type: 'inventory',
        relatedId: simpleProd._id,
        isRead: false,
      });
      assert.equal(unreadCount, 1, 'Repeated deductions/refreshes must not duplicate unread alerts');

      // Restock above threshold (2 + 6 = 8 > 4) => resolves unread alert; drop again => notifies cleanly
      await requestJson(`/inventory/${simpleProd._id}/adjust`, 'PATCH', merchantA.token, {
        action: 'add',
        quantity: 6,
        reason: 'Fresh shipment',
      });
      unreadCount = await Notification.countDocuments({
        user: String(merchantA.user._id),
        type: 'inventory',
        relatedId: simpleProd._id,
        isRead: false,
      });
      assert.equal(unreadCount, 0, 'Restocking cleanly above threshold should resolve unread alert');

      console.log('PASS [8, 9]: Low-stock threshold triggering, deduplication, and restock resolution verified');
    }

    // 11, 12, 13. Concurrent Orders + Idempotent Cancellation Restock + Fulfilled Order Guard + Payment Failure Restock
    {
      // Concurrency on variant King (currently stock = 2): two simultaneous orders of qty 2 -> only 1 wins!
      const [oConc1, oConc2] = await Promise.all([
        requestJson('/orders', 'POST', customer1.token, {
          businessId: String(bizA._id),
          items: [{ productId: varProd._id, variantId: varKingId, quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9888877701',
        }),
        requestJson('/orders', 'POST', customer2.token, {
          businessId: String(bizA._id),
          items: [{ productId: varProd._id, variantId: varKingId, quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9888877702',
        }),
      ]);
      const concStatuses = [oConc1.status, oConc2.status].sort((a, b) => a - b);
      assert.deepEqual(concStatuses, [201, 400], 'Concurrent orders on stock=2 variant must prevent overselling');
      const winningOrder = oConc1.status === 201 ? oConc1.body.data : oConc2.body.data;
      const winningToken = oConc1.status === 201 ? customer1.token : customer2.token;

      let dbVarProd = await Product.findById(varProd._id);
      const kingAfterBuy = dbVarProd?.variants?.find((v: any) => String(v._id) === varKingId)?.stock;
      assert.equal(kingAfterBuy, 0, 'Variant King stock must be 0 after winning purchase');

      // Cancel winningOrder twice (customer cancel + direct idempotent restock call) -> restores +2 ONLY ONCE!
      const cancelRes = await requestJson(`/orders/${winningOrder._id}/cancel`, 'POST', winningToken, {
        reason: 'Changed mind',
      });
      assert.equal(cancelRes.status, 200);
      assert.equal(cancelRes.body.data.inventoryRestored, true);

      const secondRestockAttempt = await restockOrderInventoryOnce({
        orderId: String(winningOrder._id),
        movementType: 'order_cancellation',
        reason: 'Duplicate cancellation webhook retry',
        actorId: String(merchantA.user._id),
        actorRole: 'owner',
      });
      assert.equal(secondRestockAttempt, false, 'Repeated restock attempt must be rejected idempotently');

      dbVarProd = await Product.findById(varProd._id);
      const kingAfterCancel = dbVarProd?.variants?.find((v: any) => String(v._id) === varKingId)?.stock;
      assert.equal(kingAfterCancel, 2, 'Stock must be restored exact once (0 -> 2)');

      // Payment failure on an unfulfilled order restores stock ONCE
      const failPayOrder = (
        await requestJson('/orders', 'POST', customer1.token, {
          businessId: String(bizA._id),
          items: [{ productId: simpleProd._id, quantity: 3 }],
          deliveryType: 'pickup',
          phone: '9888877701',
        })
      ).body.data; // simpleProd: 8 -> 5
      assert.equal((await Product.findById(simpleProd._id))?.stock, 5);

      const payFailRes = await requestJson(`/orders/${failPayOrder._id}/payment`, 'PUT', merchantA.token, {
        paymentStatus: 'failed',
        reason: 'Customer payment failed at counter',
      });
      assert.equal(payFailRes.status, 200);
      assert.equal((await Product.findById(simpleProd._id))?.stock, 8, 'Payment failure on unfulfilled order must restock');

      // Fulfilled (Completed) order must NOT be restocked even if payment later fails/disputes
      const completedOrder = (
        await requestJson('/orders', 'POST', customer1.token, {
          businessId: String(bizA._id),
          items: [{ productId: simpleProd._id, quantity: 2 }],
          deliveryType: 'pickup',
          phone: '9888877701',
        })
      ).body.data; // simpleProd: 8 -> 6
      let completedPickupOtp = '';
      setEmailTransportForTesting(async payload => {
        const m = payload.text.match(/\b(\d{6})\b/);
        if (m) completedPickupOtp = m[1];
        return { sent: true, configured: true, provider: 'custom' };
      });
      for (const st of ['Accepted', 'Preparing', 'Ready', 'Completed']) {
        assert.equal(
          (
            await requestJson(
              `/orders/${completedOrder._id}/status`,
              'PUT',
              merchantA.token,
              st === 'Completed' ? { status: st, otp: completedPickupOtp } : { status: st }
            )
          ).status,
          200
        );
      }
      assert.equal(
        (
          await requestJson(`/orders/${completedOrder._id}/payment`, 'PUT', merchantA.token, {
            paymentStatus: 'failed',
            reason: 'Late payment dispute after pickup',
          })
        ).status,
        200
      );
      assert.equal(
        (await Product.findById(simpleProd._id))?.stock,
        6,
        'Completed/fulfilled order must NEVER be restocked when payment fails later'
      );

      console.log('PASS [11, 12, 13, 15]: Concurrent oversell guard, idempotent restock, payment failure restock & fulfilled exclusion verified');
    }

    // 10. History Ledger Accuracy & Immutability
    {
      const histRes = await requestJson(`/inventory/history?businessId=${bizA._id}&limit=50`, 'GET', merchantA.token);
      assert.equal(histRes.status, 200);
      const types = new Set(histRes.body.data.map((m: any) => m.movementType));
      for (const expectedType of [
        'initial_stock',
        'manual_addition',
        'manual_reduction',
        'inventory_correction',
        'order_reservation',
        'order_cancellation',
        'payment_failure_restock',
      ]) {
        assert.ok(types.has(expectedType), `Expected movementType "${expectedType}" in history ledger`);
      }

      // Attempts to edit or delete movement records blocked with 405
      const firstMovementId = histRes.body.data[0]._id;
      assert.equal((await requestJson(`/inventory/history/${firstMovementId}`, 'PUT', merchantA.token, {})).status, 405);
      assert.equal((await requestJson(`/inventory/history/${firstMovementId}`, 'DELETE', merchantA.token)).status, 405);
      console.log('PASS [10]: Immutable stock movement ledger captured all movement types and blocked edits/deletes');
    }

    console.log('\nALL 15 INVENTORY MANAGEMENT & CONCURRENCY TESTS PASSED SUCCESSFULLY.');
  } finally {
    setEmailTransportForTesting(null);
    if (server) {
      await new Promise<void>(resolve => server!.close(() => resolve()));
    }
    if (mongoose.connection.readyState === 1) {
      if (createdIds.orders.length > 0) {
        await Notification.deleteMany({ relatedId: { $in: createdIds.orders } });
        await Order.deleteMany({ _id: { $in: createdIds.orders } });
      }
      if (createdIds.products.length > 0) {
        await InventoryMovement.deleteMany({ product: { $in: createdIds.products } });
        await Notification.deleteMany({ relatedId: { $in: createdIds.products } });
        await Product.deleteMany({ _id: { $in: createdIds.products } });
      }
      if (createdIds.businesses.length > 0) {
        await InventoryMovement.deleteMany({ business: { $in: createdIds.businesses } });
        await Business.deleteMany({ _id: { $in: createdIds.businesses } });
      }
      if (createdIds.users.length > 0) {
        await Notification.deleteMany({ user: { $in: createdIds.users } });
        await User.deleteMany({ _id: { $in: createdIds.users } });
      }
      await mongoose.disconnect();
    }
  }
}

runInventoryManagementTests().catch(err => {
  console.error('INVENTORY MANAGEMENT TEST FAILED:', err);
  process.exit(1);
});
