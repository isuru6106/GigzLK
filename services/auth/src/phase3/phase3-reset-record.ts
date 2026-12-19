import { isIP } from 'node:net';
import type { DatabaseService } from '../database.service';
import { PasswordResetRateService } from '../credentials/password-reset-rate.service';
import { PasswordResetRequestService } from '../credentials/password-reset-request.service';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type {
  PayloadAuthorityService,
  PayloadEvidence,
} from './payload-authority.service';
export type Phase3ResetRecordBindings = Readonly<{
  database: DatabaseService;
  authority: PayloadAuthorityService;
  rateKeyId: string;
  rateKey: Buffer;
  requestKeyId: string;
  requestKey: Buffer;
  // Includes separately installed delivery registration/readiness; no raw header trust.
  assertReady(): void;
  trustedClientIp(ingressEvidence: unknown): Promise<string>;
}>;
export function createPhase3ResetRecord(bindings: Phase3ResetRecordBindings) {
  const b = Object.freeze({
    ...bindings,
    rateKey: Buffer.from(bindings.rateKey),
    requestKey: Buffer.from(bindings.requestKey),
    assertReady: bindings.assertReady.bind(bindings),
    trustedClientIp: bindings.trustedClientIp.bind(bindings),
  });
  return async (
    e: PayloadEvidence,
    email: string,
    ingressEvidence: unknown,
    signal: AbortSignal,
  ) => {
    const ready = () => {
      const v: unknown = b.assertReady();
      if (v !== undefined) {
        if (typeof (v as { then?: unknown })?.then === 'function')
          void Promise.resolve(v).catch(() => {});
        throw admissionUnavailable();
      }
    };
    ready();
    signal.throwIfAborted();
    if (
      e.proof.stage !== 'PAYLOAD' ||
      e.proof.action !== 'REQUEST_PASSWORD_RESET'
    )
      throw admissionUnavailable();
    const ip = await b.trustedClientIp(ingressEvidence);
    if (!isIP(ip)) throw admissionUnavailable();
    ready();
    // Per-invocation closures preserve the exact authenticated evidence. RECORD
    // cannot resolve CLAIM/SETTLE and never manufactures a worker grant.
    const rate = new PasswordResetRateService(
      b.database,
      {
        resolve: () =>
          Promise.resolve({
            callerIssuer: e.issuer,
            operationId: e.proof.operationId,
            trustedClientIp: ip,
          }),
        requireCurrent: (_binding, tx) => b.authority.requireCurrent(e, tx),
      },
      b.rateKeyId,
      b.rateKey,
    );
    const r = await rate.admit(e, email);
    if (r.decision === 'IP_THROTTLED')
      return { status: 'IP_RATE_LIMITED' as const };
    const queue = new PasswordResetRequestService(
      b.database,
      {
        resolve: (_proof, action, input) => {
          if (
            action !== 'RECORD' ||
            input.operationId !== e.proof.operationId ||
            input.email !== email.trim().toLowerCase()
          )
            return Promise.reject(admissionUnavailable());
          return Promise.resolve({
            callerIssuer: e.issuer,
            operationId: e.proof.operationId,
            grantId: e.grantId,
            grantVersion: e.grantVersion,
          });
        },
        requireCurrent: (_binding, action, tx) => {
          if (action !== 'RECORD')
            return Promise.reject(admissionUnavailable());
          return b.authority.requireCurrent(e, tx);
        },
      },
      b.requestKeyId,
      b.requestKey,
    );
    await queue.record(e, { operationId: r.operationId, email }, signal);
    ready();
    await b.authority.revalidate(e);
    signal.throwIfAborted();
    return { status: 'RESET_REQUEST_ACCEPTED' as const };
  };
}
