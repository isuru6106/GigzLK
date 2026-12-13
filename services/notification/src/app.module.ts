import { RuntimeBoundaryGuard } from './runtime-boundary';
import { Module } from '@nestjs/common';
import { RecipientInboxModule } from './recipient-inbox';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { HealthController } from './health.controller';
import { NotificationInternalModule } from './email-verification/notification-internal.module';

@Module({
  imports: [NotificationInternalModule.register(), RecipientInboxModule],
  controllers: [AppController, HealthController],
  providers: [RuntimeBoundaryGuard, AppService],
})
export class AppModule {}
