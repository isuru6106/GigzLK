const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { test } = require('node:test');
const { UserProfileWriteAuthority } = require('../dist/user-profile-write-authority');

test('binds eligibility to the account and operation and denies unavailable or invalid results', async (t) => {
  let status = 200;
  let override = {};
  const calls = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/internal/v1/users/eligibility');
    assert.equal(req.headers.authorization, 'Bearer a.b.c');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks));
    calls.push(input);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ...input, eligible: true, revision: 1, ...override }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const authority = new UserProfileWriteAuthority(
    'http://127.0.0.1:' + server.address().port + '/internal/v1/users/eligibility',
    async () => 'a.b.c',
  );
  const principal = { accountId: 'test-account', audience: 'MARKETPLACE' };
  await authority.requireWrite(principal, 'PUBLISH_JOB');
  await authority.requireWrite(principal, 'SUBMIT_APPLICATION');
  await authority.requireWrite(principal, 'REVIEW_APPLICATIONS');
  assert.deepEqual(calls, [
    { accountId: 'test-account', kind: 'PUBLISHER' },
    { accountId: 'test-account', kind: 'WORKER' },
    { accountId: 'test-account', kind: 'PUBLISHER' },
  ]);
  override = { eligible: false, revision: null };
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 403 && e.getResponse().code === 'PROFILE_INELIGIBLE');
  for (const invalid of [
    { accountId: 'other' }, { kind: 'WORKER' }, { revision: null },
    { revision: 1.5 }, { revision: 2147483648 }, { eligible: 'true' }, { roles: ['WORKER'] }, { jobId: 'foreign-job' },
  ]) {
    override = invalid;
    await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
      e => e.getStatus() === 503 && e.getResponse().code === 'USER_UNAVAILABLE');
  }
  override = {};
  status = 503;
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 503);
  const beforeRecovery = calls.length;
  await authority.requireWrite(principal, 'READ_APPLICATIONS');
  await authority.requireWrite(principal, 'READ_OWN_JOBS');
  await authority.requireWrite(principal, 'WITHDRAW_APPLICATION');
  assert.equal(calls.length, beforeRecovery);
  status = 401;
  await assert.rejects(() => authority.requireWrite(principal, 'PUBLISH_JOB'),
    e => e.getStatus() === 503);
});

test('strict eligibility facts reject ambiguous schemas and untrusted transport metadata', async t => {
  let payload, headers, status=200, calls=0;
  const server=createServer(async(req,res)=>{calls++;for await(const _ of req){}res.writeHead(status,headers);res.end(payload);});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
  const authority=new UserProfileWriteAuthority('http://127.0.0.1:'+server.address().port+'/internal/v1/users/eligibility',async()=> 'a.b.c');
  const principal={accountId:'test-account',audience:'MARKETPLACE'};
  const valid={accountId:principal.accountId,kind:'WORKER',eligible:true,revision:1};
  for(const variant of ['duplicate','extra','no-store','content-type','encoding','oversize','service-denied'])await t.test(variant,async()=>{
    status=200;headers={'Content-Type':'application/json','Cache-Control':'no-store'};payload=JSON.stringify(valid);
    if(variant==='duplicate')payload='{"accountId":"test-account","kind":"WORKER","eligible":false,"eligible":true,"revision":1}';
    if(variant==='extra')payload=JSON.stringify({...valid,callerScope:'crew',assignmentId:'not-a-grant'});
    if(variant==='no-store')delete headers['Cache-Control'];
    if(variant==='content-type')headers['Content-Type']='text/plain';
    if(variant==='encoding')headers['Content-Encoding']='unsupported';
    if(variant==='oversize')payload=' '.repeat(8193);
    if(variant==='service-denied'){status=403;payload=JSON.stringify({code:'SERVICE_ACCESS_DENIED'});}
    await assert.rejects(()=>authority.requireWrite(principal,'SUBMIT_APPLICATION'),e=>e.getStatus()===503&&e.getResponse().code==='USER_UNAVAILABLE');
  });
  const before=calls;await assert.rejects(()=>authority.requireWrite(principal,'CREW_DISPATCH'),e=>e.getStatus()===503);assert.equal(calls,before);
});

test('withheld eligibility assertion obeys the existing 3000ms deadline with no late HTTP dispatch',async t=>{
 for(const late of ['resolve','reject'])await t.test(late,async t=>{
  let resolve,reject,dispatches=0;const unhandled=[];
  const authority=new UserProfileWriteAuthority('https://user.example.invalid/internal/v1/users/eligibility',()=>new Promise((a,b)=>{resolve=a;reject=b;}));
  t.mock.method(globalThis,'fetch',async()=>{dispatches++;throw Error('Late dispatch');});
  const observe=e=>unhandled.push(e);process.on('unhandledRejection',observe);
  let guard;
  try{
   const work=authority.requireWrite({accountId:'test-account',audience:'MARKETPLACE'},'SUBMIT_APPLICATION');
   const watchdog=new Promise((_,fail)=>{guard=setTimeout(()=>fail(Error('Exceeded 4000ms bound')),4000);});
   await assert.rejects(()=>Promise.race([work,watchdog]),e=>e.getStatus?.()===503&&e.getResponse().code==='USER_UNAVAILABLE');
   if(late==='resolve')resolve('a.b.c');else reject(Error('Late provider failure'));
   await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));
   assert.equal(dispatches,0);assert.deepEqual(unhandled,[]);
  }finally{clearTimeout(guard);process.removeListener('unhandledRejection',observe);t.mock.restoreAll();}
 });
});
