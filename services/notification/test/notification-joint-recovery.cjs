// All producer, recipient and provider authority below is SYNTHETIC FIXTURE evidence.
// Broker restart is a logical delivery/ACK fixture, not Kafka interoperability.
const { test, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawnSync, fork } = require('node:child_process');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { join, resolve, dirname, basename } = require('node:path');
const { tmpdir } = require('node:os');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const {
  DatabaseService,
  SyntheticProfile,
  NotificationInboxService,
  NotificationInboxHandler,
  VerificationDeliveryWorker,
  VerificationDeliveryRepository,
  encryption,
  acceptance,
} = require('./fixtures/notification-joint-recovery-child.cjs');
const {
  RecipientInboxService,
  RecipientInboxAuthority,
} = require('../dist/src/recipient-inbox.js');
const {
  NotificationInboxProfile,
} = require('../dist/src/inbox/inbox-profile.js');
const {
  NotificationInternalService,
} = require('../dist/src/email-verification/notification-internal.service.js');
const {
  NotificationServiceAuth,
} = require('../dist/src/email-verification/notification-service-auth.js');
const childFile = resolve(
  'test/fixtures/notification-joint-recovery-child.cjs',
);
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};
let db, repository, delivery, dir;
const owned = new Set(),
  children = new Set();
