import 'server-only';
import { admissionReference, wireText } from './admission-recovery.ts';
import type { AdmissionBinding, Claim } from './ports.ts';
// Discoverable by #295 loadMemberHooks(), without constructing a provider or
// changing domainAttachmentReady. The independent lifecycle adapter is pending.
export { PostgresAdmissionCustody } from './postgres-admission-custody.ts';
export type { CustodyTransactionLifecycle, CustodyTransactionContext, CustodyTransactionHooks } from './postgres-admission-custody.ts';

// Experimental counterproposal only. Never selected by runtime.ts or an env switch.
export const JNP_CANCEL_01_PROPOSAL = Object.freeze({ preflight: 500, request: 1000, application: 6500,
  response: 1000, completion: 1000, reserve: 1000, total: 11000, settlementObservation: 4000 });
export type JnpPhase = 'preflight' | 'request' | 'application' | 'response' | 'completion';
export type JnpBudgets = Readonly<Record<JnpPhase, number> & { reserve: number; total: number; settlementObservation: number }>;
export function validateJnpBudgets(input: JnpBudgets): JnpBudgets {
  const keys = ['preflight', 'request', 'application', 'response', 'completion', 'reserve', 'total', 'settlementObservation'] as const;
  if (!input || Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key) || !Number.isSafeInteger(input[key]) || input[key] < 1 || input[key] > 2147483647) ||
    input.preflight + input.request + input.application + input.response + input.completion + input.reserve !== input.total ||
    input.settlementObservation < 4000) throw Error('JNP allocation requires joint agreement');
  return Object.freeze(Object.fromEntries(keys.map(key => [key, input[key]]))) as JnpBudgets;
}
export type PhaseBudget = Readonly<{
  signal: AbortSignal;
  remainingMs(): number;
  assertCurrent(): void;
}>;
export type Boundary = 'preflight-start' | 'preflight-end' | 'request-start' | 'body-received' |
  'application-start' | 'application-end' | 'response-validated' | 'completion-start' | 'completion-end' | 'unconfirmed';
// Deliberately no operation IDs, grants, tokens, credentials or raw HTTP data.
export type TimingSample = Readonly<{ boundary: Boundary; elapsedMs: number; remainingMs: number }>;
export type ReceiverHooks = Readonly<{
  requestBudget: PhaseBudget;
  requestBodyReceived(): PhaseBudget;
  applicationStarted(): PhaseBudget;
  applicationFinished(): PhaseBudget;
}>;
const unavailable = () => Error('JNP cancellation unconfirmed');

