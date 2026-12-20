import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { verify, type KeyObject } from 'node:crypto';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type { Prisma } from '../generated/prisma/client';
export type LocalWorkerAction =
  'DISCOVER' | 'CLAIM' | 'SETTLE' | 'LOOKUP_ACCOUNT' | 'ISSUE';
export type LocalWorkerGrant = Readonly<{
  id: string;
  version: number;
  workerIssuer: string;
  action: LocalWorkerAction;
  callerIssuer: string;
  operationId: string;
  accountId: string | null;
  expiresAt: number;
  revoked: boolean;
}>;
export type LocalProtectedControl = Readonly<{
  version: 'GIGZLK_LOCAL_AUTH_CONTROL_V1';
  issuer: string;
  audience: string;
  epoch: string;
  revision: number;
  enabled: boolean;
  issuedAt: number;
  expiresAt: number;
  grants: readonly LocalWorkerGrant[];
}>;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export type LocalControlOptions = Readonly<{
  // Independently provisioned, read-only mount OUTSIDE application snapshots.
  // The runtime receives no signing key and cannot advance the pinned epoch/revision.
  path: string;
  publicKey: KeyObject;
  issuer: string;
  audience: string;
  epoch: string;
  revision: number;
}>;
export class LocalRestoreControl {
  private readonly o: LocalControlOptions;
  constructor(options: LocalControlOptions) {
    this.o = Object.freeze({ ...options });
    const o = this.o;
    if (
      !isAbsolute(o.path) ||
      !uuid.test(o.epoch) ||
      !Number.isSafeInteger(o.revision) ||
      o.revision < 1 ||
      !o.issuer ||
      !o.audience ||
      o.publicKey.type !== 'public' ||
      o.publicKey.asymmetricKeyType !== 'rsa' ||
      (o.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
    )
      throw Error('Independent local control registration required');
  }
  get epoch() {
    return this.o.epoch;
  }
  read(): LocalProtectedControl {
    try {
      if (!['test', 'development'].includes(process.env.NODE_ENV ?? ''))
        throw Error();
      const stat = statSync(this.o.path);
      if (!stat.isFile() || stat.size > 65536) throw Error();
      const raw = readFileSync(this.o.path);
      if (raw.length > 65536) throw Error();
      const wire = JSON.parse(raw.toString('utf8')) as {
        payload: string;
        signature: string;
      };
      if (
        typeof wire.payload !== 'string' ||
        typeof wire.signature !== 'string' ||
        !Object.keys(wire).every((k) => ['payload', 'signature'].includes(k))
      )
        throw Error();
      const bytes = Buffer.from(wire.payload, 'base64url'),
        signature = Buffer.from(wire.signature, 'base64url');
      if (
        bytes.toString('base64url') !== wire.payload ||
        signature.toString('base64url') !== wire.signature ||
        !verify('RSA-SHA256', bytes, this.o.publicKey, signature)
      )
        throw Error();
      const r = JSON.parse(bytes.toString('utf8')) as LocalProtectedControl,
        now = Date.now();
      if (
        r.version !== 'GIGZLK_LOCAL_AUTH_CONTROL_V1' ||
        r.issuer !== this.o.issuer ||
        r.audience !== this.o.audience ||
        r.epoch !== this.o.epoch ||
        r.revision !== this.o.revision ||
        r.enabled !== true ||
        !Number.isSafeInteger(r.issuedAt) ||
        !Number.isSafeInteger(r.expiresAt) ||
        r.issuedAt > now ||
        r.expiresAt <= now ||
        r.expiresAt - r.issuedAt > 30000 ||
        r.expiresAt <= r.issuedAt ||
        !Array.isArray(r.grants) ||
        r.grants.length > 128
      )
        throw Error();
      const ids = new Set<string>();
      for (const g of r.grants as readonly LocalWorkerGrant[]) {
        if (
          !g.id ||
          ids.has(g.id) ||
          !Number.isSafeInteger(g.version) ||
          g.version < 1 ||
          !g.workerIssuer ||
          !g.callerIssuer ||
          !uuid.test(g.operationId) ||
          !['DISCOVER', 'CLAIM', 'SETTLE', 'LOOKUP_ACCOUNT', 'ISSUE'].includes(
            g.action,
          ) ||
          !(g.accountId === null || uuid.test(g.accountId)) ||
          !Number.isSafeInteger(g.expiresAt) ||
          g.expiresAt > r.expiresAt ||
          typeof g.revoked !== 'boolean'
        )
          throw Error();
        ids.add(g.id);
        Object.freeze(g);
      }
      Object.freeze(r.grants);
      return Object.freeze(r);
    } catch {
      throw admissionUnavailable();
    }
  }
  assertRestoreCurrent = (epoch: string): void => {
    if (this.read().epoch !== epoch) throw admissionUnavailable();
  };
  async requireApplicationControl(tx: Prisma.TransactionClient) {
    this.assertRestoreCurrent(this.epoch);
    const rows = await tx.$queryRaw<
      { restoreEpoch: string; origin: string }[]
    >`SELECT "restoreEpoch",origin FROM "AuthPhase3Control" WHERE id='phase3' AND enabled FOR UPDATE`;
    if (
      rows.length !== 1 ||
      rows[0].restoreEpoch !== this.epoch ||
      rows[0].origin !== 'https://localhost:18444'
    )
      throw admissionUnavailable();
    // Verify the snapshot before sampling DB time: renewal may follow the
    // initial check, so its issuedAt must not be compared to an older clock.
    const r = this.read();
    const now = (
      await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp()::timestamptz(3) AS now`
    )[0]?.now?.getTime();
    if (!Number.isSafeInteger(now) || r.issuedAt > now || r.expiresAt <= now)
      throw admissionUnavailable();
    // Preserve current revocation/restore checks across the awaited clock query.
    // A later renewal is not compared to this earlier snapshot clock.
    this.assertRestoreCurrent(this.epoch);
  }
  grant(
    action: LocalWorkerAction,
    workerIssuer: string,
    work: { callerIssuer: string; operationId: string },
    accountId: string | null = null,
  ) {
    const rows = this.read().grants.filter(
      (g) =>
        g.action === action &&
        g.workerIssuer === workerIssuer &&
        g.callerIssuer === work.callerIssuer &&
        g.operationId === work.operationId &&
        g.accountId === accountId &&
        !g.revoked &&
        g.expiresAt > Date.now(),
    );
    if (rows.length !== 1) throw admissionUnavailable();
    return rows[0];
  }
}
