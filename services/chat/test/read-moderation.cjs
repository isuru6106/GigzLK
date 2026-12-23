const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { Pool } = require('pg');
const { ChatService } = require('../dist/chat');

test('PostgreSQL participant receipts and retained moderation', async () => {
  const url = new URL(process.env.CHAT_TEST_DATABASE_URL);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  assert.equal(url.pathname,'/gigzlk_chat');
  const schema = 'read_test_'+randomUUID().replaceAll('-','');
  const admin = new Pool({connectionString:url.toString()});
  let pool;
  try {
    await admin.query('CREATE SCHEMA "'+schema+'"');
    url.searchParams.set('options','-c search_path='+schema);
    url.searchParams.set('application_name',schema);
    pool = new Pool({connectionString:url.toString()});
    for(const file of ['001_chat.sql','002_read_and_moderation.sql','003_redaction_handoff.sql'])
      await pool.query(readFileSync('migrations/'+file,'utf8'));
    let actor='worker', allowed=true, moderation=false;
    const authority={async verify(){return {serviceId:'synthetic',accountId:actor}},
      async requireConversation(_p,assignmentId){if(!allowed)throw Error('Fixture revoked');return {assignmentId,workerId:'worker',publisherId:'publisher'}},
      async requireModeration(){if(!moderation)throw Error('Fixture moderation denied')},
      async requireReadReceipt(){if(!allowed)throw Error('Fixture receipt denied')}};
    const chat = new ChatService(pool,authority);
    const id=await chat.open('fixture-assignment');
    const key=randomUUID(), a=await chat.send(id,key,'Retained content'), b=await chat.send(id,randomUUID(),'second');
    await Promise.all([chat.markRead(id,a.sequence),chat.markRead(id,b.sequence)]);
    assert.equal(await chat.markRead(id,b.sequence),b.sequence);
    assert.equal(await chat.markRead(id,a.sequence),b.sequence);
    const rows=await pool.query('SELECT account_id,sequence::text FROM chat_read_receipt');
    assert.deepEqual(rows.rows,[{account_id:'worker',sequence:b.sequence}]);
    await assert.rejects(pool.query('UPDATE chat_read_receipt SET sequence=$1 WHERE conversation_id=$2',[a.sequence,id]));
    await assert.rejects(pool.query('DELETE FROM chat_read_receipt WHERE conversation_id=$1',[id]));
    const blocker=await pool.connect();
    try {
      await blocker.query('BEGIN');
      await blocker.query('SELECT id FROM chat_conversation WHERE id=$1 FOR UPDATE',[id]);
      const pending=chat.markRead(id,b.sequence).then(()=>null,error=>error);
      let waiting=false;
      for(let i=0;i<250;i++) {
        const found=await pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%chat_conversation%'",[schema]);
        if(found.rowCount){waiting=true;break}
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      assert.equal(waiting,true,'read operation must reach the real row-lock wait');
      actor='publisher';await blocker.query('COMMIT');
      assert.ok(await pending,'changed principal must be rejected after the lock wait');
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM chat_read_receipt WHERE account_id='publisher'")).rows[0].n,0);
    } finally {actor='worker';await blocker.query('ROLLBACK');blocker.release()}
    const other=await chat.open('different-assignment');
    await assert.rejects(chat.markRead(other,a.sequence));
    actor='foreign';await assert.rejects(chat.markRead(id,b.sequence));actor='worker';
    await assert.rejects(chat.softDelete(id,a.sequence,randomUUID(),'POLICY'));
    moderation=true;
    const removal=randomUUID();
    await chat.softDelete(id,a.sequence,removal,'POLICY');
    await chat.softDelete(id,a.sequence,removal,'POLICY');
    await assert.rejects(chat.softDelete(id,b.sequence,removal,'POLICY'));
    const {ChatRedactionHandoff}=require('../dist/redaction-handoff');
    assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n,1);
    await assert.rejects(new ChatRedactionHandoff(pool).runOnce());
    const attempts=[];
    const relay=new ChatRedactionHandoff(pool,{assertReady(){},async publish(ref){
      attempts.push(ref);
      assert.equal((await pool.query('SELECT count(*)::int n FROM chat_message_deletion WHERE conversation_id=$1 AND sequence=$2',[ref.conversationId,ref.sequence])).rows[0].n,1);
      assert.equal(Object.keys(ref).sort().join(','),'conversationId,sequence');
      throw Error('Synthetic disconnected publisher');
    }});
    await assert.rejects(relay.runOnce());
    assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n,1);
    let ready=true;
    await assert.rejects(new ChatRedactionHandoff(pool,{assertReady(){if(!ready)throw Error('Revoked publisher')},async publish(){ready=false}}).runOnce());
    assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff WHERE published_at IS NULL')).rows[0].n,1);
    const success=new ChatRedactionHandoff(pool,{assertReady(){},async publish(ref){attempts.push(ref)}});
    assert.deepEqual((await Promise.all([success.runOnce(),success.runOnce()])).sort(),[0,1]);
    assert.equal(attempts.length,2);assert.deepEqual(attempts[0],attempts[1]);
    await assert.rejects(pool.query('DELETE FROM chat_redaction_handoff'));
    await assert.rejects(pool.query('UPDATE chat_redaction_handoff SET published_at=NULL'));
    // Rollback must remove moderation AND its queue row together.
    const tx=await pool.connect();try{await tx.query('BEGIN');
      await tx.query('INSERT INTO chat_message_deletion(conversation_id,sequence,service_id,actor_id,request_id,reason) VALUES($1,$2,$3,$4,$5,$6)',[id,b.sequence,'synthetic','worker',randomUUID(),'POLICY']);
      assert.equal((await tx.query('SELECT count(*)::int n FROM chat_redaction_handoff')).rows[0].n,2);
      await tx.query('ROLLBACK');
    }finally{tx.release()}
    assert.equal((await pool.query('SELECT count(*)::int n FROM chat_redaction_handoff')).rows[0].n,1);
    assert.equal((await chat.history(id))[0].body,null);
    assert.equal((await chat.history(id))[0].deleted,true);
    assert.equal((await chat.send(id,key,'Retained content')).body,null);
    assert.equal((await pool.query('SELECT body FROM chat_message WHERE conversation_id=$1 AND sequence=$2',[id,a.sequence])).rows[0].body,'Retained content');
    await assert.rejects(pool.query('UPDATE chat_message SET body=$1 WHERE conversation_id=$2',['changed',id]));
    await assert.rejects(pool.query('DELETE FROM chat_message_deletion WHERE conversation_id=$1',[id]));
    allowed=false;await assert.rejects(chat.history(id));
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM chat_message_deletion')).rows[0].n,1);
  } finally {if(pool)await pool.end();await admin.query('DROP SCHEMA "'+schema+'" CASCADE');await admin.end();}
});

