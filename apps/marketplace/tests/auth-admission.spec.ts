import { test, expect } from '@playwright/test';

test('unconfigured auth preview cannot cancel admissions or start replacement sign-in', async ({ page }) => {
  const mutations: string[] = [];
  page.on('request', request => { if (request.method() !== 'GET') mutations.push(request.url()); });
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Session recovery unavailable', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel pending sign-in', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Start a new sign-in', exact: true })).toBeDisabled();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(mutations).toEqual([]);
});

test('proposed admission endpoints remain unmounted', async ({ request }) => {
  const bootstrap = await request.get('/api/v1/auth/admission/context');
  expect(bootstrap.status()).toBe(404);
  for (const action of ['cancel', 'reconcile', 'replacement']) {
    const response = await request.post('/api/v1/auth/admission/' + action, { data: { scope: 'a'.repeat(32) } });
    expect(response.status()).toBe(404); expect(response.headers()['set-cookie']).toBeUndefined();
  }
});
