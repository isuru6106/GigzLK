// Disposable PostgreSQL + actual built Auth/Prisma writers. No live activation.
// Prerequisite: npm --prefix services/auth run build (including Prisma generate).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { randomBytes, randomUUID, generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const auth = name => require(path.join(root, 'services/auth/dist', name));
const { Pool } = require(path.join(root, 'services/auth/node_modules/pg'));

test('native Auth writes use the actual restricted LOGIN packet', async t => {
  const name = 'gigzlk-native-role-' + process.pid;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gigzlk-native-role-'));
  const previous = { ...process.env };
  const password = randomBytes(24).toString('hex');
  const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const sql = (db, text, vars = []) => {
    const r = spawnSync('docker', ['exec', '-i', name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', db, ...vars.flatMap(([k, v]) => ['-v', k + '=' + v])], { input: text, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  let owner, database;
  try {
    process.env.POSTGRES_PASSWORD = password;
    docker('run', '-d', '--rm', '--name', name, '-p', '127.0.0.1::5432', '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_PASSWORD', 'postgres:17-bookworm');
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try { docker('exec', name, 'pg_isready', '-U', 'postgres'); ready = true; break; }
      catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
    assert.ok(ready, 'owned PostgreSQL readiness');
    sql('postgres', 'CREATE DATABASE gigzlk_auth_local');
    for (const db of ['postgres', 'template0', 'template1', 'gigzlk_auth_local']) sql('postgres', `REVOKE CONNECT,TEMP ON DATABASE ${db} FROM PUBLIC`);
    sql('gigzlk_auth_local', 'REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    const migrations = path.join(root, 'services/auth/prisma/migrations');
    for (const item of fs.readdirSync(migrations).sort()) {
      const file = path.join(migrations, item, 'migration.sql');
      if (fs.existsSync(file)) sql('gigzlk_auth_local', fs.readFileSync(file, 'utf8'));
    }
    sql('gigzlk_auth_local', fs.readFileSync(path.join(__dirname, 'local-e2e-login-roles.sql'), 'utf8'), [['local_only', 'YES_ISOLATED_CLUSTER'], ['kind', 'auth_runtime'], ['schema_name', 'public']]);
    sql('gigzlk_auth_local', `ALTER ROLE local_e2e_auth_runtime PASSWORD '${password}'`);
    const port = docker('port', name, '5432/tcp').split(':').at(-1);
    const connection = role => `postgresql://${role}:${password}@127.0.0.1:${port}/gigzlk_auth_local`;
    owner = new Pool({ connectionString: connection('postgres'), max: 1 });
    const epoch = randomUUID(), issuer = 'native-role-fixture', subject = 'bff', audience = 'auth';
    await owner.query(`INSERT INTO "AuthAdmissionControl"(id,epoch,enabled,"activeHour","closedThroughHour","updatedAt") VALUES('admission',$1,true,floor(extract(epoch from clock_timestamp())/3600),-1,clock_timestamp())`, [epoch]);
    await owner.query(`UPDATE "AuthPhase3Control" SET enabled=true,"restoreEpoch"=$1,origin='https://localhost:18444',"retainedLimit"=10000 WHERE id='phase3'`, [epoch]);
    const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicPem = keys.publicKey.export({ type: 'spki', format: 'pem' });
    const privateFile = path.join(dir, 'signing.pem'), publicFile = path.join(dir, 'public.pem'), issuersFile = path.join(dir, 'issuers.json');
    fs.writeFileSync(privateFile, keys.privateKey.export({ type: 'pkcs8', format: 'pem' }));
    fs.writeFileSync(publicFile, publicPem);
    fs.writeFileSync(issuersFile, JSON.stringify([{ issuer, subject, audience, keys: [{ kid: 'fixture-v1', pem: publicPem }] }]));
    Object.assign(process.env, { NODE_ENV: 'test', DATABASE_URL: connection('local_e2e_auth_runtime'), AUTH_ASSERTION_KEYS_FILE: issuersFile, AUTH_ACCESS_SIGNING_KID: 'fixture-v1', AUTH_ACCESS_PRIVATE_KEY_FILE: privateFile, AUTH_ACCESS_PUBLIC_KEY_FILE: publicFile, AUTH_ACCESS_TOKEN_ISSUER: 'https://localhost:18444' });
    // Do not inherit an unrelated operator verification ring into this fixture.
    delete process.env.AUTH_ACCESS_VERIFICATION_KEYS_FILE;
    const { DatabaseService } = auth('database.service.js');
    database = new DatabaseService();
    const runtime = database.pool;
    assert.equal((await runtime.query('SELECT current_user AS role')).rows[0].role, 'local_e2e_auth_runtime');
    const config = auth('phase3/phase3-config.js').phase3Config({ NODE_ENV: 'test', AUTH_PHASE3_ENABLED: 'true', AUTH_PHASE3_PROFILE: 'LOCAL_REVIEWED_V1', AUTH_PHASE3_PUBLIC_ORIGIN: 'https://localhost:18444' });
    const commitmentKey = randomBytes(32), proofLib = auth('phase3/payload-proof-v1.js');
    let restoreCurrent = true;
    const authority = new (auth('phase3/payload-authority.service.js').PayloadAuthorityService)(database, config, [{ issuer, subject, audience, keyId: 'fixture-v1', publicKey: keys.publicKey, commitmentKeyId: 'fixture-v1', commitmentKey }], epoch, requested => { assert.ok(restoreCurrent && requested === epoch); });
    const serviceAdmission = new (auth('service-auth/assertion-admission.service.js').AssertionAdmissionService)(new (auth('service-auth/assertion-keys.service.js').AssertionKeysService)(), new (auth('service-auth/assertion-replay.service.js').AssertionReplayService)(database));
    const credentials = new (auth('credentials/credentials.service.js').CredentialsService)(database);
    await credentials.onModuleInit();
    const accessKeys = new (auth('access-tokens/access-signing-key.service.js').AccessSigningKeyService)();
    let issuedLink;
    const delivery = auth('phase3/verification-registration.js').createVerificationRegistration(database, authority, {
      // Explicit test-only issuer binding; production host permissions are unchanged.
      async requireIssue(e, accountId, tx) {
        await authority.requireCurrent(e, tx);
        assert.equal(e.proof.action, 'REGISTER');
        assert.equal((await tx.account.findUnique({ where: { id: accountId } })).status, 'PENDING_VERIFICATION');
      },
      notifications: { async submit(input) {
        // Delivery spy only: assert visibility through a DIFFERENT connection after commit.
        assert.equal((await owner.query('SELECT count(*) AS n FROM "EmailVerificationToken"')).rows[0].n, '1');
        issuedLink = input.verificationUrl;
      } },
    });
    const ports = auth('phase3/phase3-auth-ports.js').createPhase3AuthPorts({ config, database, admission: serviceAdmission, callerIssuer: issuer, payloadAuthority: authority, credentials, keys: accessKeys, emailVerification: new (auth('email-verification/email-verification.service.js').EmailVerificationService)(database), registerDelivery: delivery });
    function assertion() {
      const now = Math.floor(Date.now() / 1000);
      const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'gigzlk-service-assertion+jwt', kid: 'fixture-v1' })).toString('base64url');
      const p = Buffer.from(JSON.stringify({ iss: issuer, sub: subject, aud: audience, jti: randomBytes(16).toString('hex'), iat: now, exp: now + 30 })).toString('base64url');
      return h + '.' + p + '.' + sign('RSA-SHA256', Buffer.from(h + '.' + p), keys.privateKey).toString('base64url');
    }
    async function envelope(action, payload, admission = null, contextBinding = randomBytes(32).toString('base64url')) {
      const now = Date.now();
      const proof = proofLib.createPayloadProof({ version: proofLib.payloadProofVersion, stage: admission ? 'VERIFICATION' : 'PAYLOAD', callerIssuer: issuer, serviceAudience: audience, application: 'MARKETPLACE', contextBinding, bffEpoch: randomBytes(32).toString('base64url'), operationId: randomUUID(), action, method: 'POST', path: proofLib.proofPaths[action], deadline: now + 30000, admission }, 'fixture-v1', commitmentKey, payload);
      const signed = proofLib.signPayloadProof({ issuer, subject, audience, keyId: 'fixture-v1', issuedAt: now, expiresAt: now + 30000, nonce: randomBytes(16).toString('hex'), proof }, keys.privateKey);
      await owner.query(`INSERT INTO "AuthPhase3PayloadGrant"(id,version,issuer,subject,audience,"keyId","restoreEpoch",proof,"expiresAt") VALUES($1,1,$2,$3,$4,$5,$6,$7,$8)`, [randomUUID(), issuer, subject, audience, 'fixture-v1', epoch, proof, new Date(signed.expiresAt)]);
      return signed;
    }
    const input = { email: 'native-' + randomUUID() + '@example.test', password: randomBytes(24).toString('base64url') + 'aA1!' };
    let accountId, login;
    await t.test('native registration commits Prisma defaults and verification token using restricted LOGIN', async () => {
      const result = await ports.register(assertion(), await envelope('REGISTER', input), input);
      accountId = result.id;
      assert.equal(result.status, 'PENDING_VERIFICATION');
      const account = await database.client.account.findUnique({ where: { id: accountId } });
      assert.equal(account.status, 'PENDING_VERIFICATION');
      assert.equal(account.credentialVersion, 1);
      assert.equal(account.marketplaceAuthGeneration, 1);
      assert.equal(account.emailVerifiedAt, null);
      assert.equal(await database.client.emailVerificationToken.count({ where: { accountId } }), 1);
      assert.ok(issuedLink.startsWith('https://localhost:18444/verify-email#token='));
      const token = new URLSearchParams(new URL(issuedLink).hash.slice(1)).get('token');
      const stored = await database.client.emailVerificationToken.findFirst({ where: { accountId } });
      assert.equal(stored.tokenHash, auth('email-verification/verification-token.js').hashVerificationToken(token));
      assert.equal(stored.consumedAt, null);
    });
    assert.ok(accountId, 'registration must succeed before adjacent native flow checks');
    await t.test('native verification, admission and login writers retain exact scoped grants', async () => {
      const token = new URLSearchParams(new URL(issuedLink).hash.slice(1)).get('token');
      const payload = { token };
      assert.equal((await ports.verifyEmail(assertion(), await envelope('VERIFY_EMAIL', payload), payload)).status, 'VERIFIED');
      assert.ok((await database.client.emailVerificationToken.findFirst({ where: { accountId } })).consumedAt);
      const namespace = await new (auth('sessions/auth-admission-namespace.service.js').AuthAdmissionNamespaceService)(database).current();
      const binding = { callerIssuer: issuer, audience: 'MARKETPLACE', contextBinding: randomBytes(32).toString('base64url'), namespaceId: namespace.namespaceId, attemptComponent: randomUUID() };
      const reserved = await new (auth('sessions/auth-admission-reservation.service.js').AuthAdmissionReservationService)(database).reserve(binding);
      const admitted = await new (auth('sessions/auth-admission-consumption.service.js').AuthAdmissionConsumptionService)(database).consume({ ...binding, authorization: reserved.authorization });
      assert.equal(admitted.status, 'ADMITTED');
      const signed = await envelope('LOGIN', input, { ...namespace, attemptComponent: binding.attemptComponent, attemptId: admitted.attemptId }, binding.contextBinding);
      login = await ports.login(assertion(), signed, { ...binding, attemptId: admitted.attemptId, verificationClaim: admitted.verificationClaim }, input);
      assert.equal((await ports.session(assertion(), login.accessToken)).status, 'ACTIVE');
    });
    await t.test('native reset supersedes, consumes once and invalidates the original session', async () => {
      const issuerService = new (auth('credentials/password-reset-v1.service.js').PasswordResetV1Service)(database, {
        async resolve() { return { accountId, callerIssuer: issuer }; },
        async requireCurrent(binding, tx) { assert.equal(binding.accountId, accountId); assert.equal((await tx.account.findUnique({ where: { id: accountId } })).status, 'ACTIVE'); },
      });
      const previousProof = await issuerService.issue({});
      const currentProof = await issuerService.issue({});
      assert.ok((await database.client.passwordResetProof.findUnique({ where: { id: previousProof.proofId } })).supersededAt);
      const payload = { token: currentProof.token, newPassword: randomBytes(24).toString('base64url') + 'aA1!' };
      assert.equal((await ports.confirmReset(assertion(), await envelope('CONFIRM_PASSWORD_RESET', payload), payload)).status, 'PASSWORD_RESET_COMPLETE');
      assert.ok((await database.client.authSession.findUnique({ where: { id: login.sessionId } })).revokedAt);
      assert.equal((await database.client.account.findUnique({ where: { id: accountId } })).credentialVersion, 2);
      assert.equal((await credentials.validate({ email: input.email, password: payload.newPassword })).accountId, accountId);
      await assert.rejects(credentials.validate(input));
      await assert.rejects(ports.session(assertion(), login.accessToken));
      await assert.rejects(ports.confirmReset(assertion(), await envelope('CONFIRM_PASSWORD_RESET', payload), payload));
    });
    await t.test('emailVerifiedAt INSERT, DDL and grant provisioning remain privilege-denied', async () => {
      for (const query of ['CREATE TABLE forbidden(id int)', 'UPDATE "AuthPhase3Control" SET enabled=false', `INSERT INTO "Account"(id,email,"emailNormalized","passwordHash","emailVerifiedAt","updatedAt") VALUES(gen_random_uuid(),'denied@example.test','denied@example.test','synthetic',clock_timestamp(),clock_timestamp())`]) {
        await assert.rejects(runtime.query(query), error => error.code === '42501');
      }
    });
    await t.test('removing Prisma default-column INSERT rights reproduces registration denial without partial account', async () => {
      await owner.query('REVOKE INSERT(status,"credentialVersion","marketplaceAuthGeneration") ON "Account" FROM local_e2e_auth_runtime');
      const denied = { ...input, email: 'denied-' + randomUUID() + '@example.test' };
      await assert.rejects(ports.register(assertion(), await envelope('REGISTER', denied), denied), error => error.getResponse?.().code === 'REGISTRATION_UNAVAILABLE');
      assert.equal(await database.client.account.count({ where: { emailNormalized: denied.email } }), 0);
    });
    restoreCurrent = false;
  } finally {
    try {
      await Promise.all([database?.onModuleDestroy(), owner?.end()]);
    } finally {
      try { docker('rm', '-f', name); } finally {
        try { fs.rmSync(dir, { recursive: true, force: true }); } finally {
          for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
          Object.assign(process.env, previous);
        }
      }
    }
  }
});
