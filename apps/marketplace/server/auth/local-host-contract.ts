import type {MarketplaceProfileFactsPort} from './marketplace-profile-facts.ts';
import "server-only";
import type { Pool } from "pg";
import type {
  AdmissionBinding,
  AuthNamespace,
  PreAdmissionBinding,
  Binding,
  Credentials,
} from "./ports.ts";
import type { AccountAction } from "./account-http.ts";
import type { Phase3ProofIssuer } from "./phase3-proof.ts";
import type { BffDependencies } from "../../../../packages/bff/http.ts";
import type { LearningReadOptions } from "../upstreams/learning-read-business.ts";
import type {DashboardRecordsOptions} from '../upstreams/dashboard-records.ts';
import type {AccountViewOptions} from '../upstreams/account-views.ts';
// Receiving methods are the native #354 createPhase3AuthPorts object; no public
// HTTP aliases or browser-supplied identities/keys. Dates remain internal Dates.
export interface LocalAuthReceivers {
  register(
    assertion: string,
    envelope: unknown,
    input: Credentials,
  ): Promise<{ status: "PENDING_VERIFICATION"; id: string }>;
  verifyEmail(
    assertion: string,
    envelope: unknown,
    input: { token: string },
  ): Promise<{ status: "VERIFIED" }>;
  confirmReset(
    assertion: string,
    envelope: unknown,
    input: { token: string; newPassword: string },
  ): Promise<{ status: "PASSWORD_RESET_COMPLETE"; resetAt: Date }>;
  requestReset(
    assertion: string,
    envelope: unknown,
    input: { email: string },
    ingress: unknown,
    signal: AbortSignal,
  ): Promise<{ status: "RESET_REQUEST_ACCEPTED" | "IP_RATE_LIMITED" }>;
  login(
    assertion: string,
    envelope: unknown,
    input: {
      callerIssuer: string;
      audience: "MARKETPLACE";
      contextBinding: string;
      namespaceId: string;
      attemptComponent: string;
      attemptId: string;
      verificationClaim: string;
    },
    credentials: Credentials,
  ): Promise<{
    audience: "marketplace";
    sessionId: string;
    accessToken: string;
    accessExpiresAt: Date;
    sessionExpiresAt: Date;
  }>;
  session(
    assertion: string,
    accessToken: string,
  ): Promise<{
    status: "ACTIVE";
    audience: "marketplace";
    accountId: string;
    sessionId: string;
    sessionExpiresAt: Date;
  }>;
}
export interface LocalAdmissionReceivers {
  // Bind existing namespace/reservation/consumption services behind independent
  // service assertion admission and current caller/payload permission. No retry.
  namespace(binding: PreAdmissionBinding): Promise<AuthNamespace>;
  reserve(binding: AdmissionBinding): Promise<{ authorization: string }>;
  consume(
    binding: AdmissionBinding,
    authorization: string,
  ): Promise<
    | { status: "ADMITTED"; attemptId: string; verificationClaim: string }
    | { status: "EXISTING"; attemptId: string }
  >;
  requirePayload(
    binding: PreAdmissionBinding,
    envelope: unknown,
    payload: Credentials,
  ): Promise<void>;
}
export interface LocalRestoreSource {
  // Supply #354 LocalRestoreControl with its independently protected FILE/key/pins,
  // registered for the BFF control audience. Never synthesize from DB control rows.
  readonly epoch: string;
  assertRestoreCurrent(epoch: string): void;
  read(): Readonly<{
    version: "GIGZLK_LOCAL_AUTH_CONTROL_V1";
    audience: string;
    epoch: string;
    enabled: boolean;
    issuedAt: number;
    expiresAt: number;
  }>;
}
export type LocalBrowserContext = Readonly<{
  contextId: string;
  epoch: string;
  parentOperationId?: string;
}>;
export type LocalHostOptions = Readonly<{
  pool: Pool;
  schema: string;
  role: string;
  restore: LocalRestoreSource;
  restoreAudience: string;
  custodyKeyId: string;
  custodyKey: Buffer;
  proofs: Phase3ProofIssuer;
  callerIssuer: string;
  serviceAudience: string;
  chatServiceId: string;
  receivers: LocalAuthReceivers;
  admission: LocalAdmissionReceivers;
  assertion(): Promise<string>;
  requireReceiver(action: AccountAction | "LOGIN" | "SESSION"): Promise<void>;
  ingress(request: Request): Promise<unknown>; // Verified trusted ingress IP evidence.
  business?(): Promise<BffDependencies>;
  learning?: LearningReadOptions;
  profileFacts?: MarketplaceProfileFactsPort;
  dashboardRecords?: DashboardRecordsOptions;
  accountViews?: AccountViewOptions;
  settlementMarginMs: number;
}>;
export type LocalSelected = Readonly<{
  binding: Binding;
  authenticatedContextId: string;
  authenticatedEpoch: string;
  accessToken: string;
  sessionId: string;
  accessExpiresAt: number;
  sessionExpiresAt: number;
  operationId: string;
}>;
