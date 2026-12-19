// Single canonical implementation shared by Auth and the server-only BFF.
// No normalization, parsing permission, implicit issuer or browser proof fields.
import {
  createHmac,
  sign,
  verify,
  timingSafeEqual,
  type KeyObject,
} from 'node:crypto';
export const payloadProofVersion = 'GIGZLK_BFF_PAYLOAD_PROOF_V1' as const;
export type ProofAction =
  | 'LOGIN'
  | 'REGISTER'
  | 'VERIFY_EMAIL'
  | 'REQUEST_PASSWORD_RESET'
  | 'CONFIRM_PASSWORD_RESET';
export type PayloadProofV1 = Readonly<{
  version: typeof payloadProofVersion;
  stage: 'PAYLOAD' | 'VERIFICATION';
  callerIssuer: string;
  serviceAudience: string;
  application: 'MARKETPLACE';
  contextBinding: string;
  bffEpoch: string;
  operationId: string;
  action: ProofAction;
  method: 'POST';
  path: string;
  payloadCommitment: Readonly<{
    algorithm: 'HMAC-SHA-256';
    keyId: string;
    digest: string;
  }>;
  deadline: number;
  admission: Readonly<{
    namespaceId: string;
    epoch: string;
    attemptComponent: string;
    attemptId: string;
  }> | null;
}>;
export const proofPaths = Object.freeze({
  LOGIN: '/api/v1/auth/login',
  REGISTER: '/api/v1/auth/register',
  VERIFY_EMAIL: '/api/v1/auth/verify-email',
  REQUEST_PASSWORD_RESET: '/api/v1/auth/password-reset/request',
  CONFIRM_PASSWORD_RESET: '/api/v1/auth/password-reset/confirm',
});
const fields = Object.freeze({
  LOGIN: ['email', 'password'],
  REGISTER: ['email', 'password'],
  VERIFY_EMAIL: ['token'],
  REQUEST_PASSWORD_RESET: ['email'],
  CONFIRM_PASSWORD_RESET: ['token', 'newPassword'],
} as const);
const validString = (v: unknown): v is string =>
  typeof v === 'string' && Buffer.from(v, 'utf8').toString('utf8') === v;
const text = (v: unknown): v is string =>
  validString(v) &&
  v.length > 0 &&
  v.length <= 255 &&
  !/\s/.test(v) &&
  [...v].every((c) => c.charCodeAt(0) >= 33 && c.charCodeAt(0) !== 127);
export const opaqueId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[A-Za-z0-9_-]{43}$/.test(v) &&
  Buffer.from(v, 'base64url').length === 32 &&
  Buffer.from(v, 'base64url').toString('base64url') === v;
