// SYNTHETIC FIXTURE ONLY. No SMTP/Kafka connection, runtime registration or dotenv.
const assert = require('node:assert/strict');
const { appendFileSync } = require('node:fs');
const { DatabaseService } = require('../../dist/src/database.service.js');
const {
  NotificationInboxProfile,
} = require('../../dist/src/inbox/inbox-profile.js');
const {
  NotificationInboxService,
} = require('../../dist/src/inbox/inbox.service.js');
const {
  NotificationInboxHandler,
} = require('../../dist/src/inbox/inbox-handler.js');
const {
  VerificationDeliveryWorker,
} = require('../../dist/src/email-verification/verification-delivery.worker.js');
const {
  VerificationDeliveryRepository,
} = require('../../dist/src/email-verification/verification-delivery.repository.js');
const {
  VerificationNotificationRepository,
} = require('../../dist/src/email-verification/verification-notification.repository.js');
const {
  VerificationPayloadCrypto,
} = require('../../dist/src/email-verification/verification-payload.crypto.js');
const {
  VerificationRequestFingerprint,
} = require('../../dist/src/email-verification/verification-request.fingerprint.js');

class SyntheticProfile extends NotificationInboxProfile {
  validate(producer, event) {
    if (
      producer !== 'synthetic-joint-producer' ||
      event.producer !== producer ||
      event.type !== 'SYNTHETIC_JOINT_FACT' ||
      event.schemaVersion !== 1 ||
      Object.keys(event).sort().join(',') !==
        'aggregateId,eventId,producer,schemaVersion,type,version'
    )
      return Promise.reject(Error('Synthetic profile denied'));
    return Promise.resolve({
      eventId: event.eventId,
      context: {
        profile: 'synthetic-joint-v1',
        aggregateId: event.aggregateId,
        version: event.version,
      },
    });
  }
}
function encryption() {
  return new VerificationPayloadCrypto(
    'synthetic-joint',
    new Map([['synthetic-joint', Buffer.alloc(32, 15)]]),
  );
}
function acceptance(db) {
  return new VerificationNotificationRepository(
    db,
    encryption(),
    new VerificationRequestFingerprint(
      'synthetic-joint',
      new Map([['synthetic-joint', Buffer.alloc(32, 16)]]),
    ),
    { origin: 'https://joint.example.invalid', pathname: '/verify-email' },
  );
}
module.exports = {
  DatabaseService,
  SyntheticProfile,
  NotificationInboxService,
  NotificationInboxHandler,
  VerificationDeliveryWorker,
  VerificationDeliveryRepository,
  encryption,
  acceptance,
};

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_notification_test');
  const mode = process.argv[2],
    db = new DatabaseService();
  await db.$connect();
  try {
    if (mode === '--intake-crash' || mode === '--intake-replay') {
      const event = JSON.parse(process.env.JOINT_FIXTURE_EVENT);
      const handler = new NotificationInboxHandler(
        new NotificationInboxService(db, new SyntheticProfile()),
      );
      const result = await handler.handle(
        'synthetic-joint-producer',
        event,
        () => {
          if (mode === '--intake-crash') process.exit(23); // durable commit, no broker ACK
          return Promise.resolve();
        },
      );
      process.stdout.write(JSON.stringify({ result, eventId: event.eventId }));
      return;
    }
    const receipt = (input) => {
      const entry = {
        notificationId: input.notificationId,
        providerReference: 'synthetic-provider:' + input.notificationId,
      };
      appendFileSync(
        process.env.JOINT_FIXTURE_RECEIPTS,
        JSON.stringify(entry) + '\n',
      );
      return entry;
    };
    class LostAckRepository extends VerificationDeliveryRepository {
      async recordResult(...args) {
        await super.recordResult(...args);
        process.exit(25);
      } // saved result, lost caller ACK
    }
    const repo =
      mode === '--committed-ack-loss'
        ? new LostAckRepository(db)
        : new VerificationDeliveryRepository(db);
    const provider = {
      send(input) {
        const entry = receipt(input);
        if (mode === '--accept-crash') process.exit(24); // provider accepted; result not saved
        if (mode === '--pending') {
          process.send?.({ type: 'PROVIDER_PENDING' });
          return new Promise(() => {});
        }
        return Promise.resolve({
          outcome: 'ACCEPTED',
          providerReference: entry.providerReference,
        });
      },
    };
    const worker = new VerificationDeliveryWorker(repo, encryption(), provider);
    if (mode === '--pending') {
      process.on('message', (message) => {
        if (message === 'PROBE_CAPACITY')
          void Promise.all([worker.runOnce(), worker.runOnce()])
            .then((results) => process.send?.({ type: 'CAPACITY', results }))
            .catch(() => process.send?.({ type: 'FIXTURE_FAILURE' }));
      });
      const result = await worker.runOnce();
      process.send?.({ type: 'TIMED_OUT', result });
      // IPC owns process lifetime while the non-cooperative provider remains pending.
      return;
    }
    assert.ok(
      [
        '--accept-crash',
        '--committed-ack-loss',
        '--recover-concurrent',
      ].includes(mode),
    );
    if (mode !== '--recover-concurrent') {
      // One worker owns the injected crash checkpoint. A healthy competitor
      // must not win the claim and bypass the deliberately lost acknowledgement.
      await worker.runOnce();
      throw Error('Synthetic crash checkpoint was not reached');
    }
    const results = await Promise.all([
      worker.runOnce(),
      new VerificationDeliveryWorker(
        new VerificationDeliveryRepository(db),
        encryption(),
        provider,
      ).runOnce(),
    ]);
    process.stdout.write(JSON.stringify({ results }));
  } finally {
    if (mode !== '--pending') await db.$disconnect();
  }
}
if (require.main === module)
  void main().catch(() => {
    process.stderr.write('Synthetic joint child failed\n');
    process.exitCode = 1;
  });