function originalClaim(input: Claim): Claim & { binding: AdmissionBinding } {
  const b = input.binding;
  if (!('admission' in b)) throw unavailable();
  admissionReference(b);
  if (!wireText(input.jobId) || !Number.isSafeInteger(input.fence) || input.fence < 1 ||
    ![b.serviceAudience, b.operationId, b.bffEpoch].every(wireText) ||
    ['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(b.serviceAudience) ||
    !Number.isSafeInteger(b.selectionGeneration) || b.selectionGeneration < 0 ||
    !Number.isSafeInteger(b.operationFence) || b.operationFence < 0) throw unavailable();
  return Object.freeze({ jobId: input.jobId, fence: input.fence, binding: Object.freeze({
    callerIssuer: b.callerIssuer, serviceAudience: b.serviceAudience, application: b.application,
    contextBinding: b.contextBinding, operationId: b.operationId, bffEpoch: b.bffEpoch,
    selectionGeneration: b.selectionGeneration, operationFence: b.operationFence,
    admission: Object.freeze({ namespaceId: b.admission.namespaceId, epoch: b.admission.epoch, attemptComponent: b.admission.attemptComponent }),
  }) });
}

/** Proposed per-invocation hooks for the reviewed disposable composition.
 * Receiver callbacks must come from trusted harness instrumentation, bound to
 * THIS instance. They accept no caller timestamps and add no wire fields.
 * This is timing/abort control, never grant, lease or restore authority.
 */
export class JnpDeadline {
  readonly claim: Claim & { binding: AdmissionBinding };
  private readonly now: () => number;
  private readonly profile: JnpBudgets;
  private readonly started: number;
  private last: number;
  private readonly controller = new AbortController();
  private readonly samples: TimingSample[] = [];
  private phase: JnpPhase = 'preflight';
  private phaseEnd: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private reject: ((error: Error) => void) | undefined;
  private busy = false;
  private failed = false;
  private applicationSeen = false;
  private completed = false;
  private pendingLocal = 0;
  private failedAt: number | undefined;

  constructor(claim: Claim, profile: JnpBudgets, now: () => number = () => performance.now()) {
    this.now = now; this.started = now(); this.last = this.started;
    if (!Number.isFinite(this.started)) throw unavailable();
    this.profile = validateJnpBudgets(profile); this.claim = originalClaim(claim);
    this.phaseEnd = this.started + this.profile.preflight;
    this.sample('preflight-start'); this.arm();
  }
  private clock() {
    const value = this.now();
    if (!Number.isFinite(value) || value < this.last) { this.fail(); throw unavailable(); }
    this.last = value; return value;
  }
  private sample(boundary: Boundary) {
    const time = this.clock();
    this.samples.push(Object.freeze({ boundary, elapsedMs: time - this.started,
      remainingMs: Math.max(0, this.started + this.profile.total - time) }));
  }
  private fail() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    if (!this.failed) {
      const time = this.now();
      if (Number.isFinite(time) && time >= this.last) this.last = time;
      this.failedAt = this.last; this.failed = true; this.controller.abort();
    }
    this.reject?.(unavailable());
  }
  private current(end = this.phaseEnd) {
    if (this.failed || this.completed || this.clock() >= Math.min(end, this.started + this.profile.total)) {
      this.fail(); throw unavailable();
    }
  }
  private budget(): PhaseBudget {
    const end = this.phaseEnd; // Old operation contexts can never borrow a new phase's time.
    return Object.freeze({ signal: this.controller.signal,
      assertCurrent: () => this.current(end), remainingMs: () => {
        this.current(end); return Math.max(0, Math.min(end, this.started + this.profile.total) - this.clock());
      } });
  }
  private arm() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.current();
    this.timer = setTimeout(() => this.fail(), Math.max(0, Math.min(this.phaseEnd, this.started + this.profile.total) - this.clock()));
  }
  private next(phase: JnpPhase, boundary: Boundary) {
    this.current(); this.phase = phase; this.phaseEnd = this.clock() + this.profile[phase];
    this.sample(boundary); this.arm(); return this.budget();
  }
  private phaseIs(phase: JnpPhase) { return this.phase === phase; }
  private async operation<T>(run: (budget: PhaseBudget) => Promise<T>): Promise<T> {
    if (this.busy) { this.fail(); throw unavailable(); }
    this.current(); this.busy = true;
    try {
      const timeout = new Promise<never>((_resolve, reject) => { this.reject = reject; });
      this.arm();
      this.pendingLocal++;
      const underlying = Promise.resolve().then(() => { this.current(); return run(this.budget()); });
      void underlying.then(() => { this.pendingLocal--; }, () => { this.pendingLocal--; });
      const value = await Promise.race([underlying, timeout]); this.current(); return value;
    } catch { this.fail(); this.sample('unconfirmed'); throw unavailable(); }
    finally { if (this.timer !== undefined) clearTimeout(this.timer); this.timer = undefined; this.reject = undefined; this.busy = false; }
  }
  async preflight<T>(run: (budget: PhaseBudget) => Promise<T>): Promise<T> {
    if (this.phase !== 'preflight') { this.fail(); throw unavailable(); }
    const value = await this.operation(run); this.sample('preflight-end'); this.next('request', 'request-start'); return value;
  }
  async exchange<T>(run: (hooks: ReceiverHooks) => Promise<T>): Promise<T> {
    if (this.phase !== 'request') { this.fail(); throw unavailable(); }
    const value = await this.operation(requestBudget => run(Object.freeze({ requestBudget,
      requestBodyReceived: () => {
        if (this.phase !== 'request') { this.fail(); throw unavailable(); }
        return this.next('application', 'body-received');
      },
      applicationStarted: () => {
        this.current();
        if (this.phase !== 'application' || this.applicationSeen) { this.fail(); throw unavailable(); }
        this.applicationSeen = true; this.sample('application-start'); return this.budget();
      },
      applicationFinished: () => {
        if (this.phase !== 'application' || !this.applicationSeen) { this.fail(); throw unavailable(); }
        return this.next('response', 'application-end');
      },
    })));
    if (!this.phaseIs('response')) { this.fail(); throw unavailable(); }
    this.sample('response-validated'); this.next('completion', 'completion-start'); return value;
  }
  async complete<T>(run: (budget: PhaseBudget) => Promise<T>): Promise<T> {
    if (this.phase !== 'completion') { this.fail(); throw unavailable(); }
    const value = await this.operation(run); this.sample('completion-end'); this.completed = true; return value;
  }
  failClosed() { this.fail(); }
  timings(): readonly TimingSample[] { return Object.freeze([...this.samples]); }
  // Diagnostic horizon only. It must NEVER be used as a slot-release deadline.
  settlementObservationRemainingMs(): number {
    return Math.max(0, this.started + this.profile.total + this.profile.settlementObservation - this.clock());
  }
  failureResponseRemainingMs(): number {
    return this.failedAt === undefined ? 0 : Math.max(0,
      Math.min(this.started + this.profile.total, this.failedAt + this.profile.reserve) - this.clock());
  }
  pendingOperations() { return this.pendingLocal; }
}
