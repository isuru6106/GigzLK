import { createTransport } from 'nodemailer';
import { createHash } from 'node:crypto';
import type {
  VerificationDelivery,
  VerificationDeliveryInput,
  VerificationDeliveryResult,
} from './verification-delivery';

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
}
function flag(value: string | undefined): boolean {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new Error('Invalid email delivery flag');
}
const email =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;
export interface SmtpMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  messageId: string;
  signal: AbortSignal;
  disableFileAccess: true;
  disableUrlAccess: true;
}
export interface SmtpSender {
  sendMail(message: SmtpMessage): Promise<{
    accepted?: unknown[];
    rejected?: unknown[];
    messageId?: string;
  }>;
}
class DisabledDelivery implements VerificationDelivery {
  send(): Promise<VerificationDeliveryResult> {
    return Promise.resolve({ outcome: 'NOT_SENT', retryable: false });
  }
}
/** Does not start a worker. Normal runtime composition remains disabled. */
export function smtpDelivery(
  env: NodeJS.ProcessEnv = process.env,
): VerificationDelivery {
  if (!flag(env.EMAIL_DELIVERY_ENABLED)) return new DisabledDelivery();
  // Local sandbox is deliberately selected, never an enabled-provider fallback.
  const sandbox =
    env.SMTP_ADAPTER === 'LOCAL_SANDBOX' && env.NODE_ENV === 'test';
  if (
    !sandbox &&
    (env.SMTP_ADAPTER !== 'SMTP' ||
      !['test', 'development'].includes(env.NODE_ENV ?? '') ||
      env.CORE_SPINE_RUNTIME_PROFILE !== 'REVIEWED_NON_PRODUCTION')
  )
    throw new Error('SMTP runtime is not approved');
  const host = env.SMTP_HOST;
  const port = env.SMTP_PORT;
  const from = env.SMTP_FROM;
  const user = env.SMTP_USER;
  const pass = env.SMTP_PASS;
  if (
    !host ||
    !/^[a-zA-Z0-9.-]{1,253}$/.test(host) ||
    !port ||
    !/^[1-9][0-9]{0,4}$/.test(port) ||
    Number(port) > 65535 ||
    !from ||
    !email.test(from) ||
    !user ||
    ['\r', '\n', '\0'].some((c) => user.includes(c)) ||
    user.length > 254 ||
    !pass ||
    pass.length > 4096 ||
    (sandbox && host !== '127.0.0.1')
  )
    throw new Error('Incomplete SMTP configuration');
  if (!sandbox && !['TLS', 'STARTTLS'].includes(env.SMTP_TLS_MODE ?? ''))
    throw new Error('Explicit SMTP TLS mode is required');
  const secure = env.SMTP_TLS_MODE === 'TLS';
  const transport = createTransport({
    host,
    port: Number(port),
    secure,
    requireTLS: !sandbox && !secure,
    ignoreTLS: sandbox,
    auth: { user, pass },
    pool: false,
    connectionTimeout: 5000,
    greetingTimeout: 5000,
    socketTimeout: 5000,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return new SmtpVerificationDelivery(transport, from);
}
export class SmtpVerificationDelivery implements VerificationDelivery {
  constructor(
    private readonly sender: SmtpSender,
    private readonly from: string,
  ) {}
  async send(
    input: VerificationDeliveryInput,
  ): Promise<VerificationDeliveryResult> {
    const reset = input.templateId === 'password-reset-v1';
    const link = reset ? input.resetUrl : input.verificationUrl;
    const label = reset ? 'Reset your password' : 'Verify your email';
    if (
      (input.templateId !== undefined &&
        !['email-verification-v1', 'password-reset-v1'].includes(
          input.templateId,
        )) ||
      typeof link !== 'string' ||
      (reset
        ? input.verificationUrl !== undefined
        : input.resetUrl !== undefined)
    )
      return { outcome: 'NOT_SENT', retryable: false };
    let target: URL;
    try {
      target = new URL(link);
      if (
        !email.test(input.recipientEmail) ||
        !email.test(this.from) ||
        !/^[a-zA-Z0-9-]{1,100}$/.test(input.notificationId) ||
        link.length > 2048 ||
        target.protocol !== 'https:' ||
        target.username ||
        target.password ||
        ['\r', '\n', '\0'].some((c) => link.includes(c)) ||
        !Number.isFinite(input.expiresAt.getTime()) ||
        input.expiresAt.getTime() <= Date.now()
      )
        return { outcome: 'NOT_SENT', retryable: false };
    } catch {
      return { outcome: 'NOT_SENT', retryable: false };
    }
    const messageId = `<${reset ? 'password-reset' : 'verification'}-${createHash('sha256').update(input.notificationId).digest('hex')}@notification.invalid>`;
    try {
      const result = await this.sender.sendMail({
        from: this.from,
        to: input.recipientEmail,
        subject: reset
          ? 'Reset your GigZLK password'
          : 'Verify your GigZLK email',
        text: `${label}: ${target.href}\nExpires: ${input.expiresAt.toISOString()}`,
        html: `<p>${label}: <a href="${escapeHtml(target.href)}">${reset ? 'Reset password' : 'Verify email'}</a></p><p>Expires: ${escapeHtml(input.expiresAt.toISOString())}</p>`,
        messageId,
        signal: AbortSignal.timeout(10000),
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      // SMTP acceptance is not recipient delivery. Ambiguous outcomes are never a safe resend.
      if (
        Array.isArray(result.accepted) &&
        result.accepted.length === 1 &&
        result.accepted[0] === input.recipientEmail &&
        Array.isArray(result.rejected) &&
        result.rejected.length === 0 &&
        typeof result.messageId === 'string' &&
        /^[\x21-\x7E]{1,128}$/.test(result.messageId)
      )
        // Store only our opaque correlation ID, never provider-echoed text/PII.
        return { outcome: 'ACCEPTED', providerReference: messageId };
      return { outcome: 'MAY_HAVE_BEEN_SENT' };
    } catch {
      // Do not inspect/log raw provider errors: they can include message/recipient/secrets.
      return { outcome: 'MAY_HAVE_BEEN_SENT' };
    }
  }
}
