import { parseAssertionJson } from '../service-auth/assertion-json';
export type VerificationNotificationAction =
  'SUBMIT_VERIFICATION' | 'READ_NOTIFICATION' | 'CANCEL_NOTIFICATION';
export type VerificationDeliveryBinding = Readonly<{
  requestId: string;
  notificationId?: string;
  action: VerificationNotificationAction;
  method: 'GET' | 'POST';
  path: string;
}>;
export type VerificationNotificationMetadata = Readonly<{
  notificationId: string;
  requestId: string;
  status: string;
  deliveryOutcome: 'NOT_SENT' | 'ACCEPTED' | 'MAY_HAVE_BEEN_SENT';
  expiresAt: string;
  attempts: number;
  cancellationRequested: boolean;
}>;
export class VerificationNotificationPending extends Error {
  constructor() {
    super('Verification delivery recovery pending');
  }
}
const uuid = (s: unknown): s is string =>
  typeof s === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
export interface VerificationNotificationAuthority {
  assertCurrent(binding: VerificationDeliveryBinding): void;
  assertion(
    binding: VerificationDeliveryBinding,
    signal: AbortSignal,
  ): Promise<string>;
}
// No env-selected grants or default accepting signer. Permission and replay are
// independently checked by Notification; signature custody remains server-only.
export class VerificationNotificationClient {
  private readonly authority: VerificationNotificationAuthority;
  private readonly origin: string;
  constructor(
    origin: string,
    authority: VerificationNotificationAuthority,
    readonly verificationOrigin: string,
    readonly verificationPath: string,
    allowLoopback = false,
  ) {
    const u = new URL(origin),
      r = new URL(verificationOrigin);
    if (
      !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      u.origin !== origin ||
      u.username ||
      u.password ||
      (u.protocol !== 'https:' &&
        !(
          allowLoopback &&
          u.protocol === 'http:' &&
          ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
        )) ||
      r.origin !== verificationOrigin ||
      r.protocol !== 'https:' ||
      !verificationPath.startsWith('/') ||
      verificationPath.startsWith('//') ||
      /[?#\\]/.test(verificationPath) ||
      new URL(verificationPath, verificationOrigin).pathname !==
        verificationPath
    )
      throw new VerificationNotificationPending();
    this.origin = origin;
    this.authority = Object.freeze({
      assertCurrent: authority.assertCurrent.bind(authority),
      assertion: authority.assertion.bind(authority),
    });
  }
  private current(b: VerificationDeliveryBinding) {
    if (!['test', 'development'].includes(process.env.NODE_ENV ?? ''))
      throw new VerificationNotificationPending();
    const v: unknown = this.authority.assertCurrent(b);
    if (v !== undefined) {
      if (typeof (v as { then?: unknown })?.then === 'function')
        void Promise.resolve(v).catch(() => {});
      throw new VerificationNotificationPending();
    }
  }
  async submit(
    input: Readonly<{
      requestId: string;
      recipientEmail: string;
      verificationUrl: string;
      expiresAt: string;
      templateId: 'email-verification-v1';
    }>,
  ) {
    const p = Object.freeze({ ...input });
    try {
      const url = new URL(p.verificationUrl);
      if (
        Object.keys(p).sort().join() !==
          'expiresAt,recipientEmail,requestId,templateId,verificationUrl' ||
        !uuid(p.requestId) ||
        p.templateId !== 'email-verification-v1' ||
        typeof p.recipientEmail !== 'string' ||
        !p.recipientEmail ||
        p.recipientEmail.length > 254 ||
        !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.recipientEmail) ||
        typeof p.verificationUrl !== 'string' ||
        p.verificationUrl.length > 2048 ||
        Buffer.from(p.verificationUrl, 'utf8').toString('utf8') !==
          p.verificationUrl ||
        url.origin !== this.verificationOrigin ||
        url.pathname !== this.verificationPath ||
        url.username ||
        url.password ||
        url.search ||
        !url.hash ||
        p.verificationUrl.includes('\\') ||
        [...p.verificationUrl].some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
        ) ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.expiresAt) ||
        new Date(p.expiresAt).toISOString() !== p.expiresAt
      )
        throw Error();
    } catch {
      throw new VerificationNotificationPending();
    }
    return this.call(
      Object.freeze({
        requestId: p.requestId,
        action: 'SUBMIT_VERIFICATION',
        method: 'POST',
        path: '/internal/v1/notifications/email-verification',
      }),
      p,
    );
  }
  lookup(requestId: string) {
    if (!uuid(requestId)) throw new VerificationNotificationPending();
    return this.call(
      Object.freeze({
        requestId,
        action: 'READ_NOTIFICATION',
        method: 'GET',
        path: '/internal/v1/notifications/by-request/' + requestId,
      }),
    );
  }
  cancel(requestId: string, notificationId: string) {
    if (!uuid(requestId) || !uuid(notificationId))
      throw new VerificationNotificationPending();
    return this.call(
      Object.freeze({
        requestId,
        notificationId,
        action: 'CANCEL_NOTIFICATION',
        method: 'POST',
        path: '/internal/v1/notifications/' + notificationId + '/cancel',
      }),
      {},
    );
  }
  private async call(
    binding: VerificationDeliveryBinding,
    payload?: object,
  ): Promise<VerificationNotificationMetadata> {
    const controller = new AbortController(),
      deadline = performance.now() + 5000,
      timer = setTimeout(() => controller.abort(), 5000);
    const check = () => {
      controller.signal.throwIfAborted();
      if (performance.now() >= deadline)
        throw new VerificationNotificationPending();
      this.current(binding);
    };
    const bounded = <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        const abort = () => reject(new VerificationNotificationPending());
        if (controller.signal.aborted) {
          void work.catch(() => {});
          abort();
          return;
        }
        controller.signal.addEventListener('abort', abort, { once: true });
        work.then(
          (v) => {
            controller.signal.removeEventListener('abort', abort);
            resolve(v);
          },
          (e) => {
            controller.signal.removeEventListener('abort', abort);
            reject(
              e instanceof Error ? e : new VerificationNotificationPending(),
            );
          },
        );
      });
    try {
      check();
      const assertion = await bounded(
        this.authority.assertion(binding, controller.signal),
      );
      if (
        typeof assertion !== 'string' ||
        assertion.length > 4096 ||
        !/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+$/.test(assertion)
      )
        throw new VerificationNotificationPending();
      check();
      const response = await bounded(
        fetch(this.origin + binding.path, {
          method: binding.method,
          redirect: 'error',
          signal: controller.signal,
          headers: {
            Authorization: 'Bearer ' + assertion,
            Accept: 'application/json',
            ...(payload ? { 'Content-Type': 'application/json' } : {}),
            ...(binding.action === 'SUBMIT_VERIFICATION'
              ? { 'Idempotency-Key': binding.requestId }
              : {}),
          },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        }),
      );
      if (
        ![
          200,
          ...(binding.action === 'SUBMIT_VERIFICATION' ? [202] : []),
        ].includes(response.status) ||
        !/^application\/json(?:;|$)/i.test(
          response.headers.get('content-type') ?? '',
        )
      )
        throw new VerificationNotificationPending();
      const reader = response.body?.getReader();
      if (!reader) throw new VerificationNotificationPending();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await bounded(reader.read());
          if (part.done) break;
          size += part.value.length;
          if (size > 2048) throw new VerificationNotificationPending();
          chunks.push(part.value);
        }
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      check();
      const v = parseAssertionJson(
        new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
      );
      if (
        Object.keys(v).sort().join() !==
          'attempts,cancellationRequested,deliveryOutcome,expiresAt,notificationId,requestId,status' ||
        !uuid(v.notificationId) ||
        v.requestId !== binding.requestId ||
        (binding.notificationId &&
          v.notificationId !== binding.notificationId) ||
        ![
          'QUEUED',
          'SENDING',
          'RETRY_WAIT',
          'SENT',
          'FAILED',
          'CANCELLED',
          'EXPIRED',
          'DELIVERY_UNKNOWN',
        ].includes(String(v.status)) ||
        !['NOT_SENT', 'ACCEPTED', 'MAY_HAVE_BEEN_SENT'].includes(
          String(v.deliveryOutcome),
        ) ||
        !Number.isSafeInteger(v.attempts) ||
        (v.attempts as number) < 0 ||
        typeof v.cancellationRequested !== 'boolean' ||
        typeof v.expiresAt !== 'string' ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v.expiresAt) ||
        new Date(v.expiresAt).toISOString() !== v.expiresAt
      )
        throw new VerificationNotificationPending();
      if (
        binding.action === 'SUBMIT_VERIFICATION' &&
        v.expiresAt !== (payload as { expiresAt: string }).expiresAt
      )
        throw new VerificationNotificationPending();
      return Object.freeze(v) as VerificationNotificationMetadata;
    } catch {
      throw new VerificationNotificationPending();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}
