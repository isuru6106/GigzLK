import {test,expect} from '@playwright/test';
for(const [status,code,message] of [[400,'INVALID_REQUEST','400 INVALID_REQUEST'],[503,'AUTH_UNAVAILABLE','Protected search unavailable (503)']] as const)
test(`canonical filter ${status} preserves selections and never falls back to unfiltered search`,async({page})=>{
  const calls:string[]=[];
  await page.route('**/api/v1/jobs?**',route=>{calls.push(route.request().url());return route.fulfill({status,json:{code}});});
  await page.goto('/services');const form=page.locator('#protected-search');
  await form.getByLabel('Category',{exact:true}).selectOption('EVENTS');
  await form.getByLabel('Location (district)',{exact:true}).selectOption('LK-11');
  await form.getByLabel('Shift type',{exact:true}).selectOption('NIGHT');
  const response=page.waitForResponse(r=>r.url().includes('/api/v1/jobs?')&&r.request().method()==='GET');
  await form.getByRole('button',{name:'Search protected listings',exact:true}).click();
  expect((await response).status()).toBe(status);
  await expect(form).toHaveAttribute('data-read-state',status===400?'invalid':'unavailable');
  await expect(form.getByRole('status')).toContainText(message);
  for(const [label,value] of [['Category','EVENTS'],['Location (district)','LK-11'],['Shift type','NIGHT']])await expect(form.getByLabel(label,{exact:true})).toHaveValue(value);
  expect(calls).toHaveLength(1);expect(Object.fromEntries(new URL(calls[0]).searchParams)).toEqual({sort:'id_asc',category:'EVENTS',location:'LK-11',shiftType:'NIGHT',limit:'20'});
  await expect(form.getByText('No open listings match this protected search.')).toHaveCount(0);
});
test('forged unknown catalogue value is rejected before network; no free-text selector inputs',async({page})=>{
  let calls=0;await page.route('**/api/v1/jobs?**',route=>{calls++;return route.fulfill({json:{items:[],nextCursor:null}});});
  await page.goto('/services');const form=page.locator('#protected-search');
  await expect(form.locator('input[name=category],input[name=location],input[name=shiftType]')).toHaveCount(0);
  await form.locator('select[name=category]').evaluate(node=>{const option=document.createElement('option');option.value='INVENTED';node.append(option);(node as HTMLSelectElement).value='INVENTED';});
  await form.getByRole('button',{name:'Search protected listings',exact:true}).click();
  await expect(form.getByRole('alert')).toContainText('Unknown category');expect(calls).toBe(0);
});
