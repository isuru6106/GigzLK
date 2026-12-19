import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import {
  canonicalPayloadBytes,
  canonicalProofBytes,
  createPayloadProof,
  authenticatePayloadProof,
  signPayloadProof,
  verifyPayloadCommitment,
  snapshotCanonicalProof,
  type PayloadProofV1,
  type ProofAction,
} from './payload-proof-v1';
import { PayloadAuthorityService } from './payload-authority.service';
import { phase3Config } from './phase3-config';
import { Phase3AuthModule } from './phase3.module';
import type { DatabaseService } from '../database.service';
type Vector = {
  action: ProofAction;
  input: Record<string, string>;
  payloadHex: string;
  proof: PayloadProofV1;
  proofHex: string;
};
const fixture = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../test-fixtures/payload-proof-v1-golden.json'),
    'utf8',
  ),
) as { testKeyHex: string; vectors: Vector[] };
const key = Buffer.from(fixture.testKeyHex, 'hex');
describe('shared canonical payload/proof vectors', () => {
  it.each(fixture.vectors)(
    'matches fixed UTF-8 bytes and commitment for $action',
    (v) => {
      expect(canonicalPayloadBytes(v.action, v.input).toString('hex')).toBe(
        v.payloadHex,
      );
      expect(canonicalProofBytes(v.proof).toString('hex')).toBe(v.proofHex);
      const { payloadCommitment, ...base } = v.proof;
      const generated = createPayloadProof(
        base,
        payloadCommitment.keyId,
        key,
        Object.fromEntries(Object.entries(v.input).reverse()),
      );
      expect(generated).toEqual(v.proof);
      verifyPayloadCommitment(generated, key, v.input);
      expect(() =>
        verifyPayloadCommitment(generated, key, {
          ...v.input,
          [Object.keys(v.input)[0]]: 'changed',
        }),
      ).toThrow();
    },
  );
  it('has exact bytes without trimming/case-folding/Unicode normalization or extra fields', () => {
    const a = { email: 'demo@example.test', password: '?' },
      b = { email: 'demo@example.test', password: 'e\u0301' };
    expect(
      canonicalPayloadBytes('LOGIN', a).equals(
        canonicalPayloadBytes('LOGIN', b),
      ),
    ).toBe(false);
    expect(() =>
      canonicalPayloadBytes('LOGIN', { ...a, accountId: 'forged' }),
    ).toThrow();
    expect(() =>
      canonicalPayloadBytes('LOGIN', { ...a, password: '\ud800' }),
    ).toThrow();
    const getter = Object.defineProperty(
      { email: 'demo@example.test' },
      'password',
      {
        enumerable: true,
        get: () => {
          throw Error('must not execute');
        },
      },
    );
    expect(() => canonicalPayloadBytes('LOGIN', getter)).toThrow();
  });
  it('authenticates registered issuer/key/audience; changed metadata and unsigned snapshots deny', () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
      }),
      now = 1999999980000;
    const r = {
      issuer: 'urn:gigzlk:test:bff',
      subject: 'urn:gigzlk:test:bff',
      audience: 'urn:gigzlk:test:auth',
      keyId: 'proof-v1',
    };
    const signed = signPayloadProof(
      {
        ...r,
        issuedAt: now,
        expiresAt: now + 10000,
        nonce: 'a'.repeat(32),
        proof: fixture.vectors[0].proof,
      },
      privateKey,
    );
    expect(authenticatePayloadProof(signed, publicKey, r, now).proof).toEqual(
      fixture.vectors[0].proof,
    );
    for (const change of [
      { subject: 'forged' },
      { audience: 'marketplace' },
      { keyId: 'other' },
      { nonce: 'b'.repeat(32) },
      { signature: 'bad' },
      { expiresAt: now + 40000 },
    ])
      expect(() =>
        authenticatePayloadProof({ ...signed, ...change }, publicKey, r, now),
      ).toThrow();
    expect(() =>
      authenticatePayloadProof(fixture.vectors[0].proof, publicKey, r, now),
    ).toThrow();
    expect(() =>
      authenticatePayloadProof(
        signed,
        generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey,
        r,
        now,
      ),
    ).toThrow();
    expect(() =>
      authenticatePayloadProof(signed, publicKey, r, now + 10000),
    ).toThrow();
  });
  it('stage/admission shape is part of the commitment and cannot substitute another attempt', () => {
    const p = fixture.vectors[0].proof,
      proof = createPayloadProof(
        {
          ...p,
          stage: 'VERIFICATION',
          admission: {
            namespaceId: 'original-namespace',
            epoch: 'original-auth-epoch',
            attemptComponent: 'original-component',
            attemptId: 'original-attempt',
          },
        },
        p.payloadCommitment.keyId,
        key,
        fixture.vectors[0].input,
      );
    expect(proof.payloadCommitment.digest).not.toBe(p.payloadCommitment.digest);
    expect(() =>
      verifyPayloadCommitment(
        { ...proof, admission: { ...proof.admission!, attemptId: 'changed' } },
        key,
        fixture.vectors[0].input,
      ),
    ).toThrow();
    expect(() =>
      snapshotCanonicalProof({ ...p, stage: 'VERIFICATION' }),
    ).toThrow();
    expect(() =>
      snapshotCanonicalProof({ ...p, contextBinding: 'old-uuid' }),
    ).toThrow();
  });
  it('default/production configuration and missing independent composition cannot activate', () => {
    expect(phase3Config({ NODE_ENV: 'production' }).enabled).toBe(false);
    expect(
      Phase3AuthModule.forRoot(undefined, phase3Config({})).providers,
    ).toBeUndefined();
    for (const env of [
      { NODE_ENV: 'production', AUTH_PHASE3_ENABLED: 'true' },
      { NODE_ENV: 'test', AUTH_PHASE3_ENABLED: 'true' },
      { NODE_ENV: 'test', AUTH_PHASE3_RESET_WORKER_ENABLED: 'true' },
      { AUTH_PHASE3_ENABLED: '1' },
    ])
      expect(() => phase3Config(env)).toThrow();
    const cfg = phase3Config({
      NODE_ENV: 'test',
      AUTH_PHASE3_ENABLED: 'true',
      AUTH_PHASE3_PROFILE: 'LOCAL_REVIEWED_V1',
      AUTH_PHASE3_PUBLIC_ORIGIN: 'https://localhost:18444',
    });
    expect(() => Phase3AuthModule.forRoot(undefined, cfg)).toThrow();
  });
  it('a parsed/equal plain object cannot become current-authority evidence', async () => {
    const service = new PayloadAuthorityService(
      {} as DatabaseService,
      phase3Config({}),
      [],
      '11111111-1111-4111-8111-111111111111',
      () => {},
    );
    await expect(
      service.requireCurrent(
        {
          grantId: 'not-issued',
          grantVersion: 1,
          issuer: 'caller',
          proof: fixture.vectors[0].proof,
        },
        {} as never,
      ),
    ).rejects.toThrow();
  });
});
