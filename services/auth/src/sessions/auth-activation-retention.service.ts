import { ConflictException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from './auth-admission-lock';

export type AuthRetentionReleaseBinding = Readonly<{
  callerIssuer: string;
  namespaceId: string;
  attemptComponent: string;
  activationId: string;
  sessionId: string;
  releaseId: string;
}>;

// Internal integration port.
//
// A future implementation must independently verify:
// - maintenance authority for the exact caller and issuance;
// - resolution of all related reconciliation and worker/outbox references;
// - permanent fencing against creating new references after release.
//
// Caller-supplied identifiers or booleans are not proof.
// No live accepting adapter is supplied here.
@Injectable()
export class AuthRetentionReleaseAuthority {
  requireRelease(binding: AuthRetentionReleaseBinding): Promise<void> {
    void binding;
    return Promise.reject(admissionUnavailable());
  }
}

@Injectable()
export class AuthActivationRetentionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly authority: AuthRetentionReleaseAuthority,
  ) {}

  // Internal primitive only. No route or scheduler is enabled.
  async release(
    input: AuthRetentionReleaseBinding,
  ): Promise<{ status: 'RELEASED'; releasedAt: Date }> {
    const validUuid = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      );

    const validHex = (value: unknown): value is string =>
      typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

    if (!input) {
      throw this.unresolved();
    }

    const binding: AuthRetentionReleaseBinding = Object.freeze({
      callerIssuer: input.callerIssuer,
      namespaceId: input.namespaceId,
      attemptComponent: input.attemptComponent,
      activationId: input.activationId,
      sessionId: input.sessionId,
      releaseId: input.releaseId,
    });

    if (
      typeof binding.callerIssuer !== 'string' ||
      binding.callerIssuer.length === 0 ||
      binding.callerIssuer.length > 255 ||
      binding.callerIssuer.trim() !== binding.callerIssuer ||
      !validUuid(binding.namespaceId) ||
      !validUuid(binding.attemptComponent) ||
      !validUuid(binding.sessionId) ||
      !validHex(binding.activationId) ||
      !validHex(binding.releaseId)
    ) {
      throw this.unresolved();
    }

    try {
      return await this.database.client.$transaction(async (transaction) => {
        const control = await lockAdmissionControl(transaction);

        const reservation =
          await transaction.authAdmissionReservation.findUnique({
            where: {
              namespaceId_attemptComponent: {
                namespaceId: binding.namespaceId,
                attemptComponent: binding.attemptComponent,
              },
            },
            include: {
              namespace: true,
              attempt: {
                include: { session: true },
              },
            },
          });

        if (
          !reservation ||
          reservation.namespace.epoch !== control.epoch ||
          reservation.callerIssuer !== binding.callerIssuer ||
          reservation.audience !== 'MARKETPLACE' ||
          reservation.operation !== '/internal/v1/auth/login' ||
          reservation.activationId !== binding.activationId ||
          reservation.activationSessionId !== binding.sessionId ||
          reservation.activationAcknowledgedAt === null ||
          reservation.activationSessionExpiresAt === null ||
          reservation.activationConfirmationUntil === null
        ) {
          throw this.unresolved();
        }

        // Required for both first release and release-result replay.
        // This adapter currently always denies.
        await this.authority.requireRelease(binding);

        if (
          reservation.retentionReleasedAt !== null ||
          reservation.retentionReleaseId !== null
        ) {
          if (
            reservation.retentionReleasedAt === null ||
            reservation.retentionReleaseId === null
          ) {
            throw admissionUnavailable();
          }

          if (reservation.retentionReleaseId !== binding.releaseId) {
            throw this.unresolved();
          }

          return {
            status: 'RELEASED' as const,
            releasedAt: reservation.retentionReleasedAt,
          };
        }

        const clocks = await transaction.$queryRaw<{ now: Date }[]>`
          SELECT clock_timestamp() AS "now"
        `;
        const now = clocks[0]?.now;

        if (
          !(now instanceof Date) ||
          !Number.isSafeInteger(now.getTime()) ||
          now.getTime() < control.now.getTime()
        ) {
          throw admissionUnavailable();
        }

        const namespace = reservation.namespace;
        const attempt = reservation.attempt;
        const session = attempt?.session;

        if (
          namespace.closedAt === null ||
          namespace.hour > control.closedThroughHour ||
          namespace.closedAt.getTime() + 48 * 60 * 60_000 > now.getTime() ||
          reservation.reconciliationPending ||
          !['CANCELLED', 'EXPIRED'].includes(reservation.state) ||
          reservation.recoveryExpiresAt.getTime() > now.getTime() ||
          reservation.issuanceExpiresAt.getTime() > now.getTime() ||
          reservation.activationConfirmationUntil.getTime() > now.getTime()
        ) {
          throw this.unresolved();
        }

        if (
          attempt &&
          (attempt.callerIssuer !== reservation.callerIssuer ||
            attempt.audience !== reservation.audience ||
            attempt.contextBinding !== reservation.contextBinding ||
            !['CANCELLED', 'REJECTED', 'EXPIRED'].includes(attempt.state))
        ) {
          throw this.unresolved();
        }

        if (
          session &&
          (session.id !== binding.sessionId ||
            session.audience !== reservation.audience ||
            session.expiresAt.getTime() !==
              reservation.activationSessionExpiresAt.getTime() ||
            session.expiresAt.getTime() > now.getTime())
        ) {
          throw this.unresolved();
        }

        // The timestamp comes from PostgreSQL.
        // Existing session and acknowledgement records are preserved.
        const released = await transaction.authAdmissionReservation.updateMany({
          where: {
            id: reservation.id,
            retentionReleaseId: null,
            retentionReleasedAt: null,
            reconciliationPending: false,
            state: { in: ['CANCELLED', 'EXPIRED'] },
            activationId: binding.activationId,
            activationSessionId: binding.sessionId,
            activationConfirmationUntil: { lte: now },
            recoveryExpiresAt: { lte: now },
            issuanceExpiresAt: { lte: now },
          },
          data: {
            retentionReleaseId: binding.releaseId,
            retentionReleasedAt: now,
          },
        });

        if (released.count !== 1) {
          throw this.unresolved();
        }

        return {
          status: 'RELEASED' as const,
          releasedAt: now,
        };
      });
    } catch (error) {
      if (error instanceof ConflictException) {
        throw error;
      }

      throw admissionUnavailable();
    }
  }

  private unresolved(): ConflictException {
    return new ConflictException({
      code: 'AUTH_REFERENCE_UNRESOLVED',
      message: 'The authentication operation could not be resolved.',
    });
  }
}