const caller = 'synthetic-joint:' + randomUUID();
const receiptPath = () => join(dir, 'receipts.jsonl');
function receipts() {
  try {
    return readFileSync(receiptPath(), 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}
async function until(predicate, message, budget = 5000) {
  const end = Date.now() + budget;
  while (!(await predicate())) {
    assert.ok(Date.now() < end, message);
    await delay(15);
  }
}
function childEnv(extra = {}) {
  return { ...process.env, JOINT_FIXTURE_RECEIPTS: receiptPath(), ...extra };
}
function child(mode, extra = {}) {
  return spawnSync(process.execPath, [childFile, mode], {
    env: childEnv(extra),
    encoding: 'utf8',
    timeout: 25000,
    windowsHide: true,
  });
}
async function notification() {
  const requestId = randomUUID(),
    input = {
      requestId,
      recipientEmail: 'synthetic@example.invalid',
      verificationUrl:
        'https://joint.example.invalid/verify-email#synthetic-not-a-real-token',
      expiresAt: new Date(Date.now() + 1800000).toISOString(),
      templateId: 'email-verification-v1',
    };
  const result = await repository.accept(caller, input, requestId);
  const id = result.notification.notificationId;
  owned.add(id);
  await db.$executeRaw`UPDATE "VerificationNotification" SET "nextAttemptAt"=clock_timestamp()-interval '1 second' WHERE "id"=${id}::uuid`;
  return { id, requestId, input };
}
async function expireClaim(id) {
  await db.$executeRaw`UPDATE "VerificationNotification" SET "claimExpiresAt"=clock_timestamp()-interval '1 second' WHERE "id"=${id}::uuid AND "status"='SENDING'::"VerificationStatus"`;
}
function authority() {
  const original = Object.freeze({
    accountId: randomUUID(),
    serviceId: 'synthetic-joint-recipient',
  });
  const resource = randomUUID();
  let current = original,
    revoked = false,
    disclosure = false;
  return {
    original,
    resource,
    admission: {
      verify: () => Promise.resolve(current),
      require: (action) =>
        revoked || (disclosure && action === 'DISCLOSE')
          ? Promise.reject(Error('Synthetic denied'))
          : Promise.resolve(),
      resolveEvent: (event) =>
        revoked ||
        event.recipientAccountId !== original.accountId ||
        event.resourceId !== resource
          ? Promise.reject(Error('Synthetic recipient denied'))
          : Promise.resolve(),
    },
    revoke() {
      revoked = true;
    },
    foreign() {
      current = { ...original, accountId: randomUUID() };
    },
    hide(value) {
      disclosure = value;
    },
  };
}
function event(f) {
  return {
    eventId: randomUUID(),
    recipientAccountId: f.original.accountId,
    kind: 'SYNTHETIC_JOINT',
    resourceId: f.resource,
  };
}
async function locked(sql, values, run) {
  const entered = deferred(),
    release = deferred();
  const lock = db.$transaction(
    async (tx) => {
      await tx.$queryRawUnsafe(sql, ...values);
      entered.resolve();
      await release.promise;
    },
    { timeout: 15000 },
  );
  try {
    await entered.promise;
    await run(release);
  } finally {
    release.resolve();
    await lock;
  }
}
async function waitForLock(fragment) {
  await until(async () => {
    const rows =
      await db.$queryRaw`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE ${'%' + fragment + '%'} AND pid<>pg_backend_pid()) AS blocked`;
    return rows[0].blocked;
  }, 'Expected real PostgreSQL lock wait');
}

before(async () => {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_notification_test');
  dir = mkdtempSync(join(tmpdir(), 'gigzlk-notification-joint-'));
  db = new DatabaseService();
  await db.$connect();
  assert.equal(
    await db.verificationNotification.count(),
    0,
    'Requires an empty disposable verification queue; no existing rows were deleted',
  );
  repository = acceptance(db);
  delivery = new VerificationDeliveryRepository(db);
});
afterEach(async () => {
  for (const process of children) {
    if (process.exitCode === null && process.signalCode === null) {
      const exited = once(process, 'exit');
      process.kill();
      await exited;
    }
  }
  children.clear();
  await db.verificationNotification.deleteMany({
    where: { id: { in: [...owned] } },
  });
  owned.clear();
});
after(async () => {
  if (db) await db.$disconnect();
  if (dir) {
    assert.equal(resolve(dirname(dir)), resolve(tmpdir()));
    assert.ok(basename(dir).startsWith('gigzlk-notification-joint-'));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('synthetic broker ACK loss and logical restart preserve durable original intake/work identity', async () => {
  const e = Object.freeze({
    producer: 'synthetic-joint-producer',
    eventId: randomUUID(),
    type: 'SYNTHETIC_JOINT_FACT',
    schemaVersion: 1,
    aggregateId: randomUUID(),
    version: '1',
  });
  class SyntheticBroker {
    constructor(record) {
      this.record = Object.freeze({ ...record });
      this.verifiedProducer = 'synthetic-joint-producer';
      this.acknowledged = false;
    }
    deliver(handler, loseAck) {
      return handler.handle(this.verifiedProducer, this.record, () => {
        if (loseAck) return Promise.reject(Error('Synthetic ACK lost'));
        this.acknowledged = true;
        return Promise.resolve();
      });
    }
  }
  const first = new SyntheticBroker(e),
    handler = () =>
      new NotificationInboxHandler(
        new NotificationInboxService(db, new SyntheticProfile()),
      );
  await assert.rejects(first.deliver(handler(), true));
  assert.equal(first.acknowledged, false);
  const before = await db.notificationInbox.findUniqueOrThrow({
    where: { producer_eventId: { producer: e.producer, eventId: e.eventId } },
  });
  const foreign = {
    ...e,
    eventId: randomUUID(),
    producer: 'foreign-unverified-body',
  };
  await assert.rejects(
    new SyntheticBroker(foreign).deliver(handler(), false),
    /Synthetic profile denied/,
  );
  assert.equal(
    await db.notificationInbox.count({ where: { eventId: foreign.eventId } }),
    0,
  );
  const restarted = new SyntheticBroker(first.record);
  assert.equal(await restarted.deliver(handler(), false), 'DUPLICATE');
  assert.equal(restarted.acknowledged, true);
  assert.deepEqual(
    await db.notificationInbox.findUniqueOrThrow({
      where: { producer_eventId: { producer: e.producer, eventId: e.eventId } },
    }),
    before,
  );
  assert.equal(
    await db.notificationInboxWork.count({
      where: { producer: e.producer, eventId: e.eventId, state: 'HELD' },
    }),
    1,
  );
});

test('abrupt intake process exit after commit before ACK replays the same event after restart', async () => {
  const e = {
    producer: 'synthetic-joint-producer',
    eventId: randomUUID(),
    type: 'SYNTHETIC_JOINT_FACT',
    schemaVersion: 1,
    aggregateId: randomUUID(),
    version: '1',
  };
  assert.equal(
    child('--intake-crash', { JOINT_FIXTURE_EVENT: JSON.stringify(e) }).status,
    23,
  );
  const recovery = child('--intake-replay', {
    JOINT_FIXTURE_EVENT: JSON.stringify(e),
  });
  assert.equal(recovery.status, 0);
  assert.deepEqual(JSON.parse(recovery.stdout), {
    result: 'DUPLICATE',
    eventId: e.eventId,
  });
  assert.equal(
    await db.notificationInboxWork.count({
      where: { producer: e.producer, eventId: e.eventId, state: 'HELD' },
    }),
    1,
  );
});

test('recipient revocation during intake advisory-lock wait prevents Inbox acceptance and fixture delivery', async () => {
  const f = authority(),
    e = event(f),
    service = new RecipientInboxService(db);
  let providerCalls = 0;
  const key = JSON.stringify(['inbox-event', e.eventId]);
  await locked(
    'SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text',
    [key],
    async (release) => {
      const pending = service.receive(f.admission, e).then(() => {
        providerCalls++;
      });
      const denied = assert.rejects(pending);
      await waitForLock('pg_advisory_xact_lock');
      f.revoke();
      release.resolve();
      await denied;
    },
  );
  assert.equal(
    providerCalls,
    0,
    'Fixture bridge must not run after denied acceptance',
  );
  assert.equal(
    await db.recipientInboxItem.count({ where: { eventId: e.eventId } }),
    0,
  );
});

test('identity substitution during recipient row-lock wait denies mutation/disclosure with no operation record', async () => {
  const f = authority(),
    service = new RecipientInboxService(db),
    item = await service.receive(f.admission, event(f));
  const operationId = randomUUID();
  await locked(
    'SELECT "id" FROM "RecipientInboxItem" WHERE "id"=$1::uuid FOR UPDATE',
    [item.id],
    async (release) => {
      const denied = assert.rejects(
        service.markRead(f.admission, item.id, operationId),
      );
      await waitForLock('RecipientInboxItem');
      f.foreign();
      release.resolve();
      await denied;
    },
  );
  assert.equal(
    (await db.recipientInboxItem.findUniqueOrThrow({ where: { id: item.id } }))
      .readAt,
    null,
  );
  assert.equal(
    await db.recipientInboxOperation.count({ where: { operationId } }),
    0,
  );
  assert.deepEqual((await service.list(authority().admission)).items, []);
});

test('post-commit disclosure denial keeps original mark-read operation available for authorized recovery', async () => {
  const f = authority(),
    service = new RecipientInboxService(db),
    item = await service.receive(f.admission, event(f));
  const operationId = randomUUID();
  f.hide(true);
  await assert.rejects(service.markRead(f.admission, item.id, operationId));
  const saved = await db.recipientInboxOperation.findFirstOrThrow({
    where: { operationId },
  });
  f.hide(false);
  assert.deepEqual(
    await service.markRead(f.admission, item.id, operationId),
    saved.result,
  );
  assert.equal(
    await db.recipientInboxOperation.count({ where: { operationId } }),
    1,
  );
});

test('provider acceptance then process death before result commit remains uncertain on restart without resend', async () => {
  const n = await notification();
  assert.equal(child('--accept-crash').status, 24);
  assert.equal(
    (
      await db.verificationNotification.findUniqueOrThrow({
        where: { id: n.id },
      })
    ).status,
    'SENDING',
  );
  await expireClaim(n.id);
  assert.equal(child('--recover-concurrent').status, 0);
  const recovered = await db.verificationNotification.findUniqueOrThrow({
    where: { id: n.id },
  });
  assert.equal(recovered.status, 'DELIVERY_UNKNOWN');
  assert.equal(recovered.deliveryOutcome, 'MAY_HAVE_BEEN_SENT');
  assert.equal(recovered.attempts, 1);
  assert.equal(receipts().filter((r) => r.notificationId === n.id).length, 1);
  assert.equal(
    (await repository.findByRequestId(caller, n.requestId)).notificationId,
    n.id,
  );
});

test('lost acknowledgement after committed provider result recovers authoritative SENT without resend', async () => {
  const n = await notification();
  assert.equal(child('--committed-ack-loss').status, 25);
  const before = await repository.findByRequestId(caller, n.requestId);
  assert.equal(before.status, 'SENT');
  assert.equal(child('--recover-concurrent').status, 0);
  assert.deepEqual(
    await repository.findByRequestId(caller, n.requestId),
    before,
  );
  assert.equal(receipts().filter((r) => r.notificationId === n.id).length, 1);
});

test('missing/foreign/denied recovery lookups are unresolved and never submit replacement requests or tokens', async () => {
  const n = await notification();
  await delivery.cancel(caller, n.id);
  class SyntheticAuth extends NotificationServiceAuth {
    execute(_proof, action, run) {
      assert.equal(action, 'READ_NOTIFICATION');
      return Promise.resolve(run(caller));
    }
  }
  const service = new NotificationInternalService(
    new SyntheticAuth(),
    repository,
    delivery,
  );
  const count = await db.verificationNotification.count();
  await assert.rejects(
    service.readByRequest('synthetic-proof', randomUUID()),
    (error) => error.getStatus() === 404,
  );
  assert.equal(
    await repository.findByRequestId('foreign-synthetic-caller', n.requestId),
    null,
  );
  await assert.rejects(
    new NotificationInternalService(
      new NotificationServiceAuth(),
      repository,
      delivery,
    ).readByRequest('synthetic-untrusted', n.requestId),
  );
  assert.equal(await db.verificationNotification.count(), count);
  assert.equal(
    (await repository.findByRequestId(caller, n.requestId)).notificationId,
    n.id,
  );
  assert.equal(receipts().filter((r) => r.notificationId === n.id).length, 0);
  // No replacement-token issuer or business producer bridge exists in this harness.
});

test('never-settling provider saturates its worker; restart preserves uncertainty and concurrent workers claim next job once', async () => {
  const first = await notification();
  const process = fork(childFile, ['--pending'], {
    env: childEnv(),
    execArgv: [],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  children.add(process);
  process.stdout.on('data', () => {});
  process.stderr.on('data', () => {});
  const messages = [];
  process.on('message', (message) => messages.push(message));
  await until(
    () => messages.some((m) => m.type === 'PROVIDER_PENDING'),
    'Provider must be entered',
  );
  const second = await notification();
  await until(
    () => messages.some((m) => m.type === 'TIMED_OUT'),
    'Bounded provider timeout',
    15000,
  );
  process.send('PROBE_CAPACITY');
  await until(
    () => messages.some((m) => m.type === 'CAPACITY'),
    'Capacity probe reply',
  );
  assert.deepEqual(messages.find((m) => m.type === 'CAPACITY').results, [
    'IDLE',
    'IDLE',
  ]);
  const queued = await db.verificationNotification.findUniqueOrThrow({
    where: { id: second.id },
  });
  assert.equal(queued.status, 'QUEUED');
  assert.equal(queued.attempts, 0);
  const exited = once(process, 'exit');
  process.kill();
  await exited;
  children.delete(process);
  const result = child('--recover-concurrent');
  assert.equal(result.status, 0);
  assert.equal(
    (
      await db.verificationNotification.findUniqueOrThrow({
        where: { id: first.id },
      })
    ).status,
    'DELIVERY_UNKNOWN',
  );
  assert.equal(
    (
      await db.verificationNotification.findUniqueOrThrow({
        where: { id: second.id },
      })
    ).status,
    'SENT',
  );
  assert.equal(
    receipts().filter((r) => r.notificationId === first.id).length,
    1,
  );
  assert.equal(
    receipts().filter((r) => r.notificationId === second.id).length,
    1,
  );
  // Per-instance capacity is not a provider-wide distributed limit. Restart does not prove cancellation.
});

test('stock producer profile and recipient authority still deny without creating accepting runtime bindings', async () => {
  await assert.rejects(
    new NotificationInboxProfile().validate('synthetic', {}),
  );
  await assert.rejects(
    new RecipientInboxAuthority().admit({}, 'EVENT'),
    /INBOX_AUTHORITY_UNAVAILABLE/,
  );
});
