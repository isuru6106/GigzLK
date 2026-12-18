import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import { NotificationInternalController } from './notification-internal.controller';
import { NotificationInternalService } from './notification-internal.service';
import { readNotificationInternalConfig } from './notification-internal.config';
import { NotificationServiceAuth } from './notification-service-auth';
import { VerificationDeliveryRepository } from './verification-delivery.repository';
import { VerificationNotificationRepository } from './verification-notification.repository';
import { VerificationPayloadCrypto } from './verification-payload.crypto';
import { VerificationRequestFingerprint } from './verification-request.fingerprint';

@Module({})
export class NotificationInternalModule {
  static register(env: NodeJS.ProcessEnv = process.env): DynamicModule {
    const enabled = env.NOTIFICATION_INTERNAL_API_ENABLED;

    if (enabled !== undefined && enabled !== 'false' && enabled !== 'true') {
      throw new Error('Invalid notification internal API enablement');
    }

    if (enabled !== 'true') {
      return {
        module: NotificationInternalModule,
      };
    }

    const config = readNotificationInternalConfig(env);

    return {
      module: NotificationInternalModule,
      controllers: [NotificationInternalController],
      providers: [
        DatabaseService,
        NotificationServiceAuth,
        NotificationInternalService,
        {
          provide: VerificationDeliveryRepository,
          inject: [DatabaseService],
          useFactory: (database: DatabaseService) =>
            new VerificationDeliveryRepository(database),
        },
        {
          provide: VerificationNotificationRepository,
          inject: [DatabaseService],
          useFactory: (database: DatabaseService) =>
            new VerificationNotificationRepository(
              database,
              new VerificationPayloadCrypto(
                config.encryptionKeyId,
                new Map([[config.encryptionKeyId, config.encryptionKey]]),
              ),
              new VerificationRequestFingerprint(
                config.fingerprintKeyId,
                new Map([[config.fingerprintKeyId, config.fingerprintKey]]),
              ),
              config.urlPolicy,
              config.resetUrlPolicy,
            ),
        },
      ],
    };
  }
}
