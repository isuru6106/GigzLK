import { requestSpec, strictJson, WireError, type Inputs, type Operation } from './service-contracts.ts';
import type { Budget, InternalClients, ServiceCredentials } from './internal-http.ts';
import { JobFilterUnavailableError } from './internal-http.ts';
import { domainRoute } from './owner-contracts.ts';
import { actionRoute } from './owner-actions.ts';
import { parseJobQuery } from './job-filters.ts';
export type ClientContext = Readonly<{ contextId: string; audience: 'MARKETPLACE' | 'ADMIN' }>;
export interface MutationIntent {
  assertCurrent(): void;
  // Must persist original payload/idempotency association before dispatch. A
  // timeout/response loss never authorizes replacement or automatic resubmission.
  confirmed(): Promise<void>;
  uncertain(): Promise<void>;
}
export interface BffAuthority {
  // Independently verify server custody, current Auth/session/quarantine and
  // resource permission; ADMIN additionally requires its separate audience/MFA.
  // This is not implemented by decoding browser claims or trusting a cookie ID.
  resolve(request: Request, audience: ClientContext['audience'], budget: Budget): Promise<ClientContext>;
  requireCsrf(request: Request, context: ClientContext, budget: Budget): Promise<void>;
  csrfToken(context: ClientContext, budget: Budget): Promise<string>;
  credentials(context: ClientContext, operation: Operation, input: unknown, budget: Budget): Promise<ServiceCredentials>;
  requireDisclosure(context: ClientContext, operation: Operation, budget: Budget): Promise<void>;
  beginMutation(context: ClientContext, operation: Operation, input: unknown, budget: Budget): Promise<MutationIntent>;
}
export type BffDependencies = Readonly<{ assertReady(): void; origin: string; audience: ClientContext['audience']; timeoutMs: number; authority: BffAuthority; clients: InternalClients }>;
const json = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const pending = () => json(503, { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING' });
const local = (run: () => void) => { const result: unknown = run(); if (result !== undefined) { if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {}); throw new WireError(); } };
async function body(request: Request, budget: Budget): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '') || !request.body) throw new WireError(400);
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  const abort = () => { void reader.cancel().catch(() => {}); }; budget.signal.addEventListener('abort', abort, { once: true });
  try { for (;;) { budget.assertCurrent(); const next = await reader.read(); if (next.done) break; size += next.value.byteLength; if (size > 32768) throw new WireError(400); chunks.push(next.value); }
    budget.assertCurrent(); const result = strictJson(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new WireError(400); return result as Record<string, unknown>;
  } catch (error) { if (error instanceof WireError) throw error; throw new WireError(400); }
  finally { budget.signal.removeEventListener('abort', abort); await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
function route(method: string, path: string[], query: URLSearchParams, payload: Record<string, unknown>): { operation: Operation; input: Inputs[Operation] } | undefined {
  const ownedAction = actionRoute(method, path, query, payload); if (ownedAction) return ownedAction;
  const owned = domainRoute(method, path, query); if (owned) return owned;
  const joined = path.join('/'), [root, id, action] = path;
  if (query.size && !(method === 'GET' && (joined === 'jobs' || root === 'chat' && path[3] === 'messages'))) throw new WireError(400);
  const withId = () => { if (Object.hasOwn(payload, 'id')) throw new WireError(400); return { ...payload, id }; };
  if (method === 'GET' && joined === 'jobs') {
    try { return { operation: 'jobs.list', input: parseJobQuery(query) }; }
    catch { throw new WireError(400); }
  }
  if (root === 'jobs' && path.length === 2 && method === 'GET') return { operation: 'jobs.read', input: { id } };
  if (joined === 'jobs' && method === 'POST') return { operation: 'jobs.publish', input: payload as Inputs['jobs.publish'] };
  if (root === 'jobs' && action === 'applications' && path.length === 3 && method === 'POST') return { operation: 'jobs.apply', input: withId() as Inputs['jobs.apply'] };
  if (root === 'contracts' && path[1] === 'assignments' && path.length === 3 && method === 'GET') return { operation: 'contracts.assignment', input: { id: path[2] } };
  if (root === 'payments' && path.length === 2 && method === 'GET') return { operation: 'payments.read', input: { id } };
  if (root === 'payments' && action === 'approve' && path.length === 3 && method === 'POST') return { operation: 'payments.approve', input: withId() as Inputs['payments.approve'] };
  if (joined === 'chat/conversations' && method === 'POST') return { operation: 'chat.open', input: payload as Inputs['chat.open'] };
  if (root === 'chat' && path[1] === 'conversations' && path[3] === 'messages' && path.length === 4) {
    if (method === 'GET') { if ([...query.keys()].some(k => k !== 'after') || query.getAll('after').length > 1) throw new WireError(400); return { operation: 'chat.history', input: { id: path[2], ...(query.has('after') ? { after: query.get('after')! } : {}) } }; }
    if (method === 'POST') { if (Object.hasOwn(payload, 'id')) throw new WireError(400); return { operation: 'chat.send', input: { ...payload, id: path[2] } as Inputs['chat.send'] }; }
  }
}
export function createServiceBff(deps?: BffDependencies) {
  return async (request: Request, path: string[]): Promise<Response> => {
    // Existing explicit login/logout/session routes retain their own handlers.
    // Proposed admission/reference/replacement endpoints remain unmounted.
    if (path[0] === 'auth') return json(404, { code: 'NOT_FOUND' });
    if (!deps) return pending();
    const authority = Object.freeze({ resolve: deps.authority.resolve.bind(deps.authority), requireCsrf: deps.authority.requireCsrf.bind(deps.authority), csrfToken: deps.authority.csrfToken.bind(deps.authority), credentials: deps.authority.credentials.bind(deps.authority), requireDisclosure: deps.authority.requireDisclosure.bind(deps.authority), beginMutation: deps.authority.beginMutation.bind(deps.authority) });
    let intent: MutationIntent | undefined, confirmed = false; const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      local(deps.assertReady); const origin = new URL(deps.origin); if (origin.origin !== deps.origin || !Number.isInteger(deps.timeoutMs) || deps.timeoutMs < 1 || deps.timeoutMs > 11000) throw new WireError();
      if (!['GET', 'POST'].includes(request.method)) return json(405, { code: 'METHOD_NOT_ALLOWED' });
      const supplied = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
      if (supplied && supplied !== deps.origin || request.method === 'POST' && supplied !== deps.origin || site && site !== 'same-origin') throw new WireError(403);
      const end = performance.now() + deps.timeoutMs;
      const check = () => { local(deps.assertReady); if (controller.signal.aborted || performance.now() >= end) throw new WireError(); };
      const budget = Object.freeze({ signal: controller.signal, assertCurrent: check, remainingMs() { check(); return end - performance.now(); } });
      timer = setTimeout(() => controller.abort(), deps.timeoutMs);
      const readonly = <T,>(work: Promise<T>): Promise<T> => new Promise((resolve, reject) => {
        const stop = () => reject(new WireError()); if (controller.signal.aborted) { stop(); return; }
        controller.signal.addEventListener('abort', stop, { once: true });
        work.then(value => { controller.signal.removeEventListener('abort', stop); resolve(value); }, error => { controller.signal.removeEventListener('abort', stop); reject(error); });
      });
      const resolved = await readonly(authority.resolve(request, deps.audience, budget)), context = Object.freeze({ contextId: resolved.contextId, audience: resolved.audience });
      if (context.audience !== deps.audience || !context.contextId) throw new WireError(403); check();
      if (request.method === 'GET' && path.join('/') === 'client-context') {
        if (new URL(request.url).search) throw new WireError(400);
        const csrfToken = await readonly(authority.csrfToken(context, budget)); check();
        if (typeof csrfToken !== 'string' || !csrfToken || csrfToken.length > 512 || /[\r\n]/.test(csrfToken)) throw new WireError();
        return json(200, { csrfToken });
      }
      if (request.method === 'POST') await readonly(authority.requireCsrf(request, context, budget));
      const payload = request.method === 'POST' ? await body(request, budget) : {};
      const selected = route(request.method, path, new URL(request.url).searchParams, payload);
      if (!selected) return pending(); // No guessed Ops/ML/Learning/Crew/Dispute/notification routes.
      requestSpec(selected.operation, selected.input); // Validate before minting request authority/intent.
      const input = Object.freeze(JSON.parse(JSON.stringify(selected.input))) as Inputs[Operation];
      const proof = await readonly(authority.credentials(context, selected.operation, input, budget));
      const credentials = Object.freeze({ authorization: proof.authorization, serviceAssertion: proof.serviceAssertion }); check();
      if (request.method === 'POST') {
        const entered = await authority.beginMutation(context, selected.operation, input, budget);
        intent = Object.freeze({ assertCurrent: entered.assertCurrent.bind(entered), confirmed: entered.confirmed.bind(entered), uncertain: entered.uncertain.bind(entered) }); local(intent.assertCurrent);
      }
      let result;
      try { result = await deps.clients.call(selected.operation, input, budget, credentials); }
      catch (error) {
        if (error instanceof JobFilterUnavailableError && request.method === 'GET' && selected.operation === 'jobs.list') {
          // An upstream domain denial does not waive fresh session/disclosure checks.
          await readonly(authority.requireDisclosure(context, selected.operation, budget)); check();
          return json(503, { code: 'JOB_FILTER_NOT_AVAILABLE' });
        }
        throw error;
      }
      if (intent) { await intent.confirmed(); confirmed = true; }
      await readonly(authority.requireDisclosure(context, selected.operation, budget)); check();
      return json(200, result);
    } catch (error) {
      const status = error instanceof WireError ? error.status : 503;
      if (intent || status === 503) return pending();
      return json(status, { code: status === 401 ? 'SESSION_INVALID' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : status === 409 ? 'CONFLICT' : 'INVALID_REQUEST' });
    } finally {
      if (intent && !confirmed) { try { await intent.uncertain(); } catch { /* Original durable guard must remain unresolved. */ } }
      if (timer) clearTimeout(timer); controller.abort();
    }
  };
}
