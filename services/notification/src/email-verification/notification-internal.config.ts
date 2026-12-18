import type { VerificationUrlPolicy } from './verification-request';

export interface NotificationInternalConfig {
  urlPolicy: VerificationUrlPolicy;
  resetUrlPolicy?: VerificationUrlPolicy;
  encryptionKeyId: string;
  encryptionKey: Buffer;
  fingerprintKeyId: string;
  fingerprintKey: Buffer;
}

export function readNotificationInternalConfig(
  env: NodeJS.ProcessEnv = process.env,
): NotificationInternalConfig {
  const origin = env.NOTIFICATION_VERIFICATION_ORIGIN;
  const pathname = env.NOTIFICATION_VERIFICATION_PATH;

  if (!origin || !pathname) {
    throw new Error('Notification verification URL configuration is required');
  }

  try {
    const url = new URL(origin);

    if (
      url.protocol !== 'https:' ||
      url.origin !== origin ||
      url.username ||
      url.password ||
      !pathname.startsWith('/') ||
      pathname.startsWith('//') ||
      /[\s\\?#]/.test(pathname)
    ) {
      throw new Error();
    }

    const target = new URL(pathname, origin);

    if (target.origin !== origin || target.pathname !== pathname) {
      throw new Error();
    }
  } catch {
    throw new Error('Invalid notification verification URL configuration');
  }

  const encryptionKeyId = readKeyId(env.NOTIFICATION_ENCRYPTION_KEY_ID);
  const fingerprintKeyId = readKeyId(env.NOTIFICATION_FINGERPRINT_KEY_ID);

  const encryptionKey = readKey(env.NOTIFICATION_ENCRYPTION_KEY_BASE64);
  const fingerprintKey = readKey(env.NOTIFICATION_FINGERPRINT_KEY_BASE64);

  if (encryptionKey.equals(fingerprintKey)) {
    throw new Error('Notification encryption and fingerprint keys must differ');
  }

  const resetOrigin = env.NOTIFICATION_RESET_ORIGIN,
    resetPath = env.NOTIFICATION_RESET_PATH;
  let resetUrlPolicy: VerificationUrlPolicy | undefined;
  if (resetOrigin !== undefined || resetPath !== undefined) {
    try {
      if (!resetOrigin || !resetPath) throw Error();
      const url = new URL(resetOrigin);
      if (
        url.protocol !== 'https:' ||
        url.origin !== resetOrigin ||
        url.username ||
        url.password ||
        !resetPath.startsWith('/') ||
        resetPath.startsWith('//') ||
        /[\s\\?#]/.test(resetPath) ||
        new URL(resetPath, resetOrigin).pathname !== resetPath
      )
        throw Error();
      resetUrlPolicy = { origin: resetOrigin, pathname: resetPath };
    } catch {
      throw Error('Invalid notification reset URL configuration');
    }
  }
  return {
    ...(resetUrlPolicy ? { resetUrlPolicy } : {}),
    urlPolicy: { origin, pathname },
    encryptionKeyId,
    encryptionKey,
    fingerprintKeyId,
    fingerprintKey,
  };
}

function readKeyId(value: string | undefined): string {
  if (!value || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) {
    throw new Error('Invalid notification key identifier configuration');
  }

  return value;
}

function readKey(value: string | undefined): Buffer {
  if (!value || !/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    throw new Error('Invalid notification key configuration');
  }

  const key = Buffer.from(value, 'base64');

  if (key.length !== 32 || key.toString('base64') !== value) {
    throw new Error('Invalid notification key configuration');
  }

  return key;
}
