import { expect, test } from '@playwright/test';
import { Business, Category, Dispute, Product, Review } from '../../server/db/db.js';
import {
  captureMilestoneScreenshot,
  disconnectE2eDb,
  nextE2eId,
  resetE2eDb,
  seedE2eBusiness,
  seedE2eCategory,
  seedE2eDispute,
  seedE2eOrder,
  seedE2eProduct,
  seedE2eReview,
  seedE2eUser,
} from './helpers/e2eDb.js';

test.describe('SuperAdmin & Platform Administration End-to-End Journey', () => {
  test.beforeEach(async () => {
    await resetE2eDb();
  });

  test.afterAll(async () => {
    await disconnectE2eDb();
  });

  test('authenticates SuperAdmin, accesses dashboard, manages users/businesses/categories/products, monitors orders, moderates reviews & disputes, and enforces RBAC', async ({
    page,
  }) => {
    const superAdmin = await seedE2eUser({
      name: 'Priya Platform Admin',
      email: `admin_${nextE2eId()}@e2e.localhub.test`,
      role: 'superadmin',
    });
    const customer = await seedE2eUser({
      name: 'Karan Shopper',
      email: `karan_${nextE2eId()}@e2e.localhub.test`,
      role: 'customer',
    });
    const merchant = await seedE2eUser({
      name: 'Vikram Merchant',
      email: `vikram_${nextE2eId()}@e2e.localhub.test`,
      role: 'business_owner',
    });

    const cat = await seedE2eCategory('Artisan Crafts');
    const activeBiz = await seedE2eBusiness({
      ownerId: String(merchant.user._id),
      name: 'Clay & Loom Studio',
      category: cat.name,
      status: 'active',
    });
    const pendingBiz = await seedE2eBusiness({
      ownerId: String(merchant.user._id),
      name: 'Handloom Silk Emporium',
      category: cat.name,
      status: 'pending',
    });

    const product = await seedE2eProduct({
      businessId: String(activeBiz._id),
      categoryId: String(cat._id),
      categoryName: cat.name,
      name: 'Handcrafted Ceramic Mug',
      price: 420,
      stock: 18,
    });

    const order = await seedE2eOrder({
      customerId: String(customer.user._id),
      customerName: customer.user.name,
      customerEmail: customer.user.email,
      businessId: String(activeBiz._id),
      businessName: activeBiz.name,
      productId: String(product._id),
      productName: product.name,
      unitPrice: 420,
      quantity: 1,
      orderStatus: 'Completed',
      paymentMethod: 'online',
      paymentStatus: 'paid',
    });

    const review = await seedE2eReview({
      customerId: String(customer.user._id),
      customerName: customer.user.name,
      businessId: String(activeBiz._id),
      productId: String(product._id),
      orderId: String(order._id),
      rating: 4,
      comment: 'Solid glaze finish, sturdy everyday mug.',
    });

    const dispute = await seedE2eDispute({
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      customerId: String(customer.user._id),
      customerName: customer.user.name,
      customerEmail: customer.user.email,
      businessId: String(activeBiz._id),
      businessName: activeBiz.name,
      merchantOwnerId: String(merchant.user._id),
      merchantName: merchant.user.name,
      orderTotal: 420,
    });

    // 1. Admin Authentication & Dashboard Access
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(superAdmin.user.email);
    await page.locator('input[type="password"]').fill(superAdmin.plainPassword);
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page).toHaveURL(/\/admin\/dashboard/);
    await expect(page.getByRole('heading', { name: /SuperAdmin Dashboard Overview/i })).toBeVisible();
    await captureMilestoneScreenshot(page, '06-admin-dashboard');

    // 2. User Management (/admin/users)
    await page.goto('/admin/users');
    const userSearch = page.getByPlaceholder(/Search accounts by name/i);
    await userSearch.fill('Karan Shopper');
    await page.getByRole('button', { name: /^Search$/i }).click();
    await expect(page.getByRole('table').getByText('Karan Shopper')).toBeVisible();

    // 3. Business Moderation (/admin/businesses) — approve pending storefront
    await page.goto('/admin/businesses');
    await expect(page.getByRole('link', { name: 'Handloom Silk Emporium' }).first()).toBeVisible();
    const pendingRow = page
      .locator('tr')
      .filter({ has: page.getByRole('link', { name: 'Handloom Silk Emporium' }) })
      .first();
    await pendingRow.getByRole('button', { name: 'Approve', exact: true }).click();
    await page
      .getByPlaceholder(/Optional verification note/i)
      .fill('Verified business details via E2E audit');
    await page.getByRole('button', { name: /Confirm Approval/i }).click();
    await expect(page.getByText(/approved/i).first()).toBeVisible();

    const approvedBizDoc = await Business.findById(pendingBiz._id).lean();
    expect(approvedBizDoc?.status).toBe('active');

    // 4. Category Management (/admin/categories) & Product Oversight (/admin/products)
    await page.goto('/admin/categories');
    await page.getByRole('button', { name: /Add Category/i }).click();
    await page.getByPlaceholder('e.g. Organic Produce').fill('Brassware & Decor');
    await page.getByRole('button', { name: /Create Category/i }).click();
    await expect(page.getByRole('heading', { name: 'Brassware & Decor' })).toBeVisible();
    const createdCat = await Category.findOne({ name: 'Brassware & Decor' }).lean();
    expect(createdCat).toBeTruthy();

    await page.goto('/admin/products');
    await expect(
      page.getByRole('table').getByText('Handcrafted Ceramic Mug').locator('visible=true').first()
    ).toBeVisible();
    const prodSearch = page.getByPlaceholder(/Search/i).first();
    await prodSearch.fill('Handcrafted Ceramic Mug');
    await expect(
      page.getByRole('table').getByText('Clay & Loom Studio').locator('visible=true').first()
    ).toBeVisible();
    const refreshedProd = await Product.findById(product._id).lean();
    expect(refreshedProd).toBeTruthy();

    // 5. Order Monitoring (/admin/orders)
    await page.goto('/admin/orders');
    await expect(page.getByRole('table').getByText(`#${order.orderNumber}`).first()).toBeVisible();
    await expect(page.getByRole('table').getByText('Clay & Loom Studio').first()).toBeVisible();

    // 6. Reviews Moderation (/admin/reviews)
    await page.goto('/admin/reviews');
    await expect(page.getByText('Karan Shopper').first()).toBeVisible();
    await page.getByRole('button', { name: /Inspect & Moderate/i }).first().click();
    await page.getByRole('button', { name: /Hide Review/i }).click();
    await page
      .getByPlaceholder(/Enter clear explanation/i)
      .fill('Temporarily hidden for E2E moderation verification');
    await page.getByRole('button', { name: /Confirm & Save/i }).click();
    await expect(page.getByText(/hidden/i).first()).toBeVisible();

    const moderatedReview = await Review.findById(review._id).lean();
    expect(moderatedReview?.status).toBe('hidden');

    // 7. Dispute Resolution (/admin/disputes)
    await page.goto('/admin/disputes');
    await expect(page.getByText(dispute.disputeNumber).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '07-admin-disputes');
    await page.getByRole('button', { name: /Investigate/i }).first().click();
    await page.getByRole('button', { name: /Resolve Dispute/i }).click();
    await page
      .getByPlaceholder(/Provide clear explanation/i)
      .fill('Mutual resolution verified during E2E audit');
    await page.getByRole('button', { name: /Confirm Status Change/i }).click();
    await expect(page.getByText(/resolved/i).first()).toBeVisible();

    const resolvedDispute = await Dispute.findById(dispute._id).lean();
    expect(resolvedDispute?.status).toBe('resolved');

    // 8. Unauthorized Access Prevention: log out Admin, sign in as Customer, confirm Admin routes denied
    await page.goto('/businesses');
    await page.getByRole('button', { name: 'User account menu' }).click();
    await page.getByRole('button', { name: /Sign Out/i }).click();

    await page.goto('/login');
    await page.locator('input[type="email"]').fill(customer.user.email);
    await page.locator('input[type="password"]').fill(customer.plainPassword);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/customer\/orders|\/businesses/);

    await page.goto('/admin/businesses');
    await expect(
      page.getByText(/Access Denied|platform administrators|not authorized/i).first()
    ).toBeVisible();
  });
});
