import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { existsSync } from 'node:fs';

// TEST AUTHORITY ONLY. SQLite durability is not an independently administered,
// rollback-protected deployment authority. Never imported by application wiring.
export type Operation = Readonly<{ operationId: string; invocationId: string; ownerFence: number }>;
export type Permit = Readonly<Operation & { permitId: string; epoch: string; bootId: string; until: number }>;
export type Entry = Readonly<Operation & { permitId: string; epoch: string; state: 'ACTIVE' | 'UNCERTAIN' | 'SETTLED'; outcome: string | null }>;
export type Settlement = Readonly<{ kind: 'ROLLBACK_CONFIRMED' | 'COMMIT_CONFIRMED'; evidenceId: string }>;
export type Reconciliation = (entry: Entry) => Promise<Settlement>;
const deny = () => Error('JNP fence denied');
const label = (v: string) => typeof v === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(v);
// Match #293's bounded server-only text identifiers without truncating evidence.
const opaqueText = (v: string) => typeof v === 'string' && v.length > 0 && v.length <= 255 && v.trim() === v && !/[\u0000-\u001f\u007f]/.test(v);
function operation(o: Operation) {
  if (!o || !label(o.operationId) || !opaqueText(o.invocationId) || !Number.isSafeInteger(o.ownerFence) || o.ownerFence < 1) throw deny();
}

