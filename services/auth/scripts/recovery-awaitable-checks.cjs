// Invoked only by the parent-owned disposable PostgreSQL harness.
const assert=require('node:assert/strict');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {Pool}=require('pg');
module.exports=async function awaitableChecks(c){
  const {check,pool,url,runtimeDb,runtimeRole,config,grant,committedRecord,fenceCount,makeRuntime,serviceProof,path}=c;
  const {bindAwaitableRecoveryLifecycle}=require('../dist/recovery-runtime/recovery-awaitable-lifecycle.js');
  const {createPostgresRecoveryJournal}=require('../dist/recovery-runtime/recovery-postgres-journal.js');
  const {RecoveryDomainAttachmentFactory}=require('../dist/recovery-runtime/recovery-domain-attachment.js');
  const {PrismaClient}=require('../dist/generated/prisma/client.js');
  const root=resolve(__dirname,'../../..');
  const {PostgresFenceStore}=await import(pathToFileURL(resolve(root,'infrastructure/experiments/jnp-cancel-01/src/domain/postgres-fence.ts')).href);
  const {canonical,stableBusinessIdentity}=await import(pathToFileURL(resolve(root,'infrastructure/experiments/jnp-cancel-01/src/identity.mjs')).href);
  const {PgCommitReceiptLookup}=await import(pathToFileURL(resolve(root,'infrastructure/experiments/jnp-cancel-01/src/domain/receipt-lookup.ts')).href);
  const name='jnp_auth_journal_'+randomBytes(6).toString('hex'),role='jnp_journal_'+randomBytes(6).toString('hex');
  const operatorRole='jnp_operator_'+randomBytes(6).toString('hex');
  const password=randomBytes(24).toString('hex');
  const ownerUrl=new URL(url);ownerUrl.pathname='/'+name;
  let owner,journalPool,operatorPool;const createdRoles=[];
  const scope={environment:'AUTH-POST-MERGE-FIXTURE',incarnation:randomUUID(),epoch:randomUUID(),revision:'1'};
  try{
    await pool.query(readFileSync(resolve(__dirname,'../sql/recovery-domain-receipt.sql'),'utf8'));
    await pool.query(`GRANT SELECT,INSERT ON jnp_domain_receipt TO "${runtimeRole}"`);
    await pool.query(`CREATE DATABASE ${name}`);
    owner=new Pool({connectionString:ownerUrl.href,max:1});
    await owner.query('REVOKE ALL ON DATABASE '+name+' FROM PUBLIC');
    await owner.query(readFileSync(resolve(root,'infrastructure/experiments/jnp-cancel-01/sql/001_postgres_fence.sql'),'utf8'));
    await owner.query('INSERT INTO jnp_fence.control VALUES(true,$1,$2,$3,$4,100,0)',Object.values(scope));
    await owner.query('INSERT INTO jnp_fence.epochs VALUES($1,$2)',[scope.epoch,scope.revision]);
    for(const identity of [role,operatorRole]){
      await owner.query(`CREATE ROLE ${identity} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION`);createdRoles.push(identity);
      await owner.query(`GRANT CONNECT ON DATABASE ${name} TO ${identity}; GRANT USAGE ON SCHEMA jnp_fence TO ${identity};
        GRANT SELECT ON ALL TABLES IN SCHEMA jnp_fence TO ${identity};
        GRANT UPDATE(active) ON jnp_fence.control TO ${identity};
        GRANT UPDATE(state,evidence_id,evidence_hash,updated_at,attempts,lease_id,lease_version,lease_owner,lease_until,next_attempt_at,manual_review) ON jnp_fence.tickets TO ${identity}`);
    }
    await owner.query(`GRANT INSERT ON jnp_fence.tickets TO ${role};GRANT INSERT ON jnp_fence.recovery_operations TO ${operatorRole}`);
    const roleUrl=new URL(ownerUrl);roleUrl.username=role;roleUrl.password=password;
    journalPool=new Pool({connectionString:roleUrl.href,max:2});journalPool.on('error',()=>{});
    const operatorUrl=new URL(roleUrl);operatorUrl.username=operatorRole;
    operatorPool=new Pool({connectionString:operatorUrl.href,max:1});operatorPool.on('error',()=>{});
    function fixture(r,mode='success'){
      const state={expired:false,revoked:false,enters:0,settles:0,disclosures:0};
      const invocationId=randomUUID(),ticketId=randomUUID();
      const original={jobId:randomUUID(),fence:1,binding:{callerIssuer:r.binding.callerIssuer,serviceAudience:'urn:test:bff-auth',application:'MARKETPLACE',
        contextBinding:r.binding.contextBinding,operationId:randomUUID(),bffEpoch:'fixture',selectionGeneration:1,operationFence:1,
        admission:{namespaceId:r.binding.namespaceId,epoch:r.binding.epoch,attemptComponent:r.binding.attemptComponent}}};
      const reference={ticketId,operationKey:stableBusinessIdentity(original.binding),scopeHash:createHash('sha256').update(canonical(original)).digest('hex'),evidenceId:'auth-receipt:'+ticketId};
      const authority={assertCurrent(value){assert.deepEqual(value,scope);},assertSettlement(_scope,ticket,evidence,caller){assert.equal(ticket.ticketId,ticketId);assert.ok(['fixture-auth','fixture-operator'].includes(caller));assert.ok(evidence.evidenceId);},
        assertRestore(){throw Error('No restore authority');}};
      const store=new PostgresFenceStore(journalPool,scope,{expectedRole:role,expectedDatabase:name,lockMs:250,statementMs:750},authority);
      const operatorStore=new PostgresFenceStore(operatorPool,scope,{expectedRole:operatorRole,expectedDatabase:name,lockMs:250,statementMs:750},authority);
      const nativeJournal=createPostgresRecoveryJournal(store,{ticketId,invocationId,stage:'auth-cancel',original},'fixture-auth',{store:operatorStore,caller:'fixture-operator'});
      let releaseEntry,reachedEntry,releaseSettlement,reachedSettlement;
      const entryHeld=new Promise(resolve=>{releaseEntry=resolve;}),entryReached=new Promise(resolve=>{reachedEntry=resolve;});
      const settlementHeld=new Promise(resolve=>{releaseSettlement=resolve;}),settlementReached=new Promise(resolve=>{reachedSettlement=resolve;});
      const journal={...nativeJournal,
        async enter(...args){state.enters++;await nativeJournal.enter(...args);if(mode==='lost-entry')throw Error('Lost entry ACK');if(mode==='hold-entry'){reachedEntry();await entryHeld;}},
        async settle(...args){state.settles++;if(mode==='hold-settlement'){reachedSettlement();await settlementHeld;}if(mode==='lost-settlement')throw Error('Lost settlement journal ACK');await nativeJournal.settle(...args);}};
      const poolProxy=new Proxy(runtimeDb.pool,{get(target,key){if(key==='connect')return async()=>{
        const client=await target.connect();return new Proxy(client,{get(connection,property){if(property==='query')return async(...args)=>{
          const command=(typeof args[0]==='string'?args[0]:args[0].text).trim().toUpperCase();
          const result=await connection.query(...args);if(command==='COMMIT' && result.command==='COMMIT' && mode==='lost-auth-ack')throw Error('Lost real Auth ACK');return result;};
          const value=Reflect.get(connection,property,connection);return typeof value==='function'?value.bind(connection):value;}});};
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
      const db=new Proxy(runtimeDb,{get(target,key){return key==='pool'?poolProxy:Reflect.get(target,key);}});
      const factory=new RecoveryDomainAttachmentFactory(db,{value:config});let executor,binding;
      const native=factory.create({expectedRole:runtimeRole,expectedDatabase:'gigzlk_auth_refresh_review',bind(authorization){
        binding=bindAwaitableRecoveryLifecycle({...authorization,invocationId,ownerFence:1},reference,journal,{
          validate(_ctx,_ref,stage){if(state.expired || (mode==='deny-commit' && stage==='BEFORE_COMMIT'))throw Error('Expired owner');},
          remainingMs(){return state.expired?0:1000;},assertDisclosure(){state.disclosures++;if(state.revoked)throw Error('Revoked disclosure');}});return binding;}});
      const attachment={bind(...args){executor=native.bind(...args);return executor;}};
      const runtime=makeRuntime(runtimeDb);
      const run=()=>runtime.execute('POST',path,['Authorization','Bearer '+serviceProof()],Buffer.from(JSON.stringify({grantId:r.grant.id,grantVersion:1,reference:r.binding})),attachment);
      return {state,reference,store,original,run,entryReached,releaseEntry,settlementReached,releaseSettlement,get executor(){return executor;},get binding(){return binding;}};
    }
    await check('Auth journal writer and independently authenticated recovery operator cannot exchange INSERT privileges',async()=>{
      await assert.rejects(()=>journalPool.query('INSERT INTO jnp_fence.recovery_operations VALUES($1,$2,$3,$4,$5)',
        ['forbidden',randomUUID(),randomUUID(),'a'.repeat(64),'{}']),e=>e.code==='42501');
      await assert.rejects(()=>operatorPool.query('INSERT INTO jnp_fence.tickets(ticket_id) VALUES($1)',[randomUUID()]),e=>e.code==='42501');
    });
    await check('awaitable Auth lifecycle records real PostgreSQL journal entry before pool acquisition and waits for settlement',async()=>{
      const r=await committedRecord(),f=fixture(r,'hold-entry');const pending=f.run().then(value=>({value}),error=>({error}));
      try{await Promise.race([f.entryReached,pending.then(()=>assert.fail('Ended before entry'))]);
        assert.equal(await fenceCount(r),0);assert.equal((await f.store.read(f.reference.ticketId)).state,'ACTIVE');
      }finally{f.releaseEntry();}
      assert.equal((await pending).value.status,'AUTH_ADMISSION_CANCELLED');assert.equal((await f.store.read(f.reference.ticketId)).state,'COMMIT_CONFIRMED');
      assert.equal((await runtimeDb.pool.query('SELECT * FROM jnp_domain_receipt WHERE ticket_id=$1',[f.reference.ticketId])).rows[0].evidence_id,f.reference.evidenceId);
    });
    await check('atomic Auth ticket receipts roll back with cancellation on pre-COMMIT denial and receipt conflict',async()=>{
      for(const mode of ['deny-commit','conflict']){
        const r=await committedRecord(),f=fixture(r,mode);
        if(mode==='conflict')await pool.query(`INSERT INTO jnp_domain_receipt VALUES($1,$2,$3,'different','AUTH_ADMISSION_CANCEL','AUTH_CANCEL',$4::jsonb)`,[f.reference.ticketId,f.reference.operationKey,f.reference.scopeHash,JSON.stringify(r.binding)]);
        await assert.rejects(f.run,e=>e.getStatus()===503);assert.equal(await fenceCount(r),0);
        const receipt=(await runtimeDb.pool.query('SELECT * FROM jnp_domain_receipt WHERE ticket_id=$1',[f.reference.ticketId])).rows;
        assert.equal(receipt.length,mode==='conflict'?1:0);assert.equal((await f.store.read(f.reference.ticketId)).state,'ROLLBACK_CONFIRMED');
      }
    });
    await check('lost durable entry ACK preserves exact ticket and performs no Auth cancellation or replacement',async()=>{
      const r=await grant(),f=fixture(r,'lost-entry');await assert.rejects(f.run,e=>e.getStatus()===503);
      assert.equal(await fenceCount(r),0);assert.equal(f.state.enters,1);assert.equal(f.state.disclosures,0);
      assert.equal((await f.store.read(f.reference.ticketId)).state,'ACTIVE');
      await assert.rejects(()=>f.executor.run(async()=>{}, {maxWait:1,timeout:1}));assert.equal(f.state.enters,1);
    });
    await check('lost Auth COMMIT ACK recovers the original atomic receipt through real read-only lookup',async()=>{
      const r=await committedRecord(),f=fixture(r,'lost-auth-ack');await assert.rejects(f.run,e=>e.getStatus()===503);
      assert.equal(f.executor.status().outcome,'UNCONFIRMED');assert.equal(await fenceCount(r),1);
      const ticket=await f.store.read(f.reference.ticketId);assert.equal(ticket.state,'UNCERTAIN');
      const lookup=await new PgCommitReceiptLookup(runtimeDb.pool).lookup(ticket,new AbortController().signal);
      assert.equal(lookup.status,'SETTLED');assert.equal(lookup.evidence.evidenceId,f.reference.evidenceId);
      await f.binding.lifecycle.reconcileTransaction({operationId:randomUUID(),...lookup.evidence});
      assert.equal((await f.store.read(f.reference.ticketId)).state,'COMMIT_CONFIRMED');
      assert.equal(f.state.disclosures,0);assert.equal(f.state.enters,1);
    });
    await check('known Auth COMMIT survives failed or held asynchronous journal settlement without early disclosure',async()=>{
      for(const mode of ['lost-settlement','hold-settlement']){
        const r=await committedRecord(),f=fixture(r,mode);const pending=f.run().then(value=>({value}),error=>({error}));
        if(mode==='hold-settlement')try{
          await Promise.race([f.settlementReached,pending.then(()=>assert.fail('Ended before settlement'))]);
          assert.equal(f.executor.status().outcome,'COMMIT_CONFIRMED');assert.equal(f.state.disclosures,0);
          const locks=await pool.query(`SELECT count(*)::integer AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
            WHERE a.usename=$1 AND l.locktype='relation' AND l.mode IN ('RowExclusiveLock','RowShareLock')`,[runtimeRole]);
          assert.equal(locks.rows[0].n,0); // Journal IO occurs after native COMMIT released Auth locks.
          f.state.expired=true;
        }finally{f.releaseSettlement();}
        assert.equal((await pending).error.getStatus(),503);assert.equal(f.executor.status().outcome,'COMMIT_CONFIRMED');assert.equal(await fenceCount(r),1);
        assert.equal(f.state.disclosures,0);
      }
    });
    await check('awaitable Auth journal preserves post-cleanup disclosure revocation and immutable receipts',async()=>{
      const r=await committedRecord(),f=fixture(r);const disconnect=PrismaClient.prototype.$disconnect;
      let release,reached;const held=new Promise(resolve=>{release=resolve;}),entered=new Promise(resolve=>{reached=resolve;});
      PrismaClient.prototype.$disconnect=async function(){await disconnect.call(this);if(this!==runtimeDb.client){reached();await held;}};
      const pending=f.run().then(value=>({value}),error=>({error}));
      try{
        await Promise.race([entered,pending.then(()=>assert.fail('Ended before cleanup'))]);f.state.revoked=true;release();
        assert.equal((await pending).error.getStatus(),503);assert.equal(f.executor.status().outcome,'COMMIT_CONFIRMED');
        assert.equal((await f.store.read(f.reference.ticketId)).state,'COMMIT_CONFIRMED');
        await assert.rejects(()=>runtimeDb.pool.query('UPDATE jnp_domain_receipt SET evidence_id=$1 WHERE ticket_id=$2',['changed',f.reference.ticketId]),e=>e.code==='42501');
        assert.equal(f.state.enters,1);
      }finally{release();await pending;PrismaClient.prototype.$disconnect=disconnect;}
    });
  }finally{
    if(journalPool)await journalPool.end();if(operatorPool)await operatorPool.end();
    if(owner)for(const identity of createdRoles){
      await owner.query(`REVOKE ALL ON ALL TABLES IN SCHEMA jnp_fence FROM ${identity};
        REVOKE UPDATE(active) ON jnp_fence.control FROM ${identity};
        REVOKE UPDATE(state,evidence_id,evidence_hash,updated_at,attempts,lease_id,lease_version,lease_owner,lease_until,next_attempt_at,manual_review) ON jnp_fence.tickets FROM ${identity};
        REVOKE ALL ON SCHEMA jnp_fence FROM ${identity};REVOKE ALL ON DATABASE ${name} FROM ${identity};DROP ROLE ${identity}`);
    }
    if(owner)await owner.end();
  }
};
