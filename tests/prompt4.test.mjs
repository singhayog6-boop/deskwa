// Prompt 4: current API version + migration, central AI model defaults + override,
// real provider errors + logging, authentication template removal.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { createTestServer, SERVER_URL, TEST_APP_SECRET } from './helpers.mjs';

let env;
let token = '';

function signedInbound(id, phone, body) {
  const raw = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ value: {
      contacts: [{ wa_id: phone, profile: { name: 'AI Buyer' } }],
      messages: [{ id, from: phone, type: 'text', text: { body } }],
    } }] }],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', TEST_APP_SECRET).update(raw).digest('hex');
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
    body: raw,
  };
}

before(async () => {
  // Seed an existing DB with deprecated v21.0 to verify startup migration preserves data
  const legacyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwa-legacy-'));
  const legacyDb = new Database(path.join(legacyDir, 'app.db'));
  legacyDb.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')`);
  legacyDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('meta_api_version', 'v21.0');
  legacyDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('business_name', 'Legacy Business');
  legacyDb.close();

  env = await createTestServer({ env: { DESKWA_DATA_DIR: legacyDir, META_APP_SECRET: '' } });
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Legacy Business',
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

test('1: saved v21.0 is migrated to current supported v27.0 and used in Graph URLs', async () => {
  const settings = await env.api('GET', '/api/settings', undefined, token);
  assert.equal(settings.status, 200);
  assert.equal(settings.json.metaApiVersion, 'v27.0');
  assert.equal(settings.json.businessName, 'Legacy Business', 'existing data preserved');

  const before = env.mock.state.calls.length;
  const created = await env.api('POST', '/api/templates', {
    displayName: 'Version Check Tpl',
    displayText: 'Hello {{name}}, your order is ready.',
    category: 'utility',
    language: 'en_US',
  }, token);
  assert.equal(created.status, 200);
  const graphCalls = env.mock.state.calls.slice(before).filter(c => c.url.includes('graph.facebook.com'));
  assert.ok(graphCalls.length > 0);
  assert.ok(graphCalls.every(c => c.url.includes('/v27.0/')), 'all Graph calls use v27.0');
});

test('2: AI models defined in one place and user can override model name', async () => {
  const models = await import('file://' + path.resolve(import.meta.dirname, '../server/aiModels.ts').replace(/\\/g, '/'));
  assert.equal(models.DEFAULT_AI_MODELS.gemini, 'gemini-3.8-flash');
  assert.equal(models.DEFAULT_AI_MODELS.groq, 'openai/gpt-oss-120b');
  assert.equal(models.DEFAULT_AI_MODELS.openrouter, 'openrouter/free');

  const saved = await env.api('PUT', '/api/automation/ai', {
    enabled: true,
    provider: 'gemini',
    apiKey: 'mock_gemini_key',
    model: 'custom-gemini-model',
  }, token);
  assert.equal(saved.status, 200);
  const auto = await env.api('GET', '/api/automation', undefined, token);
  assert.equal(auto.json.ai.model, 'custom-gemini-model');

  const before = env.mock.state.calls.length;
  const res = await env.api('POST', '/api/automation/ai/test', { sampleMessage: 'hi' }, token);
  assert.equal(res.status, 200);
  const aiCall = env.mock.state.calls.slice(before).find(c => c.url.includes('generativelanguage.googleapis.com'));
  assert.ok(aiCall, 'AI provider called');
  assert.match(aiCall.url, /custom-gemini-model/, 'custom model override used');
});

test('3: real provider error is shown to user and AI auto-reply failures are logged', async () => {
  env.mock.state.failAiWith = { error: { message: 'Provider rejected: quota exhausted for this key' } };
  const test = await env.api('POST', '/api/automation/ai/test', { sampleMessage: 'hi' }, token);
  assert.equal(test.status, 400);
  assert.match(test.json.error, /quota exhausted for this key/, 'real provider error shown');

  const errors = [];
  const origError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  try {
    const webhook = await fetch(env.base + '/webhook', signedInbound('wamid.ai_fail_1', '919000000055', 'open ended question'));
    assert.equal(webhook.status, 200, await webhook.text());
  } finally {
    console.error = origError;
    env.mock.state.failAiWith = null;
  }
  assert.ok(errors.some(e => /AI auto-reply/i.test(e) && /quota exhausted for this key/.test(e)),
    'AI auto-reply failure logged with provider error');
});

test('4: authentication templates require fixed Meta format; option removed from composer', async () => {
  const rejected = await env.api('POST', '/api/templates', {
    displayName: 'OTP Code',
    displayText: 'Your PIN is {{code}} for login.',
    category: 'authentication',
    language: 'en_US',
  }, token);
  assert.equal(rejected.status, 400);
  assert.match(rejected.json.error, /authentication/i);

  const conv = await import('file://' + path.resolve(import.meta.dirname, '../server/converterService.ts').replace(/\\/g, '/'));
  assert.notEqual(conv.detectTemplateCategory('Your PIN is 123456').category, 'authentication');
});
