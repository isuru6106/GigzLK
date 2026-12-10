import 'server-only';
import { createHash } from 'node:crypto';
import { visit } from 'jsonc-parser';
import { canonicalUuid, wireText } from '../auth/admission-recovery.ts';
import type { PhaseBudget } from '../auth/jnp-deadline.ts';
import type { ListingReceipt } from './listing-receipts.ts';

export type PublisherSelection = Readonly<{
  accountId: string; sessionId: string; accessToken: string;
  contextId: string; epoch: string; fence: number;
}>;
// Listing command identity and Auth admission/recovery identity are different.
export type ListingCancellation = Readonly<{
  operationId: string; publisherId: string; jobId: string; expectedRevision: number;
  sessionId: string; contextId: string; epoch: string; fence: number;
}>;
export type SessionState = 'ACTIVE' | 'INVALID' | 'QUARANTINED' | 'RECOVERY_PENDING';
export type ListingTicket = Readonly<{
  assertCurrent(): void;
  // Current min(phase, permit minus settlement margin, original horizon).
  // A raw permit lifetime or outer request budget is NOT this contract.
  remainingMs(): number;
  readonly intentReceipt?: ListingReceipt;
  // Non-terminal durable evidence only. Must NOT release the unfinished
  // cancellation/intent guard or permit a confirmed close to become rollback.
  listingClosed(): void | Promise<void>;
  confirmed(kind: 'WRITE_CONFIRMED' | 'NO_WRITE_CONFIRMED'): void | Promise<void>;
  uncertain(): void | Promise<void>;
}>;
export type ListingCancellationStore = Readonly<{
  prepare(command: ListingCancellation, budget: PhaseBudget, ticket: ListingTicket): Promise<'RESERVED' | 'PENDING' | 'COMPLETE'>;
  complete(command: ListingCancellation, budget: PhaseBudget, ticket: ListingTicket): Promise<boolean>;
}>;
export type ListingCancellationReply = Readonly<{ status: number; body?: unknown }>;
export type ListingCancellationDependencies = Readonly<{
  // All accepting instances must be supplied by an independently reviewed
  // in-process composition. Normal runtime supplies NONE of these dependencies.
  assertDomainAttachmentReady(): void;
  origin: string; timeoutMs: number;
  sessions: Readonly<{
    resolve(request: Request, budget: PhaseBudget): Promise<PublisherSelection>;
    state(selection: PublisherSelection, budget: PhaseBudget): Promise<SessionState>;
    requireCsrf(request: Request, selection: PublisherSelection, budget: PhaseBudget): Promise<void>;
    requirePublisher(selection: PublisherSelection, jobId: string, budget: PhaseBudget): Promise<void>;
    requireDisclosure(selection: PublisherSelection, budget: PhaseBudget): Promise<void>;
  }>;
  store: ListingCancellationStore;
  // A listing-specific ticket. CANCEL_LOGIN / EXACT_ADMISSION grants MUST NOT
  // be used here. Member 4 must separately approve listing resource authority.
  enterListing(command: ListingCancellation, budget: PhaseBudget): ListingTicket | Promise<ListingTicket>;
  close(command: ListingCancellation, selection: PublisherSelection, budget: PhaseBudget): Promise<ListingCancellationReply>;
}>;
export class ListingAccessDenied extends Error {
  readonly status: 401 | 403;
  constructor(status: 401 | 403) { super('Listing access denied'); this.status = status; }
}
const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (status: number, body: object) => Response.json(body, { status, headers: noStore });
const unavailable = () => reply(503, { code: 'AUTH_UNAVAILABLE' });
const pending = (session: 'UNCONFIRMED' | 'QUARANTINED' = 'UNCONFIRMED') =>
  reply(503, { code: 'AUTH_UNAVAILABLE', recovery: 'PENDING', session });
