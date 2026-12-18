import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RegisterDto } from '../registration/register.dto';
import type { RegistrationService } from '../registration/registration.service';
import type { EmailVerificationService } from '../email-verification/email-verification.service';
import type { MarketplacePasswordResetService } from './marketplace-password-reset.service';
// Server-side composition only: the caller supplies independently admitted,
// payload-bound authority. No browser ID/account lookup grants are manufactured.
export interface BrowserResetRequestAuthority {
  // Must durably bind original operation, account/email and expiry before issue.
  // null is an authoritatively absent/ineligible address, never an unavailable DB.
  reserve(
    email: string,
    signal: AbortSignal,
  ): Promise<Readonly<{ proof: unknown; status: 'NEW' | 'EXISTING' }> | null>;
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
    reset: Pick<MarketplacePasswordResetService, 'issue' | 'consume'>;
    resetRequest: BrowserResetRequestAuthority;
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
      const reservation = await ports.resetRequest.reserve(input.email, signal);
      if (reservation?.status === 'NEW') {
        signal.throwIfAborted();
        const issued = await ports.reset.issue(reservation.proof);
        signal.throwIfAborted();
        await ports.resetRequest.deliver(reservation, issued, signal);
      }
      return { status: 'RESET_REQUEST_ACCEPTED' as const };
    },
    async confirmReset(
      input: Readonly<{ token: string; newPassword: string }>,
      signal: AbortSignal,
    ) {
      const proof = await ports.resetConsumptionProof();
      signal.throwIfAborted();
      await ports.reset.consume(proof, input.token, input.newPassword);
      return { status: 'PASSWORD_RESET' as const };
    },
  });
}
