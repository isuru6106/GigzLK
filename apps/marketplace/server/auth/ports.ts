import 'server-only';

// PROPOSED joint-review sequence only. All production ports still deny.
// BFF coordination fields never stand in for Auth admission identifiers.
export type PreAdmissionBinding = Readonly<{
  callerIssuer: string;
  serviceAudience: string;
  application: 'MARKETPLACE';
  contextBinding: string;
  operationId: string;
  bffEpoch: string;
  selectionGeneration: number;
  operationFence: number;
}>;
export type AuthNamespace = Readonly<{ namespaceId: string; epoch: string }>;
export type AdmissionBinding = PreAdmissionBinding & Readonly<{
  admission: AuthNamespace & Readonly<{ attemptComponent: string }>;
}>;
// Non-secret persisted original association. verificationClaim is NOT metadata.
export type Binding = PreAdmissionBinding & Readonly<{
  admission: AuthNamespace & Readonly<{ attemptComponent: string; attemptId: string }>;
}>;
export type Grant =
  | Readonly<{ binding: PreAdmissionBinding; kind: 'ANONYMOUS' }>
  | Readonly<{ binding: Binding; kind: 'AUTHENTICATED'; authenticatedContextId: string }>
  | Readonly<{ binding: Binding; kind: 'RECOVERY' }>;
export type Credentials = Readonly<{ email: string; password: string }>;
export type Action = 'LOGIN' | 'SESSION' | 'LOGOUT' | 'HISTORY';
export type RecoveryAction = 'READ_LOGIN_OUTCOME' | 'CANCEL_LOGIN' | 'CANCEL_ADMISSION';
// Exact non-secret domain scope echoed by AuthAdmissionFenceService.cancel.
// This is not approval of a private HTTP wire or worker proof representation.
export type AdmissionCancellationScope = Readonly<{
  callerIssuer: string;
  audience: 'MARKETPLACE';
  contextBinding: string;
  namespaceId: string;
  epoch: string;
  attemptComponent: string;
}>;
export type AdmissionCancellation = AdmissionCancellationScope & Readonly<{
  status: 'AUTH_ADMISSION_CANCELLED';
}>;
export type Claim = Readonly<{
  binding: PreAdmissionBinding | AdmissionBinding | Binding;
  jobId: string;
  fence: number;
}>;
export type Access = Readonly<{
  binding: Binding;
  audience: 'marketplace';
  sessionId: string;
  accessToken: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
}>;
export type Selection = Access & Readonly<{ authenticatedContextId: string }>;
export type Outcome = Readonly<{
  attemptId: string;
  attemptState: 'ADMITTED' | 'COMMITTED' | 'CANCELLED' | 'REJECTED' | 'EXPIRED';
  session: Readonly<{ sessionId: string; validity: 'VALID' | 'INVALID' }> | null;
}>;
export interface Authority {
  // Validate original context/action, persisted associations and current grants;
  // LOGIN resolution must not admit an Auth attempt or mutate Auth state.
  authorize(request: Request, action: Action): Promise<Grant>;
  // Validate CSRF against THIS resolved original context/action, never an
  // independently re-resolved anonymous identifier.
  requireCsrf(request: Request, action: 'LOGIN' | 'LOGOUT', grant: Grant): Promise<void>;
  requirePayloadBinding(grant: Grant, credentials: Credentials): Promise<void>;
  // Separate proof for the persisted admitted association and exact payload.
  // Neither a snapshot nor spending a verification claim supplies this proof.
  requireVerificationBinding(binding: Binding, credentials: Credentials): Promise<void>;
  requireHistoricalDisclosure(grant: Grant): Promise<void>;
  // Independent worker identity + issuer, action/resource, freshness and
  // revocation must remain verifiable after user credentials are deleted.
  requireRecovery(claim: Claim, action: RecoveryAction): Promise<void>;
}
export interface CustodyStore {
  // Atomically persist the original BFF operation + unresolved recovery intent
  // BEFORE any Auth namespace/admission request; never persist payload/secrets.
  reserve(binding: PreAdmissionBinding): Promise<'RESERVED' | 'DUPLICATE' | 'FENCED'>;
  // Persist namespace/epoch/original component before requesting admission.
  // Conditional on the same live BFF operation/fence; never replace identifiers.
  prepareAdmission(binding: AdmissionBinding): Promise<'COMMITTED' | 'FENCED' | 'UNCERTAIN'>;
  // Persist returned attempt association BEFORE verification. No secret input.
  associateAttempt(binding: Binding): Promise<'COMMITTED' | 'FENCED' | 'UNCERTAIN'>;
  // Reviewed encryption/keys, fresh authenticated context, read-time expiry
  // and conditional epoch/generation/fence checks are required, not implemented.
  activate(binding: Binding, access: Access): Promise<'COMMITTED' | 'FENCED' | 'UNCERTAIN'>;
  select(grant: Grant): Promise<Selection | null>;
  // Atomic disable/fence + conditional ciphertext deletion + durable job.
  // Idempotent on the original association; never recreate missing records.
  disable(grant: Grant): Promise<'COMMITTED' | 'UNCERTAIN'>;
  claim(binding: Binding): Promise<Claim | null>;
  isCurrentClaim(claim: Claim): Promise<boolean>;
  // Authoritative proof that exact local operation is durably fenced/disabled,
  // required ciphertext deletion and reconciliation intent committed. Never
  // infer this from an Auth fence or manufacture a local transition here.
  isDisabledForRecovery(claim: Claim): Promise<boolean>;
  // Conditional completion rechecks the same local disabling/fence and current
  // lease/binding; false/throw stays unresolved. Never recreate missing work.
  // Reconciliation cannot install credentials or reactivate contexts.
  complete(claim: Claim): Promise<boolean>;
}
// These are server-domain adapter results, NOT implemented HTTP schemas.
// No internal Date serialization is agreed or introduced by these types.
export type AdmissionAuthorization = Readonly<{ binding: AdmissionBinding; authorization: string }>;
export type Consumption =
  | Readonly<{ status: 'ADMITTED'; binding: Binding; verificationClaim: string }>
  | Readonly<{ status: 'EXISTING'; binding: Binding }>;
