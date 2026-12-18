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
    for(const file of ['001_chat.sql','002_read_and_moderation.sql'])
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
