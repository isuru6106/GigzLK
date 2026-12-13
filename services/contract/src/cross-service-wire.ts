import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { Pool } from "pg";
import {
  ContractAssertionVerifier,
  type TrustedOperationsService,
} from "./operations-assignment-authority";
export type HttpAction =
  | "ACCEPTED_OFFER_HANDOFF"
  | "REPLACEMENT_CONTRACT_HANDOFF"
  | "READ_COMPLETION_EVIDENCE"
  | "READ_ASSIGNMENT_MEMBERSHIP"
  | "READ_HANDOFF_RESULT";
export const HTTP_PATHS = Object.freeze({
  accepted: "/internal/contracts/handoff/accepted-offer",
  replacement: "/internal/contracts/handoff/replacement",
  results: "/internal/contracts/handoff/results/",
});
export const uuid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
export const rev = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 2147483647;
export type HandoffBinding = Readonly<{
  offerId: string;
  offerRevision: number;
  contractRevision: number;
}>;
export function handoffBinding(v: unknown): HandoffBinding {
  const b = v as HandoffBinding;
  if (
    !b ||
    Object.keys(b).sort().join() !== "contractRevision,offerId,offerRevision" ||
    !uuid(b.offerId) ||
    !rev(b.offerRevision) ||
    !rev(b.contractRevision)
  )
    throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
  return Object.freeze({ ...b });
}
export function exactPath(action: HttpAction, resource: string): string {
  switch (action) {
    case "ACCEPTED_OFFER_HANDOFF":
      return HTTP_PATHS.accepted;
    case "REPLACEMENT_CONTRACT_HANDOFF":
      return HTTP_PATHS.replacement;
    case "READ_HANDOFF_RESULT":
      return HTTP_PATHS.results + resource;
    case "READ_COMPLETION_EVIDENCE":
      return (
        "/internal/contracts/assignments/" + resource + "/completion-evidence"
      );
    case "READ_ASSIGNMENT_MEMBERSHIP":
      return "/internal/contracts/assignments/" + resource + "/membership";
  }
}
export type HttpGrantEvidence = Readonly<{
  grantId: string;
  keyId: string;
  assertionId: string;
  grantVersion: number;
  grantIssuer: string;
  callerIssuer: string;
  callerSubject: string;
  audience: string;
  action: HttpAction;
  resource: string;
  issuedAtMs: number;
  expiresAtMs: number;
}>;
export interface HttpGrant extends HttpGrantEvidence {
  membershipFields?: readonly (
    "eligible" | "participantAccountIds" | "recipientAccountIds"
  )[];
  check(
    phase: "ADMIT" | "MUTATION" | "DISCLOSURE",
    evidence: HttpGrantEvidence,
  ): void;
}
export interface ContractHttpGrantAuthority {
  // Independently verifies current registration/version, caller/resource/delegation and restore fence.
  // No accepting implementation is supplied. Registry/key possession alone is insufficient.
  resolve(
    identity: Readonly<{
      issuer: string;
      subject: string;
      audience: string;
      issuedAt: number;
      expiresAt: number;
      keyId: string;
      assertionId: string;
    }>,
    action: HttpAction,
    resource: string,
  ): Promise<HttpGrant>;
}
export class DeniedContractHttpGrants implements ContractHttpGrantAuthority {
  async resolve(): Promise<HttpGrant> {
    throw new ServiceUnavailableException({
      code: "CONTRACT_AUTHORITY_UNAVAILABLE",
    });
  }
}
export type HttpAdmission = Readonly<{
  issuer: string;
  subject: string;
  audience: string;
  action: HttpAction;
  resource: string;
  membershipFields?: readonly string[];
  check: (phase: "ADMIT" | "MUTATION" | "DISCLOSURE") => void;
}>;
export type Consumer =
  | "MARKETPLACE"
  | "OPERATIONS"
  | "PAYMENT"
  | "REVIEWS"
  | "CHAT"
  | "NOTIFICATION"
  | "DISPUTE"
  | "LEARNING"
  | "CREW";
