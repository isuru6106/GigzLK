// Owned integration only: real Auth/JWKS/replay/session and User/Marketplace SQL+HTTP.
// Independent domain/restore policy is explicitly synthetic; this is not live approval.
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { randomUUID, generateKeyPairSync } = require('node:crypto');
const {
  mkdtempSync,
  writeFileSync,
  unlinkSync,
  rmdirSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Pool } = require('pg');
const {
  createReviewedMarketplaceComposition,
} = require('../dist/reviewed-runtime-composition');
const { createMarketplaceApp } = require('../dist/runtime');
const { runtimeConfig } = require('../dist/runtime-config');
const { applyMigrations } = require('../dist/migrations');
const { DatabaseService } = require('../../auth/dist/database.service');
const { AppModule } = require('../../auth/dist/app.module');
const { configureHttp } = require('../../auth/dist/configure-http');
const {
  AccessSigningKeyService,
} = require('../../auth/dist/access-tokens/access-signing-key.service');
const {
  MarketplaceSessionService,
} = require('../../auth/dist/sessions/marketplace-session.service');
const {
  sessionControlFixture,
} = require('../../auth/scripts/session-control-fixture.cjs');
const {
  UserServiceAuthority,
} = require('../../user/dist/user-service-authority');
const { Profiles } = require('../../user/dist/profiles');
const { createUserApp } = require('../../user/dist/runtime');
const {
  runtimeConfig: userRuntimeConfig,
} = require('../../user/dist/runtime-config');
const {
  applyMigrations: userMigrations,
} = require('../../user/dist/migrations');
const { NestFactory } = require('../../auth/node_modules/@nestjs/core');
const { ForbiddenException } = require('@nestjs/common');

