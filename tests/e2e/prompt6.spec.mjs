import { test, expect } from '@playwright/test';

const APP_SECRET = 'mock_app_secret';

async function ensureSetup(request) {
  const boot = await request.get('/api/bootstrap');
  if ((await boot.json()).appMode === 'setup') {
    await request.post('/api/setup/complete', {
      data: {
        businessName: 'Prompt 6 Business',
        phoneNumberId: 'mock_phone_id',
        wabaId: 'mock_waba_id',
        accessToken: 'mock_token',
        appSecret: APP_SECRET,
        verifyToken: 'mock_verify_token',
      },
    });
  }
  await request.put('/api/settings/connection', { data: { metaAppSecret: APP_SECRET } });
}

async function openTab(page, tab) {
  const mobileMenu = page.getByRole('button', { name: 'Open navigation' });
  const navButton = page.locator('nav:visible button', { hasText: tab }).first();
  // Wait for shell bootstrap to render before checking visibility
  await expect(mobileMenu.or(navButton)).toBeVisible({ timeout: 15000 });
  if (await mobileMenu.isVisible()) await mobileMenu.click();
  await expect(navButton).toBeVisible({ timeout: 10000 });
  await navButton.click();
}

test.describe.serial('Prompt 6 UI checks', () => {
  test('template composer clears message text after submit', async ({ page, request }) => {
    await ensureSetup(request);
    await page.goto('/');
    await openTab(page, 'Templates');
    await page.getByPlaceholder('e.g., Order Ready Update').fill('Prompt6 Cleared Tpl');
    const msg = page.getByPlaceholder('Write your customer message in plain English or Hindi...');
    await msg.fill('Hello {{name}}, your order {{order_id}} is ready today.');
    await page.getByRole('button', { name: 'Submit to Meta' }).click();
    await expect(page.getByText('Prompt6 Cleared Tpl', { exact: true }).first()).toBeVisible();
    await expect(msg).toHaveValue('');
  });

  test('rate inputs can be cleared and retyped', async ({ page, request }) => {
    await ensureSetup(request);
    await page.goto('/');
    await openTab(page, 'Settings');
    await page.getByRole('button', { name: 'Rate Card & Budget' }).click();
    const baseRate = page.locator('input[type="number"][step="0.0001"]').first();
    await baseRate.fill('');
    await expect(baseRate).toHaveValue('');
    await baseRate.fill('0.1200');
    await expect(baseRate).toHaveValue('0.1200');
  });

  test('background polling does not repeat error toasts', async ({ page, request }) => {
    await ensureSetup(request);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Home Overview' })).toBeVisible();
    await page.route('**/api/bootstrap', (route) => route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Temporary outage' }),
    }));
    await page.waitForTimeout(7000);
    const toasts = await page.locator('[data-testid="toast"], [role="status"]').count();
    expect(toasts).toBe(0);
    await page.unroute('**/api/bootstrap');
  });

  test('mobile Inbox shows list then chat with a Back button', async ({ page, request }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile only');
    await ensureSetup(request);
    await request.post('/api/contacts', {
      data: { phone: '+91 98760 00066', name: 'Mobile Buyer', tags: 'Customer' },
    });
    await page.goto('/');
    await openTab(page, 'Inbox');
    const back = page.getByRole('button', { name: 'Back to conversations' });
    const contactButton = page.locator('button:visible', { hasText: 'Mobile Buyer' }).first();

    // Mobile may auto-select the first contact (chat view) or show the list.
    await expect(contactButton.or(back)).toBeVisible({ timeout: 15000 });
    if (await back.isVisible()) {
      await back.click();
    }
    await expect(contactButton).toBeVisible({ timeout: 15000 });
    await contactButton.click();
    await expect(page.getByRole('heading', { name: 'Mobile Buyer' })).toBeVisible({ timeout: 10000 });
    await expect(back).toBeVisible();
    await back.click();
    await expect(back).toBeHidden({ timeout: 10000 });
    await expect(contactButton).toBeVisible();
  });
});
