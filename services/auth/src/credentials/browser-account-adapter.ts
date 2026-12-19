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
  uncertain(operationId: string): Promise<void>;
  // Must durably bind original operation, account/email and expiry before issue.
  // null is an authoritatively absent/ineligible address, never an unavailable DB.
  reserve(
    email: string,
    signal: AbortSignal,
  ): Promise<Readonly<{
    proof: unknown;
    operationId: string;
    status: 'NEW' | 'EXISTING';
  }> | null>;
  // Must check current original authority. Delivery is one-shot, never automatic
  // token replacement on failure; no raw token in durable outbox or logs.
  deliver(
    reservation: Readonly<{ proof: unknown }>,
    issued: Readonly<{ proofId: string; token: string; expiresAt: Date }>,
    signal: AbortSignal,
  ): Promise<void>;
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
      if (rate.decision === 'EMAIL_SUPPRESSED')
        return { status: 'RESET_REQUEST_ACCEPTED' as const };
      // The original BFF intent and rate admission are durable before account lookup.
      // Account-specific issue/delivery errors must never become existence signals.
      try {
        const reservation = await ports.resetRequest.reserve(
          input.email,
          signal,
        );
        if (reservation && reservation.operationId !== rate.operationId)
          throw Error('Original reset operation binding mismatch');
        if (reservation?.status === 'NEW') {
          signal.throwIfAborted();
          const issued = await ports.browserResetIssuer.issue(
            reservation.proof,
          );
          signal.throwIfAborted();
          await ports.resetRequest.deliver(reservation, issued, signal);
        }
      } catch {
        try {
          await ports.resetRequest.uncertain(rate.operationId);
        } catch {
          /* Original admission/intent remains retained; never create replacement work. */
        }
      }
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
