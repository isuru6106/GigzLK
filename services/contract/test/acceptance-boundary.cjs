const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { ForbiddenException } = require('@nestjs/common');
const { Contracts } = require('../dist/contracts');
const { applyMigrations } = require('../dist/migrations');
test('internal accepted snapshot recording retains exact identity through contention and uncertainty', async (t) => {
  const u = new URL(process.env.CONTRACT_TEST_DATABASE_URL);
  assert.equal(u.pathname, '/gigzlk_contract_transport_test');
  const owner = new Pool({ connectionString: u.href });
  const schema = 'acceptance_' + randomUUID().replaceAll('-', '');
  await owner.query('CREATE SCHEMA ' + schema);
  u.searchParams.set('options', '-c search_path=' + schema);
  await applyMigrations({ connectionString: u.href });
  const pool = new Pool({ connectionString: u.href });
  let permitted = true,
    mutations = true;
  const source = new Map();
  const phases = [];
  const authority = {
    async requireOperation(proof, op) {
      assert.equal(proof, 'SYNTHETIC_INTERNAL_CALLER');
      assert.equal(op, 'RECORD_ACCEPTANCE');
    },
  };
  const local = {
    assertCurrent(c) {
      assert.ok(Object.isFrozen(c));
      assert.match(c.snapshotDigest, /^[a-f0-9]{64}$/);
      assert.equal(c.offerRevision, source.get(c.offerId).revision);
      phases.push(c.phase);
      if (!permitted || (c.phase === 'MUTATION' && !mutations))
        throw new ForbiddenException();
    },
  };
  const resolver = {
    async resolveAcceptedOffer(id) {
      return source.get(id);
    },
  };
  const make = () => {
    const id = randomUUID();
    source.set(id, {
      id,
      jobId: randomUUID(),
      applicationId: randomUUID(),
      publisherId: randomUUID(),
      workerId: randomUUID(),
      state: 'ACCEPTED',
      currency: 'LKR',
      grossMinor: '1000',
      terms: 'Authoritative fixture',
      acceptedAt: new Date().toISOString(),
      jobRevision: 1,
      applicationRevision: 1,
      revision: 2,
    });
    return id;
  };
  const record = (service, id) =>
    service.recordAcceptedOffer('SYNTHETIC_INTERNAL_CALLER', id);
  const service = new Contracts(pool, resolver, authority, local);
  try {
    await t.test(
      'concurrent identical calls return one immutable contract; replay needs disclosure only',
      async () => {
        const id = make();
        const [a, b] = await Promise.all([
          record(service, id),
          record(service, id),
        ]);
        assert.deepEqual(a, b);
        assert.equal(a.state, 'CONTRACT_ACCEPTED');
        assert.equal(a.acceptedContractRevision, 1);
        assert.equal(
          (
            await pool.query(
              'SELECT count(*)::int n FROM accepted_contract WHERE source_offer_id=$1',
              [id],
            )
          ).rows[0].n,
          1,
        );
        mutations = false;
        phases.length = 0;
        assert.deepEqual(await record(service, id), a);
        assert.ok(!phases.includes('MUTATION'));
        mutations = true;
        source.set(id, { ...source.get(id), revision: 3 });
      await assert.rejects(() => record(service,id),e=>e.getStatus()===409);
      source.set(id, { ...source.get(id), terms: 'Changed snapshot' });
        await assert.rejects(
          () => record(service, id),
          (e) => e.getStatus() === 409,
        );
      },
    );
    await t.test(
      'revocation while a real unique-index wait is pending rolls back the candidate row',
      async () => {
        const id = make(),
          blocker = await pool.connect();
        let pending;
        try {
          await blocker.query('BEGIN');
          const pid = (await blocker.query('SELECT pg_backend_pid() pid'))
            .rows[0].pid;
          await record(
            new Contracts(
              { query: blocker.query.bind(blocker) },
              resolver,
              authority,
            ),
            id,
          );
          pending = record(service, id);
          const denied = assert.rejects(pending, (e) => e.getStatus() === 403);
          const deadline = Date.now() + 8000;
          for (;;) {
            const row = (
              await pool.query(
                'SELECT count(*)::int n FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid))',
                [pid],
              )
            ).rows[0];
            if (row.n > 0) break;
            assert.ok(Date.now() < deadline, 'must observe unique-index wait');
            await new Promise((r) => setTimeout(r, 10));
          }
          permitted = false;
          await blocker.query('ROLLBACK');
          await denied;
          assert.equal(
            (
              await pool.query(
                'SELECT count(*)::int n FROM accepted_contract WHERE source_offer_id=$1',
                [id],
              )
            ).rows[0].n,
            0,
          );
        } finally {
          await blocker.query('ROLLBACK');
          blocker.release();
          if (pending) await pending.catch(() => {});
          permitted = true;
        }
      },
    );
    await t.test(
      'lost COMMIT acknowledgement is recovered only using the same accepted identity',
      async () => {
        const id = make();
        const uncertain = new Contracts(
          {
            async connect() {
              const c = await pool.connect();
              return {
                async query(sql, values) {
                  const result = await c.query(sql, values);
                  if (sql === 'COMMIT') throw Error('SYNTHETIC_LOST_ACK');
                  return result;
                },
                release: c.release.bind(c),
              };
            },
          },
          resolver,
          authority,
          local,
        );
        await assert.rejects(() => record(uncertain, id));
        const before = (
          await pool.query(
            'SELECT id,assignment_id FROM accepted_contract WHERE source_offer_id=$1',
            [id],
          )
        ).rows[0];
        assert.ok(before);
        const found = await record(service, id);
        assert.equal(found.contractId, before.id);
        assert.equal(found.assignmentId, before.assignment_id);
        assert.equal(
          (
            await pool.query(
              'SELECT count(*)::int n FROM accepted_contract WHERE source_offer_id=$1',
              [id],
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await t.test(
      'known commit remains committed when final disclosure is revoked',
      async () => {
        const id = make();
        const wrapped = {
          async connect() {
            const c = await pool.connect();
            return {
              async query(sql, values) {
                const result = await c.query(sql, values);
                if (sql === 'COMMIT') permitted = false;
                return result;
              },
              release: c.release.bind(c),
            };
          },
        };
        await assert.rejects(
          () => record(new Contracts(wrapped, resolver, authority, local), id),
          (e) => e.getStatus() === 403,
        );
        assert.equal(
          (
            await pool.query(
              'SELECT count(*)::int n FROM accepted_contract WHERE source_offer_id=$1',
              [id],
            )
          ).rows[0].n,
          1,
        );
        permitted = true;
      },
    );
  } finally {
    await pool.end();
    await owner.end();
  }
});
