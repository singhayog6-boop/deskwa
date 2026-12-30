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

async function ensureSetup(request) {
  const boot = await request.get('/api/bootstrap');
  if ((await boot.json()).appMode === 'setup') {
    await request.post('/api/setup/complete', {
      data: {
        businessName: 'Prompt 2 Business',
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

test.describe.serial('Prompt 2 safeguards', () => {
  test('A: slow or failed thread load never exposes another contact send composer', async ({ page, request }) => {
    await ensureSetup(request);
    const isMobile = test.info().project.name === 'mobile';
    const suffix = isMobile ? 'PM' : 'PD';
    const phone1 = isMobile ? '919830000002' : '919830000001';
    const phone2 = isMobile ? '919840000002' : '919840000001';
    const name1 = `Asha${suffix}`;
    const name2 = `Bala${suffix}`;

    for (const [phone, name] of [[phone1, name1], [phone2, name2]]) {
      const c = await request.post('/api/contacts', {
        data: { phone: `+91 ${phone.slice(2, 7)} ${phone.slice(7)}`, name, tags: 'Prompt2' },
      });
      expect(c.ok() || c.status() === 409).toBeTruthy();
      const inbound = await request.post('/webhook', signedInbound(`wamid.p2_${name}`, phone, name, 'Hello'));
      expect(inbound.ok()).toBeTruthy();
    }

    await page.goto('/');
    await openTab(page, 'Inbox');
    const composer = page.getByPlaceholder('Type a reply (auto-pauses AI for 2 hours)...');
    const back = page.getByRole('button', { name: 'Back to conversations' });
    const selectContact = async (name) => {
      if (isMobile) {
        if (await back.isVisible()) await back.click();
      }
      await page.locator('button:visible', { hasText: name }).first().click();
    };

    // Wait until contacts list has loaded before deciding whether mobile auto-selected a contact
    await expect(page.locator('button', { hasText: name1 })).toHaveCount(1);
    if (isMobile && await back.isVisible()) {
      await back.click();
      await expect(back).toHaveCount(0);
    }
    await selectContact(name1);
    await expect(composer).toBeVisible();
    await composer.fill('Only for first contact');

    // Delay loading the second thread; the send composer must not remain visible for the wrong thread
    let releaseDelay;
    const gate = new Promise((r) => { releaseDelay = r; });
    await page.route('**/api/inbox/*/messages', async (route) => {
      const isSecond = route.request().url().includes(phone2);
      if (isSecond && !route.request().url().includes(phone1)) {
        await gate;
      }
      await route.continue();
    });

    await selectContact(name2);
    await expect(composer).toHaveCount(0, { timeout: 1000 });
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    releaseDelay();
    await expect(composer).toBeVisible();
    await expect(composer).toHaveValue('');
    await expect(page.getByRole('heading', { name: name2 })).toBeVisible();

    // Failed load must clear the stale thread so no send can target a non-displayed contact
    await page.unroute('**/api/inbox/*/messages');
    await page.route(`**/api/inbox/${phone1}/messages`, (route) => route.abort('failed'));
    if (isMobile) {
      await expect(back).toBeVisible();
      await back.click();
      await expect(back).toHaveCount(0);
    }
    await page.locator('button:visible', { hasText: name1 }).first().click();
    await expect(composer).toHaveCount(0, { timeout: 1000 });
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: name2 })).toHaveCount(0);
  });

  test('B: tag broadcast requires variable mapping and inbox template send requires all variables', async ({ page, request }) => {
    await ensureSetup(request);
    const created = await request.post('/api/templates', {
      data: {
        displayName: 'Prompt2 Mapping Tpl',
        displayText: 'Hello {{Name}}, your ticket {{Ticket}} is ready.',
        category: 'utility',
        language: 'en_US',
      },
    });
    expect(created.ok()).toBeTruthy();

    await page.goto('/');
    await openTab(page, 'Broadcast');
    const csvArea = page.getByPlaceholder('Name,Phone,Order No.,Amount,Date\nCustomer Name,98XXXXXXXX,ORD-001,500,DD MMM');
    await csvArea.fill('Phone,Name,Ticket\n919000000031,CSV Good,TKT-1\n919000000032,CSV Missing,\n');
    await page.getByRole('button', { name: 'Review Cost & Send' }).click();
    await expect(page.getByText('Rows skipped (missing required values)')).toBeVisible();
    await expect(page.getByText(/missing Ticket/)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    await page.getByRole('button', { name: 'Select by Tag' }).click();
    const reviewBtn = page.getByRole('button', { name: 'Review Cost & Send' });
    await expect(reviewBtn).toBeDisabled();
    await expect(page.getByText('Template Field: Ticket')).toBeVisible();

    // Inbox template send must be blocked until every variable is filled
    const c = await request.post('/api/contacts', {
      data: { phone: '+91 98500 00009', name: 'Expired Window Contact', tags: 'Prompt2' },
    });
    expect(c.ok() || c.status() === 409).toBeTruthy();
    await openTab(page, 'Inbox');
    const backBtn = page.getByRole('button', { name: 'Back to conversations' });
    const contactBtn = page.locator('button:visible', { hasText: 'Expired Window Contact' }).first();
    await expect(backBtn.or(contactBtn).first()).toBeVisible({ timeout: 5000 });
    if (await backBtn.isVisible()) {
      await backBtn.click();
      await expect(backBtn).toHaveCount(0);
    }
    await contactBtn.click();
    const tplSelect = page.locator('select').filter({ has: page.locator('option', { hasText: 'Choose an Approved Template...' }) });
    const optionValue = await tplSelect.locator('option', { hasText: 'Prompt2 Mapping Tpl' }).first().getAttribute('value');
    await tplSelect.selectOption(optionValue);
    await expect(page.getByRole('button', { name: 'Send Template' })).toBeDisabled();
  });
});
