import 'server-only';
import type { PreAdmissionBinding, Binding } from './ports.ts';
// Server-only unsigned contract. Parsing is NOT proof verification or permission.
export type PayloadProofV1 = Readonly<{
  version: 'GIGZLK_BFF_PAYLOAD_PROOF_V1';
  stage: 'PAYLOAD' | 'VERIFICATION';
  callerIssuer: string;
  serviceAudience: string;
  application: 'MARKETPLACE';
  contextBinding: string;
  bffEpoch: string;
  operationId: string;
  action: 'LOGIN' | 'REGISTER' | 'VERIFY_EMAIL' | 'REQUEST_PASSWORD_RESET' | 'CONFIRM_PASSWORD_RESET';
  method: 'POST';
  path: string;
  payloadCommitment: Readonly<{ algorithm: 'HMAC-SHA-256'; keyId: string; digest: string }>;
  deadline: number; // UTC epoch milliseconds, separate from monotonic work budget.
  admission: Binding['admission'] | null; // null before admission, exact original association for verification.
}>;
const paths = Object.freeze({ LOGIN:'/api/v1/auth/login', REGISTER:'/api/v1/auth/register', VERIFY_EMAIL:'/api/v1/auth/verify-email', REQUEST_PASSWORD_RESET:'/api/v1/auth/password-reset/request', CONFIRM_PASSWORD_RESET:'/api/v1/auth/password-reset/confirm' });
function exact(value: unknown, fields: string[]): value is Record<string,unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value,key));
}
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\s\x00-\x1f\x7f]/.test(value) && value.isWellFormed();
export const payloadProofVersion = 'GIGZLK_BFF_PAYLOAD_PROOF_V1' as const;
export function snapshotPayloadProof(value: unknown, binding: PreAdmissionBinding | Binding, expected: Readonly<{stage:PayloadProofV1['stage'];action:PayloadProofV1['action'];deadline:number}>, now: number): PayloadProofV1 {
  if (!exact(value,['version','stage','callerIssuer','serviceAudience','application','contextBinding','bffEpoch','operationId','action','method','path','payloadCommitment','deadline','admission'])) throw Error('Invalid proof');
  if (!Object.hasOwn(paths,expected.action) || !['PAYLOAD','VERIFICATION'].includes(expected.stage) || binding.application !== 'MARKETPLACE' || value.version !== 'GIGZLK_BFF_PAYLOAD_PROOF_V1' || value.stage !== expected.stage || value.action !== expected.action || value.method !== 'POST' || value.path !== paths[expected.action] || value.application !== 'MARKETPLACE' ||
      !Number.isSafeInteger(now) || !Number.isSafeInteger(value.deadline) || value.deadline !== expected.deadline || (value.deadline as number) <= now ||
      !['callerIssuer','serviceAudience','contextBinding','bffEpoch','operationId'].every(key => text(value[key]) && value[key] === binding[key as keyof PreAdmissionBinding]) ||
      !exact(value.payloadCommitment,['algorithm','keyId','digest']) || value.payloadCommitment.algorithm !== 'HMAC-SHA-256' || !text(value.payloadCommitment.keyId) || typeof value.payloadCommitment.digest !== 'string' || !/^[0-9a-f]{64}$/.test(value.payloadCommitment.digest)) throw Error('Invalid proof');
  if (value.stage === 'VERIFICATION') {
    if (value.action !== 'LOGIN' || !('admission' in binding) || !exact(value.admission,['namespaceId','epoch','attemptComponent','attemptId']) ||
        !Object.entries(binding.admission).every(([key,entry]) => text(entry) && (value.admission as Record<string,unknown>)[key] === entry)) throw Error('Invalid verification association');
  } else if (value.admission !== null) throw Error('Unexpected admission association');
  return Object.freeze({...value,payloadCommitment:Object.freeze({...value.payloadCommitment}),admission:value.admission === null ? null : Object.freeze({...value.admission as Binding['admission']})}) as PayloadProofV1;
}
