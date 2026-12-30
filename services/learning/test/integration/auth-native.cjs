// Real native Auth/replay/session and restricted Learning SQL+HTTP. Delegation,
// custody and local revocation registry are explicit disposable authorizer fixtures;
// this is not an approved BFF wire format, runtime registration or restore fence.
require('../../../auth/node_modules/reflect-metadata');
const assert=require('node:assert/strict'),{test}=require('node:test');
const {generateKeyPairSync,randomUUID,randomBytes,sign}=require('node:crypto');
const {mkdtempSync,writeFileSync,rmSync,readFileSync}=require('node:fs'),{tmpdir}=require('node:os'),{join}=require('node:path');
const {Pool}=require('../../node_modules/pg');
const {NestFactory}=require('../../../auth/node_modules/@nestjs/core');
const {AppModule}=require('../../../auth/dist/app.module');
const {configureHttp}=require('../../../auth/dist/configure-http');
const {DatabaseService}=require('../../../auth/dist/database.service');
const {MarketplaceSessionService}=require('../../../auth/dist/sessions/marketplace-session.service');
const {AccessSigningKeyService}=require('../../../auth/dist/access-tokens/access-signing-key.service');
const {validateServiceAssertion}=require('../../../auth/dist/service-auth/assertion-validator');
const {sessionControlFixture}=require('../../../auth/scripts/session-control-fixture.cjs');
const {HttpException}=require('../../node_modules/@nestjs/common');
const {createLearningSessionClient}=require('../../dist/auth-session-client');
const {createLearningDelegationBridge}=require('../../dist/delegation-bridge');
const {createLearningReadAuthority}=require('../../dist/auth-read-authority');
const {createLearningReadHost,requireLearningReadRole}=require('../../dist/read-host');
const {LearningModule}=require('../../dist/learning.module');
const {DomainErrors}=require('../../dist/http-boundary');
function signed(issuer,audience,keys,kid,jti=randomBytes(16).toString('hex')){const now=Math.floor(Date.now()/1000),e=v=>Buffer.from(JSON.stringify(v)).toString('base64url');const data=e({alg:'RS256',typ:'gigzlk-service-assertion+jwt',kid})+'.'+e({iss:issuer,sub:issuer,aud:audience,iat:now,exp:now+30,jti});return{jti,token:data+'.'+sign('sha256',Buffer.from(data),keys.privateKey).toString('base64url')};}
test('Learning read admission uses registered BFF delegation and current native Auth without granting writes',async t=>{
 const authUrl=new URL(process.env.DATABASE_URL),learningUrl=new URL(process.env.LEARNING_TEST_DATABASE_URL);
 assert.equal(authUrl.pathname,'/gigzlk_auth_ci');assert.equal(learningUrl.pathname,'/gigzlk_learning_test');
 const envNames=['NODE_ENV','AUTH_LEARNING_SERVICE_ISSUER','AUTH_OPERATIONS_SERVICE_ISSUER','AUTH_MARKETPLACE_SERVICE_ISSUER','AUTH_MARKETPLACE_BFF_ISSUER','AUTH_ADMIN_BFF_ISSUER','AUTH_ASSERTION_KEYS_FILE','AUTH_ACCESS_SIGNING_KID','AUTH_ACCESS_PRIVATE_KEY_FILE','AUTH_ACCESS_PUBLIC_KEY_FILE','AUTH_ACCESS_TOKEN_ISSUER'];
 const old=new Map(envNames.map(k=>[k,process.env[k]])),directory=mkdtempSync(join(tmpdir(),'learning-auth-keys-'));
 const bff='urn:gigzlk:local:bff:marketplace',learning='urn:gigzlk:local:service:learning',authAudience='urn:gigzlk:local:auth',learningAudience='urn:gigzlk:local:learning';
 const serviceKeys=generateKeyPairSync('rsa',{modulusLength:2048}),accessKeys=generateKeyPairSync('rsa',{modulusLength:2048}),bffKeys=generateKeyPairSync('rsa',{modulusLength:2048});
 const schema='learning_auth_'+randomUUID().replaceAll('-',''),role='gigzlk_learning_read_runtime';
 const account=randomUUID(),course=randomUUID(),lesson=randomUUID();let db,authApp,learningApp,releaseControl,owner,scoped,restricted,registry,runtimeCreated=false,bridgeProvisioned=false;
 let localCurrent=true,localSessionRevoked=false,sessionLookups=0;const bridgeCustody=new Map(),custody=new Map(),denied=new Set(),evidence=[];
 const write=(name,text)=>{const file=join(directory,name);writeFileSync(file,text,{flag:'wx',mode:0o600});return file;};
 try{
  process.env.NODE_ENV='test';for(const k of ['AUTH_OPERATIONS_SERVICE_ISSUER','AUTH_MARKETPLACE_SERVICE_ISSUER','AUTH_MARKETPLACE_BFF_ISSUER','AUTH_ADMIN_BFF_ISSUER'])delete process.env[k];
  process.env.AUTH_LEARNING_SERVICE_ISSUER=learning;process.env.AUTH_ACCESS_TOKEN_ISSUER=authAudience;process.env.AUTH_ACCESS_SIGNING_KID='access-v1';
  process.env.AUTH_ACCESS_PRIVATE_KEY_FILE=write('access-private.pem',accessKeys.privateKey.export({type:'pkcs8',format:'pem'}));
  process.env.AUTH_ACCESS_PUBLIC_KEY_FILE=write('access-public.pem',accessKeys.publicKey.export({type:'spki',format:'pem'}));
  // Exercise the checked-in, public-key-only Auth receiver template rather than
  // maintaining an independent registration shape in this integration fixture.
  const registrationTemplate=JSON.parse(readFileSync(join(__dirname,'../../../auth/config/examples/learning-assertion-keys.template.json'),'utf8'));
  assert.deepEqual(registrationTemplate.map(({issuer,subject,audience})=>({issuer,subject,audience})),[{issuer:learning,subject:learning,audience:authAudience}]);
  assert.equal(registrationTemplate[0].keys[0].pem,'REPLACE_WITH_REVIEWED_PUBLIC_PEM');
  registrationTemplate[0].keys=[{kid:'learning-v1',pem:serviceKeys.publicKey.export({type:'spki',format:'pem'})}];
  process.env.AUTH_ASSERTION_KEYS_FILE=write('assertion-keys.json',JSON.stringify(registrationTemplate));
  db=new DatabaseService();releaseControl=await sessionControlFixture(db);
  await db.client.account.create({data:{id:account,email:'learning-'+account+'@example.invalid',emailNormalized:'learning-'+account+'@example.invalid',passwordHash:'TEST_ONLY_NOT_A_CREDENTIAL',status:'ACTIVE',emailVerifiedAt:new Date()}});
  const authenticatedAt=new Date(Date.now()-1000),session=await new MarketplaceSessionService(db).createForAccount(account,authenticatedAt,1,1);
  authApp=await NestFactory.create(AppModule,{logger:false,abortOnError:false});configureHttp(authApp);await authApp.listen(0,'127.0.0.1');const authOrigin=await authApp.getUrl();
  const access=authApp.get(AccessSigningKeyService).sign({issuer:authAudience,accountId:account,sessionId:session.sessionId,sessionExpiresAt:session.sessionExpiresAt,authenticatedAt});
  const env={NODE_ENV:'test',LEARNING_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION'};
  const sessions=createLearningSessionClient(env,{authOrigin,allowLoopbackHttp:true,issuer:learning,subject:learning,authAudience,keyId:'learning-v1',privateKey:serviceKeys.privateKey,timeoutMs:2000,maxInFlight:4},()=>{if(!localCurrent)throw Error('Fixture registration unavailable');});
  const lookup={async check(...args){sessionLookups++;return sessions.check(...args);}};
  owner=new Pool({connectionString:learningUrl.href});await owner.query('CREATE SCHEMA '+schema);
  scoped=new Pool({connectionString:learningUrl.href,options:'-c search_path='+schema});
  for(const file of ['001_catalog.sql','002_progress.sql','003_assessments.sql','004_badges_media.sql'])await scoped.query(readFileSync(join(__dirname,'../../migrations',file),'utf8'));
  await scoped.query("INSERT INTO learning_course(id,revision,state,title,lessons) VALUES($1,3,'PUBLISHED','Native authorised summary',$2)",[course,JSON.stringify([{id:lesson,title:'Title',body:'PRIVATE_LESSON_BODY',videoUrl:'https://example.invalid/private'}])]);
  await scoped.query("INSERT INTO learning_course_version(course_id,revision,title,lessons) VALUES($1,3,'Native authorised summary',$2)",[course,JSON.stringify([{id:lesson,title:'Title',body:'PRIVATE_LESSON_BODY'}])]);
  await scoped.query('UPDATE learning_course SET published_revision=3 WHERE id=$1',[course]);
  await scoped.query('INSERT INTO learning_enrolment(course_id,learner_id,published_revision,revision,acknowledged_lessons) VALUES($1,$2,3,1,$3)',[course,account,[]]);
  const password=randomBytes(24).toString('hex');await owner.query('CREATE ROLE '+role+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD '"+password+"'");runtimeCreated=true;
  // Apply the reviewed owner/runtime split, including final function ACL validation.
  // Never give the runtime UPDATE, mutation, ownership or DDL privileges.
  await scoped.query(readFileSync(join(__dirname,'../../migrations/005_read_locks.sql'),'utf8'));bridgeProvisioned=true;
  const runtimeUrl=new URL(learningUrl.href);runtimeUrl.username=role;runtimeUrl.password=password;
  restricted=new Pool({connectionString:runtimeUrl.href,options:'-c search_path='+schema});await requireLearningReadRole(restricted);
  // Fixture authorizer lives in a separate Auth DB schema and never stores raw
  // credentials. Only this test operator owns it; Learning runtime has no access.
  registry=new Pool({connectionString:authUrl.href});await registry.query('CREATE SCHEMA '+schema);
  await registry.query('CREATE TABLE '+schema+'.invocation(issuer text,invocation_id text,binding jsonb,association jsonb,consumed_at timestamptz,PRIMARY KEY(issuer,invocation_id))');
  const registration={id:'bff-learning-read-v1',version:1,issuer:bff,subject:bff,audience:learningAudience,authAudience,callerScope:'marketplace-learning-read-v1',restoreEpoch:randomUUID(),preflightMs:3000};
  const path=suffix=>'/api/v1/learning/courses/'+course+(suffix??'');
  const invoke=async(suffix='',patch={},key=bffKeys)=>{const proof=signed(bff,learningAudience,key,'bff-v1');const now=Date.now();const binding={invocationId:proof.jti,registrationId:registration.id,registrationVersion:registration.version,callerIssuer:bff,callerSubject:bff,serviceAudience:learningAudience,callerScope:registration.callerScope,delegationId:'operator-'+proof.jti,delegationVersion:1,restoreEpoch:registration.restoreEpoch,method:'GET',path:path(suffix),courseId:course,learnerId:account,sessionId:session.sessionId,actions:[suffix?'READ_PROGRESS':'READ','DISCLOSE'],issuedAt:now,expiresAt:now+15000,accessExpiresAt:access.accessExpiresAt.getTime(),...patch};
    const {preflightMs,...registrationTicket}=registration;
    const originalBinding={callerIssuer:bff,serviceAudience:authAudience,application:'MARKETPLACE',contextBinding:randomUUID(),operationId:randomUUID(),bffEpoch:randomUUID(),selectionGeneration:1,operationFence:1,admission:{namespaceId:randomUUID(),epoch:randomUUID(),attemptComponent:randomUUID(),attemptId:randomUUID()}};
    const ticket={invocationId:proof.jti,registration:registrationTicket,binding:originalBinding,authenticatedContextId:randomUUID(),authenticatedEpoch:randomUUID(),method:binding.method,path:binding.path,courseId:binding.courseId,actions:binding.actions,learnerId:binding.learnerId,sessionId:binding.sessionId,accessExpiresAt:binding.accessExpiresAt,sessionExpiresAt:session.sessionExpiresAt.getTime(),issuedAt:binding.issuedAt,expiresAt:binding.expiresAt};
    const association={ticket,delegationId:binding.delegationId,delegationVersion:binding.delegationVersion};
    bridgeCustody.set(proof.jti,{binding:originalBinding,authenticatedContextId:ticket.authenticatedContextId,authenticatedEpoch:ticket.authenticatedEpoch,learnerId:account,sessionId:session.sessionId,state:'ENABLED',accessToken:access.accessToken,accessExpiresAt:ticket.accessExpiresAt,sessionExpiresAt:ticket.sessionExpiresAt});
    custody.set(proof.jti,access.accessToken);await registry.query('INSERT INTO '+schema+'.invocation(issuer,invocation_id,binding,association,consumed_at) VALUES($1,$2,$3::jsonb,$4::jsonb,NULL)',[bff,proof.jti,JSON.stringify(binding),JSON.stringify(association)]);return proof;};
  const admission={assertCurrent(){if(!localCurrent)throw Error('Fixture protected control revoked');},
   async admit(request,target,signal){signal.throwIfAborted();const headers=[];for(let i=0;i<request.rawHeaders.length;i+=2)if(request.rawHeaders[i].toLowerCase()==='authorization')headers.push(request.rawHeaders[i+1]);
    if(headers.length!==1||!/^Bearer [A-Za-z0-9_.-]+$/.test(headers[0]))throw new HttpException({code:'SERVICE_AUTH_INVALID'},401);
    let verified;try{verified=validateServiceAssertion(headers[0].slice(7),new Map([[bff,{issuer:bff,subject:bff,audience:learningAudience,keys:new Map([['bff-v1',bffKeys.publicKey]])}]]));}catch{throw new HttpException({code:'SERVICE_AUTH_INVALID'},401);}
    const result=await registry.query('UPDATE '+schema+".invocation SET consumed_at=clock_timestamp() WHERE issuer=$1 AND invocation_id=$2 AND consumed_at IS NULL AND binding->>'path'=$3 RETURNING binding",[verified.issuer,verified.jti,target.path]);
    if(result.rows.length!==1)throw new HttpException({code:'SERVICE_AUTH_INVALID'},401);
    const binding=result.rows[0].binding,accessToken=custody.get(verified.jti);if(!accessToken)throw new HttpException({code:'AUTH_UNAVAILABLE'},503);
    return Object.freeze({...binding,accessToken});},
   requireCurrent(e,action){assert.equal(Object.hasOwn(e,'accessToken'),false);evidence.push(e);if(localSessionRevoked)throw new HttpException({code:'SESSION_INVALID'},401);if(denied.has(action))throw new HttpException({code:'FORBIDDEN'},403);},};
  const ports=createLearningReadAuthority(env,registration,admission,lookup),composition=createLearningReadHost(env,restricted,ports);
  learningApp=await NestFactory.create(LearningModule.withPool(restricted,composition),{logger:false,abortOnError:false});learningApp.useGlobalFilters(new DomainErrors());await learningApp.listen(0,'127.0.0.1');const learningOrigin=await learningApp.getUrl();
  const request=(proof,suffix='',extra={})=>fetch(learningOrigin+path(suffix),{headers:{...(proof?{Authorization:'Bearer '+proof.token}:{}),...extra}});
  await t.test('scoped Learning caller succeeds on Auth session check but has no login/logout/refresh grants',async()=>{
    const facts=await sessions.check(access.accessToken,new AbortController().signal);assert.equal(facts.accountId,account);assert.equal(facts.sessionId,session.sessionId);
    const wrongAudience=createLearningSessionClient(env,{authOrigin,allowLoopbackHttp:true,issuer:learning,subject:learning,authAudience:learningAudience,keyId:'learning-v1',privateKey:serviceKeys.privateKey,timeoutMs:2000,maxInFlight:1},()=>{});
    await assert.rejects(()=>wrongAudience.check(access.accessToken,new AbortController().signal),e=>e.getStatus()===503&&e.getResponse().code==='AUTH_UNAVAILABLE');
    const receiver=authApp.get(require('../../../auth/dist/service-auth/internal-auth-http.service').InternalAuthHttpService);
    for(const route of ['login','refresh','logout','logout-all'])await assert.rejects(()=>receiver.execute({method:'POST',originalUrl:'/internal/v1/auth/'+route,rawHeaders:['Authorization','Bearer '+signed(learning,authAudience,serviceKeys,'learning-v1').token]},()=>assert.fail('Learning must not gain mutation authority'),'marketplace'),e=>e.getStatus()===403&&e.getResponse().code==='SERVICE_ACCESS_DENIED');
  });
  await t.test('unregistered Learning signing key and kid cannot reach native session lookup',async()=>{
    const rogue=generateKeyPairSync('rsa',{modulusLength:2048});
    for(const [keys,kid] of [[rogue,'learning-v1'],[serviceKeys,'unregistered-key']]){
      const proof=signed(learning,authAudience,keys,kid);
      const response=await fetch(authOrigin+'/internal/v1/auth/session/check',{method:'POST',headers:{Authorization:'Bearer '+proof.token,'Content-Type':'application/json'},body:JSON.stringify({accessToken:access.accessToken})});
      assert.equal(response.status,401);assert.equal((await response.json()).code,'SERVICE_AUTH_INVALID');
      assert.equal(await db.client.serviceAssertionReplay.count({where:{issuer:learning,jti:proof.jti}}),0);
    }
  });
  await t.test('session revoked during native replay lock wait is rejected after admission settles',async()=>{
    const blockerPool=new Pool({connectionString:authUrl.href}),blocker=await blockerPool.connect();
    let response;
    try{
      await blocker.query('BEGIN');
      await blocker.query('LOCK TABLE "ServiceAssertionReplay" IN SHARE MODE');
      const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const proof=signed(learning,authAudience,serviceKeys,'learning-v1');
      response=fetch(authOrigin+'/internal/v1/auth/session/check',{method:'POST',signal:AbortSignal.timeout(5000),headers:{Authorization:'Bearer '+proof.token,'Content-Type':'application/json'},body:JSON.stringify({accessToken:access.accessToken})});
      // Consume possible timeout rejection even if the observation assertion fails.
      void response.catch(()=>{});
      const until=Date.now()+2500;let waiting=false;
      while(Date.now()<until){
        const rows=await blockerPool.query("SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND query LIKE '%ServiceAssertionReplay%'",[pid]);
        if(rows.rowCount){waiting=true;break;}
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.equal(waiting,true,'must observe an actual PostgreSQL replay lock wait');
      await db.client.authSession.update({where:{id:session.sessionId},data:{revokedAt:new Date()}});
      await blocker.query('COMMIT');
      const result=await response;assert.equal(result.status,401);assert.equal((await result.json()).code,'SESSION_INVALID');
      assert.equal(await db.client.serviceAssertionReplay.count({where:{issuer:learning,jti:proof.jti}}),1);
    }finally{
      try{await blocker.query('ROLLBACK');}finally{blocker.release();await blockerPool.end();}
      if(response)await response.catch(()=>{});
      // Restore only this disposable fixture session for the following subtests.
      await db.client.authSession.update({where:{id:session.sessionId},data:{revokedAt:null}});
    }
    assert.equal((await sessions.check(access.accessToken,new AbortController().signal)).status,'ACTIVE');
  });
  await t.test('local registration withdrawal during native lookup withholds otherwise active session facts',async()=>{
    const blockerPool=new Pool({connectionString:authUrl.href}),blocker=await blockerPool.connect();let lookup;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE "ServiceAssertionReplay" IN SHARE MODE');
      const pid=(await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      lookup=sessions.check(access.accessToken,new AbortController().signal);void lookup.catch(()=>{});
      const until=Date.now()+1500;let waiting=false;
      while(Date.now()<until){
        if((await blockerPool.query("SELECT 1 FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) AND query LIKE '%ServiceAssertionReplay%'",[pid])).rowCount){waiting=true;break;}
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      assert.equal(waiting,true,'must observe native lookup before withdrawing local registration');
      localCurrent=false;await blocker.query('COMMIT');
      await assert.rejects(()=>lookup,e=>e.getStatus()===503&&e.getResponse().code==='AUTH_UNAVAILABLE');
    }finally{
      try{await blocker.query('ROLLBACK');}finally{blocker.release();await blockerPool.end();}
      if(lookup)await lookup.catch(()=>{});localCurrent=true;
    }
    assert.equal((await sessions.check(access.accessToken,new AbortController().signal)).status,'ACTIVE');
  });
  await t.test('registered BFF invocation returns only safe published-course summary through SELECT-only runtime',async()=>{
    const result=await request(await invoke());assert.equal(result.status,200);assert.deepEqual(await result.json(),{id:course,revision:3,state:'PUBLISHED',title:'Native authorised summary',publishedRevision:3,lessons:[{id:lesson}]});assert.ok(evidence.length);assert.equal(Object.hasOwn(evidence[0],'accessToken'),false);
  });
  await t.test('new bridge composes native Auth validation, retained SQL admission, custody and restricted read locks',async()=>{
    const stamp=Date.now();let revision=1,independent=true;const control=()=>({authorityId:'fixture-external',restoreEpoch:registration.restoreEpoch,revision,issuedAt:stamp,expiresAt:stamp+30000,state:'CURRENT'});
    const bridge=createLearningDelegationBridge(env,registration,{authorityId:'fixture-external',maxControlAgeMs:30000,maxInFlight:2,maxRetained:16},{
      verifyServiceAssertion(token,expected){return validateServiceAssertion(token,new Map([[bff,{...expected,keys:new Map([['bff-v1',bffKeys.publicKey]])}]]));},
      async consumeInvocation(v,target,signal){signal.throwIfAborted();const result=await registry.query('UPDATE '+schema+".invocation SET consumed_at=clock_timestamp() WHERE issuer=$1 AND invocation_id=$2 AND consumed_at IS NULL AND binding->>'path'=$3 RETURNING association",[v.issuer,v.jti,target.path]);if(result.rows.length!==1)throw Error('Missing/consumed invocation');return result.rows[0].association;},
      async readCustody(a){return bridgeCustody.get(a.ticket.invocationId);},readLocalControl:control,
      assertIndependentCurrent(c){if(!independent||c.revision!==revision)throw Error('Independent fixture fenced');},
      requireCurrent(a,action){if(denied.has(action)||a.ticket.learnerId!==account)throw Error('Delegation revoked');},
    });
    const readPorts=createLearningReadAuthority(env,registration,bridge,lookup),host=createLearningReadHost(env,restricted,readPorts);
    const app=await NestFactory.create(LearningModule.withPool(restricted,host),{logger:false,abortOnError:false});app.useGlobalFilters(new DomainErrors());await app.listen(0,'127.0.0.1');
    try{
      for(const suffix of ['','/progress']){const proof=await invoke(suffix);const response=await fetch((await app.getUrl())+path(suffix),{headers:{Authorization:'Bearer '+proof.token}});assert.equal(response.status,200);}
      const req=async p=>fetch((await app.getUrl())+path(),{headers:{Authorization:'Bearer '+p.token}});
      const original=await invoke();assert.equal((await req(original)).status,200);assert.equal((await req(original)).status,401);
      const foreign=await invoke('',{learnerId:randomUUID()});assert.equal((await req(foreign)).status,503);
      const corrupt=await invoke();bridgeCustody.get(corrupt.jti).authenticatedEpoch=randomUUID();assert.equal((await req(corrupt)).status,503);
      const invalidKeys=generateKeyPairSync('rsa',{modulusLength:2048});assert.equal((await req(await invoke('',{},invalidKeys))).status,401);
      independent=false;const failed=await req(await invoke());assert.equal(failed.status,503);assert.deepEqual(await failed.json(),{code:'DOMAIN_UNAVAILABLE'});independent=true;
      revision=2;bridge.assertCurrent();revision=1;assert.throws(()=>bridge.assertCurrent(),e=>e.getStatus()===503);
      await requireLearningReadRole(restricted);
    }finally{await app.close();}
  });
  await t.test('browser headers, forged signatures, changed delegation and replay do not grant read authority',async()=>{
    const before=sessionLookups;
    const spoof=await request(null,'',{'X-Learner-Id':account,'X-Session-Id':session.sessionId,'X-Role':'ADMIN'});assert.equal(spoof.status,401);assert.equal((await spoof.json()).code,'SERVICE_AUTH_INVALID');
    const wrongKeys=generateKeyPairSync('rsa',{modulusLength:2048});assert.equal((await request(await invoke('',{},wrongKeys))).status,401);
    assert.equal((await request(await invoke('',{learnerId:randomUUID()}))).status,503);
    const original=await invoke();assert.equal((await request(original)).status,200);const consumed=await request(original);assert.equal(consumed.status,401);assert.equal((await consumed.json()).code,'SERVICE_AUTH_INVALID');assert.ok(sessionLookups>before);
  });
  await t.test('local disclosure/action revocation denies without network inside checkpoints',async()=>{
    const source=await invoke();const req={method:'GET',url:path(),rawHeaders:['Authorization','Bearer '+source.token]};const proof=await ports.authenticate(req);const identity=await ports.resolve(proof),calls=sessionLookups;
    denied.add('DISCLOSE');assert.throws(()=>ports.requireRead(proof,'DISCLOSE',{courseId:course,...identity}),e=>e.getStatus()===403);assert.equal(sessionLookups,calls);denied.clear();
  });
  await t.test('scoped lock bridge permits authorised progress without runtime mutation privileges',async()=>{
    const before=(await scoped.query('SELECT * FROM learning_enrolment')).rows;
    const result=await request(await invoke('/progress'),'/progress');assert.equal(result.status,200);
    assert.deepEqual(await result.json(),{courseId:course,revision:1,publishedRevision:3,status:'IN_PROGRESS',evidence:'SELF_REPORTED_LESSON_ACKNOWLEDGEMENT',acknowledgedLessons:[],lessonCount:1});
    for(const sql of ['UPDATE learning_course SET title=title','INSERT INTO learning_course(id) VALUES(gen_random_uuid())','DELETE FROM learning_enrolment','CREATE TABLE forbidden(id int)','SELECT id FROM learning_course FOR SHARE'])
      await assert.rejects(()=>restricted.query(sql),error=>error.code==='42501');
    assert.deepEqual((await scoped.query('SELECT * FROM learning_enrolment')).rows,before);await requireLearningReadRole(restricted);
  });
  await t.test('progress remains learner-bound and denies draft/archive or revoked action disclosure',async()=>{
    const before=(await scoped.query('SELECT * FROM learning_enrolment')).rows;
    const foreign=await request(await invoke('/progress',{learnerId:randomUUID()}),'/progress');assert.equal(foreign.status,503);
    try {
      for(const state of ['DRAFT','ARCHIVED']) {
        await scoped.query('UPDATE learning_course SET state=$2 WHERE id=$1',[course,state]);
        for(const suffix of ['','/progress'])assert.equal((await request(await invoke(suffix),suffix)).status,403);
      }
    } finally {await scoped.query("UPDATE learning_course SET state='PUBLISHED' WHERE id=$1",[course]);}
    for(const action of ['READ_PROGRESS','DISCLOSE']) {
      denied.add(action);
      try {assert.equal((await request(await invoke('/progress'),'/progress')).status,403);}
      finally {denied.delete(action);}
    }
    assert.deepEqual((await scoped.query('SELECT * FROM learning_enrolment')).rows,before);
  });
  await t.test('actual Auth access/session expiry and persisted revocation fail closed',async()=>{
    await db.client.authSession.update({where:{id:session.sessionId},data:{expiresAt:new Date(Date.now()-1000)}});
    const expired=await request(await invoke());assert.equal(expired.status,401);assert.equal((await expired.json()).code,'SESSION_INVALID');
    await db.client.authSession.update({where:{id:session.sessionId},data:{expiresAt:session.sessionExpiresAt,revokedAt:new Date()}});
    const revoked=await request(await invoke());assert.equal(revoked.status,401);assert.equal((await revoked.json()).code,'SESSION_INVALID');
    const revokedProgress=await request(await invoke('/progress'),'/progress');assert.equal(revokedProgress.status,401);assert.equal((await revokedProgress.json()).code,'SESSION_INVALID');
    localSessionRevoked=true;const captured=evidence[0],calls=sessionLookups;assert.throws(()=>admission.requireCurrent(captured,'READ'),e=>e.getStatus()===401);assert.equal(sessionLookups,calls);
  });
  await t.test('Auth assertion replay is durable and missing Auth authority remains unavailable',async()=>{
    const original=signed(learning,authAudience,serviceKeys,'learning-v1');const post=()=>fetch(authOrigin+'/internal/v1/auth/session/check',{method:'POST',headers:{Authorization:'Bearer '+original.token,'Content-Type':'application/json'},body:JSON.stringify({accessToken:access.accessToken})});
    await post();const replay=await post();assert.equal(replay.status,401);assert.equal((await replay.json()).code,'SERVICE_AUTH_INVALID');
    await authApp.close();authApp=undefined;const unavailable=await request(await invoke());assert.equal(unavailable.status,503);assert.equal((await unavailable.json()).code,'DOMAIN_UNAVAILABLE');await assert.rejects(()=>sessions.check(access.accessToken,new AbortController().signal),e=>e.getStatus()===503&&e.getResponse().code==='AUTH_UNAVAILABLE');
  });
 }finally{
  await learningApp?.close();await authApp?.close();await restricted?.end();await scoped?.end();
  if(owner){
    await owner.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');
    const owned=[...(bridgeProvisioned?['gigzlk_learning_lock_owner']:[]),...(runtimeCreated?[role]:[])];
    if(owned.length){await owner.query('DROP OWNED BY '+owned.join(','));await owner.query('DROP ROLE '+owned.join(','));}
    await owner.end();
  }
  if(registry){await registry.query('DROP SCHEMA IF EXISTS '+schema+' CASCADE');await registry.end();}
  if(db){await db.client.serviceAssertionReplay.deleteMany({where:{issuer:learning}});await db.client.authSession.deleteMany({where:{accountId:account}});await db.client.account.deleteMany({where:{id:account}});if(releaseControl)await releaseControl();await db.onModuleDestroy();}
  for(const k of envNames){if(old.get(k)===undefined)delete process.env[k];else process.env[k]=old.get(k);}
  rmSync(directory,{recursive:true,force:true});
 }
});
