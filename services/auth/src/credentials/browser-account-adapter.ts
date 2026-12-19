import type { PasswordResetRateService } from './password-reset-rate.service';
import type { PasswordResetV1Service } from './password-reset-v1.service';
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RegisterDto } from '../registration/register.dto';
import type { RegistrationService } from '../registration/registration.service';
import type { EmailVerificationService } from '../email-verification/email-verification.service';
import type { MarketplacePasswordResetService } from './marketplace-password-reset.service';
// Server-side composition only: the caller supplies independently admitted,
// payload-bound authority. No browser ID/account lookup grants are manufactured.
export interface BrowserResetRequestAuthority {
  requireAvailable(signal: AbortSignal): Promise<void>;
  // Confirm an account-independent durable request for this original operation.
  // Never look up an account, issue a proof, send mail or await worker settlement.
  record(
    input: Readonly<{ operationId: string; email: string }>,
    signal: AbortSignal,
  ): Promise<Readonly<{ operationId: string; status: 'REQUEST_RECORDED' }>>;
}
export interface BackgroundResetRequestAuthority {
  requireCurrent(operationId: string): Promise<void>;
  reserve(
    operationId: string,
    email: string,
    signal: AbortSignal,
  ): Promise<Readonly<{
    proof: unknown;
    operationId: string;
    status: 'NEW' | 'EXISTING';
  }> | null>;
  deliver(
    reservation: Readonly<{ proof: unknown }>,
    issued: Readonly<{ proofId: string; token: string; expiresAt: Date }>,
    signal: AbortSignal,
  ): Promise<void>;
  complete(operationId: string): Promise<void>;
  uncertain(operationId: string): Promise<void>;
}
// Called only by an independently authorized durable worker after its one-time
// claim. No browser signal, detached in-memory task, requeue or replacement issue.
export async function processBrowserResetRequest(
  request: Readonly<{ operationId: string; email: string }>,
  ports: Readonly<{
    authority: BackgroundResetRequestAuthority;
    issuer: Pick<PasswordResetV1Service, 'issue' | 'policy'>;
  }>,
  signal: AbortSignal,
) {
  const original = Object.freeze({ ...request });
  const authority = Object.freeze({
    requireCurrent: ports.authority.requireCurrent.bind(ports.authority),
    reserve: ports.authority.reserve.bind(ports.authority),
    deliver: ports.authority.deliver.bind(ports.authority),
    complete: ports.authority.complete.bind(ports.authority),
    uncertain: ports.authority.uncertain.bind(ports.authority),
  });
  const issuer = Object.freeze({
    policy: ports.issuer.policy,
    issue: ports.issuer.issue.bind(ports.issuer),
  });
  try {
    if (issuer.policy !== 'PASSWORD_RESET_V1')
      throw Error('V1 reset issuer required');
    signal.throwIfAborted();
    await authority.requireCurrent(original.operationId);
    const reservation = await authority.reserve(
      original.operationId,
      original.email,
      signal,
    );
    if (reservation && reservation.operationId !== original.operationId)
      throw Error('Original reset binding mismatch');
    if (reservation?.status === 'EXISTING')
      throw Error('Original issuance requires reconciliation');
    if (reservation) {
      signal.throwIfAborted();
      await authority.requireCurrent(original.operationId);
      const issued = await issuer.issue(reservation.proof);
      signal.throwIfAborted();
      await authority.requireCurrent(original.operationId);
      await authority.deliver(reservation, issued, signal);
    }
    await authority.requireCurrent(original.operationId);
    await authority.complete(original.operationId);
  } catch {
    await authority.uncertain(original.operationId);
  }
}
export function createNativeBrowserAccounts(
  ports: Readonly<{
    registration: Pick<RegistrationService, 'register'>;
    verification: Pick<EmailVerificationService, 'verify'>;
    reset: Pick<MarketplacePasswordResetService, 'consume'>;
    browserResetIssuer?: Pick<PasswordResetV1Service, 'issue' | 'policy'>;
    resetRequest: BrowserResetRequestAuthority;
    resetRate?: Pick<PasswordResetRateService, 'admit'>;
    resetRateProof?(): Promise<unknown>;
    resetConsumptionProof(): Promise<unknown>;
  }>,
) {
  return Object.freeze({
    async register(
      input: Readonly<{ email: string; password: string }>,
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      const dto = plainToInstance(RegisterDto, input);
      if (
        validateSync(dto, {
          whitelist: true,
          forbidNonWhitelisted: true,
          forbidUnknownValues: true,
        }).length
      )
        throw new BadRequestException({ code: 'INVALID_REQUEST' });
      await ports.registration.register(dto);
      return { status: 'REGISTERED' as const };
    },
    async verify(input: Readonly<{ token: string }>, signal: AbortSignal) {
      signal.throwIfAborted();
      await ports.verification.verify(input.token);
      return { status: 'VERIFIED' as const };
    },
    async requestReset(
      input: Readonly<{ email: string }>,
      signal: AbortSignal,
    ) {
      signal.throwIfAborted();
      if (
        !ports.resetRate ||
        !ports.resetRateProof ||
        ports.browserResetIssuer?.policy !== 'PASSWORD_RESET_V1'
      )
        throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      await ports.resetRequest.requireAvailable(signal);
      signal.throwIfAborted();
      const rate = await ports.resetRate.admit(
        await ports.resetRateProof(),
        input.email,
      );
      if (rate.decision === 'IP_THROTTLED')
        return { status: 'IP_RATE_LIMITED' as const };
      // Both known and absent addresses take exactly this path. The queue stores
      // suppressed requests too; only independently authorized workers inspect accounts.
      signal.throwIfAborted();
      const recorded = await ports.resetRequest.record(
        Object.freeze({ operationId: rate.operationId, email: input.email }),
        signal,
      );
      signal.throwIfAborted();
      if (
        recorded.status !== 'REQUEST_RECORDED' ||
        recorded.operationId !== rate.operationId
      )
        throw new ServiceUnavailableException({ code: 'AUTH_UNAVAILABLE' });
      return { status: 'RESET_REQUEST_ACCEPTED' as const };
    },

    async confirmReset(
      input: Readonly<{ token: string; newPassword: string }>,
      signal: AbortSignal,
    ) {
      const proof = await ports.resetConsumptionProof();
      signal.throwIfAborted();
      try {
        await ports.reset.consume(proof, input.token, input.newPassword);
      } catch (error) {
        if (error instanceof BadRequestException) {
          const body = error.getResponse();
          if (
            typeof body === 'object' &&
            body !== null &&
            'code' in body &&
            body.code === 'PASSWORD_RESET_PROOF_INVALID'
          )
            return { status: 'INVALID_RESET_TOKEN' as const };
        }
        throw error;
      }
      return { status: 'PASSWORD_RESET' as const };
    },
  });
}
