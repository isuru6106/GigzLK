import { test, expect } from '@playwright/test';
const id = '11111111-1111-4111-8111-111111111111';
test('actual unconfigured BFF routes deny live discovery without a demo fallback or cookie delivery', async ({ page, request }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Load current listings' }).click();
  await expect(page.getByText('Service unavailable. No sample data has been substituted.', { exact: true })).toBeVisible();
  for (const path of ['/api/v1/jobs', '/api/v1/contracts/assignments/' + id, '/api/v1/payments/' + id, '/api/v1/chat/conversations/' + id + '/messages', '/api/v1/learning', '/api/v1/client-context']) {
    const result = await request.get(path); expect(result.status()).toBe(503); expect(result.headers()['cache-control']).toBe('no-store'); expect(result.headers()['set-cookie']).toBeUndefined();
  }
});
// These are browser/BFF-wire fixtures; real upstream/SQL/TLS evidence is separate.
test('browser discovery and detail forms consume projected BFF listings', async ({ page }) => {
  const job = { id, title: 'Verified browser fixture', description: 'A current listing fixture', budgetMinor: 25000, state: 'OPEN', revision: 1, publishedAt: '2026-12-11T00:00:00.000Z' };
  await page.route('**/api/v1/jobs?*', route => route.fulfill({ json: { items: [job], nextCursor: null } }));
  await page.route('**/api/v1/jobs/' + id, route => route.fulfill({ json: job }));
  await page.goto('/'); await page.getByRole('button', { name: 'Load current listings' }).click();
  await expect(page.getByRole('heading', { name: job.title })).toBeVisible();
  await page.getByRole('link', { name: 'View listing', exact: true }).click();
  await page.getByRole('button', { name: 'Load listing details' }).click(); await expect(page.getByRole('heading', { name: job.title })).toBeVisible();
  await expect(page.getByLabel('Listing ID')).toHaveValue(id);
});
test('lost publication result keeps mutation locked across reload and changed input without a second POST', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/v1/client-context', route => route.fulfill({ json: { csrfToken: 'browser-fixture-csrf' } }));
  await page.route('**/api/v1/jobs', route => { writes++; expect(route.request().headers()['x-csrf-token']).toBe('browser-fixture-csrf'); return route.fulfill({ status: 503, json: { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING' } }); });
  const fill = async () => { await page.getByLabel('Action', { exact: true }).selectOption('jobs.publish'); await page.getByLabel('Title', { exact: true }).fill('An original listing'); await page.getByLabel('Description', { exact: true }).fill('Original listing content'); await page.getByLabel('Budget in minor units').fill('1000'); await page.getByRole('button', { name: 'Continue', exact: true }).click(); };
  await page.goto('/services'); await fill(); await expect(page.getByRole('button', { name: 'Recovery pending' })).toBeDisabled();
  await page.reload(); await fill(); await expect(page.getByRole('button', { name: 'Recovery pending' })).toBeDisabled(); expect(writes).toBe(1);
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage))); expect(stored).not.toContain('Original listing content'); expect(stored).not.toContain('browser-fixture-csrf');
});
test('chat history and send forms use the BFF HTTP contract without claiming Socket.IO delivery', async ({ page }) => {
  await page.route('**/api/v1/client-context', route => route.fulfill({ json: { csrfToken: 'fixture' } }));
  await page.route('**/api/v1/chat/conversations/' + id + '/messages*', route => route.fulfill({ json: route.request().method() === 'GET' ? [] : { sequence: '1', senderId: id, text: 'Hello team', createdAt: '2026-12-11T00:00:00.000Z' } }));
  await page.goto('/services'); await page.getByLabel('Action', { exact: true }).selectOption('chat.history'); await page.getByLabel('Conversation ID').fill(id); await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('No messages in this page.', { exact: true })).toBeVisible();
  await page.getByLabel('Action', { exact: true }).selectOption('chat.send'); await page.getByLabel('Conversation ID').fill(id); await page.getByLabel('Message', { exact: true }).fill('Hello team'); await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.getByText('Hello team', { exact: true })).toBeVisible();
});
