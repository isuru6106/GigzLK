import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client';

export interface InboxDescriptor {
  eventId: string;
  // Minimal, non-secret domain references only, according to a reviewed profile.
  context: Prisma.InputJsonObject;
}

@Injectable()
export class NotificationInboxProfile {
  // verifiedProducer must come from authenticated transport configuration,
  // never from an event's self-asserted producer property.
  validate(
    _verifiedProducer: string,
    _event: unknown,
  ): Promise<InboxDescriptor> {
    void _verifiedProducer;
    void _event;
    return Promise.reject(
      new ServiceUnavailableException('EVENT_PROFILE_UNAVAILABLE'),
    );
  }
}
