import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it, jest } from '@jest/globals';
import { DatabaseService } from '../src/database.service';
import {
  NotificationInboxProfile,
  type InboxDescriptor,
} from '../src/inbox/inbox-profile';
import { NotificationInboxService } from '../src/inbox/inbox.service';
import { NotificationInboxHandler } from '../src/inbox/inbox-handler';

jest.setTimeout(30000);

// Deliberately fictional vocabulary; no production Dispute/Payment mapping.
class SyntheticProfile extends NotificationInboxProfile {
  override validate(
    producer: string,
    event: unknown,
  ): Promise<InboxDescriptor> {
    const e = event as Record<string, unknown>;
    if (
      e.producer !== producer ||
      e.type !== 'SYNTHETIC_FACT' ||
      e.schemaVersion !== 1 ||
      typeof e.eventId !== 'string' ||
      typeof e.aggregateId !== 'string' ||
      typeof e.version !== 'string' ||
      Object.keys(e).some(
        (k) =>
          ![
            'producer',
            'eventId',
            'type',
            'schemaVersion',
            'aggregateId',
            'version',
          ].includes(k),
      )
    ) {
      return Promise.reject(new Error('UNREVIEWED_EVENT'));
    }
    return Promise.resolve({
      eventId: e.eventId,
      context: {
        profile: 'synthetic-v1',
        aggregateId: e.aggregateId,
        version: e.version,
      },
    });
  }
}