const roleActions: Record<Consumer, readonly HttpAction[]> = {
  MARKETPLACE: ["ACCEPTED_OFFER_HANDOFF", "READ_HANDOFF_RESULT"],
  OPERATIONS: ["REPLACEMENT_CONTRACT_HANDOFF", "READ_HANDOFF_RESULT"],
  PAYMENT: ["READ_COMPLETION_EVIDENCE"],
  REVIEWS: ["READ_COMPLETION_EVIDENCE"],
  CHAT: ["READ_ASSIGNMENT_MEMBERSHIP"],
  NOTIFICATION: ["READ_ASSIGNMENT_MEMBERSHIP"],
  DISPUTE: ["READ_ASSIGNMENT_MEMBERSHIP"],
  LEARNING: ["READ_ASSIGNMENT_MEMBERSHIP"],
  CREW: ["READ_ASSIGNMENT_MEMBERSHIP"],
};
export type HttpRegistration = Readonly<{
  consumer: Consumer;
  identity: TrustedOperationsService;
  actions: readonly HttpAction[];
}>;
export class ContractHttpAdmission {
  private readonly registrations: readonly {
    verifier: ContractAssertionVerifier;
    actions: readonly HttpAction[];
  }[];
  private readonly resolve: ContractHttpGrantAuthority["resolve"];
  constructor(
    pool: Pool,
    registrations: readonly HttpRegistration[],
    grants: ContractHttpGrantAuthority = new DeniedContractHttpGrants(),
    receiverAudience?: string,
  ) {
    if (
      !receiverAudience ||
      receiverAudience.trim() !== receiverAudience ||
      receiverAudience.length > 255 ||
      registrations.some((r) => r.identity.audience !== receiverAudience)
    )
      throw Error("Exact receiving Contract audience required");
    if (
      !registrations.length ||
      registrations.length > 8 ||
      new Set(registrations.map((r) => r.identity.issuer)).size !==
        registrations.length
    )
      throw Error("Exact Contract registrations required");
    for (const r of registrations)
      if (
        !roleActions[r.consumer] ||
        !r.actions.length ||
        new Set(r.actions).size !== r.actions.length ||
        r.actions.some((a) => !roleActions[r.consumer].includes(a))
      )
        throw Error("Cross-consumer scope denied");
    const owners = new Map<string, string>();
    for (const r of registrations)
      for (const key of r.identity.keys.values()) {
        const fingerprint = key
          .export({ format: "der", type: "spki" })
          .toString("base64");
        const prior = owners.get(fingerprint);
        if (prior && prior !== r.identity.issuer)
          throw Error("Independent caller keys required");
        owners.set(fingerprint, r.identity.issuer);
      }
    this.registrations = Object.freeze(
      registrations.map((r) => ({
        verifier: new ContractAssertionVerifier(pool, r.identity),
        actions: Object.freeze([...r.actions]),
      })),
    );
    this.resolve = grants.resolve.bind(grants);
  }
  async admit(
    request: IncomingMessage,
    action: HttpAction,
    resource: string,
  ): Promise<HttpAdmission> {
    if (!uuid(resource))
      throw new BadRequestException({ code: "CONTRACT_REQUEST_INVALID" });
    if (
      request.method !== (action.endsWith("HANDOFF") ? "POST" : "GET") ||
      request.url !== exactPath(action, resource)
    )
      throw new ForbiddenException({ code: "SERVICE_ACCESS_DENIED" });
    const copy = Object.freeze({
      method: request.method,
      url: request.url,
      rawHeaders: Object.freeze([...request.rawHeaders]),
    });
    for (const r of this.registrations) {
      let identity;
      try {
        identity = await r.verifier.admit(copy);
      } catch (e) {
        if (
          e &&
          typeof e === "object" &&
          "getStatus" in e &&
          (e as { getStatus: () => number }).getStatus() === 401
        )
          continue;
        throw e;
      }
      if (!r.actions.includes(action))
        throw new ForbiddenException({ code: "SERVICE_ACCESS_DENIED" });
      const grant = await this.resolve(identity, action, resource),
        checkLocal = grant.check.bind(grant);
      const evidence = Object.freeze({
        grantId: grant.grantId,
        keyId: grant.keyId,
        assertionId: grant.assertionId,
        grantVersion: grant.grantVersion,
        grantIssuer: grant.grantIssuer,
        callerIssuer: grant.callerIssuer,
        callerSubject: grant.callerSubject,
        audience: grant.audience,
        action: grant.action,
        resource: grant.resource,
        issuedAtMs: grant.issuedAtMs,
        expiresAtMs: grant.expiresAtMs,
      });
      if (
        !uuid(evidence.grantId) ||
        evidence.keyId !== identity.keyId ||
        evidence.assertionId !== identity.assertionId ||
        !rev(evidence.grantVersion) ||
        typeof evidence.grantIssuer !== "string" ||
        !evidence.grantIssuer ||
        evidence.grantIssuer.length > 255 ||
        evidence.callerIssuer !== identity.issuer ||
        evidence.callerSubject !== identity.subject ||
        evidence.audience !== identity.audience ||
        evidence.action !== action ||
        evidence.resource !== resource ||
        !Number.isSafeInteger(evidence.issuedAtMs) ||
        !Number.isSafeInteger(evidence.expiresAtMs) ||
        evidence.issuedAtMs > evidence.expiresAtMs ||
        evidence.issuedAtMs < identity.issuedAt * 1000 - 5000 ||
        evidence.expiresAtMs > identity.expiresAt * 1000
      )
        throw new ServiceUnavailableException({
          code: "CONTRACT_AUTHORITY_UNAVAILABLE",
        });
      const check = (phase: "ADMIT" | "MUTATION" | "DISCLOSURE") => {
        if (
          Date.now() >=
            Math.min(identity.expiresAt * 1000, evidence.expiresAtMs) ||
          Date.now() < evidence.issuedAtMs
        )
          throw new ForbiddenException({ code: "SERVICE_ACCESS_DENIED" });
        const result: unknown = checkLocal(phase, evidence);
        if (result !== undefined) {
          if (typeof (result as { then?: unknown })?.then === "function")
            void Promise.resolve(result).catch(() => {});
          throw new ServiceUnavailableException({
            code: "CONTRACT_AUTHORITY_UNAVAILABLE",
          });
        }
      };
      check("ADMIT");
      return Object.freeze({
        issuer: identity.issuer,
        subject: identity.subject,
        audience: identity.audience,
        action,
        resource,
        membershipFields: grant.membershipFields
          ? Object.freeze([...grant.membershipFields])
          : undefined,
        check,
      });
    }
    throw new (await import("@nestjs/common")).UnauthorizedException({
      code: "SERVICE_AUTH_INVALID",
    });
  }
}
