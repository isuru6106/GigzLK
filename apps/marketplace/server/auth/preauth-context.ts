import 'server-only';
import { randomBytes } from 'node:crypto';
export const preauthContractVersion = 'GIGZLK_PREAUTH_CONTEXT_V1' as const;
export const preauthPolicy = Object.freeze({ cookie: 'gigzlk-preauth', contextTtlMs: 900000, csrfTtlMs: 300000 });
export type PreauthContext = Readonly<{ selector: string; contextId: string; epoch: string; origin: string; application: 'MARKETPLACE'; issuedAt: number; expiresAt: number }>;
export interface PreauthContextStore {
  // Atomic server-owned create-if-absent (only when no cookie) OR resolve existing.
  // Unknown/expired/revoked selector MUST deny, never create a replacement here.
  // Existing context/epoch/original operation associations are immutable on GET.
  resolveOrCreate(selector: string | undefined, candidate: PreauthContext, now: number): Promise<Readonly<{ context: PreauthContext; created: boolean }>>;
  // Must recheck context expiry/security epoch under lock. Issuance adds an
  // independent token digest, never replaces another tab's valid tokens.
  // Bound capacity exhaustion denies; never evict an unexpired token to issue one.
  issueCsrf(context: PreauthContext, token: string, now: number, expiresAt: number): Promise<void>;
  // Read-time validation, no spending/rotation. Same original context is resolved
  // by the mutation authority, not independently guessed from request selectors.
  requireCsrf(context: PreauthContext, token: string, now: number): Promise<void>;
}
export interface PreauthBootstrapPorts {
  assertReady(): void; // Independent reviewed restore/custody gate; synchronous.
  store: PreauthContextStore;
  now(): number; // Authoritative store time must additionally be checked under lock.
  origin: string;
  allowLoopbackHttp?: boolean;
}
const opaque = /^[A-Za-z0-9_-]{43}$/;
const fresh = () => randomBytes(32).toString('base64url');
function current(context: PreauthContext, now: number) {
  if (!opaque.test(context.selector) || !opaque.test(context.contextId) || !opaque.test(context.epoch) ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(context.issuedAt) || !Number.isSafeInteger(context.expiresAt) ||
      context.issuedAt > now || context.expiresAt !== context.issuedAt + preauthPolicy.contextTtlMs || now >= context.expiresAt) throw Error('Unavailable');
}
function cookie(request: Request): string | undefined {
  const raw = request.headers.get('cookie') ?? '';
  if (raw.length > 8192) throw Error('Unavailable');
  const entries = raw.split(';').map(part => part.trim()).filter(part => part.split('=')[0] === preauthPolicy.cookie);
  if (!entries.length) return undefined;
  if (entries.length !== 1 || !opaque.test(entries[0].slice(preauthPolicy.cookie.length + 1))) throw Error('Unavailable');
  return entries[0].slice(preauthPolicy.cookie.length + 1);
}
function local(check: () => void) {
  const result: unknown = check();
  if (result !== undefined) { if (typeof (result as {then?:unknown})?.then === 'function') void Promise.resolve(result).catch(() => {}); throw Error('Unavailable'); }
}
// Factory only. NOT installed in runtime/catch-all and NOT authenticated custody.
// An accepting router must resolve authenticated/quarantined custody FIRST and
// must not invoke pre-auth allocation for an unresolved operation or stale cookie.
export function createPreauthBootstrap(ports?: PreauthBootstrapPorts) {
  const json = (status: number, body: unknown) => Response.json(body, {status, headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET') return json(405,{code:'METHOD_NOT_ALLOWED'});
    if (!ports) return json(503,{code:'AUTH_UNAVAILABLE'});
    try {
      local(ports.assertReady);
      const origin = new URL(ports.origin), url = new URL(request.url);
      const loopback = ['localhost','127.0.0.1','[::1]'].includes(origin.hostname);
      if (origin.origin !== ports.origin || origin.protocol !== 'https:' && !(ports.allowLoopbackHttp && loopback && origin.protocol === 'http:')) throw Error();
      if (url.origin !== ports.origin || url.pathname !== '/api/v1/client-context' || url.search || request.body) return json(400,{code:'INVALID_REQUEST'});
      if (request.headers.get('origin') && request.headers.get('origin') !== ports.origin || request.headers.get('sec-fetch-site') && request.headers.get('sec-fetch-site') !== 'same-origin') return json(403,{code:'ORIGIN_DENIED'});
      const selector = cookie(request), now = ports.now();
      const candidate = Object.freeze({selector:fresh(),contextId:fresh(),epoch:fresh(),origin:ports.origin,application:'MARKETPLACE' as const,issuedAt:now,expiresAt:now+preauthPolicy.contextTtlMs});
      const resolved = await ports.store.resolveOrCreate(selector,candidate,now);
      const context = Object.freeze({...resolved.context});
      if (context.origin !== ports.origin || context.application !== 'MARKETPLACE' || resolved.created !== (selector === undefined) || selector !== undefined && context.selector !== selector ||
          resolved.created && (Object.keys(context).length !== Object.keys(candidate).length || !Object.keys(candidate).every(key => context[key as keyof PreauthContext] === candidate[key as keyof PreauthContext]))) throw Error();
      current(context,ports.now()); local(ports.assertReady);
      const token = fresh(), issued = ports.now(), expiresAt = Math.min(context.expiresAt,issued+preauthPolicy.csrfTtlMs);
      current(context,issued);
      await ports.store.issueCsrf(context,token,issued,expiresAt);
      const after = ports.now(); current(context,after); if(after >= expiresAt) throw Error(); local(ports.assertReady);
      const response = json(200,{csrfToken:token});
      // Never reissue/rejuvenate an existing shared cookie on another tab's GET.
      if (resolved.created) response.headers.set('Set-Cookie',`${preauthPolicy.cookie}=${context.selector}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0,Math.floor((context.expiresAt-after)/1000))}; Expires=${new Date(context.expiresAt).toUTCString()}${origin.protocol === 'https:' ? '; Secure' : ''}`);
      return response;
    } catch { return json(503,{code:'AUTH_UNAVAILABLE'}); }
  };
}
