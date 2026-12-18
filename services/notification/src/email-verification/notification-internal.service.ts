import { Injectable, NotFoundException } from '@nestjs/common';
import { NotificationServiceAuth } from './notification-service-auth';
import { VerificationNotificationRepository } from './verification-notification.repository';
import { VerificationDeliveryRepository } from './verification-delivery.repository';

@Injectable()
export class NotificationInternalService {
  constructor(
    private readonly auth: NotificationServiceAuth,
    private readonly notifications: VerificationNotificationRepository,
    private readonly delivery: VerificationDeliveryRepository,
  ) {}

  submit(
    authorization: string | undefined,
    input: unknown,
    idempotencyKey: string | undefined,
  ) {
    return this.auth.execute(authorization, 'SUBMIT_VERIFICATION', (callerId) =>
      this.notifications.accept(callerId, input, idempotencyKey),
    );
  }

  submitReset(
    authorization: string | undefined,
    input: unknown,
    idempotencyKey: string | undefined,
  ) {
    return this.auth.execute(
      authorization,
      'SUBMIT_PASSWORD_RESET',
      (callerId) =>
        this.notifications.acceptReset(callerId, input, idempotencyKey),
    );
  }
  read(authorization: string | undefined, notificationId: string) {
    return this.auth.execute(
      authorization,
      'READ_NOTIFICATION',
      async (callerId) => {
        const notification = await this.notifications.findById(
          callerId,
          notificationId,
        );

        if (!notification) {
          throw this.notFound();
        }

        return notification;
      },
    );
  }

  readByRequest(authorization: string | undefined, requestId: string) {
    return this.auth.execute(
      authorization,
      'READ_NOTIFICATION',
      async (callerId) => {
        const notification = await this.notifications.findByRequestId(
          callerId,
          requestId,
        );

        if (!notification) {
          throw this.notFound();
        }

        return notification;
      },
    );
  }

  cancel(authorization: string | undefined, notificationId: string) {
    return this.auth.execute(
      authorization,
      'CANCEL_NOTIFICATION',
      async (callerId) => {
        const found = await this.delivery.cancel(callerId, notificationId);

        if (!found) {
          throw this.notFound();
        }

        const notification = await this.notifications.findById(
          callerId,
          notificationId,
        );

        if (!notification) {
          throw this.notFound();
        }

        return notification;
      },
    );
  }

  private notFound(): NotFoundException {
    return new NotFoundException({
      code: 'NOTIFICATION_NOT_FOUND',
      message: 'Notification not found',
    });
  }
}