describe('Notification durable inbox against disposable PostgreSQL', () => {
  const db = new DatabaseService();
  const profile = new SyntheticProfile();
  const inbox = new NotificationInboxService(db, profile);
  const handler = new NotificationInboxHandler(inbox);
  const producer = 'synthetic-producer';
  const event = () => ({
    producer,
    eventId: randomUUID(),
    type: 'SYNTHETIC_FACT',
    schemaVersion: 1,
    aggregateId: randomUUID(),
    version: '1',
  });

  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      url.pathname !== '/gigzlk_notification_test'
    )
      throw new Error('Requires isolated loopback notification test database');
    await db.$connect();
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  it('atomically accepts one held work record and only then acknowledges', async () => {
    const e = event();
    expect(
      await handler.handle(producer, e, async () => {
        expect(
          await db.notificationInbox.findUnique({
            where: { producer_eventId: { producer, eventId: e.eventId } },
          }),
        ).not.toBeNull();
        expect(
          await db.notificationInboxWork.findUnique({
            where: { producer_eventId: { producer, eventId: e.eventId } },
          }),
        ).toMatchObject({ state: 'HELD' });
      }),
    ).toBe('ACCEPTED');
  });

  it('concurrent identical consumers create one logical work item', async () => {
    const e = event();
    const results = await Promise.all([
      inbox.accept(producer, e),
      new NotificationInboxService(db, profile).accept(producer, e),
    ]);
    expect(results.sort()).toEqual(['ACCEPTED', 'DUPLICATE']);
    expect(
      await db.notificationInboxWork.count({
        where: { producer, eventId: e.eventId },
      }),
    ).toBe(1);
  });

  it('deduplicates reordered JSON but treats changed content as durable conflict', async () => {
    const e = event();
    await inbox.accept(producer, e);
    expect(
      await inbox.accept(
        producer,
        Object.fromEntries(Object.entries(e).reverse()),
      ),
    ).toBe('DUPLICATE');
    expect(await inbox.accept(producer, { ...e, version: '2' })).toBe(
      'QUARANTINED',
    );
    expect(await inbox.accept(producer, { ...e, version: '2' })).toBe(
      'QUARANTINED',
    );
    expect(await inbox.accept(producer, e)).toBe('QUARANTINED');
    expect(
      await db.notificationInboxConflict.count({
        where: { producer, eventId: e.eventId },
      }),
    ).toBe(1);
    expect(
      await db.notificationInboxWork.findUnique({
        where: { producer_eventId: { producer, eventId: e.eventId } },
      }),
    ).toMatchObject({ state: 'QUARANTINED' });
  });

  it('serializes conflicting concurrent payloads without overwriting original facts', async () => {
    const e = event();
    const results = await Promise.all([
      inbox.accept(producer, e),
      inbox.accept(producer, { ...e, aggregateId: randomUUID() }),
    ]);
    expect(results.sort()).toEqual(['ACCEPTED', 'QUARANTINED']);
    expect(
      await db.notificationInboxWork.count({
        where: { producer, eventId: e.eventId },
      }),
    ).toBe(1);
    expect(
      await db.notificationInbox.findUnique({
        where: { producer_eventId: { producer, eventId: e.eventId } },
      }),
    ).toMatchObject({ state: 'CONFLICT' });
  });

  it('producer scope is independent and cannot be self-asserted by the payload', async () => {
    const e = event();
    await inbox.accept(producer, e);
    await expect(inbox.accept('other-producer', e)).rejects.toThrow(
      'UNREVIEWED_EVENT',
    );
    expect(
      await inbox.accept('other-producer', {
        ...e,
        producer: 'other-producer',
      }),
    ).toBe('ACCEPTED');
    expect(
      await db.notificationInboxWork.count({ where: { eventId: e.eventId } }),
    ).toBe(2);
  });

  it('failed offset acknowledgement recovers without duplicate work after client recreation', async () => {
    const e = event();
    await expect(
      handler.handle(producer, e, () => Promise.reject(new Error('ACK_LOST'))),
    ).rejects.toThrow('ACK_LOST');
    const recoveredDb = new DatabaseService();
    try {
      await recoveredDb.$connect();
      const recovered = new NotificationInboxHandler(
        new NotificationInboxService(recoveredDb, profile),
      );
      let acknowledged = false;
      expect(
        await recovered.handle(producer, e, () => {
          acknowledged = true;
          return Promise.resolve();
        }),
      ).toBe('DUPLICATE');
      expect(acknowledged).toBe(true);
      expect(
        await db.notificationInboxWork.count({
          where: { producer, eventId: e.eventId },
        }),
      ).toBe(1);
    } finally {
      await recoveredDb.$disconnect();
    }
  });

  it('unreviewed/default profiles and unavailable validation never acknowledge or store work', async () => {
    const e = event();
    let acknowledgements = 0;
    const denied = new NotificationInboxHandler(
      new NotificationInboxService(db, new NotificationInboxProfile()),
    );
    await expect(
      denied.handle(producer, e, () => {
        acknowledgements++;
        return Promise.resolve();
      }),
    ).rejects.toThrow('EVENT_PROFILE_UNAVAILABLE');
    await expect(
      handler.handle(producer, { ...e, schemaVersion: 2 }, () => {
        acknowledgements++;
        return Promise.resolve();
      }),
    ).rejects.toThrow('UNREVIEWED_EVENT');
    expect(acknowledgements).toBe(0);
    expect(
      await db.notificationInboxWork.count({ where: { eventId: e.eventId } }),
    ).toBe(0);
  });

  it('final work-write failure rolls back acceptance and prevents acknowledgement', async () => {
    const e = event();
    let acknowledged = false;
    await db.$executeRawUnsafe(
      'ALTER TABLE "NotificationInboxWork" ADD CONSTRAINT test_inbox_failure CHECK ("eventId" <> \'' +
        e.eventId +
        "')",
    );
    try {
      await expect(
        handler.handle(producer, e, () => {
          acknowledged = true;
          return Promise.resolve();
        }),
      ).rejects.toThrow();
      expect(acknowledged).toBe(false);
      expect(
        await db.notificationInbox.count({ where: { eventId: e.eventId } }),
      ).toBe(0);
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "NotificationInboxWork" DROP CONSTRAINT test_inbox_failure',
      );
    }
    expect(await inbox.accept(producer, e)).toBe('ACCEPTED');
  });

  it('failed conflict persistence does not acknowledge or partially quarantine', async () => {
    const e = event();
    await inbox.accept(producer, e);
    let acknowledged = false;
    await db.$executeRawUnsafe(
      'ALTER TABLE "NotificationInboxConflict" ADD CONSTRAINT test_conflict_failure CHECK ("eventId" <> \'' +
        e.eventId +
        "')",
    );
    try {
      await expect(
        handler.handle(producer, { ...e, version: '2' }, () => {
          acknowledged = true;
          return Promise.resolve();
        }),
      ).rejects.toThrow();
      expect(acknowledged).toBe(false);
      expect(
        await db.notificationInbox.findUnique({
          where: { producer_eventId: { producer, eventId: e.eventId } },
        }),
      ).toMatchObject({ state: 'ACCEPTED' });
      expect(
        await db.notificationInboxWork.findUnique({
          where: { producer_eventId: { producer, eventId: e.eventId } },
        }),
      ).toMatchObject({ state: 'HELD' });
    } finally {
      await db.$executeRawUnsafe(
        'ALTER TABLE "NotificationInboxConflict" DROP CONSTRAINT test_conflict_failure',
      );
    }
    expect(
      await handler.handle(producer, { ...e, version: '2' }, () =>
        Promise.resolve(),
      ),
    ).toBe('QUARANTINED');
  });

  it('unknown older IDs and gaps remain held, without pretending to advance a version cursor', async () => {
    const e = event();
    await inbox.accept(producer, { ...e, version: '10' });
    const old = { ...e, eventId: randomUUID(), version: '2' };
    expect(await inbox.accept(producer, old)).toBe('ACCEPTED');
    expect(
      await db.notificationInboxWork.count({
        where: { eventId: { in: [e.eventId, old.eventId] }, state: 'HELD' },
      }),
    ).toBe(2);
    expect(await db.verificationNotification.count()).toBe(0);
  });

  it('captures immutable input before asynchronous validation', async () => {
    const e = event();
    const savedId = e.eventId;
    const accepting = inbox.accept(producer, e);
    e.eventId = randomUUID();
    await accepting;
    expect(
      await db.notificationInboxWork.count({
        where: { producer, eventId: savedId },
      }),
    ).toBe(1);
    expect(
      await db.notificationInboxWork.count({
        where: { producer, eventId: e.eventId },
      }),
    ).toBe(0);
  });

  it('database retains immutable facts and prevents silently clearing quarantine', async () => {
    const e = event();
    await inbox.accept(producer, e);
    await inbox.accept(producer, { ...e, version: '2' });
    const key = { producer, eventId: e.eventId };
    await expect(
      db.notificationInbox.update({
        where: { producer_eventId: key },
        data: { descriptor: {} },
      }),
    ).rejects.toThrow();
    await expect(
      db.notificationInbox.update({
        where: { producer_eventId: key },
        data: { state: 'ACCEPTED' },
      }),
    ).rejects.toThrow();
    await expect(
      db.notificationInboxWork.update({
        where: { producer_eventId: key },
        data: { state: 'HELD' },
      }),
    ).rejects.toThrow();
    await expect(
      db.$executeRawUnsafe('TRUNCATE "NotificationInboxConflict"'),
    ).rejects.toThrow();
  });
});
