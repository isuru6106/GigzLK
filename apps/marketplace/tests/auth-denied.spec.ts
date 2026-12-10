import { test, expect } from '@playwright/test';
test('production BFF routes remain unavailable with no-store and no cookie delivery', async ({ request }) => {
  for (const operation of ['login', 'logout', 'session']) {
    const result = operation === 'session'
      ? await request.get('/api/v1/auth/session')
      : await request.post(`/api/v1/auth/${operation}`, { headers: { origin: 'http://127.0.0.1:3000' }, data: operation === 'login' ? { email: 'synthetic@example.test', password: 'synthetic-test-only' } : undefined });
    expect(result.status()).toBe(503);
    expect(result.headers()['cache-control']).toBe('no-store');
    expect(result.headers()['set-cookie']).toBeUndefined();
    expect(await result.json()).toEqual({ code: 'AUTH_UNAVAILABLE' });
  }
  for (const path of ['/api/v1/auth/login', '/api/v1/auth/logout']) {
    const result = await request.get(path);
    expect(result.status()).toBe(405);
    expect(result.headers()['cache-control']).toBe('no-store');
  }
  const result = await request.post('/api/v1/auth/session');
  expect(result.status()).toBe(405);
  expect(result.headers()['cache-control']).toBe('no-store');
  const cancel = await request.post('/api/v1/jobs/00000000-0000-4000-8000-000000000001/cancel', {
    headers: { origin: 'http://127.0.0.1:3000' }, data: { expectedRevision: 1 },
  });
  expect(cancel.status()).toBe(503);
  expect(cancel.headers()['cache-control']).toBe('no-store');
  expect(cancel.headers()['set-cookie']).toBeUndefined();
  expect(await cancel.json()).toEqual({ code: 'AUTH_UNAVAILABLE' });
});
