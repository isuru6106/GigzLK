const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { applyMigrations } = require('../dist/migrations');
const { Offers } = require('../dist/offers');
const {
  JobPublication,
  ApplicationSubmission,
} = require('../dist/marketplace');
const { ForbiddenException } = require('@nestjs/common');
test('Offer local authority is revalidated after actual PostgreSQL waits and distinguishes disclosure replay', async (t) => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const owner = new Pool({ connectionString: url.href });
  const schema = 'offer_guard_' + randomUUID().replaceAll('-', '');
  await owner.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  await applyMigrations({ connectionString: url.href });
  const pool = new Pool({ connectionString: url.href });
  try {
    await pool.query(
      'UPDATE marketplace_event_control SET enabled=true,retained_record_limit=100 WHERE id=true',
    );
    const publisher = { accountId: randomUUID(), audience: 'MARKETPLACE' },
      worker = { accountId: randomUUID(), audience: 'MARKETPLACE' };
    const job = await new JobPublication(pool).publish(publisher, {
      requestId: randomUUID(),
      title: 'Guard fixture',
      description: 'Owned PostgreSQL',
      budgetMinor: 1000,
    });
    const application = await new ApplicationSubmission(pool).submit(worker, {
      jobId: job.id,
      message: 'Available',
    });
    let permitted = true,
      mutation = true;
    const phases = [];
    const guard = {
      assertCurrent(context) {
        assert.ok(Object.isFrozen(context));
        assert.ok(Object.isFrozen(context.principal));
        phases.push(context.phase);
        if (!permitted || (context.phase === 'MUTATION' && !mutation))
          throw new ForbiddenException({ code: 'CURRENT_PERMISSION_DENIED' });
      },
    };
    const offers = new Offers(pool, guard);
    const input = {
      requestId: randomUUID(),
      applicationId: application.id,
      expectedJobRevision: 1,
      expectedApplicationRevision: 1,
      terms: 'Owned terms',
      grossMinor: '1000',
      currency: 'LKR',
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    };
    await t.test('loss of mutation permission immediately before COMMIT rolls back the inserted offer',async()=>{
      let writes=0;
      const denied=new Offers(pool,{assertCurrent(context){if(context.phase==='MUTATION' && ++writes===2)throw new ForbiddenException({code:'CURRENT_PERMISSION_DENIED'});}});
      await assert.rejects(()=>denied.create(publisher,input),e=>e.getStatus()===403);
      assert.equal(writes,2);assert.equal((await pool.query('SELECT count(*)::int n FROM marketplace_offer')).rows[0].n,0);
    });
    const offer = await offers.create(publisher, input);
    await t.test(
      'permission or local eligibility fence loss during observed job lock denies acceptance and handoff',
      async () => {
        const blocker = await pool.connect(),
          writer = await pool.connect();
        let pending;
        try {
          await blocker.query('BEGIN');
          await blocker.query(
            'SELECT id FROM marketplace_job WHERE id=$1 FOR UPDATE',
            [job.id],
          );
          const pid = (await writer.query('SELECT pg_backend_pid() pid'))
            .rows[0].pid;
          await writer.query("SET statement_timeout='10s'");
          pending = new Offers({ connect: async () => writer }, guard).decide(
            worker,
            offer.id,
            1,
            'ACCEPT',
          );
          const rejected = assert.rejects(
            pending,
            (e) => e.getStatus() === 403,
          );
          const deadline = Date.now() + 5000;
          for (;;) {
            const row = (
              await pool.query(
                'SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',
                [pid],
              )
            ).rows[0];
            if (row?.wait_event_type === 'Lock') break;
            assert.ok(Date.now() < deadline, 'must observe database lock wait');
            await new Promise((r) => setTimeout(r, 10));
          }
          permitted = false;
          await blocker.query('ROLLBACK');
          await rejected;
          assert.equal(
            (
              await pool.query(
                'SELECT state FROM marketplace_offer WHERE id=$1',
                [offer.id],
              )
            ).rows[0].state,
            'PENDING',
          );
          assert.equal(
            (
              await pool.query(
                'SELECT count(*)::int n FROM marketplace_contract_handoff',
              )
            ).rows[0].n,
            0,
          );
        } finally {
          await blocker.query('ROLLBACK');
          blocker.release();
          if (pending) await pending.catch(() => {});
          else writer.release();
          permitted = true;
        }
      },
    );
    const accepted = await offers.decide(worker, offer.id, 1, 'ACCEPT');
    assert.equal(accepted.state, 'ACCEPTED');
    await t.test(
      'committed exact retry needs disclosure permission but never repeats mutation or handoff',
      async () => {
        mutation = false;
        phases.length = 0;
        assert.deepEqual(
          await offers.decide(worker, offer.id, 1, 'ACCEPT'),
          accepted,
        );
        assert.ok(!phases.includes('MUTATION'));
        assert.equal(
          (
            await pool.query(
              'SELECT count(*)::int n FROM marketplace_contract_handoff',
            )
          ).rows[0].n,
          1,
        );
        await assert.rejects(
          () => offers.decide(worker, offer.id, 2, 'ACCEPT'),
          (e) => e.getStatus() === 409,
        );
        permitted = false;
        await assert.rejects(
          () => offers.decide(worker, offer.id, 1, 'ACCEPT'),
          (e) => e.getStatus() === 403,
        );
        permitted = true;
      },
    );
  } finally {
    await pool.end();
    await owner.end();
  }
});
