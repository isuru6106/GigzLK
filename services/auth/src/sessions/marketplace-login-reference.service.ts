import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DatabaseService } from '../database.service';
import type { Prisma } from '../generated/prisma/client';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from './auth-admission-lock';
import { AuthSessionRecoveryService } from './auth-session-recovery.service';
import type {
  MarketplaceLoginAction,
  MarketplaceLoginBinding,
  MarketplaceLoginLogoutResult,
  MarketplaceLoginOutcome,
} from './marketplace-login-contract';

@Injectable()
export class MarketplaceLoginReferenceAuthority {
  // Cryptographic admission belongs before locks. An accepting adapter must
  // validate context association, audience and separately scoped action grants.
  resolve(
    proof: unknown,
    attemptId: string,
    action: MarketplaceLoginAction,
  ): Promise<MarketplaceLoginBinding> {
    void proof;
    void attemptId;
    void action;
    return Promise.reject(admissionUnavailable());
  }
  // Current local authoritative grants only: no network waits or retries.
  requireCurrentPermission(
    binding: MarketplaceLoginBinding,
    action: MarketplaceLoginAction,
    transaction: Prisma.TransactionClient,
  ): Promise<void> {
    void binding;
    void action;
    void transaction;
    return Promise.reject(admissionUnavailable());
  }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function unresolved(): ConflictException {
  return new ConflictException({
    code: 'LOGIN_REFERENCE_UNRESOLVED',
    message: 'Login reference is unresolved.',
  });
}

@Injectable()
export class MarketplaceLoginReferenceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: MarketplaceLoginReferenceAuthority,
    private readonly recovery: AuthSessionRecoveryService,
  ) {}

  private async binding(
    proof: unknown,
    attemptId: string,
    action: MarketplaceLoginAction,
  ): Promise<MarketplaceLoginBinding> {
    if (typeof attemptId !== 'string' || !uuid.test(attemptId))
      throw unresolved();
    const value = await this.authority.resolve(proof, attemptId, action);
    const text = (input: unknown): input is string =>
      typeof input === 'string' &&
      input.length > 0 &&
      input.length <= 255 &&
      input.trim() === input;
    if (
      !value ||
      !text(value.callerIssuer) ||
      !text(value.contextBinding) ||
      value.audience !== 'MARKETPLACE' ||
      typeof value.attemptId !== 'string' ||
      value.attemptId.toLowerCase() !== attemptId.toLowerCase()
    )
      throw admissionUnavailable();
    return Object.freeze({
      callerIssuer: value.callerIssuer,
      contextBinding: value.contextBinding,
      audience: 'MARKETPLACE',
      attemptId: attemptId.toLowerCase(),
    });
  }

  // Metadata only, including separately authorized historical inspection after
  // expiry/revocation. No credential replay and no permission to create a login.
  async lookup(
    proof: unknown,
    attemptId: string,
  ): Promise<MarketplaceLoginOutcome> {
    try {
      const binding = await this.binding(
        proof,
        attemptId,
        'READ_LOGIN_OUTCOME',
      );
      return await this.database.client.$transaction(async (tx) => {
        await lockAdmissionControl(tx);
        const attempts = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "AuthLoginAttempt" WHERE "id"=${binding.attemptId}::uuid
          AND "callerIssuer"=${binding.callerIssuer} AND "audience"='MARKETPLACE'
          AND "contextBinding"=${binding.contextBinding} FOR UPDATE
        `;
        if (attempts.length !== 1) throw unresolved();
        const association = await tx.authSession.findUnique({
          where: { loginAttemptId: binding.attemptId },
          select: { id: true, accountId: true },
        });
        if (association) {
          await tx.$queryRaw`SELECT "id" FROM "Account" WHERE "id"=${association.accountId}::uuid FOR UPDATE`;
          await tx.$queryRaw`SELECT "id" FROM "AuthSession" WHERE "id"=${association.id}::uuid FOR UPDATE`;
        }
        await this.authority.requireCurrentPermission(
          binding,
          'READ_LOGIN_OUTCOME',
          tx,
        );
        const rows = await tx.$queryRaw<
          {
            state: MarketplaceLoginOutcome['attemptState'];
            sessionId: string | null;
            expiresAt: Date | null;
            audience: string | null;
            valid: boolean;
          }[]
        >`
          SELECT t."state",s."id" AS "sessionId",s."expiresAt",s."audience",
            COALESCE(t."state"='COMMITTED' AND s."audience"='MARKETPLACE' AND s."revokedAt" IS NULL
              AND s."expiresAt">clock_timestamp() AND a."status"='ACTIVE' AND a."emailVerifiedAt" IS NOT NULL,false) AS "valid"
          FROM "AuthLoginAttempt" t LEFT JOIN "AuthSession" s ON s."loginAttemptId"=t."id"
          LEFT JOIN "Account" a ON a."id"=s."accountId" WHERE t."id"=${binding.attemptId}::uuid
        `;
        const row = rows[0];
        if (
          !row ||
          ![
            'ADMITTED',
            'COMMITTED',
            'CANCELLED',
            'REJECTED',
            'EXPIRED',
          ].includes(row.state) ||
          (row.state === 'COMMITTED' && !row.sessionId) ||
          (row.sessionId &&
            (!row.expiresAt || row.audience !== 'MARKETPLACE')) ||
          (row.sessionId && !['COMMITTED', 'CANCELLED'].includes(row.state))
        )
          throw admissionUnavailable();
        return {
          attemptId: binding.attemptId,
          attemptState: row.state,
          session: row.sessionId
            ? {
                sessionId: row.sessionId,
                expiresAt: row.expiresAt!,
                validity: row.valid ? ('VALID' as const) : ('INVALID' as const),
              }
            : null,
        };
      });
    } catch (error) {
      if (error instanceof ConflictException) throw unresolved();
      if (error instanceof ForbiddenException) throw error;
      throw admissionUnavailable();
    }
  }

  // Reuses cancellation's terminal attempt fence and exact associated-session
  // revocation. An uncertain COMMIT stays unavailable; retry the SAME reference.
  async logout(
    proof: unknown,
    attemptId: string,
  ): Promise<MarketplaceLoginLogoutResult> {
    try {
      const binding = await this.binding(proof, attemptId, 'CANCEL_LOGIN');
      await this.recovery.cancelAttempt(binding, binding.attemptId, (tx) =>
        this.authority.requireCurrentPermission(binding, 'CANCEL_LOGIN', tx),
      );
      return { attemptId: binding.attemptId, status: 'AUTH_ATTEMPT_CANCELLED' };
    } catch (error) {
      if (error instanceof ConflictException) throw unresolved();
      if (error instanceof ForbiddenException) throw error;
      throw admissionUnavailable();
    }
  }
}
