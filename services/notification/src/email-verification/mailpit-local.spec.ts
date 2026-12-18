import { assertMailpitDatabase, mailpitLocalDelivery } from './mailpit-local';

describe('isolated Mailpit composition', () => {
  const env = {
    NODE_ENV: 'development',
    CORE_SPINE_RUNTIME_PROFILE: 'REVIEWED_NON_PRODUCTION',
    NOTIFICATION_DELIVERY_ADAPTER: 'MAILPIT_LOCAL',
    SMTP_ADAPTER: 'MAILPIT_LOCAL',
    EMAIL_DELIVERY_ENABLED: 'true',
    NOTIFICATION_WORKER_ENABLED: 'true',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '11025',
    SMTP_FROM: 'sender@example.test',
    SMTP_TLS_MODE: 'LOCAL_PLAINTEXT',
  };
  it('accepts only explicit development sink selection and pinned host/port pairs', () => {
    expect(() => mailpitLocalDelivery(env)).not.toThrow();
    expect(() =>
      mailpitLocalDelivery({ ...env, SMTP_HOST: 'mailpit', SMTP_PORT: '1025' }),
    ).not.toThrow();
    for (const patch of [
      { NODE_ENV: 'production' },
      { NODE_ENV: 'test' },
      { EMAIL_DELIVERY_ENABLED: 'false' },
      { NOTIFICATION_WORKER_ENABLED: 'false' },
      { CORE_SPINE_RUNTIME_PROFILE: 'DISABLED' },
      { NOTIFICATION_DELIVERY_ADAPTER: 'SMTP' },
      { SMTP_ADAPTER: 'SMTP' },
      { SMTP_TLS_MODE: 'STARTTLS' },
      { SMTP_HOST: 'smtp.example.test' },
      { SMTP_HOST: 'localhost' },
      { SMTP_PORT: '25' },
      { SMTP_USER: 'user', SMTP_PASS: 'secret-fixture' },
      { SMTP_FROM: 'sender@example.com' },
    ])
      expect(() => mailpitLocalDelivery({ ...env, ...patch })).toThrow();
  });
  it('does not dispatch real recipients even with a valid local configuration', async () => {
    const delivery = mailpitLocalDelivery(env);
    expect(
      await delivery.send({
        notificationId: 'fixture',
        recipientEmail: 'real@example.com',
        resetUrl: 'https://example.test/reset#fixture',
        templateId: 'password-reset-v1',
        expiresAt: new Date(Date.now() + 60000),
      }),
    ).toEqual({ outcome: 'NOT_SENT', retryable: false });
  });
  it('requires a dedicated matching schema and test database, never default/public or a foreign database', () => {
    const schema = 'mailpit_' + 'a'.repeat(32),
      base =
        'postgresql://fixture:fixture@127.0.0.1:5433/gigzlk_notification_test';
    const good = new URL(base);
    good.searchParams.set('schema', schema);
    good.searchParams.set('options', '-c search_path=' + schema);
    expect(() => assertMailpitDatabase(good.href)).not.toThrow();
    expect(() => assertMailpitDatabase(base)).toThrow();
    expect(() =>
      assertMailpitDatabase(
        good.href.replace('gigzlk_notification_test', 'production'),
      ),
    ).toThrow();
    expect(() =>
      assertMailpitDatabase(
        good.href.replace('127.0.0.1', 'foreign.example.test'),
      ),
    ).toThrow();
    good.searchParams.set('options', '-c search_path=public');
    expect(() => assertMailpitDatabase(good.href)).toThrow();
  });
});