test('HTTP admission identity cannot change before domain execution', async () => {
  require('reflect-metadata');
  const {NestFactory}=require('@nestjs/core');
  const {ChatHttpModule}=require('../dist/chat-http.module');
  let checks=0,sql=0;
  const pool={async query(){sql++;throw Error('SQL must not run')},async connect(){sql++;throw Error('SQL must not run')}};
  const app=await NestFactory.create(ChatHttpModule.withOptions(pool,{forRequest(){return {
    async verify(){return {serviceId:'synthetic',accountId:++checks===1?'worker':'publisher'}},
    async requireConversation(_principal,assignmentId){return {assignmentId,workerId:'worker',publisherId:'publisher'}}
  }}}),{logger:false});
  await app.listen(0,'127.0.0.1');
  try{
    const response=await fetch((await app.getUrl())+'/internal/v1/chat/conversations',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({assignmentId:'fixture'})});
    assert.equal(response.status,403);assert.equal(sql,0);
  }finally{await app.close()}
});


test('additive redaction migration backfills previously retained moderation without changing audit content',async()=>{
  const url=new URL(process.env.CHAT_TEST_DATABASE_URL);assert.equal(url.pathname,'/gigzlk_chat');assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  const admin=new Pool({connectionString:url.href}),schema='upgrade_'+randomUUID().replaceAll('-','');let pool;
  try{await admin.query('CREATE SCHEMA '+schema);url.searchParams.set('options','-c search_path='+schema);pool=new Pool({connectionString:url.href});
    for(const f of ['001_chat.sql','002_read_and_moderation.sql'])await pool.query(readFileSync('migrations/'+f,'utf8'));
    const authority={async verify(){return {serviceId:'fixture',accountId:'worker'}},async requireConversation(_p,assignmentId){return {assignmentId,workerId:'worker',publisherId:'publisher'}},async requireModeration(){}};
    const chat=new ChatService(pool,authority),id=await chat.open('upgrade-fixture'),message=await chat.send(id,randomUUID(),'Retained fixture');
    await chat.softDelete(id,message.sequence,randomUUID(),'POLICY');
    await pool.query(readFileSync('migrations/003_redaction_handoff.sql','utf8'));
    const row=(await pool.query('SELECT conversation_id,sequence::text,published_at FROM chat_redaction_handoff')).rows[0];
    assert.deepEqual(row,{conversation_id:id,sequence:message.sequence,published_at:null});
    assert.equal((await new ChatService(pool,authority).history(id))[0].body,null);
    assert.equal((await pool.query('SELECT body FROM chat_message')).rows[0].body,'Retained fixture');
  }finally{if(pool)await pool.end();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end()}
});


test('redaction relay default authority denies before any database acquisition or publish',async()=>{
  const {ChatRedactionHandoff}=require('../dist/redaction-handoff');let connections=0;
  const pool={async connect(){connections++;throw Error('No DB should be touched')}};
  await assert.rejects(new ChatRedactionHandoff(pool).runOnce(),/Redaction relay unavailable/);assert.equal(connections,0);
});
