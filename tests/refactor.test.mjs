// Regression coverage for scanner-driven refactors (High/Medium).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { createTestServer, TEST_APP_SECRET } from './helpers.mjs';

let env;

function signedWebhook(raw) {
  const sig = 'sha256=' + crypto.createHmac('sha256', TEST_APP_SECRET).update(raw).digest('hex');
  return { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw };
}

function inboundPayload(id, phone, msg) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: phone, profile: { name: 'Refactor Buyer' } }],
      messages: [msg],
    } }] }],
  });
}

before(async () => {
  env = await createTestServer();
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Refactor Biz',
    phoneNumberId: 'mock_phone_id',
    wabaId: 'mock_waba_id',
    accessToken: 'mock_token',
    appSecret: TEST_APP_SECRET,
    verifyToken: 'mock_verify_token',
  });
  assert.equal(setup.status, 200);
});

after(async () => {
  if (env) await env.close();
});

test('High #2: decomposed webhook handler verifies HMAC, filters reactions, and keeps status monotonic', async () => {
  // Bad signature and missing signature still rejected
  const raw = inboundPayload('wamid.refactor_1', '919000000101', {
    id: 'wamid.refactor_1', from: '919000000101', type: 'text', text: { body: 'Hello refactor' },
  });
  assert.equal((await fetch(env.base + '/webhook', { method: 'POST', body: raw })).status, 403);
  assert.equal((await fetch(env.base + '/webhook', {
    method: 'POST', body: raw, headers: { 'X-Hub-Signature-256': 'sha256=deadbeef' },
  })).status, 403);

  // Reaction event is acknowledged but not stored / no auto-reply
  const beforeCalls = env.mock.state.calls.filter((c) => c.url.includes('/messages')).length;
  const reaction = inboundPayload('wamid.refactor_reaction', '919000000101', {
    id: 'wamid.refactor_reaction', from: '919000000101', type: 'reaction',
    reaction: { message_id: 'wamid.x', emoji: '👍' },
  });
  assert.equal((await fetch(env.base + '/webhook', signedWebhook(reaction))).status, 200);

  // Valid signed inbound text is stored
  assert.equal((await fetch(env.base + '/webhook', signedWebhook(raw))).status, 200);
  await new Promise((r) => setTimeout(r, 200));
  const db = new Database(env.dataDir + '/app.db');
  const row = db.prepare('SELECT status FROM messages WHERE meta_msg_id = ?').get('wamid.refactor_1');
  db.close();
  assert.ok(row, 'signed inbound message stored');
  assert.equal(env.mock.state.calls.filter((c) => c.url.includes('/messages')).length, beforeCalls, 'no auto-reply for reaction');

  // Status never regresses: read -> delivered must stay read
  const statusEvent = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.refactor_1', status: 'read' }] } }] }],
  });
  assert.equal((await fetch(env.base + '/webhook', signedWebhook(statusEvent))).status, 200);
  const regressEvent = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.refactor_1', status: 'delivered' }] } }] }],
  });
  assert.equal((await fetch(env.base + '/webhook', signedWebhook(regressEvent))).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  const db2 = new Database(env.dataDir + '/app.db');
  const afterRow = db2.prepare('SELECT status FROM messages WHERE meta_msg_id = ?').get('wamid.refactor_1');
  db2.close();
  assert.equal(afterRow.status, 'read', 'late delivered does not regress read');
});

test('Medium #11 + #13: Meta error translation and CSV parser keep behavior', async () => {
  // Import after createTestServer() sets DESKWA_DATA_DIR so db.ts uses the temp DB
  const { translateMetaError } = await import('../server/metaService.ts');
  const { parseCsvText } = await import('../server/phoneService.ts');
  assert.match(translateMetaError({ error: { code: 190 } }), /Access Token has expired/);
  assert.match(translateMetaError({ error: { code: 100, error_subcode: 33 } }), /Phone Number ID or WABA ID/);
  assert.match(translateMetaError({ error: { code: 100 } }), /rejected one of the fields/);
  assert.match(translateMetaError({ error: { code: 131047 } }), /24-hour customer service window/);
  assert.match(translateMetaError({ error: { code: 131056 } }), /rate limit/);
  assert.equal(translateMetaError({ error: { message: 'Something failed (#123)' } }), 'Something failed ');
  assert.equal(translateMetaError({ error: { error_user_msg: 'User friendly' } }), 'User friendly');
  assert.equal(translateMetaError(null), 'Meta could not complete this request.');

  const parsed = parseCsvText('\uFEFFphone,name,notes\r\n"919000000101","Buyer, ""A""","line1\nline2"\r\n');
  assert.deepEqual(parsed.headers, ['phone', 'name', 'notes']);
  assert.equal(parsed.rows.length, 1);
  assert.equal(parsed.rows[0].name, 'Buyer, "A"');
  assert.equal(parsed.rows[0].notes, 'line1\nline2');
});
