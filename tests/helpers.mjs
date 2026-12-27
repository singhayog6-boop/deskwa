// Shared test helpers: isolated temp DB + mocked external APIs (never real calls).
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
export const SERVER_URL = `file://${path.join(ROOT, 'server.ts').replace(/\\/g, '/')}`;
export const SERVER_DB_URL = `file://${path.join(ROOT, 'server/db.ts').replace(/\\/g, '/')}`;

export function installFetchMock() {
  const realFetch = global.fetch;
  const state = {
    calls: [],
    templates: [],
    msgCounter: 0,
    tplCounter: 0,
  };

  global.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || (typeof input !== 'string' ? input.method : 'GET') || 'GET').toUpperCase();
    state.calls.push({ url, method });

    // Only local test-server traffic is allowed through to real fetch
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) {
      return realFetch(input, init);
    }
    if (url.includes('graph.facebook.com')) {
      let body = {};
      try { body = JSON.parse(String(init.body || '{}')); } catch { body = {}; }
      if (method === 'POST' && url.endsWith('/messages')) {
        return jsonResponse({ messages: [{ id: `wamid.mock_${++state.msgCounter}` }] });
      }
      if (method === 'POST' && url.endsWith('/message_templates')) {
        return jsonResponse({ id: `mocktpl_${++state.tplCounter}`, status: 'APPROVED' });
      }
      if (method === 'GET' && url.includes('/message_templates')) {
        return jsonResponse({ data: state.templates });
      }
      if (method === 'GET' && url.includes('?fields=')) {
        return jsonResponse({ display_phone_number: '+910000000000', verified_name: 'Mock Business' });
      }
      return jsonResponse({ error: { message: 'Unexpected mocked Graph request', code: 100 } }, 400);
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      return jsonResponse({ candidates: [{ content: { parts: [{ text: 'Mock Gemini reply' }] } }] });
    }
    if (url.includes('api.groq.com') || url.includes('openrouter.ai')) {
      return jsonResponse({ choices: [{ message: { content: 'Mock AI reply' } }] });
    }
    throw new Error(`Blocked unexpected external fetch in test: ${url}`);
  };

  return {
    state,
    restore: () => { global.fetch = realFetch; },
  };
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export async function createTestServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwa-test-'));
  process.env.DESKWA_DATA_DIR = dataDir;
  const mock = installFetchMock();
  const { app } = await import(SERVER_URL);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  async function api(method, urlPath, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { _raw: text }; }
    return { status: res.status, ok: res.ok, json, text };
  }

  async function signedWebhook(payload, secret) {
    const raw = JSON.stringify(payload);
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');
    const res = await fetch(base + '/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig },
      body: raw,
    });
    return { status: res.status, text: await res.text() };
  }

  async function close() {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    const { closeDb } = await import(SERVER_DB_URL);
    closeDb();
    mock.restore();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }

  return { base, api, signedWebhook, mock, close, dataDir };
}

export const TEST_APP_SECRET = 'test_only_mock_secret';
