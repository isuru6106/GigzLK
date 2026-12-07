import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import { CredentialsDto } from '../credentials/credentials.dto';
import { CredentialsService } from '../credentials/credentials.service';
import type { Prisma } from '../generated/prisma/client';
import { admissionUnavailable } from './auth-admission-lock';
import {
  AuthAdmissionSessionService,
  type AuthAdmissionSessionInput,
  type MarketplaceAccessIssuance,
} from './auth-admission-session.service';
import { AuthAdmissionVerificationService } from './auth-admission-verification.service';
import {
  MarketplaceLoginIssuanceAuthority,
  MarketplaceLoginIssuanceService,
} from './marketplace-login-issuance.service';

@Injectable()
export class MarketplaceLoginWorkflowAuthority extends MarketplaceLoginIssuanceAuthority {
  // Exact current permission to spend the original verification claim. Local
  // authority only; service identity alone does not authorize password checking.
  requireVerificationPermission(
    binding: Readonly<AuthAdmissionSessionInput>,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void tx;
    return Promise.reject(admissionUnavailable());
  }
}

@Injectable()
export class MarketplaceLoginWorkflowService {
  constructor(
    private readonly verification: AuthAdmissionVerificationService,
    private readonly credentials: CredentialsService,
    private readonly sessions: AuthAdmissionSessionService,
    private readonly keys: AccessSigningKeyService,
    private readonly authority: MarketplaceLoginWorkflowAuthority,
  ) {}

  // Internal candidate workflow, not a mounted browser/password endpoint.
  // One invocation never retries verification or issuance. An uncertain start
  // must not execute the password check, even if its database write committed.
  async login(
    proof: unknown,
    input: unknown,
  ): Promise<MarketplaceAccessIssuance> {
    try {
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new BadRequestException({
          code: 'INVALID_LOGIN_INPUT',
          message: 'Login input is invalid.',
        });
      const dto = plainToInstance(CredentialsDto, input);
      if (
        validateSync(dto, {
          whitelist: true,
          forbidNonWhitelisted: true,
          forbidUnknownValues: true,
        }).length
      )
        throw new BadRequestException({
          code: 'INVALID_LOGIN_INPUT',
          message: 'Login input is invalid.',
        });
      const payload = Object.freeze({
        email: dto.email,
        password: dto.password,
      });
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
      await this.verification.start(binding, (tx) =>
        this.authority.requireVerificationPermission(binding, tx),
      );
      const verified = await this.credentials.validate(payload);
      // This per-invocation adapter preserves the admitted binding. Re-resolving
      // proof after password verification could redirect a result to an attempt
      // whose verification claim was never spent by this execution.
      const issuer = new MarketplaceLoginIssuanceService(
        this.sessions,
        this.keys,
        {
          resolve: () => Promise.resolve(binding),
          requireCurrentPermission: (_binding, credentials, tx) =>
            this.authority.requireCurrentPermission(binding, credentials, tx),
        },
      );
      return await issuer.issue(proof, verified);
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ConflictException ||
        error instanceof ForbiddenException ||
        error instanceof UnauthorizedException
      )
        throw error;
      throw admissionUnavailable();
    }
  }
}
