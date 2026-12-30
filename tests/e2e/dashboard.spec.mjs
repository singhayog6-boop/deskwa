import { test, expect } from '@playwright/test';
import { createHmac } from 'node:crypto';

const APP_SECRET = 'mock_app_secret';

function signedInbound(id, phone, name, body) {
  const raw = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: phone, profile: { name } }],
      messages: [{ id, from: phone, type: 'text', text: { body } }],
    } }] }],
  });
  const sig = 'sha256=' + createHmac('sha256', APP_SECRET).update(raw).digest('hex');
  return {
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
    data: raw,
  };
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

test.describe.serial('DeskWA UI', () => {
  test('setup wizard connects mocked Meta credentials', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    // Wait for initial bootstrap to finish (loading state first, then setup or dashboard)
    await expect(
      page.getByText('Meta Cloud API Setup').or(page.getByRole('heading', { name: 'Home Overview' }))
    ).toBeVisible({ timeout: 15000 });
    const setupVisible = await page.getByText('Meta Cloud API Setup').isVisible();
    if (setupVisible) {
      await page.getByPlaceholder('e.g., Your Business Name').fill('UI Test Business');
      await page.getByPlaceholder('e.g., 109482716253411').fill('mock_phone_id');
      await page.getByPlaceholder('e.g., 102938475619283').fill('mock_waba_id');
      await page.getByPlaceholder('Paste your System User permanent token').fill('mock_token');
      await page.getByPlaceholder('From Meta App > Settings > Basic > App Secret').fill(APP_SECRET);
      await expect(page.getByPlaceholder('e.g., 109482716253411')).toHaveValue('mock_phone_id');
      await expect(page.getByPlaceholder('e.g., 102938475619283')).toHaveValue('mock_waba_id');
      await expect(page.getByPlaceholder('Paste your System User permanent token')).toHaveValue('mock_token');
      await expect(page.getByPlaceholder('From Meta App > Settings > Basic > App Secret')).toHaveValue(APP_SECRET);
      await page.getByRole('button', { name: 'Save & Launch Dashboard' }).click();
    }
    await expect(page.getByRole('heading', { name: 'Home Overview' })).toBeVisible({ timeout: 15000 });
    expect(errors).toEqual([]);
  });

  test('inbox drafts stay scoped to the selected conversation', async ({ page, request }) => {
    const isMobile = test.info().project.name === 'mobile';
    const suffix = isMobile ? 'M' : 'D';
    const phone1 = isMobile ? '919810000002' : '919810000001';
    const phone2 = isMobile ? '919820000002' : '919820000001';
    const name1 = `Asha${suffix}`;
    const name2 = `Bala${suffix}`;

    const boot = await request.get('/api/bootstrap');
    if ((await boot.json()).appMode === 'setup') {
      await request.post('/api/setup/complete', {
        data: {
          businessName: 'UI Test Business',
          phoneNumberId: 'mock_phone_id',
          wabaId: 'mock_waba_id',
          accessToken: 'mock_token',
          appSecret: APP_SECRET,
          verifyToken: 'mock_verify_token',
        },
      });
    }
    await request.put('/api/settings/connection', { data: { metaAppSecret: APP_SECRET } });
    for (const [phone, name] of [[phone1, name1], [phone2, name2]]) {
      const contact = await request.post('/api/contacts', {
        data: { phone: `+91 ${phone.slice(2, 7)} ${phone.slice(7)}`, name, tags: 'Customer' },
      });
      expect(contact.ok() || contact.status() === 409).toBeTruthy();
      // Signed webhook opens the 24-hour service window for the text composer
      const inbound = await request.post('/webhook', signedInbound(`wamid.e2e_${name}`, phone, name, 'Hello'));
      expect(inbound.ok()).toBeTruthy();
    }

    await page.goto('/');
    await openTab(page, 'Inbox');
    await expect(page.getByText('Live Inbox')).toBeVisible();

    const composer = page.getByPlaceholder('Type a reply (auto-pauses AI for 2 hours)...');
    const back = page.getByRole('button', { name: 'Back to conversations' });
    const selectContact = async (name) => {
      if (isMobile) {
        await expect(back).toBeVisible();
        await back.click();
        await expect(back).toHaveCount(0);
      }
      await page.locator('button:visible', { hasText: name }).first().click();
    };

    await test.step('first contact draft', async () => {
      await selectContact(name1);
      await expect(composer).toBeVisible();
      await composer.fill('Draft for first');
    });
    await test.step('second contact draft', async () => {
      await selectContact(name2);
      await expect(composer).toBeVisible();
      await expect(composer).toHaveValue('');
      await composer.fill('Draft for second');
    });
    await test.step('return to first contact draft', async () => {
      await selectContact(name1);
      await expect(composer).toHaveValue('Draft for first');
    });
  });

  test('main tabs render without page errors', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/');
    for (const tab of ['Contacts', 'Templates', 'Broadcast', 'Automation', 'Settings', 'Home']) {
      await openTab(page, tab);
    }
    await expect(page.getByRole('heading', { name: 'Home Overview' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
