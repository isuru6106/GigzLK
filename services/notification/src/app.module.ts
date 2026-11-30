import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { HealthController } from './health.controller';
import { NotificationInternalModule } from './email-verification/notification-internal.module';

@Module({
  imports: [NotificationInternalModule.register()],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
