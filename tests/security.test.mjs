// Prompt 3 security tests: auth on all routes, Host allowlist, HMAC, CORS, lockout, token privacy.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import Database from 'better-sqlite3';
import path from 'node:path';
import { createTestServer } from './helpers.mjs';

const ENV_SECRET = 'env_only_mock_secret';
const ALLOWED_HOST = 'explicitly-allowed.example.test';
let env;
let cookie = '';
let rawBootstrap = null;

const API_ROUTES = [
  ['GET', '/api/settings'],
  ['PUT', '/api/settings/connection', {}],
  ['PUT', '/api/rates', {}],
  ['POST', '/api/settings/reset-data', {}],
  ['POST', '/api/setup/complete', {}],
  ['POST', '/api/meta/test', {}],
  ['POST', '/api/meta/generate-verify-token', {}],
  ['GET', '/api/templates'],
  ['POST', '/api/templates', {}],
  ['POST', '/api/templates/sync', {}],
  ['DELETE', '/api/templates/1'],
  ['GET', '/api/contacts'],
  ['POST', '/api/contacts', {}],
  ['PUT', '/api/contacts/1', {}],
  ['DELETE', '/api/contacts/1'],
  ['POST', '/api/contacts/import-csv', {}],
  ['GET', '/api/contacts/export'],
  ['GET', '/api/inbox/919000000001/messages'],
  ['POST', '/api/inbox/919000000001/send', {}],
  ['POST', '/api/inbox/919000000001/resume-ai', {}],
  ['GET', '/api/campaigns'],
  ['GET', '/api/campaigns/1'],
  ['POST', '/api/broadcast/parse-csv', {}],
  ['POST', '/api/broadcast/preview', {}],
  ['POST', '/api/broadcast/send', {}],
  ['POST', '/api/campaigns/1/pause', {}],
  ['POST', '/api/campaigns/1/resume', {}],
  ['POST', '/api/campaigns/1/cancel', {}],
  ['POST', '/api/campaigns/1/retry-failed', {}],
  ['GET', '/api/automation'],
  ['POST', '/api/automation/rules', {}],
  ['PUT', '/api/automation/rules/1', {}],
  ['DELETE', '/api/automation/rules/1'],
  ['PUT', '/api/automation/opt-out', {}],
  ['PUT', '/api/automation/ai', {}],
  ['POST', '/api/automation/ai/test', {}],
  ['GET', '/api/quick-replies'],
  ['POST', '/api/quick-replies', {}],
  ['PUT', '/api/quick-replies/1', {}],
  ['DELETE', '/api/quick-replies/1'],
  ['POST', '/api/auth/pin', {}],
  ['POST', '/api/auth/lock', {}],
];

before(async () => {
  env = await createTestServer({ env: { DESKWA_ALLOWED_HOSTS: ALLOWED_HOST, META_APP_SECRET: ENV_SECRET } });
});

after(async () => {
  if (env) await env.close();
});

async function setupAndLock() {
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Security Test',
    phoneNumberId: 'mock_phone_id',
    wabaId: 'mock_waba_id',
    accessToken: 'mock_token',
    appSecret: 'mock_app_secret',
    verifyToken: 'mock_verify_token',
  });
  assert.equal(setup.status, 200);
  const pin = await env.api('POST', '/api/auth/pin', { newPin: '1357' });
  assert.equal(pin.status, 200);
  cookie = pin.headers.get('set-cookie')?.split(';')[0] || '';
  rawBootstrap = await req('GET', '/api/bootstrap');
}

async function req(method, urlPath, body, headers = {}) {
  const res = await fetch(env.base + urlPath, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = { _raw: text }; }
  return { status: res.status, json, text, headers: res.headers };
}

// Node fetch overrides Host; use raw http.request to test Host-header filtering
function rawHttp(method, urlPath, headers = {}, body = '') {
  const url = new URL(env.base + urlPath);
  return new Promise((resolve, reject) => {
    const r = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method,
        headers: { ...headers, 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        let text = '';
        res.on('data', (c) => { text += c; });
        res.on('end', () => {
          let json; try { json = JSON.parse(text); } catch { json = { _raw: text }; }
          resolve({ status: res.statusCode, json, text, headers: res.headers });
        });
      }
    );
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

test('6: setup/unlock/PIN responses do not expose token, PIN or app secret in JSON', async () => {
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Security Test',
    phoneNumberId: 'mock_phone_id',
    wabaId: 'mock_waba_id',
    accessToken: 'mock_token',
    appSecret: 'mock_app_secret',
    verifyToken: 'mock_verify_token',
    adminPin: '1357',
  });
  assert.equal(setup.status, 200);
  assert.equal(setup.json.token, undefined, 'token must not be in JSON body');
  assert.equal(setup.json.appSecret, undefined);
  assert.equal(setup.json.adminPin, undefined);
  const setCookie = setup.headers.get('set-cookie') || '';
  assert.match(setCookie, /deskwa_session=[a-f0-9]+/);
  assert.match(setCookie, /HttpOnly/i);

  const pin = await env.api('POST', '/api/auth/pin', { newPin: '1357' });
  assert.equal(pin.status, 200);
  assert.equal(pin.json.token, undefined, 'token must not be in JSON body');
  assert.equal(pin.json.newPin, undefined);
  cookie = pin.headers.get('set-cookie')?.split(';')[0] || '';
  assert.ok(cookie);

  const unlock = await req('POST', '/api/auth/unlock', { pin: '1357' }, { Cookie: cookie });
  assert.equal(unlock.status, 200);
  assert.equal(unlock.json.token, undefined, 'token must not be in JSON body');
});

