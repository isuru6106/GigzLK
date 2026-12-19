import { parseAssertionJson } from '../service-auth/assertion-json';
export type ResetNotificationAction =
  'SUBMIT_PASSWORD_RESET' | 'READ_NOTIFICATION' | 'CANCEL_NOTIFICATION';
export type ResetDeliveryBinding = Readonly<{
  requestId: string;
  notificationId?: string;
  action: ResetNotificationAction;
  method: 'GET' | 'POST';
  path: string;
}>;
export type ResetNotificationMetadata = Readonly<{
  notificationId: string;
  requestId: string;
  status: string;
  deliveryOutcome: 'NOT_SENT' | 'ACCEPTED' | 'MAY_HAVE_BEEN_SENT';
  expiresAt: string;
  attempts: number;
  cancellationRequested: boolean;
}>;
export class ResetNotificationPending extends Error {
  constructor() {
    super('Password-reset delivery recovery pending');
  }
}
const uuid = (s: unknown): s is string =>
  typeof s === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
export interface ResetNotificationAuthority {
  assertCurrent(binding: ResetDeliveryBinding): void;
  assertion(
    binding: ResetDeliveryBinding,
    signal: AbortSignal,
  ): Promise<string>;
}
// No env-selected grants or default accepting signer. Permission and replay are
// independently checked by Notification; signature custody remains server-only.
export class ResetNotificationClient {
  private readonly authority: ResetNotificationAuthority;
  private readonly origin: string;
  constructor(
    origin: string,
    authority: ResetNotificationAuthority,
    readonly resetOrigin: string,
    readonly resetPath: string,
    allowLoopback = false,
  ) {
    const u = new URL(origin),
      r = new URL(resetOrigin);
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
      r.origin !== resetOrigin ||
      r.protocol !== 'https:' ||
      !resetPath.startsWith('/') ||
      resetPath.startsWith('//') ||
      /[?#\\]/.test(resetPath) ||
      new URL(resetPath, resetOrigin).pathname !== resetPath
    )
      throw new ResetNotificationPending();
    this.origin = origin;
    this.authority = Object.freeze({
      assertCurrent: authority.assertCurrent.bind(authority),
      assertion: authority.assertion.bind(authority),
    });
  }
  private current(b: ResetDeliveryBinding) {
    if (!['test', 'development'].includes(process.env.NODE_ENV ?? ''))
      throw new ResetNotificationPending();
    const v: unknown = this.authority.assertCurrent(b);
    if (v !== undefined) {
      if (typeof (v as { then?: unknown })?.then === 'function')
        void Promise.resolve(v).catch(() => {});
      throw new ResetNotificationPending();
    }
  }
  async submit(
    input: Readonly<{
      requestId: string;
      recipientEmail: string;
      resetUrl: string;
      expiresAt: string;
      templateId: 'password-reset-v1';
    }>,
  ) {
    const p = Object.freeze({ ...input });
    try {
      const url = new URL(p.resetUrl);
      if (
        Object.keys(p).sort().join() !==
          'expiresAt,recipientEmail,requestId,resetUrl,templateId' ||
        !uuid(p.requestId) ||
        p.templateId !== 'password-reset-v1' ||
        typeof p.recipientEmail !== 'string' ||
        !p.recipientEmail ||
        p.recipientEmail.length > 254 ||
        !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.recipientEmail) ||
        typeof p.resetUrl !== 'string' ||
        p.resetUrl.length > 2048 ||
        Buffer.from(p.resetUrl, 'utf8').toString('utf8') !== p.resetUrl ||
        url.origin !== this.resetOrigin ||
        url.pathname !== this.resetPath ||
        url.username ||
        url.password ||
        url.search ||
        !url.hash ||
        p.resetUrl.includes('\\') ||
        [...p.resetUrl].some(
          (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
        ) ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.expiresAt) ||
        new Date(p.expiresAt).toISOString() !== p.expiresAt
      )
        throw Error();
    } catch {
      throw new ResetNotificationPending();
    }
    return this.call(
      Object.freeze({
        requestId: p.requestId,
        action: 'SUBMIT_PASSWORD_RESET',
        method: 'POST',
        path: '/internal/v1/notifications/password-reset',
      }),
      p,
    );
  }
  lookup(requestId: string) {
    if (!uuid(requestId)) throw new ResetNotificationPending();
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
      throw new ResetNotificationPending();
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
    binding: ResetDeliveryBinding,
    payload?: object,
  ): Promise<ResetNotificationMetadata> {
    const controller = new AbortController(),
      deadline = performance.now() + 5000,
      timer = setTimeout(() => controller.abort(), 5000);
    const check = () => {
      controller.signal.throwIfAborted();
      if (performance.now() >= deadline) throw new ResetNotificationPending();
      this.current(binding);
    };
    const bounded = <T>(work: Promise<T>) =>
      new Promise<T>((resolve, reject) => {
        const abort = () => reject(new ResetNotificationPending());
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
            reject(e instanceof Error ? e : new ResetNotificationPending());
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
        throw new ResetNotificationPending();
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
            ...(binding.action === 'SUBMIT_PASSWORD_RESET'
              ? { 'Idempotency-Key': binding.requestId }
              : {}),
          },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        }),
      );
      if (
        ![
          200,
          ...(binding.action === 'SUBMIT_PASSWORD_RESET' ? [202] : []),
        ].includes(response.status) ||
        !/^application\/json(?:;|$)/i.test(
          response.headers.get('content-type') ?? '',
        )
      )
        throw new ResetNotificationPending();
      const reader = response.body?.getReader();
      if (!reader) throw new ResetNotificationPending();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const part = await bounded(reader.read());
          if (part.done) break;
          size += part.value.length;
          if (size > 2048) throw new ResetNotificationPending();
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
        throw new ResetNotificationPending();
      if (
        binding.action === 'SUBMIT_PASSWORD_RESET' &&
        v.expiresAt !== (payload as { expiresAt: string }).expiresAt
      )
        throw new ResetNotificationPending();
      return Object.freeze(v) as ResetNotificationMetadata;
    } catch {
      throw new ResetNotificationPending();
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}