function exact(
  v: unknown,
  keys: readonly string[],
): asserts v is Record<string, unknown> {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    Object.keys(v).sort().join() !== [...keys].sort().join() ||
    Object.values(Object.getOwnPropertyDescriptors(v)).some(
      (d) => !('value' in d),
    )
  )
    throw Error('Invalid proof shape');
}
export function canonicalPayloadBytes(
  action: ProofAction,
  input: unknown,
): Buffer {
  if (!Object.hasOwn(fields, action)) throw Error('Invalid proof action');
  const keys = fields[action];
  exact(input, keys);
  if (keys.some((k) => !validString(input[k]) || input[k].length > 4096))
    throw Error('Invalid proof payload');
  // Fixed ordered array, standard JSON escaping, exact codepoints, UTF-8 bytes.
  // Empty values remain exact data; DTO validation is independent and mandatory.
  return Buffer.from(
    JSON.stringify([
      'GIGZLK_PAYLOAD_UTF8_V1',
      action,
      keys.map((k) => [k, input[k]]),
    ]),
    'utf8',
  );
}
export function snapshotCanonicalProof(value: unknown): PayloadProofV1 {
  exact(value, [
    'version',
    'stage',
    'callerIssuer',
    'serviceAudience',
    'application',
    'contextBinding',
    'bffEpoch',
    'operationId',
    'action',
    'method',
    'path',
    'payloadCommitment',
    'deadline',
    'admission',
  ]);
  if (
    value.version !== payloadProofVersion ||
    !['PAYLOAD', 'VERIFICATION'].includes(String(value.stage)) ||
    !text(value.callerIssuer) ||
    !text(value.serviceAudience) ||
    ['MARKETPLACE', 'marketplace', 'ADMIN', 'admin'].includes(
      value.serviceAudience,
    ) ||
    value.application !== 'MARKETPLACE' ||
    !opaqueId(value.contextBinding) ||
    !opaqueId(value.bffEpoch) ||
    !text(value.operationId) ||
    !Object.hasOwn(proofPaths, String(value.action)) ||
    value.method !== 'POST' ||
    value.path !== proofPaths[value.action as ProofAction] ||
    !Number.isSafeInteger(value.deadline) ||
    (value.deadline as number) < 1
  )
    throw Error('Invalid proof binding');
  exact(value.payloadCommitment, ['algorithm', 'keyId', 'digest']);
  if (
    value.payloadCommitment.algorithm !== 'HMAC-SHA-256' ||
    !text(value.payloadCommitment.keyId) ||
    typeof value.payloadCommitment.digest !== 'string' ||
    !/^[0-9a-f]{64}$/.test(value.payloadCommitment.digest)
  )
    throw Error('Invalid proof commitment');
  if (value.stage === 'VERIFICATION') {
    exact(value.admission, [
      'namespaceId',
      'epoch',
      'attemptComponent',
      'attemptId',
    ]);
    if (
      value.action !== 'LOGIN' ||
      Object.values(value.admission).some((v) => !text(v))
    )
      throw Error('Invalid admission association');
  } else if (value.admission !== null)
    throw Error('Invalid admission association');
  return Object.freeze({
    ...value,
    payloadCommitment: Object.freeze({ ...value.payloadCommitment }),
    admission:
      value.admission === null ? null : Object.freeze({ ...value.admission }),
  }) as PayloadProofV1;
}
function frame(p: PayloadProofV1, includeDigest = true) {
  return [
    p.version,
    p.stage,
    p.callerIssuer,
    p.serviceAudience,
    p.application,
    p.contextBinding,
    p.bffEpoch,
    p.operationId,
    p.action,
    p.method,
    p.path,
    [
      p.payloadCommitment.algorithm,
      p.payloadCommitment.keyId,
      includeDigest ? p.payloadCommitment.digest : null,
    ],
    p.deadline,
    p.admission === null
      ? null
      : [
          p.admission.namespaceId,
          p.admission.epoch,
          p.admission.attemptComponent,
          p.admission.attemptId,
        ],
  ];
}
export function canonicalProofBytes(proof: PayloadProofV1) {
  return Buffer.from(
    JSON.stringify([
      'GIGZLK_PROOF_UTF8_V1',
      frame(snapshotCanonicalProof(proof)),
    ]),
    'utf8',
  );
}
function commitment(proof: PayloadProofV1, key: Buffer, payload: unknown) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw Error('Proof commitment key unavailable');
  return createHmac('sha256', key)
    .update('gigzlk.payload.authorization.v1')
    .update(Buffer.from([0]))
    .update(JSON.stringify(frame(proof, false)), 'utf8')
    .update(Buffer.from([0]))
    .update(canonicalPayloadBytes(proof.action, payload))
    .digest('hex');
}
export function createPayloadProof(
  base: Omit<PayloadProofV1, 'payloadCommitment'>,
  keyId: string,
  key: Buffer,
  payload: unknown,
) {
  const draft = snapshotCanonicalProof({
    ...base,
    payloadCommitment: {
      algorithm: 'HMAC-SHA-256',
      keyId,
      digest: '0'.repeat(64),
    },
  });
  return snapshotCanonicalProof({
    ...draft,
    payloadCommitment: {
      ...draft.payloadCommitment,
      digest: commitment(draft, key, payload),
    },
  });
}
export function verifyPayloadCommitment(
  proof: PayloadProofV1,
  key: Buffer,
  payload: unknown,
) {
  const expected = Buffer.from(commitment(proof, key, payload), 'hex'),
    actual = Buffer.from(proof.payloadCommitment.digest, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw Error('Payload proof invalid');
}
export type SignedPayloadProof = Readonly<{
  version: 'GIGZLK_SIGNED_PAYLOAD_V1';
  issuer: string;
  subject: string;
  audience: string;
  keyId: string;
  issuedAt: number;
  expiresAt: number;
  nonce: string;
  proof: PayloadProofV1;
  signature: string;
}>;
function signedBytes(e: Omit<SignedPayloadProof, 'signature'>) {
  return Buffer.from(
    JSON.stringify([
      e.version,
      e.issuer,
      e.subject,
      e.audience,
      e.keyId,
      e.issuedAt,
      e.expiresAt,
      e.nonce,
      frame(e.proof),
    ]),
    'utf8',
  );
}
function rsa(key: KeyObject, type: 'public' | 'private') {
  if (
    key.type !== type ||
    key.asymmetricKeyType !== 'rsa' ||
    (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  )
    throw Error('Unregistered proof key');
}
export function signPayloadProof(
  input: Omit<SignedPayloadProof, 'version' | 'signature'>,
  key: KeyObject,
): SignedPayloadProof {
  rsa(key, 'private');
  const base = {
    ...input,
    version: 'GIGZLK_SIGNED_PAYLOAD_V1' as const,
    proof: snapshotCanonicalProof(input.proof),
  };
  return Object.freeze({
    ...base,
    signature: sign('sha256', signedBytes(base), key).toString('base64url'),
  });
}
export function authenticatePayloadProof(
  input: unknown,
  key: KeyObject,
  registration: Readonly<{
    issuer: string;
    subject: string;
    audience: string;
    keyId: string;
  }>,
  now: number,
): SignedPayloadProof {
  exact(input, [
    'version',
    'issuer',
    'subject',
    'audience',
    'keyId',
    'issuedAt',
    'expiresAt',
    'nonce',
    'proof',
    'signature',
  ]);
  rsa(key, 'public');
  if (
    input.version !== 'GIGZLK_SIGNED_PAYLOAD_V1' ||
    input.issuer !== registration.issuer ||
    input.subject !== registration.subject ||
    input.audience !== registration.audience ||
    input.keyId !== registration.keyId ||
    !Number.isSafeInteger(now) ||
    !Number.isSafeInteger(input.issuedAt) ||
    !Number.isSafeInteger(input.expiresAt) ||
    (input.issuedAt as number) > now ||
    (input.expiresAt as number) <= now ||
    (input.expiresAt as number) - (input.issuedAt as number) > 30000 ||
    (input.expiresAt as number) <= (input.issuedAt as number) ||
    typeof input.nonce !== 'string' ||
    !/^[0-9a-f]{32}$/.test(input.nonce) ||
    typeof input.signature !== 'string' ||
    input.signature.length > 1024 ||
    !/^[A-Za-z0-9_-]+$/.test(input.signature)
  )
    throw Error('Payload authorization invalid');
  const proof = snapshotCanonicalProof(input.proof);
  const e = Object.freeze({ ...input, proof }) as SignedPayloadProof;
  if (
    e.issuer !== proof.callerIssuer ||
    e.audience !== proof.serviceAudience ||
    e.expiresAt > proof.deadline ||
    !verify(
      'sha256',
      signedBytes(e),
      key,
      Buffer.from(e.signature, 'base64url'),
    )
  )
    throw Error('Payload authorization invalid');
  return e;
}
