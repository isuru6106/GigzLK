import { Injectable, ServiceUnavailableException } from '@nestjs/common';

export type NotificationOperation =
  | 'SUBMIT_VERIFICATION'
  | 'SUBMIT_PASSWORD_RESET'
  | 'READ_NOTIFICATION'
  | 'CANCEL_NOTIFICATION';

@Injectable()
export class NotificationServiceAuth {
  execute<T>(
    authorization: string | undefined,
    operation: NotificationOperation,
    action: (callerId: string) => T | Promise<T>,
  ): Promise<T> {
    void authorization;
    void operation;
    void action;

    // Replace only after Notification service trust, permissions,
    // audience and replay protection have been reviewed.
    return Promise.reject(
      new ServiceUnavailableException({
        code: 'SERVICE_AUTH_UNAVAILABLE',
        message: 'Service authentication is unavailable',
      }),
    );
  }
}
