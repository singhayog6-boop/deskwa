// Baseline API tests: isolated temp DB, mocked Meta/AI fetch, no real messages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import path from 'path';
import { createTestServer, TEST_APP_SECRET } from './helpers.mjs';

let env;
let db;
let authToken = '';
const PHONE = '919000000001';
const OTHER = '919000000002';

function inboundPayload(id, from, body, name = 'Real Buyer') {
  return {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: from, profile: { name } }],
      messages: [{ id, from, type: 'text', text: { body } }],
    } }] }],
  };
}

before(async () => {
  env = await createTestServer();
  db = new Database(path.join(env.dataDir, 'app.db'));
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Test Business',
    phoneNumberId: 'mock_phone_id',
    wabaId: 'mock_waba_id',
    accessToken: 'mock_token',
    appSecret: TEST_APP_SECRET,
    verifyToken: 'mock_verify_token',
  });
  assert.equal(setup.status, 200);
  authToken = setup.json.token || '';
});

after(async () => {
  if (db) db.close();
  if (env) await env.close();
});

test('setup: live mode and credentials saved', async () => {
  const b = await env.api('GET', '/api/bootstrap');
  assert.equal(b.status, 200);
  assert.equal(b.json.appMode, 'live');
  assert.equal(b.json.hasMetaCredentials, true);
  assert.equal(b.json.businessName, 'Test Business');
  assert.equal(b.json.currencySymbol, '₹');
});

