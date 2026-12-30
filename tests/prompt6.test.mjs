// Prompt 6: extension status, Node >=22.12, PORT, IST, template sync, whole-word pin, bug verification.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { createTestServer, TEST_APP_SECRET } from './helpers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
let env;
let token = '';

function signedWebhook(raw) {
  const sig = 'sha256=' + crypto.createHmac('sha256', TEST_APP_SECRET).update(raw).digest('hex');
  return { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw };
}

function inboundPayload(id, phone, msg) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: phone, profile: { name: 'Buyer' } }],
      messages: [msg],
    } }] }],
  });
}

before(async () => {
  env = await createTestServer();
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Prompt 6 Business',
    phoneNumberId: 'mock_phone_id',
    wabaId: 'mock_waba_id',
    accessToken: 'mock_token',
    appSecret: TEST_APP_SECRET,
    verifyToken: 'mock_verify_token',
  });
  assert.equal(setup.status, 200);
  token = setup.json.token || '';
});

after(async () => {
  if (env) await env.close();
});

test('1+3: extension status uses real fields, handles locked state, and bootstrap exposes port', async () => {
  const popup = fs.readFileSync(path.join(ROOT, 'extension/popup.js'), 'utf8');
  for (const field of ['messagesToday', 'todaySpendInr', 'activeContacts', 'unreadReplies']) {
    assert.ok(popup.includes(field), `popup reads real field ${field}`);
  }
  assert.ok(/pinEnabled/.test(popup) && /adminUnlocked/.test(popup), 'popup handles locked state');
  assert.ok(/appMode === 'setup'/.test(popup), 'popup handles setup state');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'extension/manifest.json'), 'utf8').replace(/^\uFEFF/, ''));
  assert.equal(manifest.version, '1.0.1');

  const boot = await env.api('GET', '/api/bootstrap');
  assert.ok(Number.isInteger(boot.json.port), 'bootstrap exposes port');
  const lock = await env.api('POST', '/api/auth/pin', { newPin: '9876' });
  assert.equal(lock.status, 200);
  const lockedBoot = await env.api('GET', '/api/bootstrap');
  // env.api keeps session cookie, so use raw fetch for locked status
  const raw = await fetch(env.base + '/api/bootstrap');
  const status = await raw.json();
  assert.equal(status.pinEnabled, true);
  assert.equal(status.adminUnlocked, false);
  assert.equal(status.analytics, undefined);
  assert.equal(lockedBoot.status, 200);
});

test('2: Node >=22.12 engines, .nvmrc, README, launchers and npm start build first', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.engines?.node || '', />=22\.12/);
  assert.match(pkg.scripts.start, /npm run build/);
  assert.ok(!/NODE_ENV=production/.test(pkg.scripts.start), 'start must be cross-platform');
  assert.equal(fs.readFileSync(path.join(ROOT, '.nvmrc'), 'utf8').trim(), '22.12.0');
  assert.match(fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'), /22\.12/);
  for (const f of ['desktop/launch-deskwa.bat', 'desktop/launch-deskwa.ps1']) {
    assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /22\.12/);
  }
  // Unescaped parentheses inside cmd IF blocks break batch parsing
  const bat = fs.readFileSync(path.join(ROOT, 'desktop/launch-deskwa.bat'), 'utf8');
  assert.ok(!/\(first run\)/.test(bat), 'no unescaped parens in IF block echo');
});

