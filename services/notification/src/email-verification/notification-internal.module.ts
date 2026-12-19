import { openLocalNotificationAdmission } from './local-admission-host';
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
        env.NOTIFICATION_LOCAL_BINDINGS !== undefined &&
        env.NOTIFICATION_LOCAL_BINDINGS !== 'false'
      )
        throw Error('Local bindings require Notification API');
      if (
        env.NOTIFICATION_ACCEPTING_COMPOSITION !== undefined &&
        env.NOTIFICATION_ACCEPTING_COMPOSITION !== 'false'
      )
        throw Error('Notification accepting composition needs internal API');
      return {
        module: NotificationInternalModule,
      };
    }

    if (
      admission &&
      env.NOTIFICATION_LOCAL_BINDINGS !== undefined &&
      env.NOTIFICATION_LOCAL_BINDINGS !== 'false'
    )
      throw Error('Ambiguous Notification admission bindings');
    const local = openLocalNotificationAdmission(env);
    const serviceAuth = phase3NotificationAuth(env, admission ?? local?.ports);
    const config = readNotificationInternalConfig(env);

    return {
      module: NotificationInternalModule,
      controllers: [NotificationInternalController],
      providers: [
        DatabaseService,
        ...(local
          ? [
              {
                provide: 'LocalNotificationAuthorityLifecycle',
                useValue: { onModuleDestroy: () => local.close() },
              },
            ]
          : []),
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
