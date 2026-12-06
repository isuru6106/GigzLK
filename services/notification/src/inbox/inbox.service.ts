import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DatabaseService } from '../database.service';
import { NotificationInboxProfile } from './inbox-profile';
import { canonicalInboxJson, inboxFingerprint } from './inbox-fingerprint';

export type InboxAcceptance = 'ACCEPTED' | 'DUPLICATE' | 'QUARANTINED';

@Injectable()
export class NotificationInboxService {
  constructor(
    private readonly database: DatabaseService,
    private readonly profile: NotificationInboxProfile,
  ) {}

  async accept(
    verifiedProducer: string,
    event: unknown,
  ): Promise<InboxAcceptance> {
    if (
      typeof verifiedProducer !== 'string' ||
      !/^[\x21-\x7e]{1,200}$/.test(verifiedProducer)
    )
      throw new Error('INVALID_VERIFIED_PRODUCER');
    // Snapshot before async profile validation; caller mutation cannot change identity/content.
    const canonical = canonicalInboxJson(event);
    const descriptor = await this.profile.validate(
      verifiedProducer,
      JSON.parse(canonical) as unknown,
    );
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        descriptor.eventId,
      )
    )
      throw new Error('INVALID_EVENT_ID');
    const key = {
      producer: verifiedProducer,
      eventId: descriptor.eventId.toLowerCase(),
    };
    const context = JSON.parse(
      canonicalInboxJson(descriptor.context),
    ) as Prisma.InputJsonObject;
    const fingerprint = inboxFingerprint(canonical);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.database.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['notification-inbox', key.producer, key.eventId])}, 0))::text`;
            const prior = await tx.notificationInbox.findUnique({
              where: { producer_eventId: key },
            });
            if (prior) {
              if (
                prior.fingerprint !== fingerprint ||
                prior.fingerprintVersion !== 1 ||
                canonicalInboxJson(prior.descriptor) !==
                  canonicalInboxJson(context)
              ) {
                const conflictKey = { ...key, fingerprint };
                const conflict = await tx.notificationInboxConflict.findUnique({
                  where: { producer_eventId_fingerprint: conflictKey },
                });
                if (!conflict)
                  await tx.notificationInboxConflict.create({
                    data: conflictKey,
                  });
                await tx.notificationInbox.update({
                  where: { producer_eventId: key },
                  data: { state: 'CONFLICT' },
                });
                await tx.notificationInboxWork.update({
                  where: { producer_eventId: key },
                  data: { state: 'QUARANTINED' },
                });
                return 'QUARANTINED';
              }
              return prior.state === 'CONFLICT' ? 'QUARANTINED' : 'DUPLICATE';
            }
            await tx.notificationInbox.create({
              data: {
                ...key,
                fingerprint,
                descriptor: context,
                work: { create: {} },
              },
            });
            return 'ACCEPTED';
          },
          {
            timeout: 10000,
            maxWait: 5000,
            isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          },
        );
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          !['P2002', 'P2034'].includes(error.code) ||
          attempt === 2
        )
          throw error;
      }
    }
    throw new Error('INBOX_UNAVAILABLE');
  }
}
