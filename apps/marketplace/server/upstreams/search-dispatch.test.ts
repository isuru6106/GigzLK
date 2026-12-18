import {test} from 'node:test';import assert from 'node:assert/strict';
import {createMarketplaceDispatch} from './search-dispatch.ts';
const req=(q:string)=>new Request('http://localhost/api/v1/jobs'+q);
test('public and explicit protected selectors dispatch independently without credential fallback',async()=>{
 let publicCalls=0,privateCalls=0;
 const dispatch=createMarketplaceDispatch(async()=>{publicCalls++;return Response.json({items:[],nextCursor:null});},async()=>{privateCalls++;return Response.json({code:'SESSION_INVALID'},{status:401,headers:{'Cache-Control':'no-store'}});});
 assert.equal((await dispatch(req('?q=hello&limit=20'),['jobs'])).status,200);
 for(const sort of ['id_asc','pay_desc','newest','invalid'])assert.equal((await dispatch(req('?sort='+sort+'&minPay=10'),['jobs'])).status,401);
 assert.equal((await dispatch(req('?minPay=10'),['jobs'])).status,400);
 assert.equal(publicCalls,1);assert.equal(privateCalls,4);
});
test('protected denial/unavailability is never retried anonymously and POST stays private',async()=>{
 for(const status of [401,403,503]){
  let reads=0;const dispatch=createMarketplaceDispatch(async()=>{reads++;return new Response(null,{status:200});},async()=>new Response(null,{status,headers:{'Cache-Control':'no-store'}}));
  const r=await dispatch(req('?sort=id_asc'),['jobs']);assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(reads,0);
  assert.equal((await dispatch(new Request('http://localhost/api/v1/jobs',{method:'POST'}),['jobs'])).status,status);assert.equal(reads,0);
 }
});
test('unknown anonymous filters remain with the strict anonymous handler, not authenticated inference',async()=>{
 let called=false;const dispatch=createMarketplaceDispatch(async()=>new Response(null,{status:400}),async()=>{called=true;return new Response(null,{status:200});});
 assert.equal((await dispatch(req('?arbitraryRole=ADMIN'),['jobs'])).status,400);assert.equal(called,false);
});
