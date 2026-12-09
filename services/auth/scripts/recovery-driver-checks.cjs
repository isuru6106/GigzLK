// Only invoked inside the parent-owned disposable PostgreSQL fixture.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
module.exports = async function driverChecks(c) {
  const { check, runtimePool, runtimeRole, runtimeDb, database, config, grant, committedRecord,
    fenceCount, makeRuntime, serviceProof, path } = c;
  const { RecoveryDomainAttachmentFactory } = require('../dist/recovery-runtime/recovery-domain-attachment.js');
  const { bindRecoveryLifecycle } = require('../dist/recovery-runtime/recovery-lifecycle.js');
  function fixture(mode = 'success') {
    const events = [], entries = new Map(), proof = Object.freeze({ operator: randomUUID() });
    const state = { expired:false, revoked:false, committed:false, disclosed:0 };
    let acknowledge, reached;
    const held = new Promise(resolve => { acknowledge = resolve; });
    const entered = new Promise(resolve => { reached = resolve; });
    let driver;
    // Fault injection wraps a real restricted client without modifying it. Only
    // acknowledgement loss AFTER actual PostgreSQL settlement is injected.
    const pool = new Proxy(runtimePool, { get(target,key) {
      if (key === 'connect') return async () => {
        events.push('ACQUIRE');
        const client = await target.connect();
        return new Proxy(client,{get(connection,property) {
          if (property === 'query') return async (sql,values) => {
            const command = (typeof sql === 'string' ? sql : sql.text).trim().replace(/;\s*$/,'').toUpperCase();
            if (['BEGIN','COMMIT','ROLLBACK'].includes(command)) events.push('SEND:'+command);
            const result = await connection.query(mode === 'rollback-tag' && command === 'COMMIT' ? 'ROLLBACK' : sql,values);
            if (command === 'COMMIT' && result.command === 'COMMIT') {
              state.committed = true;
              if (mode === 'late-commit') state.expired = true;
              if (mode === 'socket-error') connection.emit('error',Error('synthetic connection error after real commit'));
              if (mode === 'hold-ack') { reached(); await held; }
              if (mode === 'lost-ack') throw Error('synthetic loss after real commit');
            }
            return result;
          };
          const value = Reflect.get(connection,property,connection); return typeof value === 'function' ? value.bind(connection) : value;
        }});
      };
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
    }});
    const owner = {
      enterTransaction(context) {
        events.push('ENTER');
        assert.equal(entries.get(context.operationId)?.outcome,undefined);
        const ticket=Object.freeze({id:randomUUID(),context});entries.set(context.operationId,{ticket,outcome:'ACTIVE'});return ticket;
      },
      validate(context,ticket,stage) {
        assert.equal(ticket.context,context);events.push('CHECK:'+stage);
        if(mode==='expire-commit' && stage==='BEFORE_COMMIT') state.expired=true;
        if (state.expired || (mode==='deny-commit' && stage==='BEFORE_COMMIT') ||
          (mode==='deny-mutation' && stage==='BEFORE_FINAL_MUTATION')) throw Error('synthetic permit denied');
      },
      settleTransaction(context,ticket,evidence) {
        assert.equal(ticket.context,context);events.push('SETTLE:'+evidence.kind);
        entries.get(context.operationId).outcome=evidence.kind;
      },
      uncertain(context,ticket) {
        assert.equal(ticket.context,context);events.push('UNCERTAIN');entries.get(context.operationId).outcome='UNCERTAIN';
      },
      async reconcileTransaction(context,ticket,received) {
        assert.equal(received,proof);assert.equal(ticket.context,context);assert.equal(state.committed,true);
        assert.equal(await fenceCount({binding:context.binding}),1);
        entries.get(context.operationId).outcome='COMMIT_CONFIRMED';
        return {kind:'COMMIT_CONFIRMED',evidenceId:'operator:'+ticket.id};
      },
    };
    const attachment={bind(authorization,budget) {
      const lifecycle=bindRecoveryLifecycle({...authorization,invocationId:randomUUID(),ownerFence:1},owner);
      const domainDatabase = new Proxy(runtimeDb,{get(target,key){return key==='pool'?(mode==='owned-pool'?target.pool:pool):Reflect.get(target,key);}});
      const factory=new RecoveryDomainAttachmentFactory(domainDatabase,{value:config});
      assert.equal(factory.domainAttachmentReady,false);
      driver=factory.create({expectedRole:mode==='wrong-role'?'not-the-runtime':runtimeRole,
        expectedDatabase:'gigzlk_auth_refresh_review',bind:()=>({lifecycle,
        executionBudget:{remainingMs:()=>{assert.ok(entries.has(lifecycle.context.operationId));if(mode==='promise-budget')return Promise.reject(Error('not synchronous'));return state.expired?0:900;}},
        afterCommit(){state.disclosed++;if(state.revoked||mode==='deny-disclosure')throw Error('synthetic revoked disclosure');if(mode==='promise-disclosure')return Promise.reject(Error('not synchronous'));},
      })}).bind(authorization,budget);return driver;
    }};
    const dispatch=(record,instance=makeRuntime(runtimeDb),selected=attachment)=>instance.execute('POST',path,
      ['Authorization','Bearer '+serviceProof()],Buffer.from(JSON.stringify({grantId:record.grant.id,grantVersion:1,reference:record.binding})),selected);
    return {events,state,entries,proof,dispatch,attachment,entered,acknowledge,get driver(){return driver;}};
  }
  await check('Auth domain attachment uses the service-owned restricted pool and real grant/session tables while default restore still denies',async()=>{
    const r=await committedRecord(),f=fixture('owned-pool');
    assert.deepEqual(await f.dispatch(r),{...r.binding,status:'AUTH_ADMISSION_CANCELLED'});
    assert.equal(f.driver.status().outcome,'COMMIT_CONFIRMED');
    assert.equal(await fenceCount(r),1);
    assert.ok((await database.client.authSession.findUnique({where:{id:r.fixture.session}})).revokedAt);
    const {RecoveryRestoreAuthority}=require('../dist/recovery-runtime/recovery-store.js');
    const denied=fixture('owned-pool');
    await assert.rejects(()=>denied.dispatch(r,makeRuntime(runtimeDb,new RecoveryRestoreAuthority())),e=>e.getStatus()===503);
    assert.equal(denied.driver,undefined);
    assert.throws(()=>new RecoveryDomainAttachmentFactory(runtimeDb,{value:null}).create({bind(){throw Error('must not run');}}),e=>e.getStatus()===503);
  });
  await check('Auth domain attachment preserves pre-transaction proof and permission mappings without starting driver SQL',async()=>{
    const r=await grant(),f=fixture(),instance=makeRuntime(runtimeDb);
    const body=Buffer.from(JSON.stringify({grantId:r.grant.id,grantVersion:1,reference:r.binding}));
    await assert.rejects(()=>instance.execute('POST',path,['Authorization','Bearer invalid'],body,f.attachment),e=>e.getStatus()===401);
    const missing=Buffer.from(JSON.stringify({grantId:randomUUID(),grantVersion:1,reference:r.binding}));
    await assert.rejects(()=>instance.execute('POST',path,['Authorization','Bearer '+serviceProof()],missing,f.attachment),e=>e.getStatus()===403);
    assert.equal(f.driver,undefined);assert.equal(await fenceCount(r),0);
  });
  await check('Auth domain attachment maps under-lock grant revocation to 503 with confirmed rollback',async()=>{
    const r=await grant(),f=fixture('owned-pool');
    await database.client.authRecoveryWorkerGrant.update({where:{id:r.grant.id},data:{revokedAt:new Date()}});
    await assert.rejects(()=>f.dispatch(r),e=>e.getStatus()===503);
    assert.equal(f.driver.status().outcome,'ROLLBACK_CONFIRMED');assert.equal(await fenceCount(r),0);
  });
  await check('Auth driver validates immediately before real SQL COMMIT and records its command acknowledgement', async()=>{
    const r=await committedRecord(),f=fixture();
    assert.deepEqual(await f.dispatch(r),{...r.binding,status:'AUTH_ADMISSION_CANCELLED'});
    const commit=f.events.indexOf('SEND:COMMIT');assert.ok(commit>0);assert.equal(f.events[commit-1],'CHECK:BEFORE_COMMIT');
    assert.ok(f.events.indexOf('ENTER')<f.events.indexOf('ACQUIRE'));
    assert.equal(f.driver.status().outcome,'COMMIT_CONFIRMED');assert.equal(f.state.disclosed,1);
    assert.ok((await database.client.authSession.findUnique({where:{id:r.fixture.session}})).revokedAt);
    await assert.rejects(()=>f.driver.run(()=>Promise.resolve(),{maxWait:1,timeout:1})); // No second transaction or auto-retry.
  });
  await check('Auth driver denies mutation or pre-COMMIT and confirms real rollback without a fence', async()=>{
    for(const mode of ['deny-mutation','deny-commit','expire-commit','wrong-role','promise-budget']) {
      const r=await grant(),f=fixture(mode);
      await assert.rejects(()=>f.dispatch(r),e=>e.getStatus()===503);
      assert.equal(await fenceCount(r),0);assert.equal(f.events.includes('SEND:COMMIT'),false);
      assert.equal(f.driver.status().outcome,'ROLLBACK_CONFIRMED');assert.equal(f.state.disclosed,0);
    }
  });
  await check('Auth driver preserves submitted-COMMIT uncertainty until fresh exact-scope reconciliation',async()=>{
    const r=await grant(),f=fixture('lost-ack'),instance=makeRuntime(runtimeDb);
    await assert.rejects(()=>f.dispatch(r,instance),e=>e.getStatus()===503);
    assert.equal(f.state.committed,true);assert.equal(await fenceCount(r),1);
    assert.equal(f.driver.status().outcome,'UNCONFIRMED');assert.equal(f.state.disclosed,0);
    assert.equal(f.events.includes('SETTLE:ROLLBACK_CONFIRMED'),false);
    assert.equal(f.entries.get(f.driver.lifecycle.context.operationId).outcome,'UNCERTAIN');
    const entries=f.events.filter(event=>event==='ENTER').length;
    await assert.rejects(()=>f.dispatch(r,instance),e=>e.getStatus()===503);
    assert.equal(f.events.filter(event=>event==='ENTER').length,entries);
    await assert.rejects(()=>f.driver.lifecycle.reconcileTransaction({operator:'wrong'}));
    await f.driver.lifecycle.reconcileTransaction(f.proof);
    assert.equal(f.entries.get(f.driver.lifecycle.context.operationId).outcome,'COMMIT_CONFIRMED');
    assert.equal(await fenceCount(r),1);
    await assert.rejects(()=>f.dispatch(r,instance),e=>e.getStatus()===503); // No implicit local reset after reconciliation.
  });
  await check('Auth driver distinguishes late commit, denied disclosure and ROLLBACK command tags from timely success',async()=>{
    for(const mode of ['late-commit','deny-disclosure','rollback-tag','socket-error','promise-disclosure']) {
      const r=await grant(),f=fixture(mode);
      await assert.rejects(()=>f.dispatch(r),e=>e.getStatus()===503);
      if(mode==='rollback-tag') {assert.equal(await fenceCount(r),0);assert.equal(f.driver.status().outcome,'UNCONFIRMED');}
      else {assert.equal(await fenceCount(r),1);assert.equal(f.driver.status().outcome,'COMMIT_CONFIRMED');}
      assert.equal(f.events.includes('SETTLE:ROLLBACK_CONFIRMED'),false);
    }
  });
  await check('Auth driver rechecks disclosure after asynchronous cleanup expiry or revocation without losing confirmed commit',async()=>{
    const {PrismaClient}=require('../dist/generated/prisma/client.js');
    for(const change of ['expired','revoked']) {
      const r=await committedRecord(),f=fixture();
      const original=PrismaClient.prototype.$disconnect;
      let reached,release;
      const entered=new Promise(resolve=>{reached=resolve;});
      const held=new Promise(resolve=>{release=resolve;});
      // Hold the actual asynchronous disconnect after its native cleanup.
      // Restore immediately after this sequential fixture; domain SQL is real.
      PrismaClient.prototype.$disconnect=async function(){await original.call(this);reached();await held;};
      const pending=f.dispatch(r).then(value=>({value}),error=>({error}));
      try {
        assert.equal(await Promise.race([entered.then(()=>'cleanup'),pending.then(()=>'early-result')]),'cleanup');
        assert.equal(f.driver.status().outcome,'COMMIT_CONFIRMED');
        assert.equal(f.state.disclosed,0,'No disclosure before cleanup settles');
        f.state[change]=true;release();
        const result=await pending;
        assert.equal(result.error?.getStatus(),503);assert.equal(result.value,undefined);
        assert.equal(f.driver.status().outcome,'COMMIT_CONFIRMED');
        assert.equal(f.driver.status().pending,0);
        assert.equal(await fenceCount(r),1);
        assert.ok((await database.client.authSession.findUnique({where:{id:r.fixture.session}})).revokedAt);
        assert.equal(f.events.includes('SETTLE:ROLLBACK_CONFIRMED'),false);
        assert.equal(f.state.disclosed,change==='expired'?0:1);
      } finally {release();await pending;PrismaClient.prototype.$disconnect=original;}
    }
  });
  await check('Auth driver concurrent invocations on one restricted pool keep immutable ownership separate',async()=>{
    const a=await grant(),b=await grant(),one=fixture(),two=fixture();
    const results=await Promise.all([one.dispatch(a),two.dispatch(b)]);
    assert.deepEqual(results[0],{...a.binding,status:'AUTH_ADMISSION_CANCELLED'});
    assert.deepEqual(results[1],{...b.binding,status:'AUTH_ADMISSION_CANCELLED'});
    assert.notEqual(one.driver.lifecycle.context.invocationId,two.driver.lifecycle.context.invocationId);
    assert.equal(one.driver.lifecycle.context.binding.contextBinding,a.binding.contextBinding);
    assert.equal(two.driver.lifecycle.context.binding.contextBinding,b.binding.contextBinding);
  });
  await check('Auth driver pending COMMIT acknowledgement retains its ticket and rejects replacement execution',async()=>{
    const r=await grant(),f=fixture('hold-ack');
    const pending=f.dispatch(r).then(value=>({value}),error=>({error}));
    const phase=await Promise.race([f.entered.then(()=>'entered'),pending.then(()=>'early-result')]);
    assert.equal(phase,'entered','Request must reach the real COMMIT acknowledgement barrier');
    const original=f.driver;
    try {
      assert.equal(original.status().outcome,'UNCONFIRMED');assert.ok(original.status().pending>0);
      assert.equal(f.entries.get(original.lifecycle.context.operationId).outcome,'ACTIVE');
      await assert.rejects(()=>original.run(()=>Promise.resolve(),{maxWait:1,timeout:1}));
      f.state.expired=true;f.acknowledge();
      assert.equal((await pending).error.getStatus(),503);
      assert.equal(original.status().outcome,'COMMIT_CONFIRMED');assert.equal(await fenceCount(r),1);
    } finally {f.acknowledge();await pending;}
  });
  await check('Auth driver wrong-scope attachment and normal denying restore gate cannot dispatch a transaction',async()=>{
    const r=await grant(),f=fixture();
    await assert.rejects(()=>f.dispatch(r,undefined,{bind(authorization,budget){return f.attachment.bind({
      ...authorization,binding:{...authorization.binding,contextBinding:'different-context'}},budget);}}),e=>e.getStatus()===503);
    assert.equal(f.driver.status().used,false);assert.equal(f.events.includes('ENTER'),false);assert.equal(await fenceCount(r),0);
    const {RecoveryRestoreAuthority}=require('../dist/recovery-runtime/recovery-store.js');
    await assert.rejects(()=>f.dispatch(r,makeRuntime(runtimeDb,new RecoveryRestoreAuthority())),e=>e.getStatus()===503);
    assert.equal(f.events.includes('ENTER'),false);
  });
  await check('Auth driver attaches to actual cancellation HTTP without changing its request or response fields',async()=>{
    const {NestFactory}=require('@nestjs/core');
    const {RecoveryRuntimeService}=require('../dist/recovery-runtime/recovery-runtime.service.js');
    const {RecoveryRuntimeController}=require('../dist/recovery-runtime/recovery-runtime.controller.js');
    const {configureHttp}=require('../dist/configure-http.js');
    const r=await grant(),f=fixture(),runtime=makeRuntime(runtimeDb);
    class DriverTestModule{}
    // Only this owned fixture supplies the server-local attachment. Normal
    // RecoveryRuntimeController calls execute with FOUR arguments and no hook.
    const attached={execute:(...args)=>runtime.execute(...args,f.attachment)};
    const app=await NestFactory.create({module:DriverTestModule,controllers:[RecoveryRuntimeController],providers:[{provide:RecoveryRuntimeService,useValue:attached}]},{logger:false,abortOnError:false});
    configureHttp(app);await app.listen(0,'127.0.0.1');
    try {const response=await fetch((await app.getUrl())+path,{method:'POST',headers:{Authorization:'Bearer '+serviceProof(),'Content-Type':'application/json'},
      body:JSON.stringify({grantId:r.grant.id,grantVersion:1,reference:r.binding})});
      assert.equal(response.status,200);assert.deepEqual(await response.json(),{...r.binding,status:'AUTH_ADMISSION_CANCELLED'});
      assert.equal(await fenceCount(r),1);
    }finally{await app.close();}
  });
};
