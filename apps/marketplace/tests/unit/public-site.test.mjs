import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const source = new URL('../../lib/public-site.ts', import.meta.url).href;
const read = env => execFileSync(process.execPath, ['--input-type=module', '-e', `const {publicOrigin}=await import(${JSON.stringify(source)}); console.log(publicOrigin ?? 'DENIED')`], { env: { ...process.env, GIGZLK_PUBLIC_SITE_ORIGIN: '', GIGZLK_PUBLIC_INDEXING: '', ...env }, encoding: 'utf8' }).trim();
test('public indexing requires explicit owner approval and a valid production HTTPS origin', () => {
  const approved = { NODE_ENV: 'production', GIGZLK_PUBLIC_INDEXING: 'approved' };
  for (const origin of ['', 'http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://fixture.invalid', 'https://fixture.test', 'https://example.com/private', 'https://name:password@example.com', 'https://example.com/?query=1']) assert.equal(read({ ...approved, GIGZLK_PUBLIC_SITE_ORIGIN: origin }), 'DENIED');
  assert.equal(read({ NODE_ENV: 'production', GIGZLK_PUBLIC_SITE_ORIGIN: 'https://example.com' }), 'DENIED');
  assert.equal(read({ ...approved, NODE_ENV: 'development', GIGZLK_PUBLIC_SITE_ORIGIN: 'https://example.com' }), 'DENIED');
  // Reserved example domain is a test input only; never installed as a default.
  assert.equal(read({ ...approved, GIGZLK_PUBLIC_SITE_ORIGIN: 'https://example.com' }), 'https://example.com');
});
