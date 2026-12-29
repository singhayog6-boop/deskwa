import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const APP_SECRET = 'mock_app_secret';
let pinCookie = '';

async function ensureSetup(request) {
  const boot = await request.get('/api/bootstrap');
  if ((await boot.json()).appMode === 'setup') {
    await request.post('/api/setup/complete', {
      data: {
        businessName: 'Prompt 3 Business',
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

test.describe.serial('Prompt 3 lock screen, export and warnings', () => {
  test('lock screen gates the UI and CSV export works after unlock', async ({ page, request }) => {
    await ensureSetup(request);
    await request.post('/api/contacts', {
      data: { phone: '+91 98700 00003', name: 'Export Buyer', tags: 'Customer' },
    });
    const pinRes = await request.post('/api/auth/pin', { data: { newPin: '4321' } });
    expect(pinRes.ok()).toBeTruthy();
    pinCookie = String(pinRes.headers()['set-cookie'] || '').split(';')[0];
    await page.context().clearCookies();

    await page.goto('/');
    await expect(page.getByText('DeskWA is locked')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Home Overview' })).toHaveCount(0);
    await expect(page.getByText('Export Buyer')).toHaveCount(0);

    await page.getByPlaceholder('••••').fill('0000');
    await page.getByRole('button', { name: 'Unlock Dashboard' }).click();
    await expect(page.getByText(/Incorrect Admin PIN/)).toBeVisible();

    await page.getByPlaceholder('••••').fill('4321');
    await page.getByRole('button', { name: 'Unlock Dashboard' }).click();
    await expect(page.getByRole('heading', { name: 'Home Overview' })).toBeVisible();

    if (await page.getByRole('button', { name: 'Open navigation' }).isVisible()) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
    }
    await page.locator('nav:visible button', { hasText: 'Contacts' }).click();
    await expect(page.getByText('Export Buyer')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('deskwa-contacts.csv');
  });

  test('remove PIN to leave shared e2e server unlocked for other specs', async ({ request }) => {
    const remove = await request.post('/api/auth/pin', {
      data: { remove: true },
      headers: pinCookie ? { Cookie: pinCookie } : {},
    });
    expect(remove.ok()).toBeTruthy();
  });

  test('Settings warns clearly when no Meta App Secret is configured', async ({ page, request }) => {
    test.skip(test.info().project.name !== 'desktop', 'desktop only');
    await ensureSetup(request);
    const dbPath = path.join(fs.readFileSync(path.join(os.tmpdir(), 'deskwa-e2e-datadir.txt'), 'utf8').trim(), 'app.db');
    const db = new Database(dbPath);
    db.prepare("UPDATE settings SET value = '' WHERE key = 'meta_app_secret'").run();
    db.close();

    await page.goto('/');
    if (await page.getByRole('button', { name: 'Open navigation' }).isVisible()) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
    }
    await page.locator('nav:visible button', { hasText: 'Settings' }).click();
    await expect(page.getByText(/No Meta App Secret set: incoming webhook events will be rejected/)).toBeVisible();

    const db2 = new Database(dbPath);
    db2.prepare('UPDATE settings SET value = ? WHERE key = ?').run(APP_SECRET, 'meta_app_secret');
    db2.close();
  });
});
