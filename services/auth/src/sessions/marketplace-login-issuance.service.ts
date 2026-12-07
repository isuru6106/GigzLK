import {
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import type { ValidatedCredentials } from '../credentials/credentials.service';
import type { Prisma } from '../generated/prisma/client';
import { admissionUnavailable } from './auth-admission-lock';
import {
  AuthAdmissionSessionService,
  type AuthAdmissionSessionInput,
  type MarketplaceAccessIssuance,
} from './auth-admission-session.service';

@Injectable()
export class MarketplaceLoginIssuanceAuthority {
  // Admission/context proof is unresolved for live use. This port must resolve
  // the SAME original admitted attempt and its one-time verification claim.
  resolve(proof: unknown): Promise<Readonly<AuthAdmissionSessionInput>> {
    void proof;
    return Promise.reject(admissionUnavailable());
  }
  // Local authoritative action/verification-result binding after lock waits.
  // No network calls. ValidatedCredentials is internal evidence, not a DTO.
  requireCurrentPermission(
    binding: Readonly<AuthAdmissionSessionInput>,
    credentials: Readonly<ValidatedCredentials>,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void credentials;
    void tx;
    return Promise.reject(admissionUnavailable());
  }
}

@Injectable()
export class MarketplaceLoginIssuanceService {
  private readonly issuer = process.env.AUTH_ACCESS_TOKEN_ISSUER;
  constructor(
    private readonly sessions: AuthAdmissionSessionService,
    private readonly keys: AccessSigningKeyService,
    private readonly authority: MarketplaceLoginIssuanceAuthority,
  ) {}

  // Initial confirmed response only. Never reconstruct or replay credentials
  // after uncertain commit; use original-reference metadata/logout instead.
  async issue(
    proof: unknown,
    credentials: ValidatedCredentials,
  ): Promise<MarketplaceAccessIssuance> {
    try {
      if (!this.issuer || this.issuer.trim() !== this.issuer)
        throw admissionUnavailable();
      const snapshot = Object.freeze({
        accountId: credentials.accountId,
        credentialVersion: credentials.credentialVersion,
        marketplaceAuthGeneration: credentials.marketplaceAuthGeneration,
        authenticatedAt: new Date(credentials.authenticatedAt.getTime()),
      });
      const authenticatedAtMs = snapshot.authenticatedAt.getTime();
      const resolved = await this.authority.resolve(proof);
      const binding = Object.freeze({
        callerIssuer: resolved.callerIssuer,
        audience: resolved.audience,
        contextBinding: resolved.contextBinding,
        namespaceId: resolved.namespaceId,
        attemptComponent: resolved.attemptComponent,
        attemptId: resolved.attemptId,
        verificationClaim: resolved.verificationClaim,
      });
      return await this.sessions.issueAccess(
        binding,
        snapshot,
        this.issuer,
        (input) => this.keys.sign(input),
        async (tx) => {
          await this.authority.requireCurrentPermission(binding, snapshot, tx);
          if (snapshot.authenticatedAt.getTime() !== authenticatedAtMs)
            throw admissionUnavailable();
        },
      );
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof UnauthorizedException
      )
        throw error;
      throw admissionUnavailable();
    }
  }
}