const originFor = (value: string) => {
  const url = new URL(value);
  if (url.origin !== value || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) throw Error('Origin unavailable');
  return value;
};
export function listingCancellation(selection: PublisherSelection, jobId: string, expectedRevision: number): ListingCancellation {
  if (![selection.accountId, selection.sessionId, jobId].every(canonicalUuid) ||
      ![selection.contextId, selection.epoch].every(wireText) || !Number.isSafeInteger(selection.fence) || selection.fence < 1 ||
      !Number.isInteger(expectedRevision) || expectedRevision < 1 || expectedRevision >= 2147483647) throw Error('Listing scope unavailable');
  const operationId = createHash('sha256').update('gigzlk.marketplace.close.v1\0')
    .update(JSON.stringify([selection.accountId, jobId, expectedRevision])).digest('hex');
  return Object.freeze({ operationId, publisherId: selection.accountId, jobId, expectedRevision,
    sessionId: selection.sessionId, contextId: selection.contextId, epoch: selection.epoch, fence: selection.fence });
}

async function expectedRevision(request: Request, budget: PhaseBudget): Promise<number | null> {
  if (!/^application\/json(?:;\s*charset=utf-8)?$/i.test(request.headers.get('content-type') ?? '') || !request.body) return null;
  const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  const abort = () => { void reader.cancel().catch(() => {}); };
  budget.signal.addEventListener('abort', abort, { once: true });
  try {
    for (;;) {
      budget.assertCurrent(); const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength; if (size > 512) return null; chunks.push(value);
    }
    budget.assertCurrent();
    const source = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    const names = new Set<string>();
    visit(source, { onObjectProperty(key) { if (names.has(key)) throw Error('Duplicate'); names.add(key); },
      onError() { throw Error('Invalid JSON'); } }, { disallowComments: true, allowTrailingComma: false });
    const body: unknown = JSON.parse(source);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !Object.hasOwn(body, 'expectedRevision')) return null;
    const value = (body as { expectedRevision: unknown }).expectedRevision;
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value < 2147483647 ? value : null;
  } catch { return null; }
  finally { budget.signal.removeEventListener('abort', abort); void reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function createListingCancellationHandler(input?: ListingCancellationDependencies) {
  // Capture methods before awaits; request objects cannot swap active ports.
  const deps = input && Object.freeze({ ...input, assertDomainAttachmentReady: input.assertDomainAttachmentReady.bind(input),
    enterListing: input.enterListing.bind(input), close: input.close.bind(input),
    store: Object.freeze({ prepare: input.store.prepare.bind(input.store), complete: input.store.complete.bind(input.store) }),
    sessions: Object.freeze({ resolve: input.sessions.resolve.bind(input.sessions), state: input.sessions.state.bind(input.sessions),
      requireCsrf: input.sessions.requireCsrf.bind(input.sessions), requirePublisher: input.sessions.requirePublisher.bind(input.sessions),
      requireDisclosure: input.sessions.requireDisclosure.bind(input.sessions) }) });
  function ready() {
    if (!deps) throw Error('Domain attachment unavailable');
    const result: unknown = deps.assertDomainAttachmentReady();
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function') void Promise.resolve(result).catch(() => {});
      throw Error('Synchronous gate required');
    }
  }
  return async (request: Request, jobId: string): Promise<Response> => {
    if (request.method !== 'POST') return reply(405, { code: 'METHOD_NOT_ALLOWED' });
    let timer: ReturnType<typeof setTimeout> | undefined, ticket: ListingTicket | undefined;
    let attached = false, started = false, settled = false;
    const controller = new AbortController();
    try {
      ready();
      attached = true;
      if (!deps || !Number.isSafeInteger(deps.timeoutMs) || deps.timeoutMs < 1 || deps.timeoutMs > 11000) return unavailable();
      const end = performance.now() + deps.timeoutMs;
      const check = () => { ready(); if (controller.signal.aborted || performance.now() >= end) throw Error('Listing deadline'); };
      const budget = Object.freeze({ signal: controller.signal, assertCurrent: check, remainingMs() { check(); return Math.max(0, end - performance.now()); } });
      timer = setTimeout(() => controller.abort(), deps.timeoutMs);
      if (request.headers.get('origin') !== originFor(deps.origin)) return reply(403, { code: 'ORIGIN_DENIED' });
      if (!canonicalUuid(jobId) || new URL(request.url).search) return reply(400, { code: 'INVALID_REQUEST' });
      const resolved = await deps.sessions.resolve(request, budget);
      const selection = Object.freeze({ accountId: resolved.accountId, sessionId: resolved.sessionId, accessToken: resolved.accessToken,
        contextId: resolved.contextId, epoch: resolved.epoch, fence: resolved.fence });
      if (typeof selection.accessToken !== 'string' || !selection.accessToken.length || selection.accessToken.length > 4096 || /[\r\n]/.test(selection.accessToken)) throw Error('Selection unavailable');
      const state = await deps.sessions.state(selection, budget);
      if (state === 'INVALID') return reply(401, { code: 'SESSION_INVALID' });
      if (state !== 'ACTIVE') return pending(state === 'QUARANTINED' ? 'QUARANTINED' : 'UNCONFIRMED');
      await deps.sessions.requireCsrf(request, selection, budget);
      await deps.sessions.requirePublisher(selection, jobId, budget);
      const revision = await expectedRevision(request, budget);
      budget.assertCurrent();
      if (revision === null) return reply(400, { code: 'INVALID_REQUEST' });
      const command = listingCancellation(selection, jobId, revision); check();
      // Never open a listing transaction with a session that became quarantined
      // during body receipt or authorization. No admission cancellation is called.
      const before = await deps.sessions.state(selection, budget);
      if (before !== 'ACTIVE') return before === 'INVALID' ? reply(401, { code: 'SESSION_INVALID' }) : pending(before === 'QUARANTINED' ? 'QUARANTINED' : 'UNCONFIRMED');
      const entered = await deps.enterListing(command, budget);
      ticket = Object.freeze({ assertCurrent: entered.assertCurrent.bind(entered), remainingMs: entered.remainingMs.bind(entered), listingClosed: entered.listingClosed.bind(entered),
        intentReceipt: entered.intentReceipt && Object.freeze({ ...entered.intentReceipt }),
        confirmed: entered.confirmed.bind(entered), uncertain: entered.uncertain.bind(entered) });
      started = true; ticket.assertCurrent();
      const prepared = await deps.store.prepare(command, budget, ticket); check(); ticket.assertCurrent();
      if (prepared === 'PENDING') { await ticket.confirmed('NO_WRITE_CONFIRMED'); settled = true; return pending(); }
      if (prepared === 'RESERVED') {
        const result = await deps.close(command, selection, budget);
        // Only this exact trusted internal endpoint's contract supplies definitive
        // PRE-WRITE authentication/authorization/precondition denials.
        if ([401, 403, 409].includes(result.status)) {
          await ticket.confirmed('NO_WRITE_CONFIRMED'); settled = true;
          return reply(result.status, { code: result.status === 401 ? 'SESSION_INVALID' : result.status === 403 ? 'FORBIDDEN' : 'REVISION_CONFLICT' });
        }
        const body = result.body as Record<string, unknown> | null;
        if (result.status !== 200 || !body || body.id !== jobId || body.publisherId !== selection.accountId || body.state !== 'CLOSED' || body.revision !== revision + 1) return pending();
        await ticket.listingClosed(); // No fire-and-forget journal writes or waits inside SQL pre-COMMIT checks.
        check();
        if (!await deps.store.complete(command, budget, ticket)) return pending();
        await ticket.confirmed('WRITE_CONFIRMED'); settled = true; // Both acknowledgements confirmed; disclosure is still separate.
      } else { await ticket.confirmed('NO_WRITE_CONFIRMED'); settled = true; }
      check();
      const after = await deps.sessions.state(selection, budget);
      if (after !== 'ACTIVE') return pending(after === 'QUARANTINED' ? 'QUARANTINED' : 'UNCONFIRMED');
      await deps.sessions.requireDisclosure(selection, budget); ticket.assertCurrent(); check();
      return reply(200, { code: 'JOB_CLOSED', job: { id: jobId, state: 'CLOSED', revision: revision + 1 } });
    } catch (error) {
      if (!started && error instanceof ListingAccessDenied) return reply(error.status, { code: error.status === 401 ? 'SESSION_INVALID' : 'FORBIDDEN' });
      return attached ? pending() : unavailable();
    } finally {
      if (ticket && !settled) { try { await ticket.uncertain(); } catch { /* Never reset or replace unresolved ownership. */ } }
      if (timer !== undefined) clearTimeout(timer); controller.abort();
    }
  };
}
