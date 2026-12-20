import {test,expect} from '@playwright/test';
import {createHash} from 'node:crypto';
import {verificationRegistrationLink} from './fixtures/verification-registration-link';
test('actual verification producer link is captured, cleared and submitted only explicitly',async({page})=>{
 const produced=await verificationRegistrationLink(),url=new URL(produced.url);let posts=0;
 expect(url.origin).toBe('https://localhost:18444');expect(url.pathname).toBe('/verify-email');
 const token=new URLSearchParams(url.hash.slice(1)).get('token');expect(token).toMatch(/^[0-9a-f]{64}$/);
 expect(createHash('sha256').update(token!).digest('hex')).toBe(produced.tokenHash);
 await page.route('**/api/v1/client-context',route=>route.fulfill({json:{csrfToken:'a'.repeat(43)}}));
 await page.route('**/api/v1/auth/verify-email',route=>{posts++;expect(route.request().postDataJSON()).toEqual({token});return route.fulfill({json:{code:'VERIFIED'}});});
 // Change only the owned test server origin; preserve the producer's exact path/hash.
 await page.goto(url.pathname+url.hash);await expect(page).toHaveURL(/\/verify-email$/);expect(posts).toBe(0);
 await page.getByRole('button',{name:'Prepare secure context'}).click();await expect(page.getByRole('button',{name:'Submit account action'})).toBeVisible();expect(posts).toBe(0);
 await page.getByRole('button',{name:'Submit account action'}).click();await expect(page.getByText('VERIFIED. No automatic next action was performed.',{exact:true})).toBeVisible();expect(posts).toBe(1);
 expect(await page.evaluate(()=>JSON.stringify(localStorage)+JSON.stringify(sessionStorage))).not.toContain(token!);
});