test('1: unauthenticated requests to every /api route are rejected when PIN is set', async () => {
  await setupAndLock();
  for (const [method, path, body] of API_ROUTES) {
    const r = await req(method, path, body);
    assert.equal(r.status, 401, `${method} ${path} should require session, got ${r.status}`);
  }
  // Minimal status endpoint is allowed but exposes no contact or message data
  assert.equal(rawBootstrap.status, 200);
  assert.equal(rawBootstrap.json.pinEnabled, true);
  assert.equal(rawBootstrap.json.adminUnlocked, false);
  assert.equal(rawBootstrap.json.analytics, undefined, 'locked status must not expose analytics');
  assert.equal(rawBootstrap.json.rateCard, undefined);
  assert.equal(rawBootstrap.json.webhookUrl, undefined);
  assert.equal(rawBootstrap.json.metaPhoneNumberId, undefined);
  assert.equal(rawBootstrap.json.businessName, undefined);
});

test('1: CSV export works with session cookie', async () => {
  const r = await req('GET', '/api/contacts/export', undefined, { Cookie: cookie });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /text\/csv/);
  assert.match(r.text, /Phone,Name,Tags/);
});

test('2: /api rejects non-local Host headers unless PIN set and host explicitly allowed', async () => {
  const local = await rawHttp('GET', '/api/bootstrap', { Host: `localhost:${new URL(env.base).port}` });
  assert.equal(local.status, 200);

  const tunnel = await rawHttp('GET', '/api/bootstrap', { Host: 'evil-tunnel.example' });
  assert.equal(tunnel.status, 403, 'tunnel Host must be rejected');

  const allowedWithSession = await rawHttp('GET', '/api/settings', {
    Host: ALLOWED_HOST,
    Cookie: cookie,
  });
  assert.equal(allowedWithSession.status, 200, 'explicitly allowed host + session should work');
});

test('3: webhook HMAC uses META_APP_SECRET env fallback and rejects bad/missing signatures', async () => {
  // Clear DB app secret so the env fallback is exercised
  const db = new Database(path.join(env.dataDir, 'app.db'));
  db.prepare("UPDATE settings SET value = '' WHERE key = 'meta_app_secret'").run();
  db.close();

  const payload = JSON.stringify({ entry: [] });
  const noSig = await rawHttp('POST', '/webhook', {
    'Content-Type': 'application/json',
    Host: 'evil-tunnel.example',
  }, payload);
  assert.equal(noSig.status, 403, 'webhook must reject missing signature even via external Host');

  const badSig = await rawHttp('POST', '/webhook', {
    'Content-Type': 'application/json',
    'X-Hub-Signature-256': 'sha256=deadbeef',
  }, payload);
  assert.equal(badSig.status, 403);

  const sig = 'sha256=' + crypto.createHmac('sha256', ENV_SECRET).update(payload).digest('hex');
  const okSig = await rawHttp('POST', '/webhook', {
    'Content-Type': 'application/json',
    'X-Hub-Signature-256': sig,
    Host: 'evil-tunnel.example',
  }, payload);
  assert.equal(okSig.status, 200, 'valid env-secret signature should work and /webhook stays reachable');
});

test('4: CORS is same-origin by default; extension bootstrap still works', async () => {
  const evil = await req('GET', '/api/bootstrap', undefined, { Origin: 'http://evil.example' });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  assert.notEqual(evil.headers.get('access-control-allow-origin'), '*');

  const ext = await req('GET', '/api/bootstrap', undefined, { Origin: 'chrome-extension://abcdefghijklmnop' });
  assert.equal(ext.headers.get('access-control-allow-origin'), 'chrome-extension://abcdefghijklmnop');
  assert.equal(ext.json.analytics, undefined, 'extension gets minimal status only when locked');
});

test('5: PIN unlock rate-limits with temporary lockout', async () => {
  for (let i = 0; i < 10; i++) {
    await req('POST', '/api/auth/unlock', { pin: '0000' });
  }
  const locked = await req('POST', '/api/auth/unlock', { pin: '1357' });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.code, 'PIN_LOCKED');
});
