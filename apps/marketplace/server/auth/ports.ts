import 'server-only';

// Candidate server-only ports. No accepting authority, persistence or wire
// adapter is implemented. These types do not approve a delivery protocol.
// Binding starts from an already-admitted, independently authorised attempt.
// New admission/bootstrap is NOT implemented by these ports. An accepting
// adapter must not manufacture an attempt or admit one before durable BFF
// operation reservation; a reviewed pre-admission interface is still needed.
export type Binding = Readonly<{
  callerIssuer: string;
  serviceAudience: string;
  application: 'MARKETPLACE';
  contextBinding: string;
  operationId: string;
  attemptId: string;
  epoch: string;
  generation: number;
}>;
export type Grant = Readonly<{
  binding: Binding;
  kind: 'ANONYMOUS' | 'AUTHENTICATED' | 'RECOVERY';
  authenticatedContextId?: string;
}>;
export type Credentials = Readonly<{ email: string; password: string }>;
export type Action = 'LOGIN' | 'SESSION' | 'LOGOUT' | 'HISTORY';
export type Claim = Readonly<{ binding: Binding; jobId: string; fence: number }>;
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
  // Independently validates browser continuity, exact context/action grants,
  // persisted associations and current permission. Identifiers are not proof.
  authorize(request: Request, action: Action): Promise<Grant>;
  // Must validate CSRF against THIS resolved original context/action, not an
  // independently re-resolved anonymous identifier.
  requireCsrf(request: Request, action: 'LOGIN' | 'LOGOUT', grant: Grant): Promise<void>;
  requirePayloadBinding(grant: Grant, credentials: Credentials): Promise<void>;
  // Separate worker grant: issuer/resource/action/freshness/revocation. Must
  // remain independently verifiable after user credentials are deleted.
  requireRecovery(claim: Claim): Promise<void>;
}
export interface CustodyStore {
  // MUST atomically reserve immutable original binding + unresolved recovery
  // intent before dispatch, even if its commit acknowledgement is lost.
  // Only the first reservation wins; never retain credential payloads.
  reserve(binding: Binding): Promise<'RESERVED' | 'DUPLICATE' | 'FENCED'>;
  // MUST check epoch/generation/fence/expiry and use reviewed authenticated
  // encryption/runtime keys. Fresh authenticated context only; no anonymous
  // alias. Unknown commit returns UNCERTAIN. No implementation provided.
  activate(binding: Binding, access: Access): Promise<'COMMITTED' | 'FENCED' | 'UNCERTAIN'>;
  select(grant: Grant): Promise<Selection | null>;
  // Atomic disable + fencing + conditional ciphertext deletion + durable job.
  // Must be idempotent on the original binding; never recreate missing records.
  disable(grant: Grant): Promise<'COMMITTED' | 'UNCERTAIN'>;
  claim(binding: Binding): Promise<Claim | null>;
  isCurrentClaim(claim: Claim): Promise<boolean>;
  // Conditional completion only. False/throw means unresolved, never success.
  complete(claim: Claim): Promise<boolean>;
}
export interface AuthPort {
  // Future adapter must validate service assertion audience independently of
  // application audience, signature/issuer/token binding and exact original
  // admission/payload authority. No network adapter or endpoint invented here.
  login(binding: Binding, credentials: Credentials): Promise<Access | 'INVALID_CREDENTIALS'>;
  current(binding: Binding, accessToken: string): Promise<{
    audience: 'marketplace'; sessionId: string; status: 'ACTIVE' | 'INVALID';
  }>;
  lookup(binding: Binding): Promise<Outcome>;
  cancel(binding: Binding): Promise<{ attemptId: string; status: 'AUTH_ATTEMPT_CANCELLED' }>;
}
export interface Dependencies {
  authority: Authority;
  store: CustodyStore;
  auth: AuthPort;
  now(): number;
  callerIssuer: string;
  serviceAudience: string;
}
