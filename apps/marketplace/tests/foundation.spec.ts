import { test, expect } from '@playwright/test';
test('browse, filter, empty state, details and disconnected workspace', async ({ page }, testInfo) => {
  await page.goto('/jobs/samples');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Find work');
  await page.screenshot({ path: testInfo.outputPath('discover.png'), fullPage: true });
  await page.getByLabel('Location', { exact: true }).selectOption('Kandy');
  await expect(page.getByRole('article')).toHaveCount(1);
  await Promise.all([page.waitForURL('**/jobs/sample-events'), page.getByRole('link', { name: 'View sample details' }).click()]);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Event setup assistant');
  await expect(page.getByRole('button', { name: 'Applications disconnected' })).toBeDisabled();
  await page.goto('/jobs/samples');
  await page.getByRole('searchbox', {name:'Search opportunities',exact:true}).fill('no-such-sample');
  await expect(page.getByRole('status')).toContainText('No matching samples');
  await Promise.all([page.waitForURL('**/worker'), page.getByRole('link', { name: 'For workers' }).click()]);
  await expect(page.getByRole('status')).toContainText('Account services are disconnected');
  await Promise.all([page.waitForURL('**/publisher'), page.getByRole('link', { name: 'For publishers',exact:true }).click()]);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your publisher workspace');
});
test('keyboard navigation and responsive page have no horizontal overflow', async ({ page }) => {
  await page.goto('/jobs/samples');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if(await page.getByRole('button',{name:'Open menu'}).isVisible()) await page.getByRole('button',{name:'Open menu'}).click();
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('link', { name: 'Sign In',exact:true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('not connected');
  await expect(page.locator('input[type=password]')).toHaveCount(0);
});
test('recommendations preserve null, zero, semantic order and known mismatch filters', async ({ page }, testInfo) => {
  await page.goto('/recommendations');
  for (const checkbox of await page.getByRole('checkbox').all()) await expect(checkbox).not.toBeChecked();
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toContainText('synthetic-job-mock-cafe');
  await expect(cards.nth(1)).toContainText('experience: 0/100');
  await expect(cards.nth(2)).toContainText('Incomplete — no overall score');
  await expect(cards.nth(2)).toContainText('skills: 100/100');
  await page.getByLabel('Hide known schedule conflicts').check();
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1)).toContainText('synthetic-job-mock-incomplete');
  await page.getByLabel('Hide known schedule conflicts').uncheck();
  await page.getByLabel('Hide known location mismatches').check();
  await expect(cards).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('recommendations.png'), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('recommendation failures remain distinct from empty and loading', async ({ page }) => {
  await page.goto('/recommendations');
  for (const [state, text] of [['unavailable', 'Recommendations unavailable'], ['unauthorized', 'Authorised access required'], ['empty', 'No recommendations to show'], ['loading', 'Loading recommendation preview']]) {
    await page.getByLabel('Preview state').selectOption(state);
    await expect(page.getByRole('status')).toContainText(text);
    await expect(page.getByRole('article')).toHaveCount(0);
  }
});