export interface AuthPort {
  // Future transports must independently validate service assertion audience,
  // identity/permission and exact original context/payload authority; identifiers
  // are not proof. Validate token signature/issuer/session binding for access.
  // No HTTP route, assertion signer or credential-bearing transport is provided.
  namespace(binding: PreAdmissionBinding): Promise<AuthNamespace>;
  reserveAdmission(binding: AdmissionBinding): Promise<AdmissionAuthorization>;
  consumeAdmission(binding: AdmissionBinding, authorization: string): Promise<Consumption>;
  // namespaceId, epoch, attemptComponent and attemptId are in Binding.admission;
  // verificationClaim is transient and passed separately, never to the store.
  login(binding: Binding, verificationClaim: string, credentials: Credentials): Promise<Access | 'INVALID_CREDENTIALS'>;
  current(binding: Binding, accessToken: string): Promise<{
    audience: 'marketplace'; sessionId: string; status: 'ACTIVE' | 'INVALID';
  }>;
  lookup(binding: Binding): Promise<Outcome>;
  cancel(binding: Binding): Promise<{ attemptId: string; status: 'AUTH_ATTEMPT_CANCELLED' }>;
  // Existing isolated Auth fence primitive only; transport and accepting grants
  // remain absent. Must independently authenticate worker and exact old scope.
  cancelAdmission(binding: AdmissionBinding): Promise<AdmissionCancellation>;
}
export interface Dependencies {
  authority: Authority;
  store: CustodyStore;
  auth: AuthPort;
  now(): number;
  newAttemptComponent(): string;
  callerIssuer: string;
  serviceAudience: string;
}
