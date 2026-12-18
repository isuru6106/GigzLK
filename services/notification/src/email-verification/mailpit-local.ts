import { createTransport } from 'nodemailer';
import { SmtpVerificationDelivery } from './smtp-delivery';
import type {
  VerificationDelivery,
  VerificationDeliveryInput,
} from './verification-delivery';

const synthetic = (value: string) =>
  /^[^\s@]+@[^\s@]+\.(test|invalid)$/i.test(value);

/** Separate local sink; never selected by normal SMTP or as its fallback. */
export function mailpitLocalDelivery(
  env: NodeJS.ProcessEnv = process.env,
): VerificationDelivery {
  if (
    process.env.NODE_ENV === 'production' ||
    env.NODE_ENV !== 'development' ||
    env.CORE_SPINE_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION' ||
    env.NOTIFICATION_DELIVERY_ADAPTER !== 'MAILPIT_LOCAL' ||
    env.SMTP_ADAPTER !== 'MAILPIT_LOCAL' ||
    env.EMAIL_DELIVERY_ENABLED !== 'true' ||
    env.NOTIFICATION_WORKER_ENABLED !== 'true' ||
    env.SMTP_TLS_MODE !== 'LOCAL_PLAINTEXT' ||
    env.SMTP_USER ||
    env.SMTP_PASS ||
    !(
      (env.SMTP_HOST === 'mailpit' && env.SMTP_PORT === '1025') ||
      (env.SMTP_HOST === '127.0.0.1' && env.SMTP_PORT === '11025')
    ) ||
    !env.SMTP_FROM ||
    !synthetic(env.SMTP_FROM)
  )
    throw Error('Isolated Mailpit configuration required');
  const sender = createTransport({
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT),
    secure: false,
    ignoreTLS: true,
    pool: false,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 5000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  const delivery = new SmtpVerificationDelivery(sender, env.SMTP_FROM);
  return Object.freeze({
    send(input: VerificationDeliveryInput) {
      if (!synthetic(input.recipientEmail))
        return Promise.resolve({
          outcome: 'NOT_SENT' as const,
          retryable: false,
        });
      return delivery.send(input);
    },
  });
}

export function assertMailpitDatabase(connectionString: string): void {
  const url = new URL(connectionString);
  const schema = url.searchParams.get('schema');
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', 'postgres'].includes(url.hostname) ||
    url.pathname !== '/gigzlk_notification_test' ||
    !schema ||
    !/^mailpit_[a-f0-9]{32}$/.test(schema) ||
    url.searchParams.getAll('schema').length !== 1 ||
    url.searchParams.getAll('options').length !== 1 ||
    url.searchParams.get('options') !== '-c search_path=' + schema
  )
    throw Error('Dedicated Mailpit database schema required');
}
