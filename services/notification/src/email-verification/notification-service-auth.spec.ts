import { describe, expect, it, jest } from '@jest/globals';
import { NotificationServiceAuth } from './notification-service-auth';
import type { NotificationOperation } from './notification-service-auth';

describe('NotificationServiceAuth default denial', () => {
  it.each<NotificationOperation>([
    'SUBMIT_VERIFICATION',
    'SUBMIT_PASSWORD_RESET',
    'READ_NOTIFICATION',
    'CANCEL_NOTIFICATION',
  ])('denies %s without executing its action', async (operation) => {
    const auth = new NotificationServiceAuth();
    const action = jest.fn(() => 'must-not-run');

    await expect(
      auth.execute('Bearer synthetic-credential', operation, action),
    ).rejects.toMatchObject({
      response: {
        code: 'SERVICE_AUTH_UNAVAILABLE',
        message: 'Service authentication is unavailable',
      },
      status: 503,
    });

    expect(action).not.toHaveBeenCalled();
  });

  it('denies missing credentials without executing its action', async () => {
    const auth = new NotificationServiceAuth();
    const action = jest.fn(() => 'must-not-run');

    await expect(
      auth.execute(undefined, 'READ_NOTIFICATION', action),
    ).rejects.toMatchObject({ status: 503 });

    expect(action).not.toHaveBeenCalled();
  });
});