test('native reviewed Marketplace composition uses actual Auth and User receivers without granting domain authority', async (t) => {
  assert.equal(new URL(process.env.DATABASE_URL).pathname, '/gigzlk_auth_ci');
  const directory = mkdtempSync(join(tmpdir(), 'gigzlk-phase2-native-')),
    files = [];
  const envKeys = [
    'AUTH_ASSERTION_KEYS_FILE',
    'AUTH_MARKETPLACE_SERVICE_ISSUER',
    'AUTH_OPERATIONS_SERVICE_ISSUER',
    'AUTH_MARKETPLACE_BFF_ISSUER',
    'AUTH_ADMIN_BFF_ISSUER',
    'AUTH_ACCESS_SIGNING_KID',
    'AUTH_ACCESS_PRIVATE_KEY_FILE',
    'AUTH_ACCESS_PUBLIC_KEY_FILE',
    'AUTH_ACCESS_TOKEN_ISSUER',
  ];
  const previous = new Map(envKeys.map((k) => [k, process.env[k]]));
  const keyFile = (name, value) => {
    const file = join(directory, name);
    files.push(file);
    writeFileSync(file, value, { flag: 'wx', mode: 0o600 });
    return file;
  };
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }),
    service = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const caller = 'urn:gigzlk:test:marketplace:' + randomUUID(),
    audience = 'urn:gigzlk:test:auth',
    userAudience = 'urn:gigzlk:test:user';
  let db, releaseControl, auth, user, market, userPool, marketPool;
  const account = randomUUID();
  const scoped = async (key, expected) => {
    const u = new URL(process.env[key]);
    assert.equal(u.pathname, expected);
    const owner = new Pool({ connectionString: u.href });
    const schema = 'phase2_' + randomUUID().replaceAll('-', '');
    try {
      await owner.query('CREATE SCHEMA ' + schema);
    } finally {
      await owner.end();
    }
    u.searchParams.set('options', '-c search_path=' + schema);
    return u.href;
  };
  try {
    for (const key of envKeys) delete process.env[key];
    process.env.AUTH_MARKETPLACE_SERVICE_ISSUER = caller;
    process.env.AUTH_ACCESS_TOKEN_ISSUER = audience;
    process.env.AUTH_ACCESS_SIGNING_KID = 'access-test';
    process.env.AUTH_ACCESS_PRIVATE_KEY_FILE = keyFile(
      'access-private.pem',
      pair.privateKey.export({ format: 'pem', type: 'pkcs8' }),
    );
    process.env.AUTH_ACCESS_PUBLIC_KEY_FILE = keyFile(
      'access-public.pem',
      pair.publicKey.export({ format: 'pem', type: 'spki' }),
    );
    process.env.AUTH_ASSERTION_KEYS_FILE = keyFile(
      'assertions.json',
      JSON.stringify([
        {
          issuer: caller,
          subject: caller,
          audience,
          keys: [
            {
              kid: 'service-test',
              pem: service.publicKey.export({ format: 'pem', type: 'spki' }),
            },
          ],
        },
      ]),
    );
    db = new DatabaseService();
    releaseControl = await sessionControlFixture(db);
    await db.client.account.create({
      data: {
        id: account,
        email: 'phase2-' + account + '@example.invalid',
        emailNormalized: 'phase2-' + account + '@example.invalid',
        passwordHash: 'TEST_ONLY',
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
      },
    });
    const authenticatedAt = new Date(Date.now() - 1000);
    const session = await new MarketplaceSessionService(db).createForAccount(
      account,
      authenticatedAt,
      1,
      1,
    );
    auth = await NestFactory.create(AppModule, {
      logger: false,
      abortOnError: false,
    });
    configureHttp(auth);
    await auth.listen(0, '127.0.0.1');
    const authBase = await auth.getUrl();
    const token = auth
      .get(AccessSigningKeyService)
      .sign({
        issuer: audience,
        accountId: account,
        sessionId: session.sessionId,
        sessionExpiresAt: session.sessionExpiresAt,
        authenticatedAt,
      }).accessToken;
    const userUrl = await scoped('USER_TEST_DATABASE_URL', '/gigzlk_user_test');
    await userMigrations({ connectionString: userUrl });
    userPool = new Pool({ connectionString: userUrl });
    const profiles = new Profiles(userPool),
      principal = { accountId: account, audience: 'MARKETPLACE' };
    const profile = {
      expectedRevision: 0,
      displayName: 'Owned fixture',
      biography: '',
      state: 'ACTIVE',
      discoverable: false,
    };
    await profiles.save(principal, 'PUBLISHER', profile);
    user = await createUserApp(
      userRuntimeConfig({
        USER_DATABASE_URL: userUrl,
        CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
      }),
      {
        assertCurrent() {},
        create(pool) {
          return new UserServiceAuthority(
            pool,
            {
              issuer: caller,
              subject: caller,
              audience: userAudience,
              keys: new Map([['service-test', service.publicKey]]),
            },
            async () => {
              throw Error('No user profile grant');
            },
          );
        },
      },
    );
    await user.listen(0, '127.0.0.1');
    const marketUrl = await scoped(
      'MARKETPLACE_TEST_DATABASE_URL',
      '/gigzlk_marketplace_test',
    );
    await applyMigrations({ connectionString: marketUrl });
    marketPool = new Pool({ connectionString: marketUrl });
    await marketPool.query(
      'UPDATE marketplace_event_control SET enabled=true,retained_record_limit=20 WHERE id=true',
    );
    let permitted = true,
      current = true;
    const settings = {
      profile: 'REVIEWED_NON_PRODUCTION',
      jobCatalogue: require('../../../packages/bff/job-catalogues.ts'),
      accessIssuer: audience,
      authJwksUrl: authBase + '/.well-known/jwks.json',
      authSessionCheckUrl: authBase + '/internal/v1/auth/session/check',
      userEligibilityUrl:
        (await user.getUrl()) + '/internal/v1/users/eligibility',
      caller: { issuer: caller, subject: caller, kid: 'service-test' },
      authAudience: audience,
      userAudience,
      privateKey: service.privateKey,
    };
    const policy = {
      assertCurrent() {
        if (!current) throw Error('Revoked fixture registration/restore');
      },
      assertPermission(p, operation) {
        assert.ok(Object.isFrozen(p));
        assert.equal(p.accountId, account);
        if (!permitted) throw new ForbiddenException({ code: 'DOMAIN_DENIED' });
        assert.equal(operation, 'PUBLISH_JOB');
      },
    };
    const config = runtimeConfig({
      MARKETPLACE_DATABASE_URL: marketUrl,
      PORT: '3012',
      CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
    });
    await t.test(
      'configuration requires independent authority and separates receiving audiences',
      async () => {
        assert.throws(() =>
          createReviewedMarketplaceComposition(settings, undefined),
        );
        assert.throws(() =>
          createReviewedMarketplaceComposition(settings, {
            ...policy,
            async assertCurrent() {},
          }),
        );
        assert.throws(() =>
          createReviewedMarketplaceComposition(
            { ...settings, privateKey: service.publicKey },
            policy,
          ),
        );
        assert.throws(() =>
          createReviewedMarketplaceComposition(
            { ...settings, userAudience: audience },
            policy,
          ),
        );
        assert.throws(() =>
          createReviewedMarketplaceComposition(
            {
              ...settings,
              authJwksUrl: 'http://untrusted.invalid/.well-known/jwks.json',
            },
            policy,
          ),
        );
        assert.throws(() =>
          createReviewedMarketplaceComposition(
            { ...settings, authSessionCheckUrl: authBase + '/wrong' },
            policy,
          ),
        );
        assert.throws(() =>
          createReviewedMarketplaceComposition(
            { ...settings, profile: 'DISABLED' },
            policy,
          ),
        );
        const old = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
          assert.throws(() =>
            createReviewedMarketplaceComposition(settings, policy),
          );
        } finally {
          if (old === undefined) delete process.env.NODE_ENV;
          else process.env.NODE_ENV = old;
        }
      },
    );
    const composition = createReviewedMarketplaceComposition(settings, policy);
    assert.throws(()=>composition.create(marketPool).offerAuthority.assertCurrent({principal:{accountId:account,audience:'MARKETPLACE'},operation:'CREATE_OFFER',resourceId:randomUUID(),expectedRevision:1,phase:'MUTATION'}),e=>e.getStatus()===503);
    market = await createMarketplaceApp(config, composition);
    await market.listen(0, '127.0.0.1');
    const endpoint = (await market.getUrl()) + '/internal/v1/marketplace/jobs';
    let browserSearch;
    const command = {
      requestId: randomUUID(),
      title: 'Native composition',
      description: 'Owned integration',
      budgetMinor: 1000,
    };
    const publish = (body = command) =>
      fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    assert.equal(
      (await fetch((await market.getUrl()) + '/health/ready')).status,
      200,
    );
    await t.test(
      'actual Auth JWKS/session and User eligibility permit one exact idempotent SQL publication',
      async () => {
        const first = await publish();
        assert.equal(first.status, 201);
        const saved = await first.json();
        const duplicate = await publish();
        assert.equal(duplicate.status, 201);
        assert.deepEqual(await duplicate.json(), saved);
        assert.equal(
          (
            await marketPool.query(
              'SELECT count(*)::int n FROM marketplace_job',
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await marketPool.query(
              'SELECT count(*)::int n FROM marketplace_event_outbox',
            )
          ).rows[0].n,
          1,
        );
        assert.ok(
          (await db.client.serviceAssertionReplay.count({
            where: { issuer: caller },
          })) >= 4,
        );
        assert.ok(
          (
            await userPool.query(
              'SELECT count(*)::int n FROM user_service_assertion_replay',
            )
          ).rows[0].n >= 2,
        );
      },
    );
    await t.test('BFF metadata filters use actual Auth current-session checks and native PostgreSQL results', async () => {
      const {createServiceBff}=require('../../../packages/bff/http.ts');
      const {createInternalClients}=require('../../../packages/bff/internal-http.ts');
      const native=composition.create(marketPool);
      const access=new(require('../dist/marketplace-access').MarketplaceAccessVerifier)(audience,native.keys);
      const currentSession=async()=>{const verified=await access.verifyAuthorization(['Bearer '+token]);await native.requireSession(verified,token);};
      const bff=createServiceBff({origin:'https://bff.test',audience:'MARKETPLACE',timeoutMs:5000,assertReady:policy.assertCurrent,
        clients:createInternalClients({marketplace:{origin:await market.getUrl(),allowDisposableLoopback:true,timeoutMs:2000,maxInFlight:2,failureThreshold:20,cooldownMs:100}}),
        authority:{async resolve(){await currentSession();return{contextId:session.sessionId,audience:'MARKETPLACE'};},async credentials(){await currentSession();return{authorization:'Bearer '+token};},async requireDisclosure(){await currentSession();},async csrfToken(){throw Error('No writes');},async requireCsrf(){throw Error('No writes');},async beginMutation(){throw Error('No writes');}}});
      browserSearch=()=>bff(new Request('https://bff.test/api/v1/jobs?sort=id_asc&category=EVENTS&location=LK-11&shiftType=NIGHT'),['jobs']);
      const job=(await marketPool.query('SELECT id FROM marketplace_job')).rows[0];
      const declared=await fetch(endpoint+'/'+job.id+'/metadata',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:1,category:'EVENTS',location:'LK-11',shiftType:'NIGHT'})});
      assert.equal(declared.status,200);
      await marketPool.query('UPDATE marketplace_job_metadata_control SET category_ready=true,location_ready=true,shift_type_ready=true');
      const found=await browserSearch();assert.equal(found.status,200);assert.deepEqual((await found.json()).items.map(j=>j.id),[job.id]);
    });
    await t.test(
      'valid session and signing keys cannot substitute for domain permission',
      async () => {
        permitted = false;
        assert.equal(
          (await publish({ ...command, requestId: randomUUID() })).status,
          403,
        );
        permitted = true;
      },
    );
    await t.test(
      'wrong receiving audience and issuer remain dependency authentication failures',
      async () => {
        const claims = JSON.parse(
          Buffer.from(token.split('.')[1], 'base64url'),
        );
        const p = Object.freeze({
          accountId: account,
          sessionId: session.sessionId,
          audience: 'MARKETPLACE',
          expiresAt: claims.exp,
          authenticatedAt: claims.auth_time,
        });
        for (const bad of [
          { ...settings, authAudience: 'urn:gigzlk:test:wrong-auth' },
          {
            ...settings,
            caller: {
              ...settings.caller,
              issuer: 'urn:gigzlk:test:unregistered',
            },
          },
        ]) {
          const adapter = createReviewedMarketplaceComposition(
            bad,
            policy,
          ).create(marketPool);
          await assert.rejects(
            () => adapter.requireSession(p, token),
            (e) => e.getStatus() === 503,
          );
        }
        const native = composition.create(marketPool);
        await assert.rejects(
          () =>
            native.writeAuthority.requireWrite(p, 'RECORD_ACCEPTANCE', token),
          (e) => e.getStatus() === 503,
        );
      },
    );
    await t.test('real Auth session revocation during native metadata lock wait rolls back unchanged state', async () => {
      const raceSession=await new MarketplaceSessionService(db).createForAccount(account,authenticatedAt,1,1);
      const raceToken=auth.get(AccessSigningKeyService).sign({issuer:audience,accountId:account,sessionId:raceSession.sessionId,sessionExpiresAt:raceSession.sessionExpiresAt,authenticatedAt}).accessToken;
        const original=(await marketPool.query('SELECT * FROM marketplace_job')).rows[0];
        const blocker=await marketPool.connect();let pending;
        try {
          await blocker.query('BEGIN');await blocker.query('SELECT id FROM marketplace_job WHERE id=$1 FOR UPDATE',[original.id]);
          pending=fetch(endpoint+'/'+original.id+'/metadata',{method:'POST',headers:{Authorization:'Bearer '+raceToken,'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:original.revision,category:'RETAIL',location:'LK-11',shiftType:'NIGHT'})});
          void pending.catch(()=>{});
          const deadline=Date.now()+1500;
          for(;;){const waiting=await marketPool.query("SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%metadata_write_lock%'");
            if(waiting.rows.length)break;assert.ok(Date.now()<deadline,'Observe native metadata writer waiting before real Auth revocation');await new Promise(r=>setTimeout(r,10));}
          await db.client.authSession.update({where:{id:raceSession.sessionId},data:{revokedAt:new Date()}});
          await blocker.query('ROLLBACK');const denied=await pending;
          assert.equal(denied.status,401);assert.equal((await denied.json()).code,'SESSION_INVALID');
          assert.deepEqual((await marketPool.query('SELECT * FROM marketplace_job')).rows[0],original);
        } finally {await blocker.query('ROLLBACK');blocker.release();if(pending)await pending.catch(()=>{});}
    });
    await t.test(
      'authoritative profile withdrawal prevents subsequent writes',
      async () => {
        await profiles.save(principal, 'PUBLISHER', {
          ...profile,
          expectedRevision: 1,
          state: 'WITHDRAWN',
        });
        assert.equal(
          (await publish({ ...command, requestId: randomUUID() })).status,
          403,
        );
      },
    );
    await t.test(
      'current registration/restore denial withholds readiness and protected traffic',
      async () => {
        current = false;
        assert.equal(
          (await fetch((await market.getUrl()) + '/health/ready')).status,
          503,
        );
        assert.equal((await publish()).status, 503);
        current = true;
      },
    );
    await t.test(
      'User dependency outage denies readiness and writes',
      async () => {
        await user.close();
        user = undefined;
        assert.equal(
          (await fetch((await market.getUrl()) + '/health/ready')).status,
          503,
        );
        assert.equal((await publish()).status, 503);
      },
    );
    await t.test(
      'revoked real Auth session remains SESSION_INVALID rather than service failure',
      async () => {
        await db.client.authSession.update({
          where: { id: session.sessionId },
          data: { revokedAt: new Date() },
        });
        const browserDenied=await browserSearch();
        assert.equal(browserDenied.status,503);
        assert.deepEqual(await browserDenied.json(),{code:'AUTH_UNAVAILABLE',recovery:'PENDING'});
        const response = await publish();
        assert.equal(response.status, 401);
        assert.equal((await response.json()).code, 'SESSION_INVALID');
        assert.equal(
          (
            await marketPool.query(
              'SELECT count(*)::int n FROM marketplace_job',
            )
          ).rows[0].n,
          1,
        );
      },
    );
  } finally {
    if (market) await market.close();
    if (user) await user.close();
    if (auth) await auth.close();
    if (userPool) await userPool.end();
    if (marketPool) await marketPool.end();
    if (db) {
      await db.client.serviceAssertionReplay.deleteMany({
        where: { issuer: caller },
      });
      await db.client.authSession.deleteMany({ where: { accountId: account } });
      await db.client.account.deleteMany({ where: { id: account } });
      if (releaseControl) await releaseControl();
      await db.onModuleDestroy();
    }
    for (const key of envKeys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const file of files) unlinkSync(file);
    rmdirSync(directory);
  }
});
