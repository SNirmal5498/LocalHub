import { expect, test } from '@playwright/test';
import { Business, Product, Service } from '../../server/db/db.js';
import {
  captureMilestoneScreenshot,
  disconnectE2eDb,
  nextE2eId,
  resetE2eDb,
  seedE2eCategory,
  seedE2eOrder,
  seedE2eUser,
} from './helpers/e2eDb.js';

test.describe('Business Owner End-to-End Journey', () => {
  test.beforeEach(async () => {
    await resetE2eDb();
  });

  test.afterAll(async () => {
    await disconnectE2eDb();
  });

  test('completes merchant registration, login, store creation & profile edit, product/service CRUD, offer management, order fulfillment, customer chat, and analytics', async ({
    page,
  }) => {
    const category = await seedE2eCategory('Specialty Coffee & Roastery');
    const customer = await seedE2eUser({
      name: 'Rohan Mehta',
      email: `rohan_${nextE2eId()}@e2e.localhub.test`,
      role: 'customer',
    });

    const ownerEmail = `kabir_${nextE2eId()}@e2e.localhub.test`;
    const ownerPass = 'MerchantPass123!';

    // 1. Business owner registration via /business/register
    await page.goto('/business/register');
    await page.locator('#reg-full-name').fill('Kabir Roastery Owner');
    await page.locator('#reg-email').fill(ownerEmail);
    await page.locator('#reg-phone').fill('+919822001122');
    await page.locator('#reg-password').fill(ownerPass);
    await page.locator('input[name="confirmPassword"]').fill(ownerPass);
    await page.locator('#reg-accept-policies').check();
    await page
      .getByRole('button', { name: /Register as Merchant & Setup Store/i })
      .click();

    await expect(page).toHaveURL(/\/business\/new|\/merchant\/apply|\/business/);
    await expect(page.getByRole('heading', { name: /1\. Business Identity/i })).toBeVisible();

    // Log out and log back in as merchant via /login
    await page.getByRole('button', { name: 'User account menu' }).click();
    const signOutBtn = page.getByRole('button', { name: /Sign Out/i });
    await signOutBtn.waitFor({ state: 'visible' });
    await signOutBtn.click();
    await expect(page.getByRole('link', { name: /^Sign In$/i })).toBeVisible();

    await page.goto('/login');
    await page.locator('input[type="email"]').fill(ownerEmail);
    await page.locator('input[type="password"]').fill(ownerPass);
    await page.getByRole('button', { name: /Sign In/i }).click();
    await expect(page).toHaveURL(/\/business|\/merchant/);

    // 2. Create Business Profile Application on /business/new
    await page.goto('/business/new');
    await page.getByPlaceholder('e.g. Modern Craft Bakery').fill('Roast & Grind Collective');
    await page.locator('select').first().selectOption(category.name);
    await page.getByPlaceholder('e.g. Handcrafted sourdough breads and morning pastries').fill(
      'Single-origin micro-lot roastery'
    );
    await page.getByPlaceholder('+1 (555) 123-4567').fill('+919822001122');
    await page.getByPlaceholder('store@domain.com').fill('hello@roastgrind.localhub.test');
    await page.getByPlaceholder('e.g. 742 Evergreen Terrace').fill('18 MG Road');
    await page.getByPlaceholder('e.g. Coimbatore').fill('Pune');
    await page.getByPlaceholder('e.g. Tamil Nadu').fill('Maharashtra');
    await page.getByPlaceholder('e.g. 641 001').fill('411001');

    await page.getByRole('button', { name: /Submit Merchant Application/i }).click();
    await expect(page).toHaveURL(/\/merchant\/status|\/business\/status/);

    // Activate business (admin moderation UI is separately tested in admin-workflow.spec.ts)
    const createdStore = await Business.findOneAndUpdate(
      { name: 'Roast & Grind Collective' },
      { $set: { status: 'active' } },
      { returnDocument: 'after' }
    ).lean();
    expect(createdStore).toBeTruthy();

    // 3. Edit Business Profile & verify updated tagline reflects on public storefront
    await page.goto('/business/profile');
    await expect(
      page.getByRole('heading', { name: /Store Profile & Information/i })
    ).toBeVisible();
    const taglineInput = page.locator('input[value*="Single-origin"]');
    await taglineInput.fill('Award-winning single-origin espresso bar');
    await page.getByRole('button', { name: /Save Profile Changes/i }).click();
    await expect(page.getByText(/updated|saved/i).first()).toBeVisible();

    await page.goto(`/store/${createdStore!.slug}`);
    await expect(page.getByText('Award-winning single-origin espresso bar')).toBeVisible();

    // 4. Product Create, Edit, and Delete on /business/products
    await page.goto('/business/products');
    await page.getByRole('button', { name: /Add Product/i }).click();
    await page.getByPlaceholder('e.g. Organic Nilgiri Filter Coffee').fill('Ethiopia Yirgacheffe Beans');
    await page.getByPlaceholder('e.g. COF-500G').fill('COF-ETH-500G');
    await page.getByPlaceholder('249.00').fill('480');
    await page.getByRole('button', { name: /Publish Product/i }).click();
    await expect(page.getByText('Ethiopia Yirgacheffe Beans').first()).toBeVisible();

    // Edit the newly created product
    await page
      .locator('tr')
      .filter({ hasText: 'Ethiopia Yirgacheffe Beans' })
      .first()
      .getByTitle(/Edit product/i)
      .click();
    await page.getByPlaceholder('249.00').fill('520');
    await page.getByRole('button', { name: /Save Changes/i }).click();
    await expect(page.getByText(/520/).first()).toBeVisible();

    // Create and Delete a temporary product
    await page.getByRole('button', { name: /Add Product/i }).click();
    await page.getByPlaceholder('e.g. Organic Nilgiri Filter Coffee').fill('Temporary Tasting Pack');
    await page.getByPlaceholder('e.g. COF-500G').fill('COF-TMP-100G');
    await page.getByPlaceholder('249.00').fill('150');
    await page.getByRole('button', { name: /Publish Product/i }).click();
    await expect(page.getByText('Temporary Tasting Pack').first()).toBeVisible();

    await page
      .locator('tr')
      .filter({ hasText: 'Temporary Tasting Pack' })
      .first()
      .getByTitle(/Delete/i)
      .click();
    await page.getByRole('button', { name: /Confirm Delete/i }).click();
    await expect(page.getByText('Temporary Tasting Pack')).toHaveCount(0);

    // 5. Service Create, Edit, and Delete on /business/services
    await page.goto('/business/services');
    await page.getByRole('button', { name: /Add Service/i }).first().click();
    await page.getByPlaceholder(/OLED Screen Replacement/i).fill('Espresso Machine Calibration');
    await page.getByPlaceholder('129.00').fill('650');
    await page.getByPlaceholder('45 mins').fill('60 mins');
    await page.locator('form').getByRole('button', { name: /^Add Service$/i }).click();
    await expect(page.getByText('Espresso Machine Calibration').first()).toBeVisible();

    // Edit service
    const serviceCard = page
      .locator('div')
      .filter({ hasText: 'Espresso Machine Calibration' })
      .filter({ has: page.locator('button') })
      .last();
    await serviceCard.locator('button').first().click();
    await page.getByPlaceholder('129.00').fill('700');
    await page.getByRole('button', { name: /Update Service/i }).click();
    await expect(page.getByText(/700/).first()).toBeVisible();

    // Delete temporary service
    await page.getByRole('button', { name: /Add Service/i }).first().click();
    await page.getByPlaceholder(/OLED Screen Replacement/i).fill('Disposable Filter Clean');
    await page.getByPlaceholder('129.00').fill('199');
    await page.locator('form').getByRole('button', { name: /^Add Service$/i }).click();
    await expect(page.getByText('Disposable Filter Clean').first()).toBeVisible();

    const tempSrvDoc = await Service.findOne({ name: 'Disposable Filter Clean' }).lean();
    expect(tempSrvDoc).toBeTruthy();
    const tempServiceCard = page
      .locator('div')
      .filter({ hasText: 'Disposable Filter Clean' })
      .filter({ has: page.locator('button') })
      .last();
    await tempServiceCard.locator('button').nth(1).click();
    await expect(page.getByText('Disposable Filter Clean')).toHaveCount(0);

    // 6. Offer Management on /business/offers
    await page.goto('/business/offers');
    await page.getByRole('button', { name: /Create Offer \/ Coupon|\+ Create First Offer/i }).first().click();
    await page.getByPlaceholder(/Weekend Bakery Special/i).fill('Morning Roast 15% Off');
    await page.getByPlaceholder('e.g. SAVE10').fill('ROAST15');
    await page.locator('input[type="number"][min="0.01"]').fill('15');
    await page.getByRole('button', { name: /Save Campaign/i }).click();
    await expect(page.getByText('ROAST15').first()).toBeVisible();
    await expect(page.getByText('Morning Roast 15% Off').first()).toBeVisible();

    // 7. Incoming Order Management, Status Updates, and Customer Communication
    const mainProduct = await Product.findOne({ name: 'Ethiopia Yirgacheffe Beans' }).lean();
    expect(mainProduct).toBeTruthy();

    const incomingOrder = await seedE2eOrder({
      customerId: String(customer.user._id),
      customerName: customer.user.name,
      customerEmail: customer.user.email,
      businessId: String(createdStore!._id),
      businessName: createdStore!.name,
      productId: String(mainProduct!._id),
      productName: mainProduct!.name,
      unitPrice: 520,
      quantity: 2,
      orderStatus: 'Pending',
      paymentMethod: 'online',
      paymentStatus: 'paid',
      deliveryType: 'delivery',
    });

    await page.goto('/business/orders');
    await expect(page.getByText(`#${incomingOrder.orderNumber}`).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '04-merchant-orders');

    await page.getByRole('button', { name: 'Accept Order' }).click();
    await expect(page.getByRole('button', { name: 'Start Preparing' })).toBeVisible();

    await page.getByRole('button', { name: 'Start Preparing' }).click();
    await expect(page.getByRole('button', { name: 'Mark Ready for Dispatch' })).toBeVisible();

    // Open Order Detail modal and message customer directly
    await page.getByRole('button', { name: /View Full Details & Timeline/i }).click();
    const chatBox = page.getByPlaceholder(new RegExp(`Order #${incomingOrder.orderNumber}`));
    await expect(chatBox).toBeVisible();
    await chatBox.fill('Freshly roasted and packed for dispatch!');
    await page.getByRole('button', { name: /^Send$/i }).click();
    await expect(
      page.locator('p').filter({ hasText: 'Freshly roasted and packed for dispatch!' }).first()
    ).toBeVisible();
    await page.keyboard.press('Escape').catch(() => {});
    // Close modal via close button if still visible
    const closeBtn = page.locator('button').filter({ has: page.locator('svg') }).first();
    if (await chatBox.isVisible().catch(() => false)) {
      await closeBtn.click().catch(() => {});
    }

    await page.goto('/business/orders');
    await page.getByRole('button', { name: 'Mark Ready for Dispatch' }).click();
    await expect(page.getByRole('button', { name: 'Dispatch Out for Delivery' })).toBeVisible();
    await page.getByRole('button', { name: 'Dispatch Out for Delivery' }).click();
    await expect(page.getByRole('button', { name: 'Confirm Delivery Completed' })).toBeVisible();
    await page.getByRole('button', { name: 'Confirm Delivery Completed' }).click();
    await page.getByRole('button', { name: /Yes, Mark Completed/i }).click();
    await expect(page.getByText(/Completed|Delivered/i).first()).toBeVisible();

    // 8. Verify Business Analytics Dashboard displays live revenue & order metrics
    await page.goto('/business/analytics');
    await expect(page.getByText(/1,040|1040/).first()).toBeVisible();
    await captureMilestoneScreenshot(page, '05-merchant-analytics');
  });
});
