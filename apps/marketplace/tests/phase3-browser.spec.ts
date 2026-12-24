import {test,expect} from '@playwright/test';
import {resetWorkerLink} from './fixtures/reset-worker-link';
const fence='gigzlk.phase3.browser.v1';
test('two pages serialize context confirmation and stale prepared tab cannot submit a replacement login',async({page,context})=>{
  const modes:string[]=[],posts:string[]=[];let active=0,maximum=0;
  await context.route('**/api/v1/client-context',async route=>{active++;maximum=Math.max(maximum,active);modes.push(route.request().headers()['x-gigzlk-context-mode']);await new Promise(resolve=>setTimeout(resolve,20));active--;return route.fulfill({json:{csrfToken:'a'.repeat(43)}});});
  await context.route('**/api/v1/auth/login',route=>{posts.push(route.request().postData()!);return route.fulfill({status:202,json:{code:'SIGN_IN_COOKIE_PENDING'}});});
  await context.route('**/api/v1/auth/session',route=>route.fulfill({json:{code:'AUTHENTICATED'}}));
  const second=await context.newPage();await Promise.all([page.goto('/login'),second.goto('/login')]);
  await Promise.all([page.getByRole('button',{name:'Prepare secure context'}).click(),second.getByRole('button',{name:'Prepare secure context'}).click()]);
  for(const tab of [page,second])await expect(tab.getByLabel('Password',{exact:true})).toBeVisible();expect(modes).toEqual(['bootstrap','confirm','bootstrap','confirm']);expect(maximum).toBe(1);
  await page.getByLabel('Email',{exact:true}).fill('fixture@example.test');await page.getByLabel('Password',{exact:true}).fill('synthetic-password');await page.getByRole('button',{name:'Submit account action'}).click();
  await expect(page.getByText('Session cookie confirmed. Protected search still requires current permission.',{exact:true})).toBeVisible();
  await second.getByLabel('Email',{exact:true}).fill('fixture@example.test');await second.getByLabel('Password',{exact:true}).fill('synthetic-password');await second.getByRole('button',{name:'Submit account action'}).click();
  await expect(second.getByText('Authentication unavailable or original operation recovery pending (AUTH_UNAVAILABLE). Do not replace or resubmit.',{exact:true})).toBeVisible();expect(posts).toHaveLength(1);
  expect(await page.evaluate(key=>localStorage.getItem(key),fence)).toContain('UNCERTAIN');expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain('synthetic-password');await second.close();
});
test('lost result retains cross-tab quarantine through reload without second credential POST',async({page})=>{
  let posts=0;await page.route('**/api/v1/client-context',route=>route.fulfill({json:{csrfToken:'a'.repeat(43)}}));await page.route('**/api/v1/auth/register',route=>{posts++;return route.abort('failed');});
  await page.goto('/register');await page.getByRole('button',{name:'Prepare secure context'}).click();await page.getByLabel('Email',{exact:true}).fill('fixture@example.test');await page.getByLabel('Password',{exact:true}).fill('synthetic-password');await page.getByRole('button',{name:'Submit account action'}).click();
  await expect(page.getByText('Authentication unavailable or original operation recovery pending (AUTH_UNAVAILABLE). Do not replace or resubmit.',{exact:true})).toBeVisible();await page.reload();await page.getByRole('button',{name:'Prepare secure context'}).click();await expect(page.getByLabel('Password',{exact:true})).toHaveCount(0);expect(posts).toBe(1);
});
test('actual reset-worker link captures raw fragment, removes it, and submits only explicitly',async({page})=>{
  const token='gpr1.'+'A'.repeat(43);let posts=0;
  await page.route('**/api/v1/client-context',route=>route.fulfill({json:{csrfToken:'a'.repeat(43)}}));
  await page.route('**/api/v1/auth/password-reset/confirm',route=>{posts++;expect(route.request().postDataJSON()).toEqual({token,newPassword:'synthetic-new-password'});return route.fulfill({json:{code:'PASSWORD_RESET_COMPLETE'}});});
  const produced=new URL(await resetWorkerLink(token));expect(produced.origin).toBe('https://localhost:18444');expect(produced.hash).toBe('#'+token);
  // Use the owned local frontend origin; preserve the actual producer path/hash.
  await page.goto(produced.pathname+produced.hash);await expect(page).toHaveURL(/\/password-reset$/);expect(posts).toBe(0);await expect(page.locator('meta[name=referrer]')).toHaveAttribute('content','no-referrer');
  await page.getByRole('button',{name:'Prepare secure context'}).click();await expect(page.getByLabel('New password',{exact:true})).toBeVisible();expect(posts).toBe(0);await page.getByLabel('New password',{exact:true}).fill('synthetic-new-password');await page.getByRole('button',{name:'Submit account action'}).click();await expect(page.getByText('PASSWORD_RESET_COMPLETE. No automatic next action was performed.',{exact:true})).toBeVisible();expect(posts).toBe(1);
  expect(await page.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage))).not.toContain(token);
});
test('actual default client-context and account handlers remain denied and never deliver cookies',async({page,request})=>{
  const response=await request.get('/api/v1/client-context');expect(response.status()).toBe(503);expect(response.headers()['cache-control']).toBe('no-store');expect(response.headers()['set-cookie']).toBeUndefined();
  await page.goto('/login');await page.getByRole('button',{name:'Prepare secure context'}).click();await expect(page.getByLabel('Password',{exact:true})).toHaveCount(0);await expect(page.getByText('Context unavailable or recovery pending (AUTH_UNAVAILABLE). No credentials were submitted.',{exact:true})).toBeVisible();
});
