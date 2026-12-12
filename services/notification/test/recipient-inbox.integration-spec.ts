import { beforeAll, afterAll, describe, it, expect } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/database.service';
import {
  RecipientInboxService,
  RecipientInboxAuthority,
  RecipientInboxController,
  type InboxAdmission,
} from '../src/recipient-inbox';
import type { Request } from 'express';

describe('recipient inbox with PostgreSQL and synthetic authority', () => {
  const db = new DatabaseService();
  const service = new RecipientInboxService(db);
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (
      url.pathname !== '/gigzlk_notification_test' ||
      !['127.0.0.1', 'localhost'].includes(url.hostname)
    )
      throw Error('Requires disposable test database');
    await db.$connect();
  });
  afterAll(() => db.$disconnect());
  function fixture() {
    const identity = {
      accountId: randomUUID(),
      serviceId: 'synthetic:' + randomUUID(),
    };
    let deny = false;
    let denyDisclosure = false;
    const admission: InboxAdmission = {
      verify: () => Promise.resolve(identity),
      require: (action) =>
        deny || (denyDisclosure && action === 'DISCLOSE')
          ? Promise.reject(Error('denied'))
          : Promise.resolve(),
      resolveEvent: () => Promise.resolve(),
    };
    const event = {
      eventId: randomUUID(),
      recipientAccountId: identity.accountId,
      kind: 'SYNTHETIC_TEST',
      resourceId: randomUUID(),
    };
    return {
      identity,
      admission,
      event,
      deny: () => {
        deny = true;
      },
      hide: (value: boolean) => {
        denyDisclosure = value;
      },
    };
  }
  it('deduplicates authoritative event acceptance and conceals other recipients', async () => {
    const f = fixture();
    const first = await service.receive(f.admission, f.event);
    expect(await service.receive(f.admission, f.event)).toEqual(first);
    await expect(
      service.receive(f.admission, { ...f.event, resourceId: randomUUID() }),
    ).rejects.toThrow('OPERATION_CONFLICT');
    expect((await service.list(f.admission)).items).toHaveLength(1);
    const stranger = fixture();
    await expect(service.receive(stranger.admission, f.event)).rejects.toThrow(
      'OPERATION_CONFLICT',
    );
    expect((await service.list(stranger.admission)).items).toEqual([]);
    await expect(
      service.markRead(stranger.admission, first.id, randomUUID()),
    ).rejects.toThrow('INBOX_UNAVAILABLE');
  });
  it('serializes mark-read retries and preserves first timestamp and original operation', async () => {
    const f = fixture();
    const item = await service.receive(f.admission, f.event);
    const operation = randomUUID();
    const [a, b] = await Promise.all([
      service.markRead(f.admission, item.id, operation),
      service.markRead(f.admission, item.id, operation),
    ]);
    expect(a).toEqual(b);
    expect(await service.markRead(f.admission, item.id, randomUUID())).toEqual(
      a,
    );
    const second = await service.receive(f.admission, {
      ...f.event,
      eventId: randomUUID(),
    });
    await expect(
      service.markRead(f.admission, second.id, operation),
    ).rejects.toThrow('OPERATION_CONFLICT');
  });
  it('retains a committed read after final disclosure denial for original recovery', async () => {
    const f = fixture();
    const item = await service.receive(f.admission, f.event);
    const operation = randomUUID();
    f.hide(true);
    await expect(
      service.markRead(f.admission, item.id, operation),
    ).rejects.toThrow();
    expect(
      await db.recipientInboxOperation.count({
        where: {
          ownerScope: JSON.stringify([
            f.identity.serviceId,
            f.identity.accountId,
          ]),
          operationId: operation,
        },
      }),
    ).toBe(1);
    f.hide(false);
    expect(
      await service.markRead(f.admission, item.id, operation),
    ).toHaveProperty('readAt');
  });
  it('rejects changed identity between admission and first service verification with no query', async () => {
    const f = fixture();
    let calls = 0;
    const authority = new RecipientInboxAuthority();
    authority.admit = () =>
      Promise.resolve({
        ...f.admission,
        verify: () =>
          Promise.resolve(
            ++calls === 1
              ? f.identity
              : { ...f.identity, accountId: randomUUID() },
          ),
      });
    const unavailable = new RecipientInboxService({} as DatabaseService);
    const controller = new RecipientInboxController(authority, unavailable);
    await expect(
      controller.list({ query: {} } as Request),
    ).rejects.toMatchObject({ response: { code: 'INBOX_UNAVAILABLE' } });
    expect(calls).toBe(2);
  });
  it('default admission, revoked sessions and immutable binding all deny', async () => {
    const f = fixture();
    const item = await service.receive(f.admission, f.event);
    await expect(
      db.recipientInboxItem.update({
        where: { id: item.id },
        data: { recipientAccountId: randomUUID() },
      }),
    ).rejects.toThrow();
    f.deny();
    await expect(service.list(f.admission)).rejects.toThrow();
    await expect(
      new RecipientInboxAuthority().admit({} as Request, 'LIST'),
    ).rejects.toThrow('INBOX_AUTHORITY_UNAVAILABLE');
  });
});