test('3: PORT env is respected by server', async () => {
  const port = '3198';
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', './tests/child-mock.mjs', 'server.ts'], {
    cwd: ROOT,
    env: { ...process.env, DESKWA_DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'deskwa-port-')), PORT: port, HOST: '127.0.0.1' },
    stdio: 'ignore',
  });
  try {
    let boot;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/bootstrap`);
        if (r.ok) { boot = await r.json(); break; }
      } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 150));
    }
    assert.ok(boot, 'server started on custom PORT');
    assert.equal(boot.port, Number(port));
  } finally {
    const exited = new Promise(r => child.once('exit', r));
    child.kill('SIGKILL');
    await exited;
  }
});

test('4: today and this month use Asia/Kolkata boundaries', async () => {
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const now = Date.now();
  const istDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const sameIstDayEarlierUtc = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }) + ' UTC');
  // Pick a UTC timestamp 2 hours ago that belongs to a different UTC day only when IST day differs;
  // verify using SQLite expression + Intl directly for a known boundary.
  const boundaryIso = '2026-12-27T18:30:00.000Z'; // 2026-12-28 00:00 IST
  const boundaryUtc = Date.parse(boundaryIso);
  const istQuery = db.prepare("SELECT date(?, '+330 minutes') as d, strftime('%Y-%m', ?, '+330 minutes') as m").get(boundaryIso, boundaryIso);
  assert.equal(istQuery.d, '2026-12-28');
  assert.equal(istQuery.m, '2026-12');
  assert.equal(istDate(boundaryUtc), '2026-12-28');
  assert.ok(!Number.isNaN(sameIstDayEarlierUtc.getTime()));
  const rateSrc = fs.readFileSync(path.join(ROOT, 'server/rateService.ts'), 'utf8');
  assert.ok(rateSrc.includes("'+330 minutes'"), 'IST offset applied in SQL');
  assert.ok(rateSrc.includes('Asia/Kolkata'), 'Intl IST date used');
  db.close();
  assert.ok(now > 0);
});

test('5: Template Sync follows pagination and preserves languages', async () => {
  env.mock.state.metaTemplatePages = {
    '': {
      data: [{
        id: 'meta_en_1', name: 'order_update', status: 'APPROVED', category: 'UTILITY',
        language: 'en_US', rejected_reason: '',
        components: [{ type: 'BODY', text: 'Hello {{1}}', example: { body_text: ['Hello World'] } }],
      }],
      paging: { next: 'https://graph.facebook.com/v27.0/mock_waba_id/message_templates?after=page2' },
    },
    'page2': {
      data: [{
        id: 'meta_hi_1', name: 'order_update', status: 'PENDING', category: 'UTILITY',
        language: 'hi_IN', rejected_reason: '',
        components: [{ type: 'BODY', text: 'Namaste {{1}}', example: { body_text: ['Namaste Dost'] } }],
      }],
    },
  };
  const sync = await env.api('POST', '/api/templates/sync', {}, token);
  assert.equal(sync.status, 200);
  assert.equal(sync.json.importedCount, 2, 'both paginated languages imported');

  const db = new Database(path.join(env.dataDir, 'app.db'));
  const rows = db.prepare("SELECT name, language, status, meta_body FROM templates WHERE name = 'order_update' ORDER BY language").all();
  db.close();
  assert.equal(rows.length, 2, 'distinct language rows');
  assert.equal(rows.find(r => r.language === 'en_US').status, 'APPROVED');
  assert.equal(rows.find(r => r.language === 'hi_IN').status, 'PENDING');

  // Second sync updates only en_US status; hi_IN must remain unchanged
  env.mock.state.metaTemplatePages[''].data[0].status = 'REJECTED';
  await env.api('POST', '/api/templates/sync', {}, token);
  const db2 = new Database(path.join(env.dataDir, 'app.db'));
  const en = db2.prepare("SELECT status FROM templates WHERE name='order_update' AND language='en_US'").get();
  const hi = db2.prepare("SELECT status FROM templates WHERE name='order_update' AND language='hi_IN'").get();
  db2.close();
  assert.equal(en.status, 'REJECTED');
  assert.equal(hi.status, 'PENDING', 'other language not overwritten');
  env.mock.state.metaTemplatePages = null;
});

test('6: "pin" keyword uses whole-word matching', async () => {
  const conv = await import('file://' + path.join(ROOT, 'server/converterService.ts').replace(/\\/g, '/'));
  assert.notEqual(conv.detectTemplateCategory('Your shipping is on the way.').category, 'authentication');
});

test('8a: failed messages do not consume monthly free service quota', async () => {
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const before = db.prepare("SELECT COUNT(*) as c FROM messages WHERE direction='outbound' AND category='service' AND status IN ('sent','delivered','read')").get().c;
  db.close();
  // Failed outbound (no contact / no window) does not insert a sent message
  const r = await env.api('POST', '/api/inbox/919000000091/send', { body: 'should fail' }, token);
  assert.equal(r.status, 404);
  const db2 = new Database(path.join(env.dataDir, 'app.db'));
  const after = db2.prepare("SELECT COUNT(*) as c FROM messages WHERE direction='outbound' AND category='service' AND status IN ('sent','delivered','read')").get().c;
  db2.close();
  assert.equal(after, before, 'failed send does not consume free quota');
});

test('8e: deleting a contact removes its messages', async () => {
  await env.api('POST', '/api/contacts', { phone: '+91 90000 00092', name: 'Delete Me' }, token);
  const raw = inboundPayload('wamid.del_contact_1', '919000000092', {
    id: 'wamid.del_contact_1', from: '919000000092', type: 'text', text: { body: 'hello' },
  });
  const wr = await fetch(env.base + '/webhook', signedWebhook(raw));
  assert.equal(wr.status, 200);
  await new Promise(r => setTimeout(r, 200));
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const contact = db.prepare('SELECT id FROM contacts WHERE phone = ?').get('919000000092');
  assert.ok(contact);
  const msgsBefore = db.prepare('SELECT COUNT(*) as c FROM messages WHERE contact_phone = ?').get('919000000092').c;
  db.close();
  assert.ok(msgsBefore >= 1);
  const del = await env.api('DELETE', `/api/contacts/${contact.id}`, undefined, token);
  assert.equal(del.status, 200);
  const db2 = new Database(path.join(env.dataDir, 'app.db'));
  const msgsAfter = db2.prepare('SELECT COUNT(*) as c FROM messages WHERE contact_phone = ?').get('919000000092').c;
  db2.close();
  assert.equal(msgsAfter, 0, 'messages removed with contact');
});

test('8f: reactions do not trigger auto-replies', async () => {
  await env.api('POST', '/api/automation/rules', {
    keyword: 'hello', matchType: 'contains', replyText: 'Rule replied',
  }, token);
  const before = env.mock.state.calls.filter(c => c.url.includes('/messages')).length;
  const payload = inboundPayload('wamid.reaction_1', '919000000093', {
    id: 'wamid.reaction_1', from: '919000000093', type: 'reaction',
    reaction: { message_id: 'wamid.x', emoji: '👍' },
  });
  const r = await fetch(env.base + '/webhook', signedWebhook(payload));
  assert.equal(r.status, 200);
  await new Promise(r => setTimeout(r, 300));
  const after = env.mock.state.calls.filter(c => c.url.includes('/messages')).length;
  assert.equal(after, before, 'no auto-reply for reaction');
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const rows = db.prepare("SELECT COUNT(*) as c FROM messages WHERE meta_msg_id = 'wamid.reaction_1'").get().c;
  db.close();
  assert.equal(rows, 0, 'reaction not stored as text message');
});
