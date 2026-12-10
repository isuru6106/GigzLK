import { replacementProofCurrent, type AdmissionOutcome, type AuthAdmissionClient, type ReplacementProof, type QuarantinedContext } from './client';

export type AdmissionPhase = 'ready' | 'confirming' | 'submitting' | 'pending' | 'checking' | 'bootstrapping' | 'cancelled' | 'replacement-ready' | 'handing-off' | 'handed-off' | 'unauthorized' | 'forbidden' | 'unavailable';
export type AdmissionState = Readonly<{ phase: AdmissionPhase; expiresAt?: string }>;
export type AdmissionLock = Readonly<{ nonce: string; phase: 'pending' | 'cancelled' | 'handed-off' }>;
export interface AdmissionStore {
  read(scope: string): AdmissionLock | null;
  write(scope: string, lock: AdmissionLock): void;
}
export const unavailableState: AdmissionState = Object.freeze({ phase: 'unavailable' });

export function browserAdmissionStore(): AdmissionStore {
  const key = (scope: string) => 'gigzlk:auth-admission:v1:' + encodeURIComponent(scope);
  return {
    read(scope) {
      const raw = window.sessionStorage.getItem(key(scope));
      if (raw === null) return null;
      const value = JSON.parse(raw) as AdmissionLock;
      if (!value || typeof value.nonce !== 'string' || !value.nonce || !['pending', 'cancelled', 'handed-off'].includes(value.phase)) throw Error('Invalid cancellation tracking');
      return value;
    },
    write(scope, lock) { window.sessionStorage.setItem(key(scope), JSON.stringify(lock)); },
  };
}

// The nonce is LOCAL UI fencing, never a BFF operation, assertion or session ID.
export class AuthAdmissionController {
  private state: AdmissionState = unavailableState;
  private readonly listeners = new Set<() => void>();
  private nonce: string | undefined;
  private proof: ReplacementProof | undefined;
  constructor(private readonly scope: string, private readonly client: AuthAdmissionClient | undefined,
    private readonly store: AdmissionStore, private readonly newNonce: () => string = () => crypto.randomUUID(),
    private readonly now: () => number = Date.now) {
    if (!scope || client?.scope !== scope || !client.ready) return;
    try {
      let lock = store.read(scope);
      if (!lock && client.initialQuarantine) {
        lock = { nonce: this.newNonce(), phase: 'pending' }; store.write(scope, lock);
      }
      this.nonce = lock?.nonce;
      this.state = Object.freeze({ phase: lock?.phase ?? 'ready' });
    } catch { /* Without durable tracking no mutation is safe to initiate. */ }
  }
  snapshot = (): AdmissionState => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(phase: AdmissionPhase) { this.state = Object.freeze(phase === 'replacement-ready' ? { phase, expiresAt: this.proof?.expiresAt } : { phase }); for (const listener of this.listeners) listener(); }
  open = () => { if (this.state.phase === 'ready') this.set('confirming'); };
  dismiss = () => { if (this.state.phase === 'confirming') this.set('ready'); };

