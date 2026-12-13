/* Local process smoke test. Build Notification before running this file. */
const assert = require('node:assert/strict');
const { execFile, fork } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { resolve } = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');

if (process.argv[2] === '--worker') {
  // IPC delivers a graceful signal on Windows as well as Unix.
  process.once('message', () => {
    process.disconnect();
    process.emit('SIGTERM');
  });
  require('../dist/src/email-verification/main.js');
} else {
  main().catch(() => {
    console.error('Notification process smoke failed');
    process.exitCode = 1;
  });
}

async function main() {
  const originalUrl = process.env.DATABASE_URL;
  const url = new URL(originalUrl);
  assert.ok(['localhost', '127.0.0.1'].includes(url.hostname));
  assert.equal(url.pathname, '/gigzlk_notification_test');
  const schema = 'notification_smoke_' + randomUUID().replaceAll('-', '');
  url.searchParams.set('schema', schema);
  url.searchParams.set('options', '-c search_path=' + schema);
  process.env.DATABASE_URL = url.toString();

  const { DatabaseService } = require('../dist/src/database.service.js');
  const { VerificationNotificationRepository } = require('../dist/src/email-verification/verification-notification.repository.js');
  const { VerificationPayloadCrypto } = require('../dist/src/email-verification/verification-payload.crypto.js');
  const { VerificationRequestFingerprint } = require('../dist/src/email-verification/verification-request.fingerprint.js');
  const database = new DatabaseService();
  let created = false;
  let child;
  let childExited;
  let output = '';
  const key = randomBytes(32);
  const keyId = 'process-smoke';
  try {
    await database.$connect();
    await database.$executeRawUnsafe('CREATE SCHEMA "' + schema + '"');
    created = true;
    await promisify(execFile)(process.execPath, [
      resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--config', './prisma7.config.ts',
    ], { env: process.env, timeout: 60000 });
    const repository = new VerificationNotificationRepository(database,
      new VerificationPayloadCrypto(keyId, new Map([[keyId, key]])),
      new VerificationRequestFingerprint(keyId, new Map([[keyId, randomBytes(32)]])),
      { origin: 'https://marketplace.example.test', pathname: '/verify-email' });
    const caller = 'process-smoke-' + randomUUID();
    const requestId = randomUUID();
    const input = {
      requestId, recipientEmail: 'synthetic@example.test',
      verificationUrl: 'https://marketplace.example.test/verify-email#synthetic-proof',
      expiresAt: new Date(Date.now() + 1800000).toISOString(), templateId: 'email-verification-v1',
    };
    const accepted = await repository.accept(caller, input, requestId);
    const id = accepted.notification.notificationId;
    await assert.rejects(promisify(execFile)(process.execPath, ['dist/src/email-verification/main.js'], {
      env: { ...process.env, NODE_ENV: 'development', NOTIFICATION_WORKER_ENABLED: 'true',
        NOTIFICATION_DELIVERY_ADAPTER: 'SMTP', EMAIL_DELIVERY_ENABLED: 'false',
        NOTIFICATION_ENCRYPTION_KEY_ID: keyId, NOTIFICATION_ENCRYPTION_KEY_BASE64: key.toString('base64') },
      timeout: 10000, windowsHide: true,
    }), error => error.code === 1);
    const untouched = await database.verificationNotification.findUniqueOrThrow({ where: { id }, include: { payload: true } });
    assert.equal(untouched.status, 'QUEUED');
    assert.equal(untouched.attempts, 0);
    assert.ok(untouched.payload, 'Disabled SMTP must preserve queued encrypted work');
    child = fork(__filename, ['--worker'], {
      execArgv: [],
      env: { ...process.env, NODE_ENV: 'development', NOTIFICATION_WORKER_ENABLED: 'true', NOTIFICATION_DELIVERY_ADAPTER: 'LOCAL_SIMULATION', EMAIL_DELIVERY_ENABLED: 'false',
        NOTIFICATION_ENCRYPTION_KEY_ID: keyId, NOTIFICATION_ENCRYPTION_KEY_BASE64: key.toString('base64') },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    childExited = new Promise((resolveExit, reject) => {
      child.once('error', reject);
      child.once('exit', (code, signal) => resolveExit({ code, signal }));
    });
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', bytes => { output = (output + bytes.toString()).slice(-16000); });
    }
    const deadline = Date.now() + 30000;
    let stored;
    do {
      stored = await database.verificationNotification.findUniqueOrThrow({ where: { id }, include: { payload: true } });
      if (stored.status === 'SENT') break;
      assert.equal(child.exitCode, null, 'Worker exited before processing');
      await delay(200);
    } while (Date.now() < deadline);
    assert.equal(stored.status, 'SENT');
    assert.equal(stored.deliveryOutcome, 'ACCEPTED');
    assert.equal(stored.providerReference, 'local-simulation:' + id);
    assert.equal(stored.attempts, 1);
    assert.equal(stored.payload, null);
    assert.equal((await repository.findByRequestId(caller, requestId)).notificationId, id);
    assert.equal((await repository.accept(caller, input, requestId)).notification.notificationId, id);
    await delay(1200);
    assert.equal((await database.verificationNotification.findUniqueOrThrow({ where: { id } })).attempts, 1);
    child.send('stop');
    let timer;
    const stopped = await Promise.race([
      childExited,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Shutdown timeout')), 10000); }),
    ]).finally(() => clearTimeout(timer));
    assert.equal(stopped.code, 0);
    assert.ok(output.includes('Local notification simulation stopped'));
    assert.ok(!output.includes(input.recipientEmail));
    assert.ok(!output.includes(input.verificationUrl));
    console.log('Standalone worker smoke passed: accepted once, status recovered, payload removed, graceful shutdown');
  } finally {
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill();
      await childExited;
    }
    try {
      if (created) await database.$executeRawUnsafe('DROP SCHEMA "' + schema + '" CASCADE');
    } finally {
      await database.$disconnect();
      process.env.DATABASE_URL = originalUrl;
    }
  }
}
