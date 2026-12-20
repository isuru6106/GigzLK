import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { validate } from 'class-validator';
import { assertNewPassword } from '../credentials/new-password';
import { RegisterDto } from '../registration/register.dto';
import { RegistrationService } from '../registration/registration.service';
import {
  MarketplacePasswordResetService,
  MarketplacePasswordResetAuthority,
} from '../credentials/marketplace-password-reset.service';
import type { createPhase3ResetRecord } from './phase3-reset-record';
import { canonicalPayloadBytes } from './payload-proof-v1';
import type { AssertionAdmissionService } from '../service-auth/assertion-admission.service';
import type { DatabaseService } from '../database.service';
import type { CredentialsService } from '../credentials/credentials.service';
import type { AccessSigningKeyService } from '../access-tokens/access-signing-key.service';
import type { EmailVerificationService } from '../email-verification/email-verification.service';
import { MarketplaceSessionStateService } from '../sessions/marketplace-session-state.service';
import { MarketplaceLoginWorkflowService } from '../sessions/marketplace-login-workflow.service';
import {
  AuthAdmissionSessionService,
  type AuthAdmissionSessionInput,
} from '../sessions/auth-admission-session.service';
import { AuthAdmissionVerificationService } from '../sessions/auth-admission-verification.service';
import type { Prisma } from '../generated/prisma/client';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type {
  PayloadAuthorityService,
  PayloadEvidence,
} from './payload-authority.service';
import type { Phase3Config } from './phase3-config';
export type Phase3AuthComposition = Readonly<{
  config: Phase3Config;
  database: DatabaseService;
  admission: Pick<AssertionAdmissionService, 'execute'>;
  callerIssuer: string;
  payloadAuthority: PayloadAuthorityService;
  credentials: CredentialsService;
  keys: AccessSigningKeyService;
  emailVerification: EmailVerificationService;
  registerDelivery?: (
    dto: RegisterDto,
    e: PayloadEvidence,
  ) => Promise<{ id: string; status: 'PENDING_VERIFICATION' }>;
  recordReset?: ReturnType<typeof createPhase3ResetRecord>;
}>;
// Server ports, not browser authority/cookie custody. Service assertion admission
// is consumed ONCE; mutable proof/current-session checks remain independent.
export function createPhase3AuthPorts(options: Phase3AuthComposition) {
  const o = Object.freeze({ ...options });
  const gate = () => {
    if (
      !o.config.enabled ||
      !['test', 'development'].includes(process.env.NODE_ENV ?? '') ||
      !o.callerIssuer
    )
      throw admissionUnavailable();
  };
  const enter = <T>(
    serviceAssertion: string,
    run: (issuer: string) => Promise<T>,
  ) => {
    gate();
    return o.admission.execute(
      serviceAssertion,
      (issuer) => issuer === o.callerIssuer,
      run,
    );
  };
  const current = async (e: PayloadEvidence, tx: Prisma.TransactionClient) => {
    await o.payloadAuthority.requireCurrent(e, tx);
    if (e.proof.stage === 'VERIFICATION') {
      const a = e.proof.admission!;
      const rows = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "AuthAdmissionNamespace" WHERE id=${a.namespaceId}::uuid AND epoch=${a.epoch}::uuid`;
      if (rows.length !== 1) throw admissionUnavailable();
    }
  };
  return Object.freeze({
    register(
      serviceAssertion: string,
      envelope: unknown,
      input: Readonly<{ email: string; password: string }>,
    ) {
      return enter(serviceAssertion, async (issuer) => {
        canonicalPayloadBytes('REGISTER', input);
        const payload = Object.freeze({
          email: input.email,
          password: input.password,
        });
        const dto = Object.assign(new RegisterDto(), payload);
        if ((await validate(dto)).length)
          throw new BadRequestException({ code: 'INVALID_REQUEST' });
        const e = await o.payloadAuthority.admit(envelope, payload, issuer);
        if (e.proof.action !== 'REGISTER' || e.proof.stage !== 'PAYLOAD')
          throw admissionUnavailable();
        const result = o.registerDelivery
          ? await o.registerDelivery(dto, e)
          : await new RegistrationService(o.database).register(dto, (tx) =>
              current(e, tx),
            );
        await o.payloadAuthority.revalidate(e);
        // Account creation is NOT verification delivery or browser/session custody.
        return result;
      });
    },
    confirmReset(
      serviceAssertion: string,
      envelope: unknown,
      input: Readonly<{ token: string; newPassword: string }>,
    ) {
      return enter(serviceAssertion, async (issuer) => {
        canonicalPayloadBytes('CONFIRM_PASSWORD_RESET', input);
        assertNewPassword(input.newPassword);
        const payload = Object.freeze({
          token: input.token,
          newPassword: input.newPassword,
        });
        const e = await o.payloadAuthority.admit(envelope, payload, issuer);
        if (
          e.proof.action !== 'CONFIRM_PASSWORD_RESET' ||
          e.proof.stage !== 'PAYLOAD'
        )
          throw admissionUnavailable();
        const authority = new MarketplacePasswordResetAuthority();
        authority.resolveConsumption = () =>
          Promise.resolve({ callerIssuer: issuer });
        authority.requireConsumptionPermission = (_caller, _target, tx) =>
          current(e, tx);
        try {
          const result = await new MarketplacePasswordResetService(
            o.database,
            authority,
          ).consume(e, payload.token, payload.newPassword);
          await o.payloadAuthority.revalidate(e);
          return {
            status: 'PASSWORD_RESET_COMPLETE' as const,
            resetAt: result.resetAt,
          };
        } catch (error) {
          if (error instanceof BadRequestException)
            throw new BadRequestException({ code: 'INVALID_RESET_TOKEN' });
          throw new ServiceUnavailableException({
            code: 'PASSWORD_RESET_UNCONFIRMED',
          });
        }
      });
    },
    requestReset(
      serviceAssertion: string,
      envelope: unknown,
      input: Readonly<{ email: string }>,
      ingressEvidence: unknown,
      signal: AbortSignal,
    ) {
      return enter(serviceAssertion, async (issuer) => {
        if (!o.recordReset) throw admissionUnavailable();
        canonicalPayloadBytes('REQUEST_PASSWORD_RESET', input);
        const payload = Object.freeze({ email: input.email }),
          e = await o.payloadAuthority.admit(envelope, payload, issuer);
        return o.recordReset(e, payload.email, ingressEvidence, signal);
      });
    },
    login(
      serviceAssertion: string,
      envelope: unknown,
      admitted: AuthAdmissionSessionInput,
      input: Readonly<{ email: string; password: string }>,
    ) {
      return enter(serviceAssertion, async (issuer) => {
        canonicalPayloadBytes('LOGIN', input);
        const payload = Object.freeze({
          email: input.email,
          password: input.password,
        });
        const evidence = await o.payloadAuthority.admit(
            envelope,
            payload,
            issuer,
          ),
          p = evidence.proof,
          a = p.admission;
        if (
          p.action !== 'LOGIN' ||
          p.stage !== 'VERIFICATION' ||
          !a ||
          admitted.callerIssuer !== issuer ||
          admitted.audience !== 'MARKETPLACE' ||
          admitted.contextBinding !== p.contextBinding ||
          admitted.namespaceId !== a.namespaceId ||
          admitted.attemptId !== a.attemptId ||
          admitted.attemptComponent !== a.attemptComponent
        )
          throw admissionUnavailable();
        const binding = Object.freeze({ ...admitted });
        const workflow = new MarketplaceLoginWorkflowService(
          new AuthAdmissionVerificationService(o.database),
          o.credentials,
          new AuthAdmissionSessionService(o.database),
          o.keys,
          {
            resolve: () => Promise.resolve(binding),
            requireVerificationPermission: (_b, tx) => current(evidence, tx),
            requireCurrentPermission: async (_b, credentials, tx) => {
              await current(evidence, tx);
              const rows = await tx.$queryRaw<
                { id: string }[]
              >`SELECT id FROM "Account" WHERE id=${credentials.accountId}::uuid AND "emailNormalized"=${payload.email.trim().toLowerCase()} AND "credentialVersion"=${credentials.credentialVersion} AND "marketplaceAuthGeneration"=${credentials.marketplaceAuthGeneration}`;
              if (rows.length !== 1) throw admissionUnavailable();
            },
          },
        );
        const result = await workflow.login(evidence, payload);
        await o.payloadAuthority.revalidate(evidence);
        return result;
      });
    },
    session(serviceAssertion: string, accessToken: string) {
      return enter(serviceAssertion, async () => {
        const claims = o.keys.verifyMarketplaceToken(accessToken);
        return new MarketplaceSessionStateService(
          o.database,
        ).checkVerifiedClaims(claims);
      });
    },
    verifyEmail(
      serviceAssertion: string,
      envelope: unknown,
      input: Readonly<{ token: string }>,
    ) {
      return enter(serviceAssertion, async (issuer) => {
        canonicalPayloadBytes('VERIFY_EMAIL', input);
        const payload = Object.freeze({ token: input.token }),
          e = await o.payloadAuthority.admit(envelope, payload, issuer);
        if (e.proof.action !== 'VERIFY_EMAIL' || e.proof.stage !== 'PAYLOAD')
          throw admissionUnavailable();
        const result = await o.emailVerification.verify(payload.token, (tx) =>
          current(e, tx),
        );
        await o.payloadAuthority.revalidate(e);
        return result;
      });
    },
  });
}
