// Joint native Auth session/signature/replay + User HTTP/SQL + restricted,
// encrypted BFF custody. Account/session/admission setup and the independently
// owned invocation association registry are disposable operator fixtures, NOT
// production grant provisioning or browser login/recovery acceptance evidence.
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import type { LocalHostOptions } from './local-host-contract.ts';
import { createLocalAcceptingBffHost } from './local-host.ts';
import { createPhase3Bff } from './phase3-composition.ts';
import { createUserProfileFactsClient } from './marketplace-profile-facts.ts';
import { sameBinding } from './orchestrator.ts';

const require = createRequire(import.meta.url);
const { NestFactory } = require('../../../../services/auth/node_modules/@nestjs/core');
const { AppModule } = require('../../../../services/auth/dist/app.module');
const { configureHttp } = require('../../../../services/auth/dist/configure-http');
const { DatabaseService } = require('../../../../services/auth/dist/database.service');
const { MarketplaceSessionService } = require('../../../../services/auth/dist/sessions/marketplace-session.service');
const { AccessSigningKeyService } = require('../../../../services/auth/dist/access-tokens/access-signing-key.service');
const { sessionControlFixture } = require('../../../../services/auth/scripts/session-control-fixture.cjs');
const { createUserApp } = require('../../../../services/user/dist/runtime');
const { runtimeConfig } = require('../../../../services/user/dist/runtime-config');
const { applyMigrations } = require('../../../../services/user/dist/migrations');
const { createUserProfileFactsHostBinding } = require('../../../../services/user/dist/profile-facts-host-binding');
const { Profiles } = require('../../../../services/user/dist/profiles');

