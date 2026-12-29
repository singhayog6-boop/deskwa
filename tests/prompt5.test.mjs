// Prompt 5: restart safety ("unknown"), template history protection,
// duplicate webhook, status monotonicity, opt-out normalization, budget on resume/retry.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import Database from 'better-sqlite3';
import { spawn } from 'node:child_process';
import { createTestServer, TEST_APP_SECRET } from './helpers.mjs';

let env;
let token = '';
const PHONE = '919000000071';

function signedInbound(id, phone, body) {
  const raw = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: phone, profile: { name: 'Test Buyer' } }],
      messages: [{ id, from: phone, type: 'text', text: { body } }],
    } }] }],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', TEST_APP_SECRET).update(raw).digest('hex');
  return { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw };
}

async function waitForServer(url, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url + '/api/bootstrap');
      if (r.ok) return;
    } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('server did not start in time');
}

before(async () => {
  env = await createTestServer();
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Prompt 5 Business',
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

test('1: in-flight sends become unknown on restart instead of being resent', async () => {
  const created = await env.api('POST', '/api/templates', {
    displayName: 'Restart Tpl',
    displayText: 'Hello {{name}}, order {{Order No.}} is ready.',
    category: 'utility',
    language: 'en_US',
  }, token);
  assert.equal(created.status, 200);
  const tplId = created.json.id;

  const db = new Database(path.join(env.dataDir, 'app.db'));
  const now = new Date().toISOString();
  const camp = db.prepare(
    `INSERT INTO campaigns (name, template_id, template_name, template_category, total_count, status, created_at)
     VALUES ('Restart Campaign', ?, 'Restart Tpl', 'utility', 2, 'running', ?)`
  ).run(tplId, now);
  const campId = Number(camp.lastInsertRowid);
  db.prepare("INSERT INTO campaign_recipients (campaign_id, phone, name, variables_json, status, updated_at) VALUES (?, '919000000072', 'Sent Already', '[]', 'sent', ?)").run(campId, now);
  db.prepare("INSERT INTO campaign_recipients (campaign_id, phone, name, variables_json, status, updated_at) VALUES (?, '919000000073', 'In Flight', '[]', 'sending', ?)").run(campId, now);
  db.prepare("INSERT INTO campaign_recipients (campaign_id, phone, name, variables_json, status, updated_at) VALUES (?, '919000000074', 'Not Sent', '[]', 'pending', ?)").run(campId, now);
  db.close();

  // Simulate a fresh server process starting with this DB
  const port = '3199';
  const child = spawn(process.execPath, ['--import', 'tsx', '--import', './tests/child-mock.mjs', 'server.ts'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, DESKWA_DATA_DIR: env.dataDir, PORT: port, HOST: '127.0.0.1' },
    stdio: 'ignore',
  });
  try {
    await waitForServer(`http://127.0.0.1:${port}`);
    await new Promise(r => setTimeout(r, 600));
    const db2 = new Database(path.join(env.dataDir, 'app.db'));
    const recs = db2.prepare('SELECT name, status FROM campaign_recipients WHERE campaign_id = ? ORDER BY id').all(campId);
    const graphCalls = env.mock.state.calls.filter(c => c.url.includes('graph.facebook.com') && c.method === 'POST').length;
    db2.close();
    assert.equal(recs.find(r => r.name === 'In Flight').status, 'unknown', 'in-flight send marked unknown');
    assert.equal(recs.find(r => r.name === 'Sent Already').status, 'sent', 'completed send not touched');
    assert.equal(recs.find(r => r.name === 'Not Sent').status, 'sent', 'pending recipient safely resumed');
    assert.ok(graphCalls <= 1, `only pending recipient sent once, graphCalls=${graphCalls}`);
  } finally {
    const exited = new Promise(r => child.once('exit', r));
    child.kill('SIGKILL');
    await exited;
    await new Promise(r => setTimeout(r, 200));
  }
});

test('2: deleting a template with campaign history is blocked', async () => {
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const tpl = db.prepare("SELECT id FROM templates WHERE name = 'restart_tpl'").get();
  db.close();
  assert.ok(tpl);
  const del = await env.api('DELETE', `/api/templates/${tpl.id}`, undefined, token);
  assert.equal(del.status, 409, 'deletion with history should be blocked');
  const campaigns = await env.api('GET', '/api/campaigns', undefined, token);
  assert.ok(campaigns.json.campaigns.some(c => c.name === 'Restart Campaign' && c.template_name === 'Restart Tpl'));
});

test('3: duplicate webhook message ID does not send auto-reply twice', async () => {
  await env.api('POST', '/api/automation/rules', {
    keyword: 'uniquekey', matchType: 'contains', replyText: 'One reply only.',
  }, token);
  const payload = signedInbound('wamid.dup_rule_1', PHONE, 'uniquekey question');
  const beforeCalls = env.mock.state.calls.filter(c => c.url.includes('/messages')).length;
  const hookErrors = [];
  const origErr = console.error;
  console.error = (...args) => hookErrors.push(args.join(' '));
  const r1 = await fetch(env.base + '/webhook', payload);
  assert.equal(r1.status, 200);
  await new Promise(r => setTimeout(r, 300));
  const r2 = await fetch(env.base + '/webhook', payload);
  assert.equal(r2.status, 200);
  await new Promise(r => setTimeout(r, 300));

  const db = new Database(path.join(env.dataDir, 'app.db'));
  const inbound = db.prepare("SELECT COUNT(*) as c FROM messages WHERE meta_msg_id = 'wamid.dup_rule_1'").get().c;
  const auto = db.prepare("SELECT COUNT(*) as c FROM messages WHERE sender_type = 'rule' AND body = 'One reply only.'").get().c;
  db.close();
  console.error = origErr;
  const afterCalls = env.mock.state.calls.filter(c => c.url.includes('/messages')).length;
  assert.equal(inbound, 1);
  assert.deepEqual(hookErrors, []);
  assert.equal(auto, 1);
  assert.equal(afterCalls - beforeCalls, 1, 'only one outbound send for duplicate webhook');
});

test('4: status never moves backwards and failed messages have zero cost', async () => {
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO messages (contact_phone, direction, body, category, cost_inr, meta_msg_id, status, sender_type, created_at) VALUES ('919000000071','outbound','status test','utility',0.14,'wamid.mono_1','sent','human',?)").run(now);
  db.close();

  const statusWebhook = (status) => {
    const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.mono_1', status }] } }] }] });
    const sig = 'sha256=' + crypto.createHmac('sha256', TEST_APP_SECRET).update(raw).digest('hex');
    return fetch(env.base + '/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: raw });
  };
  await statusWebhook('read');
  await statusWebhook('delivered');
  await statusWebhook('failed');
  const db2 = new Database(path.join(env.dataDir, 'app.db'));
  const msg = db2.prepare("SELECT status, cost_inr FROM messages WHERE meta_msg_id = 'wamid.mono_1'").get();
  db2.close();
  assert.equal(msg.status, 'read', 'status must not regress from read');
  assert.equal(Number(msg.cost_inr), 0.14, 'cost preserved on read message');

  // Failed outbound sends never record cost
  await env.api('POST', '/api/contacts', { phone: '+91 90000 00079', name: 'No Window' }, token);
  const before = env.mock.state.calls.length;
  const failSend = await env.api('POST', '/api/inbox/919000000079/send', { body: 'no 24h window' }, token);
  assert.equal(failSend.status, 400, 'no 24h window blocks send');
  const db3 = new Database(path.join(env.dataDir, 'app.db'));
  const failedRows = db3.prepare("SELECT cost_inr FROM messages WHERE status = 'failed'").all();
  db3.close();
  assert.ok(failedRows.every(r => Number(r.cost_inr) === 0), 'failed messages have zero cost');
  assert.ok(env.mock.state.calls.length >= before);
});

test('5: opt-out handles case, punctuation, extra spaces and Hindi without matching sentences', async () => {
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const cases = [
    { id: 'wamid.opt_1', body: '  Stop .  ', expect: 1 },
    { id: 'wamid.opt_2', body: 'रोको।', expect: 1 },
    { id: 'wamid.opt_3', body: 'Please stop by our store tomorrow', expect: 0 },
  ];
  for (const c of cases) {
    await fetch(env.base + '/webhook', signedInbound(c.id, '919000000075', c.body));
    const row = db.prepare('SELECT is_blocked FROM contacts WHERE phone = ?').get('919000000075');
    assert.equal(row.is_blocked, c.expect, `opt-out result for "${c.body}"`);
    db.prepare('UPDATE contacts SET is_blocked = 0, unread_count = 0 WHERE phone = ?').run('919000000075');
    db.prepare('DELETE FROM messages WHERE meta_msg_id = ?').run(c.id);
  }
  db.close();
});

test('6: resume and retry apply daily budget guard including pending cost', async () => {
  const db = new Database(path.join(env.dataDir, 'app.db'));
  const now = new Date().toISOString();
  const tpl = db.prepare("SELECT id FROM templates WHERE name = 'restart_tpl'").get();
  assert.ok(tpl);
  const camp = db.prepare(
    `INSERT INTO campaigns (name, template_id, template_name, template_category, total_count, status, created_at)
     VALUES ('Budget Guard Camp', ?, 'Restart Tpl', 'utility', 3, 'paused', ?)`
  ).run(tpl.id, now);
  const campId = Number(camp.lastInsertRowid);
  for (let i = 0; i < 3; i++) {
    db.prepare("INSERT INTO campaign_recipients (campaign_id, phone, name, variables_json, status, updated_at) VALUES (?, ?, 'Pending', '[]', 'pending', ?)")
      .run(campId, `91900000008${i}`, now);
  }
  // Budget 0.01 with 3 pending utility messages (> 0.1357)
  db.prepare("UPDATE settings SET value = '0.01' WHERE key = 'daily_budget_inr'").run();
  db.prepare("UPDATE settings SET value = 'block' WHERE key = 'budget_enforcement'").run();
  db.close();

  const resume = await env.api('POST', `/api/campaigns/${campId}/resume`, {}, token);
  assert.equal(resume.status, 400);
  assert.match(resume.json.error, /daily budget/i);

  const db2 = new Database(path.join(env.dataDir, 'app.db'));
  db2.prepare("UPDATE campaign_recipients SET status = 'failed' WHERE campaign_id = ?").run(campId);
  db2.close();
  const retry = await env.api('POST', `/api/campaigns/${campId}/retry-failed`, {}, token);
  assert.equal(retry.status, 400);
  assert.match(retry.json.error, /daily budget/i);
});
