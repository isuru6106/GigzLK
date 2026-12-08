import 'server-only';
import { visit } from 'jsonc-parser';
import { admissionReference, snapshotAdmissionRecovery } from './admission-recovery.ts';
import type { AdmissionCancellation, AdmissionRecoveryAuthorization, AuthPort } from './ports.ts';

export const admissionCancellationPath = '/internal/v1/auth/login/admissions/cancel';
type Options = Readonly<{
  authOrigin: string;
  timeoutMs: number;
  // Trusted server-only signer must use the registered RS256 identity, fresh
  // assertion timing/jti and approved keys. No signer/provisioner is supplied.
  assertionFor(invocation: AdmissionRecoveryAuthorization, signal: AbortSignal): Promise<string>;
  fetcher?: (url: string, init: RequestInit) => Promise<Response>;
}>;
const pending = Object.freeze({ status: 'RECOVERY_PENDING' } as const);

async function responseObject(response: Response, signal: AbortSignal): Promise<Record<string, unknown>> {
  if (response.status !== 200 || response.redirected ||
    !/^application\/json(?:;\s*charset=utf-8)?$/i.test(response.headers.get('content-type') ?? '') ||
    !(response.headers.get('cache-control') ?? '').split(',').some(value => value.trim().toLowerCase() === 'no-store')) {
    void response.body?.cancel().catch(() => {});
    throw Error('Unconfirmed');
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error('Unconfirmed');
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) throw Error('Unconfirmed');
      chunks.push(value);
    }
    signal.throwIfAborted();
    const source = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const stack: Set<string>[] = [];
    visit(source, {
      onObjectBegin() { stack.push(new Set()); },
      onObjectProperty(key) { const keys = stack.at(-1); if (!keys || keys.has(key)) throw Error('Unconfirmed'); keys.add(key); },
      onObjectEnd() { stack.pop(); }, onError() { throw Error('Unconfirmed'); },
    }, { disallowComments: true, allowTrailingComma: false });
    const value: unknown = JSON.parse(source);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Unconfirmed');
    return value as Record<string, unknown>;
  } finally {
    signal.removeEventListener('abort', abort);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

// Isolated adapter: runtime.ts still selects deniedDependencies. Native fetch
// preserves Node's TLS/CA validation; no TLS override or redirect is accepted.
export function createAdmissionCancellationAdapter(options?: Options): Pick<AuthPort, 'cancelAdmission'> {
  let endpoint: string | undefined;
  const timeoutMs = options?.timeoutMs;
  const signer = options?.assertionFor;
  const fetcher = options?.fetcher ?? fetch;
  try {
    const origin = new URL(options?.authOrigin ?? '');
    if (origin.protocol === 'https:' && origin.origin === options?.authOrigin &&
      Number.isSafeInteger(timeoutMs) && timeoutMs! > 0 && timeoutMs! <= 2147483647 && typeof signer === 'function')
      endpoint = origin.origin + admissionCancellationPath;
  } catch { /* Unconfigured/invalid authority never dispatches. */ }
  return Object.freeze({ async cancelAdmission(binding, authorization) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    try {
      if (!endpoint || !signer || !authorization) return pending;
      const invocation = snapshotAdmissionRecovery({ ...authorization.claim, binding }, authorization);
      const reference = admissionReference(invocation.claim.binding as Parameters<typeof admissionReference>[0]);
      const body = JSON.stringify({ grantId: invocation.grantId, grantVersion: invocation.grantVersion, reference });
      if (Buffer.byteLength(body) > 4096) return pending;
      const work = async (): Promise<AdmissionCancellation> => {
        const assertion = await signer(invocation, controller.signal);
        controller.signal.throwIfAborted();
        // Syntax/size only; Auth verifies signature/issuer/subject/audience,
        // timing and replay independently of current scoped grant authority.
        if (typeof assertion !== 'string' || assertion.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(assertion)) throw Error('Unconfirmed');
        const response = await fetcher(endpoint!, { method: 'POST', redirect: 'error', cache: 'no-store',
          credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Cache-Control': 'no-store', Authorization: `Bearer ${assertion}` }, body });
        const value = await responseObject(response, controller.signal);
        const keys = [...Object.keys(reference), 'status'];
        if (Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key)) ||
          value.status !== 'AUTH_ADMISSION_CANCELLED' || Object.entries(reference).some(([key, field]) => value[key] !== field)) throw Error('Unconfirmed');
        return Object.freeze({ ...reference, status: 'AUTH_ADMISSION_CANCELLED' });
      };
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(Error('Unconfirmed')); }, timeoutMs);
      });
      return await Promise.race([work(), deadline]);
    } catch { return pending; }
    finally { if (timer !== undefined) clearTimeout(timer); }
  } });
}
