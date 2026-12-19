import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { KeyObject } from 'node:crypto';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from '../sessions/auth-admission-lock';
import {
  authenticatePayloadProof,
  canonicalProofBytes,
  verifyPayloadCommitment,
  type PayloadProofV1,
  type SignedPayloadProof,
} from './payload-proof-v1';
import type { Phase3Config } from './phase3-config';
export type PayloadKeyRegistration = Readonly<{
  issuer: string;
  subject: string;
  audience: string;
  keyId: string;
  publicKey: KeyObject;
  commitmentKeyId: string;
  commitmentKey: Buffer;
}>;
export type PayloadEvidence = Readonly<{
  grantId: string;
  grantVersion: number;
  issuer: string;
  proof: PayloadProofV1;
}>;
type Grant = {
  id: string;
  version: number;
  issuer: string;
  subject: string;
  audience: string;
  keyId: string;
  restoreEpoch: string;
  proof: unknown;
  expiresAt: Date;
  revokedAt: Date | null;
};
// No key/grant is accepted from a request. Registered public keys and commitment
// material are trusted server-only inputs; row provisioning is independent.
export class PayloadAuthorityService {
  private readonly registrations: readonly PayloadKeyRegistration[];
  private readonly evidence = new WeakMap<
    PayloadEvidence,
    SignedPayloadProof
  >();
  constructor(
    private readonly database: DatabaseService,
    private readonly config: Phase3Config,
    registrations: readonly PayloadKeyRegistration[],
    private readonly restoreEpoch: string,
    private readonly assertRestoreCurrent: (epoch: string) => void,
  ) {
    if (
      typeof assertRestoreCurrent !== 'function' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(restoreEpoch)
    )
      throw Error('Independent restore scope required');
    this.registrations = Object.freeze(
      registrations.map((r) => {
        if (
          r.publicKey.type !== 'public' ||
          r.publicKey.asymmetricKeyType !== 'rsa' ||
          (r.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048 ||
          r.commitmentKey.length !== 32 ||
          !r.issuer ||
          !r.subject ||
          !r.audience ||
          !r.keyId ||
          !r.commitmentKeyId
        )
          throw Error('Payload key registration invalid');
        return Object.freeze({
          ...r,
          commitmentKey: Buffer.from(r.commitmentKey),
        });
      }),
    );
    if (
      new Set(
        this.registrations.map((r) =>
          JSON.stringify([r.issuer, r.subject, r.audience, r.keyId]),
        ),
      ).size !== this.registrations.length
    )
      throw Error('Duplicate payload key registration');
  }
  private gate() {
    if (
      !this.config.enabled ||
      !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      this.config.origin !== 'https://localhost:18444'
    )
      throw admissionUnavailable();
    const result: unknown = this.assertRestoreCurrent(this.restoreEpoch);
    if (result !== undefined) {
      if (typeof (result as { then?: unknown })?.then === 'function')
        void Promise.resolve(result).catch(() => {});
      throw admissionUnavailable();
    }
  }
  private async control(tx: Prisma.TransactionClient) {
    this.gate();
    const rows = await tx.$queryRaw<
      { restoreEpoch: string; origin: string; retainedLimit: number }[]
    >`SELECT "restoreEpoch",origin,"retainedLimit" FROM "AuthPhase3Control" WHERE id='phase3' AND enabled FOR UPDATE`;
    if (
      rows.length !== 1 ||
      rows[0].restoreEpoch !== this.restoreEpoch ||
      rows[0].origin !== this.config.origin
    )
      throw admissionUnavailable();
    return rows[0];
  }
  private async current(
    tx: Prisma.TransactionClient,
    envelope: SignedPayloadProof,
    id?: string,
    version?: number,
  ) {
    await this.control(tx);
    const rows = id
      ? await tx.$queryRaw<
          Grant[]
        >`SELECT * FROM "AuthPhase3PayloadGrant" WHERE id=${id}::uuid FOR UPDATE`
      : await tx.$queryRaw<
          Grant[]
        >`SELECT * FROM "AuthPhase3PayloadGrant" WHERE issuer=${envelope.issuer} AND subject=${envelope.subject} AND audience=${envelope.audience} AND "keyId"=${envelope.keyId} AND proof=${JSON.stringify(envelope.proof)}::jsonb FOR UPDATE`;
    const now = (
        await tx.$queryRaw<
          { now: Date }[]
        >`SELECT clock_timestamp()::timestamptz(3) AS now`
      )[0].now.getTime(),
      r = rows[0];
    if (
      rows.length !== 1 ||
      !r ||
      r.revokedAt ||
      r.restoreEpoch !== this.restoreEpoch ||
      r.issuer !== envelope.issuer ||
      r.subject !== envelope.subject ||
      r.audience !== envelope.audience ||
      r.keyId !== envelope.keyId ||
      (version !== undefined && r.version !== version) ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(r.expiresAt.getTime()) ||
      r.expiresAt.getTime() <= now ||
      envelope.issuedAt > now ||
      envelope.expiresAt <= now ||
      envelope.proof.deadline > r.expiresAt.getTime() ||
      !canonicalProofBytes(r.proof as PayloadProofV1).equals(
        canonicalProofBytes(envelope.proof),
      )
    )
      throw new ForbiddenException({ code: 'PAYLOAD_AUTHORITY_DENIED' });
    this.gate();
    return r;
  }
  async admit(
    input: unknown,
    payload: unknown,
    admittedServiceIssuer: string,
  ): Promise<PayloadEvidence> {
    this.gate();
    let signed: SignedPayloadProof;
    try {
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw Error();
      const e = input as SignedPayloadProof;
      const registration = this.registrations.find(
        (r) =>
          r.issuer === e.issuer &&
          r.subject === e.subject &&
          r.audience === e.audience &&
          r.keyId === e.keyId,
      );
      if (!registration || admittedServiceIssuer !== registration.issuer)
        throw Error();
      signed = authenticatePayloadProof(
        input,
        registration.publicKey,
        registration,
        Date.now(),
      );
      if (signed.proof.payloadCommitment.keyId !== registration.commitmentKeyId)
        throw Error();
      verifyPayloadCommitment(
        signed.proof,
        registration.commitmentKey,
        payload,
      );
    } catch {
      throw new UnauthorizedException({ code: 'PAYLOAD_PROOF_INVALID' });
    }
    const r = await this.database.client
      .$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        const control = await this.control(tx),
          grant = await this.current(tx, signed);
        const counts = await tx.$queryRaw<
          { n: bigint }[]
        >`SELECT (SELECT count(*) FROM "AuthPhase3ProofReplay")+(SELECT count(*) FROM "AuthPhase3PayloadGrant") AS n`;
        if (counts[0].n >= BigInt(control.retainedLimit))
          throw admissionUnavailable();
        await tx.$queryRaw`INSERT INTO "AuthPhase3ProofReplay"(issuer,nonce,"grantId","expiresAt") VALUES(${signed.issuer},${signed.nonce},${grant.id}::uuid,${new Date(signed.expiresAt)})`;
        return grant;
      })
      .catch(() => {
        throw admissionUnavailable();
      });
    // Uncertain admission never produces evidence or authorizes password work.
    const result = Object.freeze({
      grantId: r.id,
      grantVersion: r.version,
      issuer: signed.issuer,
      proof: signed.proof,
    });
    this.evidence.set(result, signed);
    return result;
  }
  async requireCurrent(
    evidence: PayloadEvidence,
    tx: Prisma.TransactionClient,
  ) {
    const signed = this.evidence.get(evidence);
    if (!signed) throw admissionUnavailable();
    await this.current(tx, signed, evidence.grantId, evidence.grantVersion);
  }
  async revalidate(evidence: PayloadEvidence) {
    return this.database.client.$transaction(async (tx) => {
      await lockAdmissionControl(tx);
      await this.requireCurrent(evidence, tx);
    });
  }
}
