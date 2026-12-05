const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { JobPublication } = require('../dist/marketplace');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { applyMigrations } = require('../dist/migrations');

test('job keyword/budget search through PostgreSQL and authenticated HTTP', async t => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const admin = new Pool({ connectionString: url.toString() });
  const schema = 'job_search_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.toString() });
  const principal = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const jobs = new JobPublication(pool);
  let app;
  try {
    await applyMigrations({ connectionString: url.toString() });
    const fixtures = [
      { title: 'Poster design', description: 'Market banner', budgetMinor: 10000 },
      { title: 'Weekend helper', description: 'Poster design for the fair', budgetMinor: 20000 },
      { title: 'POSTER DESIGN', description: 'Premium print work', budgetMinor: 30000 },
      { title: 'Poster design closed', description: 'No longer available', budgetMinor: 15000, closed: true },
      { title: 'Gardening', description: 'Help in the garden', budgetMinor: 15000 },
      { title: '100%_ready\\now!', description: 'Literal symbols', budgetMinor: 12000 },
      { title: 'සිංහල රැකියාව', description: 'Unicode search fixture', budgetMinor: 12345 },
      { title: "O'Reilly graphics", description: 'Quoted text', budgetMinor: 17000 },
      { title: 'Boundary one', description: 'Smallest positive budget', budgetMinor: 1 },
      { title: 'Boundary high', description: 'Largest budget', budgetMinor: 2147483647 },
    ];
    for (const [index, fixture] of fixtures.entries()) {
      const owner = { ...principal, accountId: randomUUID() };
      const job = await jobs.publish(owner, { requestId: randomUUID(), title: fixture.title,
        description: fixture.description, budgetMinor: fixture.budgetMinor });
      fixture.id = job.id;
      // Exercise real lifecycle filtering, not a mocked CLOSED result.
      if (fixture.closed) await jobs.close(owner, job.id, 1);
    }
    const ids = result => result.items.map(row => row.id).sort();
    const matches = fixtures.slice(0, 3).map(row => row.id).sort();

    await t.test('matches title or description, trims input and combines inclusive budget bounds', async () => {
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, { q: '  pOsTeR dEsIgN  ' })), matches);
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, {
        q: 'poster', minBudgetMinor: 10000, maxBudgetMinor: 20000,
      })), fixtures.slice(0, 2).map(row => row.id).sort());
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, {
        minBudgetMinor: 20000, maxBudgetMinor: 20000,
      })), [fixtures[1].id]);
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, { minBudgetMinor: 30000 })),
        [fixtures[2].id, fixtures[9].id].sort());
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, { maxBudgetMinor: 10000 })),
        [fixtures[0].id, fixtures[8].id].sort());
      assert.equal((await jobs.list(principal, 100)).items.length, fixtures.length - 1);
    });
    await t.test('treats wildcard/escape characters literally and safely handles Unicode and quotes', async () => {
      for (const q of ['%', '_', '!', fixtures[5].title]) {
        assert.deepEqual(ids(await jobs.list(principal, 100, undefined, { q })), [fixtures[5].id]);
      }
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, { q: 'සිංහල' })), [fixtures[6].id]);
      assert.deepEqual(ids(await jobs.list(principal, 100, undefined, { q: "O'Reilly" })), [fixtures[7].id]);
      assert.deepEqual(await jobs.list(principal, 100, undefined, { q: "' OR 1=1 --" }), { items: [], nextCursor: null });
    });
    await t.test('paginates filtered matches by existing UUID cursor and excludes closed jobs', async () => {
      const seen = [];
      let after;
      do {
        const page = await jobs.list(principal, 1, after, { q: 'poster' });
        assert.equal(page.items.length, 1);
        seen.push(page.items[0].id);
        after = page.nextCursor;
      } while (after);
      assert.deepEqual(seen, matches);
      assert.ok(!seen.includes(fixtures[3].id));
    });
    await t.test('rejects invalid filters and principals before querying persistence', async () => {
      let queries = 0;
      const guarded = new JobPublication({ async query() { queries++; throw new Error('Must not query'); } });
      for (const filters of [null, [], { other: true }, { q: '' }, { q: '  ' }, { q: 'a'.repeat(121) },
        { q: '\ud800' }, { q: 'a\0b' }, { q: 3 }, { minBudgetMinor: 0 }, { maxBudgetMinor: -1 },
        { minBudgetMinor: 1.5 }, { maxBudgetMinor: 2147483648 }, { minBudgetMinor: NaN },
        { minBudgetMinor: 3, maxBudgetMinor: 2 }, { minBudgetMinor: '100' }]) {
        await assert.rejects(() => guarded.list(principal, 20, undefined, filters), error => error.getStatus() === 400);
      }
      await assert.rejects(() => guarded.list({ ...principal, audience: 'ADMIN' }, 20, undefined, { q: 'poster' }),
        error => error.getStatus() === 401);
      assert.equal(queries, 0);
    });

    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const issuer = 'urn:gigzlk:test:search:auth';
    app = await NestFactory.create(MarketplaceHttpModule.withOptions({ pool, issuer,
      keys: { async get(kid) { return kid === 'search-test' ? publicKey : null; } },
      // Search retains existing read authentication. A write grant is never used.
      writeAuthority: { async requireWrite() { assert.fail('Search must not invoke write authority'); } },
    }), { logger: false, abortOnError: false });
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/internal/v1/marketplace/jobs';
    const now = Math.floor(Date.now() / 1000);
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const input = encode({ alg: 'RS256', typ: 'at+jwt', kid: 'search-test' }) + '.' + encode({
      iss: issuer, sub: principal.accountId, sid: randomUUID(), aud: 'marketplace',
      jti: randomUUID().replaceAll('-', ''), iat: now, exp: now + 300, auth_time: now - 1, amr: ['pwd'],
    });
    const accessToken = input + '.' + sign('sha256', Buffer.from(input), privateKey).toString('base64url');
    const get = async (query, authenticated = true) => {
      const response = await fetch(base + (query ? '?' + query : ''), {
        headers: authenticated ? { Authorization: 'Bearer ' + accessToken } : {},
      });
      return { status: response.status, body: await response.json(), cache: response.headers.get('cache-control') };
    };
    await t.test('exposes combined filters and preserves the existing response/cursor shape over HTTP', async () => {
      const query = new URLSearchParams({ q: 'poster', minBudgetMinor: '10000', maxBudgetMinor: '20000', limit: '1' });
      const first = await get(query);
      assert.equal(first.status, 200);
      assert.equal(first.cache, 'no-store');
      assert.deepEqual(Object.keys(first.body).sort(), ['items', 'nextCursor']);
      assert.equal(first.body.items.length, 1);
      assert.ok(first.body.nextCursor);
      query.set('after', first.body.nextCursor);
      const second = await get(query);
      assert.equal(second.status, 200);
      assert.equal(second.body.nextCursor, null);
      assert.deepEqual([...ids(first.body), ...ids(second.body)], fixtures.slice(0, 2).map(row => row.id).sort());
      assert.deepEqual((await get(new URLSearchParams({ q: fixtures[5].title }))).body.items.map(row => row.id), [fixtures[5].id]);
    });
    await t.test('rejects invalid/repeated query parameters and still requires authentication', async () => {
      for (const query of ['q=', 'q=%20', 'q=a&q=b', 'minBudgetMinor=1&minBudgetMinor=2',
        'minBudgetMinor=0', 'maxBudgetMinor=-1', 'minBudgetMinor=01', 'maxBudgetMinor=1.5',
        'maxBudgetMinor=1e3', 'maxBudgetMinor=2147483648', 'minBudgetMinor=20&maxBudgetMinor=10',
        'minBudgetMinor=', 'currency=USD', 'limit=101', 'after=bad', 'q=' + 'a'.repeat(121)]) {
        assert.equal((await get(query)).status, 400);
      }
      assert.equal((await get('q=poster', false)).status, 401);
    });
  } finally {
    if (app) await app.close();
    await pool.end();
    await admin.end();
    // Keep only this run's unique schema in the disposable database for inspection.
  }
});
