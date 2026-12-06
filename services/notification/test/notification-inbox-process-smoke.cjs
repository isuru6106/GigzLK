const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

async function main() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_notification_test');
  if (process.argv[2]) {
    const { DatabaseService } = require('../dist/src/database.service.js');
    const { NotificationInboxProfile } = require('../dist/src/inbox/inbox-profile.js');
    const { NotificationInboxService } = require('../dist/src/inbox/inbox.service.js');
    class SyntheticProfile extends NotificationInboxProfile {
      validate(_producer, event) {
        return Promise.resolve({ eventId: event.eventId, context: { profile: 'process-smoke-only' } });
      }
    }
    const database = new DatabaseService();
    const event = { eventId: process.env.INBOX_SMOKE_EVENT_ID, type: 'SYNTHETIC_PROCESS_FACT' };
    await database.$connect();
    try {
      const result = await new NotificationInboxService(database, new SyntheticProfile()).accept('synthetic-process', event);
      if (process.argv[2] === '--crash-after-commit') {
        assert.equal(result, 'ACCEPTED');
        // Deliberate abrupt exit before broker acknowledgement/disconnect.
        process.exit(23);
      }
      assert.equal(result, 'DUPLICATE');
      assert.equal(await database.notificationInboxWork.count({ where: { producer: 'synthetic-process', eventId: event.eventId } }), 1);
      console.log('RECOVERED_SINGLE_HELD_WORK');
    } finally { await database.$disconnect(); }
    return;
  }
  const env = { ...process.env, INBOX_SMOKE_EVENT_ID: randomUUID() };
  const child = mode => spawnSync(process.execPath, [__filename, mode], { env, encoding: 'utf8', timeout: 30000 });
  const crashed = child('--crash-after-commit');
  assert.equal(crashed.status, 23, 'First process must exit after durable commit');
  const recovered = child('--recover');
  assert.equal(recovered.status, 0, 'Restart must recover the durable event');
  assert.ok(recovered.stdout.includes('RECOVERED_SINGLE_HELD_WORK'));
  console.log('Inbox process smoke passed: abrupt post-commit exit, restart and duplicate recovery with one held work item');
}
main().catch(() => { console.error('Inbox process smoke failed'); process.exitCode = 1; });
