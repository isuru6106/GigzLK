import { Module } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { NotificationInboxProfile } from './inbox-profile';
import { NotificationInboxService } from './inbox.service';
import { NotificationInboxHandler } from './inbox-handler';

// Not imported by AppModule or the verification worker. No poller or route.
@Module({
  providers: [
    DatabaseService,
    NotificationInboxProfile,
    NotificationInboxService,
    NotificationInboxHandler,
  ],
  exports: [NotificationInboxService, NotificationInboxHandler],
})
export class NotificationInboxModule {}
