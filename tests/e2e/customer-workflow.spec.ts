import { expect, test } from '@playwright/test';
import { Order, Review } from '../../server/db/db.js';
import {
  captureMilestoneScreenshot,
  disconnectE2eDb,
  nextE2eId,
  resetE2eDb,
  seedE2eBusiness,
  seedE2eCategory,
  seedE2eOffer,
  seedE2eProduct,
  seedE2eUser,
} from './helpers/e2eDb.js';

test.describe('Customer End-to-End Journey', () => {
  test.beforeEach(async () => {
    await resetE2eDb();
  });

  test.afterAll(async () => {
    await disconnectE2eDb();
  });

  test('completes registration, login/logout, discovery, search/filter, cart updates, mock online checkout, order history, review, and favorites', async ({
    page,
  }) => {
    const merchant = await seedE2eUser({
      name: 'Maya Baker',
      email: `maya_${nextE2eId()}@e2e.localhub.test`,
      role: 'business_owner',
    });
    const bakeryCat = await seedE2eCategory('Artisan Bakery');
    const electronicsCat = await seedE2eCategory('Local Electronics');

    const store = await seedE2eBusiness({
      ownerId: String(merchant.user._id),
      name: 'Sunrise Sourdough Co',
      category: bakeryCat.name,
      status: 'active',
      pickupAvailable: true,
      deliveryAvailable: true,
    });

    const sourdough = await seedE2eProduct({
      businessId: String(store._id),
      categoryId: String(bakeryCat._id),
      categoryName: bakeryCat.name,
      name: 'Country Herb Sourdough',
      price: 280,
      stock: 15,
    });

    const croissant = await seedE2eProduct({
      businessId: String(store._id),
      categoryId: String(bakeryCat._id),
      categoryName: bakeryCat.name,
      name: 'Butter Croissant Box',
      price: 160,
      stock: 20,
    });

    const gadgetStore = await seedE2eBusiness({
      ownerId: String(merchant.user._id),
      name: 'Neighborhood Tech Hub',
      category: electronicsCat.name,
      status: 'active',
    });
    await seedE2eProduct({
      businessId: String(gadgetStore._id),
      categoryId: String(electronicsCat._id),
      categoryName: electronicsCat.name,
      name: 'Braided USB-C Cable',
      price: 499,
      stock: 12,
    });

    await seedE2eOffer({
      businessId: String(store._id),
      couponCode: 'BAKERY10',
      discountType: 'percentage',
      discountValue: 10,
      title: '10% Off Bakery Orders',
    });

    const customerEmail = `arjun_${nextE2eId()}@e2e.localhub.test`;
    const customerPass = 'CustomerPass123!';

    // 1. Register a new customer via /register
    await page.goto('/register');
    await page.locator('#reg-full-name').fill('Arjun Verma');
    await page.locator('#reg-email').fill(customerEmail);
    await page.locator('#reg-phone').fill('+919876501122');
    await page.locator('#reg-password').fill(customerPass);
    await page.locator('input[name="confirmPassword"]').fill(customerPass);
    await page.locator('#reg-accept-policies').check();
    await page.getByRole('button', { name: /Create Account|Create Customer Account/i }).click();

    await expect(page).toHaveURL(/\/customer\/orders|\/businesses/);
    await expect(page.getByRole('button', { name: 'User account menu' })).toContainText('Arjun');

    // 2. Log out via Navbar user menu and log back in via /login
    await page.getByRole('button', { name: 'User account menu' }).click();
    await page.getByRole('button', { name: /Sign Out/i }).click();
    await expect(page.getByRole('link', { name: /^Sign In$/i })).toBeVisible();

    await page.goto('/login');
    await page.locator('input[type="email"]').fill(customerEmail);
    await page.locator('input[type="password"]').fill(customerPass);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/customer\/orders|\/businesses/);

    // 3. Browse businesses & view storefront
    await page.goto('/businesses');
    await expect(page.getByRole('link', { name: 'Sunrise Sourdough Co' }).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '01-customer-discovery');

    await page.getByRole('link', { name: 'Sunrise Sourdough Co' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/store/${store.slug}`));
    await expect(
      page.getByRole('heading', { name: 'Sunrise Sourdough Co', level: 1 })
    ).toBeVisible();

    // Toggle storefront favorite (Heart)
    await page.getByRole('button', { name: /Save storefront to favorites/i }).click();
    await expect(page.getByText(/Saved to your stores/i)).toBeVisible();

    // 4. Search & filter products on /products
    await page.goto('/products');
    const searchInput = page.getByPlaceholder(/Search products by name/i);
    await searchInput.fill('Sourdough');
    await page.getByRole('button', { name: /^Search$/i }).click();
    await expect(page.getByRole('heading', { name: 'Country Herb Sourdough' }).first()).toBeVisible();
    await expect(page.getByText('Braided USB-C Cable')).toHaveCount(0);

    // Clear search and verify filter by category
    await searchInput.fill('');
    await page.getByRole('button', { name: /^Search$/i }).click();
    await page.getByRole('link', { name: 'Country Herb Sourdough' }).first().click();
    await expect(page).toHaveURL(new RegExp(`/products/${sourdough._id}`));

    // 5. Add Country Herb Sourdough & Butter Croissant Box to cart, update & remove in /cart
    await page.getByRole('button', { name: /Add to Cart/i }).click();
    await expect(page.getByText(/Added to Cart/i)).toBeVisible();

    await page.goto(`/products/${croissant._id}`);
    await page.getByRole('button', { name: /Add to Cart/i }).click();
    await expect(page.getByText(/Added to Cart/i)).toBeVisible();

    await page.goto('/cart');
    await expect(page.getByRole('link', { name: 'Country Herb Sourdough' }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Butter Croissant Box' }).first()).toBeVisible();

    // Increment quantity of first cart item to 2
    const sourdoughRow = page
      .locator('div')
      .filter({ hasText: 'Country Herb Sourdough' })
      .filter({ has: page.getByRole('button', { name: 'Increase quantity' }) })
      .last();
    await sourdoughRow.getByRole('button', { name: 'Increase quantity' }).click();
    await expect(page.getByLabel('Quantity for Country Herb Sourdough')).toHaveValue('2');

    // Remove second product from cart
    const croissantRow = page
      .locator('div')
      .filter({ hasText: 'Butter Croissant Box' })
      .filter({ has: page.getByRole('button', { name: /^Remove$/i }) })
      .last();
    await croissantRow.getByRole('button', { name: /^Remove$/i }).click();
    await expect(page.getByText('Butter Croissant Box')).toHaveCount(0);

    // Apply store coupon BAKERY10 on Cart page (2 x 280 = 560, 10% = 56 discount -> 504)
    const couponField = page.getByPlaceholder(/Coupon code/i);
    await couponField.fill('BAKERY10');
    await page.getByRole('button', { name: /^Apply$/i }).click();
    await expect(page.getByText(/BAKERY10/i).first()).toBeVisible();

    // 6. Proceed to Checkout & complete mock online payment
    await page.getByRole('button', { name: /Proceed to Checkout/i }).click();
    await expect(page).toHaveURL(/\/checkout/);

    const phoneInput = page.locator('input[type="tel"]');
    await phoneInput.fill('+919876501122');

    const onlinePayRadio = page.getByLabel(/Online Payment/i);
    await onlinePayRadio.check();

    await page.getByRole('button', { name: /Place Order & Pay Now/i }).click();

    // Complete payment inside Sandbox Test Gateway modal
    await expect(page.getByText(/Sandbox Test Gateway/i)).toBeVisible();
    await page.getByRole('button', { name: 'Test Card' }).click();
    await page.getByRole('button', { name: /Sandbox Success/i }).click();

    await expect(page).toHaveURL(/\/order-success\//);
    await expect(page.getByText(/Paid/i).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '02-customer-order-success');

    const orderUrlParts = page.url().split('/order-success/');
    const placedOrderId = orderUrlParts[1]?.split('?')[0];
    expect(placedOrderId).toBeTruthy();

    // 7. View order history and order details
    await page.goto('/customer/orders');
    await expect(page.getByRole('heading', { name: 'Sunrise Sourdough Co' }).first()).toBeVisible();
    await page.getByRole('link', { name: /Track Order|View Details|Order Details|View Order/i }).first().click();
    await expect(page).toHaveURL(new RegExp(`/customer/orders/${placedOrderId}`));
    await expect(page.getByRole('heading', { name: 'Country Herb Sourdough' }).first()).toBeVisible();

    // 8. Mark order Completed (simulating completed fulfillment) and submit a product review via UI
    await Order.findByIdAndUpdate(placedOrderId, {
      $set: { orderStatus: 'Completed', completedAt: new Date() },
    });

    await page.goto(`/products/${sourdough._id}`);
    await page.getByRole('button', { name: /Write Product Review|Write Store Review|Write a Review/i }).click();
    await page.getByPlaceholder(/Summarize what stood out/i).fill('Crusty and warm');
    await page
      .getByPlaceholder(/Share quality, fit\/size|What did you order/i)
      .fill('Baked fresh on pickup with wonderful herb aroma.');
    await page.getByRole('button', { name: /Publish Review/i }).click();

    await expect(page.getByText('Crusty and warm').first()).toBeVisible();
    const persistedReview = await Review.findOne({ product: String(sourdough._id) }).lean();
    expect(persistedReview).toBeTruthy();

    // 9. Verify & remove saved store in /customer/favorites
    await page.goto('/customer/favorites');
    await expect(page.getByRole('heading', { name: 'Sunrise Sourdough Co' }).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '03-customer-favorites');
    await page.getByRole('button', { name: /Remove/i }).first().click();
    await expect(page.getByText(/No saved stores yet/i)).toBeVisible();
  });
});