  confirm = async () => {
    if (this.state.phase !== 'confirming' || !this.client) return;
    try {
      const existing = this.store.read(this.scope);
      if (existing) { this.nonce = existing.nonce; this.set(existing.phase); return; }
      this.nonce = this.newNonce();
      this.store.write(this.scope, { nonce: this.nonce, phase: 'pending' });
      this.set('submitting'); // Persist BEFORE dispatch; reload/another mounted control stays locked.
      let outcome: AdmissionOutcome;
      try { outcome = await this.client.cancel(); } catch { outcome = { kind: 'pending' }; }
      this.apply(outcome, false);
    } catch { this.set('unavailable'); }
  };
  reconcile = async () => {
    if (!this.client || !this.nonce || !['pending', 'cancelled', 'unauthorized', 'forbidden'].includes(this.state.phase)) return;
    try { if (this.store.read(this.scope)?.phase === 'handed-off') { this.set('handed-off'); return; } }
    catch { this.set('unavailable'); return; }
    this.set('checking');
    let outcome: AdmissionOutcome;
    try { outcome = await this.client.reconcile(); } catch { outcome = { kind: 'pending' }; }
    this.apply(outcome, true);
  };
  expireReadiness = () => {
    if (this.state.phase === 'replacement-ready' && !replacementProofCurrent(this.proof, this.now())) {
      this.proof = undefined; this.set('cancelled');
    }
  };
  // This reserves a quarantined context; it never invokes login or credentials.
  handoffReplacement = async (onQuarantine: (context: QuarantinedContext) => Promise<void>) => {
    this.expireReadiness();
    if (this.state.phase !== 'replacement-ready' || !this.nonce || !this.proof || !this.client) return;
    try {
      const lock = this.store.read(this.scope);
      if (lock?.nonce !== this.nonce || lock.phase !== 'cancelled') { this.set(lock?.phase ?? 'unavailable'); return; }
      this.store.write(this.scope, { nonce: this.nonce, phase: 'handed-off' });
      this.set('handing-off');
      const result = await this.client.replace(this.proof); this.proof = undefined;
      if (this.store.read(this.scope)?.nonce !== this.nonce) { this.set('unavailable'); return; }
      if (result.kind === 'handoff' && result.context.scope === this.scope) {
        await this.enterQuarantine(result.context.nextScope, onQuarantine);
      } else this.set(result.kind === 'unauthorized' || result.kind === 'forbidden' ? result.kind : 'handed-off');
    } catch { this.set('handed-off'); /* An uncertain handoff cannot permit another login. */ }
  };
  recoverContext = async (onQuarantine: (context: QuarantinedContext) => Promise<void>) => {
    if (!this.client || !this.client.ready || !['ready', 'pending', 'cancelled', 'replacement-ready', 'handed-off', 'unauthorized', 'forbidden'].includes(this.state.phase)) return;
    try {
      const lock = this.store.read(this.scope);
      this.nonce = lock?.nonce ?? this.newNonce();
      if (!lock) this.store.write(this.scope, { nonce: this.nonce, phase: 'pending' });
      this.proof = undefined; this.set('bootstrapping');
      const result = await this.client.bootstrap();
      const current = this.store.read(this.scope);
      if (!current || current.nonce !== this.nonce) { this.set('unavailable'); return; }
      if (result.kind === 'context' && result.context.previousScope === this.scope && result.context.scope !== this.scope) {
        this.store.write(this.scope, { nonce: this.nonce, phase: 'handed-off' });
        await this.enterQuarantine(result.context.scope, onQuarantine);
      } else this.set(result.kind === 'unauthorized' || result.kind === 'forbidden' ? result.kind : current.phase);
    } catch { this.set('unavailable'); }
  };
  private async enterQuarantine(nextScope: string, onQuarantine: (context: QuarantinedContext) => Promise<void>) {
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(nextScope) || nextScope === this.scope) { this.set('handed-off'); return; }
    if (!this.store.read(nextScope)) this.store.write(nextScope, { nonce: this.newNonce(), phase: 'pending' });
    this.set('handed-off');
    await onQuarantine(Object.freeze({ scope: nextScope, previousScope: this.scope }));
  }
  private apply(outcome: AdmissionOutcome, reconciliation: boolean) {
    try {
      const lock = this.store.read(this.scope);
      // A stale callback must never clear or overwrite another local attempt.
      if (!lock || lock.nonce !== this.nonce) { this.nonce = lock?.nonce; this.set(lock?.phase ?? 'unavailable'); return; }
      // Terminal confirmation is monotonic across mounted controls. A delayed
      // recovery response cannot reopen an already confirmed cancellation.
      if (lock.phase === 'handed-off') { this.set('handed-off'); return; }
      if (reconciliation && outcome.kind === 'replacement-ready' && replacementProofCurrent(outcome.proof, this.now())) {
        this.store.write(this.scope, { nonce: this.nonce!, phase: 'cancelled' });
        // Login readiness is never persisted as a reusable authorization decision.
        this.proof = Object.freeze({ ...outcome.proof }); this.set('replacement-ready');
      } else if (outcome.kind === 'unauthorized' || outcome.kind === 'forbidden') {
        // Keep any confirmed cancellation in storage, but disclose the current
        // recovery denial instead of presenting an old result as current access.
        this.set(outcome.kind);
      } else if (lock.phase === 'cancelled' || outcome.kind === 'cancelled') {
        this.store.write(this.scope, { nonce: this.nonce!, phase: 'cancelled' });
        this.set('cancelled');
      } else {
        this.set('pending');
      }
    } catch { this.set('unavailable'); }
  }
}
