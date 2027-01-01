import {test,expect,type Page} from '@playwright/test';
const headers={'Cache-Control':'no-store'};
const reference='A'.repeat(43);
const profile={kind:'WORKER',displayName:'Current Worker',biography:'About the work',state:'ACTIVE',discoverable:false,revision:1,updatedAt:'2027-01-01T00:00:00.000Z'};
const contract={reference,state:'CONTRACT_ACCEPTED',revision:1,acceptedContractRevision:1};
async function session(page:Page){await page.route('**/api/v1/auth/session',r=>r.fulfill({headers,json:{code:'AUTHENTICATED'}}));}
test('normal unconfigured profile and Contract endpoints stay unavailable, never empty',async({page})=>{
  await session(page);
  for(const [path,button] of [['/profile','Load own profile'],['/contracts','Load own contracts']]){
    await page.goto(path);await page.getByRole('button',{name:button,exact:true}).click();
    await expect(page.getByText(/Service unavailable or recovery pending/)).toBeVisible();
    await expect(page.getByText('No contracts in this authorized page.',{exact:true})).toHaveCount(0);
  }
});
test('profile read and explicit update use safe DTO, CSRF and current revision',async({page})=>{
  await session(page);let writes=0;
  await page.route('**/api/v1/client-context',r=>r.fulfill({headers,json:{csrfToken:'A'.repeat(43)}}));
  await page.route('**/api/v1/me/profiles/WORKER',r=>{
    if(r.request().method()==='GET')return r.fulfill({headers,json:profile});
    writes++;expect(r.request().headers()['x-csrf-token']).toBe('A'.repeat(43));
    expect(r.request().postDataJSON()).toEqual({expectedRevision:1,displayName:'Updated Worker',biography:'About the work',state:'ACTIVE',discoverable:false});
    return r.fulfill({headers,json:{...profile,displayName:'Updated Worker',revision:2}});
  });
  await page.goto('/profile');await page.getByRole('button',{name:'Load own profile',exact:true}).click();
  await expect(page.getByLabel('Display name',{exact:true})).toHaveValue('Current Worker');
  await page.getByLabel('Display name',{exact:true}).fill('Updated Worker');
  await page.getByRole('button',{name:'Save own profile',exact:true}).click();
  await expect(page.getByText('ACTIVE · Revision 2',{exact:true})).toBeVisible();expect(writes).toBe(1);
  await expect(page.locator('body')).not.toContainText('csrfToken');
});
test('missing profile permits only revision-zero creation; client validation prevents writes',async({page})=>{
  await session(page);let writes=0;
  await page.route('**/api/v1/client-context',r=>r.fulfill({headers,json:{csrfToken:'A'.repeat(43)}}));
  await page.route('**/api/v1/me/profiles/WORKER',r=>{if(r.request().method()==='GET')return r.fulfill({status:404,headers,json:{code:'NOT_FOUND'}});writes++;expect(r.request().postDataJSON().expectedRevision).toBe(0);return r.fulfill({headers,json:profile});});
  await page.goto('/profile');await page.getByRole('button',{name:'Load own profile',exact:true}).click();
  await expect(page.getByText(/No profile could be displayed/)).toBeVisible();
  await page.getByLabel('Display name',{exact:true}).fill('   ');await page.getByRole('button',{name:'Create own profile',exact:true}).click();
  await expect(page.getByText(/Check the profile fields/)).toBeVisible();expect(writes).toBe(0);
  await page.getByLabel('Display name',{exact:true}).fill('Current Worker');await page.getByRole('button',{name:'Create own profile',exact:true}).click();
  await expect(page.getByText('ACTIVE · Revision 1',{exact:true})).toBeVisible();expect(writes).toBe(1);
});
test('uncertain profile update remains locked after reload; no duplicate PUT',async({page})=>{
  await session(page);let writes=0;
  await page.route('**/api/v1/client-context',r=>r.fulfill({headers,json:{csrfToken:'A'.repeat(43)}}));
  await page.route('**/api/v1/me/profiles/WORKER',r=>{if(r.request().method()==='GET')return r.fulfill({headers,json:profile});writes++;return r.fulfill({status:503,headers,json:{code:'AUTH_UNAVAILABLE',recovery:'PENDING',details:'private database credential'}});});
  await page.goto('/profile');await page.getByRole('button',{name:'Load own profile',exact:true}).click();await page.getByRole('button',{name:'Save own profile',exact:true}).click();
  await expect(page.getByText(/Original profile update recovery pending/)).toBeVisible();
  await page.reload();await page.getByRole('button',{name:'Load own profile',exact:true}).click();await expect(page.getByRole('button',{name:'Save own profile',exact:true})).toBeDisabled();
  expect(writes).toBe(1);await expect(page.locator('body')).not.toContainText('private database credential');
  expect(await page.evaluate(()=>JSON.stringify(Object.entries(sessionStorage)))).not.toContain('Current Worker');
});
test('Contract list/detail/back render accepted facts without raw IDs or action controls',async({page})=>{
  await session(page);let lists=0;
  await page.route('**/api/v1/me/contracts?*',r=>{lists++;return r.fulfill({headers,json:{items:[contract],nextCursor:null}});});
  await page.route('**/api/v1/me/contracts/'+reference,r=>r.fulfill({headers,json:contract}));
  await page.goto('/contracts');await page.getByRole('button',{name:'Load own contracts',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Contract 1',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'View contract details',exact:true}).click();await expect(page.getByRole('heading',{name:'Contract details',exact:true})).toBeVisible();
  await expect(page.locator('body')).not.toContainText(reference);
  await expect(page.getByRole('button',{name:/approve|accept|withdraw|dispatch/i})).toHaveCount(0);
  await page.getByRole('button',{name:'Back to contracts',exact:true}).click();await expect(page.getByRole('heading',{name:'Contract 1',exact:true})).toBeVisible();expect(lists).toBe(2);
});
test('authorized Contract empty page is distinct from unavailable',async({page})=>{
  await session(page);await page.route('**/api/v1/me/contracts?*',r=>r.fulfill({headers,json:{items:[],nextCursor:null}}));
  await page.goto('/contracts');await page.getByRole('button',{name:'Load own contracts',exact:true}).click();
  await expect(page.getByText('No contracts in this authorized page.',{exact:true})).toBeVisible();
  await expect(page.getByText(/Service unavailable or recovery pending/)).toHaveCount(0);
});
for(const [status,message] of [[401,'Your session is no longer available'],[403,'You do not have permission'],[404,'Record unavailable or access not permitted'],[503,'Service unavailable or recovery pending']] as const)test(`account views preserve sanitized ${status} without cached records`,async({page})=>{
  await session(page);await page.route('**/api/v1/me/contracts?*',r=>r.fulfill({status,headers,json:{code:'ignored',token:'secret-token',accountId:'private-account',stack:'private-stack'}}));
  await page.goto('/contracts');await page.getByRole('button',{name:'Load own contracts',exact:true}).click();await expect(page.getByText(message,{exact:false})).toBeVisible();
  for(const secret of ['secret-token','private-account','private-stack'])await expect(page.locator('body')).not.toContainText(secret);
});
test('session loss hides a held profile response and removes old account content',async({page})=>{
  let revoked=false,release!:()=>void,entered!:()=>void;const held=new Promise<void>(r=>{release=r;}),waiting=new Promise<void>(r=>{entered=r;});
  await page.route('**/api/v1/auth/session',r=>r.fulfill({status:revoked?401:200,headers,json:revoked?{code:'SESSION_INVALID'}:{code:'AUTHENTICATED'}}));
  await page.route('**/api/v1/me/profiles/WORKER',async r=>{entered();await held;await r.fulfill({headers,json:profile}).catch(()=>{});});
  await page.goto('/profile');await page.getByRole('button',{name:'Load own profile',exact:true}).click();await waiting;revoked=true;
  await page.getByRole('button',{name:'Check current session',exact:true}).click();await expect(page.getByText(/Your session has expired/)).toBeVisible();release();
  await expect(page.getByLabel('Display name',{exact:true})).toHaveCount(0);await expect(page.locator('body')).not.toContainText('Current Worker');
});
