import { test, expect } from '@playwright/test';
const id = '11111111-1111-4111-8111-111111111111';
test('Admin service form uses its BFF while unconfigured custody denies all disclosure', async ({ page, request }) => {
  await page.goto('/services'); await page.getByLabel('Assignment ID').fill(id); await page.getByRole('button', { name: 'Look up assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Service unavailable. No records have been disclosed.');
  const response = await request.get('/api/v1/contracts/assignments/' + id); expect(response.status()).toBe(503); expect(response.headers()['set-cookie']).toBeUndefined();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('Admin lookup distinguishes denied authority from a successful empty result', async ({ page }) => {
  await page.route('**/api/v1/contracts/assignments/' + id, route => route.fulfill({ status: 403, json: { code: 'FORBIDDEN' } }));
  await page.goto('/services'); await page.getByLabel('Assignment ID').fill(id); await page.getByRole('button', { name: 'Look up assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Admin permission denied.');
});

test('Admin dispute summary preserves decimal versions and excludes execution claims', async ({ page }) => {
  await page.route('**/api/v1/disputes/' + id, route => route.fulfill({ json: { id, state: 'OPEN', revision: '9007199254740993' } }));
  await page.goto('/services'); await page.getByLabel('Record type').selectOption('disputes.read'); await page.getByLabel('Case ID').fill(id); await page.getByRole('button', { name: 'Look up dispute' }).click();
  await expect(page.getByRole('status')).toContainText('9007199254740993'); await expect(page.getByRole('status')).toContainText('Decisions and Payment execution remain separate.');
});
