import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';
export type ResetRequestAction = 'RECORD' | 'CLAIM' | 'SETTLE';
export type ResetRequestBinding = Readonly<{
  callerIssuer: string;
  operationId: string;
  grantId: string;
  grantVersion: number;
}>;
export interface ResetRequestAuthority {
  // Independently verified per-invocation payload/action authority. No Account query.
  resolve(
    proof: unknown,
    action: ResetRequestAction,
    input: Readonly<{ operationId: string; email?: string }>,
  ): Promise<ResetRequestBinding>;
  // Current LOCAL grants after waits. Implementations must not perform network I/O.
  requireCurrent(
    binding: ResetRequestBinding,
    action: ResetRequestAction,
    tx: Prisma.TransactionClient,
  ): Promise<void>;
}
type Row = {
  keyId: string;
  requestDigest: string;
  encryptedEmail: string;
  state: string;
};
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
// Unmounted. RECORD commits before generic browser acceptance; CLAIM and SETTLE
// are separate worker capabilities. Never reclaims PROCESSING/UNCERTAIN records.
export class PasswordResetRequestService {
  private readonly encryption: Buffer;
  private readonly fingerprintKey: Buffer;
  private readonly keyFingerprint: string;
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: ResetRequestAuthority | undefined,
    private readonly keyId: string,
    key: Buffer,
  ) {
    if (
      !/^[A-Za-z0-9._-]{1,32}$/.test(keyId) ||
      !Buffer.isBuffer(key) ||
      key.length !== 32
    )
      throw Error('Reset request custody unavailable');
    this.encryption = Buffer.from(
      hkdfSync(
        'sha256',
        key,
        Buffer.alloc(0),
        'gigzlk.reset.request.encryption.v1',
        32,
      ),
    );
    this.fingerprintKey = Buffer.from(
      hkdfSync(
        'sha256',
        key,
        Buffer.alloc(0),
        'gigzlk.reset.request.identity.v1',
        32,
      ),
    );
    this.keyFingerprint = createHash('sha256').update(key).digest('hex');
  }
  private scope(b: ResetRequestBinding) {
    return JSON.stringify([
      'gigzlk.reset.request.v1',
      b.callerIssuer,
      b.operationId,
      this.keyId,
    ]);
  }
  private digest(b: ResetRequestBinding, email: string) {
    return createHmac('sha256', this.fingerprintKey)
      .update(this.scope(b))
      .update(Buffer.from([0]))
      .update(email, 'utf8')
      .digest('hex');
  }
  private seal(b: ResetRequestBinding, email: string) {
    const nonce = randomBytes(12),
      c = createCipheriv('aes-256-gcm', this.encryption, nonce);
    c.setAAD(Buffer.from(this.scope(b)));
    const data = Buffer.concat([c.update(email, 'utf8'), c.final()]);
    return JSON.stringify({
      nonce: nonce.toString('hex'),
      tag: c.getAuthTag().toString('hex'),
      data: data.toString('base64url'),
    });
  }
  private open(b: ResetRequestBinding, sealed: string) {
    const v = JSON.parse(sealed) as {
      nonce: string;
      tag: string;
      data: string;
    };
    const d = createDecipheriv(
      'aes-256-gcm',
      this.encryption,
      Buffer.from(v.nonce, 'hex'),
    );
    d.setAAD(Buffer.from(this.scope(b)));
    d.setAuthTag(Buffer.from(v.tag, 'hex'));
    return Buffer.concat([
      d.update(Buffer.from(v.data, 'base64url')),
      d.final(),
    ]).toString('utf8');
  }
  private async transaction<T>(
    proof: unknown,
    action: ResetRequestAction,
    input: Readonly<{ operationId: string; email?: string }>,
    run: (
      tx: Prisma.TransactionClient,
      b: ResetRequestBinding,
      limit: number,
    ) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    try {
      if (
        !this.authority ||
        !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
        !uuid(input.operationId)
      )
        throw admissionUnavailable();
      signal?.throwIfAborted();
      const raw = await this.authority.resolve(
        proof,
        action,
        Object.freeze({ ...input }),
      );
      if (
        !raw ||
        raw.operationId !== input.operationId ||
        typeof raw.callerIssuer !== 'string' ||
        !raw.callerIssuer ||
        raw.callerIssuer.length > 255 ||
        /\s/.test(raw.callerIssuer) ||
        [...raw.callerIssuer].some(
          (c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) === 127,
        ) ||
        typeof raw.grantId !== 'string' ||
        !raw.grantId ||
        !Number.isSafeInteger(raw.grantVersion) ||
        raw.grantVersion < 1
      )
        throw admissionUnavailable();
      const b = Object.freeze({ ...raw });
      const value = await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        const controls = await tx.$queryRaw<
          { keyId: string; keyFingerprint: string; retainedLimit: number }[]
        >`SELECT "keyId","keyFingerprint","retainedLimit" FROM "PasswordResetRequestControl" WHERE id='reset-requests-v1' AND enabled FOR UPDATE`;
        if (
          controls.length !== 1 ||
          controls[0].keyId !== this.keyId ||
          controls[0].keyFingerprint !== this.keyFingerprint
        )
          throw admissionUnavailable();
        await this.authority!.requireCurrent(b, action, tx);
        signal?.throwIfAborted();
        const result = await run(tx, b, controls[0].retainedLimit);
        await this.authority!.requireCurrent(b, action, tx);
        signal?.throwIfAborted();
        return result;
      });
      signal?.throwIfAborted();
      return value;
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw admissionUnavailable();
    }
  }
  async record(
    proof: unknown,
    input: Readonly<{ operationId: string; email: string }>,
    signal: AbortSignal,
  ) {
    const email =
      typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    if (
      email.length > 254 ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ||
      [...email].some((c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)
    )
      throw admissionUnavailable();
    return this.transaction(
      proof,
      'RECORD',
      { operationId: input.operationId, email },
      async (tx, b, limit) => {
        const requestDigest = this.digest(b, email);
        const rows = await tx.$queryRaw<
          Row[]
        >`SELECT "keyId","requestDigest","encryptedEmail",state FROM "PasswordResetRequest" WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid FOR UPDATE`;
        if (rows[0]) {
          if (
            rows[0].keyId !== this.keyId ||
            rows[0].requestDigest !== requestDigest
          )
            throw new ConflictException({ code: 'RESET_OPERATION_CONFLICT' });
          return {
            operationId: b.operationId,
            status: 'REQUEST_RECORDED' as const,
          };
        }
        const admission = await tx.$queryRaw<
          { decision: string }[]
        >`SELECT decision FROM "PasswordResetRateAttempt" WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid`;
        if (
          !admission[0] ||
          !['ISSUE_ALLOWED', 'EMAIL_SUPPRESSED'].includes(admission[0].decision)
        )
          throw admissionUnavailable();
        const count = await tx.$queryRaw<
          { n: bigint }[]
        >`SELECT count(*) AS n FROM "PasswordResetRequest"`;
        if (count[0].n >= BigInt(limit)) throw admissionUnavailable();
        const state =
            admission[0].decision === 'EMAIL_SUPPRESSED'
              ? 'SUPPRESSED'
              : 'PENDING',
          sealed = this.seal(b, email);
        await this.authority!.requireCurrent(b, 'RECORD', tx);
        signal.throwIfAborted();
        await tx.$queryRaw`INSERT INTO "PasswordResetRequest"("callerIssuer","operationId","keyId","requestDigest","encryptedEmail",state,"createdAt","updatedAt") VALUES(${b.callerIssuer},${b.operationId}::uuid,${this.keyId},${requestDigest},${sealed},${state},clock_timestamp()::timestamptz(3),clock_timestamp()::timestamptz(3))`;
        return {
          operationId: b.operationId,
          status: 'REQUEST_RECORDED' as const,
        };
      },
      signal,
    );
  }
  async claim(proof: unknown, operationId: string) {
    return this.transaction(proof, 'CLAIM', { operationId }, async (tx, b) => {
      const row = (
        await tx.$queryRaw<
          Row[]
        >`SELECT "keyId","requestDigest","encryptedEmail",state FROM "PasswordResetRequest" WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid FOR UPDATE`
      )[0];
      if (!row || row.state !== 'PENDING') return null;
      if (row.keyId !== this.keyId) throw admissionUnavailable();
      const email = this.open(b, row.encryptedEmail);
      if (this.digest(b, email) !== row.requestDigest)
        throw admissionUnavailable();
      await this.authority!.requireCurrent(b, 'CLAIM', tx);
      await tx.$queryRaw`UPDATE "PasswordResetRequest" SET state='PROCESSING',"updatedAt"=clock_timestamp()::timestamptz(3) WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid`;
      return Object.freeze({ operationId: b.operationId, email });
    });
  }
  async settle(
    proof: unknown,
    operationId: string,
    state: 'DONE' | 'UNCERTAIN',
  ) {
    if (!['DONE', 'UNCERTAIN'].includes(state)) throw admissionUnavailable();
    return this.transaction(proof, 'SETTLE', { operationId }, async (tx, b) => {
      const rows = await tx.$queryRaw<
        { state: string }[]
      >`SELECT state FROM "PasswordResetRequest" WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid FOR UPDATE`;
      if (rows[0]?.state === state) return;
      if (rows[0]?.state !== 'PROCESSING') throw admissionUnavailable();
      await this.authority!.requireCurrent(b, 'SETTLE', tx);
      await tx.$queryRaw`UPDATE "PasswordResetRequest" SET state=${state},"updatedAt"=clock_timestamp()::timestamptz(3) WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid`;
    });
  }
}
