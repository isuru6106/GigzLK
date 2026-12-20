import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '../generated/prisma/client';
import type { DatabaseService } from '../database.service';
import { RegistrationService } from '../registration/registration.service';
import type { RegisterDto } from '../registration/register.dto';
import { hashVerificationToken } from '../email-verification/verification-token';
import type { VerificationNotificationClient } from '../email-verification/verification-notification.client';
import { admissionUnavailable } from '../sessions/auth-admission-lock';
import type {
  PayloadAuthorityService,
  PayloadEvidence,
} from './payload-authority.service';
export type VerificationRegistrationBindings = Readonly<{
  notifications: Pick<VerificationNotificationClient, 'submit'>;
  // Independent producer/issuer registration: not inferred from REGISTER DTO authority.
  requireIssue(
    e: PayloadEvidence,
    accountId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void>;
}>;
export function createVerificationRegistration(
  database: DatabaseService,
  authority: PayloadAuthorityService,
  bindings: VerificationRegistrationBindings,
) {
  if (
    !bindings ||
    typeof bindings.requireIssue !== 'function' ||
    typeof bindings.notifications?.submit !== 'function'
  )
    throw Error('Verification issuer and Notification bindings required');
  return async (dto: RegisterDto, e: PayloadEvidence) => {
    if (
      e.proof.action !== 'REGISTER' ||
      e.proof.stage !== 'PAYLOAD' ||
      !/^[0-9a-f-]{36}$/.test(e.proof.operationId)
    )
      throw admissionUnavailable();
    const token = randomBytes(32).toString('hex');
    let expiresAt: Date | undefined;
    const result = await new RegistrationService(database).register(
      dto,
      (tx) => authority.requireCurrent(e, tx),
      async (tx, account) => {
        await bindings.requireIssue(e, account.id, tx);
        await tx.$executeRaw`UPDATE "EmailVerificationToken" SET "consumedAt"=clock_timestamp() WHERE "accountId"=${account.id}::uuid AND "consumedAt" IS NULL`;
        const stamp = (
          await tx.$queryRaw<
            { expiresAt: Date }[]
          >`SELECT (clock_timestamp()+interval '30 minutes')::timestamptz(3) AS "expiresAt"`
        )[0];
        expiresAt = stamp.expiresAt;
        await authority.requireCurrent(e, tx);
        await bindings.requireIssue(e, account.id, tx);
        await tx.emailVerificationToken.create({
          data: {
            id: randomUUID(),
            accountId: account.id,
            emailNormalized: dto.email.trim().toLowerCase(),
            tokenHash: hashVerificationToken(token),
            expiresAt,
          },
        });
      },
    );
    // Only a confirmed transaction can dispatch. Uncertainty retains the original
    // account/token/operation; this function never retries or issues a replacement.
    await authority.revalidate(e);
    if (!expiresAt) throw admissionUnavailable();
    await bindings.notifications.submit({
      requestId: e.proof.operationId,
      recipientEmail: dto.email.trim(),
      verificationUrl:
        'https://localhost:18444/verify-email#token=' +
        encodeURIComponent(token),
      expiresAt: expiresAt.toISOString(),
      templateId: 'email-verification-v1',
    });
    await authority.revalidate(e);
    if (result.status !== 'PENDING_VERIFICATION') throw admissionUnavailable();
    return { id: result.id, status: 'PENDING_VERIFICATION' as const };
  };
}
