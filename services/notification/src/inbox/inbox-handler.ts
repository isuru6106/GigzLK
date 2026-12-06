import { Injectable } from '@nestjs/common';
import {
  NotificationInboxService,
  type InboxAcceptance,
} from './inbox.service';

@Injectable()
export class NotificationInboxHandler {
  constructor(private readonly inbox: NotificationInboxService) {}

  // Transport port only. A future Kafka adapter must disable auto-commit and
  // process each partition in order; never commit past an unhandled earlier offset.
  async handle(
    verifiedProducer: string,
    event: unknown,
    acknowledge: () => Promise<void>,
  ): Promise<InboxAcceptance> {
    const result = await this.inbox.accept(verifiedProducer, event);
    await acknowledge();
    return result;
  }
}
