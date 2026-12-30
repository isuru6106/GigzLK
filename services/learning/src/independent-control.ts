import { createHash } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import type { LearningLocalControl } from './delegation-bridge';

const recordSchema = z.object({
  authorityId: z.string().regex(/^[\x21-\x7e]{1,255}$/),
  restoreEpoch: z.string().uuid(),
  revision: z.number().int().safe().positive(),
  issuedAt: z.number().int().safe().nonnegative(),
  expiresAt: z.number().int().safe().positive(),
  state: z.enum(['CURRENT', 'REVOKED']),
}).strict();
export type LearningControlRecord = Readonly<z.infer<typeof recordSchema>>;
const checkpointSchema = z.object({
  revision: z.number().int().safe().positive(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();
const storedSchema = z.object({record: recordSchema, checkpoint: checkpointSchema}).strict();
export type LearningControlCheckpoint = Readonly<z.infer<typeof checkpointSchema>>;
/** Independently protected store, never the Learning application database/backup.
 * readVerified must authenticate storage and return the latest durable checkpoint.
 * compareAndSwap must atomically fence BOTH record and checkpoint, persist before
 * returning true, and reject stale concurrent writers. Uncertain writes must be
 * reconciled by readVerified, never retried with a replacement revision.
 * All methods are synchronous/local, bounded and perform no network IO.
 * Implementations/credentials, operator authorization and restore protection require
 * separate review. This interface alone does not establish rollback resistance.
 */
export interface LearningProtectedControlStore {
  readVerified(): unknown;
  compareAndSwap(expected: LearningControlCheckpoint | null, next: LearningControlRecord, checkpoint: LearningControlCheckpoint): boolean;
}
const deny = () => new ServiceUnavailableException({code: 'AUTH_UNAVAILABLE'});
function local<T>(value: T): T {
  if (value && typeof (value as {then?: unknown}).then === 'function') {
    void Promise.resolve(value).catch(() => {});
    throw deny();
  }
  return value;
}
export function learningControlCheckpoint(record: LearningControlRecord): LearningControlCheckpoint {
  const r = recordSchema.parse(record);
  return Object.freeze({revision: r.revision, digest: createHash('sha256').update(JSON.stringify([
    r.authorityId, r.restoreEpoch, r.revision, r.issuedAt, r.expiresAt, r.state,
  ])).digest('hex')});
}
/** Explicit foundation only: never installed by normal startup. No resource grant. */
export function createLearningIndependentControlAdapter(settings: Readonly<{
  authorityId: string; restoreEpoch: string; maxControlAgeMs: number;
}>, store: LearningProtectedControlStore, now: () => number = Date.now) {
  const config = Object.freeze({...settings});
  if (!store || typeof store.readVerified !== 'function' || typeof store.compareAndSwap !== 'function' ||
      !recordSchema.shape.authorityId.safeParse(config.authorityId).success ||
      !recordSchema.shape.restoreEpoch.safeParse(config.restoreEpoch).success ||
      !Number.isSafeInteger(config.maxControlAgeMs) || config.maxControlAgeMs < 1 || config.maxControlAgeMs > 30000) throw deny();
  const read = store.readVerified.bind(store), cas = store.compareAndSwap.bind(store);
  // Additional process-local fence; the independent checkpoint survives restarts.
  let observed = 0;
  const load = () => {
    const raw = local(read());
    const s = storedSchema.parse(raw), r = Object.freeze(s.record), c = learningControlCheckpoint(r);
    if (r.authorityId !== config.authorityId || r.restoreEpoch !== config.restoreEpoch ||
        r.revision < observed || s.checkpoint.revision !== c.revision || s.checkpoint.digest !== c.digest) throw deny();
    observed = r.revision;
    return {record: r, checkpoint: c};
  };
  const current = () => {
    const s = load(), r = s.record, time = now();
    if (!Number.isSafeInteger(time) || r.state !== 'CURRENT' || r.issuedAt > time || r.expiresAt <= time ||
        r.expiresAt <= r.issuedAt || r.expiresAt - r.issuedAt > config.maxControlAgeMs || time - r.issuedAt > config.maxControlAgeMs) throw deny();
    return r as LearningLocalControl;
  };
  return Object.freeze({
    readLocalControl(): LearningLocalControl {try {return current();} catch {throw deny();}},
    assertIndependentCurrent(control: Readonly<LearningLocalControl>): void {
      try {
        const supplied = recordSchema.parse(control), actual = current();
        if (learningControlCheckpoint(supplied).digest !== learningControlCheckpoint(actual).digest) throw deny();
      } catch {throw deny();}
    },
    // Trusted provisioning/operator port ONLY, not exposed as a route or bridge grant.
    // Revocation is terminal for this epoch. Re-enablement requires separate review
    // and a new independently provisioned epoch, never an application restore.
    update(expected: LearningControlCheckpoint | null, input: LearningControlRecord): void {
      try {
        const next = Object.freeze(recordSchema.parse(input));
        let previous: ReturnType<typeof load> | null = null;
        if (expected !== null) {
          checkpointSchema.parse(expected); previous = load();
          if (expected.revision !== previous.checkpoint.revision || expected.digest !== previous.checkpoint.digest ||
              previous.record.state === 'REVOKED' || next.revision !== previous.record.revision + 1 || next.issuedAt < previous.record.issuedAt) throw deny();
        } else if (observed !== 0 || next.revision !== 1) throw deny();
        const time = now();
        if (next.authorityId !== config.authorityId || next.restoreEpoch !== config.restoreEpoch ||
            !Number.isSafeInteger(time) || next.issuedAt > time || next.expiresAt <= time || next.expiresAt <= next.issuedAt ||
            next.expiresAt - next.issuedAt > config.maxControlAgeMs || time - next.issuedAt > config.maxControlAgeMs) throw deny();
        const checkpoint = learningControlCheckpoint(next);
        if (local(cas(expected, next, checkpoint)) !== true) throw deny();
        // Reconcile durable result; no accepting local cache on uncertain outcomes.
        const persisted = load();
        if (persisted.checkpoint.digest !== checkpoint.digest) throw deny();
      } catch {throw deny();}
    },
  });
}
