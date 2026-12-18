import { mailpitLocalDelivery, assertMailpitDatabase } from './mailpit-local';
import { smtpDelivery } from './smtp-delivery';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseService } from '../database.service';
import { LocalVerificationDelivery } from './verification-delivery';
import { VerificationDeliveryRepository } from './verification-delivery.repository';
import { VerificationDeliveryWorker } from './verification-delivery.worker';
import { VerificationPayloadCrypto } from './verification-payload.crypto';

export async function runNotificationWorker(
  mode: 'LEGACY' | 'MAILPIT_LOCAL' = 'LEGACY',
): Promise<void> {
  if (!['LEGACY', 'MAILPIT_LOCAL'].includes(mode))
    throw Error('Invalid worker mode');
  if (
    process.env.NODE_ENV !== 'development' ||
    process.env.NOTIFICATION_WORKER_ENABLED !== 'true'
  ) {
    throw new Error('Local notification worker requires explicit enablement');
  }

  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error('DATABASE_URL is required');
  }

  const databaseUrl = new URL(connectionString);

  if (mode === 'MAILPIT_LOCAL') assertMailpitDatabase(connectionString);
  else if (
    !['postgres:', 'postgresql:'].includes(databaseUrl.protocol) ||
    !['127.0.0.1', 'localhost'].includes(databaseUrl.hostname) ||
    databaseUrl.pathname !== '/gigzlk_notification_test'
  ) {
    throw new Error(
      'Local worker requires the local notification test database',
    );
  }

  const keyId = process.env.NOTIFICATION_ENCRYPTION_KEY_ID;
  const encodedKey = process.env.NOTIFICATION_ENCRYPTION_KEY_BASE64;

  if (
    !keyId ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(keyId) ||
    !encodedKey ||
    !/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)
  ) {
    throw new Error('Invalid notification encryption configuration');
  }

  const key = Buffer.from(encodedKey, 'base64');

  if (key.length !== 32 || key.toString('base64') !== encodedKey) {
    throw new Error('Invalid notification encryption configuration');
  }

  const encryption = new VerificationPayloadCrypto(
    keyId,
    new Map([[keyId, key]]),
  );

  const simulation =
    process.env.NOTIFICATION_DELIVERY_ADAPTER === 'LOCAL_SIMULATION';
  if (
    process.env.EMAIL_DELIVERY_ENABLED !== undefined &&
    !['true', 'false'].includes(process.env.EMAIL_DELIVERY_ENABLED)
  )
    throw new Error('Invalid email delivery flag');
  if (
    mode === 'LEGACY' &&
    simulation &&
    process.env.EMAIL_DELIVERY_ENABLED === 'true'
  )
    throw new Error('Simulation cannot stand in for enabled email delivery');
  if (
    mode === 'LEGACY' &&
    !simulation &&
    process.env.NOTIFICATION_DELIVERY_ADAPTER !== 'SMTP'
  )
    throw new Error('Explicit delivery adapter selection is required');
  if (
    mode === 'LEGACY' &&
    !simulation &&
    process.env.EMAIL_DELIVERY_ENABLED !== 'true'
  )
    throw new Error('Disabled SMTP worker must not claim queued work');
  const delivery =
    mode === 'MAILPIT_LOCAL'
      ? mailpitLocalDelivery()
      : simulation
        ? new LocalVerificationDelivery()
        : smtpDelivery();
  const database = new DatabaseService();
  const abort = new AbortController();
  let stopping = false;

  const stop = () => {
    stopping = true;
    abort.abort();
  };

  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);

  try {
    await database.$connect();

    const worker = new VerificationDeliveryWorker(
      new VerificationDeliveryRepository(database),
      encryption,
      delivery,
    );

    console.info(
      simulation
        ? 'Local notification simulation started; no email is sent'
        : 'Explicit non-production SMTP worker started',
    );

    while (!stopping) {
      let pause = 1_000;

      try {
        const result = await worker.runOnce();

        if (result === 'RECORDED') {
          console.info(
            simulation
              ? 'Simulated notification result recorded'
              : 'SMTP result recorded',
          );
          pause = 0;
        } else if (result === 'CLAIM_LOST') {
          console.warn('Notification claim lost');
        }
      } catch {
        console.error(
          'Notification processing unavailable; retrying after delay',
        );
        pause = 5_000;
      }

      if (pause > 0 && !stopping) {
        try {
          await delay(pause, undefined, { signal: abort.signal });
        } catch (error) {
          if (!abort.signal.aborted) {
            throw error;
          }
        }
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);

    await database.$disconnect();
  }

  console.info(
    simulation
      ? 'Local notification simulation stopped'
      : 'Non-production SMTP worker stopped',
  );
}
