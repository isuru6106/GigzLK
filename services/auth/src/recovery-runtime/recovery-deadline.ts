import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type { RecoveryBudgets } from './recovery-config';

// Receiver-local elapsed-time budget. Never a client timestamp, grant lifetime,
// restore permit or proof that a submitted COMMIT rolled back.
export class RecoveryDeadline {
  private readonly end: number;
  constructor(
    milliseconds: number,
    private readonly now: () => number = () => performance.now(),
  ) {
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 1)
      throw admissionUnavailable();
    this.end = this.now() + milliseconds;
  }
  remainingMs(): number {
    const remaining = Math.floor(this.end - this.now());
    if (!Number.isFinite(remaining) || remaining < 1)
      throw admissionUnavailable();
    return remaining;
  }
  assertCurrent(): void {
    this.remainingMs();
  }
  transactionLimits(b: RecoveryBudgets) {
    const remaining = this.remainingMs();
    // Keep positive, strictly nested SQL/transaction bounds. Acquisition time
    // and transaction time share the remaining envelope instead of adding to it.
    if (remaining < 4) throw admissionUnavailable();
    const maxWait = Math.min(b.maxWaitMs, remaining - 3);
    const timeout = Math.min(b.transactionMs, remaining - maxWait);
    return { maxWait, timeout };
  }
}