test('webhook verify: GET challenge and POST signature', async () => {
  const qs = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': 'mock_verify_token',
    'hub.challenge': 'challenge_123',
  });
  const ok = await fetch(`${env.base}/webhook?${qs}`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'challenge_123');

  const bad = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.verify_token': 'wrong_token',
    'hub.challenge': 'challenge_123',
  });
  const reject = await fetch(`${env.base}/webhook?${bad}`);
  assert.equal(reject.status, 403);

  const unsigned = await fetch(`${env.base}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entry: [] }),
  });
  assert.equal(unsigned.status, 403);

  const signed = await env.signedWebhook({ entry: [] }, TEST_APP_SECRET);
  assert.equal(signed.status, 200);
});

test('inbound message: saved with unread count', async () => {
  const r = await env.signedWebhook(
    inboundPayload('wamid.inbound_1', PHONE, 'Hello from customer'),
    TEST_APP_SECRET
  );
  assert.equal(r.status, 200);
  // Unread is visible in the contact list before the thread is opened
  const contacts = await env.api('GET', '/api/contacts', undefined, authToken);
  assert.equal(contacts.json.contacts.find((c) => c.phone === PHONE).unread_count, 1);
  // Opening the thread marks it read and shows the saved inbound message
  const thread = await env.api('GET', `/api/inbox/${PHONE}/messages`, undefined, authToken);
  assert.equal(thread.status, 200);
  assert.equal(thread.json.contact.unread_count, 0);
  assert.ok(thread.json.messages.some((m) => m.direction === 'inbound' && m.body === 'Hello from customer'));
});

test('text reply inside 24h window: sends via mocked Graph', async () => {
  const before = env.mock.state.calls.length;
  const r = await env.api('POST', `/api/inbox/${PHONE}/send`, { body: 'Manual reply' }, authToken);
  assert.equal(r.status, 200);
  assert.equal(r.json.status, 'sent');
  assert.ok(env.mock.state.calls.slice(before).some((c) => c.url.includes('graph.facebook.com') && c.method === 'POST'));
  const thread = await env.api('GET', `/api/inbox/${PHONE}/messages`, undefined, authToken);
  assert.ok(thread.json.messages.some((m) => m.direction === 'outbound' && m.body === 'Manual reply' && m.status === 'sent'));
});

test('block text reply outside 24h window', async () => {
  db.prepare('UPDATE contacts SET last_customer_msg_at = ? WHERE phone = ?')
    .run(new Date(Date.now() - 25 * 3600 * 1000).toISOString(), PHONE);
  const r = await env.api('POST', `/api/inbox/${PHONE}/send`, { body: 'Too late' }, authToken);
  assert.equal(r.status, 400);
  assert.match(r.json.error, /24-hour reply window/);
});

test('template create / sync / send', async () => {
  const created = await env.api('POST', '/api/templates', {
    displayName: 'Order Update',
    displayText: 'Hi {{name}}, your order {{order_id}} is ready.',
    category: 'utility',
    language: 'en_US',
  }, authToken);
  assert.equal(created.status, 200);
  assert.equal(created.json.status, 'APPROVED');
  const templateId = created.json.id;

  // Sync imports an existing Meta template into the local database
  env.mock.state.templates = [{
    id: 'meta_existing_tpl_1',
    name: 'meta_existing_tpl',
    status: 'APPROVED',
    category: 'UTILITY',
    language: 'en_US',
    rejected_reason: '',
    components: [{ type: 'BODY', text: 'Hello {{1}} from Meta', example: { body_text: ['Hello World from Meta'] } }],
  }];
  const sync = await env.api('POST', '/api/templates/sync', {}, authToken);
  assert.equal(sync.status, 200);
  assert.equal(sync.json.importedCount, 1);
  const listed = await env.api('GET', '/api/templates', undefined, authToken);
  assert.ok(listed.json.templates.some((t) => t.name === 'meta_existing_tpl' && t.status === 'APPROVED'));

  // Sending an approved template is allowed outside the 24h window
  const sent = await env.api('POST', `/api/inbox/${PHONE}/send`, {
    templateId,
    variableValues: ['Asha', 'ORD-1'],
  }, authToken);
  assert.equal(sent.status, 200);
  assert.equal(sent.json.status, 'sent');
});

test('CSV contact import and export', async () => {
  const csv = `Phone,Name,Tags\n919000000002,Second Buyer,VIP\n919000000002,Duplicate Row,VIP\nbad,Invalid Row,VIP\n`;
  const imported = await env.api('POST', '/api/contacts/import-csv', { csvText: csv, defaultTag: 'Customer' }, authToken);
  assert.equal(imported.status, 200);
  assert.equal(imported.json.added, 1);
  assert.ok(imported.json.invalid >= 1);
  const exported = await env.api('GET', '/api/contacts/export', undefined, authToken);
  assert.equal(exported.status, 200);
  assert.ok(exported.text.includes('919000000002'));
});

test('broadcast CSV and tag without fabricated values', async () => {
  const tpl = db.prepare("SELECT id FROM templates WHERE status = 'APPROVED' ORDER BY id LIMIT 1").get();
  assert.ok(tpl);

  const csvBody = {
    templateId: tpl.id,
    source: 'csv',
    csvText: 'Phone,Name,Order No.,Amount\n919000000003,CSV Buyer,ORD-CSV-3,600\n',
  };
  const preview = await env.api('POST', '/api/broadcast/preview', csvBody, authToken);
  assert.equal(preview.status, 200);
  assert.equal(preview.json.finalCount, 1);
  const send = await env.api('POST', '/api/broadcast/send', { ...csvBody, name: 'CSV Campaign' }, authToken);
  assert.equal(send.status, 200);
  await new Promise((r) => setTimeout(r, 400));
  const csvRecipients = db.prepare('SELECT variables_json, status FROM campaign_recipients WHERE campaign_id = ?')
    .all(send.json.campaignId);
  assert.equal(csvRecipients.length, 1);
  assert.ok(!/ORD-001|500|DD MMM/.test(csvRecipients[0].variables_json));
  assert.equal(csvRecipients[0].status, 'sent');

  const tplRow = db.prepare('SELECT variable_map FROM templates WHERE id = ?').get(tpl.id);
  const tagVariableMap = {};
  for (const v of JSON.parse(tplRow.variable_map || '[]')) {
    tagVariableMap[v.label] = v.label.toLowerCase().includes('name') ? 'contact_name' : 'ORD-TAG-1';
  }
  const tagSend = await env.api('POST', '/api/broadcast/send', {
    templateId: tpl.id,
    source: 'tag',
    tag: 'VIP',
    tagVariableMap,
    name: 'Tag Campaign',
  }, authToken);
  assert.equal(tagSend.status, 200, tagSend.json.error || '');
  await new Promise((r) => setTimeout(r, 400));
  const tagRecipients = db.prepare('SELECT variables_json, status FROM campaign_recipients WHERE campaign_id = ?')
    .all(tagSend.json.campaignId);
  assert.ok(tagRecipients.length >= 1);
  for (const rec of tagRecipients) {
    assert.ok(!/ORD-001|500|DD MMM|Customer/.test(rec.variables_json));
  }
});

test('STOP / START opt-out commands', async () => {
  await env.signedWebhook(inboundPayload('wamid.stop_1', PHONE, 'Stop.'), TEST_APP_SECRET);
  let row = db.prepare('SELECT is_blocked FROM contacts WHERE phone = ?').get(PHONE);
  assert.equal(row.is_blocked, 1);
  await env.signedWebhook(inboundPayload('wamid.start_1', PHONE, 'START'), TEST_APP_SECRET);
  row = db.prepare('SELECT is_blocked FROM contacts WHERE phone = ?').get(PHONE);
  assert.equal(row.is_blocked, 0);
});

test('keyword rule triggers auto-reply on inbound', async () => {
  const rule = await env.api('POST', '/api/automation/rules', {
    keyword: 'hours',
    matchType: 'contains',
    replyText: 'We are open 9 to 6.',
  }, authToken);
  assert.equal(rule.status, 200);
  const before = db.prepare('SELECT COUNT(*) as cnt FROM messages').get().cnt;
  await env.signedWebhook(inboundPayload('wamid.rule_1', OTHER, 'What are your hours?'), TEST_APP_SECRET);
  const auto = db.prepare("SELECT body, sender_type, status FROM messages WHERE sender_type = 'rule' ORDER BY id DESC LIMIT 1").get();
  assert.equal(auto.body, 'We are open 9 to 6.');
  assert.equal(auto.status, 'sent');
  assert.ok(db.prepare('SELECT COUNT(*) as cnt FROM messages').get().cnt > before);
});

test('PIN lock protects entire API', async () => {
  const set = await env.api('POST', '/api/auth/pin', { newPin: '2468' }, authToken);
  assert.equal(set.status, 200);
  assert.equal(set.json.token, undefined);
  const noAuth = (method, p, body) => fetch(env.base + p, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  assert.equal((await noAuth('GET', '/api/contacts')).status, 401);
  assert.equal((await noAuth('POST', '/api/broadcast/send', { templateId: 1, source: 'tag' })).status, 401);
  assert.equal((await noAuth('GET', '/api/templates')).status, 401);
  assert.equal((await noAuth('GET', '/api/settings')).status, 401);

  const wrong = await noAuth('POST', '/api/auth/unlock', { pin: '0000' });
  assert.equal(wrong.status, 401);
  const right = await noAuth('POST', '/api/auth/unlock', { pin: '2468' });
  assert.equal(right.status, 200);
  const cookie = (right.headers.get('set-cookie') || '').split(';')[0];
  assert.ok(cookie);
  const authed = await fetch(env.base + '/api/contacts', { headers: { Cookie: cookie } });
  assert.equal(authed.status, 200);

  const removed = await fetch(env.base + '/api/auth/pin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ remove: true }),
  });
  assert.equal(removed.status, 200);
  assert.equal((await noAuth('GET', '/api/contacts')).status, 200);
});

// Prompt 2B: never send sample values, skip incomplete CSV rows, require tag mappings
test('Prompt 2B: CSV broadcast skips rows with missing required variables and reports reason', async () => {
  const created = await env.api('POST', '/api/templates', {
    displayName: 'Order Ready With Vars',
    displayText: 'Hi {{Name}}, order {{Order No.}} for {{Amount}} on {{Date}} is ready.',
    category: 'utility',
    language: 'en_US',
  }, authToken);
  assert.equal(created.status, 200);
  const tplId = created.json.id;

  const csv = [
    'Phone,Name,Order No.,Amount,Date',
    '919000000011,Real Buyer,ORD-REAL,750,29 Dec',
    '919000000012,Missing Fields,,,',
  ].join('\n');

  const preview = await env.api('POST', '/api/broadcast/preview', {
    templateId: tplId,
    source: 'csv',
    csvText: csv,
  }, authToken);
  assert.equal(preview.status, 200);
  assert.equal(preview.json.finalCount, 1);
  assert.equal(preview.json.missingValueCount, 1);
  assert.ok(preview.json.missingValueReasons.some((r) => /Order No\.|Amount|Date/.test(r)));

  const send = await env.api('POST', '/api/broadcast/send', {
    templateId: tplId,
    source: 'csv',
    csvText: csv,
    name: 'CSV Missing Vars Campaign',
  }, authToken);
  assert.equal(send.status, 200);
  await new Promise((r) => setTimeout(r, 400));
  const recs = db.prepare('SELECT phone, variables_json FROM campaign_recipients WHERE campaign_id = ?')
    .all(send.json.campaignId);
  assert.equal(recs.length, 1);
  assert.equal(recs[0].phone, '919000000011');
  assert.equal(recs[0].variables_json, JSON.stringify(['Real Buyer', 'ORD-REAL', '750', '29 Dec']));
});

test('Prompt 2B: tag broadcast blocks until all variables are mapped, then uses real values', async () => {
  const tpl = db.prepare("SELECT id FROM templates WHERE display_name = 'Order Ready With Vars'").get();
  assert.ok(tpl);
  db.prepare("INSERT OR IGNORE INTO contacts (phone, name, tags, is_blocked, unread_count, created_at) VALUES ('919000000021','Tag Buyer','TagTest',0,0,?)")
    .run(new Date().toISOString());

  const missing = await env.api('POST', '/api/broadcast/preview', {
    templateId: tpl.id,
    source: 'tag',
    tag: 'TagTest',
  }, authToken);
  assert.equal(missing.status, 400, 'incomplete tag mapping must be blocked');

  const partial = await env.api('POST', '/api/broadcast/preview', {
    templateId: tpl.id,
    source: 'tag',
    tag: 'TagTest',
    tagVariableMap: { Name: 'contact_name' },
  }, authToken);
  assert.equal(partial.status, 400, 'partial tag mapping must be blocked');

  const tagVariableMap = {
    Name: 'contact_name',
    'Order No.': 'ORD-LIVE-21',
    Amount: '1200',
    Date: 'Today',
  };
  const preview = await env.api('POST', '/api/broadcast/preview', {
    templateId: tpl.id,
    source: 'tag',
    tag: 'TagTest',
    tagVariableMap,
  }, authToken);
  assert.equal(preview.status, 200);
  assert.equal(preview.json.finalCount, 1);

  const send = await env.api('POST', '/api/broadcast/send', {
    templateId: tpl.id,
    source: 'tag',
    tag: 'TagTest',
    tagVariableMap,
    name: 'Tag Mapped Campaign',
  }, authToken);
  assert.equal(send.status, 200);
  await new Promise((r) => setTimeout(r, 400));
  const recs = db.prepare('SELECT variables_json FROM campaign_recipients WHERE campaign_id = ?')
    .all(send.json.campaignId);
  assert.equal(recs.length, 1);
  assert.equal(recs[0].variables_json, JSON.stringify(['Tag Buyer', 'ORD-LIVE-21', '1200', 'Today']));
});

test('Prompt 2B: inbox template send rejects missing variable values', async () => {
  const tpl = db.prepare("SELECT id FROM templates WHERE display_name = 'Order Ready With Vars'").get();
  const r = await env.api('POST', `/api/inbox/${PHONE}/send`, {
    templateId: tpl.id,
    variableValues: ['Asha', '', '750', ''],
  }, authToken);
  assert.equal(r.status, 400);
  assert.match(r.json.error, /variable/i);
});
