import { test, expect } from '@playwright/test';

const APP_SECRET = 'mock_app_secret';

async function ensureSetup(request) {
  const boot = await request.get('/api/bootstrap');
  if ((await boot.json()).appMode === 'setup') {
    await request.post('/api/setup/complete', {
      data: {
        businessName: 'Prompt 4 Business',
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

test.describe.serial('Prompt 4 model override, auth templates removed, provider errors', () => {
  test('Automation shows current default model, allows override, and displays real provider error', async ({ page, request }) => {
    await ensureSetup(request);
    await page.goto('/');
    await openTab(page, 'Automation');

    const modelInput = page.locator('input[placeholder="gemini-3.8-flash"]');
    await expect(page.getByText(/default: gemini-3.8-flash/)).toBeVisible();
    await modelInput.fill('custom-gemini-model');
    await page.getByRole('button', { name: 'Save AI Settings' }).click();
    await expect(page.getByText(/custom override/)).toBeVisible();

    await page.reload();
    await openTab(page, 'Automation');
    await expect(page.locator('input[placeholder="gemini-3.8-flash"]')).toHaveValue('custom-gemini-model');

    await page.route('**/api/automation/ai/test', (route) => route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Provider rejected: quota exhausted for this key' }),
    }));
    await page.getByPlaceholder('Type a sample customer question to test...').fill('hello');
    await page.getByRole('button', { name: 'Test Reply' }).click();
    await expect(page.getByText('Provider rejected: quota exhausted for this key')).toBeVisible();

    await page.unroute('**/api/automation/ai/test');
    await page.locator('input[placeholder="gemini-3.8-flash"]').fill('');
    await page.getByRole('button', { name: 'Save AI Settings' }).click();
  });

  test('Templates composer offers only Marketing and Utility', async ({ page, request }) => {
    await ensureSetup(request);
    await page.goto('/');
    await openTab(page, 'Templates');
    await expect(page.getByRole('button', { name: 'Marketing', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Utility', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Authentication', exact: true })).toHaveCount(0);
  });
});
