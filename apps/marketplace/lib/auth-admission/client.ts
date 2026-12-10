import { visit } from 'jsonc-parser';
import { admissionActionRequest, admissionBrowserResult, admissionEndpoints, type AdmissionBootstrap, type AdmissionHandoff, type AdmissionReplacementRequest } from './bff-contract';

export type AdmissionReadiness = Readonly<{ uiEnabled: boolean; domainAttachmentReady: boolean }>;
export const disabledAdmissionReadiness: AdmissionReadiness = Object.freeze({ uiEnabled: false, domainAttachmentReady: false });
export type ReplacementProof = Readonly<{ readinessId: string; expiresAt: string }>;
export type AdmissionFailureOutcome = Readonly<{ kind: 'pending' | 'unauthorized' | 'forbidden' }>;
export type AdmissionOutcome = AdmissionFailureOutcome | Readonly<{ kind: 'cancelled' }> | Readonly<{ kind: 'replacement-ready'; proof: ReplacementProof }>;
export type AdmissionBootstrapOutcome = AdmissionFailureOutcome | Readonly<{ kind: 'context'; context: AdmissionBootstrap }>;
export type AdmissionHandoffOutcome = AdmissionFailureOutcome | Readonly<{ kind: 'handoff'; context: AdmissionHandoff }>;
export type QuarantinedContext = Readonly<{ scope: string; previousScope: string }>;
export interface AuthAdmissionClient {
  readonly scope: string;
  readonly ready: boolean;
  readonly initialQuarantine?: boolean;
  cancel(): Promise<AdmissionOutcome>;
  reconcile(): Promise<AdmissionOutcome>;
  bootstrap(): Promise<AdmissionBootstrapOutcome>;
  replace(proof: ReplacementProof): Promise<AdmissionHandoffOutcome>;
}
export type AdmissionBrowserOptions = Readonly<{ readiness?: AdmissionReadiness; fetcher?: typeof fetch; timeoutMs?: number; now?: () => number }>;
type Configuration = Readonly<{ ready: boolean; fetcher: typeof fetch; timeoutMs: number; now: () => number }>;
const pending = Object.freeze({ kind: 'pending' } as const);
const opaque = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value);
const exact = (value: unknown, keys: string[]): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
function configuration(options: AdmissionBrowserOptions): Configuration {
  const timeoutMs = options.timeoutMs ?? 15000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw Error('Invalid admission deadline');
  return Object.freeze({ timeoutMs, fetcher: options.fetcher ?? fetch, now: options.now ?? Date.now,
    ready: options.readiness?.uiEnabled === true && options.readiness.domainAttachmentReady === true });
}
export function replacementProofCurrent(proof: ReplacementProof | undefined, now: number): proof is ReplacementProof {
  if (!proof || !opaque(proof.readinessId) || typeof proof.expiresAt !== 'string' || !Number.isFinite(now)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(proof.expiresAt)) return false;
  const expiry = Date.parse(proof.expiresAt);
  return Number.isFinite(expiry) && expiry > now && new Date(expiry).toISOString() === proof.expiresAt;
}
function bootstrapValue(value: unknown): AdmissionBootstrap | undefined {
  if (!exact(value, ['code', 'scope', 'previousScope', 'csrfToken']) || value.code !== 'ADMISSION_CONTEXT' || !opaque(value.scope)
    || !(value.previousScope === null || opaque(value.previousScope) && value.previousScope !== value.scope)
    || typeof value.csrfToken !== 'string' || !value.csrfToken) return;
  // Transport syntax only; token issuance/rotation policy belongs to the BFF.
  try { const headers = new Headers({ 'X-CSRF-Token': value.csrfToken }); if (headers.get('X-CSRF-Token') !== value.csrfToken) return; } catch { return; }
  return Object.freeze({ code: 'ADMISSION_CONTEXT', scope: value.scope, previousScope: value.previousScope, csrfToken: value.csrfToken });
}
async function strictBody(response: Response, signal: AbortSignal): Promise<unknown> {
  if (response.redirected || ['opaque', 'opaqueredirect', 'error'].includes(response.type)
    || !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.headers.get('content-type') ?? '')
    || !(response.headers.get('cache-control') ?? '').split(',').some(v => v.trim().toLowerCase() === 'no-store')) throw Error('Unconfirmed response');
  const reader = response.body?.getReader(); if (!reader) throw Error('Missing response');
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted(); const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength; if (size > 4096) throw Error('Oversized response'); chunks.push(value);
    }
    signal.throwIfAborted(); const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes), keys: Set<string>[] = [];
    visit(source, { onObjectBegin() { keys.push(new Set()); },
      onObjectProperty(key) { const current = keys.at(-1); if (!current || current.has(key)) throw Error('Duplicate field'); current.add(key); },
      onObjectEnd() { keys.pop(); }, onError() { throw Error('Invalid JSON'); },
    }, { disallowComments: true, allowTrailingComma: false });
    return JSON.parse(source) as unknown;
  } finally { signal.removeEventListener('abort', abort); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
async function bounded<T>(config: Configuration, work: (signal: AbortSignal) => Promise<T>, fallback: T): Promise<T> {
  if (!config.ready) return fallback;
  const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<T>(resolve => { timer = setTimeout(() => { controller.abort(); resolve(fallback); }, config.timeoutMs); });
    return await Promise.race([work(controller.signal), deadline]);
  } catch { return fallback; } finally { if (timer !== undefined) clearTimeout(timer); }
}
function failure(status: number, body: unknown): AdmissionFailureOutcome {
  if (exact(body, ['code'])) {
    if (status === 401 && body.code === 'SESSION_INVALID') return { kind: 'unauthorized' };
    if (status === 403 && body.code === 'FORBIDDEN') return { kind: 'forbidden' };
  }
  // Includes both 503 AUTH_UNAVAILABLE forms, malformed errors and missing evidence.
  return pending;
}
async function send(config: Configuration, path: string, signal: AbortSignal, csrf?: string, body?: unknown) {
  const response = await config.fetcher(path, { method: body === undefined ? 'GET' : 'POST', mode: 'same-origin',
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer', signal,
    headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': csrf! },
    body: body === undefined ? undefined : JSON.stringify(body) });
  signal.throwIfAborted(); const value = await strictBody(response, signal); signal.throwIfAborted();
  return { status: response.status, value };
}
async function bootstrap(config: Configuration): Promise<AdmissionBootstrapOutcome> {
  return bounded<AdmissionBootstrapOutcome>(config, async signal => {
    const { status, value } = await send(config, admissionEndpoints.bootstrap, signal);
    if (status !== 200) return failure(status, value);
    const context = bootstrapValue(value); return context ? { kind: 'context', context } : pending;
  }, pending);
}
// Existing custody only: never allocate a replacement operation on reload.
export function bootstrapAdmissionContext(options: AdmissionBrowserOptions = {}): Promise<AdmissionBootstrapOutcome> {
  return bootstrap(configuration(options));
}
export function createAuthAdmissionClient(context: AdmissionBootstrap, options: AdmissionBrowserOptions = {}): AuthAdmissionClient {
  const initial = bootstrapValue(context); if (!initial) throw Error('Invalid bootstrap context');
  const config = configuration(options), scope = initial.scope;
  let csrfToken: string | undefined = initial.csrfToken; // Memory only; never URL/storage/logs.
  async function action(action: 'cancel' | 'reconcile'): Promise<AdmissionOutcome> {
    return bounded<AdmissionOutcome>(config, async signal => {
      if (!csrfToken) return pending;
      const { status, value } = await send(config, admissionEndpoints[action], signal, csrfToken, admissionActionRequest({ scope }));
      if (status !== 200) return failure(status, value);
      const result = admissionBrowserResult(value, scope, action, config.now());
      if (result === 'cancelled') return { kind: 'cancelled' };
      if (result === 'replacement-ready') {
        const body = value as Record<string, unknown>;
        return { kind: 'replacement-ready', proof: Object.freeze({ readinessId: body.readinessId as string, expiresAt: body.expiresAt as string }) };
      }
      return pending;
    }, pending);
  }
  return Object.freeze({ scope, ready: config.ready, initialQuarantine: initial.previousScope !== null, cancel: () => action('cancel'), reconcile: () => action('reconcile'),
    async bootstrap(): Promise<AdmissionBootstrapOutcome> {
      const result = await bootstrap(config); if (result.kind !== 'context') return result;
      if (result.context.scope !== scope && result.context.previousScope !== scope) return pending;
      csrfToken = result.context.scope === scope ? result.context.csrfToken : undefined;
      return result;
    },
    async replace(proof: ReplacementProof): Promise<AdmissionHandoffOutcome> {
      return bounded<AdmissionHandoffOutcome>(config, async signal => {
        if (!csrfToken || !replacementProofCurrent(proof, config.now())) return pending;
        const body: AdmissionReplacementRequest = Object.freeze({ scope, readinessId: proof.readinessId });
        const { status, value } = await send(config, admissionEndpoints.replacement, signal, csrfToken, body);
        if (status !== 200) return failure(status, value);
        if (!exact(value, ['code', 'scope', 'nextScope', 'quarantine']) || value.code !== 'REPLACEMENT_CONTEXT'
          || value.scope !== scope || !opaque(value.nextScope) || value.nextScope === scope || value.quarantine !== 'PENDING') return pending;
        csrfToken = undefined;
        return { kind: 'handoff', context: Object.freeze({ code: 'REPLACEMENT_CONTEXT', scope, nextScope: value.nextScope, quarantine: 'PENDING' }) };
      }, pending);
    },
  });
}
