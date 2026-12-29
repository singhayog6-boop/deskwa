// Shared test helpers: isolated temp DB + mocked external APIs (never real calls).
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
export const SERVER_URL = `file://${path.join(ROOT, 'server.ts').replace(/\\/g, '/')}`;
export const SERVER_DB_URL = `file://${path.join(ROOT, 'server/db.ts').replace(/\\/g, '/')}`;

export function installFetchMock(prefix = '') {
  const realFetch = global.fetch;
  const state = {
    calls: [],
    templates: [],
    msgCounter: 0,
    tplCounter: 0,
    failAiWith: null,
    failGraphWith: null,
    metaTemplatePages: null,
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
      if (state.failGraphWith) return jsonResponse(state.failGraphWith, 400);
      let body = {};
      try { body = JSON.parse(String(init.body || '{}')); } catch { body = {}; }
      if (method === 'POST' && url.endsWith('/messages')) {
        return jsonResponse({ messages: [{ id: `wamid.${prefix}mock_${++state.msgCounter}` }] });
      }
      if (method === 'POST' && url.endsWith('/message_templates')) {
        return jsonResponse({ id: `mocktpl_${++state.tplCounter}`, status: 'APPROVED' });
      }
      if (method === 'GET' && url.includes('/message_templates')) {
        if (state.metaTemplatePages) {
          const u = new URL(url);
          const after = u.searchParams.get('after') || '';
          const page = state.metaTemplatePages[after] || { data: [] };
          return jsonResponse(page);
        }
        return jsonResponse({ data: state.templates });
      }
      if (method === 'GET' && url.includes('?fields=')) {
        return jsonResponse({ display_phone_number: '+910000000000', verified_name: 'Mock Business' });
      }
      return jsonResponse({ error: { message: 'Unexpected mocked Graph request', code: 100 } }, 400);
    }
    if (url.includes('generativelanguage.googleapis.com')) {
      if (state.failAiWith) return jsonResponse(state.failAiWith, 400);
      return jsonResponse({ candidates: [{ content: { parts: [{ text: 'Mock Gemini reply' }] } }] });
    }
    if (url.includes('api.groq.com') || url.includes('openrouter.ai')) {
      if (state.failAiWith) return jsonResponse(state.failAiWith, 400);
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

export async function createTestServer(opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskwa-test-'));
  process.env.DESKWA_DATA_DIR = dataDir;
  for (const [key, value] of Object.entries(opts.env || {})) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  const mock = installFetchMock();
  const { app } = await import(SERVER_URL);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  let sessionCookie = '';
  async function api(method, urlPath, body, token, extraHeaders = {}) {
    const headers = { 'Content-Type': 'application/json', ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (sessionCookie) headers.Cookie = sessionCookie;
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie && /deskwa_session=/.test(setCookie)) {
      sessionCookie = setCookie.split(';')[0];
    }
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = { _raw: text }; }
    return { status: res.status, ok: res.ok, json, text, headers: res.headers };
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
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
    } catch {
      // Windows may briefly keep a handle on temp SQLite WAL files
    }
  }

  return { base, api, signedWebhook, mock, close, dataDir };
}

export const TEST_APP_SECRET = 'test_only_mock_secret';
