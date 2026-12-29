// Prompt 7: prove removed dead code / unused routes stay removed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestServer } from './helpers.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
let env;
let token = '';

before(async () => {
  env = await createTestServer();
  const setup = await env.api('POST', '/api/setup/complete', {
    businessName: 'Dead Code Test',
    phoneNumberId: 'mock_phone_id',
    wabaId: 'mock_waba_id',
    accessToken: 'mock_token',
    appSecret: 'mock_secret',
    verifyToken: 'mock_verify_token',
  });
  assert.equal(setup.status, 200);
  token = setup.json.token || '';
});

after(async () => {
  if (env) await env.close();
});

test('unused routes are removed', async () => {
  assert.equal((await env.api('POST', '/api/templates/preview', { displayText: 'x' }, token)).status, 404);
  assert.equal((await env.api('GET', '/api/analytics/home', undefined, token)).status, 404);
  assert.equal((await env.api('GET', '/api/rates', undefined, token)).status, 404);
});

test('unused-code checks enabled in tsconfig', () => {
  const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8'));
  assert.equal(tsconfig.compilerOptions.noUnusedLocals, true);
  assert.equal(tsconfig.compilerOptions.noUnusedParameters, true);
});

test('no unused dependency, AI Studio leftovers, or obsolete mask checks', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies.autoprefixer, undefined);
  assert.equal(pkg.dependencies.autoprefixer, undefined);

  const vite = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  assert.ok(!/DISABLE_HMR|copy-unbundled-src-assets|generate_image/.test(vite));

  const files = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d)) {
      const fp = path.join(d, f);
      if (fs.statSync(fp).isDirectory()) {
        if (['node_modules', 'dist', 'data', '.git', 'test-results'].includes(f)) continue;
        walk(fp);
      } else if (/\.(ts|tsx|js|mjs)$/.test(f)) files.push(fp);
    }
  };
  walk(ROOT);
  for (const fp of files) {
    const rel = path.relative(ROOT, fp).replace(/\\/g, '/');
    if (rel === 'tests/prompt7.test.mjs') continue;
    const src = fs.readFileSync(fp, 'utf8');
    assert.ok(!/formatPhoneDisplay|getAdminToken|Shree Anand Foods|includes\('••••'\)/.test(src),
      `dead code found in ${rel}`);
  }
});
