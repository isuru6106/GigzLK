import type { PostgresFenceStore, Ticket, Evidence, AdmissionScope } from './postgres-fence.ts';

export type LookupResult = Readonly<{ status: 'UNKNOWN' }> | Readonly<{ status: 'SETTLED'; evidence: Evidence }>;
export interface OutcomeLookup<S = AdmissionScope> { lookup(ticket: Ticket<S>, signal: AbortSignal): Promise<LookupResult> }
export const denyLookup = Object.freeze({ lookup: () => Promise.reject(Error('Authoritative outcome lookup not configured')) });
export const domainAttachmentReady = false as const;
export function assertDomainReady(): never { throw Error('Joint review/authority not accepted; domain runtime default-denying'); }

export class ReconciliationWorker<S = AdmissionScope> {
  private running = false;
  private readonly store: PostgresFenceStore<S>;
  private readonly lookup: OutcomeLookup<S>;
  private readonly options: Readonly<{ workerId: string; leaseMs: number; retryMs: number; maxAttempts: number; batchSize: number }>;
  constructor(store: PostgresFenceStore<S>, options: { workerId: string; leaseMs: number; retryMs: number; maxAttempts: number; batchSize: number }, lookup: OutcomeLookup<S> = denyLookup) {
    if (typeof options.workerId !== 'string' || !options.workerId || options.workerId.trim() !== options.workerId || options.workerId.length > 255 ||
        !(['leaseMs','retryMs','maxAttempts','batchSize'] as const).every(key => Number.isSafeInteger(options[key]) && options[key] > 0 && options[key] <= 2147483647) ||
        options.batchSize > 32 || options.leaseMs > 60000 || options.retryMs > 3600000) throw Error('Explicit recovery limits required');
    this.store = store; this.lookup = Object.freeze({ lookup: lookup.lookup.bind(lookup) }); this.options = Object.freeze({ ...options });
  }
  // Explicit operator/test invocation only. No timer/daemon is selected in normal
  // runtime while the joint gate is false. No business mutation retry exists here.
  async runOnce(signal: AbortSignal): Promise<Readonly<{ examined: number; settled: number; pending: number }>> {
    if (this.running) throw Error('Recovery batch already running'); this.running = true;
    let examined = 0, settled = 0, pending = 0;
    try {
      for (let i = 0; i < this.options.batchSize && !signal.aborted; i++) {
        const lease = await this.store.claim(this.options.workerId, this.options.leaseMs); if (!lease) break;
        examined++;
        try {
          // Remote lookup is OUTSIDE all fence/application row locks. If it hangs,
          // the guard remains; abort/lease expiry does not settle or release it.
          const outcome = await this.lookup.lookup(lease.ticket, signal);
          if (signal.aborted || outcome.status === 'UNKNOWN') { await this.store.defer(lease, this.options.retryMs, this.options.maxAttempts); pending++; }
          else { await this.store.reconcile(lease, outcome.evidence); settled++; }
        } catch {
          pending++;
          try { await this.store.defer(lease, this.options.retryMs, this.options.maxAttempts); } catch { /* Stale lease/unavailable DB retains guard for later operator recovery. */ }
        }
      }
      return Object.freeze({ examined, settled, pending });
    } finally { this.running = false; }
  }
  start(): never { return assertDomainReady(); }
}
