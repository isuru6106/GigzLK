import { createHash, createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';
export type ResetRateBinding = Readonly<{
  callerIssuer: string;
  operationId: string;
  trustedClientIp: string;
}>;
export interface ResetRateAuthority {
  resolve(proof: unknown): Promise<ResetRateBinding>;
  requireCurrent(
    binding: ResetRateBinding,
    tx: Prisma.TransactionClient,
  ): Promise<void>;
}
export type ResetRateDecision =
  'ISSUE_ALLOWED' | 'EMAIL_SUPPRESSED' | 'IP_THROTTLED';
export class PasswordResetRateService {
  private readonly key: Buffer;
  private readonly fingerprint: string;
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: ResetRateAuthority | undefined,
    private readonly keyId: string,
    key: Buffer,
  ) {
    if (
      !/^[A-Za-z0-9._-]{1,32}$/.test(keyId) ||
      !Buffer.isBuffer(key) ||
      key.length !== 32
    )
      throw Error('Reset rate key unavailable');
    this.key = Buffer.from(key);
    this.fingerprint = createHash('sha256').update(this.key).digest('hex');
  }
  private digest(purpose: string, value: string) {
    return createHmac('sha256', this.key)
      .update('gigzlk.reset.rate.v1')
      .update(Buffer.from([0]))
      .update(purpose)
      .update(Buffer.from([0]))
      .update(value)
      .digest('hex');
  }
  async admit(
    proof: unknown,
    email: string,
  ): Promise<Readonly<{ operationId: string; decision: ResetRateDecision }>> {
    try {
      if (
        !this.authority ||
        !['test', 'development'].includes(process.env.NODE_ENV ?? '')
      )
        throw admissionUnavailable();
      if (
        typeof email !== 'string' ||
        email.length > 254 ||
        !email.trim() ||
        /[^\x21-\x7e]/.test(email.trim()) ||
        !email.includes('@')
      )
        throw admissionUnavailable();
      const resolved = await this.authority.resolve(proof);
      if (
        !resolved ||
        typeof resolved.callerIssuer !== 'string' ||
        !resolved.callerIssuer ||
        resolved.callerIssuer.length > 255 ||
        resolved.callerIssuer.trim() !== resolved.callerIssuer ||
        [...resolved.callerIssuer].some(
          (c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) === 127,
        ) ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(
          resolved.operationId,
        ) ||
        !isIP(resolved.trustedClientIp)
      )
        throw admissionUnavailable();
      const b = Object.freeze({ ...resolved });
      let ip = b.trustedClientIp;
      if (isIP(ip) === 6) {
        ip = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
        const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ip);
        if (mapped) {
          const a = parseInt(mapped[1], 16),
            c = parseInt(mapped[2], 16);
          ip = [a >> 8, a & 255, c >> 8, c & 255].join('.');
        }
      }
      const emailDigest = this.digest('email', email.trim().toLowerCase()),
        ipDigest = this.digest('ip', ip);
      return await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        const controls = await tx.$queryRaw<
          { keyId: string; keyFingerprint: string; retainedLimit: number }[]
        >`SELECT "keyId","keyFingerprint","retainedLimit" FROM "PasswordResetRateControl" WHERE id='reset-v1' AND enabled FOR UPDATE`;
        if (
          controls.length !== 1 ||
          controls[0].keyId !== this.keyId ||
          controls[0].keyFingerprint !== this.fingerprint
        )
          throw admissionUnavailable();
        await this.authority!.requireCurrent(b, tx);
        const saved = await tx.$queryRaw<
          {
            emailDigest: string;
            ipDigest: string;
            keyId: string;
            decision: ResetRateDecision;
          }[]
        >`SELECT "emailDigest","ipDigest","keyId",decision FROM "PasswordResetRateAttempt" WHERE "callerIssuer"=${b.callerIssuer} AND "operationId"=${b.operationId}::uuid`;
        if (saved[0]) {
          if (
            saved[0].emailDigest !== emailDigest ||
            saved[0].ipDigest !== ipDigest ||
            saved[0].keyId !== this.keyId
          )
            throw new ConflictException({ code: 'RESET_OPERATION_CONFLICT' });
          await this.authority!.requireCurrent(b, tx);
          return { operationId: b.operationId, decision: saved[0].decision };
        }
        const counts = await tx.$queryRaw<
          { total: number; email: number; ip: number }[]
        >`
     SELECT count(*)::int AS total,
      count(*) FILTER(WHERE "emailDigest"=${emailDigest} AND decision='ISSUE_ALLOWED' AND "createdAt">clock_timestamp()-interval '1 hour')::int AS email,
      count(*) FILTER(WHERE "ipDigest"=${ipDigest} AND decision<>'IP_THROTTLED' AND "createdAt">clock_timestamp()-interval '1 hour')::int AS ip
     FROM "PasswordResetRateAttempt" WHERE "keyId"=${this.keyId}
    `;
        if (counts[0].total >= controls[0].retainedLimit)
          throw admissionUnavailable();
        const decision: ResetRateDecision =
          counts[0].ip >= 20
            ? 'IP_THROTTLED'
            : counts[0].email >= 5
              ? 'EMAIL_SUPPRESSED'
              : 'ISSUE_ALLOWED';
        await this.authority!.requireCurrent(b, tx);
        await tx.$queryRaw`INSERT INTO "PasswordResetRateAttempt"("callerIssuer","operationId","keyId","emailDigest","ipDigest",decision,"createdAt") VALUES(${b.callerIssuer},${b.operationId}::uuid,${this.keyId},${emailDigest},${ipDigest},${decision},clock_timestamp()::timestamptz(3))`;
        return { operationId: b.operationId, decision };
      });
    } catch (e) {
      if (e instanceof ConflictException) throw e;
      throw admissionUnavailable();
    }
  }
}
