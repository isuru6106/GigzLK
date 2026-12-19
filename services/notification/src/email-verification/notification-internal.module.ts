import {
  phase3NotificationAuth,
  type NotificationAdmissionPorts,
} from './phase3-composition';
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
  static register(
    env: NodeJS.ProcessEnv = process.env,
    admission?: NotificationAdmissionPorts,
  ): DynamicModule {
    const enabled = env.NOTIFICATION_INTERNAL_API_ENABLED;

    if (enabled !== undefined && enabled !== 'false' && enabled !== 'true') {
      throw new Error('Invalid notification internal API enablement');
    }

    if (enabled !== 'true') {
      if (
        env.NOTIFICATION_ACCEPTING_COMPOSITION !== undefined &&
        env.NOTIFICATION_ACCEPTING_COMPOSITION !== 'false'
      )
        throw Error('Notification accepting composition needs internal API');
      return {
        module: NotificationInternalModule,
      };
    }

    const serviceAuth = phase3NotificationAuth(env, admission);
    const config = readNotificationInternalConfig(env);

    return {
      module: NotificationInternalModule,
      controllers: [NotificationInternalController],
      providers: [
        DatabaseService,
        { provide: NotificationServiceAuth, useValue: serviceAuth },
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
