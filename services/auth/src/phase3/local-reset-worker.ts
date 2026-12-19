import type { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  PasswordResetRequestService,
  type ResetRequestAuthority,
} from '../credentials/password-reset-request.service';
import {
  PasswordResetV1Service,
  type ResetV1Authority,
} from '../credentials/password-reset-v1.service';
import type { ResetNotificationClient } from '../credentials/reset-notification.client';
import {
  lockAdmissionControl,
  admissionUnavailable,
} from '../sessions/auth-admission-lock';
import {
  Phase3ResetWorker,
  type ResetWork,
  type Phase3ResetWorkerBindings,
} from './reset-worker';
import type { Phase3Config } from './phase3-config';
import {
  LocalRestoreControl,
  type LocalWorkerAction,
  type LocalWorkerGrant,
} from './local-control';
export type LocalResetWorkerOptions = Readonly<{
  database: DatabaseService;
  config: Phase3Config;
  control: LocalRestoreControl;
  workerIssuer: string;
  requestKeyId: string;
  requestKey: Buffer;
  notifications: Pick<ResetNotificationClient, 'submit' | 'lookup' | 'cancel'>;
  assertNotificationReady(): void;
}>;
export function createLocalResetWorker(options: LocalResetWorkerOptions) {
  const o = Object.freeze({
    ...options,
    requestKey: Buffer.from(options.requestKey),
    assertNotificationReady: options.assertNotificationReady.bind(options),
  });
  const ready = () => {
    if (
      !o.config.enabled ||
      !o.config.workerEnabled ||
      o.config.origin !== 'https://localhost:18444' ||
      o.config.resetPath !== '/password-reset' ||
      o.config.verificationPath !== '/verify-email' ||
      o.config.pollMs !== 1000 ||
      !o.workerIssuer
    )
      throw admissionUnavailable();
    o.control.assertRestoreCurrent(o.control.epoch);
    const result: unknown = o.assertNotificationReady();
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function')
        void Promise.resolve(result).catch(() => {});
      throw admissionUnavailable();
    }
  };
  ready();
  const proofs = new WeakMap<object, LocalWorkerGrant>(),
    used = new WeakSet<object>();
  const requireGrant = (g: LocalWorkerGrant) => {
    ready();
    const now = o.control.grant(g.action, o.workerIssuer, g, g.accountId);
    if (now.id !== g.id || now.version !== g.version)
      throw admissionUnavailable();
  };
  const proof = (
    action: LocalWorkerAction,
    work: ResetWork,
    accountId: string | null = null,
  ) => {
    ready();
    const g = o.control.grant(action, o.workerIssuer, work, accountId),
      p = Object.freeze({});
    proofs.set(p, g);
    return p;
  };
  const from = (p: unknown, action: LocalWorkerAction) => {
    const g = typeof p === 'object' && p !== null ? proofs.get(p) : undefined;
    if (!g || g.action !== action) throw admissionUnavailable();
    requireGrant(g);
    return g;
  };
  const current = async (g: LocalWorkerGrant, tx: Prisma.TransactionClient) => {
    await o.control.requireApplicationControl(tx);
    requireGrant(g);
    const stamp = (
      await tx.$queryRaw<
        { now: Date }[]
      >`SELECT clock_timestamp()::timestamptz(3) AS now`
    )[0]?.now?.getTime();
    if (!Number.isSafeInteger(stamp) || g.expiresAt <= stamp)
      throw admissionUnavailable();
  };
  const requestAuthority: ResetRequestAuthority = {
    resolve: (p, action, input) => {
      if (action === 'RECORD') throw admissionUnavailable();
      const g = from(p, action);
      if (g.operationId !== input.operationId) throw admissionUnavailable();
      return Promise.resolve({
        callerIssuer: g.callerIssuer,
        operationId: g.operationId,
        grantId: g.id,
        grantVersion: g.version,
      });
    },
    requireCurrent: async (b, action, tx) => {
      if (action === 'RECORD') throw admissionUnavailable();
      const g = o.control.grant(action, o.workerIssuer, b);
      if (g.id !== b.grantId || g.version !== b.grantVersion)
        throw admissionUnavailable();
      await current(g, tx);
    },
  };
  const issueAuthority: ResetV1Authority = {
    resolve: (p) => {
      const g = from(p, 'ISSUE');
      if (!g.accountId || used.has(p as object)) throw admissionUnavailable();
      used.add(p as object);
      return Promise.resolve({
        callerIssuer: g.callerIssuer,
        accountId: g.accountId,
        authorization: p,
      });
    },
    requireCurrent: async (b, tx) => {
      const g = from(b.authorization, 'ISSUE');
      if (g.accountId !== b.accountId || g.callerIssuer !== b.callerIssuer)
        throw admissionUnavailable();
      await current(g, tx);
      const rows = await tx.$queryRaw<
        { accountId: string; grantId: string; grantVersion: number }[]
      >`SELECT "accountId","grantId","grantVersion" FROM "AuthPhase3ResetIssue" WHERE "callerIssuer"=${g.callerIssuer} AND "operationId"=${g.operationId}::uuid`;
      if (
        rows.length !== 1 ||
        rows[0].accountId !== g.accountId ||
        rows[0].grantId !== g.id ||
        rows[0].grantVersion !== g.version
      )
        throw admissionUnavailable();
    },
  };
  const bindings: Phase3ResetWorkerBindings = {
    assertReady: ready,
    discover: () =>
      o.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await o.control.requireApplicationControl(tx);
        ready();
        // Per-operation DISCOVER is independent of CLAIM, account lookup and ISSUE.
        const grants = o.control
          .read()
          .grants.filter(
            (g) =>
              g.action === 'DISCOVER' &&
              g.workerIssuer === o.workerIssuer &&
              !g.revoked &&
              g.expiresAt > Date.now(),
          );
        for (const g of grants) {
          const rows = await tx.$queryRaw<
            { state: string }[]
          >`SELECT state FROM "PasswordResetRequest" WHERE "callerIssuer"=${g.callerIssuer} AND "operationId"=${g.operationId}::uuid`;
          if (rows[0]?.state === 'PENDING') {
            requireGrant(g);
            return [
              Object.freeze({
                callerIssuer: g.callerIssuer,
                operationId: g.operationId,
              }),
            ];
          }
        }
        return [];
      }),
    proof: (action, work) => Promise.resolve(proof(action, work)),
    eligibleAccount: (work, email) =>
      o.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await o.control.requireApplicationControl(tx);
        const g = o.control.grant('LOOKUP_ACCOUNT', o.workerIssuer, work);
        requireGrant(g);
        const rows = await tx.$queryRaw<
          { id: string }[]
        >`SELECT a.id FROM "Account" a WHERE a."emailNormalized"=${email.trim().toLowerCase()} AND a.status='ACTIVE' AND a."emailVerifiedAt" IS NOT NULL AND EXISTS(SELECT 1 FROM "PasswordResetRequest" r WHERE r."callerIssuer"=${work.callerIssuer} AND r."operationId"=${work.operationId}::uuid AND r.state='PROCESSING')`;
        requireGrant(g);
        return rows[0]?.id ?? null;
      }),
    issueProof: async (work, accountId) => {
      const p = proof('ISSUE', work, accountId),
        g = from(p, 'ISSUE');
      // Reserve once durably BEFORE issuance. Lost commit acknowledgement cannot
      // authorize another issue; retained reservation + PROCESSING require recovery.
      await o.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        await current(g, tx);
        await tx.$queryRaw`SELECT id FROM "Account" WHERE id=${accountId}::uuid FOR UPDATE`;
        const rows = await tx.$queryRaw<
          { state: string }[]
        >`SELECT state FROM "PasswordResetRequest" WHERE "callerIssuer"=${work.callerIssuer} AND "operationId"=${work.operationId}::uuid FOR UPDATE`;
        if (rows[0]?.state !== 'PROCESSING') throw admissionUnavailable();
        await current(g, tx);
        await tx.$executeRaw`INSERT INTO "AuthPhase3ResetIssue"("callerIssuer","operationId","accountId","grantId","grantVersion","workerIssuer","restoreEpoch") VALUES(${work.callerIssuer},${work.operationId}::uuid,${accountId}::uuid,${g.id},${g.version},${o.workerIssuer},${o.control.epoch}::uuid)`;
      });
      return p;
    },
  };
  const queue = new PasswordResetRequestService(
    o.database,
    requestAuthority,
    o.requestKeyId,
    o.requestKey,
  );
  const issuer = new PasswordResetV1Service(o.database, issueAuthority);
  return Object.freeze({
    bindings,
    worker: new Phase3ResetWorker(
      o.config,
      queue,
      issuer,
      o.notifications,
      bindings,
    ),
  });
}
