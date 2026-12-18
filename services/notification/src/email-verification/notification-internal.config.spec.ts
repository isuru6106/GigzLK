import { describe, expect, it } from '@jest/globals';
import { readNotificationInternalConfig } from './notification-internal.config';

describe('readNotificationInternalConfig', () => {
  function validEnv(): NodeJS.ProcessEnv {
    return {
      NOTIFICATION_VERIFICATION_ORIGIN: 'https://marketplace.example.test',
      NOTIFICATION_VERIFICATION_PATH: '/verify-email',
      NOTIFICATION_ENCRYPTION_KEY_ID: 'test-encryption',
      NOTIFICATION_ENCRYPTION_KEY_BASE64: Buffer.alloc(32, 1).toString(
        'base64',
      ),
      NOTIFICATION_FINGERPRINT_KEY_ID: 'test-fingerprint',
      NOTIFICATION_FINGERPRINT_KEY_BASE64: Buffer.alloc(32, 2).toString(
        'base64',
      ),
    };
  }

  it('reads explicit URL settings and separate keys', () => {
    const config = readNotificationInternalConfig(validEnv());

    expect(config.urlPolicy).toEqual({
      origin: 'https://marketplace.example.test',
      pathname: '/verify-email',
    });
    expect(config.encryptionKeyId).toBe('test-encryption');
    expect(config.fingerprintKeyId).toBe('test-fingerprint');
    expect(config.encryptionKey).toEqual(Buffer.alloc(32, 1));
    expect(config.fingerprintKey).toEqual(Buffer.alloc(32, 2));
  });

  it('requires a separate complete HTTPS reset policy while leaving verification configuration compatible', () => {
    expect(
      readNotificationInternalConfig(validEnv()).resetUrlPolicy,
    ).toBeUndefined();
    const env = {
      ...validEnv(),
      NOTIFICATION_RESET_ORIGIN: 'https://marketplace.example.test',
      NOTIFICATION_RESET_PATH: '/reset-password',
    };
    expect(readNotificationInternalConfig(env).resetUrlPolicy).toEqual({
      origin: env.NOTIFICATION_RESET_ORIGIN,
      pathname: env.NOTIFICATION_RESET_PATH,
    });
    expect(() =>
      readNotificationInternalConfig({
        ...env,
        NOTIFICATION_RESET_ORIGIN: 'http://marketplace.example.test',
      }),
    ).toThrow();
    expect(() =>
      readNotificationInternalConfig({
        ...env,
        NOTIFICATION_RESET_PATH: undefined,
      }),
    ).toThrow();
    expect(() =>
      readNotificationInternalConfig({
        ...env,
        NOTIFICATION_RESET_PATH: '/reset?token=x',
      }),
    ).toThrow();
  });

  it.each([
    'NOTIFICATION_VERIFICATION_ORIGIN',
    'NOTIFICATION_VERIFICATION_PATH',
    'NOTIFICATION_ENCRYPTION_KEY_ID',
    'NOTIFICATION_ENCRYPTION_KEY_BASE64',
    'NOTIFICATION_FINGERPRINT_KEY_ID',
    'NOTIFICATION_FINGERPRINT_KEY_BASE64',
  ])('rejects missing %s', (name) => {
    const env = validEnv();
    delete env[name];

    expect(() => readNotificationInternalConfig(env)).toThrow();
  });

  it.each([
    'http://marketplace.example.test',
    'https://marketplace.example.test/',
    'https://marketplace.example.test/other',
    'https://marketplace.example.test?query=value',
    'https://user:password@marketplace.example.test',
    'not-a-url',
  ])('rejects invalid origin %s', (origin) => {
    expect(() =>
      readNotificationInternalConfig({
        ...validEnv(),
        NOTIFICATION_VERIFICATION_ORIGIN: origin,
      }),
    ).toThrow('Invalid notification verification URL configuration');
  });

  it.each([
    'verify-email',
    '//another.example.test/verify-email',
    '/verify-email?token=value',
    '/verify-email#token',
    '/verify email',
    '/a/../verify-email',
    '/verify\\email',
  ])('rejects invalid path %s', (pathname) => {
    expect(() =>
      readNotificationInternalConfig({
        ...validEnv(),
        NOTIFICATION_VERIFICATION_PATH: pathname,
      }),
    ).toThrow('Invalid notification verification URL configuration');
  });

  it.each([
    'NOTIFICATION_ENCRYPTION_KEY_ID',
    'NOTIFICATION_FINGERPRINT_KEY_ID',
  ])('rejects an invalid key identifier in %s', (name) => {
    expect(() =>
      readNotificationInternalConfig({
        ...validEnv(),
        [name]: 'invalid key id',
      }),
    ).toThrow('Invalid notification key identifier configuration');
  });

  it.each([
    'NOTIFICATION_ENCRYPTION_KEY_BASE64',
    'NOTIFICATION_FINGERPRINT_KEY_BASE64',
  ])('rejects invalid key material in %s', (name) => {
    for (const value of [
      'not-base64',
      Buffer.alloc(16).toString('base64'),
      `${Buffer.alloc(32).toString('base64')}\n`,
    ]) {
      expect(() =>
        readNotificationInternalConfig({
          ...validEnv(),
          [name]: value,
        }),
      ).toThrow('Invalid notification key configuration');
    }
  });

  it('rejects reuse of the encryption key as the fingerprint key', () => {
    const env = validEnv();
    env.NOTIFICATION_FINGERPRINT_KEY_BASE64 =
      env.NOTIFICATION_ENCRYPTION_KEY_BASE64;

    expect(() => readNotificationInternalConfig(env)).toThrow(
      'Notification encryption and fingerprint keys must differ',
    );
  });

  it('does not mutate supplied settings', () => {
    const env = Object.freeze(validEnv());

    expect(() => readNotificationInternalConfig(env)).not.toThrow();
  });
});
