import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jobCatalogues,jobCatalogueVersion,isJobCatalogueValue} from '../../../../packages/bff/job-catalogues.ts';
import {parseJobQuery} from '../../../../packages/bff/job-filters.ts';
import {requestSpec} from '../../../../packages/bff/service-contracts.ts';
import {protectedSearch} from '../../lib/protected-search.ts';
test('catalogue v1 values are unique, immutable, exact single values across all fields',()=>{
  assert.equal(jobCatalogueVersion,'GIGZLK_JOB_FILTERS_V1');
  for(const field of ['category','location','shiftType'] as const){
    assert.ok(Object.isFrozen(jobCatalogues[field]));assert.equal(new Set(jobCatalogues[field].map(item=>item.value)).size,jobCatalogues[field].length);
    for(const entry of jobCatalogues[field]){
      assert.ok(Object.isFrozen(entry));assert.ok(isJobCatalogueValue(field,entry.value));
      assert.equal(parseJobQuery(new URLSearchParams([[field,entry.value]]))[field],entry.value);
      for(const bad of [entry.value.toLowerCase(),' '+entry.value,entry.value+' ',entry.value+',OTHER','UNKNOWN',entry.label+' invented'])assert.throws(()=>parseJobQuery(new URLSearchParams([[field,bad]])));
    }
    assert.throws(()=>parseJobQuery(new URLSearchParams([[field,jobCatalogues[field][0].value],[field,jobCatalogues[field][0].value]])));
  }
});
test('all selected canonical fields survive protected AND selector serialization; unknown values never dispatch',()=>{
  const input=protectedSearch(new URLSearchParams('category=EVENTS&location=LK-11&shiftType=NIGHT&minPay=100'));
  assert.equal(input.sort,'id_asc');const query=new URL(requestSpec('jobs.list',input).path,'https://fixture.test').searchParams;
  for(const [key,value] of [['category','EVENTS'],['location','LK-11'],['shiftType','NIGHT'],['minBudgetMinor','100']])assert.equal(query.get(key),value);
  assert.throws(()=>protectedSearch(new URLSearchParams('category=Events')));
});
