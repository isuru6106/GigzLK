import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

for (const width of [1440, 1024, 768, 390, 360]) test(`landing layout, accessibility and screenshot at ${width}px`, async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/'); await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Part-time work.Real possibilities.');
  expect(await page.locator('h1').count()).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const hero = page.locator('.hero-copy');
  for (const name of ['Find work', 'Post a job']) { const box = await hero.getByRole('link', { name, exact: true }).boundingBox(); expect(box).not.toBeNull(); expect(box!.y + box!.height).toBeLessThan(900); }
  const artwork = await page.locator('.showcase').boundingBox(), heading = await page.locator('h1').boundingBox();
  expect(artwork!.y).toBeGreaterThan(heading!.y + heading!.height);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(await page.locator('link[rel="canonical"], meta[property="og:image"]').count()).toBe(0);
  expect(await page.locator('script[type="application/ld+json"]').count()).toBe(0);
  expect(await page.locator('a[href="#"]').count()).toBe(0);
  expect(await page.locator('.arc-track a, .arc-track button').count()).toBe(0);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(results.violations).toEqual([]);
  await page.locator('.about-art').scrollIntoViewIfNeeded();
  await expect(page.locator('.about-art img')).toHaveJSProperty('complete', true);
  await page.evaluate(() => scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath(`landing-${width}.png`), fullPage: true, animations: 'disabled' });
  expect(errors).toEqual([]);
});

test('mobile navigation closes on Escape and selection; tabs and FAQ work with keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/');
  const menu = page.locator('.menu-trigger');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
  await menu.click(); await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab'); await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Find jobs' })).toBeFocused();
  await page.keyboard.press('Escape'); await expect(menu).toBeFocused(); await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click(); await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'How it works' }).click();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('tab', { name: 'For workers' }).focus(); await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'For publishers' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel')).toContainText('Review applicants');
  await page.keyboard.press('Home'); await expect(page.getByRole('tab', { name: 'For workers' })).toHaveAttribute('aria-selected', 'true');
  await page.locator('summary').filter({ hasText: 'What is GigZLK?' }).focus(); await page.keyboard.press('Enter');
  await expect(page.locator('details').first()).toHaveAttribute('open', '');
});

test('motion pauses explicitly, offscreen and under reduced-motion; browse and publisher links resolve', async ({ page }) => {
  await page.goto('/'); const control = page.getByRole('button', { name: 'Pause motion' });
  await control.click(); await expect(page.locator('.showcase')).toHaveAttribute('data-running', 'false');
  await expect(page.getByRole('button', { name: 'Resume motion' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Resume motion' }).click();
  await page.locator('#faq').scrollIntoViewIfNeeded(); await expect(page.locator('.showcase')).toHaveAttribute('data-running', 'false');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.arc-track').evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  await page.locator('.hero-copy').getByRole('link', { name: 'Find work', exact: true }).click();
  await expect(page).toHaveURL(/\/jobs$/); await expect(page.getByRole('heading', { name: 'Explore sample opportunities' })).toBeVisible();
  await page.goto('/'); await page.locator('.hero-copy').getByRole('link', { name: 'Post a job', exact: true }).click();
  await expect(page).toHaveURL(/\/publisher$/); await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your publisher workspace');
});

test('server-rendered content, FAQ and safe indexing survive disabled JavaScript', async ({ browser, request, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL }); const page = await context.newPage();
  try { await page.goto('/'); await expect(page.locator('h1')).toContainText('Real possibilities.'); await page.locator('summary').filter({ hasText: 'Is GigZLK currently available?' }).click(); await expect(page.locator('details').last()).toHaveAttribute('open', ''); } finally { await context.close(); }
  const sitemap = await request.get('/sitemap.xml'); expect(sitemap.status()).toBe(200); expect(await sitemap.text()).not.toContain('<loc>');
  const robots = await request.get('/robots.txt'); expect(await robots.text()).toContain('Allow: /'); expect(await robots.text()).not.toContain('Disallow: /\n');
  for (const path of ['/jobs', '/publisher', '/worker', '/login', '/recommendations', '/services', '/icon.svg', '/landing/share.png']) expect((await request.get(path)).status()).toBe(200);
});
