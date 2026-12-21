require('reflect-metadata');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {NestFactory}=require('@nestjs/core'),{ServiceUnavailableException}=require('@nestjs/common');
const {LearningModule}=require('../dist/learning.module'),{DomainErrors}=require('../dist/http-boundary'),{learningObservability}=require('../dist/observability');
test('private health, bounded metrics and JSON logs preserve denial and disclose no request secrets',async t=>{
 let fail=false,hold=false,queries=0,release;
 const pool={totalCount:3,idleCount:2,waitingCount:1,async query(){queries++;if(fail)throw Error('PRIVATE_DB_HOST_PASSWORD');if(hold)return new Promise(r=>{release=r;});return {rows:[{value:1}]};}};
 const lines=[],app=await NestFactory.create(LearningModule.withPool(pool),{logger:false});
 app.use(learningObservability(pool,line=>lines.push(JSON.parse(line))));
 app.use((req,res,next)=>{if(req.url==='/fixture-auth-error')new DomainErrors().catch(new ServiceUnavailableException({code:'AUTH_UNAVAILABLE',message:'PRIVATE_TOKEN'}),{switchToHttp:()=>({getResponse:()=>res})});else next();});
 app.useGlobalFilters(new DomainErrors());await app.listen(0,'127.0.0.1');const url=await app.getUrl();
 try{
 await t.test('health has no database dependency and ready checks dependency port',async()=>{
  const before=queries,r=await fetch(url+'/health');assert.equal(r.status,200);assert.deepEqual(await r.json(),{status:'UP'});assert.equal(queries,before);assert.match(r.headers.get('x-request-id'),/^[0-9a-f]{32}$/);
  assert.equal((await fetch(url+'/ready')).status,200);assert.equal(queries,before+1);
  fail=true;const denied=await fetch(url+'/ready');assert.equal(denied.status,503);assert.deepEqual(await denied.json(),{status:'NOT_READY'});fail=false;
 });
 await t.test('pending readiness probes coalesce and fail closed',async()=>{
  hold=true;const before=queries;const results=await Promise.all([fetch(url+'/ready'),fetch(url+'/ready')]);assert.ok(results.every(r=>r.status===503));assert.equal(queries,before+1);release({rows:[]});hold=false;await new Promise(r=>setImmediate(r));
 });
 await t.test('business remains denied and logging ignores URLs, credentials and spoofed IDs',async()=>{
  assert.equal((await fetch(url+'/api/v1/learning/courses/12345678-1234-1234-1234-123456789abc?email=private@example.invalid',{headers:{authorization:'Bearer PRIVATE_TOKEN',cookie:'PRIVATE_COOKIE','x-request-id':'PRIVATE_ID'}})).status,503);
  const auth=await fetch(url+'/fixture-auth-error');assert.equal(auth.status,503);assert.deepEqual(await auth.json(),{code:'DOMAIN_UNAVAILABLE'});
  const data=await(await fetch(url+'/metrics')).text();assert.match(data,/code="AUTH_UNAVAILABLE"} 1/);assert.match(data,/gigzlk_db_pool_waiting 1/);assert.match(data,/gigzlk_http_request_duration_seconds_bucket/);
  const encoded=JSON.stringify(lines)+data;for(const value of ['PRIVATE_TOKEN','PRIVATE_COOKIE','PRIVATE_ID','PRIVATE_DB_HOST_PASSWORD','private@example.invalid','learnerId'])assert.ok(!encoded.includes(value),value);
  for(const line of lines)assert.deepEqual(Object.keys(line).sort(),['event','service','requestId','route','method','status','durationMs','code'].sort());
  assert.equal((await fetch(url+'/health?extra=1')).status,404);
 });
 }finally{await app.close();}
});
