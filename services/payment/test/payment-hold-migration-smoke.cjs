const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { Client } = require('pg');

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_payment_test');
  const schema = 'hold_migration_' + randomUUID().replaceAll('-', '');
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  let created = false;
  try {
    await client.query('CREATE SCHEMA "' + schema + '"');
    created = true;
    await client.query('SET search_path TO "' + schema + '"');
    const directory = resolve(__dirname, '../prisma/migrations');
    const migrations = readdirSync(directory).filter(name => /^\d/.test(name)).sort();
    const owned = '20261206090000_add_owned_payment_holds';
    assert.ok(migrations.includes(owned), 'Owned-hold migration must exist');
    for (const name of migrations.filter(name => name < owned)) {
      await client.query(readFileSync(resolve(directory, name, 'migration.sql'), 'utf8'));
    }
    const first = randomUUID(), second = randomUUID();
    await client.query('INSERT INTO "Payment" (id,"assignmentId","grossMinor","holdActive",version,"updatedAt") VALUES ($1,$2,1000,true,7,now()),($3,$4,1000,false,2,now())',
      [first, randomUUID(), second, randomUUID()]);
    const before = (await client.query('SELECT * FROM "Payment" ORDER BY id')).rows;
    let historical;
    for (const name of migrations.filter(name => name >= owned)) {
      if(name === '20261214090000_payhere_collection'){
        await client.query('INSERT INTO "OnePaySandboxAttempt" (id,"ownerScope","operationId","paymentId","assignmentId","appId","grossMinor",state) VALUES ($1,$2,$3,$4,$5,$6,1000,\'RECOVERY_PENDING\')',[randomUUID(),'migration-unresolved',randomUUID(),second,before.find(r=>r.id===second).assignmentId,'historical-app']);
        historical=(await client.query('SELECT * FROM "OnePaySandboxAttempt" ORDER BY id')).rows;
      }
      if (name === '20261212090000_onepay_sandbox_journal') {
        const attempt = randomUUID();
        const assignment = before.find(row => row.id === first).assignmentId;
        await client.query('BEGIN');
        await client.query('INSERT INTO "OnePaySandboxAttempt" (id,"ownerScope","operationId","paymentId","assignmentId","appId","grossMinor",state,"providerTransactionId","collectedAt") VALUES ($1,$2,$3,$4,$5,$6,1000,\'COLLECTED\',$7,now())', [attempt,'migration-fixture',randomUUID(),first,assignment,'synthetic-migration-app','fixture-txn']);
        await client.query('INSERT INTO "OnePaySandboxReceipt" ("attemptId","providerTransactionId","grossMinor") VALUES ($1,$2,1000)', [attempt,'fixture-txn']);
        await client.query('INSERT INTO "OnePaySandboxEvent" ("eventId","attemptId") VALUES ($1,$2)', [randomUUID(),attempt]);
        await client.query('COMMIT');
      }
      await client.query(readFileSync(resolve(directory, name, 'migration.sql'), 'utf8'));
      assert.deepEqual((await client.query('SELECT * FROM "Payment" ORDER BY id')).rows, before,
        'Migration must preserve legacy payment fields: ' + name);
    }
    assert.deepEqual((await client.query('SELECT * FROM "Payment" ORDER BY id')).rows, before);
    assert.equal((await client.query('SELECT count(*) AS n FROM "PaymentHold"')).rows[0].n, '0');
    assert.equal((await client.query('SELECT count(*) AS n FROM "PaymentHoldOperation"')).rows[0].n, '0');
    assert.deepEqual((await client.query('SELECT "debitMinor","creditMinor","commissionQuoteMinor","netQuoteMinor" FROM "OnePaySandboxJournal"')).rows,
      [{debitMinor:'1000',creditMinor:'1000',commissionQuoteMinor:'100',netQuoteMinor:'900'}]);
    assert.deepEqual((await client.query('SELECT * FROM "OnePaySandboxAttempt" ORDER BY id')).rows,historical,'Historical collected and uncertain attempts remain unchanged');
    await assert.rejects(()=>client.query('UPDATE "OnePaySandboxAttempt" SET "reviewRequired"=true WHERE "paymentId"=$1',[second]),/retired/);
    const legacy=historical.find(a=>a.paymentId===second);
    await assert.rejects(()=>client.query('INSERT INTO "PayHereAttempt"(id,"ownerScope","operationId","paymentId","assignmentId","orderId","merchantId","grossMinor","configBinding") VALUES ($1,$2,$3,$4,$5,$6,$7,1000,$8)',[randomUUID(),'migration-unresolved',legacy.operationId,second,legacy.assignmentId,'PHAAAAAAAAAAAAAAAAAAAAAAAA','1234567','f'.repeat(64)]),/historical reservation/);
    const originalEnv=process.env.DATABASE_URL;url.searchParams.set('schema',schema);url.searchParams.set('options','-c search_path='+schema);process.env.DATABASE_URL=url.toString();
    const {DatabaseService}=require('../dist/src/database.service.js');const {PayHereCollectionService}=require('../dist/src/payhere/collection.service.js');const {PayHereCheckout}=require('../dist/src/payhere/payhere.provider.js');const {PayHereCollectionAuthority}=require('../dist/src/payhere/collection.ports.js');
    const db=new DatabaseService();
    class Synthetic extends PayHereCollectionAuthority {async admit(){return {scope:'migration-unresolved'};}async check(){}}
    const provider=new PayHereCheckout({NODE_ENV:'test',PAYMENT_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',CORE_SPINE_RUNTIME_PROFILE:'REVIEWED_NON_PRODUCTION',PAYHERE_MERCHANT_ID:'1234567',PAYHERE_MERCHANT_SECRET:'synthetic-migration-secret',PAYHERE_SANDBOX:'true',PAYHERE_RETURN_URL:'https://fixture.invalid/return',PAYHERE_CANCEL_URL:'https://fixture.invalid/cancel',PAYHERE_NOTIFY_URL:'https://fixture.invalid/notify'});
    try{const service=new PayHereCollectionService(db,new Synthetic(),provider);await assert.rejects(()=>service.checkout(second,legacy.operationId));await assert.rejects(()=>service.lookup(legacy.operationId));assert.equal((await client.query('SELECT count(*) n FROM "PayHereAttempt"')).rows[0].n,'0');}finally{await db.$disconnect();process.env.DATABASE_URL=originalEnv;}
    console.log('Legacy migration smoke passed: true/false flags, versions and all existing fields preserved; no invented hold owners');
  } finally {
    try {
      if (created) await client.query('DROP SCHEMA "' + schema + '" CASCADE');
    } finally { await client.end(); }
  }
}
main().catch(() => { console.error('Payment hold migration smoke failed'); process.exitCode = 1; });