export async function nativeProfileFactsIntegration(t: TestContext, options: LocalHostOptions) {
  const authUrl = new URL(process.env.DATABASE_URL ?? ''), userUrl = new URL(process.env.USER_TEST_DATABASE_URL ?? '');
  assert.equal(authUrl.hostname, '127.0.0.1'); assert.equal(authUrl.pathname, '/gigzlk_auth_ci');
  assert.equal(userUrl.hostname, '127.0.0.1'); assert.equal(userUrl.pathname, '/gigzlk_user_test');
  const directory = await mkdtemp(join(tmpdir(), 'profile-facts-native-'));
  const names = ['AUTH_ASSERTION_KEYS_FILE', 'AUTH_MARKETPLACE_SERVICE_ISSUER', 'AUTH_MARKETPLACE_BFF_ISSUER',
    'AUTH_ADMIN_BFF_ISSUER', 'AUTH_LEARNING_SERVICE_ISSUER', 'AUTH_OPERATIONS_SERVICE_ISSUER',
    'AUTH_ACCESS_SIGNING_KID', 'AUTH_ACCESS_PRIVATE_KEY_FILE', 'AUTH_ACCESS_PUBLIC_KEY_FILE', 'AUTH_ACCESS_TOKEN_ISSUER'];
  const previous = new Map(names.map(key => [key, process.env[key]]));
  const serviceKeys = generateKeyPairSync('rsa', { modulusLength: 2048 }), accessKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const issuer = options.callerIssuer, authAudience = options.serviceAudience, userAudience = 'urn:test:profile-facts:user';
  const account = randomUUID(), other = randomUUID(), schema = 'profile_host_' + randomBytes(8).toString('hex');
  const role = 'profile_user_' + randomBytes(6).toString('hex'), password = randomBytes(24).toString('hex');
  const owner = new Pool({ connectionString: userUrl.href });
  let db: InstanceType<typeof DatabaseService> | undefined, authApp: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  let userApp: Awaited<ReturnType<typeof createUserApp>> | undefined, userOwner: Pool | undefined;
  let releaseControl: (() => Promise<unknown>) | undefined, roleCreated = false, schemaCreated = false;
  const encode = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const assertion = (audience: string) => {
    const now = Math.floor(Date.now() / 1000), data = encode({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'profile-test' }) + '.' +
      encode({ iss: issuer, sub: issuer, aud: audience, iat: now, exp: now + 30, jti: randomBytes(16).toString('hex') });
    return data + '.' + sign('sha256', Buffer.from(data), serviceKeys.privateKey).toString('base64url');
  };
  try {
    for (const key of names) delete process.env[key];
    const file = async (name: string, value: string) => { const path = join(directory, name); await writeFile(path, value, { mode: 0o600, flag: 'wx' }); return path; };
    process.env.AUTH_MARKETPLACE_SERVICE_ISSUER = issuer;
    process.env.AUTH_ACCESS_TOKEN_ISSUER = authAudience; process.env.AUTH_ACCESS_SIGNING_KID = 'access-test';
    process.env.AUTH_ACCESS_PRIVATE_KEY_FILE = await file('access-private.pem', accessKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
    process.env.AUTH_ACCESS_PUBLIC_KEY_FILE = await file('access-public.pem', accessKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
    process.env.AUTH_ASSERTION_KEYS_FILE = await file('assertions.json', JSON.stringify([{ issuer, subject: issuer, audience: authAudience,
      keys: [{ kid: 'profile-test', pem: serviceKeys.publicKey.export({ type: 'spki', format: 'pem' }) }] }]));
    db = new DatabaseService(); releaseControl = await sessionControlFixture(db);
    await db!.client.account.create({ data: { id: account, email: account + '@example.invalid', emailNormalized: account + '@example.invalid',
      passwordHash: 'TEST_ONLY_NOT_A_PASSWORD', status: 'ACTIVE', emailVerifiedAt: new Date() } });
    const authenticatedAt = new Date(Date.now() - 1000), session = await new MarketplaceSessionService(db).createForAccount(account, authenticatedAt, 1, 1);
    authApp = await NestFactory.create(AppModule, { logger: false, abortOnError: false }); configureHttp(authApp); await authApp!.listen(0, '127.0.0.1');
    const authOrigin = await authApp!.getUrl();
    const access = authApp!.get(AccessSigningKeyService).sign({ issuer: authAudience, accountId: account, sessionId: session.sessionId,
      sessionExpiresAt: session.sessionExpiresAt, authenticatedAt });
    let authAvailable = true, registrationCurrent = true, duringRead: (() => Promise<void>) | undefined;
    let beforeUserDisclosure: (() => Promise<void>) | undefined;
    const current = () => { if (!registrationCurrent) throw Error('PRIVATE_REGISTRATION_REVOKED'); };
    const nativeSession = async (_proof: string, token: string) => {
      if (!authAvailable) throw Error('PRIVATE_AUTH_DEPENDENCY');
      const response = await fetch(authOrigin + '/internal/v1/auth/session/check', { method: 'POST', signal: AbortSignal.timeout(1000),
        headers: { Authorization: 'Bearer ' + assertion(authAudience), 'Content-Type': 'application/json' }, body: JSON.stringify({ accessToken: token }) });
      if (response.status !== 200) throw Error('Native session denied');
      const body = await response.json();
      assert.equal(body.status, 'ACTIVE'); assert.equal(body.audience, 'marketplace');
      return { ...body, sessionExpiresAt: new Date(body.sessionExpiresAt) };
    };
    // This host has native session validation; no login or account receiver double
    // is called. The fixture installs one Auth-issued credential through the real
    // custody transitions solely to exercise session disclosure.
    const host = await createLocalAcceptingBffHost({ ...options, assertion: async () => assertion(authAudience),
      receivers: { ...options.receivers, session: nativeSession } });
    const origin = 'https://localhost:18444', graph = createPhase3Bff({ enabled: true, origin }, host.bindings);
    const request = (cookies = '', extra: Record<string, string> = {}) => new Request(origin + '/api/v1/auth/session', {
      headers: { origin, 'sec-fetch-site': 'same-origin', cookie: cookies, ...extra },
    });
    const first = await graph.context(new Request(origin + '/api/v1/client-context', { headers: { origin, 'sec-fetch-site': 'same-origin' } }));
    assert.equal(first.status, 200); const preCookie = first.headers.get('set-cookie')!.split(';')[0];
    assert.equal((await graph.context(new Request(origin + '/api/v1/client-context', { headers: { origin, 'sec-fetch-site': 'same-origin', cookie: preCookie } }))).status, 200);
    const context = await host.custody.preauth(preCookie.split('=')[1]), initial = host.custody.newBinding(context);
    const deadline = await host.custody.reserve(context, 'LOGIN', initial);
    await host.custody.commitment(initial.operationId, 'a'.repeat(64), deadline);
    const admitted = { ...initial, admission: { namespaceId: randomUUID(), epoch: randomUUID(), attemptComponent: randomUUID() } };
    await host.custody.prepare(admitted);
    const binding = { ...admitted, admission: { ...admitted.admission, attemptId: randomUUID() } };
    await host.custody.associate(binding);
    await host.custody.activate(binding, { binding, audience: 'marketplace', sessionId: session.sessionId, accessToken: access.accessToken,
      accessExpiresAt: access.accessExpiresAt.getTime(), sessionExpiresAt: session.sessionExpiresAt.getTime() });
    const receipt = await host.custody.receipt(binding);
    const cookies = 'gigzlk-session=' + receipt.sessionSelector + '; __Host-gigzlk-recovery=' + receipt.recoverySelector;
    await host.custody.confirm(receipt.sessionSelector, receipt.recoverySelector);

    await owner.query('CREATE SCHEMA ' + schema); schemaCreated = true;
    userUrl.searchParams.set('options', '-c search_path=' + schema);
    const userEnv = { USER_DATABASE_URL: userUrl.href, NODE_ENV: 'test', CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION' };
    await applyMigrations(runtimeConfig(userEnv).database);
    userOwner = new Pool({ connectionString: userUrl.href });
    const profiles = new Profiles(userOwner), profile = { expectedRevision: 0, displayName: 'Private fixture', biography: '', state: 'ACTIVE', discoverable: false };
    await profiles.save({ accountId: account, audience: 'MARKETPLACE' }, 'WORKER', profile);
    await profiles.save({ accountId: account, audience: 'MARKETPLACE' }, 'PUBLISHER', profile);
    await profiles.save({ accountId: other, audience: 'MARKETPLACE' }, 'WORKER', profile);
    await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`); roleCreated = true;
    await owner.query(`GRANT CONNECT ON DATABASE gigzlk_user_test TO ${role}; GRANT USAGE ON SCHEMA ${schema} TO ${role};
      GRANT SELECT ON ${schema}.user_profile, ${schema}.user_schema_migration TO ${role};
      GRANT INSERT ON ${schema}.user_service_assertion_replay TO ${role}`);
    const restrictedUrl = new URL(userUrl); restrictedUrl.username = role; restrictedUrl.password = password;
    // No AsyncLocalStorage/shared mutable current request. Each signed assertion
    // has its own original server-held custody association, never browser fields.
    const invocations = new Map<string, Awaited<ReturnType<typeof host.custody.selected>>>();
    const composition = createUserProfileFactsHostBinding(userEnv,
      { issuer, subject: issuer, audience: userAudience, keys: new Map([['profile-test', serviceKeys.publicKey]]) }, {
        assertCurrent: current,
        async resolveSession(req: { headers: { authorization?: string } }, signal: AbortSignal) {
          const original = invocations.get(req.headers.authorization ?? '');
          if (!original) throw Error('No independently registered invocation');
          const validate = async () => {
            signal.throwIfAborted(); current();
            const selected = await host.custody.selected(receipt.sessionSelector);
            assert.ok(sameBinding(original.binding, selected.binding)); assert.equal(original.accessToken, selected.accessToken);
            const native = await nativeSession('', selected.accessToken);
            assert.equal(native.sessionId, original.sessionId); current(); signal.throwIfAborted(); return native;
          };
          const native = await validate(); let checks = 0;
          return { accountId: native.accountId, sessionId: native.sessionId, audience: 'MARKETPLACE', async requireCurrent() {
            if (++checks === 2 && beforeUserDisclosure) await beforeUserDisclosure();
            const now = await validate(); assert.equal(now.accountId, native.accountId); assert.equal(now.sessionId, native.sessionId);
          } };
        },
      });
    userApp = await createUserApp(runtimeConfig({ ...userEnv, USER_DATABASE_URL: restrictedUrl.href }), composition);
    await userApp!.listen(0, '127.0.0.1'); const userOrigin = await userApp!.getUrl();
    const signedInvocation = async () => {
      const token = assertion(userAudience); invocations.set('Bearer ' + token, await host.custody.selected(receipt.sessionSelector)); return token;
    };
    const client = createUserProfileFactsClient({ origin: userOrigin, assertCurrent: current, assertion: signedInvocation });
    const profileHost = await createLocalAcceptingBffHost({ ...options, assertion: async () => assertion(authAudience),
      receivers: { ...options.receivers, session: nativeSession }, profileFacts: { assertCurrent: current, async read(accountId, signal) {
        const result = await client.read(accountId, signal); if (duringRead) await duringRead(); return result;
      } } });
    const profileGraph = createPhase3Bff({ enabled: true, origin }, profileHost.bindings);
    const read = () => profileGraph.auth(request(cookies), 'session');
    const unavailable = async () => { const response = await read(); assert.equal(response.status, 503); assert.deepEqual(await response.json(), { code: 'AUTH_UNAVAILABLE' }); };
    await t.test('native Auth -> restricted User -> restricted encrypted BFF returns only current profile facts', async () => {
      const response = await read(); assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { code: 'AUTHENTICATED', profileFacts: { version: 'GIGZLK_MARKETPLACE_PROFILE_FACTS_V1',
        profiles: [{ kind: 'WORKER', revision: 1 }, { kind: 'PUBLISHER', revision: 1 }] } });
    });
    await t.test('absent binding preserves code-only role-unverified native session', async () => {
      const response = await graph.auth(request(cookies), 'session'); assert.equal(response.status, 200); assert.deepEqual(await response.json(), { code: 'AUTHENTICATED' });
    });
    await t.test('signed caller cannot read another account, spoof browser identity, or mutate User profiles', async () => {
      const response = await fetch(userOrigin + '/internal/v1/users/eligibility', { method: 'POST', headers: {
        Authorization: 'Bearer ' + await signedInvocation(), 'Content-Type': 'application/json', 'x-account-id': other, 'x-role': 'ADMIN', 'x-mfa': 'true',
      }, body: JSON.stringify({ accountId: other, kind: 'WORKER' }) }); assert.equal(response.status, 403);
      await assert.rejects(() => client.read(other, new AbortController().signal));
      const spoof = await fetch(userOrigin + '/internal/v1/users/eligibility', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-account-id': account, 'x-role': 'WORKER' },
        body: JSON.stringify({ accountId: account, kind: 'WORKER' }) }); assert.equal(spoof.status, 401);
      const own = await fetch(userOrigin + '/internal/v1/users/me/profiles/WORKER', { headers: { Authorization: 'Bearer ' + await signedInvocation() } }); assert.equal(own.status, 403);
    });
    await t.test('withdrawn profiles are excluded, not converted into permissions or dashboard records', async () => {
      await profiles.save({ accountId: account, audience: 'MARKETPLACE' }, 'WORKER', { ...profile, state: 'WITHDRAWN', expectedRevision: 1 });
      const response = await read(); const body = await response.json(); assert.equal(response.status, 200);
      assert.deepEqual(body.profileFacts.profiles, [{ kind: 'PUBLISHER', revision: 1 }]);
      assert.deepEqual(Object.keys(body).sort(), ['code', 'profileFacts']);
      for (const field of ['roles', 'permissions', 'mfa', 'dashboard', 'records', 'accountId']) assert.equal(JSON.stringify(body).includes('"' + field + '"'), false);
    });
    await t.test('registration revocation before final BFF disclosure withholds User facts', async () => {
      duringRead = async () => { registrationCurrent = false; }; await unavailable(); duringRead = undefined; registrationCurrent = true;
    });
    await t.test('User post-read barrier denies session and registration revoked during lookup', async () => {
      beforeUserDisclosure = async () => { registrationCurrent = false; };
      await assert.rejects(() => client.read(account, new AbortController().signal));
      beforeUserDisclosure = undefined; registrationCurrent = true;
      beforeUserDisclosure = async () => { await db!.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: new Date() } }); };
      await assert.rejects(() => client.read(account, new AbortController().signal));
      beforeUserDisclosure = undefined;
      // Disposable fixture reset only; no production revocation restoration.
      await db!.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: null } });
    });
    await t.test('Auth dependency failure has no profile fallback', async () => { authAvailable = false; await unavailable(); authAvailable = true; });
    await t.test('User dependency failure has no empty-profile fallback', async () => {
      await userApp!.close(); userApp = undefined; await unavailable();
      userApp = await createUserApp(runtimeConfig({ ...userEnv, USER_DATABASE_URL: restrictedUrl.href }), composition);
      // Existing provider origin remains closed; no automatic failover/replacement.
    });
    // Restart only for the separate current-session test, using a fresh explicit
    // client/host binding; the failed binding itself never silently recovers.
    await userApp!.listen(new URL(userOrigin).port, '127.0.0.1');
    await t.test('session revoked after User lookup withholds facts; expired/unauthenticated sessions remain denied', async () => {
      duringRead = async () => { await db!.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: new Date() } }); };
      await unavailable(); duringRead = undefined;
      assert.notEqual((await profileGraph.auth(request(), 'session')).status, 200);
      await db!.client.authSession.update({ where: { id: session.sessionId }, data: { revokedAt: null, expiresAt: new Date(Date.now() - 1000) } });
      await unavailable();
    });
  } finally {
    await userApp?.close(); await authApp?.close();
    if (db) { await db.client.authSession.deleteMany({ where: { accountId: account } }); await db.client.account.deleteMany({ where: { id: account } }); await releaseControl?.(); await db.onModuleDestroy(); }
    await userOwner?.end();
    if (schemaCreated) await owner.query('DROP SCHEMA ' + schema + ' CASCADE');
    if (roleCreated) { await owner.query('DROP OWNED BY ' + role); await owner.query('DROP ROLE ' + role); }
    await owner.end();
    for (const [key, value] of previous) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(directory, { recursive: true, force: true });
  }
}
