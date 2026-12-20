const {test}=require('node:test'),assert=require('node:assert/strict');
const {phase3ChatComposition}=require('../dist/phase3-composition');
const env=()=>({NODE_ENV:'test',CHAT_ACCEPTING_COMPOSITION:'true',CHAT_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',PORT:'3015',CHAT_SESSION_COOKIE_NAME:'fixture_session',CHAT_BROWSER_ORIGIN:'https://fixture.test',CHAT_SOCKET_ORIGINS:'https://fixture.test'});
const request=cookie=>({headersDistinct:{cookie:[cookie]}});
const socket=cookie=>({request:request(cookie),handshake:{auth:{},query:{EIO:'4',transport:'websocket'},headers:{origin:'https://fixture.test'}}});
const session=()=>({accountId:'worker',serviceId:'verified-chat',sessionId:'original-session',expiresAt:Date.now()+60000});
const ports=()=>({async admitCookie(){return session()},async current(s){return s},async conversation(s,assignmentId){return {assignmentId,workerId:s.accountId,publisherId:'publisher'}}});
test('normal host remains denied; opt-in requires environment, exact origin,3015 and independent ports',()=>{
  assert.equal(phase3ChatComposition({}),undefined);assert.throws(()=>phase3ChatComposition(env()));
  for(const patch of [{NODE_ENV:'production'},{CHAT_RUNTIME_PROFILE:'DISABLED'},{PORT:'3012'},{CHAT_SESSION_COOKIE_NAME:'__Host-gigzlk-recovery'},{CHAT_BROWSER_ORIGIN:'https://foreign.test'},{CHAT_ACCEPTING_COMPOSITION:'yes'}])assert.throws(()=>phase3ChatComposition({...env(),...patch},ports()));
});
test('cookie admission is consumed once and never accepts account/token query or duplicate cookies',async()=>{
  const p=ports();let admissions=0;p.admitCookie=async selector=>{assert.equal(selector,'a'.repeat(64));admissions++;return session()};const c=phase3ChatComposition(env(),p),a=await c.socketAuthority.admit(socket('fixture_session='+'a'.repeat(64)));
  await a.verify();await a.verify();assert.equal(admissions,1);
  for(const cookie of ['', 'fixture_session=short','fixture_session='+'a'.repeat(64)+'; fixture_session='+'b'.repeat(64)])await assert.rejects(c.socketAuthority.admit(socket(cookie)));
  const injected=socket('fixture_session='+'a'.repeat(64));injected.handshake.auth={accountId:'worker'};await assert.rejects(c.socketAuthority.admit(injected));injected.handshake.auth={};injected.handshake.query.token='secret';await assert.rejects(c.socketAuthority.admit(injected));
});
test('current session changes, revocation, dependency failure and wrong assignment cannot authorize conversation',async()=>{
  const p=ports();const c=phase3ChatComposition(env(),p),a=await c.socketAuthority.admit(socket('fixture_session='+'a'.repeat(64))),principal=await a.verify();
  assert.equal((await a.requireConversation(principal,'assignment')).workerId,'worker');
  // Mutating methods after composition cannot replace captured trusted functions.
  let allowed=true;const live=ports();live.current=async s=>{if(!allowed)throw Error('Revoked');return s};
  const b=await phase3ChatComposition(env(),live).socketAuthority.admit(socket('fixture_session='+'a'.repeat(64)));allowed=false;await assert.rejects(b.verify());
  const mismatch=ports();mismatch.current=async s=>({...s,accountId:'publisher'});await assert.rejects(phase3ChatComposition(env(),mismatch).socketAuthority.admit(socket('fixture_session='+'a'.repeat(64))));
  const foreign=ports();foreign.conversation=async()=>({assignmentId:'different',workerId:'worker',publisherId:'publisher'});const f=await phase3ChatComposition(env(),foreign).socketAuthority.admit(socket('fixture_session='+'a'.repeat(64)));await assert.rejects(f.requireConversation(await f.verify(),'assignment'));
});
test('action-specific checks remain separate from membership and cookie does not grant notification pushes',async()=>{
  const p=ports(),actions=[];p.conversation=async(s,id,action)=>{actions.push(action);if(action==='SEND')throw Error('No send grant');return {assignmentId:id,workerId:'worker',publisherId:'publisher'}};
  const c=phase3ChatComposition(env(),p),a=await c.socketAuthority.admit(socket('fixture_session='+'a'.repeat(64))),principal=await a.verify();
  await a.requireAction(principal,'assignment','HISTORY');await assert.rejects(a.requireAction(principal,'assignment','SEND'));assert.deepEqual(actions,['HISTORY','SEND']);await assert.rejects(c.socketAuthority.notification(principal,'fixture'));
});

test('cookie recovery adapter cannot authorize HTTP writes or foreign-origin history',async()=>{
  const c=phase3ChatComposition(env(),ports());const req=request('fixture_session='+'a'.repeat(64));req.method='POST';req.url='/internal/v1/chat/conversations';req.headersDistinct.origin=['https://fixture.test'];
  assert.throws(()=>c.httpAuthority.forRequest(req));req.method='GET';req.url='/internal/v1/chat/conversations/11111111-1111-4111-8111-111111111111/messages?after=0';
  req.headersDistinct.origin=['https://foreign.test'];assert.throws(()=>c.httpAuthority.forRequest(req));req.headersDistinct.origin=['https://fixture.test'];
  assert.equal((await c.httpAuthority.forRequest(req).verify()).accountId,'worker');
});

test('host relay requires independent opt-in/publication authority, even with accepted cookie/session ports',async()=>{
  const {createPhase3ChatGateway}=require('../dist/phase3-composition'),{createServer}=require('node:http');let sql=0;
  const host=createPhase3ChatGateway(createServer(),{async connect(){sql++;throw Error('No DB')}},env(),()=>true,ports());
  try{await assert.rejects(host.redactions.runOnce());assert.equal(sql,0)}finally{await host.gateway.close()}
});

test('compound boundaries invoke one fresh provider, pin identity and never reuse a decision',async()=>{
 const p=ports();let fresh=0,allowed=true;const current=async s=>{fresh++;if(!allowed)throw Error('Revoked');return s};
 p.current=current;p.authorizeAction=async(s,id,action)=>{await current(s);if(action!=='SEND')throw Error('Wrong action');return {assignmentId:id,workerId:s.accountId,publisherId:'publisher'}};
 const a=await phase3ChatComposition(env(),p).socketAuthority.admit(socket('fixture_session='+'a'.repeat(64)));fresh=0;
 p.authorizeAction=async()=>{throw Error('Replaced untrusted method')};
 const principal=a.admittedPrincipal;assert.ok(Object.isFrozen(principal));
 assert.equal((await a.authorizeAction(principal,'assignment','SEND')).workerId,'worker');assert.equal(fresh,1);
 await a.authorizeAction(principal,'assignment','SEND');assert.equal(fresh,2);
 allowed=false;await assert.rejects(a.authorizeAction(principal,'assignment','SEND'));assert.equal(fresh,3);
 await assert.rejects(a.authorizeAction({...principal,accountId:'publisher'},'assignment','SEND'));assert.equal(fresh,3);
});
