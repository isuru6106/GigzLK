const assert = require('node:assert/strict');
const { generateKeyPairSync, randomUUID, sign } = require('node:crypto');
const { test } = require('node:test');
const { Pool } = require('pg');
const { NestFactory } = require('@nestjs/core');
const { JobPublication } = require('../dist/marketplace');
const { MarketplaceHttpModule } = require('../dist/marketplace-http.module');
const { applyMigrations } = require('../dist/migrations');
const catalogue=require('../../../packages/bff/job-catalogues.ts');

test('job keyword/budget search through PostgreSQL and authenticated HTTP', async t => {
  const url = new URL(process.env.MARKETPLACE_TEST_DATABASE_URL);
  assert.equal(url.pathname, '/gigzlk_marketplace_test');
  const admin = new Pool({ connectionString: url.toString() });
  const schema = 'job_search_' + randomUUID().replaceAll('-', '');
  await admin.query('CREATE SCHEMA ' + schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  const pool = new Pool({ connectionString: url.toString() });
  const principal = { accountId: randomUUID(), audience: 'MARKETPLACE' };
  const jobs = new JobPublication(pool,catalogue);
  let app;
  try {
    await applyMigrations({ connectionString: url.toString() });
    await pool.query('UPDATE marketplace_event_control SET enabled=true,retained_record_limit=1000 WHERE id=true'); // Owned synthetic fixture budget.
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
    await t.test('sorts every filtered page deterministically using the UUID as a tuple anchor', async () => {
      for(const sort of ['id_asc','id_desc','pay_asc','pay_desc','newest','oldest']) {
        const all=(await jobs.list(principal,100,undefined,{q:'poster',sort})).items;
        let after;const pages=[];
        do{const page=await jobs.list(principal,1,after,{q:'poster',sort});pages.push(...page.items);after=page.nextCursor;}while(after);
        assert.deepEqual(pages.map(r=>r.id),all.map(r=>r.id));
        assert.equal(new Set(pages.map(r=>r.id)).size,3);
        if(sort.startsWith('pay_')) assert.deepEqual(all.map(r=>r.budgetMinor),sort==='pay_asc'?[10000,20000,30000]:[30000,20000,10000]);
        if(sort.startsWith('id_')) assert.deepEqual(all.map(r=>r.id),sort==='id_asc'?[...matches].sort():[...matches].sort().reverse());
      }
      // Equal sort values use UUID ordering, with the same comparison in the seek predicate.
      await pool.query("UPDATE marketplace_job SET published_at='2026-12-18T00:00:00Z' WHERE id=ANY($1::uuid[])",[matches]);
      const first=await jobs.list(principal,1,undefined,{q:'poster',sort:'newest'});
      const second=await jobs.list(principal,1,first.nextCursor,{q:'poster',sort:'newest'});
      assert.deepEqual([first.items[0].id,second.items[0].id],[...matches].sort().reverse().slice(0,2));
    });
    await t.test('missing metadata filters fail explicitly instead of returning unfiltered records', async () => {
      let calls=0;const noQuery=new JobPublication({async query(sql){assert.match(sql,/marketplace_job_metadata_control/);return {rows:[]};}},catalogue);
      for(const key of ['category','location','shiftType']) {
        for(const entry of catalogue.jobCatalogues[key])await assert.rejects(()=>noQuery.list(principal,20,undefined,{[key]:entry.value}),error=>error.getStatus()===503 && error.getResponse().code==='JOB_FILTER_NOT_AVAILABLE');
        for(const value of ['requested',catalogue.jobCatalogues[key][0].value.toLowerCase(),' '+catalogue.jobCatalogues[key][0].value,catalogue.jobCatalogues[key][0].label,[],null,0,'EVENTS,HOSPITALITY'])
          await assert.rejects(()=>noQuery.list(principal,20,undefined,{[key]:value}),error=>error.getStatus()===400 && error.getResponse().code==='INVALID_REQUEST');
      }
      await assert.rejects(()=>noQuery.list(principal,20,undefined,{category:'EVENTS',location:'LK-11',shiftType:'NIGHT'}),error=>error.getStatus()===503);
      await assert.rejects(()=>noQuery.list(principal,20,undefined,{category:'EVENTS',location:'bad',shiftType:'NIGHT'}),error=>error.getStatus()===400);
      for(const candidate of [undefined,{...catalogue,jobCatalogueVersion:'UNREVIEWED_V2'},{...catalogue,isJobCatalogueValue:()=>Promise.resolve(true)}]){
        const denied=new JobPublication({async query(){calls++;throw Error('Not expected')}},candidate);
        await assert.rejects(()=>denied.list(principal,20,undefined,{category:'EVENTS'}),error=>error.getStatus()===503 && error.getResponse().code==='JOB_FILTER_NOT_AVAILABLE');
      }
      for(const sort of ['random','pay_desc;DROP TABLE marketplace_job',null,1])
        await assert.rejects(()=>noQuery.list(principal,20,undefined,{sort}),error=>error.getStatus()===400);
      assert.equal(calls,0);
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
    app = await NestFactory.create(MarketplaceHttpModule.withOptions({ pool, issuer, jobCatalogue:catalogue,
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
    await t.test('HTTP sorts preserve native cursor and current admission requirements', async () => {
      const page=await get('sort=pay_desc&q=poster&limit=1');assert.equal(page.status,200);
      assert.equal(page.body.items[0].budgetMinor,30000);
      const next=await get('sort=pay_desc&q=poster&limit=1&after='+page.body.nextCursor);
      assert.equal(next.body.items[0].budgetMinor,20000);
      for(const key of ['category','location','shiftType']){assert.equal((await get(key+'='+catalogue.jobCatalogues[key][0].value)).status,503);const unknown=await get(key+'=requested');assert.equal(unknown.status,400);assert.equal(unknown.body.code,'INVALID_REQUEST');}
      assert.equal((await get('category=requested',false)).status,401);
      for(const query of ['sort=bad','sort=id_asc&sort=id_desc','category=a&category=b'])assert.equal((await get(query)).status,400);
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

    await t.test('reads an exact open job without exposing private application or draft fields', async () => {
      const expected = await jobs.read(principal, fixtures[0].id.toUpperCase());
      assert.equal(expected.id, fixtures[0].id);
      const response = await fetch(base + '/' + fixtures[0].id, {
        headers: { Authorization: 'Bearer ' + accessToken },
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const body = await response.json();
      assert.deepEqual(body, { ...expected, publishedAt: expected.publishedAt.toISOString() });
      assert.deepEqual(Object.keys(body).sort(), ['id', 'publisherId', 'title', 'description',
        'budgetMinor', 'publishedAt', 'state', 'revision'].sort());
    });
    await t.test('conceals closed, draft and missing jobs, including from their publisher', async () => {
      const draftOwner = { accountId: randomUUID(), audience: 'MARKETPLACE' };
      const { JobDrafts } = require('../dist/job-drafts');
      const draft = await new JobDrafts(pool).create(draftOwner, { requestId: randomUUID(),
        title: 'Private detail', description: 'Must remain hidden', budgetMinor: 100 });
      const closedOwner = (await pool.query('SELECT publisher_id FROM marketplace_job WHERE id=$1',
        [fixtures[3].id])).rows[0].publisher_id;
      await assert.rejects(() => jobs.read({ accountId: closedOwner, audience: 'MARKETPLACE' }, fixtures[3].id),
        error => error.getStatus() === 404);
      let missingBody;
      for (const id of [randomUUID(), fixtures[3].id, draft.id]) {
        const response = await fetch(base + '/' + id, { headers: { Authorization: 'Bearer ' + accessToken } });
        assert.equal(response.status, 404);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        const body = await response.json();
        if (missingBody) assert.deepEqual(body, missingBody);
        missingBody = body;
      }
    });
    await t.test('detail requests reject malformed IDs, query overrides and invalid access proof', async () => {
      for (const suffix of ['/bad', '/' + fixtures[0].id + '?publisherId=' + principal.accountId,
        '/' + fixtures[0].id + '?state=CLOSED', '/' + fixtures[0].id + '?q=a&q=b']) {
        const response = await fetch(base + suffix, { headers: { Authorization: 'Bearer ' + accessToken } });
        assert.equal(response.status, 400);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
      for (const token of [null, 'invalid', (() => {
        const expired = encode({ alg: 'RS256', typ: 'at+jwt', kid: 'search-test' }) + '.' + encode({
          iss: issuer, sub: principal.accountId, sid: randomUUID(), aud: 'marketplace',
          jti: randomUUID().replaceAll('-', ''), iat: now - 300, exp: now - 1, auth_time: now - 301, amr: ['pwd'],
        });
        return expired + '.' + sign('sha256', Buffer.from(expired), privateKey).toString('base64url');
      })()]) {
        const response = await fetch(base + '/' + fixtures[0].id,
          { headers: token ? { Authorization: 'Bearer ' + token } : {} });
        assert.equal(response.status, 401);
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
    });
    await t.test('detail validation precedes storage and database failures stay generic', async () => {
      let queries = 0;
      const unavailable = new JobPublication({ async query() { queries++; throw new Error('private database diagnostic'); } });
      await assert.rejects(() => unavailable.read({ ...principal, audience: 'ADMIN' }, fixtures[0].id),
        error => error.getStatus() === 401);
      for (const id of [null, 1, 'bad', fixtures[0].id + "' OR 1=1 --"]) {
        await assert.rejects(() => unavailable.read(principal, id), error => error.getStatus() === 400);
      }
      assert.equal(queries, 0);
      await assert.rejects(() => unavailable.read(principal, fixtures[0].id), error =>
        error.getStatus() === 503 && error.getResponse().code === 'MARKETPLACE_UNAVAILABLE' &&
        !JSON.stringify(error.getResponse()).includes('private database diagnostic'));
      assert.equal(queries, 1);
    });
  } finally {
    if (app) await app.close();
    await pool.end();
    await admin.end();
    // Keep only this run's unique schema in the disposable database for inspection.
  }
});