export class ExperimentFence {
  private readonly db: DatabaseSync;
  private readonly bootId = randomUUID();
  private readonly permits = new Map<string, Permit>();
  private readonly tickets = new Map<string, Entry>();
  private readonly now: () => number;
  private last = -Infinity;
  constructor(file: string, namespace: string, epoch: string, now: () => number = () => performance.now(), bootstrapNewDisposable = false) {
    if (!isAbsolute(file) || !label(namespace) || !label(epoch) || (!existsSync(file) && !bootstrapNewDisposable)) throw deny();
    if (existsSync(file)) {
      const probe = new DatabaseSync(file, { readOnly: true });
      try {
        const format = probe.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='fence_format'").get();
        if (!format || probe.prepare('SELECT version FROM fence_format WHERE id=1').get()?.version !== 'JNP-BINDING-V2')
          throw Error('Legacy JNP fence state: retain evidence and create a separately owned fresh disposable fixture');
      } finally { probe.close(); }
    }
    this.now = now;
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=0; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS authority(id INTEGER PRIMARY KEY CHECK(id=1), namespace TEXT NOT NULL, epoch TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS epochs(epoch TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS fence_format(id INTEGER PRIMARY KEY CHECK(id=1), version TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entries(operationId TEXT NOT NULL, invocationId TEXT NOT NULL, ownerFence INTEGER NOT NULL,
        permitId TEXT NOT NULL UNIQUE, epoch TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('ACTIVE','UNCERTAIN','SETTLED')),
        outcome TEXT, evidenceId TEXT, guardKey TEXT NOT NULL, PRIMARY KEY(operationId,invocationId,ownerFence));
      CREATE UNIQUE INDEX IF NOT EXISTS unresolved_business_guard ON entries(guardKey) WHERE state!='SETTLED';
      CREATE TABLE IF NOT EXISTS entry_context(permitId TEXT PRIMARY KEY REFERENCES entries(permitId), association TEXT NOT NULL);`);
    try {
      this.atomic(() => {
        const row = this.db.prepare('SELECT namespace,epoch FROM authority WHERE id=1').get();
        if (!row) {
          if (!bootstrapNewDisposable) throw deny();
          this.db.prepare('INSERT INTO authority VALUES(1,?,?)').run(namespace, epoch); this.db.prepare('INSERT INTO epochs VALUES(?)').run(epoch);
          this.db.prepare('INSERT INTO fence_format VALUES(1,?)').run('JNP-BINDING-V2');
        }
        else if (row.namespace !== namespace || row.epoch !== epoch) throw deny();
      });
    } catch (error) { this.db.close(); throw error; }
  }
  private atomic<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE'); // Entry and transition linearize on this external store's writer lock.
    try { const value = run(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  private clock() {
    const time = this.now();
    if (!Number.isFinite(time) || time < this.last) throw deny();
    this.last = time; return time;
  }
  private epoch() { return String(this.db.prepare('SELECT epoch FROM authority WHERE id=1').get()!.epoch); }
  assertCurrentEpoch(expected: string): void { if (this.epoch() !== expected) throw deny(); }
  issue(identity: Operation, epoch: string, lifetimeMs: number): Permit {
    operation(identity);
    if (!Number.isSafeInteger(lifetimeMs) || lifetimeMs < 1 || lifetimeMs > 1000 || this.epoch() !== epoch) throw deny();
    const permit = Object.freeze({ ...identity, epoch, bootId: this.bootId, permitId: randomUUID(), until: this.clock() + lifetimeMs });
    this.permits.set(permit.permitId, permit); return permit;
  }
  remainingMs(permit: Permit): number {
    if (this.permits.get(permit.permitId) !== permit || permit.bootId !== this.bootId || this.epoch() !== permit.epoch) throw deny();
    const remaining = Math.floor(permit.until - this.clock());
    if (remaining <= 0) throw deny();
    return remaining;
  }
  enterTransaction(permit: Permit, association?: Readonly<Record<string, unknown>>): Entry {
    const encoded = association === undefined ? undefined : JSON.stringify(association);
    if (encoded !== undefined && (typeof encoded !== 'string' || encoded.length > 16384)) throw deny();
    if (association !== undefined && (association.identityFormat !== 'JNP-BINDING-V2' ||
        typeof association.businessKey !== 'string' || !/^[a-f0-9]{64}$/.test(association.businessKey))) throw deny();
    const guard = association === undefined ? 'operation:' + permit.operationId : 'business:' + association.businessKey;
    return this.atomic(() => {
      this.remainingMs(permit);
      if (Number(this.db.prepare("SELECT count(*) AS n FROM entries WHERE state!='SETTLED'").get()!.n) >= 2) throw deny();
      // One unresolved invocation per business operation; restarting never clears it.
      if (this.db.prepare("SELECT 1 FROM entries WHERE (guardKey=? OR operationId=?) AND state!='SETTLED'").get(guard, permit.operationId)) throw deny();
      this.db.prepare("INSERT INTO entries VALUES(?,?,?,?,?,'ACTIVE',NULL,NULL,?)")
        .run(permit.operationId, permit.invocationId, permit.ownerFence, permit.permitId, permit.epoch, guard);
      if (encoded !== undefined) this.db.prepare('INSERT INTO entry_context VALUES(?,?)').run(permit.permitId, encoded);
      const entry: Entry = Object.freeze({ operationId: permit.operationId, invocationId: permit.invocationId,
        ownerFence: permit.ownerFence, permitId: permit.permitId, epoch: permit.epoch, state: 'ACTIVE', outcome: null });
      this.tickets.set(permit.permitId, entry); return entry;
    });
  }
  private row(entry: Entry): Entry & { evidenceId: string | null } {
    operation(entry);
    const row = this.db.prepare('SELECT * FROM entries WHERE permitId=? AND operationId=? AND invocationId=? AND ownerFence=? AND epoch=?')
      .get(entry.permitId, entry.operationId, entry.invocationId, entry.ownerFence, entry.epoch);
    if (!row) throw deny();
    return row as unknown as Entry & { evidenceId: string | null };
  }
  uncertain(entry: Entry) {
    if (this.tickets.get(entry.permitId) !== entry) throw deny();
    this.atomic(() => {
      const row = this.row(entry);
      if (row.state !== 'SETTLED') this.db.prepare("UPDATE entries SET state='UNCERTAIN' WHERE permitId=?").run(entry.permitId);
    });
  }
  private record(entry: Entry, proof: Settlement) {
    if (!proof || !['ROLLBACK_CONFIRMED', 'COMMIT_CONFIRMED'].includes(proof.kind) || !opaqueText(proof.evidenceId)) throw deny();
    this.atomic(() => {
      const row = this.row(entry);
      if (row.state === 'SETTLED') {
        if (row.outcome !== proof.kind || row.evidenceId !== proof.evidenceId) throw deny();
        return;
      }
      this.db.prepare("UPDATE entries SET state='SETTLED',outcome=?,evidenceId=? WHERE permitId=?")
        .run(proof.kind, proof.evidenceId, entry.permitId);
    });
  }
  settleTransaction(entry: Entry, proof: Settlement) {
    // Only the live transaction owner gets this capability. Reconstructed callers
    // must use independently reviewed reconciliation; matching strings aren't authority.
    if (this.tickets.get(entry.permitId) !== entry) throw deny();
    this.record(entry, proof);
  }
  async reconcile(entry: Entry, inspect: Reconciliation) {
    const snapshot = Object.freeze({ ...this.row(entry) });
    const proof = await inspect(snapshot); // Test operator authority, outside application locks.
    this.record(entry, proof);
    return Object.freeze({ kind: proof.kind, evidenceId: proof.evidenceId });
  }
  entryContext(entry: Entry): Readonly<Record<string, unknown>> | null {
    this.row(entry);
    const row = this.db.prepare('SELECT association FROM entry_context WHERE permitId=?').get(entry.permitId);
    return row ? Object.freeze(JSON.parse(String(row.association)) as Record<string, unknown>) : null;
  }
  transition(expected: string, next: string) {
    if (!label(next) || next === expected) throw deny();
    this.atomic(() => {
      if (this.epoch() !== expected || this.db.prepare("SELECT 1 FROM entries WHERE state!='SETTLED'").get()) throw deny();
      this.db.prepare('INSERT INTO epochs VALUES(?)').run(next); // Never revive an earlier epoch.
      this.db.prepare('UPDATE authority SET epoch=? WHERE id=1').run(next);
    });
  }
  unresolved(): readonly Entry[] {
    return Object.freeze(this.db.prepare("SELECT operationId,invocationId,ownerFence,permitId,epoch,state,outcome FROM entries WHERE state!='SETTLED' ORDER BY operationId,invocationId").all()
      .map(row => Object.freeze(row as unknown as Entry)));
  }
  close() { this.db.close(); }
}
