import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database.service';
import {
  admissionUnavailable,
  lockAdmissionControl,
} from './auth-admission-lock';

const CLEANUP_BATCH_SIZE = 100;

@Injectable()
export class AuthActivationCleanupService {
  constructor(private readonly database: DatabaseService) {}

  // Isolated maintenance primitive. No route or scheduler is enabled.
  async runBatch(): Promise<{
    deletedAttempts: number;
    deletedReservations: number;
  }> {
    try {
      return await this.database.client.$transaction(async (transaction) => {
        const control = await lockAdmissionControl(transaction);

        const candidates = await transaction.$queryRaw<{ id: string }[]>`
          SELECT r."id"
          FROM "AuthAdmissionReservation" r
          JOIN "AuthAdmissionNamespace" n
            ON n."id" = r."namespaceId"
          LEFT JOIN "AuthLoginAttempt" a
            ON a."reservationId" = r."id"
          WHERE n."epoch" = ${control.epoch}::uuid
            AND n."hour" <= ${control.closedThroughHour}
            AND n."closedAt" IS NOT NULL
            AND n."closedAt" <=
              ${control.now}::timestamptz - INTERVAL '48 hours'
            AND r."state" IN ('CANCELLED', 'EXPIRED')
            AND r."reconciliationPending" = false
            AND r."recoveryExpiresAt" <= ${control.now}::timestamptz
            AND r."issuanceExpiresAt" <= ${control.now}::timestamptz
            AND r."activationAcknowledgedAt" IS NOT NULL
            AND r."activationConfirmationUntil" IS NOT NULL
            AND r."activationConfirmationUntil" <=
              ${control.now}::timestamptz
            AND r."activationSessionExpiresAt" <=
              ${control.now}::timestamptz - INTERVAL '24 hours'
            AND r."retentionReleaseId" IS NOT NULL
            AND r."retentionReleasedAt" IS NOT NULL
            AND r."retentionReleasedAt" <= ${control.now}::timestamptz
            AND NOT EXISTS (
              SELECT 1
              FROM "AuthSession" s
              WHERE s."id" = r."activationSessionId"
                 OR s."loginAttemptId" = a."id"
            )
            AND (
              a."id" IS NULL
              OR (
                a."state" IN ('CANCELLED', 'REJECTED', 'EXPIRED')
                AND a."callerIssuer" = r."callerIssuer"
                AND a."audience" = r."audience"
                AND a."contextBinding" = r."contextBinding"
              )
            )
          ORDER BY r."activationConfirmationUntil", r."id"
          LIMIT ${CLEANUP_BATCH_SIZE}
          FOR UPDATE OF r
        `;

        const reservationIds = candidates.map((candidate) => candidate.id);

        if (reservationIds.length === 0) {
          return {
            deletedAttempts: 0,
            deletedReservations: 0,
          };
        }

        const attempts = await transaction.authLoginAttempt.deleteMany({
          where: {
            reservationId: { in: reservationIds },
            state: { in: ['CANCELLED', 'REJECTED', 'EXPIRED'] },
            session: { is: null },
          },
        });

        const reservations =
          await transaction.authAdmissionReservation.deleteMany({
            where: {
              id: { in: reservationIds },
              state: { in: ['CANCELLED', 'EXPIRED'] },
              reconciliationPending: false,
              activationAcknowledgedAt: { not: null },
              activationConfirmationUntil: { lte: control.now },
              activationSessionExpiresAt: {
                lte: new Date(control.now.getTime() - 24 * 60 * 60_000),
              },
              retentionReleaseId: { not: null },
              retentionReleasedAt: { lte: control.now },
              recoveryExpiresAt: { lte: control.now },
              issuanceExpiresAt: { lte: control.now },
              attempt: { is: null },
            },
          });

        return {
          deletedAttempts: attempts.count,
          deletedReservations: reservations.count,
        };
      });
    } catch {
      throw admissionUnavailable();
    }
  }
}
