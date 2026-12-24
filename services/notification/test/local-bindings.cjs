// Real restricted LOGINs in an isolated cluster. Owner credentials are fixture-only.
const { test } = require('node:test'),
  assert = require('node:assert/strict');
const {
  generateKeyPairSync,
  sign,
  randomUUID,
  randomBytes,
} = require('node:crypto');
const { PrismaClient } = require('../dist/src/generated/prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const {
  VerificationNotificationRepository,
} = require('../dist/src/email-verification/verification-notification.repository');
const {
  VerificationDeliveryRepository,
} = require('../dist/src/email-verification/verification-delivery.repository');
const {
  VerificationPayloadCrypto,
} = require('../dist/src/email-verification/verification-payload.crypto');
const {
  VerificationRequestFingerprint,
} = require('../dist/src/email-verification/verification-request.fingerprint');
const {
  createLocalNotificationAdmission,
} = require('../dist/src/email-verification/local-admission');
const {
  phase3NotificationAuth,
} = require('../dist/src/email-verification/phase3-composition');
const {
  openLocalNotificationAdmission,
} = require('../dist/src/email-verification/local-admission-host');
function connect(name) {
  const u = new URL(process.env[name]);
  assert.equal(u.pathname, '/gigzlk_notification_test');
  assert.equal(u.hostname, '127.0.0.1');
  const schema = u.searchParams.get('schema');
  assert.match(schema, /^mailpit_[a-f0-9]{32}$/);
  // Match pg's last URL value, then its absent/empty PGOPTIONS fallback.
  const options = (
    u.searchParams.getAll('options').at(-1) ||
    process.env.PGOPTIONS ||
    ''
  ).trim();
  u.searchParams.set('options', `${options} -c TimeZone=UTC`.trim());
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: u.href }, { schema }),
  });
}
test('local Notification bindings and exact #352 API/worker LOGIN separation', async (t) => {
  const api = connect('LOCAL_TEST_API_URL'),
    worker = connect('LOCAL_TEST_WORKER_URL'),
    owner = connect('LOCAL_TEST_OWNER_URL'),
    authority = connect('LOCAL_TEST_AUTHORITY_URL');
  const epoch = process.env.LOCAL_TEST_EPOCH,
    issuer = 'fixture-auth-' + randomUUID(),
    caller = 'caller-' + randomUUID(),
    audience = 'urn:gigzlk:local:notification';
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const env = {
    NODE_ENV: 'test',
    NOTIFICATION_LOCAL_BINDINGS: 'LOCAL_E2E_V1',
    NOTIFICATION_LOCAL_EPOCH: epoch,
    NOTIFICATION_ACCEPTING_COMPOSITION: 'true',
    NOTIFICATION_INTERNAL_API_ENABLED: 'true',
    NOTIFICATION_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
  };
  const token = (patch = {}, jti = randomBytes(16).toString('hex')) => {
    const now = Math.floor(Date.now() / 1000),
      header = Buffer.from(
        JSON.stringify({
          alg: 'RS256',
          typ: 'gigzlk-service-assertion+jwt',
          kid: 'fixture',
        }),
      ).toString('base64url'),
      payload = Buffer.from(
        JSON.stringify({
          iss: issuer,
          sub: 'fixture-auth',
          aud: audience,
          jti,
          iat: now,
          exp: now + 30,
          ...patch,
        }),
      ).toString('base64url');
    return (
      'Bearer ' +
      header +
      '.' +
      payload +
      '.' +
      sign('sha256', Buffer.from(header + '.' + payload), privateKey).toString(
        'base64url',
      )
    );
  };
  const input = () => ({
    requestId: randomUUID(),
    recipientEmail: 'fixture@example.test',
    resetUrl: 'https://localhost:18444/reset-password#synthetic',
    expiresAt: new Date(Date.now() + 1800000).toISOString(),
    templateId: 'password-reset-v1',
  });
  const encryption = new VerificationPayloadCrypto(
      'fixture',
      new Map([['fixture', Buffer.alloc(32, 1)]]),
    ),
    fingerprints = new VerificationRequestFingerprint(
      'fixture',
      new Map([['fixture', Buffer.alloc(32, 2)]]),
    );
  const repository = new VerificationNotificationRepository(
      api,
      encryption,
      fingerprints,
      { origin: 'https://localhost:18444', pathname: '/verify-email' },
      { origin: 'https://localhost:18444', pathname: '/reset-password' },
    ),
    apiDelivery = new VerificationDeliveryRepository(api),
    workerDelivery = new VerificationDeliveryRepository(worker);
  let id, host;
  try {
    for (const client of [api, worker, owner, authority]) {
      const [session] =
        await client.$queryRaw`SELECT current_setting('TimeZone') AS zone,current_schema() AS schema`;
      assert.equal(session.zone, 'UTC');
      assert.equal(
        session.schema,
        new URL(process.env.LOCAL_TEST_OWNER_URL).searchParams.get('schema'),
      );
    }
    await owner.$executeRaw`INSERT INTO notification_local_control(id,enabled,epoch,max_replays) VALUES(1,true,${epoch}::uuid,1000) ON CONFLICT(id) DO UPDATE SET enabled=true,epoch=EXCLUDED.epoch`;
    await owner.$executeRaw`INSERT INTO notification_local_producer(issuer,subject,audience,caller_id,kid,public_key,revision,expires_at) VALUES(${issuer},'fixture-auth',${audience},${caller},'fixture',${publicKey.export({ format: 'pem', type: 'spki' }).toString()},1,clock_timestamp()+interval '1 hour')`;
    for (const operation of [
      'SUBMIT_PASSWORD_RESET',
      'SUBMIT_VERIFICATION',
      'READ_NOTIFICATION',
      'CANCEL_NOTIFICATION',
    ])
      await owner.$executeRaw`INSERT INTO notification_local_grant(issuer,operation,revision,expires_at) VALUES(${issuer},${operation},1,clock_timestamp()+interval '1 hour')`;
    host = openLocalNotificationAdmission({
      ...env,
      NOTIFICATION_AUTHORITY_DATABASE_URL: process.env.LOCAL_TEST_AUTHORITY_URL,
    });
    const ports = host.ports,
      auth = phase3NotificationAuth(env, ports),
      signal = new AbortController().signal;
    await t.test(
      'real signed admission, exact issuer/audience, durable replay and current DB grant revocation',
      async () => {
        const proof = token(),
          admitted = await ports.admit(proof, 'READ_NOTIFICATION', signal);
        await ports.current(admitted, 'READ_NOTIFICATION', signal);
        await owner.$executeRaw`UPDATE notification_local_grant SET expires_at=clock_timestamp()+interval '25 seconds' WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        const zoned = createLocalNotificationAdmission(env, {
          $transaction: (run, options) =>
            authority.$transaction(async (tx) => {
              await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'Asia/Colombo'");
              return run(tx);
            }, options),
        });
        const zonedAdmission = await zoned.admit(
          token(),
          'READ_NOTIFICATION',
          signal,
        );
        await zoned.current(zonedAdmission, 'READ_NOTIFICATION', signal);
        assert.ok(Number.isSafeInteger(zonedAdmission.expiresAt));
        assert.ok(zonedAdmission.expiresAt <= Date.now() + 25000);
        const [deadline] =
          await authority.$queryRaw`SELECT expires_at,(extract(epoch FROM expires_at)*1000)::float8 AS epoch FROM notification_local_grant WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        assert.equal(deadline.expires_at.getTime(), Math.floor(deadline.epoch));
        await owner.$executeRaw`UPDATE notification_local_grant SET expires_at=clock_timestamp()+interval '1 hour' WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        const now = Math.floor(Date.now() / 1000);
        await assert.rejects(
          ports.admit(
            token({ iat: now - 30, exp: now - 1 }),
            'READ_NOTIFICATION',
            signal,
          ),
        );
        await assert.rejects(ports.admit(proof, 'READ_NOTIFICATION', signal));
        await assert.rejects(
          createLocalNotificationAdmission(env, authority).admit(
            proof,
            'READ_NOTIFICATION',
            signal,
          ),
        );
        await assert.rejects(
          ports.admit(token({ aud: 'urn:wrong' }), 'READ_NOTIFICATION', signal),
        );
        await assert.rejects(
          ports.admit(token({ sub: 'wrong' }), 'READ_NOTIFICATION', signal),
        );
        await assert.rejects(
          ports.admit(
            token().slice(0, -5) + 'wrong',
            'READ_NOTIFICATION',
            signal,
          ),
        );
        const concurrent = await Promise.allSettled([
          ports.admit(token({}, 'a'.repeat(32)), 'READ_NOTIFICATION', signal),
          ports.admit(token({}, 'a'.repeat(32)), 'READ_NOTIFICATION', signal),
        ]);
        assert.equal(
          concurrent.filter((r) => r.status === 'fulfilled').length,
          1,
        );
        await owner.$executeRaw`UPDATE notification_local_grant SET expires_at=clock_timestamp()-interval '1 second' WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        await assert.rejects(
          ports.current(admitted, 'READ_NOTIFICATION', signal),
        );
        await assert.rejects(ports.admit(token(), 'READ_NOTIFICATION', signal));
        await owner.$executeRaw`UPDATE notification_local_grant SET expires_at=clock_timestamp()+interval '1 hour' WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        await owner.$executeRaw`UPDATE notification_local_grant SET revoked_at=clock_timestamp() WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        await assert.rejects(
          ports.current(admitted, 'READ_NOTIFICATION', signal),
        );
        await owner.$executeRaw`UPDATE notification_local_grant SET revoked_at=NULL,revision=2 WHERE issuer=${issuer} AND operation='READ_NOTIFICATION'`;
        await assert.rejects(
          ports.current(admitted, 'READ_NOTIFICATION', signal),
        );
        assert.throws(() =>
          createLocalNotificationAdmission(
            { ...env, NODE_ENV: 'production' },
            authority,
          ),
        );
      },
    );
    await t.test(
      'API inserts only approved columns, concurrent retries recover and protected column writes deny',
      async () => {
        const body = input();
        const replies = await Promise.all([
          auth.execute(token(), 'SUBMIT_PASSWORD_RESET', (who) =>
            repository.acceptReset(who, body, body.requestId),
          ),
          auth.execute(token(), 'SUBMIT_PASSWORD_RESET', (who) =>
            repository.acceptReset(who, body, body.requestId),
          ),
        ]);
        assert.deepEqual(replies.map((r) => r.created).sort(), [false, true]);
        id = replies[0].notification.notificationId;
        assert.equal(replies[0].notification.expiresAt, body.expiresAt);
        assert.equal((await repository.findById(caller, id)).status, 'QUEUED');
        for (const column of [
          'status',
          'claimId',
          'claimExpiresAt',
          'attempts',
          'deliveryOutcome',
          'providerReference',
        ])
          await assert.rejects(
            api.$executeRawUnsafe(
              'UPDATE "VerificationNotification" SET "' +
                column +
                '"="' +
                column +
                '" WHERE id=$1::uuid',
              id,
            ),
          );
        await assert.rejects(
          api.verificationNotification.create({
            data: {
              id: randomUUID(),
              callerId: caller,
              requestId: randomUUID(),
              fingerprint: 'a'.repeat(64),
              fingerprintKeyId: 'fixture',
              templateId: 'password-reset-v1',
              expiresAt: new Date(Date.now() + 1800000),
              sendBefore: new Date(Date.now() + 1680000),
              metadataDeleteAfter: new Date(
                Date.now() + 1800000 + 7 * 86400000,
              ),
              status: 'QUEUED',
            },
          }),
        );
        await assert.rejects(
          repository.acceptReset(
            caller,
            { ...body, resetUrl: body.resetUrl + '-changed' },
            body.requestId,
          ),
        );
        assert.equal(await repository.findById('foreign', id), null);
      },
    );
    await t.test(
      'API cancel records intent only; worker alone settles status and owns claims',
      async () => {
        assert.equal(await apiDelivery.cancel('foreign', id), false);
        assert.equal(await apiDelivery.cancel(caller, id), true);
        const pending = await repository.findById(caller, id);
        assert.equal(pending.status, 'QUEUED');
        assert.equal(pending.cancellationRequested, true);
        assert.equal(
          await api.verificationPayload.count({
            where: { notificationId: id },
          }),
          0,
        );
        await workerDelivery.recoverUnavailable();
        assert.equal(
          (await repository.findById(caller, id)).status,
          'CANCELLED',
        );
        const body = input(),
          next = await repository.acceptReset(caller, body, body.requestId);
        const claimed = await workerDelivery.claimNext();
        assert.equal(claimed.id, next.notification.notificationId);
        assert.equal(claimed.status, 'SENDING');
        await apiDelivery.cancel(caller, claimed.id);
        assert.equal(
          (await repository.findById(caller, claimed.id)).status,
          'SENDING',
        );
        await workerDelivery.recordResult(claimed.id, claimed.claimId, {
          outcome: 'NOT_SENT',
          retryable: true,
        });
        assert.equal(
          (await repository.findById(caller, claimed.id)).status,
          'CANCELLED',
        );
        const forbidden = input();
        await assert.rejects(
          new VerificationNotificationRepository(
            worker,
            encryption,
            fingerprints,
            { origin: 'https://localhost:18444', pathname: '/verify-email' },
            { origin: 'https://localhost:18444', pathname: '/reset-password' },
          ).acceptReset(caller, forbidden, forbidden.requestId),
        );
        await assert.rejects(
          authority.$executeRaw`UPDATE notification_local_control SET enabled=true WHERE id=1`,
        );
        await assert.rejects(authority.verificationPayload.findMany());
      },
    );
  } finally {
    await host?.close();
    await owner.verificationNotification.deleteMany({
      where: { callerId: caller },
    });
    await Promise.all([
      api.$disconnect(),
      worker.$disconnect(),
      owner.$disconnect(),
      authority.$disconnect(),
    ]);
  }
});
