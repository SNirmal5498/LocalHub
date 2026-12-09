import { expect, test } from '@playwright/test';
import { Order, Product } from '../../server/db/db.js';
import {
  captureMilestoneScreenshot,
  disconnectE2eDb,
  nextE2eId,
  resetE2eDb,
  seedE2eBusiness,
  seedE2eCategory,
  seedE2eProduct,
  seedE2eUser,
} from './helpers/e2eDb.js';

test.describe('Security, Authorization, Idempotency & Error Handling E2E', () => {
  test.beforeEach(async () => {
    await resetE2eDb();
  });

  test.afterAll(async () => {
    await disconnectE2eDb();
  });

  test('enforces unauthenticated redirects, RBAC route isolation, cross-merchant protection, invalid input errors, duplicate checkout protection, expired token handling, and API failure recovery', async ({
    page,
    request,
  }) => {
    const customer = await seedE2eUser({
      name: 'Neha Customer',
      email: `neha_${nextE2eId()}@e2e.localhub.test`,
      role: 'customer',
    });
    const merchantA = await seedE2eUser({
      name: 'Merchant Alpha',
      email: `alpha_${nextE2eId()}@e2e.localhub.test`,
      role: 'business_owner',
    });
    const merchantB = await seedE2eUser({
      name: 'Merchant Beta',
      email: `beta_${nextE2eId()}@e2e.localhub.test`,
      role: 'business_owner',
    });

    const cat = await seedE2eCategory('Home Pantry');
    const storeA = await seedE2eBusiness({
      ownerId: String(merchantA.user._id),
      name: 'Alpha Pantry Store',
      category: cat.name,
      status: 'active',
    });
    const storeB = await seedE2eBusiness({
      ownerId: String(merchantB.user._id),
      name: 'Beta Spice Mart',
      category: cat.name,
      status: 'active',
    });

    const prodA = await seedE2eProduct({
      businessId: String(storeA._id),
      categoryId: String(cat._id),
      categoryName: cat.name,
      name: 'Cold-Pressed Sesame Oil',
      price: 350,
      stock: 10,
    });

    // 1. Unauthenticated access to protected routes redirects to /login & protected APIs return 401
    for (const protectedPath of ['/checkout', '/customer/orders', '/business/dashboard', '/admin/dashboard']) {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(/\/login\?redirect=/);
    }

    const unauthApi = await request.get('/api/orders/mine');
    expect(unauthApi.status()).toBe(401);

    // 2. Invalid login input shows appropriate error message without crashing
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(customer.user.email);
    await page.locator('input[type="password"]').fill('DefinitelyWrongPass999!');
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    // 3. Log in as customer and verify merchant/admin routes & APIs are strictly blocked
    await page.locator('input[type="password"]').fill(customer.plainPassword);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/customer\/orders|\/businesses/);

    await page.goto('/business/dashboard');
    await expect(page.getByText(/Access Denied|verified merchants|not authorized/i).first()).toBeVisible();

    await page.goto('/admin/dashboard');
    await expect(page.getByText(/Access Denied|platform administrators|not authorized/i).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '08-security-unauthorized-guard');

    const custAdminApi = await request.get('/api/admin/superadmin/overview', {
      headers: { Authorization: `Bearer ${customer.token}` },
    });
    expect(custAdminApi.status()).toBe(403);

    const custMerchantApi = await request.get(`/api/analytics/merchant/${storeA._id}/overview`, {
      headers: { Authorization: `Bearer ${customer.token}` },
    });
    expect(custMerchantApi.status()).toBe(403);

    const unknownApi = await request.get('/api/non-existent-endpoint-check');
    expect(unknownApi.status()).toBe(404);

    // 4. Cross-merchant protection: Merchant B cannot modify Merchant A's products, business, or create negative prices
    const crossEditProd = await request.put(`/api/products/${prodA._id}`, {
      headers: { Authorization: `Bearer ${merchantB.token}` },
      data: { name: 'Tampered Product Name', price: 1 },
    });
    expect(crossEditProd.status()).toBe(403);

    const crossEditBiz = await request.put(`/api/businesses/${storeA._id}`, {
      headers: { Authorization: `Bearer ${merchantB.token}` },
      data: { name: 'Hijacked Store Name' },
    });
    expect(crossEditBiz.status()).toBe(403);

    const negativePriceRes = await request.post('/api/products', {
      headers: { Authorization: `Bearer ${merchantA.token}` },
      data: {
        businessId: String(storeA._id),
        name: 'Invalid Price Product',
        price: -50,
        stock: 5,
        category: cat.name,
      },
    });
    expect(negativePriceRes.status()).toBe(400);

    const stillIntactProd = await Product.findById(prodA._id).lean();
    expect(stillIntactProd?.name).toBe('Cold-Pressed Sesame Oil');

    // 5. Duplicate submission / replay protection: double-clicking checkout or replaying Idempotency-Key creates only 1 order
    await page.goto(`/products/${prodA._id}`);
    await page.getByRole('button', { name: /Add to Cart/i }).click();
    await page.goto('/checkout');
    await page.locator('input[type="tel"]').fill('+919876540011');

    // Trigger rapid click + forced second click attempt while submitting (button disables & prevents duplicate orders)
    const placeOrderBtn = page.getByRole('button', { name: /^Place Order/i });
    await expect(placeOrderBtn).toBeEnabled();
    await placeOrderBtn.click();
    await placeOrderBtn.click({ force: true, noWaitAfter: true, timeout: 1000 }).catch(() => {});
    await expect(page).toHaveURL(/\/order-success\//);

    const ordersAfterUi = await Order.find({ customer: String(customer.user._id) }).lean();
    expect(ordersAfterUi.length).toBe(1);

    // Explicit API idempotency replay check with identical Idempotency-Key header
    const idemKey = `e2e-idem-${nextE2eId()}`;
    const checkoutBody = {
      businessId: String(storeB._id),
      items: [{ productId: String(prodA._id), quantity: 1 }],
    };
    const crossStoreReject = await request.post('/api/orders/checkout', {
      headers: { Authorization: `Bearer ${customer.token}`, 'Idempotency-Key': idemKey },
      data: checkoutBody,
    });
    expect(crossStoreReject.status()).toBe(400);

    const validReplayPayload = {
      businessId: String(storeA._id),
      items: [{ productId: String(prodA._id), quantity: 1 }],
      deliveryType: 'pickup',
      paymentMethod: 'pay_at_store',
      phone: '+919876540011',
      idempotencyKey: `e2e-valid-idem-${nextE2eId()}`,
    };
    const firstOrderRes = await request.post('/api/orders/checkout', {
      headers: {
        Authorization: `Bearer ${customer.token}`,
        'Idempotency-Key': validReplayPayload.idempotencyKey,
      },
      data: validReplayPayload,
    });
    const replayOrderRes = await request.post('/api/orders/checkout', {
      headers: {
        Authorization: `Bearer ${customer.token}`,
        'Idempotency-Key': validReplayPayload.idempotencyKey,
      },
      data: validReplayPayload,
    });
    expect(firstOrderRes.status()).toBe(201);
    expect([200, 201]).toContain(replayOrderRes.status());
    const firstJson = await firstOrderRes.json();
    const replayJson = await replayOrderRes.json();
    expect(String(replayJson.data?.order?._id || replayJson.data?._id)).toBe(
      String(firstJson.data?.order?._id || firstJson.data?._id)
    );

    const totalOrdersInDb = await Order.countDocuments({ customer: String(customer.user._id) });
    expect(totalOrdersInDb).toBe(2);

    // 6. Expired or tampered JWT token is handled safely (clears auth, redirects to /login, no uncaught errors)
    const runtimeErrors: string[] = [];
    page.on('pageerror', err => runtimeErrors.push(err.message));

    await page.evaluate(() => {
      localStorage.setItem('localhub_token', 'tampered.invalid.jwt_token_value');
      localStorage.removeItem('localhub_refresh_token');
    });
    await page.goto('/customer/orders');
    await expect(page).toHaveURL(/\/login\?redirect=/);
    const tokenAfterReject = await page.evaluate(() => localStorage.getItem('localhub_token'));
    expect(tokenAfterReject).toBeNull();

    // 7. Simulated API 500 failure on /products shows graceful error state and recovers cleanly
    await page.route('**/api/products*', async route => {
      if (route.request().url().includes('suggestions')) {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ success: false, message: 'Temporary database connection hiccup' }),
      });
    });

    await page.goto('/products');
    await expect(
      page.getByText(/Temporary database connection hiccup|Unable to load|Try Again|Retry/i).first()
    ).toBeVisible();
    await page.unroute('**/api/products*');

    // Retry button / reload recovers products cleanly
    const retryBtn = page.getByRole('button', { name: /Retry|Try Again/i }).first();
    if (await retryBtn.isVisible().catch(() => false)) {
      await retryBtn.click();
    } else {
      await page.reload();
    }
    await expect(page.getByRole('link', { name: 'Cold-Pressed Sesame Oil' }).first()).toBeVisible();
    expect(runtimeErrors).toEqual([]);
  });
});
